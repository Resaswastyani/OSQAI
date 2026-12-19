import { Cron } from "croner";
import { laporanHarian, pengingatTagihan } from "../channels/templates.ts";
import { notifyPhone, notifyRole } from "../core/notify.ts";
import { addDays, dateInTz, DAY_MS, errorMessage } from "../core/util.ts";
import type { Deps } from "../deps.ts";
import { lowStock } from "../data/catalog.ts";
import { listInvoices, markReminded } from "../data/sales.ts";
import { addAudit, claimAlert } from "../data/system.ts";
import { ms } from "../data/types.ts";
import { usersByRole } from "../data/users.ts";
import { analyzeChats, dailyReport } from "./reports.ts";

export interface Job {
  cron: string; // waktu menurut TIMEZONE
  label: string;
  run: (deps: Deps) => Promise<string>;
}

export const JOBS = {
  laporan_pagi: {
    cron: "0 7 * * *",
    label: "Laporan pagi ke owner & manager (email + WhatsApp)",
    async run(deps) {
      const report = await dailyReport(deps);
      const today = dateInTz(deps.now(), deps.config.TIMEZONE);
      const people = [...(await usersByRole(deps.db, "owner")), ...(await usersByRole(deps.db, "manager"))];
      for (const p of people) {
        await deps.email.submit(laporanHarian(deps.config.COMPANY_NAME, p.email, today, report.text), "jadwal:laporan_pagi");
        await notifyPhone(deps, p.phone, p.lastInboundAt, report.text);
      }
      return `terkirim ke ${people.length} orang (${report.usedAi ? `AI: ${report.model}` : "tanpa AI"})`;
    },
  },

  cek_stok: {
    cron: "0 8-17 * * 1-6",
    label: "Cek stok minimum tiap jam kerja, kabari purchasing & gudang",
    async run(deps) {
      const low = await lowStock(deps.db);
      if (low.length === 0) return "stok aman";
      const today = dateInTz(deps.now(), deps.config.TIMEZONE);
      const key = `stok:${today}:${low.map((l) => l.sku).sort().join(",")}`;
      if (!(await claimAlert(deps.db, key))) return "sudah dikabari hari ini";
      const text = `Stok di bawah minimum: ${low.map((l) => `${l.name} ${l.stock}/${l.minStock} ${l.unit}`).join("; ")}.`;
      await notifyRole(deps, "purchasing", text);
      await notifyRole(deps, "inventory", text);
      return `${low.length} barang dikabarkan`;
    },
  },

  pengingat_tagihan: {
    cron: "0 9 * * 1-5",
    label: "Email pengingat tagihan H-3, jatuh tempo, dan lewat jatuh tempo (maks tiap 3 hari)",
    async run(deps) {
      const now = deps.now();
      const today = dateInTz(now, deps.config.TIMEZONE);
      let sent = 0;
      let drafts = 0;
      for (const inv of await listInvoices(deps.db, { unpaidOnly: true })) {
        if (inv.dueDate > addDays(today, 3)) continue;
        const last = ms(inv.lastReminderAt);
        if (last && now - last < 3 * DAY_MS) continue;
        const draft = pengingatTagihan(deps.config.COMPANY_NAME, inv, today);
        if (!draft) continue;
        const item = await deps.email.submit(draft, "jadwal:pengingat_tagihan");
        if (item.status === "terkirim") {
          await markReminded(deps.db, inv.id);
          sent += 1;
        } else drafts += 1;
      }
      return `${sent} terkirim otomatis, ${drafts} jadi draft menunggu persetujuan`;
    },
  },

  analisis_chat: {
    cron: "0 20 * * *",
    label: "Analisis percakapan WhatsApp hari ini, kabari sales soal prospek panas",
    async run(deps) {
      const insights = await analyzeChats(deps);
      const hot = insights.filter((i) => i.prospekPanas);
      if (hot.length) await notifyRole(deps, "sales", `Prospek panas hari ini: ${hot.map((h) => `${h.nama} (${h.saran})`).join("; ")}`);
      return `${insights.length} percakapan dianalisis, ${hot.length} prospek panas`;
    },
  },
} satisfies Record<string, Job>;

export type JobName = keyof typeof JOBS;

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(JOBS, name);
}

export async function runJob(deps: Deps, name: JobName): Promise<string> {
  const result = await JOBS[name].run(deps);
  await addAudit(deps.db, { actor: `sistem:${name}`, action: "jadwal", decision: "selesai", detail: { label: JOBS[name].label, result } });
  return result;
}

export function startScheduler(deps: Deps): Cron[] {
  return (Object.keys(JOBS) as JobName[]).map(
    (name) =>
      new Cron(JOBS[name].cron, { name, timezone: deps.config.TIMEZONE, protect: true }, async () => {
        try {
          deps.log.info(`[jadwal] ${name}: ${await runJob(deps, name)}`);
        } catch (e) {
          deps.log.error(`[jadwal] ${name} gagal: ${errorMessage(e)}`);
        }
      }),
  );
}
