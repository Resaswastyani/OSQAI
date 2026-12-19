import { EmailService, type EmailTransport } from "../src/channels/email.ts";
import { noStt } from "../src/channels/stt.ts";
import { WhatsAppClient } from "../src/channels/whatsapp.ts";
import { loadConfig } from "../src/config.ts";
import { createDb } from "../src/db/db.ts";
import { migrate } from "../src/db/schema.ts";
import type { Deps, Logger } from "../src/deps.ts";
import type { ChatRequest, ChatResult, LlmClient } from "../src/llm/types.ts";
import { seedDemo } from "../src/scripts/seed-demo.ts";

/** Password akun demo khusus tes (database di memori, hilang setelah tes). */
export const TEST_DEMO_PASSWORD = "uji-demo-lokal";

export const silent: Logger = { info() {}, warn() {}, error() {} };

/** LLM palsu: setiap panggilan mengambil langkah berikutnya dari skrip. */
export function scripted(steps: ((req: ChatRequest) => ChatResult)[]): LlmClient & { calls: ChatRequest[] } {
  const calls: ChatRequest[] = [];
  return {
    calls,
    async chat(req) {
      calls.push(structuredClone(req));
      const step = steps[calls.length - 1];
      if (!step) throw new Error(`Skrip LLM habis pada panggilan ke-${calls.length}`);
      return step(req);
    },
  };
}

export const toolCall =
  (name: string, args: unknown, id = `call_${name}`) =>
  (): ChatResult => ({
    message: { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }] },
    model: "test/model",
  });

export const say = (text: string) => (): ChatResult => ({ message: { role: "assistant", content: text }, model: "test/model" });

export const failingLlm: LlmClient = {
  async chat() {
    throw new Error("semua model gagal");
  },
};

export async function makeDeps(llm: LlmClient, opts: { seed?: boolean } = {}) {
  const db = await createDb("pglite:memory");
  await migrate(db);
  if (opts.seed !== false) await db.tx((q) => seedDemo(q, TEST_DEMO_PASSWORD));
  const config = loadConfig({ COMPANY_NAME: "PT Uji", OPENROUTER_API_KEY: "test", DATABASE_URL: "pglite:memory" });
  const sentEmails: { to: string; subject: string; text: string }[] = [];
  const transport: EmailTransport = {
    live: true,
    async send(m) {
      sentEmails.push(m);
    },
  };
  const wa = new WhatsAppClient({ phoneNumberId: "", accessToken: "", graphVersion: "v23.0", templateLang: "id" }, silent);
  const email = new EmailService({ db, from: "QDAI <uji@example.com>", autoTemplates: config.AUTO_EMAIL_TEMPLATES, transport, log: silent });
  const deps: Deps = { config, db, llm, wa, email, stt: noStt, log: silent, now: () => Date.now() };
  return { deps, sentEmails, close: () => db.close() };
}
