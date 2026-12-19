import type { IncomingWa } from "../channels/whatsapp.ts";
import { notifyRole } from "../core/notify.ts";
import { errorMessage, serial } from "../core/util.ts";
import type { Deps } from "../deps.ts";
import * as crm from "../data/crm.ts";
import { claimWaMessage } from "../data/system.ts";
import { touchUserInbound, userByPhone } from "../data/users.ts";
import { handleCustomerText } from "./customer.ts";
import { handleStaffMessage } from "./staff.ts";

const BUSY_REPLY = "Mohon maaf, sistem kami sedang sibuk. Admin kami akan segera membalas pesan Anda.";

async function toText(deps: Deps, m: IncomingWa): Promise<string | undefined> {
  if (m.text?.trim()) return m.text.trim();
  if (!m.audioId || !deps.wa.live) return undefined;
  try {
    const audio = await deps.wa.downloadMedia(m.audioId);
    return (await deps.stt.transcribe(audio.data, audio.mimeType))?.trim() || undefined;
  } catch (e) {
    deps.log.error(`Transkripsi voice note gagal: ${errorMessage(e)}`);
    return undefined;
  }
}

/**
 * Satu pintu untuk semua pesan WhatsApp masuk:
 * - Nomor terdaftar sebagai pengguna QDAI -> Queen AI dengan akses sesuai perannya.
 * - Nomor lain -> Queen AI mode pelanggan, dan otomatis tercatat sebagai lead di CRM.
 */
export async function handleIncomingWa(deps: Deps, m: IncomingWa): Promise<void> {
  if (!(await claimWaMessage(deps.db, m.waId))) return; // webhook dobel
  await serial(m.from, async () => {
    void deps.wa.markRead(m.waId);
    const text = await toText(deps, m);

    const user = await userByPhone(deps.db, m.from);
    if (user) {
      await touchUserInbound(deps.db, user.id);
      if (!text) {
        await deps.wa.sendText(m.from, `Pesan ${m.type} belum bisa dibaca (speech-to-text: ${deps.stt.name}). Ketik saja perintahnya.`);
        return;
      }
      let reply: string;
      try {
        reply = (await handleStaffMessage(deps, user, text)).reply;
      } catch (e) {
        deps.log.error(`Perintah ${user.id} gagal: ${errorMessage(e)}`);
        reply = `Maaf, perintah gagal diproses: ${errorMessage(e)}`;
      }
      await deps.wa.sendText(m.from, reply);
      return;
    }

    const customer = await crm.upsertCustomerByPhone(deps.db, m.from, m.name);
    await crm.touchCustomerInbound(deps.db, customer.id);
    await crm.addMessage(deps.db, { customerId: customer.id, sender: "customer", text: text ?? `[${m.type}]`, waId: m.waId });
    const conv = await crm.conversation(deps.db, customer.id);

    if (!text) {
      if (conv.mode === "ai") await deps.wa.sendText(m.from, "Maaf, kami belum bisa membaca jenis pesan ini. Boleh diketik pesannya?");
      return;
    }

    try {
      const reply = await handleCustomerText(deps, customer, text);
      if (reply) await deps.wa.sendText(m.from, reply);
    } catch (e) {
      // Semua model gagal (mis. saldo habis): jangan diam, serahkan ke admin.
      deps.log.error(`Queen AI gagal membalas ${customer.id}: ${errorMessage(e)}`);
      await crm.setMode(deps.db, customer.id, "human");
      await crm.createTask(deps.db, { type: "eskalasi", customerId: customer.id, note: `AI gagal membalas: ${errorMessage(e)}`, role: "sales" });
      await deps.wa.sendText(m.from, BUSY_REPLY);
      await crm.addMessage(deps.db, { customerId: customer.id, sender: "ai", text: BUSY_REPLY });
      await notifyRole(deps, "sales", `Queen AI gagal membalas ${customer.name} (${customer.phone}). Mohon dibalas manual.`);
    }
  });
}
