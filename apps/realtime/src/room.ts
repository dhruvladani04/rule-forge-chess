import { DurableObject } from "cloudflare:workers";
import { handleMessage } from "./messages";

// One object per room. Uses the hibernation WebSocket API so idle rooms cost nothing (ADR-005).
export class Room extends DurableObject {
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== "string") return ws.close(1003, "text only");
    ws.send(handleMessage(message));
  }

  override webSocketClose(ws: WebSocket): void {
    // Never echo the client's code: reserved codes such as 1005 are invalid to send.
    ws.close(1000, "bye");
  }
}
