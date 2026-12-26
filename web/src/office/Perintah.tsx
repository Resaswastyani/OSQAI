// Perintah ke Queen AI langsung dari Kantor: bicara atau ketik, jawaban muncul sebagai dialog,
// dan setiap aksi yang dikerjakan muncul sebagai kartu di sisi layar.
import { ArrowUp, Check, Clock3, Mic, Square, TriangleAlert, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Link } from "react-router";
import { QueenAvatar } from "../components/Brand.tsx";
import { post } from "../lib/api.ts";
import { useMe } from "../lib/auth.tsx";
import type { Approval } from "../lib/types.ts";
import { canSpeak, speak, useDictation } from "../lib/voice.ts";
import { Typewriter } from "./Typewriter.tsx";
import "./perintah.css";

const MUTE = "qdai-kantor-bisu";

export type Hasil = "selesai" | "menunggu" | "gagal";
export interface PerintahHandle {
  /** mulai atau berhenti mendengarkan */
  bicara(): void;
  /** kartu aksi di sisi layar */
  aksi(id: string, label: string, hasil: Hasil): void;
}
interface Kartu {
  id: string;
  label: string;
  hasil: Hasil;
}
interface Dialog {
  tanya: string;
  jawab?: string;
  error?: boolean;
  /** aksi yang butuh jawaban Ya / Batal dari pengguna ini */
  konfirmasi: Approval[];
  /** ada yang menunggu PIN owner */
  menungguOwner?: boolean;
}

const KET: Record<Hasil, string> = { selesai: "Selesai", menunggu: "Menunggu persetujuan", gagal: "Tidak dijalankan" };

/** Ringkasan konfirmasi sudah tampil sebagai tombol, dan tanda tebal tidak perlu tampil di dialog. */
const rapikan = (s: string) =>
  s
    .split(/\n\n(?:Perlu konfirmasi:|Menunggu persetujuan )/)[0]!
    .replace(/\*\*?([^*\n]+)\*\*?/g, "$1")
    .trim();

