import { createHash } from "node:crypto";
import { SignJWT } from "jose";
import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";

const CURRENT = "current-test-key";
const NEXT = "next-test-key";
const URL_ = "http://localhost:3000/api/jobs/validate";

// Signs a body exactly like QStash: HS256 JWT with iss=Upstash, sub=url, body=base64url(sha256(body)).
async function sign(body: string, key: string, url = URL_) {
  const bodyHash = createHash("sha256").update(body).digest("base64url");
  return new SignJWT({ body: bodyHash })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("Upstash")
    .setSubject(url)
    .setExpirationTime("5m")
    .setNotBefore("0s")
    .sign(new TextEncoder().encode(key));
}

const call = (body: string, signature?: string) =>
  POST(
    new Request(URL_, {
      method: "POST",
      body,
      headers: signature ? { "upstash-signature": signature } : {},
    }),
    { params: Promise.resolve({ name: "validate" }) },
  );

describe("POST /api/jobs/[name]", () => {
  beforeEach(() => {
    process.env.QSTASH_CURRENT_SIGNING_KEY = CURRENT;
    process.env.QSTASH_NEXT_SIGNING_KEY = NEXT;
  });

  it("M0: a valid signature is accepted and the unbuilt job answers 501", async () => {
    const body = JSON.stringify({ x: 1 });
    const res = await call(body, await sign(body, CURRENT));
    expect(res.status).toBe(501);
    expect(await res.json()).toEqual({ error: "job not implemented", name: "validate" });
  });

  it("M0: a body changed after signing is rejected with 401", async () => {
    const sig = await sign(JSON.stringify({ x: 1 }), CURRENT);
    expect((await call(JSON.stringify({ x: 2 }), sig)).status).toBe(401);
  });

  it("M0: a missing signature header is rejected with 401", async () => {
    expect((await call("{}")).status).toBe(401);
  });

  it("M0: a signature from an unknown key is rejected with 401", async () => {
    const body = "{}";
    expect((await call(body, await sign(body, "attacker-key"))).status).toBe(401);
  });

  it("M0: the next signing key is accepted (key rotation)", async () => {
    const body = "{}";
    expect((await call(body, await sign(body, NEXT))).status).toBe(501);
  });

  it("M0: unconfigured signing keys reject everything", async () => {
    delete process.env.QSTASH_CURRENT_SIGNING_KEY;
    const body = "{}";
    expect((await call(body, await sign(body, CURRENT))).status).toBe(401);
  });
});
