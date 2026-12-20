import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { execFileSync, execSync } from "node:child_process";
import {
  fetchJson,
  downloadAndExtract,
  downloadFile,
  extractArchive,
  makeExecutable,
} from "./download.js";

export const FFMPEG_CACHE_DIR = resolve(homedir(), ".webreel", "bin", "ffmpeg");

// BtbN/FFmpeg-Builds: linked from ffmpeg.org, built via GitHub Actions.
// Covers Linux (x64, arm64) and Windows (x64).
const BTBN_BASE = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest";

export function btbnAssetName(): string | null {
  const { platform, arch } = process;
  if (platform === "linux" && arch === "arm64")
    return "ffmpeg-n7.1-latest-linuxarm64-gpl-7.1.tar.xz";
  if (platform === "linux") return "ffmpeg-n7.1-latest-linux64-gpl-7.1.tar.xz";
  if (platform === "win32") return "ffmpeg-n7.1-latest-win64-gpl-7.1.zip";
  return null;
}

// evermeet.cx: linked from ffmpeg.org, macOS x64 static builds.
// Runs on ARM64 Macs via Rosetta 2.
const EVERMEET_API = "https://evermeet.cx/ffmpeg/info/ffmpeg/release";

export function binaryName(): string {
  return process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
}

function systemFfmpeg(): string | null {
  try {
    execSync("ffmpeg -version", { stdio: "pipe" });
    return "ffmpeg";
  } catch {
    return null;
  }
}

export function findBinaryInDir(dir: string, name: string): string | null {
  if (!existsSync(dir)) return null;
  const direct = resolve(dir, name);
  if (existsSync(direct)) return direct;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const binPath = resolve(dir, entry.name, "bin", name);
        if (existsSync(binPath)) return binPath;
        const flat = resolve(dir, entry.name, name);
        if (existsSync(flat)) return flat;
      }
    }
  } catch (err) {
    console.warn(`Failed to scan directory ${dir} for ${name}:`, err);
    return null;
  }
  return null;
}

async function downloadBtbn(cacheDir: string): Promise<string> {
  const asset = btbnAssetName();
  if (!asset) throw new Error("No BtbN build for this platform");

  const url = `${BTBN_BASE}/${asset}`;
  await downloadAndExtract(url, cacheDir, "ffmpeg");

  const bin = binaryName();
  const found = findBinaryInDir(cacheDir, bin);
  if (found) {
    makeExecutable(found);
    return found;
  }
  throw new Error("Downloaded ffmpeg but could not locate binary");
}

async function downloadEvermeet(cacheDir: string): Promise<string> {
  const info = (await fetchJson(EVERMEET_API)) as {
    download: { zip: { url: string } };
  };
  const url = info.download.zip.url;
  const archivePath = resolve(cacheDir, "_download.zip");

  await downloadFile(url, archivePath, "ffmpeg");
  extractArchive(archivePath, cacheDir);
  unlinkSync(archivePath);

  const bin = resolve(cacheDir, "ffmpeg");
  if (existsSync(bin)) {
    makeExecutable(bin);
    return bin;
  }
  throw new Error("Downloaded ffmpeg but could not locate binary");
}

function canRunFfmpeg(binary: string): boolean {
  try {
    execFileSync(binary, ["-version"], { stdio: "ignore", timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

async function ensureAppleSiliconFfmpeg(cached: string | null): Promise<string> {
  if (cached && canRunFfmpeg(cached)) return cached;

  const system = systemFfmpeg();
  if (system) return system;

  const message =
    "No usable ffmpeg found on Apple Silicon. Install a native arm64 ffmpeg on PATH " +
    "or set FFMPEG_PATH to its executable. The automatic macOS download requires Rosetta 2.";
  if (cached) throw new Error(message);

  // Preserve the first-run download on machines that can execute it through Rosetta.
  try {
    const downloaded = await downloadEvermeet(FFMPEG_CACHE_DIR);
    if (canRunFfmpeg(downloaded)) return downloaded;
  } catch (err) {
    throw new Error(message, { cause: err });
  }
  throw new Error(message);
}

export async function ensureFfmpeg(): Promise<string> {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;

  const bin = findBinaryInDir(FFMPEG_CACHE_DIR, binaryName());
  if (process.platform === "darwin" && process.arch === "arm64") {
    return ensureAppleSiliconFfmpeg(bin);
  }
  if (bin) return bin;

  try {
    if (process.platform === "darwin") {
      return await downloadEvermeet(FFMPEG_CACHE_DIR);
    }
    return await downloadBtbn(FFMPEG_CACHE_DIR);
  } catch (err) {
    const sys = systemFfmpeg();
    if (sys) return sys;
    throw new Error(
      `Failed to download ffmpeg and no system ffmpeg found: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}
