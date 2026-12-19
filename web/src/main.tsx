import "@fontsource-variable/plus-jakarta-sans";
import "./styles.css";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import type { Module } from "../../shared/access.ts";
import { LogoMark } from "./components/Brand.tsx";
import { Shell } from "./components/Shell.tsx";
import { Empty, ToastProvider } from "./components/ui.tsx";
import { AuthProvider, useAuth } from "./lib/auth.tsx";
import { KantorPage } from "./office/Kantor.tsx";
import { BerandaPage } from "./pages/Beranda.tsx";
import { LoginPage, SetupPage } from "./pages/Login.tsx";
import { OtomasiPage } from "./pages/Otomasi.tsx";
import { PelangganPage } from "./pages/Pelanggan.tsx";
import { PembelianPage } from "./pages/Pembelian.tsx";
import { PenggunaPage } from "./pages/Pengguna.tsx";
import { PengaturanPage } from "./pages/Pengaturan.tsx";
import { PenjualanPage } from "./pages/Penjualan.tsx";
import { PersetujuanPage } from "./pages/Persetujuan.tsx";
import { ProduksiPage } from "./pages/Produksi.tsx";
import { QueenPage } from "./pages/Queen.tsx";
import { StokPage } from "./pages/Stok.tsx";
import { TagihanPage } from "./pages/Tagihan.tsx";
import { WhatsAppPage } from "./pages/WhatsApp.tsx";

function Guard({ m, children }: { m: Module; children: ReactNode }) {
  const { can } = useAuth();
  if (!can(m)) return <Empty title="Menu ini bukan untuk peran Anda">Minta owner mengubah peran Anda bila perlu akses.</Empty>;
  return <>{children}</>;
}

function App() {
  const { state } = useAuth();
  if (state.status === "loading") {
    return (
      <div style={{ display: "grid", placeItems: "center", height: "100dvh" }}>
        <div className="row" style={{ gap: 12, color: "var(--text-3)" }}>
          <LogoMark size={36} />
          <span className="spinner" />
        </div>
      </div>
    );
  }
  if (state.status === "setup") return <SetupPage />;
  if (state.status === "guest") return <LoginPage />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<BerandaPage />} />
        <Route path="queen" element={<QueenPage />} />
        <Route path="kantor" element={<KantorPage />} />
        <Route path="persetujuan" element={<PersetujuanPage />} />
        <Route path="stok" element={<Guard m="stok"><StokPage /></Guard>} />
        <Route path="pembelian" element={<Guard m="pembelian"><PembelianPage /></Guard>} />
        <Route path="produksi" element={<Guard m="produksi"><ProduksiPage /></Guard>} />
        <Route path="penjualan" element={<Guard m="penjualan"><PenjualanPage /></Guard>} />
        <Route path="pelanggan" element={<Guard m="pelanggan"><PelangganPage /></Guard>} />
        <Route path="whatsapp" element={<Guard m="whatsapp"><WhatsAppPage /></Guard>} />
        <Route path="tagihan" element={<Guard m="tagihan"><TagihanPage /></Guard>} />
        <Route path="otomasi" element={<Guard m="otomasi"><OtomasiPage /></Guard>} />
        <Route path="pengguna" element={<Guard m="pengguna"><PenggunaPage /></Guard>} />
        <Route path="pengaturan" element={<PengaturanPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
