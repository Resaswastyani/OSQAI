import { CheckCircle2, Mail, Wallet } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorNote, LoadingRows, PageHead, Segmented, useToast } from "../components/ui.tsx";
import { post } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { dateShort, relative, rupiah, todayWib } from "../lib/format.ts";
import { useAction, useApi } from "../lib/hooks.ts";
import type { Invoice } from "../lib/types.ts";

export function TagihanPage() {
  const { canEdit } = useAuth();
  const toast = useToast();
  const inv = useApi<Invoice[]>("/invoices");
  const [filter, setFilter] = useState<"belum" | "telat" | "semua">("belum");
  const { busy, run } = useAction();
  const writable = canEdit("tagihan");
  const today = todayWib();
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

  const all = inv.data ?? [];
  const unpaid = all.filter((i) => !i.paid);
  const overdue = unpaid.filter((i) => i.dueDate < today);
  const dueSoon = unpaid.filter((i) => i.dueDate >= today && i.dueDate <= soon);
  const rows = filter === "semua" ? all : filter === "telat" ? overdue : unpaid;
  const sum = (xs: Invoice[]) => xs.reduce((s, i) => s + i.amount, 0);

  const act = (i: Invoice, path: "paid" | "remind") =>
    run(i.id + path, async () => {
      if (path === "paid" && !confirm(`Tandai ${i.id} (${rupiah(i.amount)}) sudah lunas?`)) return;
      try {
        await post(`/invoices/${i.id}/${path}`);
        toast(path === "paid" ? "Tagihan ditandai lunas" : `Pengingat terkirim ke ${i.customerEmail}`);
        inv.reload();
      } catch (e) {
        toast((e as Error).message, "err");
      }
    });

  return (
    <>
      <PageHead title="Tagihan" desc="Pengingat otomatis dikirim Senin-Jumat pukul 09.00 WIB untuk tagihan yang jatuh tempo dalam 3 hari atau sudah lewat." />
      <div className="grid kpis" style={{ marginBottom: 16 }}>
        <div className="card kpi">
          <div className="label">Belum dibayar</div>
          <div className="value">{rupiah(sum(unpaid))}</div>
          <div className="foot">{unpaid.length} invoice</div>
        </div>
        <div className="card kpi">
          <div className="label">Lewat jatuh tempo</div>
          <div className="value" style={{ color: overdue.length ? "var(--red)" : undefined }}>
            {rupiah(sum(overdue))}
          </div>
          <div className="foot">{overdue.length} invoice</div>
        </div>
        <div className="card kpi">
          <div className="label">Jatuh tempo 3 hari</div>
          <div className="value">{rupiah(sum(dueSoon))}</div>
          <div className="foot">{dueSoon.length} invoice</div>
        </div>
      </div>
      <div style={{ marginBottom: 14 }}>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "belum", label: "Belum lunas", count: unpaid.length },
            { value: "telat", label: "Telat", count: overdue.length },
            { value: "semua", label: "Semua" },
          ]}
        />
      </div>
      <Card pad={false}>
        {inv.error && <ErrorNote message={inv.error} onRetry={inv.reload} />}
        {inv.loading && !inv.data ? (
          <LoadingRows />
        ) : !rows.length ? (
          <Empty icon={<Wallet />} title="Tidak ada tagihan di sini" />
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Pelanggan</th>
                  <th className="r">Jumlah</th>
                  <th>Jatuh tempo</th>
                  <th>Pengingat</th>
                  {writable && <th />}
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const late = !i.paid && i.dueDate < today;
                  return (
                    <tr key={i.id}>
                      <td className="lead">
                        <div className="primary mono">{i.id}</div>
                        <div className="secondary">{i.orderId ? `Pesanan ${i.orderId}` : "-"}</div>
                      </td>
                      <td data-label="Pelanggan">
                        <div>{i.customerName}</div>
                        <div className="secondary">{i.customerEmail ?? "tanpa email"}</div>
                      </td>
                      <td className="r num" data-label="Jumlah">
                        <b>{rupiah(i.amount)}</b>
                      </td>
                      <td data-label="Jatuh tempo">
                        <div className="row" style={{ gap: 8 }}>
                          <span className="num">{dateShort(i.dueDate)}</span>
                          {i.paid ? <Badge tone="green">Lunas</Badge> : late ? <Badge tone="red">Telat</Badge> : null}
                        </div>
                      </td>
                      <td data-label="Pengingat" className="subtle">
                        {i.lastReminderAt ? relative(i.lastReminderAt) : "Belum"}
                      </td>
                      {writable && (
                        <td className="actions">
                          {!i.paid && (
                            <>
                              <Button size="sm" icon={<Mail />} disabled={!i.customerEmail} loading={busy === i.id + "remind"} onClick={() => act(i, "remind")} title={i.customerEmail ? undefined : "Pelanggan belum punya email"}>
                                Ingatkan
                              </Button>
                              <Button size="sm" variant="primary" icon={<CheckCircle2 />} loading={busy === i.id + "paid"} onClick={() => act(i, "paid")}>
                                Lunas
                              </Button>
                            </>
                          )}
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
    </>
  );
}
