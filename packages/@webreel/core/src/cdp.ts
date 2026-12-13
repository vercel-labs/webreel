import { once, type EventEmitter } from "node:events";
import CDP from "chrome-remote-interface";
import type { CDPClient } from "./types.js";

export async function connectCDP(port: number): Promise<CDPClient> {
  return (await CDP({ port })) as unknown as CDPClient;
}

/** Open a recording tab in a browser whose lifetime is managed elsewhere. */
export async function connectRemoteCDP(endpoint: string): Promise<CDPClient> {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("WEBREEL_CDP_ENDPOINT must be a browser WebSocket URL");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && loopback)) {
    throw new Error("Use a wss:// browser endpoint, or ws:// on loopback");
  }
  if (url.username || url.password || url.hash) {
    throw new Error("The browser WebSocket URL cannot contain userinfo or a fragment");
  }

  let client: CDP.Client;
  try {
    client = await CDP({ target: url.href, local: true });
  } catch {
    throw new Error("Could not connect to the configured browser WebSocket");
  }

  let targetId: string | undefined;
  try {
    const { userAgent } = await client.Browser.getVersion();
    ({ targetId } = await client.Target.createTarget({ url: "about:blank" }));
    const { sessionId } = await client.Target.attachToTarget({
      targetId,
      flatten: true,
    });
    const ownedTargetId = targetId;
    return {
      modifierKey: /\bMacintosh\b/.test(userAgent) ? "cmd" : "ctrl",
      async close() {
        try {
          const { success } = await client.Target.closeTarget({
            targetId: ownedTargetId,
          });
          if (!success) throw new Error("Chrome could not close the recording tab");
        } finally {
          await client.close();
        }
      },
      Runtime: {
        enable: () => client.send("Runtime.enable", undefined, sessionId),
        evaluate: (params) => client.Runtime.evaluate(params, sessionId),
      },
      Page: {
        enable: () => client.send("Page.enable", undefined, sessionId),
        async navigate(params) {
          const { errorText } = await client.Page.navigate(params, sessionId);
          if (errorText) throw new Error(errorText);
        },
        async loadEventFired() {
          await once(
            client as CDP.Client & EventEmitter,
            `Page.loadEventFired.${sessionId}`,
            {
              signal: AbortSignal.timeout(30_000),
            },
          );
        },
        captureScreenshot: (params) =>
          client.Page.captureScreenshot(
            params as Parameters<CDP.Client["Page"]["captureScreenshot"]>[0],
            sessionId,
          ),
      },
      Input: {
        dispatchMouseEvent: (params) =>
          client.Input.dispatchMouseEvent(
            params as Parameters<CDP.Client["Input"]["dispatchMouseEvent"]>[0],
            sessionId,
          ),
        dispatchKeyEvent: (params) =>
          client.Input.dispatchKeyEvent(
            params as Parameters<CDP.Client["Input"]["dispatchKeyEvent"]>[0],
            sessionId,
          ),
      },
      Emulation: {
        setDeviceMetricsOverride: (params) =>
          client.Emulation.setDeviceMetricsOverride(params, sessionId),
      },
      DOM: {
        enable: () => client.DOM.enable({}, sessionId),
      },
    };
  } catch {
    if (targetId) await client.Target.closeTarget({ targetId }).catch(() => {});
    await client.close().catch(() => {});
    throw new Error("Could not open a recording tab in the configured browser");
  }
}
