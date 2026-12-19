import { confirmApproval, pendingConfirmations, rejectApproval } from "../core/approvals.ts";
import { runAgent } from "../core/agent-loop.ts";
import { notifyRole } from "../core/notify.ts";
import type { Deps } from "../deps.ts";
import { addChat, chatHistory } from "../data/system.ts";
import type { Approval, User } from "../data/types.ts";
import { toolsForRole } from "../tools/registry.ts";
import { staffPrompt } from "./prompts.ts";

const YES = /^(ya|iya|y|ok|oke|setuju|lanjut|kirim|gas)\b/i;
const NO = /^(tidak|nggak|gak|enggak|batal|jangan|no)\b/i;

export interface StaffReply {
  reply: string;
  model?: string;
  /** Permintaan yang dibuat di giliran ini (untuk tombol Ya/Batal di aplikasi). */
  created: Pick<Approval, "id" | "kind" | "summary" | "approverRoles">[];
}

function describeResult(a: Approval): string {
  if (a.status === "dijalankan") return `Selesai. ${a.summary}`;
  const err = (a.result as { error?: string } | null)?.error;
  return `Gagal menjalankan (${a.id}): ${err ?? a.status}`;
}

/**
 * Perintah dari staf, lewat aplikasi (teks / suara yang sudah jadi teks) atau WhatsApp.
 * "ya" / "batal" untuk konfirmasi tingkat 2 ditangani kode, bukan AI, supaya pasti.
 */
export async function handleStaffMessage(deps: Deps, user: User, text: string): Promise<StaffReply> {
  const t = text.trim();
  const pending = await pendingConfirmations(deps, user.id);
  const latest = pending.at(-1);

  let out: StaffReply;
  if (latest && YES.test(t)) {
    const done = await confirmApproval(deps, latest.id, user);
    const more = pending.length > 1 ? `\n(${pending.length - 1} konfirmasi lain masih menunggu)` : "";
    out = { reply: describeResult(done) + more, created: [] };
  } else if (latest && NO.test(t)) {
    await rejectApproval(deps, latest.id, user);
    out = { reply: `Dibatalkan. ${latest.summary}`, created: [] };
  } else {
    const history = (await chatHistory(deps.db, user.id, 24)).map(({ role, content }) => ({ role, content }));
    const run = await runAgent({
      deps,
      actor: { kind: "staff", staffId: user.id, role: user.role, name: user.name },
      chain: deps.config.MODELS_INTERNAL,
      system: staffPrompt(deps, user),
      history,
      input: t,
      tools: toolsForRole(user.role),
    });

    // Ringkasan konfirmasi ditulis kode dari argumen asli, bukan dari kata-kata AI.
    let reply = run.reply || "Selesai.";
    for (const a of run.created) {
      if (a.kind === "confirm") {
        reply += `\n\nPerlu konfirmasi:\n${a.summary}\nBalas "ya" untuk menjalankan atau "batal".`;
      } else {
        reply += `\n\nMenunggu persetujuan ${a.approverRoles.join("/")} (kode ${a.id}):\n${a.summary}`;
        for (const role of a.approverRoles) {
          await notifyRole(deps, role, `Persetujuan diminta oleh ${user.name}: ${a.summary} Kode ${a.id}. Setujui di QDAI dengan PIN.`);
        }
      }
    }
    out = {
      reply,
      model: run.model,
      created: run.created.map((a) => ({ id: a.id, kind: a.kind, summary: a.summary, approverRoles: a.approverRoles })),
    };
  }

  await addChat(deps.db, user.id, "user", t);
  await addChat(deps.db, user.id, "assistant", out.reply, out.model);
  return out;
}
