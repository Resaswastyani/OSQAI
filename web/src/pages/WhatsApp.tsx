import { ArrowLeft, ArrowUp, Bot, FlaskConical, Hand, MessageCircle, Search } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { QueenAvatar } from "../components/Brand.tsx";
import { Avatar, Badge, Button, Card, Empty, Field, FormModal, PageHead, Segmented, StatusBadge, useToast } from "../components/ui.tsx";
import { post } from "../lib/api.ts";
import { useAuth } from "../lib/auth.tsx";
import { dateLong, phone, relative, time } from "../lib/format.ts";
import { useApi } from "../lib/hooks.ts";
import type { ConversationRow, Customer, Message, Status } from "../lib/types.ts";

type Thread = { customer: Customer; conversation: { mode: "ai" | "human" }; messages: Message[]; canReply: boolean };

export function WhatsAppPage() {
  const { canEdit } = useAuth();
  const [params, setParams] = useSearchParams();
  const selected = params.get("c");
  const [filter, setFilter] = useState<"semua" | "ai" | "human">("semua");
  const [q, setQ] = useState("");
  const [sim, setSim] = useState(false);
  const list = useApi<ConversationRow[]>("/conversations", { pollMs: 6_000 });
  const status = useApi<Status>("/status");
  const writable = canEdit("whatsapp");

  const term = q.trim().toLowerCase();
  const all = list.data ?? [];
  const rows = all.filter((c) => (filter === "semua" || c.mode === filter) && (!term || `${c.name} ${c.phone}`.toLowerCase().includes(term)));
  const waiting = all.filter((c) => c.mode === "human").length;

  return (
    <>
      <PageHead
        title="WhatsApp"
        desc="Queen AI membalas pelanggan otomatis. Ambil alih kapan saja; Queen AI berhenti membalas sampai chat diserahkan kembali."
        actions={
          <>
            {status.data && <Badge tone={status.data.whatsapp.live ? "green" : "amber"}>{status.data.whatsapp.live ? "Tersambung ke WhatsApp Business" : "Mode uji: WhatsApp belum tersambung"}</Badge>}
            {writable && status.data && !status.data.whatsapp.live && (
              <Button icon={<FlaskConical />} onClick={() => setSim(true)}>
                Simulasi pelanggan
              </Button>
            )}
          </>
        }
      />
      <Card pad={false}>
        <div className={`inbox ${selected ? "show-thread" : ""}`}>
          <div className="inbox-list">
            <div className="filters stack" style={{ gap: 10 }}>
              <div className="search" style={{ minWidth: 0 }}>
                <Search />
                <input className="input" placeholder="Cari nama atau nomor" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <Segmented
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "semua", label: "Semua", count: all.length },
                  { value: "ai", label: "Queen AI" },
                  { value: "human", label: "Menunggu admin", count: waiting },
                ]}
              />
            </div>
            <div className="inbox-items">
              {!rows.length ? (
                <Empty icon={<MessageCircle />} title={list.loading ? "Memuat…" : "Belum ada percakapan"}>
                  {!list.loading && !status.data?.whatsapp.live ? "Pakai tombol Simulasi pelanggan untuk mencoba Queen AI." : undefined}
                </Empty>
              ) : (
                rows.map((c) => (
                  <button key={c.customerId} className={`conv ${selected === c.customerId ? "on" : ""}`} onClick={() => setParams({ c: c.customerId })}>
                    <Avatar name={c.name} />
                    <div className="grow">
                      <div className="top">
                        <b>{c.name}</b>
                        <time>{c.lastAt ? relative(c.lastAt) : ""}</time>
                      </div>
                      <div className="last">
                        {c.lastSender === "ai" ? "Queen AI: " : c.lastSender === "staff" ? "Admin: " : ""}
                        {c.lastText ?? "-"}
                      </div>
                      <div className="tags">
                        {c.mode === "human" ? <Badge tone="red" icon={<Hand />}>Ditangani admin</Badge> : <Badge tone="gold" icon={<Bot />}>Queen AI</Badge>}
                        <StatusBadge status={c.stage} />
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
          {selected ? (
            <ThreadView key={selected} id={selected} writable={writable} onBack={() => setParams({})} onChanged={list.reload} />
          ) : (
            <div className="thread-empty">
              <Empty icon={<MessageCircle />} title="Pilih percakapan">
                Percakapan yang menunggu admin ditandai merah.
              </Empty>
            </div>
          )}
        </div>
      </Card>
      {sim && (
        <SimulateModal
          onClose={() => setSim(false)}
          onSent={(id) => {
            setSim(false);
            list.reload();
            if (id) setParams({ c: id });
          }}
        />
      )}
    </>
  );
}

function ThreadView({ id, writable, onBack, onChanged }: { id: string; writable: boolean; onBack: () => void; onChanged: () => void }) {
  const toast = useToast();
  const t = useApi<Thread>(`/conversations/${id}`, { pollMs: 4_000 });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const count = t.data?.messages.length ?? 0;

  useLayoutEffect(() => {
    body.current?.scrollTo({ top: body.current.scrollHeight });
  }, [count]);

  useEffect(() => setText(""), [id]);

  if (!t.data) return <div className="thread-empty">{t.error ? <Empty title={t.error} /> : <span className="spinner" />}</div>;
  const { customer, conversation, messages, canReply } = t.data;
  const human = conversation.mode === "human";

  async function setMode(mode: "ai" | "human") {
    await post(`/conversations/${id}/mode`, { mode });
    toast(mode === "human" ? "Chat diambil alih. Queen AI berhenti membalas." : "Chat diserahkan ke Queen AI");
    t.reload();
    onChanged();
  }

  async function reply() {
    if (!text.trim()) return;
    setBusy(true);
    try {
      if (!human) await post(`/conversations/${id}/mode`, { mode: "human" });
      await post(`/conversations/${id}/reply`, { text });
      setText("");
      t.reload();
      onChanged();
    } catch (e) {
      toast((e as Error).message, "err");
    } finally {
      setBusy(false);
    }
  }

  let lastDay = "";
  return (
    <div className="thread">
      <div className="thread-head">
        <button className="icon-btn back" onClick={onBack} aria-label="Kembali">
          <ArrowLeft />
        </button>
        <Avatar name={customer.name} />
        <div className="grow">
          <b>{customer.name}</b>
          <span className="num">
            {phone(customer.phone)} · {customer.company ?? customer.stage}
          </span>
        </div>
        {writable &&
          (human ? (
            <Button size="sm" variant="gold" icon={<Bot />} onClick={() => setMode("ai")}>
              Serahkan ke Queen AI
            </Button>
          ) : (
            <Button size="sm" icon={<Hand />} onClick={() => setMode("human")}>
              Ambil alih
            </Button>
          ))}
      </div>
      <div className="thread-body" ref={body}>
        {messages.map((m) => {
          const day = dateLong(m.createdAt);
          const showDay = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.id}>
              {showDay && (
                <div className="wa-day">
                  <span>{day}</span>
                </div>
              )}
              <div className={`wa ${m.sender === "customer" ? "in" : "out"} ${m.sender === "ai" ? "ai" : ""}`}>
                <div className="b">
                  {m.text}
                  <div className="meta">
                    {m.sender === "ai" && (
                      <>
                        <QueenAvatar size={12} /> Queen AI ·
                      </>
                    )}
                    {m.sender === "staff" && "Admin ·"}
                    <span className="num">{time(m.createdAt)}</span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {writable && (
        <div className="thread-foot">
          {!canReply ? (
            <div className="callout" style={{ fontSize: 12.5 }}>
              Sudah lebih dari 24 jam sejak pesan terakhir pelanggan. WhatsApp hanya mengizinkan pesan template sampai pelanggan membalas lagi.
            </div>
          ) : (
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                reply();
              }}
            >
              <textarea
                rows={1}
                placeholder={human ? "Balas sebagai admin…" : "Balas sebagai admin (Queen AI akan berhenti membalas)…"}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    reply();
                  }
                }}
              />
              <button type="submit" className="icon-btn send" disabled={!text.trim() || busy} aria-label="Kirim">
                {busy ? <span className="spinner" /> : <ArrowUp />}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

function SimulateModal({ onClose, onSent }: { onClose: () => void; onSent: (customerId?: string) => void }) {
  const [f, setF] = useState({ phone: "0812-9000-1234", name: "Pelanggan Uji", text: "Halo kak, kaos polo navy ukuran L masih ada? Harganya berapa?" });
  return (
    <FormModal
      title="Simulasi pesan pelanggan"
      desc="Pesan diproses persis seperti pesan WhatsApp sungguhan, termasuk balasan Queen AI. Balasan tidak dikirim ke mana pun."
      submitLabel="Kirim pesan"
      onClose={onClose}
      onSubmit={async () => {
        const out = await post<{ customerId?: string }>("/conversations/simulate", f);
        onSent(out.customerId);
      }}
    >
      <div className="form-grid">
        <Field label="Nomor pelanggan">
          <input className="input" inputMode="tel" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="Nama profil WhatsApp">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Pesan" className="full">
          <textarea className="textarea" required value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
        </Field>
      </div>
    </FormModal>
  );
}
