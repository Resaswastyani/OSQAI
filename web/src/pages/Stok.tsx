import { Boxes, Pencil, Plus, Search, SlidersHorizontal, Truck } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Badge, Button, Card, Empty, ErrorNote, Field, FormModal, LoadingRows, PageHead, Segmented, useToast } from "../components/ui.tsx";
import { patch, post } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { number, phone, rupiah } from "../lib/format.ts";
import { useApi } from "../lib/hooks.ts";
import type { Product, Supplier } from "../lib/types.ts";

export function StokPage() {
  const { canEdit } = useAuth();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<"produk" | "supplier">("produk");
  const [q, setQ] = useState("");
  const lowOnly = params.get("low") === "1";
  const products = useApi<Product[]>("/products");
  const suppliers = useApi<Supplier[]>("/suppliers");
  const [edit, setEdit] = useState<Product | "new" | null>(null);
  const [adjust, setAdjust] = useState<Product | null>(null);
  const [editSup, setEditSup] = useState<Supplier | "new" | null>(null);
  const writable = canEdit("stok");
  const canSup = canEdit("pembelian");

  const term = q.trim().toLowerCase();
  const rows = (products.data ?? []).filter((p) => (!lowOnly || p.stock < p.minStock) && (!term || `${p.sku} ${p.name}`.toLowerCase().includes(term)));
  const lowCount = (products.data ?? []).filter((p) => p.stock < p.minStock).length;

  return (
    <>
      <PageHead
        title="Stok & supplier"
        desc="Stok berkurang otomatis saat pesanan dikirim dan bertambah saat barang PO diterima atau produksi selesai."
        actions={
          tab === "produk"
            ? writable && (
                <Button variant="primary" icon={<Plus />} onClick={() => setEdit("new")}>
                  Produk baru
                </Button>
              )
            : canSup && (
                <Button variant="primary" icon={<Plus />} onClick={() => setEditSup("new")}>
                  Supplier baru
                </Button>
              )
        }
      />
      <div className="row between wrap" style={{ marginBottom: 14 }}>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "produk", label: "Produk", count: products.data?.length },
            { value: "supplier", label: "Supplier", count: suppliers.data?.length },
          ]}
        />
        {tab === "produk" && (
          <div className="row wrap" style={{ flex: "1 1 280px", justifyContent: "flex-end" }}>
            <label className="switch">
              <input type="checkbox" checked={lowOnly} onChange={(e) => setParams(e.target.checked ? { low: "1" } : {})} />
              Menipis saja ({lowCount})
            </label>
            <div className="search">
              <Search />
              <input className="input" placeholder="Cari SKU atau nama" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
        )}
      </div>

      {tab === "produk" ? (
        <Card pad={false}>
          {products.error && <ErrorNote message={products.error} onRetry={products.reload} />}
          {products.loading && !products.data ? (
            <LoadingRows />
          ) : rows.length === 0 ? (
            <Empty icon={<Boxes />} title={lowOnly ? "Tidak ada stok menipis" : "Belum ada produk"} />
          ) : (
            <div className="table-wrap">
              <table className="table responsive">
                <thead>
                  <tr>
                    <th>Produk</th>
                    <th className="r">Stok</th>
                    <th className="r hide-md">Minimum</th>
                    <th className="r">Harga jual</th>
                    <th className="r hide-md">HPP</th>
                    <th className="hide-md">Supplier</th>
                    {writable && <th />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => {
                    const low = p.stock < p.minStock;
                    return (
                      <tr key={p.sku}>
                        <td className="lead">
                          <div className="primary">{p.name}</div>
                          <div className="secondary mono">{p.sku}</div>
                        </td>
                        <td className="r" data-label="Stok">
                          <div className="row" style={{ justifyContent: "flex-end", gap: 10 }}>
                            <div className={`stock-bar ${low ? "low" : ""}`} aria-hidden="true">
                              <i style={{ width: `${Math.min(100, (p.stock / Math.max(1, p.minStock * 2)) * 100)}%` }} />
                            </div>
                            <b className="num" style={{ minWidth: 64, textAlign: "right" }}>
                              {number(p.stock)} <span className="subtle" style={{ fontWeight: 500 }}>{p.unit}</span>
                            </b>
                          </div>
                          {low && (
                            <div style={{ marginTop: 4 }}>
                              <Badge tone="red">Di bawah minimum</Badge>
                            </div>
                          )}
                        </td>
                        <td className="r num hide-md" data-label="Minimum">
                          {number(p.minStock)}
                        </td>
                        <td className="r num" data-label="Harga jual">
                          {rupiah(p.price)}
                        </td>
                        <td className="r num hide-md" data-label="HPP">
                          {rupiah(p.cost)}
                        </td>
                        <td className="hide-md" data-label="Supplier">{p.supplierName ?? <span className="subtle">-</span>}</td>
                        {writable && (
                          <td className="actions">
                            <Button size="sm" icon={<SlidersHorizontal />} onClick={() => setAdjust(p)}>
                              Sesuaikan
                            </Button>
                            <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => setEdit(p)} aria-label={`Ubah ${p.name}`} />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card pad={false}>
          {suppliers.loading && !suppliers.data ? (
            <LoadingRows />
          ) : !suppliers.data?.length ? (
            <Empty icon={<Truck />} title="Belum ada supplier" />
          ) : (
            <table className="table responsive">
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Telepon</th>
                  <th>Email</th>
                  {canSup && <th />}
                </tr>
              </thead>
              <tbody>
                {suppliers.data.map((s) => (
                  <tr key={s.id}>
                    <td className="lead">
                      <div className="primary">{s.name}</div>
                      <div className="secondary mono">{s.id}</div>
                    </td>
                    <td data-label="Telepon">{phone(s.phone)}</td>
                    <td data-label="Email">{s.email ?? <span className="subtle">Belum ada, PO tidak bisa dikirim</span>}</td>
                    {canSup && (
                      <td className="actions">
                        <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => setEditSup(s)}>
                          Ubah
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {edit && <ProductModal p={edit === "new" ? null : edit} suppliers={suppliers.data ?? []} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), products.reload())} />}
      {adjust && <AdjustModal p={adjust} onClose={() => setAdjust(null)} onSaved={() => (setAdjust(null), products.reload())} />}
      {editSup && <SupplierModal s={editSup === "new" ? null : editSup} onClose={() => setEditSup(null)} onSaved={() => (setEditSup(null), suppliers.reload(), products.reload())} />}
    </>
  );
}

function ProductModal({ p, suppliers, onClose, onSaved }: { p: Product | null; suppliers: Supplier[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    sku: p?.sku ?? "",
    name: p?.name ?? "",
    unit: p?.unit ?? "pcs",
    price: p?.price ?? 0,
    cost: p?.cost ?? 0,
    stock: 0,
    minStock: p?.minStock ?? 0,
    supplierId: p?.supplierId ?? "",
  });
  const set = (k: keyof typeof f, n = false) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: n ? Number(e.target.value) : e.target.value }));
  return (
    <FormModal
      title={p ? `Ubah ${p.name}` : "Produk baru"}
      onClose={onClose}
      onSubmit={async () => {
        const body = { name: f.name, unit: f.unit, price: f.price, cost: f.cost, minStock: f.minStock, supplierId: f.supplierId || null };
        if (p) await patch(`/products/${encodeURIComponent(p.sku)}`, body);
        else await post("/products", { ...body, sku: f.sku, stock: f.stock });
        toast(p ? "Produk diperbarui" : "Produk ditambahkan");
        onSaved();
      }}
    >
      <div className="form-grid">
        {!p && (
          <Field label="SKU" hint="Huruf, angka, dan strip. Tidak bisa diubah nanti.">
            <input className="input mono" required pattern="[A-Za-z0-9-]{2,30}" value={f.sku} onChange={set("sku")} />
          </Field>
        )}
        <Field label="Nama produk" className={p ? "full" : ""}>
          <input className="input" required minLength={2} value={f.name} onChange={set("name")} />
        </Field>
        <Field label="Satuan">
          <input className="input" required value={f.unit} onChange={set("unit")} placeholder="pcs, roll, lusin" />
        </Field>
        <Field label="Supplier">
          <select className="select" value={f.supplierId} onChange={set("supplierId")}>
            <option value="">Tanpa supplier</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Harga jual (Rp)">
          <input className="input num" type="number" min={0} required value={f.price} onChange={set("price", true)} />
        </Field>
        <Field label="HPP / harga beli (Rp)">
          <input className="input num" type="number" min={0} required value={f.cost} onChange={set("cost", true)} />
        </Field>
        <Field label="Stok minimum" hint="Queen AI memberi peringatan bila stok di bawah angka ini.">
          <input className="input num" type="number" min={0} required value={f.minStock} onChange={set("minStock", true)} />
        </Field>
        {!p && (
          <Field label="Stok awal">
            <input className="input num" type="number" required value={f.stock} onChange={set("stock", true)} />
          </Field>
        )}
      </div>
    </FormModal>
  );
}

function AdjustModal({ p, onClose, onSaved }: { p: Product; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<"in" | "out">("in");
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const after = p.stock + (mode === "in" ? qty : -qty);
  return (
    <FormModal
      title="Penyesuaian stok"
      desc={`${p.name} · stok sekarang ${number(p.stock)} ${p.unit}`}
      onClose={onClose}
      submitLabel="Simpan penyesuaian"
      onSubmit={async () => {
        await post(`/products/${encodeURIComponent(p.sku)}/adjust`, { delta: mode === "in" ? qty : -qty, note });
        toast("Stok disesuaikan");
        onSaved();
      }}
    >
      <div className="stack" style={{ gap: 14 }}>
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "in", label: "Barang masuk" },
            { value: "out", label: "Barang keluar / rusak" },
          ]}
        />
        <div className="form-grid">
          <Field label={`Jumlah (${p.unit})`}>
            <input className="input num" type="number" min={1} required value={qty} onChange={(e) => setQty(Number(e.target.value))} />
          </Field>
          <Field label="Stok setelahnya">
            <input className="input num" readOnly value={`${number(after)} ${p.unit}`} style={{ color: after < 0 ? "var(--red)" : undefined }} />
          </Field>
          <Field label="Catatan" className="full" hint="Contoh: hasil stock opname, barang rusak, retur pelanggan.">
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </Field>
        </div>
      </div>
    </FormModal>
  );
}

function SupplierModal({ s, onClose, onSaved }: { s: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: s?.name ?? "", phone: s?.phone ?? "", email: s?.email ?? "" });
  return (
    <FormModal
      title={s ? `Ubah ${s.name}` : "Supplier baru"}
      onClose={onClose}
      onSubmit={async () => {
        const body = { name: f.name, phone: f.phone || null, email: f.email };
        if (s) await patch(`/suppliers/${s.id}`, body);
        else await post("/suppliers", body);
        toast("Supplier disimpan");
        onSaved();
      }}
    >
      <div className="form-grid">
        <Field label="Nama supplier" className="full">
          <input className="input" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Telepon / WhatsApp">
          <input className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="Email" hint="PO dikirim ke alamat ini.">
          <input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
      </div>
    </FormModal>
  );
}
