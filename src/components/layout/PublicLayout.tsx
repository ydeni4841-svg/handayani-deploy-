import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ArrowRight, Mail, MapPin, Menu, MessageCircle, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { buildWhatsappFallbackUrl, getDefaultWhatsappNumber } from '../../shared/domain';
import { DEFAULT_PUBLIC_NAVIGATION } from '../../shared/public-content';
import { CompanyLogo } from '../ui/SharedUI';
import { IconButton, buttonClass, cn } from '../ui/primitives';
import { ThemeSegmented, ThemeToggle } from '../ui/ThemeToggle';

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const { publicData, authUser } = useApp();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const settings = publicData.websiteSettings;
  const navigation = settings?.publicNavigation ?? DEFAULT_PUBLIC_NAVIGATION;
  const visibleNavigation = navigation.filter((item) => item.visible);
  const companyName = settings?.companyName || 'PT Handayani Citra Khatulistiwa';
  const waHref = buildWhatsappFallbackUrl(
    settings?.whatsappNumber || getDefaultWhatsappNumber(),
    `Halo Marketing ${companyName}, saya ingin berkonsultasi mengenai unit perumahan.`
  );
  const dashboardHref =
    authUser?.role === 'ADMIN' ? '/admin/dashboard' : authUser?.role === 'PEGAWAI' ? '/pegawai/dashboard' : authUser?.role === 'KONSUMEN' ? '/konsumen/dashboard' : '/login';
  const primaryCtaLabel = authUser ? settings?.dashboardButtonLabel || 'Dashboard' : settings?.loginButtonLabel || 'Masuk';

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Menu mobile tertutup setiap pindah halaman; gulir halaman dikunci selama menu terbuka.
  useEffect(() => setMobileOpen(false), [location.pathname]);
  useEffect(() => {
    if (!mobileOpen) return;
    const original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = original;
    };
  }, [mobileOpen]);

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'relative whitespace-nowrap px-1 py-2 text-sm font-medium transition-colors',
      "after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:rounded-full after:transition-colors after:content-['']",
      isActive ? 'text-brand-fg after:bg-accent' : 'text-ink-soft hover:text-ink after:bg-transparent'
    );

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <a href="#konten" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[80] focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:shadow-pop">
        Lewati ke konten
      </a>
      <header
        className={cn(
          'sticky top-0 z-40 border-b transition-[background-color,border-color,box-shadow] duration-200',
          scrolled || mobileOpen ? 'border-line bg-surface/90 shadow-card backdrop-blur-md' : 'border-transparent bg-surface/70 backdrop-blur'
        )}
      >
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
          <Link to="/" className="min-w-0 shrink" aria-label={`${companyName} — beranda`}>
            <CompanyLogo companyName={companyName} logoMode={settings?.logoMode} logoUrl={settings?.logoUrl} />
          </Link>

          <nav className="hidden items-center gap-6 lg:flex" aria-label="Navigasi utama">
            {visibleNavigation.map((item) => (
              <NavLink key={item.id} to={item.href} end={item.href === '/'} className={navLinkClass}>
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <ThemeToggle className="hidden lg:block" />
            <span className="hidden sm:block">
              <Link to={dashboardHref} className={buttonClass('primary', 'md')}>
                {primaryCtaLabel}
              </Link>
            </span>
            <IconButton
              label={mobileOpen ? 'Tutup menu' : 'Buka menu'}
              icon={mobileOpen ? X : Menu}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((open) => !open)}
              className="-mr-2 lg:hidden"
            />
          </div>
        </div>
      </header>

      {mobileOpen && (
        <div className="fixed inset-x-0 bottom-0 top-16 z-30 overflow-y-auto bg-surface animate-fade-in lg:hidden">
          <nav className="mx-auto flex max-w-7xl flex-col px-4 py-4 sm:px-6" aria-label="Navigasi mobile">
            {visibleNavigation.map((item) => (
              <NavLink
                key={item.id}
                to={item.href}
                end={item.href === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex h-12 items-center justify-between rounded-lg px-3 text-base font-medium',
                    isActive ? 'bg-brand-soft text-brand-fg' : 'text-ink hover:bg-canvas'
                  )
                }
              >
                {item.label}
                <ArrowRight className="h-4 w-4 text-ink-muted" aria-hidden="true" />
              </NavLink>
            ))}
            <div className="mt-4 border-t border-line pt-4">
              <p className="mb-2 px-1 text-xs font-medium text-ink-muted">Mode tampilan</p>
              <ThemeSegmented />
            </div>
            <div className="mt-4 grid gap-2 border-t border-line pt-4">
              <Link to={dashboardHref} className={buttonClass('primary', 'lg', 'w-full')}>
                {primaryCtaLabel}
              </Link>
              <a href={waHref} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'lg', 'w-full')}>
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                Konsultasi via WhatsApp
              </a>
            </div>
          </nav>
        </div>
      )}

      <main id="konten" className="flex-1">{children}</main>

      <footer className="bg-brand-strong text-white/70">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
            <div className="space-y-4 md:col-span-5">
              <CompanyLogo companyName={companyName} logoMode={settings?.logoMode} logoUrl={settings?.logoUrl} dark />
              <p className="max-w-sm text-sm leading-relaxed">
                {settings?.slogan || 'Membangun Hunian Bernilai, Mewujudkan Masa Depan Keluarga'}
              </p>
              <div className="space-y-2 text-sm">
                {settings?.officeAddress && (
                  <p className="flex items-start gap-2">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                    <span>{settings.officeAddress}</span>
                  </p>
                )}
                <p className="flex items-center gap-2">
                  <Mail className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  <a href={`mailto:${settings?.email || 'info@handayanicitra.co.id'}`} className="hover:text-white">
                    {settings?.email || 'info@handayanicitra.co.id'}
                  </a>
                </p>
              </div>
            </div>
            <div className="md:col-span-3">
              <h2 className="mb-4 font-display text-sm font-semibold text-white">{settings?.footerNavigationTitle || 'Navigasi'}</h2>
              <ul className="space-y-2.5 text-sm">
                {visibleNavigation.map((item) => (
                  <li key={`footer-${item.id}`}>
                    <Link to={item.href} className="transition-colors hover:text-white">{item.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
            <div className="md:col-span-4">
              <h2 className="mb-4 font-display text-sm font-semibold text-white">{settings?.footerServicesTitle || 'Layanan Konsumen'}</h2>
              <ul className="space-y-2.5 text-sm">
                <li><Link to="/cek-progres" className="transition-colors hover:text-white">Cek progres pengajuan</Link></li>
                <li><Link to="/faq" className="transition-colors hover:text-white">Pertanyaan umum (FAQ)</Link></li>
                <li><Link to="/kontak" className="transition-colors hover:text-white">Hubungi kami</Link></li>
                <li><Link to="/daftar-konsumen" className="transition-colors hover:text-white">Daftar akun konsumen</Link></li>
                <li><Link to="/login" className="transition-colors hover:text-white">Masuk portal</Link></li>
              </ul>
              <a href={waHref} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex items-center gap-2 rounded-lg bg-white/10 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/15">
                <MessageCircle className="h-4 w-4 text-accent" aria-hidden="true" />
                {settings?.footerWhatsappLabel || 'WhatsApp Marketing'}
              </a>
            </div>
          </div>
          <div className="mt-12 flex flex-col gap-2 border-t border-white/10 pt-6 text-xs text-white/50 sm:flex-row sm:items-center sm:justify-between">
            <p>{settings?.footerNote || `© ${new Date().getFullYear()} ${companyName}. Seluruh hak dilindungi.`}</p>
            <p>Hunian terencana · KPR transparan · Layanan terintegrasi</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
