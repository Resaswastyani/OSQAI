import { existsSync } from "node:fs";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { z } from "zod";
import { handleIncomingWa } from "./agents/inbound-wa.ts";
import { isJobName, runJob } from "./analysis/jobs.ts";
import { parseWaWebhook, verifyWaSignature } from "./channels/whatsapp.ts";
import { ApprovalError } from "./core/approvals.ts";
import { safeEqual } from "./core/secrets.ts";
import { errorMessage } from "./core/util.ts";
import type { Deps } from "./deps.ts";
import { apiRoutes } from "./http/api.ts";
import { authRoutes, csrfGuard, sessionMiddleware, type AppEnv } from "./http/auth.ts";

export function createApp(deps: Deps, opts: { webDist?: string } = {}) {
  const { config, log } = deps;
  const app = new Hono();

  app.onError((e, c) => {
    if (e instanceof ApprovalError) return c.json({ error: e.message }, e.status);
    if (e instanceof z.ZodError) return c.json({ error: e.issues[0]?.message ?? "Input tidak valid", detail: e.issues }, 400);
    if (e instanceof SyntaxError) return c.json({ error: "Body harus JSON" }, 400);
    log.error(errorMessage(e));
    return c.json({ error: errorMessage(e) }, 500);
  });

  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "same-origin");
    c.header("X-Frame-Options", "DENY");
  });

  app.get("/health", (c) => c.json({ ok: true }));

  // ---------- Webhook WhatsApp ----------

  app.get("/webhook/whatsapp", (c) => {
    const ok =
      c.req.query("hub.mode") === "subscribe" &&
      Boolean(config.WA_VERIFY_TOKEN) &&
      safeEqual(c.req.query("hub.verify_token") ?? "", config.WA_VERIFY_TOKEN);
    return ok ? c.text(c.req.query("hub.challenge") ?? "") : c.text("forbidden", 403);
  });

  app.post("/webhook/whatsapp", async (c) => {
    const raw = Buffer.from(await c.req.arrayBuffer());
    if (config.WA_APP_SECRET) {
      if (!verifyWaSignature(raw, c.req.header("x-hub-signature-256"), config.WA_APP_SECRET)) return c.text("invalid signature", 401);
    } else if (config.NODE_ENV === "production") {
      return c.text("WA_APP_SECRET belum diisi", 500);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return c.text("bad json", 400);
    }
    // Balas 200 secepatnya (Meta mengirim ulang kalau lambat); proses di belakang.
    for (const m of parseWaWebhook(payload)) {
      const job = handleIncomingWa(deps, m).catch((e) => log.error(`Pesan WA ${m.waId} gagal: ${errorMessage(e)}`));
      deps.background?.(job);
    }
    return c.text("ok");
  });

  // ---------- Jadwal dari Vercel Cron (GET + Authorization: Bearer CRON_SECRET) ----------

  app.get("/api/cron/:name", async (c) => {
    if (!config.CRON_SECRET || !safeEqual(c.req.header("authorization") ?? "", `Bearer ${config.CRON_SECRET}`)) {
      return c.json({ error: "forbidden" }, 401);
    }
    const name = c.req.param("name");
    if (!isJobName(name)) return c.json({ error: "Jadwal tidak dikenal" }, 404);
    const result = await runJob(deps, name);
    log.info(`[cron] ${name}: ${result}`);
    return c.json({ name, result });
  });

  // ---------- API ----------

  const api = new Hono<AppEnv>();
  api.use("*", csrfGuard);
  api.route("/", authRoutes(deps));
  const secured = new Hono<AppEnv>();
  secured.use("*", sessionMiddleware(deps));
  secured.route("/", apiRoutes(deps));
  api.route("/", secured);
  app.route("/api", api);
  app.all("/api/*", (c) => c.json({ error: "Tidak ditemukan" }, 404));

  // ---------- Aplikasi web (hasil build Vite) ----------

  const dist = opts.webDist;
  if (dist && existsSync(dist)) {
    app.use("/assets/*", async (c, next) => {
      await next();
      if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable");
    });
    app.use("*", serveStatic({ root: dist }));
    app.get("*", serveStatic({ path: `${dist}/index.html` }));
  }

  return app;
}
