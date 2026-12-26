import { ROLE_LABEL, ROLES, type Role } from "../../shared/access.ts";
import type { Queryable } from "../db/db.ts";
import type { User } from "./types.ts";

// Siapa yang diarahkan / diundang. Divisi tanpa karyawan manusia diwakili agen Queen AI ("ai-<peran>"),
// kuncinya sama dengan karakter di halaman Kantor.

export interface TeamTarget {
  divisi?: Role[];
  nama?: string[];
  semua?: boolean;
}
export interface TeamMember {
  key: string;
  name: string;
  role: Role;
  user?: User;
}

/** Cocokkan divisi / nama ke orang yang aktif. Nama yang tidak ketemu atau ganda dilaporkan di `problems`. */
export function resolveTeam(users: User[], t: TeamTarget): { members: TeamMember[]; problems: string[] } {
  const active = users.filter((u) => u.active);
  const found = new Map<string, TeamMember>();
  const problems: string[] = [];
  const add = (u: User) => found.set(u.id, { key: u.id, name: u.name, role: u.role, user: u });

  for (const role of t.semua ? ROLES : (t.divisi ?? [])) {
    const people = active.filter((u) => u.role === role);
    people.forEach(add);
    if (!people.length) found.set(`ai-${role}`, { key: `ai-${role}`, name: `Queen · ${ROLE_LABEL[role]}`, role });
  }
  for (const raw of t.nama ?? []) {
    const q = raw.trim().toLowerCase();
    if (!q) continue;
    const exact = active.filter((u) => u.name.toLowerCase() === q);
    const hits = exact.length ? exact : active.filter((u) => u.name.toLowerCase().split(/\s+/).includes(q));
    if (hits.length === 1) add(hits[0]!);
    else if (hits.length) problems.push(`Nama "${raw}" cocok dengan beberapa orang: ${hits.map((u) => u.name).join(", ")}`);
    else problems.push(`Karyawan "${raw}" tidak ditemukan`);
  }
  return { members: [...found.values()], problems };
}

// ---------- Rapat ----------

export interface Meeting {
  id: number;
  topic: string;
  participants: string[];
  calledBy: string | null;
  startedAt: Date;
  endsAt: Date;
}

const M_COLS = "id, topic, participants, called_by, started_at, ends_at";

/** Ruang rapat hanya satu, jadi rapat baru menutup rapat sebelumnya. */
export async function startMeeting(q: Queryable, m: { topic: string; participants: string[]; calledBy: string | null; minutes: number }): Promise<Meeting> {
  await endMeeting(q);
  const [row] = await q.query<Meeting>(
    `insert into meetings (topic, participants, called_by, ends_at)
     values ($1, $2::text[], $3, now() + make_interval(mins => $4::int)) returning ${M_COLS}`,
    [m.topic, m.participants, m.calledBy, m.minutes],
  );
  return row!;
}

export async function activeMeeting(q: Queryable): Promise<Meeting | undefined> {
  return (await q.query<Meeting>(`select ${M_COLS} from meetings where ends_at > now() order by id desc limit 1`))[0];
}

/** true kalau memang ada rapat yang ditutup. */
export async function endMeeting(q: Queryable): Promise<boolean> {
  return (await q.query("update meetings set ends_at = now() where ends_at > now() returning id")).length > 0;
}

/** Untuk layar Kantor: siapa yang bergerak karena sebuah arahan, dan ke mana. */
export function arahanTarget(users: User[], detail: unknown): { targets: string[]; place?: string } {
  const args = (detail as { args?: TeamTarget & { tempat?: string } } | null)?.args ?? {};
  return { targets: resolveTeam(users, args).members.map((m) => m.key), place: args.tempat };
}
