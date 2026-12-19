import { Check, KeyRound, ShieldCheck, X } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { ROLE_LABEL } from "../../../shared/access.ts";
import { Badge, Button, Card, Empty, ErrorNote, LoadingRows, Modal, PageHead, Segmented, StatusBadge, useToast } from "../components/ui.tsx";
import { post } from "../lib/api.ts";
import { useMe } from "../lib/auth.tsx";
import { dateTime, relative } from "../lib/format.ts";
import { useApi } from "../lib/hooks.ts";
import type { Approval } from "../lib/types.ts";

export function PersetujuanPage() {
  const me = useMe();
  const toast = useToast();
  const [tab, setTab] = useState<"menunggu" | "riwayat">("menunggu");
  const pending = useApi<Approval[]>("/approvals", { pollMs: 15_000 });
  const history = useApi<Approval[]>(tab === "riwayat" ? "/approvals?scope=history" : null);
  const [pinFor, setPinFor] = useState<Approval | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const list = tab === "menunggu" ? pending : history;

  async function act(a: Approval, action: "confirm" | "reject") {
    setBusy(a.id + action);
    try {
      const r = await post<Approval>(`/approvals/${a.id}/${action}`);
      toast(action === "reject" ? "Permintaan ditolak" : r.status === "dijalankan" ? "Berhasil dijalankan" : `Gagal: ${(r.result as { error?: string })?.error ?? r.status}`, r.status === "gagal" ? "err" : "ok");
      pending.reload();
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(null);
    }
  }

  const needsPin = me.role === "owner" && !me.pinSet;

  return (
    <>
      <PageHead
        title="Persetujuan"
        desc="Tindakan yang keluar dari perusahaan menunggu konfirmasi pemohon. Pembayaran dan komitmen besar menunggu PIN owner."
        actions={
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: "menunggu", label: "Menunggu", count: pending.data?.length },
              { value: "riwayat", label: "Riwayat" },
            ]}
          />
        }
      />
      {needsPin && (
        <div className="callout" style={{ marginBottom: 16 }}>
          <KeyRound />
          <div>
            Anda belum mengatur PIN persetujuan. <Link to="/pengaturan" style={{ textDecoration: "underline", fontWeight: 600 }}>Atur PIN</Link> agar bisa menyetujui pembayaran.
          </div>
        </div>
      )}
      <Card pad={false}>
        {list.error && (
          <div style={{ padding: 16 }}>
            <ErrorNote message={list.error} onRetry={list.reload} />
          </div>
        )}
        {list.loading && !list.data ? (
          <LoadingRows />
        ) : !list.data?.length ? (
          <Empty icon={<ShieldCheck />} title={tab === "menunggu" ? "Tidak ada yang menunggu" : "Belum ada riwayat"}>
            {tab === "menunggu" ? "Permintaan dari Queen AI yang butuh keputusan Anda akan muncul di sini." : undefined}
          </Empty>
        ) : (
          list.data.map((a) => {
            const mine = a.requestedBy === me.id;
            const canApprove = a.kind === "approve" && a.approverRoles.includes(me.role);
            return (
              <div className="approval-card" key={a.id}>
                <div className="row between wrap">
                  <div className="row wrap" style={{ gap: 8 }}>
                    {a.kind === "approve" ? <Badge tone="gold" icon={<KeyRound />}>Perlu PIN {a.approverRoles.map((r) => ROLE_LABEL[r]).join("/")}</Badge> : <Badge tone="blue">Konfirmasi pemohon</Badge>}
                    {tab === "riwayat" && <StatusBadge status={a.status} />}
                    <span className="code-chip">{a.id}</span>
                  </div>
                  <span className="subtle num" style={{ fontSize: 12.5 }} title={dateTime(a.createdAt)}>
                    {relative(a.createdAt)}
                  </span>
                </div>
                <div className="summary">{a.summary}</div>
                <div className="row between wrap">
                  <span className="muted" style={{ fontSize: 13 }}>
                    Diminta {mine ? "oleh Anda" : `oleh ${a.actor.name} (${ROLE_LABEL[a.actor.role]})`} lewat Queen AI
                  </span>
                  {tab === "menunggu" && (
                    <div className="row">
                      {(mine || canApprove) && (
                        <Button size="sm" variant="ghost" icon={<X />} loading={busy === a.id + "reject"} onClick={() => act(a, "reject")}>
                          {mine && !canApprove ? "Batalkan" : "Tolak"}
                        </Button>
                      )}
                      {a.kind === "confirm" && mine && (
                        <Button size="sm" variant="primary" icon={<Check />} loading={busy === a.id + "confirm"} onClick={() => act(a, "confirm")}>
                          Jalankan
                        </Button>
                      )}
                      {canApprove && (
                        <Button size="sm" variant="gold" icon={<KeyRound />} disabled={!me.pinSet} onClick={() => setPinFor(a)}>
                          Setujui dengan PIN
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </Card>
      {pinFor && (
        <PinModal
          a={pinFor}
          onClose={() => setPinFor(null)}
          onDone={(r) => {
            setPinFor(null);
            toast(r.status === "dijalankan" ? "Disetujui dan dijalankan" : `Gagal: ${(r.result as { error?: string })?.error ?? r.status}`, r.status === "gagal" ? "err" : "ok");
            pending.reload();
          }}
        />
      )}
    </>
  );
}

export function PinInput({ value, onChange, onComplete }: { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? "");
  function set(i: number, d: string) {
    const next = (value.slice(0, i) + d + value.slice(i + 1)).replace(/\D/g, "").slice(0, 6);
    onChange(next);
    if (d && i < 5) refs.current[i + 1]?.focus();
    if (next.length === 6) onComplete?.(next);
  }
  return (
    <div className="pin">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="password"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={1}
          value={d}
          aria-label={`Digit PIN ${i + 1}`}
          autoFocus={i === 0}
          onChange={(e) => set(i, e.target.value.replace(/\D/g, "").slice(-1))}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !d && i > 0) {
              refs.current[i - 1]?.focus();
              onChange(value.slice(0, i - 1));
            }
          }}
          onPaste={(e) => {
            const p = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
            if (p) {
              e.preventDefault();
              onChange(p);
              refs.current[Math.min(5, p.length)]?.focus();
              if (p.length === 6) onComplete?.(p);
            }
          }}
        />
      ))}
    </div>
  );
}

function PinModal({ a, onClose, onDone }: { a: Approval; onClose: () => void; onDone: (r: Approval) => void }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function submit(p = pin) {
    if (p.length !== 6) return;
    setBusy(true);
    setError(undefined);
    try {
      onDone(await post<Approval>(`/approvals/${a.id}/approve`, { pin: p }));
    } catch (e) {
      setError((e as Error).message);
      setPin("");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Setujui dengan PIN"
      desc="Masukkan 6 digit PIN persetujuan Anda."
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="gold" icon={<KeyRound />} loading={busy} disabled={pin.length !== 6} onClick={() => submit()}>
            Setujui
          </Button>
        </>
      }
    >
      <div className="summary" style={{ padding: "10px 12px", borderRadius: 10, background: "var(--surface-2)", border: "1px solid var(--line)", whiteSpace: "pre-wrap", fontSize: 13.5, marginBottom: 18 }}>
        {a.summary}
      </div>
      <PinInput value={pin} onChange={setPin} onComplete={(p) => submit(p)} />
      {error && (
        <div style={{ marginTop: 14 }}>
          <ErrorNote message={error} />
        </div>
      )}
      <p className="subtle" style={{ fontSize: 12.5, textAlign: "center", margin: "14px 0 4px" }}>
        Setelah disetujui, transfer bank tetap dilakukan manual oleh tim finance.
      </p>
    </Modal>
  );
}
