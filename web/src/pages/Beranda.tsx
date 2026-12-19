import { AlertTriangle, ArrowRight, Boxes, Crown, MessageCircle, Receipt, ShieldCheck, Wallet } from "lucide-react";
import { Link } from "react-router";
import { ROLE_LABEL } from "../../../shared/access.ts";
import { QueenAvatar } from "../components/Brand.tsx";
import { RevenueChart } from "../components/RevenueChart.tsx";
import { Card, Empty, ErrorNote, PageHead, Skeleton } from "../components/ui.tsx";
import { useMe } from "../lib/auth.tsx";
import { dateTime, greeting, number, relative, rupiah, time } from "../lib/format.ts";
import { useApi } from "../lib/hooks.ts";
import type { Dashboard } from "../lib/types.ts";

export function BerandaPage() {
  const me = useMe();
  const { data, error, loading, reload } = useApi<Dashboard>("/dashboard", { pollMs: 60_000 });

  return (
    <>
      <PageHead
        title={`${greeting()}, ${me.name.split(" ")[0]}`}
        desc={`${ROLE_LABEL[me.role]} · ringkasan hari ini`}
        actions={
          <Link to="/queen" className="btn btn-primary">
            <Crown /> Tanya Queen AI
          </Link>
        }
      />
      {error && <ErrorNote message={error} onRetry={reload} />}
      {loading && !data ? <DashSkeleton /> : data ? <DashBody d={data} /> : null}
    </>
  );
}

function DashSkeleton() {
  return (
    <div className="stack">
      <div className="grid kpis">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card kpi">
            <Skeleton h={13} w="50%" />
            <Skeleton h={26} w="70%" style={{ marginTop: 12 }} />
          </div>
        ))}
      </div>
      <div className="card" style={{ height: 300 }} />
    </div>
  );
}

function Kpi({ icon: Icon, label, value, foot }: { icon: typeof Wallet; label: string; value: string; foot?: string }) {
  return (
    <div className="card kpi">
      <div className="label">
        <Icon /> {label}
      </div>
      <div className="value" title={value}>
        {value}
      </div>
      {foot && <div className="foot">{foot}</div>}
    </div>
  );
}

