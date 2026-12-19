/**
 * Logo QDAI: huruf Q geometris di ubin tinta, ekornya emas.
 * Avatar Queen AI: mahkota garis emas di lingkaran tinta.
 */
export function LogoMark({ size = 32, onDark = false }: { size?: number; onDark?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" style={{ flex: "none" }}>
      <rect width="40" height="40" rx="10" fill={onDark ? "#1F1F23" : "#141416"} />
      {onDark && <rect x="0.5" y="0.5" width="39" height="39" rx="9.5" fill="none" stroke="#34343A" />}
      <circle cx="19" cy="19" r="9.2" fill="none" stroke="#F4F1EA" strokeWidth="3.3" />
      <path d="M23.6 23.6 29.6 29.6" stroke="#C9A24D" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M19 12.6 20.4 15.4 19 16.6 17.6 15.4Z" fill="#C9A24D" />
    </svg>
  );
}

export function Logo({ onDark = false, sub }: { onDark?: boolean; sub?: string }) {
  return (
    <div className="row" style={{ gap: 10 }}>
      <LogoMark onDark={onDark} />
      <div className="wordmark" style={{ color: onDark ? "#F4F1EA" : "var(--ink-950)" }}>
        QDAI
        {sub && <small>{sub}</small>}
      </div>
    </div>
  );
}

export function QueenAvatar({ size = 32, ring = false }: { size?: number; ring?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ flex: "none" }}>
      <circle cx="16" cy="16" r="16" fill="#18181B" />
      {ring && <circle cx="16" cy="16" r="15.25" fill="none" stroke="#C9A24D" strokeOpacity="0.55" strokeWidth="1.5" />}
      <path d="M9.2 20.2 8.4 11.6l4.3 3.7L16 9.6l3.3 5.7 4.3-3.7-.8 8.6Z" fill="none" stroke="#C9A24D" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M9.6 23h12.8" stroke="#C9A24D" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
