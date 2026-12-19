import { Ban, ChevronDown, ChevronRight, PackageCheck, Plus, Send, ShoppingCart, Wallet } from "lucide-react";
import { Fragment, useState } from "react";
import { ItemsEditor, type ItemRow } from "../components/ItemsEditor.tsx";
import { Badge, Button, Card, Empty, ErrorNote, FormModal, LoadingRows, PageHead, Segmented, StatusBadge, useToast } from "../components/ui.tsx";
import { post } from "../lib/api.ts";
import { useAuth, useMe } from "../lib/auth.tsx";
import { dateShort, dateTime, number, rupiah } from "../lib/format.ts";
import { useAction, useApi } from "../lib/hooks.ts";
import type { Product, PurchaseOrder } from "../lib/types.ts";

type Filter = "aktif" | "semua";

export function PembelianPage() {
  const me = useMe();
  const { canEdit } = useAuth();
  const toast = useToast();
  const pos = useApi<PurchaseOrder[]>("/purchase-orders");
  const products = useApi<Product[]>(canEdit("pembelian") ? "/products" : null);
  const [filter, setFilter] = useState<Filter>("aktif");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const { busy, run } = useAction();

  const isBuyer = canEdit("pembelian");
  const isWarehouse = ["owner", "manager", "inventory", "purchasing"].includes(me.role);
  const isFinance = canEdit("tagihan");
  const rows = (pos.data ?? []).filter((p) => filter === "semua" || !["dibayar", "batal"].includes(p.status));

  const act = (id: string, label: string, path: string, body?: unknown) =>
    run(id + path, async () => {
      try {
        await post(`/purchase-orders/${id}/${path}`, body);
        toast(label);
        pos.reload();
      } catch (e) {
        toast((e as Error).message, "err");
      }
    });

  return (
    <>
      <PageHead
        title="Pembelian"
        desc="Draft PO bisa dibuat Queen AI atau manual. Pengiriman ke supplier lewat email, pembayaran menunggu persetujuan owner."
        actions={
          isBuyer && (
            <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>
              Buat PO
            </Button>
          )
        }
      />
      <div style={{ marginBottom: 14 }}>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "aktif", label: "Berjalan" },
            { value: "semua", label: "Semua" },
          ]}
        />
      </div>
      <Card pad={false}>
        {pos.error && <ErrorNote message={pos.error} onRetry={pos.reload} />}
        {pos.loading && !pos.data ? (
          <LoadingRows />
        ) : rows.length === 0 ? (
          <Empty icon={<ShoppingCart />} title="Belum ada PO berjalan">
            Minta Queen AI: "buat draft PO untuk barang yang stoknya menipis".
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead>
                <tr>
                  <th>PO</th>
                  <th>Supplier</th>
                  <th className="r">Total</th>
                  <th>Status</th>
                  <th>Barang</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((po) => (
                  <Fragment key={po.id}>
                    <tr className="click" onClick={() => setOpen(open === po.id ? null : po.id)}>
                      <td className="lead">
                        <div className="row" style={{ gap: 6 }}>
                          {open === po.id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                          <span className="primary mono">{po.id}</span>
                        </div>
                        <div className="secondary" style={{ marginLeft: 21 }}>
                          {dateShort(po.createdAt)}
                        </div>
                      </td>
                      <td data-label="Supplier">{po.supplierName}</td>
                      <td className="r num" data-label="Total">
                        {rupiah(po.total)}
                      </td>
                      <td data-label="Status">
                        <StatusBadge status={po.status} />
                      </td>
                      <td data-label="Barang">{po.receivedAt ? <Badge tone="green">Diterima {dateShort(po.receivedAt)}</Badge> : <span className="subtle">Belum diterima</span>}</td>
                      <td className="actions" onClick={(e) => e.stopPropagation()}>
                        {po.status === "draft" && isBuyer && (
                          <Button size="sm" variant="primary" icon={<Send />} loading={busy === po.id + "send"} onClick={() => act(po.id, "PO terkirim ke supplier", "send")}>
                            Kirim ke supplier
                          </Button>
                        )}
                        {!po.receivedAt && ["dikirim", "siap_dibayar", "dibayar"].includes(po.status) && isWarehouse && (
                          <Button size="sm" icon={<PackageCheck />} loading={busy === po.id + "receive"} onClick={() => act(po.id, "Barang diterima, stok bertambah", "receive")}>
                            Terima barang
                          </Button>
                        )}
                        {po.status === "siap_dibayar" && isFinance && (
                          <Button size="sm" variant="gold" icon={<Wallet />} loading={busy === po.id + "status"} onClick={() => act(po.id, "Pembayaran dicatat", "status", { status: "dibayar" })}>
                            Tandai dibayar
                          </Button>
                        )}
                        {["draft", "dikirim"].includes(po.status) && isBuyer && (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Ban />}
                            onClick={() => confirm(`Batalkan ${po.id}?`) && act(po.id, "PO dibatalkan", "status", { status: "batal" })}
                            aria-label="Batalkan PO"
                          />
                        )}
                      </td>
                    </tr>
                    {open === po.id && (
                      <tr>
                        <td colSpan={6} style={{ background: "var(--surface-2)" }}>
                          <table className="table" style={{ background: "transparent" }}>
                            <thead>
                              <tr>
                                <th>Barang</th>
                                <th className="r">Jumlah</th>
                                <th className="r">Harga</th>
                                <th className="r">Subtotal</th>
                              </tr>
                            </thead>
                            <tbody>
                              {po.items.map((it) => (
                                <tr key={it.sku}>
                                  <td>
                                    {it.name} <span className="subtle mono">{it.sku}</span>
                                  </td>
                                  <td className="r num">
                                    {number(it.qty)} {it.unit}
                                  </td>
                                  <td className="r num">{rupiah(it.cost)}</td>
                                  <td className="r num">{rupiah(it.cost * it.qty)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <div className="subtle" style={{ fontSize: 12.5, padding: "8px 14px 2px" }}>
                            Email supplier: {po.supplierEmail ?? "belum ada"} · dibuat {dateTime(po.createdAt)}
                            {po.status === "dikirim" && " · pembayaran diajukan lewat Queen AI (perlu PIN owner)"}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {creating && <CreatePo products={products.data ?? []} onClose={() => setCreating(false)} onSaved={() => (setCreating(false), pos.reload())} />}
    </>
  );
}

function CreatePo({ products, onClose, onSaved }: { products: Product[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const low = products.filter((p) => p.stock < p.minStock && p.supplierId);
  const [rows, setRows] = useState<ItemRow[]>(low.length ? low.map((p) => ({ sku: p.sku, qty: Math.max(1, p.minStock * 2 - p.stock) })) : [{ sku: "", qty: 1 }]);
  return (
    <FormModal
      wide
      title="Buat draft PO"
      desc={low.length ? "Terisi otomatis dari produk yang stoknya di bawah minimum. PO dipisah per supplier." : "PO dipisah otomatis per supplier."}
      submitLabel="Buat draft"
      onClose={onClose}
      onSubmit={async () => {
        const made = await post<PurchaseOrder[]>("/purchase-orders", { items: rows.filter((r) => r.sku) });
        toast(`${made.length} draft PO dibuat`);
        onSaved();
      }}
    >
      <ItemsEditor products={products.filter((p) => p.supplierId)} rows={rows} onChange={setRows} priceOf={(p) => p.cost} />
    </FormModal>
  );
}
