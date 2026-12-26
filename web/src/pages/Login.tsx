import { useState, type FormEvent } from "react";
import { Logo } from "../components/Brand.tsx";
import { Button, ErrorNote, Field } from "../components/ui.tsx";
import { useAuth } from "../lib/auth.tsx";
import { LoginOffice } from "../office/LoginOffice.tsx";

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
      <LoginOffice />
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
      <LoginOffice />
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
