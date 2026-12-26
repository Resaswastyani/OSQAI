import { z } from "zod";
import { ROLES } from "../../shared/access.ts";
import { notifyPhone } from "../core/notify.ts";
import { defineTool, type Role, type ToolContext } from "../core/types.ts";
import { endMeeting, resolveTeam, startMeeting, type TeamMember, type TeamTarget } from "../data/team.ts";
import { listUsers } from "../data/users.ts";

// Alat pimpinan untuk mengarahkan orang. Halaman Kantor menggerakkan karakter mereka dari data yang sama.

const LEAD: Role[] = ["owner", "manager"];

const target = {
  divisi: z.array(z.enum(ROLES)).default([]).describe("Divisi yang dituju"),
  nama: z.array(z.string()).default([]).describe("Nama karyawan, kalau disebut orangnya"),
};

const caller = (ctx: ToolContext) => (ctx.actor.kind === "staff" ? ctx.actor : null);

async function check(t: TeamTarget, ctx: ToolContext): Promise<string | null> {
  const { members, problems } = resolveTeam(await listUsers(ctx.deps.db), t);
  if (problems.length) return problems.join(". ");
  return members.some((m) => m.key !== caller(ctx)?.staffId) ? null : "Sebutkan dulu divisi atau nama orang yang dituju";
}

async function notifyMembers(ctx: ToolContext, members: TeamMember[], text: string) {
  await Promise.all(
    members
      .filter((m) => m.user && m.user.id !== caller(ctx)?.staffId)
      .map((m) => notifyPhone(ctx.deps, m.user!.phone, m.user!.lastInboundAt, text)),
  );
}

export const arahkanTim = defineTool({
  name: "arahkan_tim",
  label: "Memberi arahan tim",
  description:
    "Teruskan arahan pimpinan ke divisi atau karyawan tertentu (mereka dikabari lewat WhatsApp internal). Untuk pekerjaan yang punya alat sendiri, misalnya buat_draft_po, pakai alat itu langsung, jangan alat ini.",
  level: 1,
  audience: "staff",
  roles: LEAD,
  schema: z.object({
    ...target,
    tugas: z.string().min(3).max(500),
    tempat: z.enum(["meja", "gudang", "printer", "layar_whatsapp", "ruang_owner"]).default("meja").describe("Tempat tugas dikerjakan"),
  }),
  precheck: check,
  async run({ tugas, ...t }, ctx) {
    const { members } = resolveTeam(await listUsers(ctx.deps.db), t);
    await notifyMembers(ctx, members, `Arahan dari ${caller(ctx)?.name ?? "pimpinan"}: ${tugas}`);
    return { diteruskanKe: members.map((m) => m.name), tugas };
  },
});

export const mulaiRapat = defineTool({
  name: "mulai_rapat",
  label: "Memanggil rapat",
  description:
    "Panggil divisi atau karyawan ke ruang rapat SEKARANG. Pemanggil otomatis ikut kecuali diminta lain. Rapat selesai sendiri setelah durasinya. Bukan untuk menjadwalkan rapat di waktu lain.",
  level: 1,
  audience: "staff",
  roles: LEAD,
  schema: z.object({
    ...target,
    semua: z.boolean().default(false).describe("true = seluruh tim"),
    topik: z.string().min(2).max(200).default("Koordinasi"),
    durasiMenit: z.number().int().min(1).max(180).default(15),
    pemanggilIkut: z.boolean().default(true),
  }),
  precheck: check,
  async run({ topik, durasiMenit, pemanggilIkut, ...t }, ctx) {
    const { db } = ctx.deps;
    const by = caller(ctx);
    const { members } = resolveTeam(await listUsers(db), t);
    const keys = new Set(members.map((m) => m.key));
    if (by && pemanggilIkut) keys.add(by.staffId);
    else if (by) keys.delete(by.staffId);
    await db.tx((q) => startMeeting(q, { topic: topik, participants: [...keys], calledBy: by?.staffId ?? null, minutes: durasiMenit }));
    await notifyMembers(ctx, members, `${by?.name ?? "Pimpinan"} memanggil Anda ke ruang rapat sekarang. Topik: ${topik}.`);
    return { dipanggil: members.map((m) => m.name), topik, durasiMenit };
  },
});

export const akhiriRapat = defineTool({
  name: "akhiri_rapat",
  label: "Mengakhiri rapat",
  description: "Akhiri rapat yang sedang berlangsung supaya semua kembali ke meja.",
  level: 1,
  audience: "staff",
  roles: LEAD,
  schema: z.object({}),
  async run(_a, { deps }) {
    return { status: (await endMeeting(deps.db)) ? "rapat selesai" : "tidak ada rapat yang berlangsung" };
  },
});

export const teamTools = [arahkanTim, mulaiRapat, akhiriRapat];
