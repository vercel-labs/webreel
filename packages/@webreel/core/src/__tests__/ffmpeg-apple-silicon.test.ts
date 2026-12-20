import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { execFileSync, execSync } from "node:child_process";
import { resolve } from "node:path";
import { downloadFile, fetchJson } from "../download.js";
import { ensureFfmpeg, FFMPEG_CACHE_DIR } from "../ffmpeg.js";

vi.mock("node:fs", () => ({ existsSync: vi.fn(), unlinkSync: vi.fn() }));
vi.mock("node:child_process", () => ({ execFileSync: vi.fn(), execSync: vi.fn() }));
vi.mock("../download.js", () => ({
  downloadFile: vi.fn(),
  extractArchive: vi.fn(),
  fetchJson: vi.fn(),
  makeExecutable: vi.fn(),
}));

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const arch = Object.getOwnPropertyDescriptor(process, "arch")!;
const cached = resolve(FFMPEG_CACHE_DIR, "ffmpeg");

describe("ensureFfmpeg on Apple Silicon", () => {
  beforeEach(() => {
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
    Object.defineProperty(process, "arch", { ...arch, value: "arm64" });
    vi.stubEnv("FFMPEG_PATH", undefined);
    vi.mocked(existsSync).mockReturnValue(false);
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", platform);
    Object.defineProperty(process, "arch", arch);
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses native ffmpeg from PATH when an incompatible cached binary cannot execute", async () => {
    vi.mocked(existsSync).mockImplementation(
      (path) => path === FFMPEG_CACHE_DIR || path === cached,
    );
    vi.mocked(execFileSync).mockImplementation(() => {
      throw Object.assign(new Error("bad CPU type"), { errno: -86 });
    });

    await expect(ensureFfmpeg()).resolves.toBe("ffmpeg");
    expect(execFileSync).toHaveBeenCalledWith(cached, ["-version"], expect.any(Object));
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("prefers an installed executable over an Intel download on first run", async () => {
    await expect(ensureFfmpeg()).resolves.toBe("ffmpeg");
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("preserves an already usable cached executable", async () => {
    vi.mocked(existsSync).mockImplementation(
      (path) => path === FFMPEG_CACHE_DIR || path === cached,
    );

    await expect(ensureFfmpeg()).resolves.toBe(cached);
    expect(execSync).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "checks a fresh download before returning it (can run: %s)",
    async (runs) => {
      vi.mocked(execSync).mockImplementation(() => {
        throw new Error("ffmpeg not found on PATH");
      });
      vi.mocked(fetchJson).mockResolvedValue({
        download: { zip: { url: "https://example.test/ffmpeg.zip" } },
      });
      vi.mocked(downloadFile).mockImplementation(async () => {
        vi.mocked(existsSync).mockImplementation((path) => path === cached);
      });
      if (!runs) {
        vi.mocked(execFileSync).mockImplementation(() => {
          throw Object.assign(new Error("bad CPU type"), { errno: -86 });
        });
        await expect(ensureFfmpeg()).rejects.toThrow(/arm64 ffmpeg.*FFMPEG_PATH/);
      } else {
        await expect(ensureFfmpeg()).resolves.toBe(cached);
      }
    },
  );

  it("honors an explicit override without probing or downloading", async () => {
    vi.stubEnv("FFMPEG_PATH", "/example/ffmpeg");
    await expect(ensureFfmpeg()).resolves.toBe("/example/ffmpeg");
    expect(execSync).not.toHaveBeenCalled();
    expect(execFileSync).not.toHaveBeenCalled();
    expect(downloadFile).not.toHaveBeenCalled();
  });
});
