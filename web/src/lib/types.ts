// Bentuk data dari API (tanggal datang sebagai string ISO).
import type { Role } from "../../../shared/access.ts";

export type { Role };

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  active: boolean;
  pinSet: boolean;
  createdAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
}

export interface Product {
  sku: string;
  name: string;
  unit: string;
  price: number;
  cost: number;
  stock: number;
  minStock: number;
  supplierId: string | null;
  supplierName?: string | null;
  updatedAt: string;
}

export type Stage = "lead" | "prospek" | "pelanggan";

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  company: string | null;
  stage: Stage;
  lastInboundAt: string | null;
  createdAt: string;
  mode?: "ai" | "human" | null;
  lastMessageAt?: string | null;
}

export interface Note {
  id: number;
  byLabel: string;
  text: string;
  createdAt: string;
}

export interface Message {
  id: number;
  customerId: string;
  sender: "customer" | "ai" | "staff";
  text: string;
  createdAt: string;
}

export interface ConversationRow {
  customerId: string;
  name: string;
  phone: string;
  stage: Stage;
  mode: "ai" | "human";
  updatedAt: string;
  lastText: string | null;
  lastSender: string | null;
  lastAt: string | null;
  lastInboundAt: string | null;
}

export interface OrderItem {
  sku: string;
  name?: string;
  unit?: string;
  qty: number;
  price: number;
}

export type OrderStatus = "baru" | "diproses" | "dikirim" | "selesai" | "batal";

export interface Order {
  id: string;
  customerId: string;
  customerName?: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
  items: OrderItem[];
}

export interface Invoice {
  id: string;
  orderId: string | null;
  customerId: string;
  customerName?: string;
  customerEmail?: string | null;
  amount: number;
  dueDate: string;
  paid: boolean;
  paidAt: string | null;
  lastReminderAt: string | null;
  createdAt: string;
}

export type PoStatus = "draft" | "dikirim" | "siap_dibayar" | "dibayar" | "batal";

export interface PurchaseOrder {
  id: string;
  supplierId: string;
  supplierName?: string;
  supplierEmail?: string | null;
  status: PoStatus;
  total: number;
  receivedAt: string | null;
  createdAt: string;
  items: { sku: string; name?: string; unit?: string; qty: number; cost: number }[];
}

export type WoStatus = "rencana" | "berjalan" | "selesai" | "batal";

export interface WorkOrder {
  id: string;
  sku: string;
  productName?: string;
  qty: number;
  startDate: string;
  status: WoStatus;
  createdAt: string;
}

export interface Task {
  id: string;
  type: "eskalasi" | "permintaan_penawaran" | "minat";
  customerId: string | null;
  customerName?: string;
  note: string;
  role: Role;
  createdAt: string;
}

export interface Approval {
  id: string;
  kind: "confirm" | "approve";
  toolName: string;
  summary: string;
  actor: { staffId: string; role: Role; name: string };
  requestedBy: string | null;
  approverRoles: Role[];
  status: "menunggu" | "dijalankan" | "ditolak" | "kedaluwarsa" | "gagal";
  result: unknown;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  actor: string;
  actorRole: Role | null;
  action: string;
  level: number | null;
  decision: string;
  detail: { label?: string; oleh?: string; [k: string]: unknown } | null;
}

export interface OutboxEmail {
  id: string;
  toAddr: string;
  subject: string;
  body: string;
  template: string | null;
  origin: string;
  status: "draft" | "terkirim" | "gagal";
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  model: string | null;
  createdAt: string;
}

export interface SalesSummary {
  periodeHari: number;
  jumlahPesanan: number;
  omzet: number;
  produkTeratas: { sku: string; name: string; qty: number; revenue: number }[];
}

export interface Receivables {
  totalBelumDibayar: number;
  lewatJatuhTempo: { invoice: string; pelanggan?: string; jumlah: number; jatuhTempo: string }[];
  jatuhTempo3Hari: { invoice: string; pelanggan?: string; jumlah: number; jatuhTempo: string }[];
}

export interface ChatStats {
  percakapanAktif: number;
  pesanMasuk: number;
  balasanAi: number;
  menungguAdmin: number;
  tugasTerbuka: { eskalasi: number; permintaanPenawaran: number; minat: number };
}

export interface Dashboard {
  sales7: SalesSummary | null;
  sales30: SalesSummary | null;
  daily: { day: string; revenue: number }[] | null;
  receivables: Receivables | null;
  lowStock: Product[] | null;
  chats: ChatStats | null;
  waiting: ConversationRow[] | null;
  pending: Approval[];
  report: { id: number; content: string; model: string | null; createdAt: string } | null;
  activity: AuditEntry[] | null;
}

export interface Status {
  company: string;
  ai: { configured: boolean; models: string[] };
  whatsapp: { live: boolean };
  email: { live: boolean };
  stt: string;
  timezone: string;
}

export interface Job {
  name: string;
  cron: string;
  label: string;
  last: { at: string; result: { label?: string; result?: string } | null } | null;
}
