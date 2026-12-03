import { verifyQStash } from "../../../../lib/qstash";

// Background jobs arrive here from QStash (specs/11, specs/03). Signature first, always.
export async function POST(req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const body = await req.text();
  const result = await verifyQStash(
    { signature: req.headers.get("upstash-signature"), body, url: req.url },
    { current: process.env.QSTASH_CURRENT_SIGNING_KEY, next: process.env.QSTASH_NEXT_SIGNING_KEY },
  );
  if (!result.ok)
    return Response.json({ error: "unauthorized", reason: result.reason }, { status: 401 });
  // No jobs exist yet (validation chunks arrive in M6). Say so instead of pretending to succeed.
  return Response.json({ error: "job not implemented", name }, { status: 501 });
}
