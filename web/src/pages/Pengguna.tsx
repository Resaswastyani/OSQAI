import { KeyRound, Pencil, Plus, UserCog } from "lucide-react";
import { useState } from "react";
import { ROLE_LABEL, ROLES, type Role } from "../../../shared/access.ts";
import { Avatar, Badge, Button, Card, Empty, ErrorNote, Field, FormModal, LoadingRows, PageHead, useToast } from "../components/ui.tsx";
import { patch, post } from "../lib/api.ts";
import { useAuth, useMe } from "../lib/auth.tsx";
import { dateShort, phone } from "../lib/format.ts";
import { useApi } from "../lib/hooks.ts";
import type { User } from "../lib/types.ts";

const ROLE_DESC: Record<Role, string> = {
  owner: "Semua akses, menyetujui pembayaran dengan PIN",
  manager: "Melihat semua divisi, laporan, otomasi",
  purchasing: "Stok, PO, supplier",
  ppic: "Jadwal dan perintah produksi",
  inventory: "Stok gudang, penerimaan barang",
  sales: "Pelanggan, pesanan, WhatsApp",
  marketing: "Data pelanggan dan penjualan",
  digital_marketing: "Data pelanggan untuk kampanye",
  finance: "Tagihan, piutang, pembayaran",
  hr: "Administrasi umum, Queen AI",
  it: "Memantau otomasi dan log sistem",
};

export function PenggunaPage() {
  const me = useMe();
  const { canEdit } = useAuth();
  const users = useApi<User[]>("/users");
  const [edit, setEdit] = useState<User | "new" | null>(null);
  const [reset, setReset] = useState<User | null>(null);
  const writable = canEdit("pengguna");

  return (
    <>
      <PageHead
        title="Pengguna"
        desc="Setiap peran hanya melihat menu dan alat Queen AI yang sesuai pekerjaannya."
        actions={
          writable && (
            <Button variant="primary" icon={<Plus />} onClick={() => setEdit("new")}>
              Tambah pengguna
            </Button>
          )
        }
      />
      <Card pad={false}>
        {users.error && <ErrorNote message={users.error} onRetry={users.reload} />}
        {!users.data ? (
          <LoadingRows />
        ) : !users.data.length ? (
          <Empty icon={<UserCog />} title="Belum ada pengguna" />
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead>
                <tr>
                  <th>Nama</th>
                  <th>Peran</th>
                  <th>WhatsApp</th>
                  <th>Status</th>
                  <th>Bergabung</th>
                  {writable && <th />}
                </tr>
              </thead>
              <tbody>
                {users.data.map((u) => (
                  <tr key={u.id}>
                    <td className="lead">
                      <div className="row">
                        <Avatar name={u.name} size="sm" />
                        <div>
                          <div className="primary">
                            {u.name} {u.id === me.id && <span className="subtle">(Anda)</span>}
                          </div>
                          <div className="secondary">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td data-label="Peran">
                      <Badge tone={u.role === "owner" ? "ink" : u.role === "manager" ? "gold" : "neutral"}>{ROLE_LABEL[u.role]}</Badge>
                    </td>
                    <td className="num" data-label="WhatsApp">
                      {phone(u.phone)}
                    </td>
                    <td data-label="Status">
                      <span className="row" style={{ gap: 6, display: "inline-flex" }}>
                        {u.active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}
                        {u.pinSet && <Badge tone="gold" icon={<KeyRound />}>PIN</Badge>}
                      </span>
                    </td>
                    <td className="subtle" data-label="Bergabung">
                      {dateShort(u.createdAt)}
                    </td>
                    {writable && (
                      <td className="actions">
                        <Button size="sm" variant="ghost" icon={<KeyRound />} onClick={() => setReset(u)}>
                          Reset password
                        </Button>
                        <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => setEdit(u)} aria-label={`Ubah ${u.name}`} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {edit && <UserModal u={edit === "new" ? null : edit} self={edit !== "new" && edit.id === me.id} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), users.reload())} />}
      {reset && <ResetModal u={reset} onClose={() => setReset(null)} />}
    </>
  );
}

function UserModal({ u, self, onClose, onSaved }: { u: User | null; self: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: u?.name ?? "", email: u?.email ?? "", role: u?.role ?? ("sales" as Role), phone: u?.phone ?? "", password: "", active: u?.active ?? true });
  return (
    <FormModal
      title={u ? `Ubah ${u.name}` : "Tambah pengguna"}
      desc={u ? undefined : "Berikan email dan password ini ke karyawan. Mereka bisa menggantinya di Pengaturan."}
      onClose={onClose}
      onSubmit={async () => {
        if (u) await patch(`/users/${u.id}`, { name: f.name, role: f.role, phone: f.phone, active: f.active });
        else await post("/users", { name: f.name, email: f.email, role: f.role, phone: f.phone, password: f.password });
        toast(u ? "Pengguna diperbarui" : "Pengguna ditambahkan");
        onSaved();
      }}
    >
      <div className="form-grid">
        <Field label="Nama lengkap" className="full">
          <input className="input" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        {!u && (
          <Field label="Email">
            <input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </Field>
        )}
        <Field label="Nomor WhatsApp" hint="Nomor ini bisa memberi perintah ke Queen AI lewat WhatsApp.">
          <input className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        </Field>
        <Field label="Peran" className={u ? "" : "full"} hint={ROLE_DESC[f.role]}>
          <select className="select" value={f.role} disabled={self} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        {!u && (
          <Field label="Password awal" hint="Minimal 8 karakter.">
            <input className="input" type="text" required minLength={8} autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          </Field>
        )}
        {u && !self && (
          <label className="switch full">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
            Akun aktif (menonaktifkan langsung mengeluarkan pengguna dari semua perangkat)
          </label>
        )}
      </div>
    </FormModal>
  );
}

function ResetModal({ u, onClose }: { u: User; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  return (
    <FormModal
      title={`Reset password ${u.name}`}
      desc="Pengguna akan keluar dari semua perangkat dan harus masuk dengan password baru."
      submitLabel="Reset password"
      onClose={onClose}
      onSubmit={async () => {
        await post(`/users/${u.id}/password`, { password: pw });
        toast("Password direset");
        onClose();
      }}
    >
      <Field label="Password baru" hint="Minimal 8 karakter.">
        <input className="input" type="text" required minLength={8} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
      </Field>
    </FormModal>
  );
}
