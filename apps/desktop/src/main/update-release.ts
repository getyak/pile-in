import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const releaseRepositoryId = "1454990006";
export const releasesPage = "https://github.com/getyak/pile-in/releases";
export const legacyReleasesPage = "https://github.com/getyak/agentroom/releases";
// GitHub's numeric repository endpoint keeps the feed on the same project through a rename.
export const releasesAPI = `https://api.github.com/repositories/${releaseRepositoryId}/releases?per_page=20`;
export const maxArchiveBytes = 512 * 1024 * 1024;
const versionPattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-(alpha|beta|rc)\.(0|[1-9]\d{0,8}))?$/;
const channels = ["alpha", "beta", "rc", "stable"];

function versionParts(version: string) {
  const match = versionPattern.exec(version);
  return match && [Number(match[1]), Number(match[2]), Number(match[3]), channels.indexOf(match[4] ?? "stable"), Number(match[5] ?? 0)];
}

export function isNewerVersion(version: string, current: string, channel = current) {
  const next = versionParts(version);
  const installed = versionParts(current);
  if (!next || !installed || (versionParts(channel)?.[3] === 3 && next[3] !== 3)) return false;
  const difference = next.findIndex((part, index) => part !== installed[index]);
  return difference >= 0 && next[difference]! > installed[difference]!;
}

export type UpdateRelease = {
  local?: true;
  version: string;
  manual: boolean;
  archive: { url: string; size: number; sha256: string };
};

type ReleaseAsset = { name?: unknown; state?: unknown; digest?: unknown; browser_download_url?: unknown; size?: unknown };

type UpdateProfile = "compatibility" | "core";

function verifiedArchive(assets: ReleaseAsset[], version: string, arch: string, signed: boolean, profile: UpdateProfile): UpdateRelease["archive"] | undefined {
  const suffix = `-${version}-macOS-${arch}${signed ? "-update" : ""}.zip`;
  const names = profile === "core" ? ["Pile-In-Core" + suffix] : ["Pile-In" + suffix, "AgentRoom" + suffix];
  for (const asset of assets) {
    if (asset?.state !== "uploaded" || typeof asset.name !== "string" || !names.includes(asset.name)) continue;
    const assetPath = `/download/v${version}/${asset.name}`;
    const url = asset.browser_download_url;
    if (url !== releasesPage + assetPath && url !== legacyReleasesPage + assetPath) continue;
    const digest = typeof asset.digest === "string" && /^sha256:([a-f0-9]{64})$/.exec(asset.digest);
    if (digest && typeof asset.size === "number" && Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= maxArchiveBytes) {
      return { url, size: asset.size, sha256: digest[1]! };
    }
  }
}

export function selectUpdate(value: unknown, current: string, arch: string, canInstall: boolean, profile: UpdateProfile = "compatibility"): UpdateRelease | undefined {
  const installed = versionParts(current);
  if (!installed || !["arm64", "x64"].includes(arch) || !Array.isArray(value)) return;
  let chosen: UpdateRelease | undefined;
  let highest = current;
  for (const release of value.slice(0, 20)) {
    if (release?.draft !== false || typeof release.tag_name !== "string" || !Array.isArray(release.assets)) continue;
    const version = release.tag_name.slice(1);
    const parts = versionParts(version);
    if (release.tag_name !== "v" + version || !parts) continue;
    const prerelease = parts[3] !== 3;
    if (release.prerelease !== prerelease || !isNewerVersion(version, highest, current)) continue;

    const signed = verifiedArchive(release.assets, version, arch, true, profile);
    const archive = signed ?? (!canInstall ? verifiedArchive(release.assets, version, arch, false, profile) : undefined);
    if (!archive) continue;
    highest = version;
    chosen = { version, manual: !canInstall, archive };
  }
  return chosen;
}

export async function findUpdate(current: string, arch: string, canInstall: boolean, profile: UpdateProfile = "compatibility") {
  const response = await fetch(releasesAPI, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Pile-In-Desktop" },
    redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || !response.body) throw new Error("Could not check releases");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of Readable.fromWeb(response.body)) {
    bytes += chunk.length;
    if (bytes > 2 * 1024 * 1024) throw new Error("Release response is too large");
    chunks.push(chunk);
  }
  const releases: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!Array.isArray(releases)) throw new Error("Invalid releases response");
  return selectUpdate(releases, current, arch, canInstall, profile);
}

export async function downloadUpdate(archive: UpdateRelease["archive"], path: string, cancel: AbortSignal,
  progress?: (percent: number) => void) {
  const stalled = new AbortController();
  const signal = AbortSignal.any([cancel, stalled.signal]);
  const idle = setTimeout(() => stalled.abort(new Error("Update download stalled")), 2 * 60_000);
  idle.unref();
  try {
    // Release metadata cached across cutover can still carry the former download URL.
    const legacyDownload = legacyReleasesPage + "/download/";
    const renamedAsset = archive.url.startsWith(legacyDownload)
      ? releasesPage + "/download/" + archive.url.slice(legacyDownload.length)
      : undefined;
    let url = new URL(archive.url);
    let response = await fetch(url, { redirect: "manual", signal });
    for (let hops = 0; response.status >= 300 && response.status < 400; hops++) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location || hops >= 2) throw new Error("Could not resolve update asset");
      url = new URL(location, url);
      const signedAsset = url.protocol === "https:" && url.host === "release-assets.githubusercontent.com" && !url.username && !url.password;
      if (!signedAsset && !(hops === 0 && url.href === renamedAsset)) {
        throw new Error("Unexpected update download origin");
      }
      idle.refresh();
      response = await fetch(url, { redirect: "manual", signal });
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Could not download update");
    }
    idle.refresh();

    await writeVerifiedArchive(Readable.fromWeb(response.body), archive, path, signal, progress, () => idle.refresh());
  } finally {
    clearTimeout(idle);
  }
}

export async function writeVerifiedArchive(source: Readable, archive: UpdateRelease["archive"], path: string,
  signal: AbortSignal, progress?: (percent: number) => void, received?: () => void) {
  const digest = createHash("sha256");
  let bytes = 0;
  let last = 0;
  await pipeline(source, new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > archive.size) { callback(new Error("Update exceeds expected size")); return; }
      if (chunk.length) received?.();
      digest.update(chunk);
      const percent = Math.min(99, Math.floor(bytes / archive.size * 100));
      if (percent > last) { last = percent; progress?.(percent); }
      callback(null, chunk);
    },
  }), createWriteStream(path, { flags: "wx", mode: 0o600 }), { signal });
  if (bytes !== archive.size || digest.digest("hex") !== archive.sha256) throw new Error("Update verification failed");
  progress?.(100);
}
