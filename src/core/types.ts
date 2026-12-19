import type { z } from "zod";
import type { Role } from "../../shared/access.ts";
import type { Deps } from "../deps.ts";

export type { Role } from "../../shared/access.ts";

/**
 * Tingkat risiko sebuah aksi:
 * 0 baca data · 1 ubah data internal · 2 keluar ke pihak luar · 3 uang / komitmen besar
 */
export type Level = 0 | 1 | 2 | 3;

/** Siapa yang sedang menyuruh Queen AI. Identitas ini diisi oleh kode, tidak pernah oleh AI. */
export type Actor =
  | { kind: "staff"; staffId: string; role: Role; name: string }
  | { kind: "customer"; customerId: string; phone: string }
  | { kind: "system"; job: string };

export interface ToolContext {
  actor: Actor;
  deps: Deps;
}

export interface Tool<A = any> {
  name: string;
  /** Label singkat untuk tampilan kantor & log, mis. "Membuat draft PO". */
  label: string;
  description: string;
  level: Level;
  /** "staff" = agen internal per divisi, "customer" = agen WhatsApp pelanggan. */
  audience: "staff" | "customer";
  /** Peran yang boleh memakai alat ini. Kosong = semua staf. */
  roles?: readonly Role[];
  schema: z.ZodType<A>;
  /** Cek sebelum minta persetujuan atau menjalankan. Kembalikan pesan error, atau null kalau aman. */
  precheck?: (args: A, ctx: ToolContext) => Promise<string | null>;
  /**
   * Kalimat konfirmasi untuk tingkat 2-3. Dibuat oleh kode dari argumen yang akan dijalankan,
   * bukan oleh AI, supaya yang dikonfirmasi manusia sama persis dengan yang dieksekusi.
   */
  summarize?: (args: A, ctx: ToolContext) => Promise<string>;
  run: (args: A, ctx: ToolContext) => Promise<unknown>;
}

export function defineTool<S extends z.ZodType>(
  tool: Omit<Tool<z.output<S>>, "schema"> & { schema: S },
): Tool<z.output<S>> {
  return tool as Tool<z.output<S>>;
}

export function actorLabel(a: Actor): string {
  if (a.kind === "staff") return `staf:${a.staffId}`;
  if (a.kind === "customer") return `pelanggan:${a.customerId}`;
  return `sistem:${a.job}`;
}

export function actorRole(a: Actor): Role | null {
  return a.kind === "staff" ? a.role : null;
}