function DashBody({ d }: { d: Dashboard }) {
  const todos: { icon: typeof Wallet; tone: string; title: string; meta: string; to: string }[] = [];
  for (const a of d.pending.slice(0, 4)) {
    todos.push({
      icon: ShieldCheck,
      tone: "gold",
      title: a.kind === "approve" ? "Persetujuan dengan PIN" : "Menunggu konfirmasi Anda",
      meta: `${a.summary.split("\n")[0]} · ${a.actor.name}`,
      to: "/persetujuan",
    });
  }
  for (const c of d.waiting ?? []) {
    todos.push({ icon: MessageCircle, tone: "red", title: `${c.name} menunggu admin`, meta: c.lastText ?? "", to: `/whatsapp?c=${c.customerId}` });
  }
  for (const r of d.receivables?.lewatJatuhTempo.slice(0, 3) ?? []) {
    todos.push({ icon: Wallet, tone: "red", title: `Tagihan ${r.invoice} lewat jatuh tempo`, meta: `${r.pelanggan} · ${rupiah(r.jumlah)}`, to: "/tagihan" });
  }
  if (d.lowStock?.length) {
    todos.push({
      icon: Boxes,
      tone: "blue",
      title: `${d.lowStock.length} produk di bawah stok minimum`,
      meta: d.lowStock
        .slice(0, 3)
        .map((p) => p.name)
        .join(", "),
      to: "/stok?low=1",
    });
  }

  return (
    <div className="stack">
      <div className="grid kpis">
        {d.sales7 && <Kpi icon={Receipt} label="Omzet 7 hari" value={rupiah(d.sales7.omzet)} foot={`${number(d.sales7.jumlahPesanan)} pesanan`} />}
        {d.receivables && (
          <Kpi
            icon={Wallet}
            label="Piutang berjalan"
            value={rupiah(d.receivables.totalBelumDibayar)}
            foot={`${d.receivables.lewatJatuhTempo.length} lewat jatuh tempo`}
          />
        )}
        {d.chats && (
          <Kpi icon={MessageCircle} label="WhatsApp hari ini" value={`${number(d.chats.pesanMasuk)} pesan`} foot={`${d.chats.balasanAi} dibalas Queen AI · ${d.chats.menungguAdmin} menunggu admin`} />
        )}
        {d.lowStock && <Kpi icon={Boxes} label="Stok menipis" value={`${d.lowStock.length} produk`} foot="di bawah batas minimum" />}
        {!d.sales7 && !d.chats && !d.lowStock && <Kpi icon={ShieldCheck} label="Persetujuan" value={`${d.pending.length} menunggu`} foot="untuk Anda" />}
      </div>

      <div className="grid two">
        {d.daily ? (
          <Card title="Omzet harian" hint="14 hari terakhir, tidak termasuk pesanan batal">
            <RevenueChart data={d.daily} />
          </Card>
        ) : (
          <QueenCard />
        )}

        <Card title="Perlu tindakan" hint={todos.length ? `${todos.length} hal` : undefined}>
          {todos.length === 0 ? (
            <Empty icon={<ShieldCheck />} title="Semua beres">
              Tidak ada persetujuan, chat, atau tagihan yang menunggu.
            </Empty>
          ) : (
            <div className="list">
              {todos.slice(0, 7).map((t, i) => (
                <Link to={t.to} key={i} className="list-item">
                  <span className={`list-icon ${t.tone}`}>
                    <t.icon />
                  </span>
                  <div className="grow">
                    <div className="title">{t.title}</div>
                    <div className="meta" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {t.meta}
                    </div>
                  </div>
                  <ArrowRight size={16} color="var(--text-3)" style={{ marginTop: 8 }} />
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>

      {(d.report || d.activity || d.sales30) && (
        <div className="grid two">
          {d.report ? (
            <Card
              title="Laporan pagi"
              hint={`${dateTime(d.report.createdAt)}${d.report.model ? ` · disusun ${d.report.model}` : " · ringkasan otomatis"}`}
              action={<QueenAvatar size={28} />}
            >
              <div className="report">{d.report.content}</div>
            </Card>
          ) : d.sales30 ? (
            <Card title="Produk terlaris" hint="30 hari terakhir">
              <TopProducts d={d} />
            </Card>
          ) : (
            <div />
          )}
          {d.activity ? (
            <Card title="Aktivitas terbaru" action={<Link to="/otomasi" className="btn btn-ghost btn-sm">Semua log</Link>}>
              <ActivityList items={d.activity} />
            </Card>
          ) : d.sales30 && d.report ? (
            <Card title="Produk terlaris" hint="30 hari terakhir">
              <TopProducts d={d} />
            </Card>
          ) : null}
        </div>
      )}
      {d.report && d.activity && d.sales30 && (
        <Card title="Produk terlaris" hint="30 hari terakhir">
          <TopProducts d={d} />
        </Card>
      )}
    </div>
  );
}

function QueenCard() {
  return (
    <Card>
      <div className="row" style={{ alignItems: "flex-start", gap: 14 }}>
        <QueenAvatar size={44} ring />
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 700 }}>Queen AI siap membantu</h2>
          <p className="muted" style={{ marginTop: 4 }}>
            Ketik atau ucapkan perintah sesuai pekerjaan Anda. Queen AI hanya memakai alat yang diizinkan untuk peran Anda, dan selalu minta konfirmasi sebelum mengirim apa pun keluar.
          </p>
          <Link to="/queen" className="btn btn-primary" style={{ marginTop: 14 }}>
            Mulai percakapan
          </Link>
        </div>
      </div>
    </Card>
  );
}

function TopProducts({ d }: { d: Dashboard }) {
  const rows = d.sales30?.produkTeratas ?? [];
  if (!rows.length) return <Empty title="Belum ada penjualan" />;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Produk</th>
          <th className="r">Terjual</th>
          <th className="r">Omzet</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.sku}>
            <td>
              <div className="primary">{p.name}</div>
              <div className="secondary mono">{p.sku}</div>
            </td>
            <td className="r num">{number(p.qty)}</td>
            <td className="r num">{rupiah(p.revenue)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ActivityList({ items }: { items: Dashboard["activity"] & {} }) {
  if (!items.length) return <Empty title="Belum ada aktivitas" />;
  return (
    <div className="list">
      {items.slice(0, 8).map((a) => {
        const who = a.detail?.oleh ?? (a.actor.startsWith("sistem") ? "Jadwal otomatis" : a.actor.startsWith("pelanggan") ? "Queen AI (WhatsApp)" : a.actorRole ? `Queen AI untuk ${ROLE_LABEL[a.actorRole]}` : a.actor);
        const tone = a.decision === "ditolak" || a.decision === "gagal" ? "red" : a.decision.startsWith("menunggu") ? "gold" : "";
        return (
          <div className="list-item" key={a.id}>
            <span className={`list-icon ${tone}`}>{tone === "red" ? <AlertTriangle /> : a.actor.startsWith("sistem") ? <Receipt /> : <Crown />}</span>
            <div className="grow">
              <div className="title">{a.detail?.label ?? a.action}</div>
              <div className="meta">
                {who} · {a.decision}
              </div>
            </div>
            <time className="meta num" title={dateTime(a.at)}>
              {relative(a.at) === "baru saja" ? time(a.at) : relative(a.at)}
            </time>
          </div>
        );
      })}
    </div>
  );
}
