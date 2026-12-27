import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { access, link, mkdir, mkdtemp, open, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { autoUpdater } from "electron";
import { downloadUpdate, writeVerifiedArchive, type UpdateRelease } from "./update-release";

const exec = promisify(execFile);
const bundleId = "com.cubxxw.agentstudio";
const bundleInfoEntries = ["AgentRoom.app/Contents/Info.plist", "Pile In.app/Contents/Info.plist"];
const plistOptions = { timeout: 5000, maxBuffer: 64 * 1024 };
let nativeStagePending = false;

export async function checkWritableBundle(bundle: string) {
  const path = await realpath(bundle);
  await Promise.all([access(path, constants.W_OK), access(dirname(path), constants.W_OK)]);
}

export async function supportsMacUpdate(bundle: string, local = false) {
  try {
    await checkWritableBundle(bundle);
    const { stderr } = await exec("/usr/bin/codesign", ["-dvv", bundle], plistOptions);
    const authority = local ? /^Authority=Apple Development: /m : /^Authority=Developer ID Application: /m;
    return authority.test(stderr) && /^TeamIdentifier=[A-Z0-9]{10}$/m.test(stderr);
  } catch { return false; }
}

export async function fetchMacUpdate(release: UpdateRelease, tempDir: string, signal: AbortSignal, progress?: (percent: number) => void) {
  const directory = await mkdtemp(join(tempDir, "agentroom-update-"));
  const path = join(directory, "AgentRoom.zip");
  const discard = () => { void rm(directory, { recursive: true, force: true }).catch(() => {}); };
  try {
    if (release.local) {
      const file = fileURLToPath(release.archive.url);
      const source = (await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)).createReadStream();
      await writeVerifiedArchive(source, release.archive, path, signal, progress);
    } else {
      await downloadUpdate(release.archive, path, signal, progress);
    }
    const options = { ...plistOptions, signal };
    const { stdout: entries } = await exec("/usr/bin/unzip", ["-Z1", path, ...bundleInfoEntries], options);
    const paths = entries.trimEnd().split("\n");
    const entry = paths[0];
    if (paths.length !== 1 || !entry || !bundleInfoEntries.includes(entry)) throw new Error("Incompatible update bundle layout");
    if (release.local) {
      const receipt = entry.replace("Info.plist", "Resources/app/out/main/build-info.json");
      const { stdout } = await exec("/usr/bin/unzip", ["-p", path, receipt], options);
      if (JSON.parse(stdout).connectorProfile !== "compatibility") throw new Error("Unexpected connector profile");
    }
    const { stdout: xml } = await exec("/usr/bin/unzip", ["-p", path, entry], options);
    const info = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const plist = execFile("/usr/bin/plutil", ["-convert", "json", "-o", "-", "--", "-"], { ...plistOptions, signal }, (error, json) => {
        if (error) { reject(error); return; }
        try { resolve(JSON.parse(json)); } catch (invalid) { reject(invalid); }
      });
      plist.stdin!.on("error", reject).end(xml);
    });
    const parseOS = (version: unknown) => typeof version === "string" && /^\d+(\.\d+){0,2}$/.test(version) ?
      version.split(".").reduce((result, part, index) => result + Number(part) * 1000 ** (2 - index), 0) : NaN;
    if (info.CFBundleIdentifier !== bundleId || info.CFBundleShortVersionString !== release.version ||
        info.AgentRoomUpdateArchitecture !== process.arch ||
        !(parseOS(info.LSMinimumSystemVersion) <= parseOS(process.getSystemVersion()))) {
      throw new Error("Incompatible update bundle");
    }
    return { path, discard };
  } catch (error) {
    discard();
    throw error;
  }
}

export async function saveMacUpdate(release: UpdateRelease, downloads: string, signal: AbortSignal, progress?: (percent: number) => void) {
  await mkdir(downloads, { recursive: true });
  const directory = await mkdtemp(join(downloads, ".agentroom-update-"));
  const path = join(directory, "update.zip");
  try {
    await downloadUpdate(release.archive, path, signal, progress);
    // Mark the ZIP as an Internet download so extraction retains Gatekeeper checks.
    const timestamp = Math.floor(Date.now() / 1000).toString(16);
    await exec("/usr/bin/xattr", ["-w", "com.apple.quarantine", `0083;${timestamp};Pile In;`, path], { ...plistOptions, signal });
    const name = basename(new URL(release.archive.url).pathname, ".zip");
    for (let suffix = 0; ; suffix++) {
      signal.throwIfAborted();
      const filename = suffix ? `${name} (${suffix}).zip` : `${name}.zip`;
      try {
        // Publish the complete, verified archive without overwriting a previous download.
        await link(path, join(downloads, filename));
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/** Squirrel verifies the staged app against the running app's designated requirement. */
export async function stageMacUpdate(release: UpdateRelease, path: string) {
  if (nativeStagePending) throw new Error("The previous native update check is still pending");
  const archive = release.archive;
  // Expose only this verified ZIP on an unguessable, short-lived loopback route.
  const route = "/" + randomUUID();
  let base: string;
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === route) {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ url: base + route + "/archive", name: release.version, sha256: archive.sha256, size: archive.size }));
    } else if (request.method === "GET" && request.url === route + "/archive") {
      response.writeHead(200, { "Content-Type": "application/zip", "Content-Length": archive.size });
      const file = createReadStream(path);
      file.once("error", () => response.destroy());
      response.once("close", () => file.destroy());
      file.pipe(response);
    } else {
      response.writeHead(404).end();
    }
  });

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Update staging listener unavailable");
    base = `http://127.0.0.1:${address.port}`;
    await new Promise<void>((resolve, reject) => {
      nativeStagePending = true;
      // Native checks cannot be cancelled. If staging stalls, unblock the
      // workspace but keep ownership of native events until this check ends.
      const deadline = setTimeout(() => reject(new Error("Native staging timed out")), 90_000);
      const complete = (error?: Error) => {
        nativeStagePending = false;
        clearTimeout(deadline);
        autoUpdater.off("update-downloaded", downloaded);
        autoUpdater.off("update-not-available", unavailable);
        autoUpdater.off("error", failed);
        if (error) reject(error);
        else resolve();
      };
      const downloaded = () => complete();
      const unavailable = () => complete(new Error("Update archive was not staged"));
      const failed = (error: Error) => complete(error);
      autoUpdater.once("update-downloaded", downloaded);
      autoUpdater.once("update-not-available", unavailable);
      autoUpdater.once("error", failed);
      try {
        autoUpdater.setFeedURL({ url: base + route });
        autoUpdater.checkForUpdates();
      } catch (error) { complete(error instanceof Error ? error : new Error("Unable to stage update")); }
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
