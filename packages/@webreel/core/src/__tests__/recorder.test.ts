import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "node:events";
import { Recorder } from "../recorder.js";
import type { CDPClient } from "../types.js";
import type { InteractionTimeline } from "../timeline.js";

vi.mock("../ffmpeg.js", () => ({
  ensureFfmpeg: async () => "ffmpeg",
}));

vi.mock("node:child_process", () => ({
  spawn: vi.fn(() => {
    const proc = new EventEmitter() as EventEmitter & {
      stdin: EventEmitter & { writable: boolean; write: () => boolean; end: () => void };
      exitCode: number | null;
      kill: () => void;
    };
    proc.stdin = Object.assign(new EventEmitter(), {
      writable: true,
      write: () => true,
      end: () => {
        proc.exitCode = 0;
        proc.emit("close");
      },
    });
    proc.exitCode = null;
    proc.kill = () => {};
    return proc;
  }),
}));

function createTimeline(): InteractionTimeline {
  return { tick: () => {}, tickDuplicate: () => {} } as unknown as InteractionTimeline;
}

describe("Recorder captureLoop", () => {
  it("pauses between retries instead of retrying a failed capture immediately", async () => {
    const attemptTimes: number[] = [];
    let call = 0;
    const client = {
      Page: {
        captureScreenshot: async () => {
          attemptTimes.push(Date.now());
          call++;
          // Simulate a real round-trip so a successful capture can't spin the loop hot.
          await new Promise((res) => setTimeout(res, 5));
          if (call <= 3) throw new Error("Not attached to an active page");
          return { data: Buffer.from("frame").toString("base64") };
        },
      },
    } as unknown as CDPClient;

    const recorder = new Recorder(64, 64);
    recorder.setTimeline(createTimeline());
    await recorder.start(client, "/tmp/webreel-recorder-test.mp4");
    await new Promise((res) => setTimeout(res, 600));
    await recorder.stop();

    expect(call).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < 3; i++) {
      expect(attemptTimes[i] - attemptTimes[i - 1]).toBeGreaterThanOrEqual(90);
    }
  });
});
