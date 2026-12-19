import { Clock, Mail, Play, ScrollText, Send } from "lucide-react";
import { useState } from "react";
import { ROLE_LABEL } from "../../../shared/access.ts";
import { Badge, Button, Card, Empty, ErrorNote, LoadingRows, Modal, PageHead, Segmented, StatusBadge, useToast } from "../components/ui.tsx";
import { post } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { cronLabel, dateTime, relative } from "../lib/format.ts";
import { useAction, useApi } from "../lib/hooks.ts";
import type { AuditEntry, Job, OutboxEmail } from "../lib/types.ts";

export function OtomasiPage() {
  const [tab, setTab] = useState<"jadwal" | "email" | "log">("jadwal");
  return (
    <>
      <PageHead
        title="Otomasi & log"
        desc="Pekerjaan terjadwal Queen AI, email keluar, dan jejak setiap tindakan."
        actions={
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "jadwal", label: "Jadwal" },
              { value: "email", label: "Email keluar" },
              { value: "log", label: "Log audit" },
            ]}
          />
        }
      />
      {tab === "jadwal" ? <Jobs /> : tab === "email" ? <Emails /> : <Audit />}
    </>
  );
}

function Jobs() {
  const { canEdit } = useAuth();
  const toast = useToast();
  const jobs = useApi<Job[]>("/jobs");
  const { busy, run } = useAction();
  if (jobs.error) return <ErrorNote message={jobs.error} onRetry={jobs.reload} />;
  if (!jobs.data) return <LoadingRows />;
  return (
    <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}>
      {jobs.data.map((j) => (
        <Card key={j.name}>
          <div className="row between" style={{ alignItems: "flex-start" }}>
            <span className="list-icon gold">
              <Clock />
            </span>
            <Badge>{cronLabel(j.cron)} WIB</Badge>
          </div>
          <h3 style={{ marginTop: 12, fontSize: 14.5, fontWeight: 650 }}>{j.label}</h3>
          <p className="subtle mono" style={{ marginTop: 2 }}>
            {j.name}
          </p>
          <div className="note" style={{ marginTop: 12, minHeight: 58 }}>
            {j.last ? (
              <>
                <div>{j.last.result?.result ?? "Selesai"}</div>
                <div className="meta">Terakhir {relative(j.last.at)}</div>
              </>
            ) : (
              <span className="subtle">Belum pernah berjalan</span>
            )}
          </div>
          {canEdit("otomasi") && (
            <Button
              size="sm"
              icon={<Play />}
              style={{ marginTop: 12 }}
              loading={busy === j.name}
              onClick={() =>
                run(j.name, async () => {
                  try {
                    const r = await post<{ result: string }>(`/jobs/${j.name}/run`);
                    toast(r.result);
                    jobs.reload();
                  } catch (e) {
                    toast((e as Error).message, "err");
                  }
                })
              }
            >
              Jalankan sekarang
            </Button>
          )}
        </Card>
      ))}
    </div>
  );
}

function Emails() {
  const toast = useToast();
  const emails = useApi<OutboxEmail[]>("/emails");
  const [view, setView] = useState<OutboxEmail | null>(null);
  const { busy, run } = useAction();
  return (
    <Card pad={false}>
      {emails.error && <ErrorNote message={emails.error} onRetry={emails.reload} />}
      {!emails.data ? (
        <LoadingRows />
      ) : !emails.data.length ? (
        <Empty icon={<Mail />} title="Belum ada email">
          Email otomatis (laporan pagi, pengingat tagihan, konfirmasi pesanan) dan email dari Queen AI muncul di sini.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table responsive">
            <thead>
              <tr>
                <th>Subjek</th>
                <th>Kepada</th>
                <th>Asal</th>
                <th>Status</th>
                <th>Waktu</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {emails.data.map((e) => (
                <tr key={e.id} className="click" onClick={() => setView(e)}>
                  <td className="lead">
                    <div className="primary">{e.subject}</div>
                    {e.template && <div className="secondary mono">{e.template}</div>}
                  </td>
                  <td data-label="Kepada">{e.toAddr}</td>
                  <td data-label="Asal" className="subtle">
                    {e.origin.startsWith("sistem") ? "Otomatis" : e.origin.startsWith("staf") ? "Queen AI / staf" : e.origin}
                  </td>
                  <td data-label="Status">
                    <StatusBadge status={e.status} />
                  </td>
                  <td data-label="Waktu" className="num subtle">
                    {relative(e.sentAt ?? e.createdAt)}
                  </td>
                  <td className="actions" onClick={(ev) => ev.stopPropagation()}>
                    {e.status !== "terkirim" && (
                      <Button
                        size="sm"
                        icon={<Send />}
                        loading={busy === e.id}
                        onClick={() =>
                          run(e.id, async () => {
                            const r = await post<OutboxEmail>(`/emails/${e.id}/send`);
                            toast(r.status === "terkirim" ? "Email terkirim" : `Gagal: ${r.error}`, r.status === "terkirim" ? "ok" : "err");
                            emails.reload();
                          })
                        }
                      >
                        Kirim
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view && (
        <Modal title={view.subject} desc={`Kepada ${view.toAddr} · ${dateTime(view.createdAt)}`} onClose={() => setView(null)} wide>
          {view.error && <ErrorNote message={view.error} />}
          <div className="note pre" style={{ marginBottom: 16, fontSize: 13.5, lineHeight: 1.65 }}>
            {view.body}
          </div>
        </Modal>
      )}
    </Card>
  );
}

function Audit() {
  const log = useApi<AuditEntry[]>("/audit", { pollMs: 20_000 });
  return (
    <Card pad={false}>
      {log.error && <ErrorNote message={log.error} onRetry={log.reload} />}
      {!log.data ? (
        <LoadingRows />
      ) : !log.data.length ? (
        <Empty icon={<ScrollText />} title="Log masih kosong" />
      ) : (
        <div className="table-wrap">
          <table className="table responsive">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Tindakan</th>
                <th>Oleh</th>
                <th>Tingkat</th>
                <th>Hasil</th>
              </tr>
            </thead>
            <tbody>
              {log.data.map((a) => (
                <tr key={a.id}>
                  <td className="num subtle" data-label="Waktu" style={{ whiteSpace: "nowrap" }}>
                    {dateTime(a.at)}
                  </td>
                  <td className="lead">
                    <div className="primary">{a.detail?.label ?? a.action}</div>
                    <div className="secondary mono">{a.action}</div>
                  </td>
                  <td data-label="Oleh">
                    {a.detail?.oleh ?? (a.actor.startsWith("sistem") ? "Jadwal otomatis" : a.actor.startsWith("pelanggan") ? "Pelanggan via Queen AI" : a.actorRole ? `Queen AI · ${ROLE_LABEL[a.actorRole]}` : a.actor)}
                  </td>
                  <td data-label="Tingkat">{a.level === null ? <span className="subtle">-</span> : <Badge tone={a.level >= 3 ? "gold" : a.level === 2 ? "blue" : "neutral"}>L{a.level}</Badge>}</td>
                  <td data-label="Hasil">
                    <Badge tone={a.decision === "ditolak" || a.decision === "gagal" ? "red" : a.decision.startsWith("menunggu") ? "amber" : "green"}>{a.decision}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