export function Perintah({
  ref,
  aktif,
  tujuan,
  onKirim,
  onSelesai,
}: {
  ref: Ref<PerintahHandle>;
  aktif: boolean;
  /** orang yang sedang diikuti kamera: perintah ditujukan kepadanya */
  tujuan?: { nama: string; divisi: string };
  onKirim: () => void;
  onSelesai: () => void;
}) {
  const me = useMe();
  const [text, setText] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [buka, setBuka] = useState(false);
  const [kerja, setKerja] = useState(false);
  const [kartu, setKartu] = useState<Kartu[]>([]);
  const [bisu, setBisu] = useState(() => localStorage.getItem(MUTE) === "1");
  const bisuRef = useRef(bisu);
  bisuRef.current = bisu;
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const t of all) clearTimeout(t);
      if (canSpeak()) window.speechSynthesis.cancel();
    };
  }, []);

  const aksi = useCallback((id: string, label: string, hasil: Hasil) => {
    setKartu((k) => [...k.filter((x) => x.id !== id), { id, label, hasil }].slice(-4));
    const t = setTimeout(() => {
      timers.current.delete(t);
      setKartu((k) => k.filter((x) => x.id !== id));
    }, 7_000);
    timers.current.add(t);
  }, []);

  async function kirim(raw: string) {
    const t = raw.trim();
    if (!t || kerja) return;
    setText("");
    setDialog({ tanya: t, konfirmasi: [] });
    setBuka(true);
    setKerja(true);
    onKirim();
    try {
      const isi = tujuan ? `Untuk ${tujuan.nama} (divisi ${tujuan.divisi}): ${t}` : t;
      const out = await post<{ reply: string; pending: Approval[] }>("/assistant", { text: isi });
      const jawab = rapikan(out.reply) || "Siap.";
      const mine = out.pending.filter((a) => a.requestedBy === me.id);
      setDialog({ tanya: t, jawab, konfirmasi: mine.filter((a) => a.kind === "confirm"), menungguOwner: mine.some((a) => a.kind === "approve") });
      if (!bisuRef.current) speak(jawab);
    } catch (e) {
      setDialog({ tanya: t, jawab: (e as Error).message, error: true, konfirmasi: [] });
    } finally {
      setKerja(false);
      onSelesai();
    }
  }

  const dikte = useDictation((t) => void kirim(t));
  const bicara = () => {
    if (!dikte.supported || kerja) return;
    if (dikte.listening) return dikte.stop();
    if (canSpeak()) window.speechSynthesis.cancel(); // supaya mikrofon tidak mendengar jawabannya sendiri
    dikte.start();
  };
  useImperativeHandle(ref, () => ({ bicara, aksi }));

  // dialog menutup sendiri setelah cukup waktu dibaca, kecuali masih menunggu jawaban
  useEffect(() => {
    if (!buka || kerja || !dialog?.jawab || dialog.konfirmasi.length || dialog.menungguOwner) return;
    const id = setTimeout(() => setBuka(false), 9_000 + dialog.jawab.length * 75);
    return () => clearTimeout(id);
  }, [buka, kerja, dialog]);

  const tutup = () => {
    setBuka(false);
    if (canSpeak()) window.speechSynthesis.cancel();
  };

  async function putuskan(a: Approval, ya: boolean) {
    setKerja(true);
    onKirim();
    try {
      const r = await post<Approval>(`/approvals/${a.id}/${ya ? "confirm" : "reject"}`);
      const err = (r.result as { error?: string } | null)?.error;
      const ok = r.status === "dijalankan";
      setDialog((d) => d && { ...d, jawab: !ya ? "Baik, dibatalkan." : ok ? `Selesai. ${a.summary}` : `Gagal menjalankan: ${err ?? r.status}`, error: ya && !ok, konfirmasi: d.konfirmasi.filter((x) => x.id !== a.id) });
    } catch (e) {
      setDialog((d) => d && { ...d, jawab: (e as Error).message, error: true });
    } finally {
      setKerja(false);
      onSelesai();
    }
  }

  const minta = dialog?.konfirmasi[0];

  return (
    <>
      <ul className="aksi" aria-live="polite" aria-label="Aksi yang baru dikerjakan">
        {kartu.map((k) => (
          <li key={k.id} className={k.hasil}>
            <span className="aksi-ikon">{k.hasil === "selesai" ? <Check /> : k.hasil === "menunggu" ? <Clock3 /> : <TriangleAlert />}</span>
            <div>
              <small>{KET[k.hasil]}</small>
              <b>{k.label}</b>
            </div>
          </li>
        ))}
      </ul>

      <section className="dialog" data-on={buka && aktif} inert={!buka || !aktif} aria-label="Jawaban Queen AI">
        <div className="dialog-foto">
          <QueenAvatar size={64} ring />
        </div>
        <div className="dialog-isi">
          <b className="dialog-nama">Queen AI</b>
          <button className="dialog-tutup" onClick={tutup} aria-label="Tutup dialog">
            <X />
          </button>
          {dialog && <q>{dialog.tanya}</q>}
          <div className={`dialog-teks ${dialog?.error ? "error" : ""}`} aria-live="polite">
            {kerja ? (
              <p className="dialog-kerja">
                Sedang dikerjakan
                <i />
                <i />
                <i />
              </p>
            ) : (
              dialog?.jawab && <Typewriter text={dialog.jawab} speed={14} />
            )}
          </div>
          {!kerja && minta && (
            <div className="dialog-pilih">
              <p>{minta.summary}</p>
              <button className="ya" onClick={() => putuskan(minta, true)}>
                Ya, jalankan
              </button>
              <button onClick={() => putuskan(minta, false)}>Batal</button>
            </div>
          )}
          {!kerja && dialog?.menungguOwner && (
            <Link className="dialog-owner" to="/persetujuan">
              Menunggu persetujuan owner. Buka Persetujuan
            </Link>
          )}
        </div>
      </section>

      <form
        className={`perintah ${dikte.listening ? "is-dengar" : ""}`}
        data-on={aktif}
        inert={!aktif}
        onSubmit={(e) => {
          e.preventDefault();
          void kirim(text);
        }}
      >
        {dikte.supported && (
          <button
            type="button"
            className="perintah-mic"
            onClick={bicara}
            disabled={kerja}
            aria-label={dikte.listening ? "Berhenti mendengarkan" : "Beri perintah dengan suara"}
            title={dikte.listening ? "Berhenti (V)" : "Bicara (V)"}
          >
            {dikte.listening ? <Square /> : <Mic />}
          </button>
        )}
        <input
          value={dikte.listening ? dikte.interim : text}
          onChange={(e) => {
            setText(e.target.value);
            if (dikte.error) dikte.clearError();
          }}
          onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
          readOnly={dikte.listening}
          maxLength={2_000}
          enterKeyHint="send"
          placeholder={dikte.listening ? "Mendengarkan…" : (dikte.error ?? (tujuan ? `Suruh ${tujuan.nama}…` : "Suruh Queen AI…"))}
          aria-label={tujuan ? `Perintah untuk ${tujuan.nama}` : "Perintah untuk Queen AI"}
        />
        {canSpeak() && (
          <button
            type="button"
            onClick={() => {
              if (!bisu) window.speechSynthesis.cancel();
              localStorage.setItem(MUTE, bisu ? "0" : "1");
              setBisu(!bisu);
            }}
            aria-pressed={!bisu}
            aria-label={bisu ? "Bacakan jawaban" : "Matikan suara jawaban"}
            title={bisu ? "Suara jawaban mati" : "Suara jawaban menyala"}
          >
            {bisu ? <VolumeX /> : <Volume2 />}
          </button>
        )}
        <button type="submit" disabled={!text.trim() || kerja || dikte.listening} aria-label="Kirim perintah">
          <ArrowUp />
        </button>
      </form>
    </>
  );
}
