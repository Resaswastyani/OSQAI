import { serve } from "@hono/node-server";
import { startScheduler } from "./analysis/jobs.ts";
import { createApp } from "./app.ts";
import { EmailService, logTransport, smtpTransport } from "./channels/email.ts";
import { noStt } from "./channels/stt.ts";
import { WhatsAppClient } from "./channels/whatsapp.ts";
import { loadConfig } from "./config.ts";
import { createDb } from "./db/db.ts";
import { migrate } from "./db/schema.ts";
import { consoleLogger, type Deps } from "./deps.ts";
import { missingKeyLlm, OpenRouterClient } from "./llm/openrouter.ts";

const config = loadConfig();
const log = consoleLogger;

const db = await createDb(config.DATABASE_URL);
const applied = await migrate(db);
if (applied.length) log.info(`Migrasi database diterapkan: ${applied.join(", ")}`);

const llm = config.OPENROUTER_API_KEY
  ? new OpenRouterClient({
      apiKey: config.OPENROUTER_API_KEY,
      baseUrl: config.OPENROUTER_BASE_URL,
      appName: config.APP_NAME,
      appUrl: config.APP_URL || undefined,
      dataCollection: config.OPENROUTER_DATA_COLLECTION,
      maxAttempts: config.LLM_MAX_ATTEMPTS,
      timeoutMs: config.LLM_TIMEOUT_MS,
      onFallback: ({ error, nextChain }) => log.warn(`AI gagal (${error.message}); coba lagi mulai dari ${nextChain[0]}`),
    })
  : missingKeyLlm;

const wa = new WhatsAppClient(
  {
    phoneNumberId: config.WA_PHONE_NUMBER_ID,
    accessToken: config.WA_ACCESS_TOKEN,
    graphVersion: config.WA_GRAPH_VERSION,
    templateLang: config.WA_TEMPLATE_LANG,
  },
  log,
);

const email = new EmailService({
  db,
  from: config.EMAIL_FROM,
  autoTemplates: config.AUTO_EMAIL_TEMPLATES,
  transport: config.SMTP_HOST
    ? smtpTransport({ host: config.SMTP_HOST, port: config.SMTP_PORT, user: config.SMTP_USER, pass: config.SMTP_PASS })
    : logTransport(log),
  log,
});

const deps: Deps = { config, db, llm, wa, email, stt: noStt, log, now: () => Date.now() };

if (!config.OPENROUTER_API_KEY) log.warn("OPENROUTER_API_KEY kosong: Queen AI tidak bisa menjawab.");
if (!wa.live) log.warn("WhatsApp belum tersambung: pesan keluar hanya ditulis ke log. Uji lewat menu WhatsApp > Simulasi.");
if (!config.SMTP_HOST) log.warn("SMTP kosong: email hanya ditulis ke log.");

serve({ fetch: createApp(deps, { webDist: "./web/dist" }).fetch, port: config.PORT }, (info) => {
  log.info(`QDAI jalan di http://localhost:${info.port}  |  database: ${db.kind}  |  model utama: ${config.MODELS_INTERNAL[0]}`);
});

if (config.JOBS_ENABLED) {
  const jobs = startScheduler(deps);
  log.info(`Jadwal otomatis aktif: ${jobs.map((j) => j.name).join(", ")} (${config.TIMEZONE})`);
}

const shutdown = async () => {
  await db.close().catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
