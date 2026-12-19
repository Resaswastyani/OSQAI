import { CheckCircle2, MessageCircle, Pencil, Plus, Search, Send, Users, X } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { Avatar, Badge, Button, Card, Empty, ErrorNote, Field, FormModal, LoadingRows, PageHead, Segmented, StatusBadge, useToast } from "../components/ui.tsx";
import { patch, post } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { dateShort, dateTime, phone, relative, rupiah } from "../lib/format.ts";
import { useApi } from "../lib/hooks.ts";
import type { Customer, Invoice, Note, Order, Stage, Task } from "../lib/types.ts";
import { CreateOrder } from "./Penjualan.tsx";

const TASK_LABEL: Record<Task["type"], string> = { eskalasi: "Perlu admin", permintaan_penawaran: "Minta penawaran", minat: "Tertarik" };

export function PelangganPage() {
  const { canEdit, can } = useAuth();
  const toast = useToast();
  const customers = useApi<Customer[]>("/customers");
  const tasks = useApi<Task[]>("/tasks", { pollMs: 30_000 });
  const [stage, setStage] = useState<Stage | "semua">("semua");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<Customer | "new" | null>(null);
  const writable = canEdit("pelanggan");

  const term = q.trim().toLowerCase();
  const all = customers.data ?? [];
  const rows = all.filter((c) => (stage === "semua" || c.stage === stage) && (!term || `${c.name} ${c.company ?? ""} ${c.phone} ${c.email ?? ""}`.toLowerCase().includes(term)));
  const count = (s: Stage) => all.filter((c) => c.stage === s).length;

  return (
    <>
      <PageHead
        title="Pelanggan"
        desc="Kontak baru dari WhatsApp otomatis masuk sebagai lead. Queen AI menganalisis chat setiap malam dan memperbarui tahapnya."
        actions={
          writable && (
            <Button variant="primary" icon={<Plus />} onClick={() => setEdit("new")}>
              Pelanggan baru
            </Button>
          )
        }
      />

      {!!tasks.data?.length && (
        <Card title="Tindak lanjut" hint="Dibuat Queen AI dari percakapan WhatsApp" className="" pad>
          <div className="list">
            {tasks.data.slice(0, 6).map((t) => (
              <div className="list-item" key={t.id}>
                <span className={`list-icon ${t.type === "eskalasi" ? "red" : "gold"}`}>
                  <MessageCircle />
                </span>
                <div className="grow">
                  <div className="title">
                    {t.customerName ?? "Tanpa nama"} <Badge tone={t.type === "eskalasi" ? "red" : "gold"}>{TASK_LABEL[t.type]}</Badge>
                  </div>
                  <div className="meta">
                    {t.note} · {relative(t.createdAt)}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {t.customerId && can("whatsapp") && (
                    <Link to={`/whatsapp?c=${t.customerId}`} className="btn btn-secondary btn-sm">
                      Buka chat
                    </Link>
                  )}
                  {writable && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<CheckCircle2 />}
                      onClick={async () => {
                        await post(`/tasks/${t.id}/close`);
                        toast("Ditandai selesai");
                        tasks.reload();
                      }}
                    >
                      Selesai
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="row between wrap" style={{ margin: "16px 0 14px" }}>
        <Segmented
          value={stage}
          onChange={setStage}
          options={[
            { value: "semua", label: "Semua", count: all.length },
            { value: "lead", label: "Lead", count: count("lead") },
            { value: "prospek", label: "Prospek", count: count("prospek") },
            { value: "pelanggan", label: "Pelanggan", count: count("pelanggan") },
          ]}
        />
        <div className="search">
          <Search />
          <input className="input" placeholder="Cari nama, perusahaan, nomor" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      <Card pad={false}>
        {customers.error && <ErrorNote message={customers.error} onRetry={customers.reload} />}
        {customers.loading && !customers.data ? (
          <LoadingRows />
        ) : !rows.length ? (
          <Empty icon={<Users />} title="Tidak ada pelanggan" />
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead>
                <tr>
                  <th>Nama</th>
                  <th>WhatsApp</th>
                  <th>Email</th>
                  <th>Tahap</th>
                  <th>Chat terakhir</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="click" onClick={() => setOpen(c.id)}>
                    <td className="lead">
                      <div className="row">
                        <Avatar name={c.name} size="sm" />
                        <div>
                          <div className="primary">{c.name}</div>
                          {c.company && c.company !== c.name && <div className="secondary">{c.company}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="num" data-label="WhatsApp">
                      {phone(c.phone)}
                    </td>
                    <td data-label="Email">{c.email ?? <span className="subtle">-</span>}</td>
                    <td data-label="Tahap">
                      <StatusBadge status={c.stage} />
                    </td>
                    <td data-label="Chat terakhir">
                      {c.lastMessageAt ? (
                        <span className="row" style={{ gap: 6, display: "inline-flex" }}>
                          {relative(c.lastMessageAt)}
                          {c.mode === "human" && <Badge tone="red">Admin</Badge>}
                        </span>
                      ) : (
                        <span className="subtle">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {open && <CustomerDrawer id={open} onClose={() => setOpen(null)} onEdit={(c) => setEdit(c)} onChanged={customers.reload} />}
      {edit && (
        <CustomerModal
          c={edit === "new" ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            customers.reload();
            if (open) setOpen(null);
          }}
        />
      )}
    </>
  );
}

function CustomerDrawer({ id, onClose, onEdit, onChanged }: { id: string; onClose: () => void; onEdit: (c: Customer) => void; onChanged: () => void }) {
  const { canEdit, can } = useAuth();
  const toast = useToast();
  const d = useApi<{ customer: Customer; notes: Note[]; orders: Order[]; invoices: Invoice[] }>(`/customers/${id}`);
  const [note, setNote] = useState("");
  const [ordering, setOrdering] = useState(false);
  const c = d.data?.customer;

  return createPortal(
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Detail pelanggan">
        <div className="drawer-head">
          {c && <Avatar name={c.name} size="lg" />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <b style={{ display: "block", fontSize: 16 }}>{c?.name ?? "Memuat…"}</b>
            {c && (
              <span className="row" style={{ gap: 6, marginTop: 2 }}>
                <StatusBadge status={c.stage} />
                <span className="subtle mono">{c.id}</span>
              </span>
            )}
          </div>
          {c && canEdit("pelanggan") && <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => onEdit(c)} aria-label="Ubah" />}
          <button className="icon-btn" onClick={onClose} aria-label="Tutup">
            <X />
          </button>
        </div>
        <div className="drawer-body">
          {d.error && <ErrorNote message={d.error} />}
          {!d.data ? (
            <LoadingRows />
          ) : (
            <>
              <div className="drawer-section">
                <dl className="kv">
                  <dt>WhatsApp</dt>
                  <dd className="num">{phone(c!.phone)}</dd>
                  <dt>Email</dt>
                  <dd>{c!.email ?? "-"}</dd>
                  <dt>Perusahaan</dt>
                  <dd>{c!.company ?? "-"}</dd>
                  <dt>Terdaftar</dt>
                  <dd>{dateShort(c!.createdAt)}</dd>
                  <dt>Pesan terakhir</dt>
                  <dd>{relative(c!.lastInboundAt)}</dd>
                </dl>
                <div className="row wrap" style={{ marginTop: 14 }}>
                  {can("whatsapp") && (
                    <Link to={`/whatsapp?c=${id}`} className="btn btn-secondary btn-sm">
                      <MessageCircle /> Buka chat WhatsApp
                    </Link>
                  )}
                  {canEdit("penjualan") && (
                    <Button size="sm" icon={<Plus />} onClick={() => setOrdering(true)}>
                      Pesanan baru
                    </Button>
                  )}
                </div>
              </div>

              <div className="drawer-section">
                <h3>Catatan</h3>
                {canEdit("pelanggan") && (
                  <form
                    className="row"
                    style={{ marginBottom: 10 }}
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!note.trim()) return;
                      await post(`/customers/${id}/notes`, { text: note });
                      setNote("");
                      d.reload();
                    }}
                  >
                    <input className="input" placeholder="Tambah catatan…" value={note} onChange={(e) => setNote(e.target.value)} />
                    <Button type="submit" variant="primary" icon={<Send />} aria-label="Simpan catatan" />
                  </form>
                )}
                {d.data.notes.length === 0 ? (
                  <p className="subtle" style={{ fontSize: 13 }}>
                    Belum ada catatan.
                  </p>
                ) : (
                  d.data.notes.map((n) => (
                    <div className="note" key={n.id}>
                      <div className="pre">{n.text}</div>
                      <div className="meta">
                        {n.byLabel} · {dateTime(n.createdAt)}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {d.data.orders.length > 0 && (
                <div className="drawer-section">
                  <h3>Pesanan</h3>
                  <div className="list">
                    {d.data.orders.slice(0, 8).map((o) => (
                      <div className="list-item" key={o.id}>
                        <div className="grow">
                          <div className="title mono">{o.id}</div>
                          <div className="meta">{dateShort(o.createdAt)}</div>
                        </div>
                        <span className="num">{rupiah(o.total)}</span>
                        <StatusBadge status={o.status} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {d.data.invoices.length > 0 && (
                <div className="drawer-section">
                  <h3>Tagihan</h3>
                  <div className="list">
                    {d.data.invoices.slice(0, 8).map((i) => (
                      <div className="list-item" key={i.id}>
                        <div className="grow">
                          <div className="title mono">{i.id}</div>
                          <div className="meta">Jatuh tempo {dateShort(i.dueDate)}</div>
                        </div>
                        <span className="num">{rupiah(i.amount)}</span>
                        {i.paid ? <Badge tone="green">Lunas</Badge> : <Badge tone="amber">Belum</Badge>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
      {ordering && (
        <CreateOrder
          customerId={id}
          onClose={() => setOrdering(false)}
          onSaved={() => {
            setOrdering(false);
            toast("Pesanan dibuat");
            d.reload();
            onChanged();
          }}
        />
      )}
    </>,
    document.body,
  );
}

function CustomerModal({ c, onClose, onSaved }: { c: Customer | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: c?.name ?? "", phone: c?.phone ?? "", email: c?.email ?? "", company: c?.company ?? "", stage: c?.stage ?? ("lead" as Stage) });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <FormModal
      title={c ? `Ubah ${c.name}` : "Pelanggan baru"}
      onClose={onClose}
      onSubmit={async () => {
        const body = { ...f, company: f.company || null };
        if (c) await patch(`/customers/${c.id}`, body);
        else await post("/customers", body);
        toast("Pelanggan disimpan");
        onSaved();
      }}
    >
      <div className="form-grid">
        <Field label="Nama" className="full">
          <input className="input" required minLength={2} value={f.name} onChange={set("name")} />
        </Field>
        <Field label="Nomor WhatsApp">
          <input className="input" inputMode="tel" required placeholder="0812-xxxx-xxxx" value={f.phone} onChange={set("phone")} />
        </Field>
        <Field label="Email" hint="Untuk invoice dan pengingat tagihan.">
          <input className="input" type="email" value={f.email} onChange={set("email")} />
        </Field>
        <Field label="Perusahaan">
          <input className="input" value={f.company} onChange={set("company")} />
        </Field>
        <Field label="Tahap">
          <select className="select" value={f.stage} onChange={set("stage")}>
            <option value="lead">Lead</option>
            <option value="prospek">Prospek</option>
            <option value="pelanggan">Pelanggan</option>
          </select>
        </Field>
      </div>
    </FormModal>
  );
}
