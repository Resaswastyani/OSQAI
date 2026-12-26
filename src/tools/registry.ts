import type { Role, Tool } from "../core/types.ts";
import { customerTools } from "./customer.ts";
import { internalTools } from "./internal.ts";
import { teamTools } from "./team.ts";

export const ALL_TOOLS: Tool[] = [...internalTools, ...teamTools, ...customerTools];

export function findTool(name: string): Tool | undefined {
  return ALL_TOOLS.find((t) => t.name === name);
}

/** Alat yang terlihat oleh agen divisi ini. Izin tetap dicek ulang di policy.decide(). */
export function toolsForRole(role: Role): Tool[] {
  return ALL_TOOLS.filter((t) => t.audience === "staff" && (!t.roles || t.roles.includes(role)));
}

export function toolsForCustomer(): Tool[] {
  return ALL_TOOLS.filter((t) => t.audience === "customer");
}
