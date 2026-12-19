import assert from "node:assert/strict";
import { test } from "node:test";
import { LlmError, OpenRouterClient, rotate } from "../src/llm/openrouter.ts";

const CHAIN = ["anthropic/claude-opus-5.5", "openai/gpt-6.2-sol", "google/gemini-4-hydrogen"];

function fakeFetch(responses: (Response | Error)[]) {
  const bodies: any[] = [];
  const impl = (async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const next = responses.shift();
    if (!next) throw new Error("tidak ada respons lagi");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { impl, bodies };
}

const ok = (model: string, content = "halo") =>
  new Response(JSON.stringify({ model, choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), { status: 200 });
const err = (status: number, message = "x") => new Response(JSON.stringify({ error: { code: status, message } }), { status });

test("rotate memutar urutan model", () => {
  assert.deepEqual(rotate(CHAIN, 1), [CHAIN[1], CHAIN[2], CHAIN[0]]);
  assert.deepEqual(rotate(CHAIN, 3), CHAIN);
});

test("mengirim seluruh urutan model, routing provider, dan tanpa penyimpanan data", async () => {
  const f = fakeFetch([ok(CHAIN[0]!)]);
  const c = new OpenRouterClient({ apiKey: "k", fetchImpl: f.impl, sleep: async () => {} });
  const res = await c.chat({ chain: CHAIN, messages: [{ role: "user", content: "hai" }] });
  assert.equal(res.model, CHAIN[0]);
  assert.deepEqual(f.bodies[0].models, CHAIN);
  assert.equal(f.bodies[0].model, CHAIN[0]);
  assert.equal(f.bodies[0].provider.data_collection, "deny");
  assert.equal(f.bodies[0].provider.require_parameters, true);
});

test("kena limit (429) -> coba lagi mulai dari model berikutnya", async () => {
  const f = fakeFetch([err(429, "rate limited"), ok(CHAIN[1]!)]);
  const fallbacks: string[] = [];
  const c = new OpenRouterClient({ apiKey: "k", fetchImpl: f.impl, sleep: async () => {}, onFallback: (i) => fallbacks.push(i.nextChain[0]!) });
  const res = await c.chat({ chain: CHAIN, messages: [{ role: "user", content: "hai" }] });
  assert.equal(res.model, CHAIN[1]);
  assert.equal(f.bodies[1].model, CHAIN[1]);
  assert.deepEqual(fallbacks, [CHAIN[1]]);
});

test("error di body dengan HTTP 200 dan jaringan putus juga dicoba ulang", async () => {
  const f = fakeFetch([new Response(JSON.stringify({ error: { code: 502, message: "provider down" } }), { status: 200 }), new TypeError("fetch failed"), ok(CHAIN[2]!)]);
  const c = new OpenRouterClient({ apiKey: "k", fetchImpl: f.impl, sleep: async () => {} });
  const res = await c.chat({ chain: CHAIN, messages: [{ role: "user", content: "hai" }] });
  assert.equal(res.model, CHAIN[2]);
  assert.equal(f.bodies.length, 3);
});

test("saldo habis (402) tidak dicoba ulang dan pesannya jelas", async () => {
  const f = fakeFetch([err(402, "insufficient credits")]);
  const c = new OpenRouterClient({ apiKey: "k", fetchImpl: f.impl, sleep: async () => {} });
  await assert.rejects(c.chat({ chain: CHAIN, messages: [{ role: "user", content: "hai" }] }), (e: unknown) => {
    assert.ok(e instanceof LlmError);
    assert.equal(e.status, 402);
    assert.match(e.message, /Saldo/);
    return true;
  });
  assert.equal(f.bodies.length, 1);
});

test("402 'can only afford' diulang sekali dengan max_tokens lebih kecil", async () => {
  const bodies: any[] = [];
  const client = new OpenRouterClient({
    apiKey: "k",
    sleep: async () => {},
    fetchImpl: async (_u, init) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      if (bodies.length === 1)
        return new Response(
          JSON.stringify({ error: { code: 402, message: "You requested up to 3000 tokens, but can only afford 1200." } }),
          { status: 402 },
        );
      return new Response(
        JSON.stringify({ model: body.model, choices: [{ finish_reason: "stop", message: { role: "assistant", content: "ok" } }] }),
        { status: 200 },
      );
    },
  });
  const r = await client.chat({ chain: ["a/x", "b/y"], messages: [{ role: "user", content: "hi" }], maxTokens: 3000 });
  assert.equal(r.message.content, "ok");
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].max_tokens, 1100);
});
