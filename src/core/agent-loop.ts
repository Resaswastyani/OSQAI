import { z } from "zod";
import type { Deps } from "../deps.ts";
import { addAudit } from "../data/system.ts";
import type { Approval, ChatTurn } from "../data/types.ts";
import type { ChatMessage, ToolCall, ToolSpec } from "../llm/types.ts";
import { createApproval } from "./approvals.ts";
import { decide } from "./policy.ts";
import { actorLabel, actorRole, type Actor, type Tool } from "./types.ts";
import { errorMessage } from "./util.ts";

const MAX_TOOL_RESULT_CHARS = 8_000;

export function toToolSpec(t: Tool): ToolSpec {
  const { $schema: _ignored, ...parameters } = z.toJSONSchema(t.schema, { io: "input" }) as Record<string, unknown>;
  return { type: "function", function: { name: t.name, description: t.description, parameters } };
}

export interface AgentRun {
  reply: string;
  /** Model yang menjawab terakhir (bisa model cadangan). */
  model?: string;
  /** Permintaan konfirmasi / persetujuan yang dibuat selama run ini. */
  created: Approval[];
  toolCalls: { name: string; outcome: string }[];
}

export interface RunAgentInput {
  deps: Deps;
  actor: Actor;
  chain: string[];
  system: string;
  history: ChatTurn[];
  input: string;
  tools: Tool[];
  maxSteps?: number;
}

/**
 * Loop agen: AI memilih alat, kode memeriksa izin lalu menjalankan, hasilnya dikirim balik ke AI,
 * diulang sampai AI memberi jawaban akhir.
 */
export async function runAgent(o: RunAgentInput): Promise<AgentRun> {
  const specs = o.tools.map(toToolSpec);
  const messages: ChatMessage[] = [
    { role: "system", content: o.system },
    ...o.history.map((h) => ({ role: h.role, content: h.content }) as ChatMessage),
    { role: "user", content: o.input },
  ];
  const created: Approval[] = [];
  const toolCalls: AgentRun["toolCalls"] = [];
  let model: string | undefined;

  for (let step = 0; step < (o.maxSteps ?? 8); step++) {
    const res = await o.deps.llm.chat({ chain: o.chain, messages, tools: specs, maxTokens: 3_000 });
    model = res.model;
    messages.push(res.message);
    const calls = res.message.tool_calls ?? [];
    if (calls.length === 0) return { reply: (res.message.content ?? "").trim(), model, created, toolCalls };

    for (const call of calls) {
      const { outcome, result } = await executeToolCall(o, call, created);
      toolCalls.push({ name: call.function.name, outcome });
      let content = JSON.stringify(result ?? null);
      if (content.length > MAX_TOOL_RESULT_CHARS) content = `${content.slice(0, MAX_TOOL_RESULT_CHARS)}... (dipotong)`;
      messages.push({ role: "tool", tool_call_id: call.id, content });
    }
  }
  return {
    reply: "Maaf, permintaan ini terlalu panjang untuk diselesaikan sekaligus. Coba pecah jadi beberapa perintah.",
    model,
    created,
    toolCalls,
  };
}

async function executeToolCall(
  o: RunAgentInput,
  call: ToolCall,
  created: Approval[],
): Promise<{ outcome: string; result: unknown }> {
  const { deps, actor } = o;
  const tool = o.tools.find((t) => t.name === call.function.name);
  if (!tool) return { outcome: "tidak_ada", result: { error: `Alat ${call.function.name} tidak tersedia` } };

  let raw: unknown;
  try {
    raw = JSON.parse(call.function.arguments || "{}");
  } catch {
    return { outcome: "argumen_rusak", result: { error: "Argumen bukan JSON yang valid" } };
  }
  const parsed = tool.schema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    return { outcome: "argumen_salah", result: { error: "Argumen tidak valid", detail } };
  }
  const args = parsed.data;
  const ctx = { actor, deps };
  const audit = (decision: string, detail?: Record<string, unknown>) =>
    addAudit(deps.db, {
      actor: actorLabel(actor),
      actorRole: actorRole(actor),
      action: tool.name,
      level: tool.level,
      decision,
      detail: { label: tool.label, ...detail },
    });

  const decision = decide(tool, actor);
  if (decision.kind === "deny") {
    await audit("ditolak", { args, reason: decision.reason });
    return { outcome: "ditolak", result: { error: decision.reason } };
  }

  const problem = await tool.precheck?.(args, ctx);
  if (problem) {
    await audit("gagal_cek", { args, problem });
    return { outcome: "gagal_cek", result: { error: problem } };
  }

  if (decision.kind === "confirm" || decision.kind === "approve") {
    if (actor.kind !== "staff") return { outcome: "ditolak", result: { error: "Butuh persetujuan staf" } };
    const a = await createApproval(deps, tool, args, actor, decision);
    created.push(a);
    await audit(decision.kind === "confirm" ? "menunggu_konfirmasi" : "menunggu_persetujuan", { args, approvalId: a.id });
    return {
      outcome: a.status,
      result: {
        status: decision.kind === "confirm" ? "BELUM DIJALANKAN - menunggu konfirmasi pengguna" : "BELUM DIJALANKAN - menunggu persetujuan atasan",
        kode: a.id,
        ringkasan: a.summary,
        petunjuk: "Sampaikan bahwa aksi ini menunggu konfirmasi. Jangan bilang sudah terkirim/dijalankan.",
      },
    };
  }

  try {
    const result = await tool.run(args, ctx);
    await audit("dijalankan", { args });
    return { outcome: "dijalankan", result };
  } catch (e) {
    await audit("error", { args, error: errorMessage(e) });
    return { outcome: "error", result: { error: errorMessage(e) } };
  }
}
