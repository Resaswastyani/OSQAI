import { Plus, Trash2 } from "lucide-react";
import { rupiah } from "../lib/format.ts";
import type { Product } from "../lib/types.ts";
import { Button } from "./ui.tsx";

export type ItemRow = { sku: string; qty: number };

/** Baris barang (produk + jumlah) untuk PO dan pesanan. */
export function ItemsEditor({ products, rows, onChange, priceOf }: { products: Product[]; rows: ItemRow[]; onChange: (r: ItemRow[]) => void; priceOf: (p: Product) => number }) {
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const total = rows.reduce((s, r) => s + (bySku.get(r.sku) ? priceOf(bySku.get(r.sku)!) * r.qty : 0), 0);
  const update = (i: number, patch: Partial<ItemRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="stack" style={{ gap: 10 }}>
      {rows.map((r, i) => {
        const p = bySku.get(r.sku);
        return (
          <div key={i} className="row" style={{ alignItems: "flex-end" }}>
            <label className="field" style={{ flex: 1, minWidth: 0 }}>
              {i === 0 && <span>Produk</span>}
              <select className="select" required value={r.sku} onChange={(e) => update(i, { sku: e.target.value })}>
                <option value="">Pilih produk…</option>
                {products.map((x) => (
                  <option key={x.sku} value={x.sku}>
                    {x.name} ({x.sku}) · stok {x.stock}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ width: 96 }}>
              {i === 0 && <span>Jumlah</span>}
              <input className="input num" type="number" min={1} required value={r.qty || ""} onChange={(e) => update(i, { qty: Number(e.target.value) })} />
            </label>
            <span className="num subtle" style={{ width: 110, textAlign: "right", paddingBottom: 10, fontSize: 12.5 }}>
              {p ? rupiah(priceOf(p) * (r.qty || 0)) : ""}
            </span>
            <button type="button" className="icon-btn" aria-label="Hapus baris" disabled={rows.length === 1} onClick={() => onChange(rows.filter((_, j) => j !== i))} style={{ marginBottom: 2 }}>
              <Trash2 />
            </button>
          </div>
        );
      })}
      <div className="row between">
        <Button size="sm" variant="ghost" icon={<Plus />} onClick={() => onChange([...rows, { sku: "", qty: 1 }])}>
          Tambah baris
        </Button>
        <span style={{ fontSize: 13 }}>
          Total <b className="num">{rupiah(total)}</b>
        </span>
      </div>
    </div>
  );
}
