import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider, useApp } from './context/AppContext';
import { PublicLayout } from './components/layout/PublicLayout';
import { LoadingSkeleton, ToastContainer } from './components/ui/SharedUI';
import { UpdateAvailableBanner } from './components/ui/UpdateAvailableBanner';
import type { RoleName } from './shared/types';
import { hasAnyAdminPermission } from './shared/permissions';
import { isDomTamperingError, isStaleModuleError, reloadOnceForStaleModules } from './lib/staleModule';

// Produksi: chunk lama sudah diganti deploy baru → Vite memancarkan event ini saat preload gagal.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadOnceForStaleModules()) event.preventDefault();
  });
}

const HomePage = lazy(() => import('./pages/public/HomePage').then((m) => ({ default: m.HomePage })));
const ProfilePage = lazy(() => import('./pages/public/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const ProductsPage = lazy(() => import('./pages/public/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const CareerPage = lazy(() => import('./pages/public/InfoPages').then((m) => ({ default: m.CareerPage })));
const CheckProgressPage = lazy(() => import('./pages/public/InfoPages').then((m) => ({ default: m.CheckProgressPage })));
const ContactPage = lazy(() => import('./pages/public/InfoPages').then((m) => ({ default: m.ContactPage })));
const FaqPage = lazy(() => import('./pages/public/InfoPages').then((m) => ({ default: m.FaqPage })));
const LocationPage = lazy(() => import('./pages/public/InfoPages').then((m) => ({ default: m.LocationPage })));
const NewsPage = lazy(() => import('./pages/public/InfoPages').then((m) => ({ default: m.NewsPage })));
const LoginPage = lazy(() => import('./pages/public/LoginPage').then((m) => ({ default: m.LoginPage })));
const CustomerRegistrationPage = lazy(() => import('./pages/public/CustomerRegistrationPage').then((m) => ({ default: m.CustomerRegistrationPage })));
const KonsumenPortal = lazy(() => import('./pages/konsumen/KonsumenPortal').then((m) => ({ default: m.KonsumenPortal })));
const PegawaiPortal = lazy(() => import('./pages/pegawai/PegawaiPortal').then((m) => ({ default: m.PegawaiPortal })));
const AdminPortal = lazy(() => import('./pages/admin/AdminPortal').then((m) => ({ default: m.AdminPortal })));

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string; reloading: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', reloading: false };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error) {
    // File aplikasi usang (React ganda / modul gagal dimuat): pulihkan dengan muat ulang otomatis sekali.
    if (isStaleModuleError(error.message) && reloadOnceForStaleModules()) {
      this.setState({ reloading: true });
    }
  }

  render() {
    if (this.state.hasError) {
      const stale = isStaleModuleError(this.state.message);
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-canvas">
          <div className="max-w-md w-full bg-surface rounded-2xl border border-line p-8 text-center shadow-card">
            <h1 className="font-display text-xl font-bold text-ink">
              {this.state.reloading ? 'Memperbarui aplikasi…' : 'Terjadi Gangguan Tampilan'}
            </h1>
            <p className="mt-2 text-sm text-ink-soft">
              {stale
                ? 'Versi aplikasi di browser ini sudah usang. Halaman perlu dimuat ulang untuk memakai versi terbaru.'
                : this.state.message}
            </p>
            {!this.state.reloading && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-5 px-5 py-2 rounded-lg bg-brand text-white text-sm font-semibold"
              >
                Muat Ulang Halaman
              </button>
            )}
            {stale && !this.state.reloading && (
              <p className="mt-3 text-xs text-ink-muted">Bila masih muncul, tekan Ctrl+Shift+R. Detail: {this.state.message}</p>
            )}
            {isDomTamperingError(this.state.message) && (
              <p className="mt-3 text-xs text-ink-muted">
                Tampilan diubah oleh fitur terjemahan atau ekstensi browser. Matikan terjemahan otomatis
                (ikon terjemahan di bilah alamat → "Jangan pernah terjemahkan situs ini") atau nonaktifkan ekstensi, lalu muat ulang.
              </p>
            )}
            {!this.state.reloading && (
              <button
                type="button"
                onClick={async () => {
                  // Sesi/penyimpanan lama di browser ini bisa bentrok (mis. login beberapa peran di banyak tab).
                  try {
                    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
                  } catch {
                    // tetap lanjut membersihkan sisi browser
                  }
                  try {
                    window.sessionStorage.clear();
                  } catch {
                    // mode privat: abaikan
                  }
                  window.location.replace('/login');
                }}
                className="mt-3 block w-full text-xs font-semibold text-brand underline"
              >
                Keluar &amp; Bersihkan Sesi Browser
              </button>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function RequireRole({
  allowed,
  requireAdminPermission = false,
  children,
}: {
  allowed: RoleName[];
  /** Pegawai hanya boleh masuk bila Admin memberinya minimal satu izin Admin. */
  requireAdminPermission?: boolean;
  children: React.ReactNode;
}) {
  const { authUser, authPermissions, loadingAuth } = useApp();

  if (loadingAuth) {
    return (
      <div className="max-w-4xl mx-auto p-8">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  if (!authUser) {
    return <Navigate to="/login" replace />;
  }

  if (!allowed.includes(authUser.role) || (requireAdminPermission && authUser.role === 'PEGAWAI' && !hasAnyAdminPermission(authPermissions))) {
    const fallback =
      authUser.role === 'ADMIN'
        ? '/admin/dashboard'
        : authUser.role === 'PEGAWAI'
          ? '/pegawai/dashboard'
          : '/konsumen/dashboard';
    return <Navigate to={fallback} replace />;
  }

  return <>{children}</>;
}

function AppRoutes() {
  const { toasts, dismissToast } = useApp();

  return (
    <>
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <UpdateAvailableBanner />
      <Suspense fallback={<div className="max-w-4xl mx-auto p-8"><LoadingSkeleton rows={5} /></div>}>
        <Routes>
        {/* Public Pages */}
        <Route path="/" element={<PublicLayout><HomePage /></PublicLayout>} />
        <Route path="/profile" element={<PublicLayout><ProfilePage /></PublicLayout>} />
        <Route path="/produk" element={<PublicLayout><ProductsPage /></PublicLayout>} />
        <Route path="/produk/:slug" element={<PublicLayout><ProductsPage /></PublicLayout>} />
        <Route path="/lokasi" element={<PublicLayout><LocationPage /></PublicLayout>} />
        <Route path="/berita" element={<PublicLayout><NewsPage /></PublicLayout>} />
        <Route path="/berita/:slug" element={<PublicLayout><NewsPage /></PublicLayout>} />
        <Route path="/faq" element={<PublicLayout><FaqPage /></PublicLayout>} />
        <Route path="/kontak" element={<PublicLayout><ContactPage /></PublicLayout>} />
        <Route path="/karier" element={<PublicLayout><CareerPage /></PublicLayout>} />
        <Route path="/cek-progres" element={<PublicLayout><CheckProgressPage /></PublicLayout>} />
        <Route path="/login" element={<PublicLayout><LoginPage /></PublicLayout>} />
        <Route path="/daftar-konsumen" element={<PublicLayout><CustomerRegistrationPage /></PublicLayout>} />

        {/* Konsumen Portal */}
        <Route
          path="/konsumen/*"
          element={
            <RequireRole allowed={['KONSUMEN', 'ADMIN']}>
              <KonsumenPortal />
            </RequireRole>
          }
        />

        {/* Pegawai Portal */}
        <Route
          path="/pegawai/*"
          element={
            <RequireRole allowed={['PEGAWAI', 'ADMIN']}>
              <PegawaiPortal />
            </RequireRole>
          }
        />

        {/* Admin Portal */}
        <Route
          path="/admin/*"
          element={
            <RequireRole allowed={['ADMIN', 'PEGAWAI']} requireAdminPermission>
              <AdminPortal />
            </RequireRole>
          }
        />

        <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <BrowserRouter>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
