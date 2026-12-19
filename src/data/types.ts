import type { Role } from "../../shared/access.ts";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  active: boolean;
  pinSet: boolean;
  lastInboundAt: Date | null;
  createdAt: Date;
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
  updatedAt: Date;
}

export type Stage = "lead" | "prospek" | "pelanggan";

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  company: string | null;
  stage: Stage;
  lastInboundAt: Date | null;
  createdAt: Date;
}

export interface Note {
  id: number;
  customerId: string;
  byLabel: string;
  text: string;
  createdAt: Date;
}

export interface Conversation {
  customerId: string;
  mode: "ai" | "human";
  analyzedUntil: Date | null;
  updatedAt: Date;
}

export interface Message {
  id: number;
  customerId: string;
  sender: "customer" | "ai" | "staff";
  staffId: string | null;
  text: string;
  waId: string | null;
  createdAt: Date;
}

export interface OrderItem {
  sku: string;
  name?: string;
  unit?: string;
  qty: number;
  price: number;
}

export interface Order {
  id: string;
  customerId: string;
  customerName?: string;
  status: "baru" | "diproses" | "dikirim" | "selesai" | "batal";
  total: number;
  createdAt: Date;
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
  paidAt: Date | null;
  lastReminderAt: Date | null;
  createdAt: Date;
}

export interface PoItem {
  sku: string;
  name?: string;
  unit?: string;
  qty: number;
  cost: number;
}

export interface PurchaseOrder {
  id: string;
  supplierId: string;
  supplierName?: string;
  supplierEmail?: string | null;
  status: "draft" | "dikirim" | "siap_dibayar" | "dibayar" | "batal";
  total: number;
  receivedAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  items: PoItem[];
}

export interface WorkOrder {
  id: string;
  sku: string;
  productName?: string;
  qty: number;
  startDate: string;
  status: "rencana" | "berjalan" | "selesai" | "batal";
  createdBy: string | null;
  createdAt: Date;
}

export interface Task {
  id: string;
  type: "eskalasi" | "permintaan_penawaran" | "minat";
  customerId: string | null;
  customerName?: string;
  note: string;
  role: Role;
  status: "terbuka" | "selesai";
  createdAt: Date;
}

export type StaffActor = { kind: "staff"; staffId: string; role: Role; name: string };

export interface Approval {
  id: string;
  kind: "confirm" | "approve";
  toolName: string;
  args: unknown;
  summary: string;
  actor: StaffActor;
  requestedBy: string | null;
  approverRoles: Role[];
  status: "menunggu" | "dijalankan" | "ditolak" | "kedaluwarsa" | "gagal";
  result: unknown;
  decidedBy: string | null;
  createdAt: Date;
  decidedAt: Date | null;
}

export interface AuditEntry {
  id: number;
  at: Date;
  actor: string;
  actorRole: Role | null;
  action: string;
  level: number | null;
  decision: string;
  detail: unknown;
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
  createdAt: Date;
  sentAt: Date | null;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** Nomor Indonesia ke format WhatsApp: "0812-3456-7890" -> "6281234567890". */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  return digits;
}

export const ms = (d: Date | null | undefined): number | undefined => (d ? new Date(d).getTime() : undefined);
