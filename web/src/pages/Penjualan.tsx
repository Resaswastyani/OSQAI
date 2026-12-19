import { Plus, Receipt, Search } from "lucide-react";
import { useState } from "react";
import { ItemsEditor, type ItemRow } from "../components/ItemsEditor.tsx";
import { Card, Empty, ErrorNote, Field, FormModal, LoadingRows, PageHead, Segmented, StatusBadge, Button, useToast } from "../components/ui.tsx";
import { post } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { dateTime, number, rupiah } from "../lib/format.ts";
import { useApi } from "../lib/hooks.ts";
import type { Customer, Order, OrderStatus, Product } from "../lib/types.ts";

const NEXT: Record<OrderStatus, OrderStatus[]> = {
  baru: ["diproses", "batal"],
  diproses: ["dikirim", "batal"],
  dikirim: ["selesai"],
  selesai: [],
  batal: [],
};

const LABEL: Record<OrderStatus, string> = { baru: "Baru", diproses: "Diproses", dikirim: "Dikirim", selesai: "Selesai", batal: "Batal" };

export function PenjualanPage() {
  const { canEdit, can } = useAuth();
  const toast = useToast();
  const orders = useApi<Order[]>("/orders");
  const writable = canEdit("penjualan");
  const [filter, setFilter] = useState<"aktif" | "semua">("aktif");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);

  const term = q.trim().toLowerCase();
  const rows = (orders.data ?? []).filter(
    (o) => (filter === "semua" || ["baru", "diproses", "dikirim"].includes(o.status)) && (!term || `${o.id} ${o.customerName}`.toLowerCase().includes(term)),
  );

  async function change(o: Order, status: OrderStatus) {
    if (status === "batal" && !confirm(`Batalkan pesanan ${o.id}?`)) return;
    try {
      await post(`/orders/${o.id}/status`, { status });
      toast(status === "dikirim" ? "Pesanan dikirim, stok sudah dikurangi" : `Status pesanan: ${LABEL[status]}`);
      orders.reload();
    } catch (e) {
      toast((e as Error).message, "err");
    }
  }

  return (
    <>
      <PageHead
        title="Penjualan"
        desc="Pesanan dari tim sales atau hasil percakapan WhatsApp. Invoice dibuat otomatis untuk setiap pesanan."
        actions={
          writable && can("pelanggan") && (
            <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>
              Pesanan baru
            </Button>
          )
        }
      />
      <div className="row between wrap" style={{ marginBottom: 14 }}>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "aktif", label: "Berjalan" },
            { value: "semua", label: "Semua" },
          ]}
        />
        <div className="search">
          <Search />
          <input className="input" placeholder="Cari nomor atau pelanggan" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <Card pad={false}>
        {orders.error && <ErrorNote message={orders.error} onRetry={orders.reload} />}
        {orders.loading && !orders.data ? (
          <LoadingRows />
        ) : !rows.length ? (
          <Empty icon={<Receipt />} title="Tidak ada pesanan" />
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead>
                <tr>
                  <th>Pesanan</th>
                  <th>Pelanggan</th>
                  <th>Barang</th>
                  <th className="r">Total</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td className="lead">
                      <div className="primary mono">{o.id}</div>
                      <div className="secondary">{dateTime(o.createdAt)}</div>
                    </td>
                    <td data-label="Pelanggan">{o.customerName}</td>
                    <td data-label="Barang" style={{ maxWidth: 280 }}>
                      <span className="muted" style={{ fontSize: 13 }}>
                        {o.items.map((i) => `${i.name ?? i.sku} × ${number(i.qty)}`).join(", ")}
                      </span>
                    </td>
                    <td className="r num" data-label="Total">
                      {rupiah(o.total)}
                    </td>
                    <td data-label="Status">
                      {writable && NEXT[o.status].length ? (
                        <select
                          className="select"
                          style={{ height: 30, width: "auto", fontSize: 12.5, fontWeight: 600 }}
                          value={o.status}
                          onChange={(e) => change(o, e.target.value as OrderStatus)}
                          aria-label={`Ubah status ${o.id}`}
                        >
                          <option value={o.status}>{LABEL[o.status]}</option>
                          {NEXT[o.status].map((s) => (
                            <option key={s} value={s}>
                              → {LABEL[s]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <StatusBadge status={o.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {creating && <CreateOrder onClose={() => setCreating(false)} onSaved={() => (setCreating(false), orders.reload())} />}
    </>
  );
}

export function CreateOrder({ customerId, onClose, onSaved }: { customerId?: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const customers = useApi<Customer[]>("/customers");
  const products = useApi<Product[]>("/products");
  const [cust, setCust] = useState(customerId ?? "");
  const [rows, setRows] = useState<ItemRow[]>([{ sku: "", qty: 1 }]);
  const [dueDays, setDueDays] = useState(14);
  return (
    <FormModal
      wide
      title="Pesanan baru"
      desc="Harga diambil dari daftar produk. Invoice dibuat otomatis."
      submitLabel="Simpan pesanan"
      onClose={onClose}
      onSubmit={async () => {
        const out = await post<{ order: Order; invoiceId: string }>("/orders", { customerId: cust, items: rows.filter((r) => r.sku), dueDays });
        toast(`Pesanan ${out.order.id} dibuat · invoice ${out.invoiceId}`);
        onSaved();
      }}
    >
      <div className="stack">
        <div className="form-grid">
          <Field label="Pelanggan">
            <select className="select" required value={cust} onChange={(e) => setCust(e.target.value)}>
              <option value="">Pilih pelanggan…</option>
              {(customers.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.company && c.company !== c.name ? ` · ${c.company}` : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Jatuh tempo (hari)">
            <input className="input num" type="number" min={0} max={120} value={dueDays} onChange={(e) => setDueDays(Number(e.target.value))} />
          </Field>
        </div>
        <ItemsEditor products={products.data ?? []} rows={rows} onChange={setRows} priceOf={(p) => p.price} />
      </div>
    </FormModal>
  );
}
