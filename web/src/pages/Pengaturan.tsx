import { Bot, KeyRound, Mail, MessageCircle, Mic } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { ROLE_LABEL } from "../../../shared/access.ts";
import { Badge, Button, Card, ErrorNote, Field, PageHead, useToast } from "../components/ui.tsx";
import { patch, post } from "../lib/api.ts";
import { useAuth, useMe } from "../lib/auth.tsx";
import { useApi } from "../lib/hooks.ts";
import type { Status } from "../lib/types.ts";
import { PinInput } from "./Persetujuan.tsx";

function useForm(fn: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return {
    busy,
    error,
    onSubmit: async (e: FormEvent) => {
      e.preventDefault();
      setBusy(true);
      setError(undefined);
      try {
        await fn();
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    },
  };
}

export function PengaturanPage() {
  const me = useMe();
  const { refresh } = useAuth();
  const toast = useToast();
  const status = useApi<Status>("/status");
  const [profile, setProfile] = useState({ name: me.name, phone: me.phone ?? "" });
  const [pw, setPw] = useState({ current: "", next: "" });
  const [pin, setPin] = useState({ password: "", pin: "" });

  const profileForm = useForm(async () => {
    await patch("/me", profile);
    await refresh();
    toast("Profil disimpan");
  });
  const pwForm = useForm(async () => {
    await post("/me/password", pw);
    toast("Password diganti. Silakan masuk lagi.");
    await refresh();
  });
  const pinForm = useForm(async () => {
    await post("/me/pin", pin);
    setPin({ password: "", pin: "" });
    await refresh();
    toast("PIN persetujuan disimpan");
  });

  return (
    <>
      <PageHead title="Pengaturan" desc={`${me.email} · ${ROLE_LABEL[me.role]}`} />
      <div className="grid two">
        <div className="stack">
          <Card title="Profil">
            <form className="stack" onSubmit={profileForm.onSubmit}>
              <Field label="Nama">
                <input className="input" required minLength={2} value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
              </Field>
              <Field label="Nomor WhatsApp" hint="Pesan dari nomor ini ke WhatsApp perusahaan dianggap perintah Anda ke Queen AI, bukan pesan pelanggan.">
                <input className="input" inputMode="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} />
              </Field>
              {profileForm.error && <ErrorNote message={profileForm.error} />}
              <div>
                <Button type="submit" variant="primary" loading={profileForm.busy}>
                  Simpan profil
                </Button>
              </div>
            </form>
          </Card>

          <Card title="Ganti password">
            <form className="stack" onSubmit={pwForm.onSubmit}>
              <div className="form-grid">
                <Field label="Password sekarang">
                  <input className="input" type="password" autoComplete="current-password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
                </Field>
                <Field label="Password baru" hint="Minimal 8 karakter.">
                  <input className="input" type="password" autoComplete="new-password" required minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
                </Field>
              </div>
              {pwForm.error && <ErrorNote message={pwForm.error} />}
              <div>
                <Button type="submit" loading={pwForm.busy}>
                  Ganti password
                </Button>
              </div>
            </form>
          </Card>

          {me.role === "owner" && (
            <Card title="PIN persetujuan" hint={me.pinSet ? "PIN sudah diatur. Isi lagi untuk menggantinya." : "Wajib untuk menyetujui pembayaran supplier."} action={me.pinSet ? <Badge tone="green">Aktif</Badge> : <Badge tone="amber">Belum diatur</Badge>}>
              <form className="stack" onSubmit={pinForm.onSubmit}>
                <Field label="PIN baru (6 angka)">
                  <div style={{ paddingTop: 4 }}>
                    <PinInput value={pin.pin} onChange={(v) => setPin({ ...pin, pin: v })} />
                  </div>
                </Field>
                <Field label="Konfirmasi dengan password akun">
                  <input className="input" type="password" autoComplete="current-password" required value={pin.password} onChange={(e) => setPin({ ...pin, password: e.target.value })} />
                </Field>
                {pinForm.error && <ErrorNote message={pinForm.error} />}
                <div>
                  <Button type="submit" variant="gold" icon={<KeyRound />} loading={pinForm.busy} disabled={pin.pin.length !== 6}>
                    Simpan PIN
                  </Button>
                </div>
              </form>
            </Card>
          )}
        </div>

        <Card title="Status sistem" hint="Diatur lewat file .env di server">
          {!status.data ? (
            <span className="spinner" />
          ) : (
            <div className="list">
              <StatusRow
                icon={<Bot />}
                title="Queen AI (OpenRouter)"
                ok={status.data.ai.configured}
                okText="Tersambung"
                badText="API key kosong"
                detail={status.data.ai.configured ? `Urutan model: ${status.data.ai.models.join(" → ")}. Jika satu kena limit atau gangguan, otomatis pindah ke berikutnya.` : "Isi OPENROUTER_API_KEY."}
              />
              <StatusRow
                icon={<MessageCircle />}
                title="WhatsApp Business"
                ok={status.data.whatsapp.live}
                okText="Tersambung"
                badText="Mode uji"
                detail={status.data.whatsapp.live ? "Pesan pelanggan dibalas otomatis." : "Isi WA_PHONE_NUMBER_ID, WA_ACCESS_TOKEN, WA_APP_SECRET, WA_VERIFY_TOKEN. Sementara itu, uji lewat Simulasi pelanggan."}
              />
              <StatusRow
                icon={<Mail />}
                title="Email (SMTP)"
                ok={status.data.email.live}
                okText="Tersambung"
                badText="Hanya dicatat"
                detail={status.data.email.live ? "Email otomatis dan dari Queen AI terkirim." : "Isi SMTP_HOST, SMTP_USER, SMTP_PASS. Sementara itu email tersimpan di Otomasi > Email keluar."}
              />
              <StatusRow icon={<Mic />} title="Perintah suara" ok okText="Di browser" badText="" detail="Memakai pengenalan suara bawaan browser (Chrome, Edge, Safari) dalam Bahasa Indonesia." />
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

function StatusRow({ icon, title, ok, okText, badText, detail }: { icon: ReactNode; title: string; ok: boolean; okText: string; badText: string; detail: string }) {
  return (
    <div className="list-item">
      <span className={`list-icon ${ok ? "green" : "gold"}`}>{icon}</span>
      <div className="grow">
        <div className="row between">
          <span className="title">{title}</span>
          {ok ? <Badge tone="green">{okText}</Badge> : <Badge tone="amber">{badText}</Badge>}
        </div>
        <div className="meta" style={{ marginTop: 2 }}>
          {detail}
        </div>
      </div>
    </div>
  );
}
