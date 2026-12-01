import { useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useNewAppVersionAvailable } from '../../lib/appVersion';

/**
 * Banner "Versi baru tersedia" (lihat src/lib/appVersion.ts). Pengguna yang memilih kapan memuat ulang,
 * sehingga isian formulir tidak hilang. HP/tablet: di atas tab bar bawah; desktop: pojok kiri bawah
 * (notifikasi toast ada di kanan bawah).
 */
export function UpdateAvailableBanner() {
  const available = useNewAppVersionAvailable();
  const [dismissed, setDismissed] = useState(false);
  if (!available || dismissed) return null;
  return (
    <div
      role="status"
      data-testid="update-available-banner"
      className="fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] z-[75] mx-auto flex max-w-md items-center gap-3 rounded-xl border border-brand/30 bg-surface p-3 shadow-pop animate-rise-in lg:inset-x-auto lg:bottom-4 lg:left-5 no-print"
    >
      <RefreshCw className="h-5 w-5 shrink-0 text-brand-fg" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-sm text-ink">
        <span className="font-semibold">Versi baru aplikasi tersedia.</span> Muat ulang agar tampilan sesuai versi terbaru.
      </p>
      <button
        type="button"
        data-action="reload"
        onClick={() => window.location.reload()}
        className="shrink-0 rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white hover:bg-brand-strong"
      >
        Muat ulang
      </button>
      <button type="button" onClick={() => setDismissed(true)} aria-label="Tutup pemberitahuan versi baru" className="shrink-0 rounded-md p-1 text-ink-muted hover:bg-canvas hover:text-ink">
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
