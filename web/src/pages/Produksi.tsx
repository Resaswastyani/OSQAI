import { CheckCircle2, Factory, Play, Plus, XCircle } from "lucide-react";
import { useState } from "react";
import { Button, Card, Empty, ErrorNote, Field, FormModal, LoadingRows, PageHead, Segmented, StatusBadge, useToast } from "../components/ui.tsx";
import { post } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { dateLong, number, todayWib } from "../lib/format.ts";
import { useAction, useApi } from "../lib/hooks.ts";
import type { Product, WoStatus, WorkOrder } from "../lib/types.ts";

export function ProduksiPage() {
  const { canEdit } = useAuth();
  const toast = useToast();
  const wos = useApi<WorkOrder[]>("/work-orders");
  const products = useApi<Product[]>("/products");
  const [filter, setFilter] = useState<"aktif" | "semua">("aktif");
  const [creating, setCreating] = useState(false);
  const { busy, run } = useAction();
  const writable = canEdit("produksi");
  const rows = (wos.data ?? []).filter((w) => filter === "semua" || w.status === "rencana" || w.status === "berjalan");
  const units = new Map((products.data ?? []).map((p) => [p.sku, p.unit]));

  const setStatus = (w: WorkOrder, status: WoStatus, label: string) =>
    run(w.id + status, async () => {
      try {
        await post(`/work-orders/${w.id}/status`, { status });
        toast(label);
        wos.reload();
      } catch (e) {
        toast((e as Error).message, "err");
      }
    });

  const count = (s: WoStatus) => (wos.data ?? []).filter((w) => w.status === s).length;

  return (
    <>
      <PageHead
        title="Produksi"
        desc="Perintah kerja PPIC. Saat ditandai selesai, hasil produksi otomatis menambah stok."
        actions={
          writable && (
            <Button variant="primary" icon={<Plus />} onClick={() => setCreating(true)}>
              Perintah kerja
            </Button>
          )
        }
      />
      <div className="grid kpis" style={{ marginBottom: 16 }}>
        <div className="card kpi">
          <div className="label">Rencana</div>
          <div className="value">{count("rencana")}</div>
        </div>
        <div className="card kpi">
          <div className="label">Sedang berjalan</div>
          <div className="value">{count("berjalan")}</div>
        </div>
        <div className="card kpi">
          <div className="label">Selesai</div>
          <div className="value">{count("selesai")}</div>
        </div>
      </div>
      <div style={{ marginBottom: 14 }}>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "aktif", label: "Aktif" },
            { value: "semua", label: "Semua" },
          ]}
        />
      </div>
      <Card pad={false}>
        {wos.error && <ErrorNote message={wos.error} onRetry={wos.reload} />}
        {wos.loading && !wos.data ? (
          <LoadingRows />
        ) : !rows.length ? (
          <Empty icon={<Factory />} title="Tidak ada produksi aktif" />
        ) : (
          <table className="table responsive">
            <thead>
              <tr>
                <th>Perintah kerja</th>
                <th className="r">Jumlah</th>
                <th>Mulai</th>
                <th>Status</th>
                {writable && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id}>
                  <td className="lead">
                    <div className="primary">{w.productName}</div>
                    <div className="secondary mono">
                      {w.id} · {w.sku}
                    </div>
                  </td>
                  <td className="r num" data-label="Jumlah">
                    {number(w.qty)} {units.get(w.sku) ?? ""}
                  </td>
                  <td data-label="Mulai">{dateLong(w.startDate)}</td>
                  <td data-label="Status">
                    <StatusBadge status={w.status} />
                  </td>
                  {writable && (
                    <td className="actions">
                      {w.status === "rencana" && (
                        <Button size="sm" icon={<Play />} loading={busy === w.id + "berjalan"} onClick={() => setStatus(w, "berjalan", "Produksi dimulai")}>
                          Mulai
                        </Button>
                      )}
                      {w.status === "berjalan" && (
                        <Button size="sm" variant="primary" icon={<CheckCircle2 />} loading={busy === w.id + "selesai"} onClick={() => setStatus(w, "selesai", "Produksi selesai, stok bertambah")}>
                          Selesai
                        </Button>
                      )}
                      {(w.status === "rencana" || w.status === "berjalan") && (
                        <Button size="sm" variant="ghost" icon={<XCircle />} aria-label="Batalkan" onClick={() => confirm(`Batalkan ${w.id}?`) && setStatus(w, "batal", "Produksi dibatalkan")} />
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {creating && (
        <CreateWo
          products={products.data ?? []}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            wos.reload();
          }}
        />
      )}
    </>
  );
}

function CreateWo({ products, onClose, onSaved }: { products: Product[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ sku: "", qty: 100, startDate: todayWib() });
  return (
    <FormModal
      title="Perintah kerja baru"
      onClose={onClose}
      submitLabel="Buat"
      onSubmit={async () => {
        await post("/work-orders", f);
        toast("Perintah kerja dibuat");
        onSaved();
      }}
    >
      <div className="form-grid">
        <Field label="Produk" className="full">
          <select className="select" required value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })}>
            <option value="">Pilih produk…</option>
            {products.map((p) => (
              <option key={p.sku} value={p.sku}>
                {p.name} ({p.sku}) · stok {p.stock}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Jumlah">
          <input className="input num" type="number" min={1} required value={f.qty} onChange={(e) => setF({ ...f, qty: Number(e.target.value) })} />
        </Field>
        <Field label="Tanggal mulai">
          <input className="input" type="date" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />
        </Field>
      </div>
    </FormModal>
  );
}
