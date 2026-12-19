import { AlertCircle, CheckCircle2, Inbox, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { initials } from "../lib/format.ts";

// ---------- Tombol ----------

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "gold";
  size?: "sm" | "md";
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
};

export function Button({ variant = "secondary", size = "md", loading, icon, block, className = "", children, disabled, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      className={`btn btn-${variant} ${size === "sm" ? "btn-sm" : ""} ${block ? "btn-block" : ""} ${className}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <span className="spinner" /> : icon}
      {children}
    </button>
  );
}

// ---------- Badge status ----------

export type Tone = "neutral" | "green" | "amber" | "red" | "blue" | "gold" | "ink";

export function Badge({ tone = "neutral", icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={`badge ${tone === "neutral" ? "" : tone}`}>
      {icon}
      {children}
    </span>
  );
}

const STATUS: Record<string, [string, Tone]> = {
  // pesanan
  baru: ["Baru", "blue"],
  diproses: ["Diproses", "amber"],
  dikirim: ["Dikirim", "gold"],
  selesai: ["Selesai", "green"],
  batal: ["Batal", "neutral"],
  // PO
  draft: ["Draft", "neutral"],
  siap_dibayar: ["Siap dibayar", "amber"],
  dibayar: ["Dibayar", "green"],
  // produksi
  rencana: ["Rencana", "blue"],
  berjalan: ["Berjalan", "amber"],
  // persetujuan
  menunggu: ["Menunggu", "amber"],
  dijalankan: ["Dijalankan", "green"],
  ditolak: ["Ditolak", "red"],
  kedaluwarsa: ["Kedaluwarsa", "neutral"],
  gagal: ["Gagal", "red"],
  // email
  terkirim: ["Terkirim", "green"],
  // CRM
  lead: ["Lead", "blue"],
  prospek: ["Prospek", "amber"],
  pelanggan: ["Pelanggan", "green"],
};

export function StatusBadge({ status }: { status: string }) {
  const [label, tone] = STATUS[status] ?? [status, "neutral" as Tone];
  return <Badge tone={tone}>{label}</Badge>;
}

// ---------- Kartu & tata letak ----------

export function Card({ title, hint, action, children, className = "", pad = true }: { title?: ReactNode; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <div className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {hint && <div className="hint">{hint}</div>}
          </div>
          {action}
        </div>
      )}
      {pad ? <div className="card-body">{children}</div> : children}
    </section>
  );
}

export function PageHead({ title, desc, actions }: { title: ReactNode; desc?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="icon">{icon ?? <Inbox />}</div>
      <b>{title}</b>
      {children && <div style={{ maxWidth: 380, fontSize: 13 }}>{children}</div>}
      {action && <div style={{ marginTop: 10 }}>{action}</div>}
    </div>
  );
}

export function Skeleton({ h = 16, w = "100%", style }: { h?: number; w?: number | string; style?: CSSProperties }) {
  return <div className="skeleton" style={{ height: h, width: w, ...style }} />;
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="stack" style={{ gap: 12, padding: 18 }}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} h={18} w={`${92 - i * 9}%`} />
      ))}
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="callout red" role="alert">
      <AlertCircle />
      <div style={{ flex: 1 }}>{message}</div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Coba lagi
        </Button>
      )}
    </div>
  );
}

export function Avatar({ name, size }: { name: string; size?: "sm" | "lg" }) {
  return <span className={`avatar ${size ?? ""}`}>{initials(name)}</span>;
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; count?: number }[] }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && <span className="n">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children, className = "" }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`field ${className}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

// ---------- Modal ----------

export function Modal({
  title,
  desc,
  onClose,
  children,
  footer,
  wide,
}: {
  title: ReactNode;
  desc?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const first = ref.current?.querySelector<HTMLElement>("input, select, textarea");
    first?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" ref={ref}>
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {desc && <p>{desc}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Tutup">
            <X />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Modal formulir: tombol simpan + pesan galat di satu tempat. */
export function FormModal({
  title,
  desc,
  onClose,
  onSubmit,
  submitLabel = "Simpan",
  children,
  wide,
  danger,
}: {
  title: string;
  desc?: ReactNode;
  onClose: () => void;
  onSubmit: () => Promise<void>;
  submitLabel?: string;
  children: ReactNode;
  wide?: boolean;
  danger?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const formId = useRef(`f${Math.random().toString(36).slice(2)}`).current;
  return (
    <Modal
      title={title}
      desc={desc}
      onClose={onClose}
      wide={wide}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant={danger ? "danger" : "primary"} type="submit" form={formId} loading={busy}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(undefined);
          try {
            await onSubmit();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {children}
        {error && (
          <div style={{ marginTop: 14 }}>
            <ErrorNote message={error} />
          </div>
        )}
      </form>
    </Modal>
  );
}

// ---------- Toast ----------

type Toast = { id: number; kind: "ok" | "err"; text: string };
const ToastCtx = createContext<(text: string, kind?: "ok" | "err") => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-2), { id, kind, text }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === "err" ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === "ok" ? <CheckCircle2 /> : <AlertCircle />}
            <div>{t.text}</div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);
