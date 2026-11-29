// TODO #5: no 1 GiB cap on saved attachments, up to 1000 parts, whole-file SHA-256 for any size (web/files.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import "../../web/files.js";
import worker, { _resetRateLimiter, DEFAULT_PART } from "../src/index.js";
import { MAX_PARTS } from "../src/artifacts.js";

const F = globalThis.AgentFiles;
const ORIGIN = "https://silicon-valley-mafia.github.io";
const env = {
  ALLOWED_ORIGINS: ORIGIN,
  DIRECTLINE_SECRET: "test-secret",
  ACCESS_CODE: "open-sesame",
  LOG_REPO: "silicon-valley-mafia/agent-webchat-logs",
  LOG_REPO_TOKEN: "gh-token",
  ARTIFACT_REPO: "silicon-valley-mafia/artifacts-10",
  ARTIFACT_MAX_BYTES: "0",
  OWNER_NAME: "Deepesh",
};
const sha = (u8) => crypto.createHash("sha256").update(u8).digest("hex");
const begin = (size, e = env) => worker.fetch(new Request("https://w.example/artifact", {
  method: "POST",
  headers: { Origin: ORIGIN, "X-Access-Code": "open-sesame", "CF-Connecting-IP": "8.8.8.8", "Content-Type": "application/json" },
  body: JSON.stringify({ op: "begin", conversationId: "Conv-1", name: "huge.iso", size }),
}), e);

test("#5 Sha256: matches node:crypto for every padding edge and any chunking", () => {
  for (const n of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 65536 + 7]) {
    const d = new Uint8Array(crypto.randomBytes(n));
    assert.equal(new F.Sha256().update(d).hex(), sha(d), "one shot, " + n + " bytes");
    const h = new F.Sha256();
    for (let i = 0; i < n; i += 37) h.update(d.subarray(i, i + 37));
    assert.equal(h.hex(), sha(d), "37-byte chunks, " + n + " bytes");
  }
  assert.equal(new F.Sha256().update(new TextEncoder().encode("abc")).hex(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("#5 Sha256: a 3 MiB file in uneven slices equals the one-shot hash", () => {
  const d = new Uint8Array(crypto.randomBytes(3 * 1048576 + 11));
  const h = new F.Sha256();
  let i = 0;
  for (const step of [1, 4095, 1048576, 7, 999999]) { h.update(d.subarray(i, i + step)); i += step; }
  h.update(d.subarray(i));
  assert.equal(h.hex(), sha(d));
});

test("#5 uploadArtifact: whole-file hash is incremental and sent for every size; part sizes and hashes kept", async () => {
  const data = new Uint8Array(crypto.randomBytes(5000));
  const f = new File([data], "x.bin");
  const art = { uploadId: "20261129-064500-ab12", parts: 4, partBytes: 1500, folder: "x" };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: init.body instanceof Blob ? await init.body.text() : init.body });
    return Response.json({ ok: true });
  };
  const res = await F.uploadArtifact({ base: "https://w", code: "c", conversationId: "Conv-1" }, f, art);
  assert.deepEqual(res, { ok: true, saved: 4, parts: 4 });
  const man = JSON.parse(calls[calls.length - 1].body);
  assert.equal(man.sha256, sha(data), "no 256 MiB rule any more: hash always present");
  assert.deepEqual(man.parts.map((p) => p.bytes), [1500, 1500, 1500, 500]);
  assert.equal(man.parts[3].sha256, sha(data.subarray(4500)));
  const puts = calls.filter((c) => c.url.includes("/artifact/put"));
  const rebuilt = Buffer.concat(puts.map((c) => Buffer.from(JSON.parse(c.body).content, "base64")));
  assert.deepEqual(new Uint8Array(rebuilt), data);
});

test("#5 Worker: no size cap by default, 1000 parts max, a positive ARTIFACT_MAX_BYTES still caps", async () => {
  _resetRateLimiter();
  assert.equal(MAX_PARTS, 1000);
  const big = await begin(8 * 1024 ** 3);
  assert.equal(big.status, 200, "8 GiB accepted");
  const j = await big.json();
  assert.equal(j.parts, Math.ceil((8 * 1024 ** 3) / DEFAULT_PART));
  assert.equal(j.names[0], "huge.iso.part001of118");
  const unset = await begin(3 * 1024 ** 3, { ...env, ARTIFACT_MAX_BYTES: undefined });
  assert.equal(unset.status, 200, "unset = no cap too");
  const tooMany = await begin((MAX_PARTS + 1) * DEFAULT_PART);
  assert.equal(tooMany.status, 413);
  const t = await tooMany.json();
  assert.equal(t.max, null, "no byte cap to report");
  assert.equal(t.maxParts, 1000);
  const capped = await begin(2 * 1024 ** 3, { ...env, ARTIFACT_MAX_BYTES: "1073741824" });
  assert.equal(capped.status, 413);
  assert.equal((await capped.json()).max, 1073741824);
});
