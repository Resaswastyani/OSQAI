import { useCallback, useEffect, useRef, useState } from "react";

// Web Speech API (Chrome, Edge, Safari). Bahasa Indonesia: id-ID.
type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function makeRecognizer(): Rec | null {
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  const C = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return C ? new C() : null;
}

const ERRORS: Record<string, string> = {
  "not-allowed": "Izin mikrofon ditolak. Izinkan mikrofon untuk situs ini di pengaturan browser.",
  "service-not-allowed": "Browser tidak mengizinkan pengenalan suara di halaman ini.",
  "no-speech": "Tidak terdengar suara. Coba lagi lebih dekat ke mikrofon.",
  "audio-capture": "Mikrofon tidak ditemukan.",
  network: "Pengenalan suara butuh koneksi internet.",
};

/**
 * Dikte suara: teks sementara muncul saat bicara, teks final langsung dikirim ke onFinal begitu orangnya diam.
 * onKosong: mendengarkan berakhir tanpa kata; alasannya kode dari browser ("no-speech", "not-allowed", ...).
 */
export function useDictation(onFinal: (text: string) => void, onKosong?: (alasan: string) => void) {
  const supported = typeof window !== "undefined" && makeRecognizer() !== null;
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string>();
  const rec = useRef<Rec | null>(null);
  const finalText = useRef("");
  const cb = useRef(onFinal);
  cb.current = onFinal;
  const kosong = useRef(onKosong);
  kosong.current = onKosong;

  const stop = useCallback(() => rec.current?.stop(), []);
  /** berhenti dan buang yang sudah terdengar */
  const batal = useCallback(() => {
    finalText.current = "";
    rec.current?.abort();
  }, []);

  const start = useCallback(() => {
    const r = makeRecognizer();
    if (!r) return;
    const lama = rec.current;
    rec.current = null; // tanda selesai dari sesi lama tidak boleh mengirim ulang ucapannya
    lama?.abort();
    rec.current = r;
    finalText.current = "";
    r.lang = "id-ID";
    r.continuous = false;
    r.interimResults = true;
    let alasan = "";
    r.onresult = (e) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finalText.current += res[0].transcript;
        else live += res[0].transcript;
      }
      setInterim((finalText.current + live).trim());
    };
    r.onerror = (e) => {
      alasan = e.error;
      // diam sebentar bukan kesalahan saat percakapan suara berjalan
      if (e.error !== "aborted" && !(e.error === "no-speech" && kosong.current)) setError(ERRORS[e.error] ?? `Suara gagal dikenali (${e.error}).`);
    };
    r.onend = () => {
      if (rec.current !== r) return; // sudah diganti sesi baru
      setListening(false);
      setInterim("");
      const t = finalText.current.trim();
      finalText.current = "";
      rec.current = null;
      if (t) cb.current(t);
      else kosong.current?.(alasan);
    };
    setError(undefined);
    setListening(true);
    try {
      r.start();
    } catch {
      setListening(false);
      kosong.current?.("gagal");
    }
  }, []);

  useEffect(
    () => () => {
      const r = rec.current;
      rec.current = null;
      r?.abort();
    },
    [],
  );

  return { supported, listening, interim, error, start, stop, batal, clearError: () => setError(undefined) };
}

/** Bacakan jawaban dengan suara Indonesia bila tersedia. onSelesai dipanggil sekali saat selesai dibaca. */
export function speak(text: string, onSelesai?: () => void) {
  if (!("speechSynthesis" in window)) return onSelesai?.();
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[*_#`]/g, "").slice(0, 1200));
  u.lang = "id-ID";
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith("id"));
  if (voice) u.voice = voice;
  u.rate = 1.03;
  if (onSelesai) {
    let sudah = false;
    const beres = () => {
      if (sudah) return;
      sudah = true;
      clearTimeout(jaga);
      onSelesai();
    };
    // sebagian browser kadang tidak mengirim tanda selesai: jangan sampai percakapan berhenti
    const jaga = setTimeout(beres, 5_000 + u.text.length * 110);
    u.onend = u.onerror = beres;
  }
  window.speechSynthesis.speak(u);
}

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;
