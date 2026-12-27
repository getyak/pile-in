import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isNewerVersion, maxArchiveBytes, type UpdateRelease } from "./update-release";

// Private compatibility builds are staged out of band. An index may name a
// digest, never a path, URL, command or signing authority.
export async function localMacUpdate(directory: string, current: string, arch: string): Promise<UpdateRelease | undefined> {
  const owner = process.getuid?.();
  const root = await lstat(directory);
  if (!root.isDirectory() || root.uid !== owner || (root.mode & 0o077)) throw new Error("Invalid update directory");
  const handle = await open(join(directory, "current.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.uid !== owner || stat.size > 4096) throw new Error("Invalid update index");
    const index = JSON.parse(await handle.readFile("utf8"));
    if (index?.connectorProfile !== "compatibility" || !["arm64", "x64"].includes(arch) || index.arch !== arch ||
        typeof index.version !== "string" || typeof index.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(index.sha256) ||
        !Number.isSafeInteger(index.size) || index.size <= 0 || index.size > maxArchiveBytes) throw new Error("Invalid local release");
    if (!isNewerVersion(index.version, current)) return;
    const file = join(directory, index.sha256 + ".zip");
    const archive = await lstat(file);
    if (!archive.isFile() || archive.uid !== owner || archive.size !== index.size) throw new Error("Missing local release");
    return { version: index.version, manual: false, local: true,
      archive: { url: pathToFileURL(file).href, size: index.size, sha256: index.sha256 } };
  } finally { await handle.close(); }
}
