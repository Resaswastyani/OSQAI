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

/** Dikte suara: teks sementara muncul saat bicara, teks final dikirim ke onFinal. */
export function useDictation(onFinal: (text: string) => void) {
  const supported = typeof window !== "undefined" && makeRecognizer() !== null;
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string>();
  const rec = useRef<Rec | null>(null);
  const finalText = useRef("");
  const cb = useRef(onFinal);
  cb.current = onFinal;

  const stop = useCallback(() => rec.current?.stop(), []);

  const start = useCallback(() => {
    const r = makeRecognizer();
    if (!r) return;
    rec.current?.abort();
    rec.current = r;
    finalText.current = "";
    r.lang = "id-ID";
    r.continuous = false;
    r.interimResults = true;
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
      if (e.error !== "aborted") setError(ERRORS[e.error] ?? `Suara gagal dikenali (${e.error}).`);
    };
    r.onend = () => {
      setListening(false);
      setInterim("");
      const t = finalText.current.trim();
      if (t) cb.current(t);
    };
    setError(undefined);
    setListening(true);
    r.start();
  }, []);

  useEffect(() => () => rec.current?.abort(), []);

  return { supported, listening, interim, error, start, stop, clearError: () => setError(undefined) };
}

/** Bacakan jawaban dengan suara Indonesia bila tersedia. */
export function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[*_#`]/g, "").slice(0, 1200));
  u.lang = "id-ID";
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith("id"));
  if (voice) u.voice = voice;
  u.rate = 1.03;
  window.speechSynthesis.speak(u);
}

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;
