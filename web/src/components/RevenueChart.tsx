import { useLayoutEffect, useRef, useState } from "react";
import { dateLong, dayMonth, rupiah, rupiahShort } from "../lib/format.ts";

/** Satu seri: omzet per hari. Kolom tipis (maks 24px), ujung atas membulat 4px, tooltip per kolom. */
export function RevenueChart({ data, height = 220 }: { data: { day: string; revenue: number }[]; height?: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hot, setHot] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const padL = 56;
  const padB = 26;
  const padT = 8;
  const plotW = width - padL;
  const plotH = height - padB - padT;
  const max = Math.max(...data.map((d) => d.revenue), 1);
  const step = niceStep(max / 3);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const band = plotW / data.length;
  const barW = Math.min(24, band * 0.62);
  const labelEvery = width < 480 ? 4 : data.length > 10 ? 2 : 1;
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const total = data.reduce((s, d) => s + d.revenue, 0);

  if (table) {
    return (
      <div>
        <div className="table-wrap" style={{ maxHeight: height + 10, overflowY: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Tanggal</th>
                <th className="r">Omzet</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.day}>
                  <td>{dateLong(d.day)}</td>
                  <td className="r num">{rupiah(d.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ChartToggle table onToggle={() => setTable(false)} total={total} />
      </div>
    );
  }

  return (
    <div>
      <div ref={wrap} className={`chart ${hot !== null ? "hovering" : ""}`} onMouseLeave={() => setHot(null)}>
        <svg height={height} role="img" aria-label={`Omzet ${data.length} hari terakhir, total ${rupiah(total)}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid-line" x1={padL} x2={width} y1={y(t)} y2={y(t)} />
              <text className="axis-text" x={padL - 10} y={y(t) + 4} textAnchor="end">
                {t === 0 ? "0" : rupiahShort(t).replace("Rp ", "")}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = padL + band * i + band / 2;
            const h = Math.max(0, y(0) - y(d.revenue));
            const r = Math.min(4, h, barW / 2);
            const x0 = cx - barW / 2;
            const yTop = y(0) - h;
            return (
              <g key={d.day}>
                {h > 0 && (
                  <path
                    className={`bar ${hot === i ? "hot" : ""}`}
                    d={`M${x0},${y(0)} V${yTop + r} Q${x0},${yTop} ${x0 + r},${yTop} H${x0 + barW - r} Q${x0 + barW},${yTop} ${x0 + barW},${yTop + r} V${y(0)} Z`}
                  />
                )}
                {(i % labelEvery === (data.length - 1) % labelEvery || i === data.length - 1) && (
                  <text className="axis-text" x={cx} y={height - 6} textAnchor="middle">
                    {dayMonth(d.day)}
                  </text>
                )}
                {/* area sentuh lebih lebar dari batang */}
                <rect
                  x={padL + band * i}
                  y={padT}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${dateLong(d.day)}: ${rupiah(d.revenue)}`}
                  onMouseEnter={() => setHot(i)}
                  onFocus={() => setHot(i)}
                  onBlur={() => setHot(null)}
                  style={{ outline: "none" }}
                />
              </g>
            );
          })}
        </svg>
        {hot !== null && data[hot] && (
          <div className="chart-tip" style={{ left: padL + band * hot + band / 2, top: Math.min(y(data[hot].revenue), y(0) - 4) }}>
            <span>{dateLong(data[hot].day)}</span>
            <b>{rupiah(data[hot].revenue)}</b>
          </div>
        )}
      </div>
      <ChartToggle onToggle={() => setTable(true)} total={total} />
    </div>
  );
}

function ChartToggle({ table, onToggle, total }: { table?: boolean; onToggle: () => void; total: number }) {
  return (
    <div className="row between" style={{ marginTop: 10, fontSize: 12.5 }}>
      <span className="subtle">
        Total periode: <b className="num" style={{ color: "var(--text)" }}>{rupiah(total)}</b>
      </span>
      <button className="btn btn-ghost btn-sm" onClick={onToggle}>
        {table ? "Lihat grafik" : "Lihat tabel"}
      </button>
    </div>
  );
}

function niceStep(raw: number): number {
  if (raw <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
