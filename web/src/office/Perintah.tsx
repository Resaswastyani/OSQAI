// Perintah ke Queen AI langsung dari Kantor. Mikrofon cukup dinyalakan sekali: ucapan terkirim sendiri saat berhenti bicara,
// jawabannya dibacakan sekaligus ditulis, lalu mikrofon mendengarkan lagi. Aksinya langsung diperagakan karyawan.
import { ArrowUp, Mic, MicOff, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Link } from "react-router";
import { QueenAvatar } from "../components/Brand.tsx";
import { post } from "../lib/api.ts";
import { useMe } from "../lib/auth.tsx";
import type { Approval } from "../lib/types.ts";
import { canSpeak, speak, useDictation } from "../lib/voice.ts";
import { Typewriter } from "./Typewriter.tsx";
import "./perintah.css";

const MUTE = "qdai-kantor-bisu";

export interface PerintahHandle {
  /** menyalakan atau mematikan percakapan suara */
  bicara(): void;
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

// hanya bila seluruh ucapan berupa persetujuan atau penolakan, supaya kalimat lain tidak dianggap "ya"
const YA = /^(ya+|iya+|oke?|yes|betul|setuju|lanjut(kan)?|jalankan|kirim)([ ,]+(ya|iya|oke?|betul|setuju|lanjut(kan)?|jalankan|kirim|saja|aja|sekarang))*[.!]*$/i;
const BATAL = /^(tidak|nggak|enggak|gak|batal(kan)?|jangan|no)([ ,]+(jadi|usah|dulu|saja|aja|batal(kan)?|jangan))*[.!]*$/i;
/** berapa kali hening berturut-turut sebelum mikrofon dimatikan sendiri */
const HENING = 6;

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
  onKirim: (teks: string) => void;
  onSelesai: () => void;
}) {
  const me = useMe();
  const [text, setText] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [buka, setBuka] = useState(false);
  const [kerja, setKerja] = useState(false);
  /** percakapan suara: mendengarkan, menjawab, lalu mendengarkan lagi */
  const [obrol, setObrol] = useState(false);
  const obrolRef = useRef(false);
  const [membaca, setMembaca] = useState(false);
  const hening = useRef(0);
  const [bisu, setBisu] = useState(() => localStorage.getItem(MUTE) === "1");
  const bisuRef = useRef(bisu);
  bisuRef.current = bisu;
  const giliran = useRef(0);

  useEffect(
    () => () => {
      obrolRef.current = false;
      if (canSpeak()) window.speechSynthesis.cancel();
    },
    [],
  );

  /** Jawaban dibacakan, lalu mikrofon mendengarkan lagi bila percakapan suara menyala. */
  function jawabSuara(isi: string) {
    const g = ++giliran.current;
    const lanjut = () => {
      if (g !== giliran.current) return;
      setMembaca(false);
      dengar();
    };
    if (bisuRef.current || !canSpeak()) return lanjut();
    setMembaca(true);
    speak(isi, lanjut);
  }

  async function kirim(raw: string) {
    const t = raw.trim();
    if (!t || kerja) return;
    hening.current = 0;
    setText("");
    const tunggu = buka ? dialog?.konfirmasi[0] : undefined;
    if (tunggu && (YA.test(t) || BATAL.test(t))) return putuskan(tunggu, YA.test(t));
    setDialog({ tanya: t, konfirmasi: [] });
    setBuka(true);
    setKerja(true);
    onKirim(t);
    try {
      const isi = tujuan ? `Untuk ${tujuan.nama} (divisi ${tujuan.divisi}): ${t}` : t;
      const out = await post<{ reply: string; pending: Approval[] }>("/assistant", { text: isi });
      const jawab = rapikan(out.reply) || "Siap.";
      const mine = out.pending.filter((a) => a.requestedBy === me.id);
      const konfirmasi = mine.filter((a) => a.kind === "confirm");
      setDialog({ tanya: t, jawab, konfirmasi, menungguOwner: mine.some((a) => a.kind === "approve") });
      jawabSuara(konfirmasi.length ? `${jawab}. Saya jalankan? Jawab ya atau batal.` : jawab);
    } catch (e) {
      const pesan = (e as Error).message;
      setDialog({ tanya: t, jawab: pesan, error: true, konfirmasi: [] });
      jawabSuara(pesan);
    } finally {
      setKerja(false);
      onSelesai();
    }
  }

  function matikan() {
    obrolRef.current = false;
    setObrol(false);
    giliran.current++;
    setMembaca(false);
    dikte.batal();
  }
  function dengar() {
    if (obrolRef.current && document.visibilityState === "visible") dikte.start();
    else if (obrolRef.current) matikan(); // tab ditinggalkan: jangan terus mendengarkan
  }
  const dikte = useDictation(
    (t) => void kirim(t),
    (alasan) => {
      if (!obrolRef.current) return;
      if (alasan === "no-speech" || alasan === "") {
        if (++hening.current >= HENING) return matikan();
        setTimeout(dengar, 250);
      } else if (alasan !== "aborted") matikan();
    },
  );
  const bicara = () => {
    if (!dikte.supported) return;
    if (obrol) {
      if (canSpeak()) window.speechSynthesis.cancel();
      return matikan();
    }
    if (canSpeak()) window.speechSynthesis.cancel(); // supaya mikrofon tidak mendengar jawabannya sendiri
    giliran.current++;
    setMembaca(false);
    hening.current = 0;
    obrolRef.current = true;
    setObrol(true);
    if (!kerja) dikte.start();
  };
  useImperativeHandle(ref, () => ({ bicara }));

  // layar kantor ditinggalkan atau tab disembunyikan: mikrofon mati
  useEffect(() => {
    if (!aktif && obrolRef.current) matikan();
    const on = () => document.visibilityState !== "visible" && obrolRef.current && matikan();
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aktif]);

  // dialog menutup sendiri setelah cukup waktu dibaca, kecuali masih menunggu jawaban
  useEffect(() => {
    if (!buka || kerja || membaca || !dialog?.jawab || dialog.konfirmasi.length || dialog.menungguOwner) return;
    const id = setTimeout(() => setBuka(false), 9_000 + dialog.jawab.length * 75);
    return () => clearTimeout(id);
  }, [buka, kerja, membaca, dialog]);

  const tutup = () => {
    setBuka(false);
    if (canSpeak()) window.speechSynthesis.cancel(); // tanda selesai dari browser melanjutkan percakapan
  };

  async function putuskan(a: Approval, ya: boolean) {
    dikte.batal();
    setKerja(true);
    onKirim(a.summary);
    let kata = "";
    try {
      const r = await post<Approval>(`/approvals/${a.id}/${ya ? "confirm" : "reject"}`);
      const err = (r.result as { error?: string } | null)?.error;
      const ok = r.status === "dijalankan";
      kata = !ya ? "Baik, dibatalkan." : ok ? `Selesai. ${a.summary}` : `Gagal menjalankan: ${err ?? r.status}`;
      setDialog((d) => d && { ...d, jawab: kata, error: ya && !ok, konfirmasi: d.konfirmasi.filter((x) => x.id !== a.id) });
    } catch (e) {
      kata = (e as Error).message;
      setDialog((d) => d && { ...d, jawab: kata, error: true });
    } finally {
      setKerja(false);
      jawabSuara(kata);
      onSelesai();
    }
  }

  const minta = dialog?.konfirmasi[0];

  return (
    <>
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
        className={`perintah ${dikte.listening ? "is-dengar" : obrol ? "is-obrol" : ""}`}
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
            aria-pressed={obrol}
            aria-label={obrol ? "Matikan mikrofon" : "Bicara dengan Queen AI"}
            title={obrol ? "Matikan mikrofon (V)" : "Bicara (V)"}
          >
            {obrol ? <MicOff /> : <Mic />}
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
          placeholder={dikte.listening ? "Mendengarkan… langsung bicara saja" : membaca ? "Queen AI menjawab…" : (dikte.error ?? (tujuan ? `Suruh ${tujuan.nama}…` : "Suruh Queen AI…"))}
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
