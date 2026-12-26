// Dipakai bersama oleh server dan tampilan web. Server tetap jadi penentu akhir izin.

export const ROLES = [
  "owner",
  "manager",
  "purchasing",
  "ppic",
  "inventory",
  "sales",
  "marketing",
  "digital_marketing",
  "finance",
  "hr",
  "it",
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner",
  manager: "Manager",
  purchasing: "Purchasing",
  ppic: "PPIC",
  inventory: "Inventory",
  sales: "Sales & CRM",
  marketing: "Marketing",
  digital_marketing: "Digital Marketing",
  finance: "Finance",
  hr: "HR & Admin",
  it: "IT & Programmer",
};

export type Module =
  | "beranda"
  | "queen"
  | "kantor"
  | "persetujuan"
  | "stok"
  | "pembelian"
  | "produksi"
  | "penjualan"
  | "pelanggan"
  | "whatsapp"
  | "tagihan"
  | "otomasi"
  | "pengguna";

type Rule = { read: readonly Role[] | "all"; write: readonly Role[] };

const LEAD: Role[] = ["owner", "manager"];

export const ACCESS: Record<Module, Rule> = {
  beranda: { read: "all", write: [] },
  queen: { read: "all", write: [] },
  kantor: { read: "all", write: [] },
  persetujuan: { read: "all", write: [] },
  stok: { read: [...LEAD, "purchasing", "ppic", "inventory", "sales", "finance"], write: [...LEAD, "inventory", "purchasing"] },
  pembelian: { read: [...LEAD, "purchasing", "finance", "inventory"], write: [...LEAD, "purchasing"] },
  produksi: { read: [...LEAD, "ppic", "inventory", "purchasing"], write: [...LEAD, "ppic"] },
  penjualan: { read: [...LEAD, "sales", "finance", "marketing"], write: [...LEAD, "sales"] },
  pelanggan: { read: [...LEAD, "sales", "marketing", "digital_marketing", "finance"], write: [...LEAD, "sales"] },
  whatsapp: { read: [...LEAD, "sales"], write: [...LEAD, "sales"] },
  tagihan: { read: [...LEAD, "finance"], write: ["owner", "finance"] },
  otomasi: { read: [...LEAD, "it"], write: LEAD },
  pengguna: { read: LEAD, write: ["owner"] },
};

export function canRead(role: Role, m: Module): boolean {
  const r = ACCESS[m].read;
  return r === "all" || r.includes(role);
}

export function canWrite(role: Role, m: Module): boolean {
  return ACCESS[m].write.includes(role);
}
