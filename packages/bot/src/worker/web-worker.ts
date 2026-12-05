// Browser Web Worker entry (FR-BOT-8). Bundlers load it with new Worker(new URL(...), { type: "module" }).
import { handleBotRequest, type BotRequest } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: { data: BotRequest }) => void) | null;
  postMessage(msg: unknown): void;
}
declare const self: WorkerScope;
declare const performance: { now(): number };

self.onmessage = (e) => self.postMessage(handleBotRequest(e.data, () => performance.now()));
