// Node worker_threads entry (FR-BOT-8): new Worker(new URL("./node-worker.js", import.meta.url)).
import { parentPort } from "node:worker_threads";
import { handleBotRequest, type BotRequest } from "./protocol.js";

parentPort?.on("message", (req: BotRequest) => {
  parentPort?.postMessage(handleBotRequest(req, () => performance.now()));
});
