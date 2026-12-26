import assert from "node:assert/strict";
import { test } from "node:test";
import { fallbackState, loadConfig } from "../src/config.ts";
import { FallbackLlm, LlmError, OpenRouterClient, rotate } from "../src/llm/openrouter.ts";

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

function twoServices(primary: (Response | Error)[], backup: (Response | Error)[]) {
  const p = fakeFetch(primary);
  const b = fakeFetch(backup);
  let t = 0;
  const llm = new FallbackLlm({
    primary: new OpenRouterClient({ apiKey: "k", fetchImpl: p.impl, sleep: async () => {}, maxAttempts: 1 }),
    backup: new OpenRouterClient({ apiKey: "k2", baseUrl: "https://cadangan.example/v1", openRouter: false, fetchImpl: b.impl, sleep: async () => {}, maxAttempts: 1 }),
    backupChain: ["model-cadangan"],
    now: () => t,
  });
  return { llm, p, b, tick: (ms: number) => (t += ms) };
}

test("limit atau saldo habis -> pindah ke layanan cadangan, lalu kembali setelah jeda", async () => {
  const s = twoServices([err(402, "insufficient credits"), err(429), ok(CHAIN[0]!)], [ok("model-cadangan"), ok("model-cadangan"), ok("model-cadangan")]);
  const req = { chain: CHAIN, messages: [{ role: "assistant" as const, content: "x", reasoning_details: [1] }, { role: "user" as const, content: "hai" }] };
  assert.equal((await s.llm.chat(req)).model, "model-cadangan");
  assert.equal(s.b.bodies[0].model, "model-cadangan");
  assert.equal(s.b.bodies[0].models, undefined, "field khusus OpenRouter tidak dikirim");
  assert.equal(s.b.bodies[0].provider, undefined);
  assert.equal(s.b.bodies[0].messages[0].reasoning_details, undefined);
  await s.llm.chat(req);
  assert.equal(s.p.bodies.length, 1, "selama jeda langsung ke cadangan");
  s.tick(60_001);
  assert.equal((await s.llm.chat(req)).model, "model-cadangan"); // 429
  s.tick(60_001);
  assert.equal((await s.llm.chat(req)).model, CHAIN[0]);
});

test("permintaan yang salah (400) tidak dipindah; dua layanan gagal -> kedua sebab disebut", async () => {
  const a = twoServices([err(400, "bad")], []);
  await assert.rejects(a.llm.chat({ chain: CHAIN, messages: [] }), /400/);
  assert.equal(a.b.bodies.length, 0);
  const b = twoServices([err(402, "habis")], [err(401, "kunci salah")]);
  await assert.rejects(b.llm.chat({ chain: CHAIN, messages: [] }), /Saldo.*cadangan error 401/s);
});

test("layanan cadangan hanya aktif kalau key, alamat, dan model terisi", () => {
  const base = { DATABASE_URL: "pglite:memory" };
  assert.equal(fallbackState(loadConfig(base)), "mati");
  assert.equal(fallbackState(loadConfig({ ...base, LLM_FALLBACK_API_KEY: "k", LLM_FALLBACK_BASE_URL: "", LLM_FALLBACK_MODELS: "" })), "belum_lengkap");
  const c = loadConfig({ ...base, LLM_FALLBACK_API_KEY: "k", LLM_FALLBACK_BASE_URL: "https://a.example/v1/chat/completions", LLM_FALLBACK_MODELS: "m1, m2" });
  assert.equal(fallbackState(c), "aktif");
  assert.equal(c.LLM_FALLBACK_BASE_URL, "https://a.example/v1");
  assert.deepEqual(c.LLM_FALLBACK_MODELS, ["m1", "m2"]);
});

test("Groq dipakai lebih dulu dengan urutan model sendiri; 413 pindah tanpa jeda", async () => {
  const g = fakeFetch([err(429), ok("g2"), err(413, "too large"), ok("g1")]);
  const r = fakeFetch([ok(CHAIN[0]!)]);
  const llm = new FallbackLlm({
    primary: new OpenRouterClient({ apiKey: "g", openRouter: false, label: "Groq", maxTokensCap: 1500, maxAttempts: 2, fetchImpl: g.impl, sleep: async () => {} }),
    primaryChain: ["g1", "g2"],
    backup: new OpenRouterClient({ apiKey: "k", fetchImpl: r.impl, sleep: async () => {} }),
  });
  const req = { chain: CHAIN, messages: [{ role: "user" as const, content: "hai" }], maxTokens: 3000 };
  assert.equal((await llm.chat(req)).model, "g2", "limit di satu model -> model Groq berikutnya");
  assert.deepEqual(g.bodies.map((b) => b.model), ["g1", "g2"]);
  assert.equal(g.bodies[0].max_tokens, 1500);
  assert.equal((await llm.chat(req)).model, CHAIN[0], "terlalu besar -> OpenRouter dengan urutan model aslinya");
  assert.deepEqual(r.bodies[0].models, CHAIN);
  assert.equal((await llm.chat(req)).model, "g1", "permintaan berikutnya tetap mencoba Groq");
});

test("model yang kena limit dilewati sampai jatahnya pulih", async () => {
  let now = 0;
  const limited = () => new Response(JSON.stringify({ error: { message: "limit harian" } }), { status: 429, headers: { "retry-after": "600" } });
  const g = fakeFetch([limited(), ok("g2"), ok("g2"), limited(), ok("g1")]);
  const llm = new OpenRouterClient({ apiKey: "g", openRouter: false, label: "Groq", maxAttempts: 2, fetchImpl: g.impl, sleep: async () => {}, now: () => now });
  const req = { chain: ["g1", "g2"], messages: [{ role: "user" as const, content: "hai" }] };
  await llm.chat(req);
  await llm.chat(req);
  assert.deepEqual(g.bodies.map((b) => b.model), ["g1", "g2", "g2"], "g1 tidak dicoba lagi selama masih limit");
  await assert.rejects(llm.chat(req), /limit/);
  await assert.rejects(llm.chat(req), /semua model sedang kena limit/);
  assert.equal(g.bodies.length, 4, "tidak ada permintaan sia-sia");
  now = 601_000;
  assert.equal((await llm.chat(req)).model, "g1");
});
