import { Receiver } from "@upstash/qstash";

export type VerifyResult = { ok: true } | { ok: false; reason: string };

/**
 * Verifies a QStash webhook. Returns a result instead of throwing so the route can answer 401.
 * The next signing key is accepted too, so key rotation never drops jobs.
 */
export async function verifyQStash(
  req: { signature: string | null; body: string; url: string },
  keys: { current: string | undefined; next: string | undefined },
): Promise<VerifyResult> {
  if (!keys.current || !keys.next) return { ok: false, reason: "signing keys not configured" };
  if (!req.signature) return { ok: false, reason: "missing Upstash-Signature header" };
  const receiver = new Receiver({ currentSigningKey: keys.current, nextSigningKey: keys.next });
  try {
    const valid = await receiver.verify({ signature: req.signature, body: req.body, url: req.url });
    return valid ? { ok: true } : { ok: false, reason: "invalid signature" };
  } catch {
    return { ok: false, reason: "invalid signature" };
  }
}
