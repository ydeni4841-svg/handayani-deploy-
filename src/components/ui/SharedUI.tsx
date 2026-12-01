import React, { useEffect, useState } from 'react';
import { AlertCircle, Building2, CheckCircle2, Info, Inbox, RefreshCw, X } from 'lucide-react';
import type { ToastMessage } from '../../context/AppContext';
import { Badge, Button, Modal, Skeleton, cn, type Tone } from './primitives';

/**
 * Komponen bersama lintas halaman (API dipertahankan agar pemakaian lama tetap berfungsi),
 * kini dibangun di atas primitif design system (src/components/ui/primitives.tsx).
 */

export function CompanyLogo({
  companyName = 'PT Handayani Citra Khatulistiwa',
  logoMode = 'ICON_TEXT',
  logoUrl,
  dark = false,
  textClassName,
  compact = false,
}: {
  companyName?: string;
  logoMode?: 'ICON_TEXT' | 'CUSTOM_URL';
  logoUrl?: string;
  dark?: boolean;
  /** Override warna teks nama perusahaan. */
  textClassName?: string;
  /** Hanya tanda logo (mis. sidebar yang diciutkan). */
  compact?: boolean;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2.5">
      {logoMode === 'CUSTOM_URL' && logoUrl ? (
        <img src={logoUrl} alt={compact ? companyName : ''} referrerPolicy="no-referrer" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
      ) : (
        <span
          aria-hidden={!compact}
          className={cn(
            'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
            dark ? 'bg-white/10 text-accent ring-1 ring-inset ring-white/15' : 'bg-brand text-accent'
          )}
        >
          <Building2 className="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
      )}
      {!compact && (
        <span className={cn('truncate font-display text-[15px] font-bold tracking-tight', textClassName || (dark ? 'text-white' : 'text-brand-fg'))}>
          {companyName}
        </span>
      )}
    </span>
  );
}

export function SafeImage({ src, alt, className = '', loading = 'lazy' }: { src?: string; alt: string; className?: string; loading?: 'lazy' | 'eager' }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);

  if (!src || failed) {
    return (
      <div role="img" aria-label={alt} className={cn('flex flex-col items-center justify-center gap-2 bg-brand-soft p-6 text-brand-muted', className)}>
        <Building2 className="h-8 w-8" aria-hidden="true" />
        <span className="text-center text-xs font-medium text-ink-muted">{alt}</span>
      </div>
    );
  }
  return <img src={src} alt={alt} loading={loading} decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={className} />;
}

export function UserAvatar({ src, name, className = 'h-10 w-10' }: { src?: string | null; name: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() || '').join('');

  if (src && !failed) {
    return (
      <img src={src} alt={`Foto profil ${name}`} referrerPolicy="no-referrer" onError={() => setFailed(true)} className={cn(className, 'rounded-full bg-canvas object-cover ring-1 ring-line')} />
    );
  }
  return (
    <span role="img" aria-label={`Foto profil ${name}`} className={cn(className, 'inline-flex items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-fg ring-1 ring-brand/10')}>
      {initials || '?'}
    </span>
  );
}

/** Label status: ikon + teks dalam badge lembut (warna bukan satu-satunya penanda). */
export function StatusLabel({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  return <Badge tone={tone}>{label}</Badge>;
}

export function ToastContainer({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss: (id: string) => void }) {
  if (!toasts.length) return null;
  return (
    // HP & tablet (< lg, ada tab bar bawah): notifikasi di ATAS, tepat di bawah header 4rem, agar tidak menutupi
    // tab bar maupun formulir yang baru muncul (mis. kolom kode verifikasi). Desktop: pojok kanan bawah.
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+4.5rem)] z-[70] flex flex-col items-center gap-2 px-4 lg:inset-x-auto lg:top-auto lg:bottom-4 lg:right-5 lg:items-end">
      {toasts.map((toast) => {
        const Icon = toast.type === 'success' ? CheckCircle2 : toast.type === 'error' ? AlertCircle : Info;
        return (
          <div
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-line bg-surface p-3.5 pr-2 shadow-pop animate-rise-in"
          >
            <Icon
              className={cn('mt-0.5 h-[18px] w-[18px] shrink-0', toast.type === 'success' ? 'text-success' : toast.type === 'error' ? 'text-danger' : 'text-brand-fg')}
              aria-hidden="true"
            />
            <p className="min-w-0 flex-1 text-sm text-ink">{toast.text}</p>
            <button type="button" onClick={() => onDismiss(toast.id)} aria-label="Tutup notifikasi" className="rounded-md p-1 text-ink-muted hover:bg-canvas hover:text-ink">
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmModal({
  open, title, message, confirmLabel = 'Konfirmasi', cancelLabel = 'Batal', danger = false, onConfirm, onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>{cancelLabel}</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    >
      <p className="leading-relaxed">{message}</p>
    </Modal>
  );
}

export function EmptyState({
  title, description, actionLabel, onAction, icon: Icon = Inbox, compact = false,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ComponentType<{ className?: string }>;
  compact?: boolean;
}) {
  return (
    <div className={cn('flex flex-col items-center rounded-xl border border-dashed border-line-strong bg-surface text-center', compact ? 'px-6 py-8' : 'px-6 py-12')}>
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-soft text-brand-fg">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="mt-3 font-display text-[15px] font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-md text-sm text-ink-muted">{description}</p>
      {actionLabel && onAction && (
        <Button className="mt-5" onClick={onAction}>{actionLabel}</Button>
      )}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border border-danger/20 bg-danger-soft p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2.5 text-sm text-danger">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry} className="self-start sm:self-auto">
          Coba Lagi
        </Button>
      )}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Memuat data">
      <Skeleton className="h-8 w-56" />
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} className="h-14 w-full" />
      ))}
    </div>
  );
}
