// Menyusun semua layanan QDAI dari konfigurasi. Dipakai server biasa (main.ts) dan fungsi Vercel (vercel.ts).
import { EmailService, logTransport, smtpTransport } from "./channels/email.ts";
import { noStt } from "./channels/stt.ts";
import { WhatsAppClient } from "./channels/whatsapp.ts";
import { aiReady, fallbackState, type Config } from "./config.ts";
import { createDb } from "./db/db.ts";
import { migrate } from "./db/schema.ts";
import type { Deps, Logger } from "./deps.ts";
import type { LlmClient } from "./llm/types.ts";
import { FallbackLlm, missingKeyLlm, OpenRouterClient } from "./llm/openrouter.ts";

export async function createDeps(config: Config, log: Logger, extra: Pick<Deps, "background"> = {}): Promise<Deps> {
  const db = await createDb(config.DATABASE_URL);
  const applied = await migrate(db);
  if (applied.length) log.info(`Migrasi database diterapkan: ${applied.join(", ")}`);

  const fallback = fallbackState(config);
  const primary: LlmClient = config.OPENROUTER_API_KEY
    ? new OpenRouterClient({
        apiKey: config.OPENROUTER_API_KEY,
        baseUrl: config.OPENROUTER_BASE_URL,
        appName: config.APP_NAME,
        appUrl: config.APP_URL || undefined,
        dataCollection: config.OPENROUTER_DATA_COLLECTION,
        maxAttempts: config.LLM_MAX_ATTEMPTS,
        timeoutMs: config.LLM_TIMEOUT_MS,
        // Ada cadangan: jangan menunggu lama di layanan yang sedang kena limit.
        sleep: fallback === "aktif" ? (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 2_000))) : undefined,
        onFallback: ({ error, nextChain }) => log.warn(`AI gagal (${error.message}); coba lagi mulai dari ${nextChain[0]}`),
      })
    : missingKeyLlm;
  const router =
    fallback === "aktif"
      ? new FallbackLlm({
          primary,
          backup: new OpenRouterClient({
            apiKey: config.LLM_FALLBACK_API_KEY,
            baseUrl: config.LLM_FALLBACK_BASE_URL,
            openRouter: false,
            maxAttempts: config.LLM_MAX_ATTEMPTS,
            timeoutMs: config.LLM_TIMEOUT_MS,
          }),
          backupChain: config.LLM_FALLBACK_MODELS,
          onSwitch: (e) => log.warn(`AI utama gagal (${e.message}); pindah ke layanan cadangan ${config.LLM_FALLBACK_MODELS[0]}`),
        })
      : primary;
  // Groq lebih dulu, lalu OpenRouter, lalu layanan cadangan.
  let llm: LlmClient = router;
  if (config.GROQ_API_KEY) {
    const groq = new OpenRouterClient({
      apiKey: config.GROQ_API_KEY,
      baseUrl: config.GROQ_BASE_URL,
      openRouter: false,
      label: "Groq",
      maxTokensCap: config.GROQ_MAX_TOKENS,
      maxAttempts: config.GROQ_MODELS.length,
      timeoutMs: config.LLM_TIMEOUT_MS,
      // Limit dihitung per model: langsung pindah ke model berikutnya tanpa menunggu.
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 250))),
      onFallback: ({ error, nextChain }) => log.warn(`${error.message}; pindah ke ${nextChain[0]}`),
    });
    llm = new FallbackLlm({
      primary: groq,
      primaryChain: config.GROQ_MODELS,
      backup: router,
      onSwitch: (e) => log.warn(`Groq tidak bisa dipakai saat ini (${e.message}); pindah ke OpenRouter`),
    });
  }
  if (fallback === "belum_lengkap") {
    log.warn("AI cadangan BELUM aktif: isi LLM_FALLBACK_API_KEY, LLM_FALLBACK_BASE_URL, dan LLM_FALLBACK_MODELS sekaligus.");
  }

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

  if (!aiReady(config)) log.warn("GROQ_API_KEY dan OPENROUTER_API_KEY kosong: Queen AI tidak bisa menjawab.");
  if (!wa.live) log.warn("WhatsApp belum tersambung: pesan keluar hanya ditulis ke log. Uji lewat menu WhatsApp > Simulasi.");
  if (!config.SMTP_HOST) log.warn("SMTP kosong: email hanya ditulis ke log.");

  return { config, db, llm, wa, email, stt: noStt, log, now: () => Date.now(), ...extra };
}
