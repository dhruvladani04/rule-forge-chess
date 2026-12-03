import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handleMessage } from "../src/messages";

describe("realtime Room", () => {
  it("M0: handleMessage echoes hello", () => {
    expect(handleMessage("hello")).toBe("hello from rf-realtime");
  });

  it("M0: a WebSocket client gets the hello echo from the Durable Object", async () => {
    const res = await SELF.fetch("https://example.com/room/abc", {
      headers: { Upgrade: "websocket" },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket;
    if (!ws) throw new Error("expected a WebSocket in the upgrade response");
    ws.accept();
    const reply = new Promise<string>((resolve) =>
      ws.addEventListener("message", (e) => resolve(String(e.data))),
    );
    ws.send("hello");
    expect(await reply).toBe("hello from rf-realtime");
    ws.close();
  });

  it("M0: a non-WebSocket request to a room is refused", async () => {
    const res = await SELF.fetch("https://example.com/room/abc");
    expect(res.status).toBe(426);
  });

  it("M0: unknown paths are 404", async () => {
    expect((await SELF.fetch("https://example.com/nope")).status).toBe(404);
  });
});
