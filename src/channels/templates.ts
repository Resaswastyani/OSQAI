import type { Invoice, PurchaseOrder } from "../data/types.ts";
import type { EmailDraft } from "./email.ts";

// Template email. Angka dan nama selalu diambil dari database oleh kode, bukan dikarang AI.

export const rupiah = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

export function pengingatTagihan(company: string, inv: Invoice, today: string): EmailDraft | null {
  if (!inv.customerEmail) return null;
  const lewat = inv.dueDate < today;
  return {
    to: inv.customerEmail,
    template: "pengingat_tagihan",
    subject: `${lewat ? "Tagihan lewat jatuh tempo" : "Pengingat tagihan"} ${inv.id} - ${company}`,
    text: [
      `Yth. ${inv.customerName},`,
      "",
      `Kami mengingatkan tagihan ${inv.id} sebesar ${rupiah(inv.amount)} ${lewat ? "telah melewati" : "akan jatuh tempo pada"} tanggal ${inv.dueDate}.`,
      "Abaikan email ini bila pembayaran sudah dilakukan.",
      "",
      "Terima kasih,",
      company,
    ].join("\n"),
  };
}

export function poSupplier(company: string, po: PurchaseOrder): EmailDraft {
  const lines = po.items.map((it) => `- ${it.name ?? it.sku} (${it.sku}): ${it.qty} ${it.unit ?? ""} x ${rupiah(it.cost)}`);
  return {
    to: po.supplierEmail ?? "",
    template: "po_supplier",
    subject: `Purchase Order ${po.id} - ${company}`,
    text: [
      `Yth. ${po.supplierName},`,
      "",
      `Berikut pesanan pembelian ${po.id}:`,
      ...lines,
      "",
      `Total: ${rupiah(po.total)}`,
      "",
      "Mohon konfirmasi ketersediaan dan tanggal kirim.",
      "",
      company,
    ].join("\n"),
  };
}

export function laporanHarian(company: string, to: string, date: string, body: string): EmailDraft {
  return { to, template: "laporan_harian", subject: `Laporan harian ${date} - ${company}`, text: body };
}
