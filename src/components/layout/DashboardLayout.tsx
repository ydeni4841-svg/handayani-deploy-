import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, ChevronsLeft, ChevronsRight, ExternalLink, LogOut, Menu, MoreHorizontal, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { CompanyLogo, UserAvatar } from '../ui/SharedUI';
import { IconButton, cn } from '../ui/primitives';
import type { NotificationItem } from '../../shared/types';

export interface SidebarNavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Judul kelompok menu (opsional). Item dengan grup sama ditampilkan berurutan di bawah judulnya. */
  group?: string;
  /** Jumlah/penanda kecil di samping menu (mis. dokumen menunggu). */
  badge?: number;
  /** Label ringkas untuk navigasi bawah di ponsel (default: kata pertama label). */
  shortLabel?: string;
  /** Submenu: id menu induk. Ditampilkan menjorok di bawah induknya. */
  parentId?: string;
}

const ROLE_LABELS: Record<string, string> = { ADMIN: 'Administrator', PEGAWAI: 'Pegawai', KONSUMEN: 'Konsumen' };
const COLLAPSE_KEY = 'hck.sidebar.collapsed';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Menutup popover saat klik di luar atau menekan Escape. */
function useDismiss<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  return ref;
}

export function DashboardLayout({
  portalTitle,
  items,
  activeSection,
  onSelectSection,
  notifications = [],
  onReloadNotifications,
  notificationSection,
  mobilePrimaryIds,
  children,
}: {
  portalTitle: string;
  items: SidebarNavItem[];
  activeSection: string;
  onSelectSection: (id: string) => void;
  notifications?: NotificationItem[];
  onReloadNotifications?: () => Promise<void>;
  notificationSection?: string;
  /** Menu yang tampil di navigasi bawah (mobile). Default: 4 menu pertama. */
  mobilePrimaryIds?: string[];
  children: React.ReactNode;
}) {
  const { authUser, publicData, logout, addToast } = useApp();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  // Tooltip nama menu saat sidebar ciut. Dirender sebagai elemen `fixed` di luar area scroll nav:
  // tooltip absolut di dalam nav membuat nav bisa digeser kiri/kanan (overflow-y-auto memaksa
  // overflow-x ikut auto) dan tooltip-nya sendiri terpotong.
  const [navTip, setNavTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const notificationsRef = useDismiss<HTMLDivElement>(notificationsOpen, () => setNotificationsOpen(false));
  const profileRef = useDismiss<HTMLDivElement>(profileOpen, () => setProfileOpen(false));

  const settings = publicData.websiteSettings;
  const companyName = settings?.companyName || 'PT Handayani Citra Khatulistiwa';
  const activeItem = items.find((item) => item.id === activeSection);
  const unreadCount = notifications.filter((notification) => !notification.isRead).length;

  const groups = useMemo(() => {
    const result: Array<{ title?: string; items: SidebarNavItem[] }> = [];
    for (const item of items) {
      const last = result[result.length - 1];
      if (last && last.title === item.group) last.items.push(item);
      else result.push({ title: item.group, items: [item] });
    }
    return result;
  }, [items]);

  const mobilePrimary = useMemo(() => {
    const ids = mobilePrimaryIds ?? items.slice(0, 4).map((item) => item.id);
    return ids
      .map((id) => items.find((item) => item.id === id))
      .filter((item): item is SidebarNavItem => Boolean(item))
      .slice(0, 4);
  }, [items, mobilePrimaryIds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      // penyimpanan lokal tidak tersedia (mode privat): abaikan
    }
    navTipAnchor.current = null;
    setNavTip(null);
  }, [collapsed]);

  // Menu yang sedang ditunjuk/difokus; dipakai untuk memosisikan ulang tooltip saat nav digulir.
  const navTipAnchor = useRef<{ label: string; element: HTMLElement } | null>(null);

  const positionNavTip = () => {
    const anchor = navTipAnchor.current;
    if (!anchor || !anchor.element.isConnected) {
      setNavTip(null);
      return;
    }
    const rect = anchor.element.getBoundingClientRect();
    const nav = anchor.element.closest('nav')?.getBoundingClientRect();
    const centerY = rect.top + rect.height / 2;
    // Menu sudah keluar dari area nav yang terlihat → sembunyikan tooltip.
    if (nav && (centerY < nav.top || centerY > nav.bottom)) {
      setNavTip(null);
      return;
    }
    const sidebarRight = anchor.element.closest('aside')?.getBoundingClientRect().right ?? rect.right;
    setNavTip({ label: anchor.label, top: centerY, left: sidebarRight + 8 });
  };

  const showNavTip = (label: string, element: HTMLElement) => {
    navTipAnchor.current = { label, element };
    positionNavTip();
  };

  const hideNavTip = () => {
    navTipAnchor.current = null;
    setNavTip(null);
  };

  useEffect(() => {
    if (!drawerOpen) return;
    const original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = original;
      document.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen]);

  const select = (id: string) => {
    onSelectSection(id);
    setDrawerOpen(false);
    window.scrollTo({ top: 0 });
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleMarkNotificationRead = async (notificationId?: string) => {
    try {
      const response = await fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(notificationId ? { notificationId } : {}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Gagal memperbarui notifikasi.');
      await onReloadNotifications?.();
    } catch (error) {
      addToast('error', error instanceof Error ? error.message : 'Gagal memperbarui notifikasi.');
    }
  };

  const renderNav = (isCollapsed: boolean) => (
    <nav
      className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-3"
      aria-label="Menu dashboard"
      onScroll={isCollapsed ? positionNavTip : undefined}
    >
      {groups.map((group, groupIndex) => (
        <div key={`${group.title || 'group'}-${groupIndex}`} className={cn(groupIndex > 0 && 'mt-5')}>
          {group.title && !isCollapsed && (
            <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted/80">{group.title}</p>
          )}
          {isCollapsed && groupIndex > 0 && <div className="mx-3 mb-3 border-t border-line" />}
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = item.id === activeSection;
              return (
                <li key={item.id} className="group/nav relative">
                  <button
                    type="button"
                    onClick={() => select(item.id)}
                    aria-current={active ? 'page' : undefined}
                    aria-label={isCollapsed ? item.label : undefined}
                    onMouseEnter={isCollapsed ? (event) => showNavTip(item.label, event.currentTarget) : undefined}
                    onMouseLeave={isCollapsed ? hideNavTip : undefined}
                    onFocus={isCollapsed ? (event) => showNavTip(item.label, event.currentTarget) : undefined}
                    onBlur={isCollapsed ? hideNavTip : undefined}
                    className={cn(
                      'relative flex w-full items-center gap-3 rounded-lg text-left text-sm font-medium transition-colors',
                      isCollapsed ? 'h-10 justify-center' : item.parentId ? 'h-8 pl-9 pr-3 text-[13px]' : 'h-9 px-3',
                      active ? 'bg-brand-soft text-brand-fg' : 'text-ink-soft hover:bg-canvas hover:text-ink'
                    )}
                  >
                    {active && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-accent" aria-hidden="true" />}
                    <Icon className={cn(item.parentId && !isCollapsed ? 'h-4 w-4' : 'h-[18px] w-[18px]', 'shrink-0', active ? 'text-brand-fg' : 'text-ink-muted group-hover/nav:text-ink-soft')} aria-hidden="true" />
                    {!isCollapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
                    {!isCollapsed && typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="rounded-full bg-brand px-1.5 text-[11px] font-semibold tabular-nums text-white">{item.badge > 99 ? '99+' : item.badge}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      {/* Sidebar desktop */}
      <aside
        className={cn(
          'sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-200 lg:flex no-print',
          collapsed ? 'w-[72px]' : 'w-64'
        )}
      >
        <div className={cn('flex h-16 items-center border-b border-line', collapsed ? 'justify-center px-2' : 'px-5')}>
          <Link to="/" className="min-w-0" aria-label={`${companyName} — beranda`}>
            <CompanyLogo companyName="Handayani Citra" logoMode={settings?.logoMode} logoUrl={settings?.logoUrl} compact={collapsed} />
          </Link>
        </div>
        {!collapsed && (
          <div className="px-5 pt-4">
            <p className="text-eyebrow">{portalTitle}</p>
          </div>
        )}
        {renderNav(collapsed)}
        {/* Portal ke <body>: sidebar `sticky` membentuk stacking context sendiri, sehingga tooltip
            di dalamnya akan tertutup area konten walau z-index tinggi. */}
        {collapsed && navTip && createPortal(
          <span
            role="tooltip"
            style={{ top: navTip.top, left: navTip.left }}
            className="pointer-events-none fixed z-[100] -translate-y-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs font-medium text-surface shadow-pop animate-fade-in"
          >
            {navTip.label}
          </span>,
          document.body
        )}
        <div className={cn('border-t border-line p-3', collapsed && 'flex justify-center')}>
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? 'Lebarkan sidebar' : 'Ciutkan sidebar'}
            title={collapsed ? 'Lebarkan sidebar' : 'Ciutkan sidebar'}
            className={cn(
              'flex items-center gap-3 rounded-lg text-sm font-medium text-ink-muted hover:bg-canvas hover:text-ink',
              collapsed ? 'h-10 w-10 justify-center' : 'h-9 w-full px-3'
            )}
          >
            {collapsed ? <ChevronsRight className="h-[18px] w-[18px]" aria-hidden="true" /> : <ChevronsLeft className="h-[18px] w-[18px]" aria-hidden="true" />}
            {!collapsed && <span>Ciutkan menu</span>}
          </button>
        </div>
      </aside>

      {/* Drawer mobile */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu navigasi">
          <div className="absolute inset-0 bg-brand-strong/40 animate-fade-in" onClick={() => setDrawerOpen(false)} />
          <aside className="relative flex h-full w-[82vw] max-w-xs flex-col bg-surface shadow-pop animate-slide-in-left">
            <div className="flex h-16 items-center justify-between border-b border-line px-4">
              <CompanyLogo companyName="Handayani Citra" logoMode={settings?.logoMode} logoUrl={settings?.logoUrl} />
              <IconButton label="Tutup menu" icon={X} onClick={() => setDrawerOpen(false)} />
            </div>
            <div className="flex items-center gap-3 border-b border-line px-4 py-3">
              <UserAvatar src={authUser?.profilePhotoUrl} name={authUser?.name || 'Pengguna'} className="h-10 w-10 shrink-0" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">{authUser?.name}</p>
                <p className="text-xs text-ink-muted">{portalTitle}</p>
              </div>
            </div>
            {renderNav(false)}
            <div className="space-y-1 border-t border-line p-3">
              <Link to="/" className="flex h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-ink-soft hover:bg-canvas">
                <ExternalLink className="h-[18px] w-[18px] text-ink-muted" aria-hidden="true" /> Lihat website
              </Link>
              <button type="button" onClick={handleLogout} className="flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-danger hover:bg-danger-soft">
                <LogOut className="h-[18px] w-[18px]" aria-hidden="true" /> Keluar
              </button>
            </div>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur sm:px-6 no-print">
          <div className="flex min-w-0 items-center gap-2">
            <IconButton label="Buka menu navigasi" icon={Menu} onClick={() => setDrawerOpen(true)} className="-ml-2 lg:hidden" />
            <div className="min-w-0">
              <p className="hidden truncate text-xs text-ink-muted sm:block">
                {portalTitle}
                {activeItem?.group ? ` · ${activeItem.group}` : ''}
              </p>
              <p className="truncate font-display text-[15px] font-semibold text-ink sm:text-base">{activeItem?.label || 'Dashboard'}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="relative" ref={notificationsRef}>
              <button
                type="button"
                aria-label={`Notifikasi, ${unreadCount} belum dibaca`}
                aria-expanded={notificationsOpen}
                onClick={() => setNotificationsOpen((open) => !open)}
                className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg text-ink-soft hover:bg-canvas hover:text-ink"
              >
                <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute right-1.5 top-1.5 inline-flex min-h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white ring-2 ring-surface">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <div className="absolute right-0 top-full z-40 mt-2 w-[min(24rem,calc(100vw-2rem))] origin-top-right overflow-hidden rounded-xl border border-line bg-surface shadow-pop animate-scale-in">
                  <div className="flex items-center justify-between border-b border-line px-4 py-3">
                    <p className="text-sm font-semibold text-ink">Notifikasi</p>
                    <button
                      type="button"
                      disabled={unreadCount === 0}
                      onClick={() => void handleMarkNotificationRead()}
                      className="text-xs font-semibold text-brand-fg hover:underline disabled:opacity-40 disabled:no-underline"
                    >
                      Tandai semua dibaca
                    </button>
                  </div>
                  <div className="max-h-96 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="px-4 py-10 text-center text-sm text-ink-muted">Belum ada notifikasi.</p>
                    ) : (
                      notifications.slice(0, 10).map((notification) => (
                        <button
                          key={notification.id}
                          type="button"
                          onClick={async () => {
                            if (!notification.isRead) await handleMarkNotificationRead(notification.id);
                            select(notificationSection || activeSection);
                            setNotificationsOpen(false);
                          }}
                          className={cn('flex w-full gap-3 border-b border-line/70 px-4 py-3 text-left last:border-b-0 hover:bg-canvas', !notification.isRead && 'bg-brand-soft/60')}
                        >
                          <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', notification.isRead ? 'bg-transparent' : 'bg-brand')} aria-hidden="true" />
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-ink">{notification.title}</span>
                            <span className="mt-0.5 line-clamp-2 block text-xs text-ink-soft">{notification.message}</span>
                            <span className="mt-1 block text-[11px] text-ink-muted">{new Date(notification.createdAt).toLocaleString('id-ID')}</span>
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((open) => !open)}
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                aria-label="Menu akun"
                className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-canvas"
              >
                <UserAvatar src={authUser?.profilePhotoUrl} name={authUser?.name || 'Pengguna'} className="h-8 w-8" />
                <span className="hidden max-w-36 truncate text-sm font-medium text-ink md:block">{authUser?.name}</span>
              </button>
              {profileOpen && (
                <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-60 origin-top-right overflow-hidden rounded-xl border border-line bg-surface p-1.5 shadow-pop animate-scale-in">
                  <div className="px-3 py-2.5">
                    <p className="truncate text-sm font-semibold text-ink">{authUser?.name}</p>
                    <p className="truncate text-xs text-ink-muted">{authUser?.email}</p>
                    <p className="mt-1 text-xs font-medium text-accent-strong">{ROLE_LABELS[authUser?.role || ''] || portalTitle}</p>
                  </div>
                  <div className="my-1 border-t border-line" />
                  <Link role="menuitem" to="/" className="flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm text-ink-soft hover:bg-canvas hover:text-ink">
                    <ExternalLink className="h-4 w-4" aria-hidden="true" /> Lihat website
                  </Link>
                  <button role="menuitem" type="button" onClick={handleLogout} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-sm text-danger hover:bg-danger-soft">
                    <LogOut className="h-4 w-4" aria-hidden="true" /> Keluar
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main key={activeSection} className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-5 animate-fade-in sm:px-6 sm:pt-6 lg:px-8 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Navigasi bawah (mobile) */}
      <nav aria-label="Navigasi cepat" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden no-print">
        <ul className="grid grid-cols-5">
          {mobilePrimary.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeSection;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => select(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={cn('flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-medium', active ? 'text-brand-fg' : 'text-ink-muted')}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  <span className="max-w-full truncate px-1">{item.shortLabel || item.label.split(' ')[0]}</span>
                </button>
              </li>
            );
          })}
          <li>
            <button type="button" onClick={() => setDrawerOpen(true)} className="flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-medium text-ink-muted">
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              <span>Lainnya</span>
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
