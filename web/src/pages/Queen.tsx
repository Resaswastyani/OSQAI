import { ArrowUp, Check, Copy, Mic, ShieldCheck, Square, Trash2, Volume2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { Role } from "../../../shared/access.ts";
import { QueenAvatar } from "../components/Brand.tsx";
import { Avatar, Button, ErrorNote, useToast } from "../components/ui.tsx";
import { del, post } from "../lib/api.ts";
import { useMe } from "../lib/auth.tsx";
import { time } from "../lib/format.ts";
import { useApi } from "../lib/hooks.ts";
import type { Approval, ChatMessage } from "../lib/types.ts";
import { canSpeak, speak, useDictation } from "../lib/voice.ts";

const SUGGEST: Partial<Record<Role, [string, string][]>> & { default: [string, string][] } = {
  owner: [
    ["Ringkasan", "Ringkas penjualan 7 hari terakhir dan produk terlaris"],
    ["Keuangan", "Tagihan mana saja yang sudah lewat jatuh tempo?"],
    ["Arahan", "Suruh purchasing buat draft PO untuk semua barang yang di bawah minimum"],
    ["Rapat", "Panggil purchasing, PPIC, dan gudang ke ruang meeting sekarang, bahas stok"],
  ],
  manager: [
    ["Ringkasan", "Ringkas penjualan 7 hari terakhir dan produk terlaris"],
    ["Stok", "Produk apa saja yang stoknya di bawah minimum?"],
    ["Arahan", "Suruh gudang hitung ulang stok benang jahit putih"],
    ["Rapat", "Panggil semua divisi meeting sekarang selama 15 menit"],
  ],
  purchasing: [
    ["Stok", "Daftar produk yang stoknya menipis"],
    ["PO", "Buat draft PO untuk semua barang yang di bawah minimum"],
    ["Supplier", "Kirim PO terakhir ke supplier"],
    ["Cek", "Cek stok kain katun putih"],
  ],
  ppic: [
    ["Jadwal", "Tampilkan jadwal produksi yang sedang berjalan"],
    ["Produksi", "Buat perintah kerja 150 pcs kaos polo navy L mulai besok"],
    ["Bahan", "Cek stok benang jahit putih"],
    ["Stok", "Produk jadi apa yang stoknya menipis?"],
  ],
  inventory: [
    ["Stok", "Produk apa saja yang di bawah minimum?"],
    ["Cek", "Berapa stok seragam SMA putih?"],
    ["PO", "Buat draft PO benang putih 30 lusin"],
    ["Jadwal", "Produksi apa yang akan menambah stok minggu ini?"],
  ],
  sales: [
    ["CRM", "Siapa saja pelanggan yang minta penawaran dan belum ditindaklanjuti?"],
    ["WhatsApp", "Kirim WhatsApp ke Elang: harga grosir 5 kodi polo L Rp88.000/pcs"],
    ["Penjualan", "Ringkas penjualan 7 hari terakhir"],
    ["Pelanggan", "Cari pelanggan Toko Seragam Sinar"],
  ],
  finance: [
    ["Piutang", "Tagihan mana yang lewat jatuh tempo?"],
    ["Pengingat", "Kirim pengingat tagihan ke pelanggan yang telat bayar"],
    ["Supplier", "Ajukan pembayaran untuk PO yang sudah diterima"],
    ["Ringkasan", "Ringkas omzet 30 hari terakhir"],
  ],
  default: [
    ["Ringkasan", "Ringkas penjualan 7 hari terakhir"],
    ["Pelanggan", "Cari pelanggan dengan nama Galuh"],
    ["WhatsApp", "Bagaimana statistik chat WhatsApp hari ini?"],
    ["Email", "Tuliskan email ucapan terima kasih untuk pelanggan baru"],
  ],
};

type Local = ChatMessage & { local?: boolean };

export function QueenPage() {
  const me = useMe();
  const toast = useToast();
  const history = useApi<ChatMessage[]>("/assistant/messages");
  const pending = useApi<Approval[]>("/approvals");
  const [msgs, setMsgs] = useState<Local[]>([]);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string>();
  const [voiceReply, setVoiceReply] = useState(() => localStorage.getItem("qdai.voice") === "1");
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (history.data) setMsgs(history.data);
  }, [history.data]);

  useLayoutEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [msgs.length, thinking]);

  useEffect(() => {
    localStorage.setItem("qdai.voice", voiceReply ? "1" : "0");
  }, [voiceReply]);

  const dictation = useDictation((t) => send(t));

  async function send(raw: string) {
    const t = raw.trim();
    if (!t || thinking) return;
    setText("");
    setError(undefined);
    const now = new Date().toISOString();
    setMsgs((m) => [...m, { id: -Date.now(), role: "user", content: t, model: null, createdAt: now, local: true }]);
    setThinking(true);
    try {
      const out = await post<{ reply: string; model?: string; pending: Approval[] }>("/assistant", { text: t });
      setMsgs((m) => [...m, { id: -Date.now() - 1, role: "assistant", content: out.reply, model: out.model ?? null, createdAt: new Date().toISOString(), local: true }]);
      pending.setData(out.pending);
      if (voiceReply) speak(out.reply);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setThinking(false);
      input.current?.focus();
    }
  }

  const myConfirms = (pending.data ?? []).filter((a) => a.kind === "confirm" && a.requestedBy === me.id);
  const suggestions = SUGGEST[me.role] ?? SUGGEST.default;

  return (
    <div className="chat">
      <div className="chat-scroll" ref={scroller}>
        {msgs.length === 0 && !history.loading && (
          <div className="chat-intro">
            <QueenAvatar size={56} ring />
            <h1>Halo {me.name.split(" ")[0]}, saya Queen AI</h1>
            <p>Beri perintah dengan teks atau suara. Saya bekerja dengan data QDAI dan meminta konfirmasi sebelum mengirim apa pun ke luar.</p>
            <div className="suggestions">
              {suggestions.map(([tag, q]) => (
                <button key={q} onClick={() => send(q)}>
                  <span>{tag}</span>
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {msgs.map((m, i) => (
          <Bubble key={m.id} m={m} me={me.name} last={i === msgs.length - 1} />
        ))}

        {thinking && (
          <div className="msg queen">
            <QueenAvatar size={30} />
            <div>
              <div className="bubble">
                <span className="typing">
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            </div>
          </div>
        )}

        {!thinking &&
          myConfirms.map((a) => (
            <InlineConfirm
              key={a.id}
              a={a}
              onDone={(reply) => {
                setMsgs((m) => [...m, { id: -Date.now(), role: "assistant", content: reply, model: null, createdAt: new Date().toISOString(), local: true }]);
                pending.reload();
              }}
            />
          ))}

        {(pending.data ?? []).some((a) => a.kind === "approve" && a.requestedBy === me.id) && (
          <div className="callout" style={{ margin: "0 0 18px 42px" }}>
            <ShieldCheck />
            <div>
              Ada permintaan yang menunggu persetujuan owner. Statusnya bisa dilihat di <Link to="/persetujuan" style={{ textDecoration: "underline" }}>Persetujuan</Link>.
            </div>
          </div>
        )}

        {error && (
          <div style={{ marginLeft: 42, marginBottom: 16 }}>
            <ErrorNote message={error} />
          </div>
        )}
      </div>

      <div className="composer-wrap">
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            ref={input}
            rows={1}
            value={dictation.listening ? dictation.interim : text}
            placeholder={dictation.listening ? "Mendengarkan…" : "Tulis perintah untuk Queen AI…"}
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(180, e.target.scrollHeight)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(text);
              }
            }}
            readOnly={dictation.listening}
            aria-label="Pesan untuk Queen AI"
          />
          {dictation.supported && (
            <button
              type="button"
              className={`icon-btn mic ${dictation.listening ? "on" : ""}`}
              onClick={() => (dictation.listening ? dictation.stop() : dictation.start())}
              title={dictation.listening ? "Berhenti" : "Bicara (Bahasa Indonesia)"}
              aria-label={dictation.listening ? "Berhenti merekam" : "Perintah suara"}
              disabled={thinking}
            >
              {dictation.listening ? <Square /> : <Mic />}
            </button>
          )}
          <button type="submit" className="icon-btn send" disabled={!text.trim() || thinking || dictation.listening} aria-label="Kirim">
            <ArrowUp />
          </button>
        </form>
        <div className="composer-meta">
          {dictation.listening ? (
            <span className="listening">
              <i /> Mendengarkan, berhenti bicara untuk mengirim
            </span>
          ) : dictation.error ? (
            <span className="error-text">{dictation.error}</span>
          ) : (
            <span className="hint-wide">Enter untuk kirim · Shift+Enter baris baru{dictation.supported ? " · tombol mikrofon untuk perintah suara" : ""}</span>
          )}
          <span className="row" style={{ gap: 12 }}>
            {canSpeak() && (
              <label className="switch">
                <input type="checkbox" checked={voiceReply} onChange={(e) => setVoiceReply(e.target.checked)} />
                <Volume2 size={14} /> Bacakan
              </label>
            )}
            {msgs.length > 0 && (
              <button
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  if (!confirm("Hapus seluruh riwayat percakapan dengan Queen AI?")) return;
                  await del("/assistant/messages");
                  setMsgs([]);
                  toast("Riwayat percakapan dihapus");
                }}
              >
                <Trash2 /> Bersihkan
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

function Bubble({ m, me, last }: { m: Local; me: string; last: boolean }) {
  const [copied, setCopied] = useState(false);
  if (m.role === "user") {
    return (
      <div className="msg user">
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", maxWidth: "100%" }}>
          <div className="bubble">{m.content}</div>
          <div className="by num">{time(m.createdAt)}</div>
        </div>
        <Avatar name={me} />
      </div>
    );
  }
  return (
    <div className="msg queen" style={last && m.local ? undefined : { animation: "none" }}>
      <QueenAvatar size={30} />
      <div style={{ minWidth: 0, maxWidth: "100%" }}>
        <div className="bubble">{m.content}</div>
        <div className="by">
          <span className="num">{time(m.createdAt)}</span>
          {m.model && <span title="Model AI yang menjawab">· {m.model}</span>}
          <button
            title="Salin"
            onClick={() => {
              navigator.clipboard?.writeText(m.content);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? <Check /> : <Copy />}
          </button>
          {canSpeak() && (
            <button title="Bacakan" onClick={() => speak(m.content)}>
              <Volume2 />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function InlineConfirm({ a, onDone }: { a: Approval; onDone: (reply: string) => void }) {
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [error, setError] = useState<string>();
  async function act(kind: "yes" | "no") {
    setBusy(kind);
    setError(undefined);
    try {
      const r = await post<Approval>(`/approvals/${a.id}/${kind === "yes" ? "confirm" : "reject"}`);
      const err = (r.result as { error?: string } | null)?.error;
      onDone(kind === "no" ? `Dibatalkan. ${a.summary}` : r.status === "dijalankan" ? `Selesai. ${a.summary}` : `Gagal menjalankan: ${err ?? r.status}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="msg queen">
      <QueenAvatar size={30} />
      <div className="approval-inline" style={{ maxWidth: 560, width: "100%" }}>
        <div className="label">
          <ShieldCheck /> Perlu konfirmasi Anda
        </div>
        <p>{a.summary}</p>
        {error && <div className="error-text" style={{ marginBottom: 8 }}>{error}</div>}
        <div className="row">
          <Button variant="primary" size="sm" icon={<Check />} loading={busy === "yes"} disabled={busy !== null} onClick={() => act("yes")}>
            Ya, jalankan
          </Button>
          <Button variant="ghost" size="sm" icon={<X />} loading={busy === "no"} disabled={busy !== null} onClick={() => act("no")}>
            Batal
          </Button>
        </div>
      </div>
    </div>
  );
}
