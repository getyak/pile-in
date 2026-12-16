// Package the local Mac app or sign and notarize a distribution build.
import { packager } from "@electron/packager";
import { createReadStream, existsSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { cp, mkdtemp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspectMacSigning, loadMacSigning, macSigningOptions } from "./macos-signing.mjs";
import { connectorProfile, verifyConnectorBuild } from "./connector-build.mjs";
import { desktopSource } from "../../dev/desktop-test-env.mjs";

if (process.platform !== "darwin") throw new Error("Build this local macOS app on a Mac.");
const directory = dirname(fileURLToPath(import.meta.url));
const profile = connectorProfile();
const signing = await loadMacSigning();
const notaryProfile = process.env.AGENTROOM_MAC_NOTARY_PROFILE;
const releaseKeychain = process.env.AGENTROOM_MAC_RELEASE_KEYCHAIN;
if (notaryProfile && profile !== "core") throw new Error("Notarization requires a Core package");
if (notaryProfile && signing.identity === "-") throw new Error("Distribution requires a pinned Developer ID Application certificate.");
const require = createRequire(import.meta.url);
const pkg = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
const electronVersion = pkg.devDependencies.electron;
if (!/^\d+\.\d+\.\d+$/.test(electronVersion)) throw new Error("Pin the Electron version before packaging.");
const out = resolve(process.env.AGENTSTUDIO_MAC_OUTPUT || join(directory, "dist"));
const productName = "Pile In";
const outputDirectory = join(out, `AgentRoom-darwin-${process.arch}`);
const bundle = join(outputDirectory, "AgentRoom.app");
const buildDir = resolve(process.env.AGENTSTUDIO_MAC_BUILD_DIR || join(directory, "out"));
if (process.env.AGENTSTUDIO_MAC_BUILD_DIR) {
  const built = JSON.parse(await readFile(join(buildDir, "main/build-info.json"), "utf8"));
  const source = desktopSource(resolve(directory, "../.."));
  if (built.revision !== source.revision || built.fingerprint !== source.fingerprint) {
    throw new Error("External Electron build does not match this checkout.");
  }
}
const zipDirectory = process.env.ELECTRON_ZIP_DIR;
if (zipDirectory) {
  const name = `electron-v${electronVersion}-darwin-${process.arch}.zip`;
  const checksums = JSON.parse(await readFile(join(dirname(require.resolve("electron/package.json")), "checksums.json"), "utf8"));
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(join(zipDirectory, name))) digest.update(chunk);
  const actual = digest.digest("hex");
  if (actual !== checksums[name]) throw new Error("The local Electron archive does not match its pinned checksum.");
}

// Main and utility code are bundled or use built-in Node modules. A staging
// directory with no node_modules prevents accidentally shipping local profiles.
const main = await readFile(join(buildDir, "main/index.js"), "utf8");
const allowed = new Set([...builtinModules, ...builtinModules.map(name => `node:${name}`), "electron"]);
for (const match of main.matchAll(/require\(["']([^"']+)["']\)/g)) {
  if (!match[1].startsWith(".") && !allowed.has(match[1])) throw new Error(`Unbundled main dependency: ${match[1]}`);
}
if (existsSync(outputDirectory)) throw new Error(`Package already exists: ${outputDirectory}`);
await mkdir(out, { recursive: true });
const stage = await mkdtemp(join(out, ".pile-in-package-"));
try {
  const app = join(stage, "app");
  await mkdir(app);
  await cp(buildDir, join(app, "out"), { recursive: true });
  verifyConnectorBuild(join(app, "out"), profile);
  await writeFile(join(app, "package.json"), JSON.stringify({
    name: "agentstudio", productName: "AgentRoom", version: pkg.version,
    private: true, main: "out/main/index.js",
  }, null, 2));
  const paths = await packager({
    // Packager gives CFBundleName and the Electron helpers the same prefix.
    dir: app, out: stage, platform: "darwin", arch: process.arch,
    name: productName, executableName: "AgentRoom",
    appBundleId: "com.cubxxw.agentstudio", appVersion: pkg.version,
    electronVersion, ...(zipDirectory ? { electronZipDir: zipDirectory } : {}),
    icon: join(directory, "resources/icon.icns"),
    asar: false, prune: false, overwrite: false,
    darwinDarkModeSupport: true,
    protocols: [{ name: "Pile In invitation", schemes: ["agentroom"] }],
    extendInfo: { AgentRoomUpdateArchitecture: process.arch, NSMicrophoneUsageDescription: "录制要发送到聊天会话的语音消息。" },
    extraResource: [resolve(directory, "../../LICENSE")],
    afterCopyExtraResources: [async ({ buildPath }) => {
      // Packager uses the executable name as CFBundleDisplayName.
      const info = join(buildPath, `${productName}.app`, "Contents", "Info.plist");
      execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :CFBundleDisplayName ${productName}`, info]);
    }],
    osxSign: { ...macSigningOptions(signing, Boolean(notaryProfile), `${productName}.app`), ...(releaseKeychain ? { keychain: releaseKeychain } : {}) },
    ...(notaryProfile ? {
      osxNotarize: { keychainProfile: notaryProfile, ...(releaseKeychain ? { keychain: releaseKeychain } : {}) },
    } : {}),
  });
  if (paths.length !== 1) throw new Error("Expected exactly one local application bundle.");
  const [packagedDirectory] = paths;
  const packagedBundle = join(packagedDirectory, `${productName}.app`);
  const info = join(packagedBundle, "Contents", "Info.plist");
  for (const key of ["CFBundleDisplayName", "CFBundleName"]) {
    if (execFileSync("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, info], { encoding: "utf8" }).trim() !== productName) {
      throw new Error(`Unexpected Mac display name in ${key}.`);
    }
  }
  // Older updaters expect AgentRoom.app at the root of the release archive.
  const updateBundle = join(packagedDirectory, "AgentRoom.app");
  await rename(packagedBundle, updateBundle);
  const signatureReceipt = await inspectMacSigning(updateBundle, signing, Boolean(notaryProfile));
  if (notaryProfile) execFileSync("/usr/bin/xcrun", ["stapler", "validate", updateBundle], { stdio: "pipe" });
  const ui = await readFile(join(updateBundle, "Contents/Resources/app/out/renderer/personal/index.html"));
  const receipt = {
    connectorProfile: profile,
    bundle, electron: electronVersion, arch: process.arch,
    ...signatureReceipt, hardenedRuntime: Boolean(notaryProfile), notarized: Boolean(notaryProfile),
    uiEntrySha256: createHash("sha256").update(ui).digest("hex"),
    sourceRef: execFileSync("git", ["rev-parse", "HEAD"], { cwd: directory, encoding: "utf8" }).trim(),
    dirty: Boolean(execFileSync("git", ["status", "--porcelain"], { cwd: directory, encoding: "utf8" }).trim()),
  };
  await writeFile(join(packagedDirectory, "build-receipt.json"), JSON.stringify(receipt, null, 2));
  await rename(packagedDirectory, outputDirectory);
  console.log(JSON.stringify(receipt));
} finally {
  await rm(stage, { recursive: true, force: true });
}
