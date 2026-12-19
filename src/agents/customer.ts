import { runAgent } from "../core/agent-loop.ts";
import { notifyRole } from "../core/notify.ts";
import type { Deps } from "../deps.ts";
import * as crm from "../data/crm.ts";
import type { ChatTurn, Customer } from "../data/types.ts";
import { toolsForCustomer } from "../tools/registry.ts";
import { customerPrompt } from "./prompts.ts";

const HISTORY_MESSAGES = 20;

/**
 * Balasan Queen AI untuk pesan pelanggan yang sudah dicatat di percakapan.
 * Mengembalikan null kalau AI tidak boleh membalas (percakapan sedang dipegang admin).
 */
export async function handleCustomerText(deps: Deps, customer: Customer, text: string): Promise<string | null> {
  const { db } = deps;
  const conv = await crm.conversation(db, customer.id);
  if (conv.mode === "human") return null;

  // Batas balasan AI per jam: mencegah biaya membengkak dan percakapan berputar-putar.
  const used = await crm.aiRepliesSince(db, customer.id, new Date(deps.now() - 3_600_000));
  if (used >= deps.config.CUSTOMER_AI_MAX_REPLIES_PER_HOUR) {
    await crm.setMode(db, customer.id, "human");
    await crm.createTask(db, { type: "eskalasi", customerId: customer.id, note: "Batas balasan AI per jam tercapai", role: "sales" });
    await notifyRole(deps, "sales", `Percakapan ${customer.name} (${customer.phone}) dialihkan ke admin: batas balasan AI tercapai.`);
    const reply = "Terima kasih, pesan Anda sudah kami terima. Admin kami akan melanjutkan percakapan ini.";
    await crm.addMessage(db, { customerId: customer.id, sender: "ai", text: reply });
    return reply;
  }

  // Pesan terakhir (yang sedang dibalas) dikirim sebagai input, sisanya sebagai riwayat.
  const messages = await crm.listMessages(db, customer.id, HISTORY_MESSAGES + 1);
  const history: ChatTurn[] = messages
    .slice(0, -1)
    .map((m) =>
      m.sender === "customer" ? { role: "user", content: m.text } : { role: "assistant", content: m.sender === "staff" ? `[Admin] ${m.text}` : m.text },
    );

  const run = await runAgent({
    deps,
    actor: { kind: "customer", customerId: customer.id, phone: customer.phone },
    chain: deps.config.MODELS_CUSTOMER,
    system: customerPrompt(deps, customer),
    history,
    input: text,
    tools: toolsForCustomer(),
    maxSteps: 6,
  });

  const reply = run.reply || "Mohon maaf, bisa diulang pertanyaannya?";
  await crm.addMessage(db, { customerId: customer.id, sender: "ai", text: reply });
  return reply;
}
