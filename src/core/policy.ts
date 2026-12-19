import type { Actor, Role, Tool } from "./types.ts";

/** Siapa yang boleh menyetujui aksi tingkat 3 (uang / komitmen besar). */
export const APPROVER_ROLES: Role[] = ["owner"];

export type Decision =
  | { kind: "run" }
  | { kind: "deny"; reason: string }
  | { kind: "confirm" } // tingkat 2: pemohon membaca ringkasan lalu jawab "ya"
  | { kind: "approve"; approverRoles: Role[] }; // tingkat 3: atasan menyetujui dengan PIN

/**
 * Satu-satunya tempat keputusan izin. Dijalankan oleh kode untuk setiap panggilan alat,
 * jadi AI tidak bisa "dibujuk" melewatinya lewat prompt.
 */
export function decide(tool: Tool, actor: Actor): Decision {
  if (actor.kind === "customer") {
    if (tool.audience !== "customer") return { kind: "deny", reason: "Alat internal tidak tersedia untuk pelanggan" };
    if (tool.level > 1) return { kind: "deny", reason: "Pelanggan tidak bisa memicu aksi tingkat 2-3" };
    return { kind: "run" };
  }
  if (tool.audience !== "staff") return { kind: "deny", reason: "Alat ini khusus agen pelanggan" };
  if (actor.kind === "system") {
    return tool.level === 0 ? { kind: "run" } : { kind: "deny", reason: "Jadwal otomatis hanya boleh membaca data lewat alat AI" };
  }
  if (tool.roles && !tool.roles.includes(actor.role)) {
    return { kind: "deny", reason: `Peran ${actor.role} tidak punya akses ke ${tool.name}` };
  }
  if (tool.level <= 1) return { kind: "run" };
  if (tool.level === 2) return { kind: "confirm" };
  return { kind: "approve", approverRoles: APPROVER_ROLES };
}
