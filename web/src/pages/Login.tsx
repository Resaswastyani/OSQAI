import { BellRing, Mic, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Logo } from "../components/Brand.tsx";
import { Button, ErrorNote, Field } from "../components/ui.tsx";
import { useAuth } from "../lib/auth.tsx";

function Side() {
  return (
    <aside className="auth-side">
      <svg className="pattern" viewBox="0 0 600 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <pattern id="dots" width="28" height="28" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="#3a3a40" />
          </pattern>
        </defs>
        <rect width="600" height="800" fill="url(#dots)" />
        <circle cx="520" cy="640" r="230" fill="none" stroke="#2a2a2f" strokeWidth="46" />
        <path d="M680 820 600 740" stroke="#C9A24D" strokeOpacity="0.5" strokeWidth="52" strokeLinecap="round" />
      </svg>
      <Logo onDark sub="Operasional + Queen AI" />
      <div>
        <h2>
          Satu kantor, satu sistem. <em>Queen AI</em> mengerjakan yang rutin, tim Anda memutuskan yang penting.
        </h2>
        <div className="points">
          <div>
            <Mic />
            <span>Perintah dengan suara atau teks: cek stok, buat PO, kirim tagihan, rekap penjualan.</span>
          </div>
          <div>
            <BellRing />
            <span>Pelanggan WhatsApp dilayani 24 jam, laporan pagi dan pengingat tagihan berjalan sendiri.</span>
          </div>
          <div>
            <ShieldCheck />
            <span>Tindakan keluar dan pembayaran selalu menunggu konfirmasi atau PIN owner.</span>
          </div>
        </div>
      </div>
      <div style={{ position: "relative", fontSize: 12, color: "var(--ink-500)" }}>© {new Date().getFullYear()} QDAI</div>
    </aside>
  );
}

export function LoginPage() {
  const { login, company } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await login(email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <Side />
      <main className="auth-main">
        <form className="auth-card" onSubmit={submit}>
          <div className="auth-mobile-brand">
            <Logo sub={company} />
          </div>
          <h1>Masuk ke QDAI</h1>
          <p>{company ? `Ruang kerja ${company}` : "Gunakan akun yang diberikan owner atau admin."}</p>
          <div className="stack">
            <Field label="Email">
              <input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            </Field>
            <Field label="Password">
              <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {error && <ErrorNote message={error} />}
            <Button variant="primary" type="submit" loading={busy} block style={{ height: 42 }}>
              Masuk
            </Button>
            <p className="subtle" style={{ fontSize: 12.5, textAlign: "center" }}>
              Lupa password? Minta owner meresetnya di menu Pengguna.
            </p>
          </div>
        </form>
      </main>
    </div>
  );
}

export function SetupPage() {
  const { setup } = useAuth();
  const [form, setForm] = useState({ name: "", email: "", phone: "", password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (form.password !== form.confirm) return setError("Konfirmasi password tidak sama");
    setBusy(true);
    setError(undefined);
    try {
      await setup({ name: form.name, email: form.email, password: form.password, phone: form.phone || undefined });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <Side />
      <main className="auth-main">
        <form className="auth-card" onSubmit={submit}>
          <div className="auth-mobile-brand">
            <Logo />
          </div>
          <h1>Siapkan QDAI</h1>
          <p>Buat akun owner pertama. Setelah ini, tambahkan karyawan dari menu Pengguna.</p>
          <div className="stack">
            <Field label="Nama lengkap">
              <input className="input" required minLength={2} value={form.name} onChange={set("name")} autoFocus />
            </Field>
            <Field label="Email">
              <input className="input" type="email" required value={form.email} onChange={set("email")} />
            </Field>
            <Field label="Nomor WhatsApp" hint="Opsional. Dipakai untuk memberi perintah ke Queen AI lewat WhatsApp.">
              <input className="input" inputMode="tel" placeholder="0812-xxxx-xxxx" value={form.phone} onChange={set("phone")} />
            </Field>
            <div className="form-grid">
              <Field label="Password">
                <input className="input" type="password" autoComplete="new-password" required minLength={8} value={form.password} onChange={set("password")} />
              </Field>
              <Field label="Ulangi password">
                <input className="input" type="password" autoComplete="new-password" required minLength={8} value={form.confirm} onChange={set("confirm")} />
              </Field>
            </div>
            {error && <ErrorNote message={error} />}
            <Button variant="primary" type="submit" loading={busy} block style={{ height: 42 }}>
              Buat akun owner
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
