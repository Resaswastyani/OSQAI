import { withinServiceWindow } from "../channels/whatsapp.ts";
import type { Deps } from "../deps.ts";
import { usersByRole } from "../data/users.ts";
import { ms } from "../data/types.ts";
import type { Role } from "./types.ts";
import { errorMessage } from "./util.ts";

/**
 * Kirim pemberitahuan WhatsApp ke satu orang. Dalam jendela 24 jam: teks biasa.
 * Di luar jendela: template WA_TEMPLATE_NOTIF (harus sudah disetujui Meta) dengan teks diringkas.
 */
export async function notifyPhone(deps: Deps, phone: string | null, lastInboundAt: Date | null, text: string): Promise<void> {
  if (!phone) return;
  try {
    if (withinServiceWindow(ms(lastInboundAt), deps.now())) await deps.wa.sendText(phone, text);
    else await deps.wa.sendTemplate(phone, deps.config.WA_TEMPLATE_NOTIF, [text.slice(0, 900)]);
  } catch (e) {
    deps.log.error(`Notifikasi ke ${phone} gagal: ${errorMessage(e)}`);
  }
}

export async function notifyRole(deps: Deps, role: Role, text: string): Promise<void> {
  for (const u of await usersByRole(deps.db, role)) await notifyPhone(deps, u.phone, u.lastInboundAt, text);
}
