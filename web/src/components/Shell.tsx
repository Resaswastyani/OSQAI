import {
  Boxes,
  Building2,
  Crown,
  Factory,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingCart,
  UserCog,
  Users,
  Wallet,
  Workflow,
} from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { ROLE_LABEL, type Module } from "../../../shared/access.ts";
import { useAuth, useMe } from "../lib/auth.tsx";
import { dateLong, time } from "../lib/format.ts";
import { useApi, useNow } from "../lib/hooks.ts";
import type { Approval } from "../lib/types.ts";
import { LogoMark, Logo } from "./Brand.tsx";
import { Avatar, Modal } from "./ui.tsx";

type NavItem = { to: string; label: string; icon: ComponentType; module: Module | null };

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Utama",
    items: [
      { to: "/", label: "Beranda", icon: LayoutDashboard, module: "beranda" },
      { to: "/queen", label: "Queen AI", icon: Crown, module: "queen" },
      { to: "/kantor", label: "Kantor", icon: Building2, module: "kantor" },
      { to: "/persetujuan", label: "Persetujuan", icon: ShieldCheck, module: "persetujuan" },
    ],
  },
  {
    group: "Operasional",
    items: [
      { to: "/stok", label: "Stok", icon: Boxes, module: "stok" },
      { to: "/pembelian", label: "Pembelian", icon: ShoppingCart, module: "pembelian" },
      { to: "/produksi", label: "Produksi", icon: Factory, module: "produksi" },
    ],
  },
  {
    group: "Penjualan & CRM",
    items: [
      { to: "/penjualan", label: "Penjualan", icon: Receipt, module: "penjualan" },
      { to: "/pelanggan", label: "Pelanggan", icon: Users, module: "pelanggan" },
      { to: "/whatsapp", label: "WhatsApp", icon: MessageCircle, module: "whatsapp" },
      { to: "/tagihan", label: "Tagihan", icon: Wallet, module: "tagihan" },
    ],
  },
  {
    group: "Sistem",
    items: [
      { to: "/otomasi", label: "Otomasi & Log", icon: Workflow, module: "otomasi" },
      { to: "/pengguna", label: "Pengguna", icon: UserCog, module: "pengguna" },
      { to: "/pengaturan", label: "Pengaturan", icon: Settings, module: null },
    ],
  },
];

const ALL = NAV.flatMap((g) => g.items);

function titleFor(path: string): string {
  const hit = ALL.filter((i) => (i.to === "/" ? path === "/" : path.startsWith(i.to))).at(-1);
  return hit?.label ?? "QDAI";
}

export function Shell() {
  const me = useMe();
  const { can, logout, company } = useAuth();
  const loc = useLocation();
  const now = useNow(30_000);
  const [more, setMore] = useState(false);
  const pending = useApi<Approval[]>("/approvals", { pollMs: 30_000 });
  const pendingCount = pending.data?.length ?? 0;

  useEffect(() => {
    setMore(false);
    pending.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.pathname]);

  const visible = NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.module === null || can(i.module)) })).filter((g) => g.items.length);
  const title = titleFor(loc.pathname);
  const flush = loc.pathname.startsWith("/queen") || loc.pathname.startsWith("/kantor");

  useEffect(() => {
    document.title = `${title} · QDAI`;
  }, [title]);

  const bottom: NavItem[] = [ALL[0]!, ALL[1]!, ALL[2]!, ALL[3]!];
  const moreItems = visible.flatMap((g) => g.items).filter((i) => !bottom.includes(i));

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <LogoMark onDark size={30} />
          <div className="wordmark">
            QDAI
            <small>{company}</small>
          </div>
        </div>
        <nav className="nav" aria-label="Menu utama">
          {visible.map((g) => (
            <div className="nav-group" key={g.group}>
              <div className="nav-label">{g.group}</div>
              {g.items.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.to === "/"} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`} title={i.label}>
                  <i.icon />
                  <span>{i.label}</span>
                  {i.to === "/persetujuan" && pendingCount > 0 && <b className="count">{pendingCount}</b>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-user">
          <Avatar name={me.name} />
          <div className="who">
            <b>{me.name}</b>
            <span>{ROLE_LABEL[me.role]}</span>
          </div>
          <button className="icon-btn logout" onClick={logout} title="Keluar" aria-label="Keluar">
            <LogOut />
          </button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-mobile-brand">
            <LogoMark onDark size={28} />
            <b style={{ fontSize: 15 }}>{title}</b>
          </div>
          <div className="crumb">{title}</div>
          <div className="spacer" />
          <div className="clock num">
            {dateLong(now)} · {time(now)} WIB
          </div>
        </header>

        <main className={`content ${flush ? "flush" : ""}`}>
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Menu ponsel">
        {bottom.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === "/"} className={({ isActive }) => (isActive ? "active" : "")}>
            <i.icon />
            {i.label === "Persetujuan" ? "Setujui" : i.label}
            {i.to === "/persetujuan" && pendingCount > 0 && <b className="dot">{pendingCount}</b>}
          </NavLink>
        ))}
        <button className={moreItems.some((i) => loc.pathname.startsWith(i.to)) ? "active" : ""} onClick={() => setMore(true)}>
          <Menu />
          Lainnya
        </button>
      </nav>

      {more && (
        <div className="more-sheet">
          <Modal title={<Logo sub={company} />} onClose={() => setMore(false)}>
            <div className="sheet-list">
              {moreItems.map((i) => (
                <NavLink key={i.to} to={i.to} className={({ isActive }) => (isActive ? "active" : "")}>
                  <i.icon />
                  {i.label}
                </NavLink>
              ))}
            </div>
            <div className="row between" style={{ padding: "12px 0 16px", borderTop: "1px solid var(--line)", marginTop: 8 }}>
              <div className="row">
                <Avatar name={me.name} />
                <div>
                  <b style={{ display: "block", fontSize: 13.5 }}>{me.name}</b>
                  <span className="subtle" style={{ fontSize: 12 }}>
                    {ROLE_LABEL[me.role]}
                  </span>
                </div>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={logout}>
                <LogOut /> Keluar
              </button>
            </div>
          </Modal>
        </div>
      )}
    </div>
  );
}
