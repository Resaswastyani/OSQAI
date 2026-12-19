import { newId, type Queryable } from "../db/db.ts";
import type { PoItem, PurchaseOrder, WorkOrder } from "./types.ts";

const PO_COLS = `po.id, po.supplier_id, s.name as supplier_name, s.email as supplier_email, po.status, po.total, po.received_at, po.created_by, po.created_at`;

async function withItems(q: Queryable, pos: Omit<PurchaseOrder, "items">[]): Promise<PurchaseOrder[]> {
  if (pos.length === 0) return [];
  const items = await q.query<PoItem & { poId: string }>(
    `select i.po_id, i.sku, p.name, p.unit, i.qty, i.cost from purchase_order_items i
       join products p on p.sku = i.sku where i.po_id = any($1::text[])`,
    [pos.map((p) => p.id)],
  );
  return pos.map((po) => ({ ...po, items: items.filter((i) => i.poId === po.id).map(({ poId: _p, ...rest }) => rest) }));
}

export async function listPurchaseOrders(q: Queryable): Promise<PurchaseOrder[]> {
  const rows = await q.query<Omit<PurchaseOrder, "items">>(
    `select ${PO_COLS} from purchase_orders po join suppliers s on s.id = po.supplier_id order by po.created_at desc limit 300`,
  );
  return withItems(q, rows);
}

export async function getPurchaseOrder(q: Queryable, id: string): Promise<PurchaseOrder | undefined> {
  const rows = await q.query<Omit<PurchaseOrder, "items">>(
    `select ${PO_COLS} from purchase_orders po join suppliers s on s.id = po.supplier_id where po.id = $1`,
    [id],
  );
  return (await withItems(q, rows))[0];
}

/** Draft PO dipisah per supplier; harga dari harga beli di master produk. */
export async function createDraftPOs(
  q: Queryable,
  items: { sku: string; qty: number }[],
  createdBy: string | null,
): Promise<PurchaseOrder[]> {
  const products = await q.query<{ sku: string; cost: number; supplierId: string | null }>(
    "select sku, cost, supplier_id from products where sku = any($1::text[])",
    [items.map((i) => i.sku)],
  );
  const bySupplier = new Map<string, { sku: string; qty: number; cost: number }[]>();
  for (const it of items) {
    const p = products.find((x) => x.sku === it.sku);
    if (!p) throw new Error(`SKU tidak dikenal: ${it.sku}`);
    if (!p.supplierId) throw new Error(`Produk ${it.sku} belum punya supplier`);
    const list = bySupplier.get(p.supplierId) ?? [];
    list.push({ sku: it.sku, qty: it.qty, cost: p.cost });
    bySupplier.set(p.supplierId, list);
  }
  const out: PurchaseOrder[] = [];
  for (const [supplierId, lines] of bySupplier) {
    const id = newId("PO");
    const total = lines.reduce((s, l) => s + l.qty * l.cost, 0);
    await q.query("insert into purchase_orders (id, supplier_id, total, created_by) values ($1,$2,$3,$4)", [id, supplierId, total, createdBy]);
    for (const l of lines) {
      await q.query("insert into purchase_order_items (po_id, sku, qty, cost) values ($1,$2,$3,$4)", [id, l.sku, l.qty, l.cost]);
    }
    out.push((await getPurchaseOrder(q, id))!);
  }
  return out;
}

export async function setPOStatus(q: Queryable, id: string, status: PurchaseOrder["status"]) {
  await q.query("update purchase_orders set status = $2 where id = $1", [id, status]);
}

/** Barang PO diterima di gudang: tambah stok. */
export async function receivePO(q: Queryable, id: string) {
  const po = await getPurchaseOrder(q, id);
  if (!po) throw new Error("PO tidak ditemukan");
  if (po.receivedAt) throw new Error("Barang PO ini sudah diterima");
  if (po.status === "draft" || po.status === "batal") throw new Error("PO belum dikirim ke supplier");
  await q.query("update purchase_orders set received_at = now() where id = $1", [id]);
  for (const it of po.items) await q.query("update products set stock = stock + $2, updated_at = now() where sku = $1", [it.sku, it.qty]);
}

const WO_COLS = "w.id, w.sku, p.name as product_name, w.qty, w.start_date, w.status, w.created_by, w.created_at";

export function listWorkOrders(q: Queryable, activeOnly = false): Promise<WorkOrder[]> {
  return q.query<WorkOrder>(
    `select ${WO_COLS} from work_orders w join products p on p.sku = w.sku
      where not $1::boolean or w.status in ('rencana','berjalan')
      order by w.start_date, w.created_at limit 300`,
    [activeOnly],
  );
}

export async function createWorkOrder(
  q: Queryable,
  w: { sku: string; qty: number; startDate: string; createdBy: string | null },
): Promise<WorkOrder> {
  const id = newId("WO");
  await q.query("insert into work_orders (id, sku, qty, start_date, created_by) values ($1,$2,$3,$4,$5)", [id, w.sku, w.qty, w.startDate, w.createdBy]);
  return (await q.query<WorkOrder>(`select ${WO_COLS} from work_orders w join products p on p.sku = w.sku where w.id = $1`, [id]))[0]!;
}

export async function setWorkOrderStatus(q: Queryable, id: string, status: WorkOrder["status"]) {
  const [before] = await q.query<{ status: string; sku: string; qty: number }>("select status, sku, qty from work_orders where id = $1", [id]);
  if (!before) throw new Error("Perintah kerja tidak ditemukan");
  // Produksi selesai: barang jadi masuk stok.
  if (before.status !== "selesai" && status === "selesai") {
    await q.query("update products set stock = stock + $2, updated_at = now() where sku = $1", [before.sku, before.qty]);
  }
  await q.query("update work_orders set status = $2 where id = $1", [id, status]);
}
