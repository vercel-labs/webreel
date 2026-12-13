import { EventEmitter } from "node:events";
import CDP from "chrome-remote-interface";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectRemoteCDP } from "../cdp.js";

vi.mock("chrome-remote-interface", () => ({ default: vi.fn() }));

const connect = vi.mocked(CDP);
const endpoint = "wss://browser.example/connect?token=fixture-secret";

function browser() {
  return Object.assign(new EventEmitter(), {
    Target: {
      createTarget: vi.fn().mockResolvedValue({ targetId: "new-tab" }),
      attachToTarget: vi.fn().mockResolvedValue({ sessionId: "recording-session" }),
      closeTarget: vi.fn().mockResolvedValue({ success: true }),
    },
    Browser: {
      getVersion: vi
        .fn()
        .mockResolvedValue({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" }),
    },
    Page: {
      navigate: vi.fn().mockResolvedValue({}),
    },
    close: vi.fn().mockResolvedValue(undefined),
  });
}

beforeEach(() => connect.mockReset());

describe("connectRemoteCDP", () => {
  it("keeps commands and load events in the recording tab and closes only that tab", async () => {
    const remote = browser();
    connect.mockResolvedValue(remote as unknown as CDP.Client);
    const recording = await connectRemoteCDP(endpoint);
    expect(recording.modifierKey).toBe("ctrl");
    expect(connect).toHaveBeenCalledWith({ target: endpoint, local: true });
    expect(remote.Target.attachToTarget).toHaveBeenCalledWith({
      targetId: "new-tab",
      flatten: true,
    });

    const loaded = recording.Page.loadEventFired();
    await recording.Page.navigate({ url: "https://example.com/" });
    expect(remote.Page.navigate).toHaveBeenCalledWith(
      { url: "https://example.com/" },
      "recording-session",
    );
    remote.emit("Page.loadEventFired.recording-session", {});
    await loaded;

    await recording.close();
    expect(remote.Target.closeTarget).toHaveBeenCalledWith({ targetId: "new-tab" });
    expect(remote.close).toHaveBeenCalledOnce();
  });

  it("closes a tab created before an attachment failure", async () => {
    const remote = browser();
    remote.Target.attachToTarget.mockRejectedValue(new Error(endpoint));
    connect.mockResolvedValue(remote as unknown as CDP.Client);

    await expect(connectRemoteCDP(endpoint)).rejects.toThrow(
      /^Could not open a recording tab in the configured browser$/,
    );
    expect(remote.Target.closeTarget).toHaveBeenCalledWith({ targetId: "new-tab" });
    expect(remote.close).toHaveBeenCalledOnce();
  });
});
