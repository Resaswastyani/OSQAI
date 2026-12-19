import type { Deps } from "../deps.ts";
import { secretsOf } from "../data/users.ts";
import * as sys from "../data/system.ts";
import type { Approval, StaffActor, User } from "../data/types.ts";
import { findTool } from "../tools/registry.ts";
import type { Decision } from "./policy.ts";
import { verifySecret } from "./secrets.ts";
import { actorLabel, type Tool } from "./types.ts";
import { errorMessage } from "./util.ts";

export class ApprovalError extends Error {
  readonly status: 400 | 403 | 404;
  constructor(message: string, status: 400 | 403 | 404 = 400) {
    super(message);
    this.name = "ApprovalError";
    this.status = status;
  }
}

export async function createApproval(
  deps: Deps,
  tool: Tool,
  args: unknown,
  actor: StaffActor,
  decision: Extract<Decision, { kind: "confirm" | "approve" }>,
): Promise<Approval> {
  const summary = tool.summarize ? await tool.summarize(args, { actor, deps }) : `${tool.label}: ${JSON.stringify(args)}`;
  return sys.insertApproval(deps.db, {
    kind: decision.kind,
    toolName: tool.name,
    args,
    summary,
    actor,
    approverRoles: decision.kind === "approve" ? decision.approverRoles : [],
  });
}

export async function pendingConfirmations(deps: Deps, userId: string): Promise<Approval[]> {
  await sys.expireApprovals(deps.db);
  return sys.pendingConfirmations(deps.db, userId);
}

export async function pendingFor(deps: Deps, user: User): Promise<Approval[]> {
  await sys.expireApprovals(deps.db);
  return sys.pendingForUser(deps.db, user.id, user.role);
}

async function getPending(deps: Deps, id: string): Promise<Approval> {
  await sys.expireApprovals(deps.db);
  const a = await sys.getApproval(deps.db, id);
  if (!a) throw new ApprovalError(`Permintaan ${id} tidak ditemukan`, 404);
  if (a.status !== "menunggu") throw new ApprovalError(`Permintaan ${id} sudah ${a.status}`);
  return a;
}

export async function confirmApproval(deps: Deps, id: string, user: User): Promise<Approval> {
  const a = await getPending(deps, id);
  if (a.kind !== "confirm") throw new ApprovalError("Permintaan ini butuh persetujuan atasan dengan PIN", 403);
  if (a.requestedBy !== user.id) throw new ApprovalError("Hanya pemohon yang bisa mengonfirmasi", 403);
  return execute(deps, a, user);
}

export async function approveApproval(deps: Deps, id: string, user: User, pin: string): Promise<Approval> {
  const a = await getPending(deps, id);
  if (a.kind !== "approve") throw new ApprovalError("Permintaan ini cukup dikonfirmasi pemohon");
  if (!a.approverRoles.includes(user.role)) throw new ApprovalError("Peran Anda tidak bisa menyetujui permintaan ini", 403);
  const secrets = await secretsOf(deps.db, user.id);
  if (!verifySecret(pin, secrets?.pinHash)) {
    await sys.addAudit(deps.db, { actor: `staf:${user.id}`, actorRole: user.role, action: `setujui ${a.id}`, decision: "pin_salah" });
    throw new ApprovalError(secrets?.pinHash ? "PIN salah" : "PIN belum diatur. Atur di menu Pengaturan.", 403);
  }
  return execute(deps, a, user);
}

export async function rejectApproval(deps: Deps, id: string, user: User): Promise<Approval> {
  const a = await getPending(deps, id);
  const allowed = a.requestedBy === user.id || a.approverRoles.includes(user.role);
  if (!allowed) throw new ApprovalError("Anda tidak bisa menolak permintaan ini", 403);
  await sys.finishApproval(deps.db, a.id, "ditolak", user.id);
  await sys.addAudit(deps.db, { actor: `staf:${user.id}`, actorRole: user.role, action: a.toolName, decision: `ditolak (${a.id})` });
  return (await sys.getApproval(deps.db, a.id))!;
}

async function execute(deps: Deps, a: Approval, by: User): Promise<Approval> {
  const tool = findTool(a.toolName);
  if (!tool) throw new ApprovalError(`Alat ${a.toolName} tidak ada lagi`);
  const ctx = { actor: a.actor, deps };
  let status: Approval["status"] = "dijalankan";
  let result: unknown;
  try {
    const problem = await tool.precheck?.(a.args, ctx);
    if (problem) throw new Error(problem);
    result = await tool.run(a.args, ctx);
  } catch (e) {
    status = "gagal";
    result = { error: errorMessage(e) };
  }
  await sys.finishApproval(deps.db, a.id, status, by.id, result);
  await sys.addAudit(deps.db, {
    actor: actorLabel(a.actor),
    actorRole: a.actor.role,
    action: a.toolName,
    level: tool.level,
    decision: `${status} (disetujui ${by.name}, ${a.id})`,
    detail: { label: tool.label, args: a.args, result },
  });
  return (await sys.getApproval(deps.db, a.id))!;
}
