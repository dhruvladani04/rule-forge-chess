import { Room } from "./room";

export { Room };

interface Env {
  ROOM: DurableObjectNamespace;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const match = /^\/room\/([A-Za-z0-9_-]{1,64})$/.exec(new URL(request.url).pathname);
    if (!match?.[1]) return new Response("Not found", { status: 404 });
    return env.ROOM.get(env.ROOM.idFromName(match[1])).fetch(request);
  },
} satisfies ExportedHandler<Env>;
