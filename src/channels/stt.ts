/**
 * Speech-to-text untuk voice note WhatsApp dan tombol bicara di aplikasi.
 * Isi dengan layanan yang mendukung bahasa Indonesia (Google Speech-to-Text, Azure Speech,
 * Deepgram, ElevenLabs Scribe, Whisper, dll). Tambahkan kosakata khusus: nama SKU, supplier,
 * satuan (roll, kodi, lusin) supaya tidak salah dengar.
 */
export interface SttProvider {
  readonly name: string;
  /** Kembalikan teks, atau null kalau tidak bisa ditranskripsi. */
  transcribe(audio: Buffer, mimeType: string): Promise<string | null>;
}

export const noStt: SttProvider = {
  name: "belum-dipasang",
  async transcribe() {
    return null;
  },
};
