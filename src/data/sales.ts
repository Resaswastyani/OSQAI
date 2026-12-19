import { addDays } from "../core/util.ts";
import { newId, type Queryable } from "../db/db.ts";
import type { Invoice, Order, OrderItem } from "./types.ts";

async function attachItems(q: Queryable, orders: Omit<Order, "items">[]): Promise<Order[]> {
  if (orders.length === 0) return [];
  const items = await q.query<OrderItem & { orderId: string }>(
    `select i.order_id, i.sku, p.name, p.unit, i.qty, i.price from order_items i
       join products p on p.sku = i.sku where i.order_id = any($1::text[])`,
    [orders.map((o) => o.id)],
  );
  return orders.map((o) => ({ ...o, items: items.filter((i) => i.orderId === o.id).map(({ orderId: _o, ...rest }) => rest) }));
}

export async function listOrders(q: Queryable, customerId?: string): Promise<Order[]> {
  const rows = await q.query<Omit<Order, "items">>(
    `select o.id, o.customer_id, c.name as customer_name, o.status, o.total, o.created_at
       from orders o join customers c on c.id = o.customer_id
      where $1::text is null or o.customer_id = $1
      order by o.created_at desc limit 300`,
    [customerId ?? null],
  );
  return attachItems(q, rows);
}

export async function getOrder(q: Queryable, id: string): Promise<Order | undefined> {
  const rows = await q.query<Omit<Order, "items">>(
    `select o.id, o.customer_id, c.name as customer_name, o.status, o.total, o.created_at
       from orders o join customers c on c.id = o.customer_id where o.id = $1`,
    [id],
  );
  return (await attachItems(q, rows))[0];
}

/** Buat pesanan + invoice sekaligus. Harga diambil dari master produk. */
export async function createOrder(
  q: Queryable,
  o: { customerId: string; items: { sku: string; qty: number }[]; dueDays: number; createdBy: string | null; today: string },
): Promise<{ order: Order; invoiceId: string }> {
  const skus = o.items.map((i) => i.sku);
  const prices = await q.query<{ sku: string; price: number }>("select sku, price from products where sku = any($1::text[])", [skus]);
  const missing = skus.filter((s) => !prices.some((p) => p.sku === s));
  if (missing.length) throw new Error(`SKU tidak dikenal: ${missing.join(", ")}`);
  const lines = o.items.map((i) => ({ ...i, price: prices.find((p) => p.sku === i.sku)!.price }));
  const total = lines.reduce((s, l) => s + l.qty * l.price, 0);
  const id = newId("SO");
  await q.query("insert into orders (id, customer_id, total, created_by) values ($1,$2,$3,$4)", [id, o.customerId, total, o.createdBy]);
  for (const l of lines) {
    await q.query("insert into order_items (order_id, sku, qty, price) values ($1,$2,$3,$4)", [id, l.sku, l.qty, l.price]);
  }
  const invoiceId = newId("INV");
  await q.query("insert into invoices (id, order_id, customer_id, amount, due_date) values ($1,$2,$3,$4,$5)", [
    invoiceId,
    id,
    o.customerId,
    total,
    addDays(o.today, o.dueDays),
  ]);
  await q.query("update customers set stage = 'pelanggan' where id = $1", [o.customerId]);
  return { order: (await getOrder(q, id))!, invoiceId };
}

/** Ubah status pesanan. Saat pertama kali "dikirim", stok berkurang sesuai isi pesanan. */
export async function setOrderStatus(q: Queryable, id: string, status: Order["status"]): Promise<Order | undefined> {
  const before = await getOrder(q, id);
  if (!before) return undefined;
  const shippedBefore = before.status === "dikirim" || before.status === "selesai";
  const shippedNow = status === "dikirim" || status === "selesai";
  if (!shippedBefore && shippedNow) {
    for (const it of before.items) await q.query("update products set stock = stock - $2, updated_at = now() where sku = $1", [it.sku, it.qty]);
  }
  await q.query("update orders set status = $2 where id = $1", [id, status]);
  return getOrder(q, id);
}

const INV_COLS = `i.id, i.order_id, i.customer_id, c.name as customer_name, c.email as customer_email, i.amount,
  i.due_date, i.paid, i.paid_at, i.last_reminder_at, i.created_at`;

export function listInvoices(q: Queryable, filter: { customerId?: string; unpaidOnly?: boolean } = {}): Promise<Invoice[]> {
  return q.query<Invoice>(
    `select ${INV_COLS} from invoices i join customers c on c.id = i.customer_id
      where ($1::text is null or i.customer_id = $1) and (not $2::boolean or not i.paid)
      order by i.paid, i.due_date limit 500`,
    [filter.customerId ?? null, filter.unpaidOnly ?? false],
  );
}

export async function getInvoice(q: Queryable, id: string): Promise<Invoice | undefined> {
  return (await q.query<Invoice>(`select ${INV_COLS} from invoices i join customers c on c.id = i.customer_id where i.id = $1`, [id]))[0];
}

export async function markInvoicePaid(q: Queryable, id: string) {
  await q.query("update invoices set paid = true, paid_at = now() where id = $1", [id]);
}

export async function markReminded(q: Queryable, id: string) {
  await q.query("update invoices set last_reminder_at = now() where id = $1", [id]);
}

// ---------- Angka untuk dashboard & laporan ----------

export async function salesSummary(q: Queryable, days: number) {
  const [tot] = await q.query<{ orders: number; revenue: number }>(
    `select count(*)::int as orders, coalesce(sum(total), 0)::bigint as revenue from orders
      where status <> 'batal' and created_at >= now() - make_interval(days => $1)`,
    [days],
  );
  const top = await q.query<{ sku: string; name: string; qty: number; revenue: number }>(
    `select i.sku, p.name, sum(i.qty)::int as qty, sum(i.qty * i.price)::bigint as revenue
       from order_items i join orders o on o.id = i.order_id join products p on p.sku = i.sku
      where o.status <> 'batal' and o.created_at >= now() - make_interval(days => $1)
      group by i.sku, p.name order by revenue desc limit 5`,
    [days],
  );
  return { periodeHari: days, jumlahPesanan: tot?.orders ?? 0, omzet: tot?.revenue ?? 0, produkTeratas: top };
}

export async function dailyRevenue(q: Queryable, days: number, tz: string) {
  return q.query<{ day: string; revenue: number }>(
    `select to_char(d, 'YYYY-MM-DD') as day,
            coalesce((select sum(total) from orders o where o.status <> 'batal'
                       and (o.created_at at time zone $2)::date = d::date), 0)::bigint as revenue
       from generate_series((now() at time zone $2)::date - ($1 - 1), (now() at time zone $2)::date, interval '1 day') d
      order by d`,
    [days, tz],
  );
}

export async function receivables(q: Queryable, today: string) {
  const unpaid = await listInvoices(q, { unpaidOnly: true });
  const row = (i: Invoice) => ({ invoice: i.id, pelanggan: i.customerName, jumlah: i.amount, jatuhTempo: i.dueDate });
  const soon = addDays(today, 3);
  return {
    totalBelumDibayar: unpaid.reduce((s, i) => s + i.amount, 0),
    lewatJatuhTempo: unpaid.filter((i) => i.dueDate < today).map(row),
    jatuhTempo3Hari: unpaid.filter((i) => i.dueDate >= today && i.dueDate <= soon).map(row),
  };
}
