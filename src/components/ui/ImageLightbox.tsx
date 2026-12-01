import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { cn } from './primitives';

export interface LightboxImage {
  src: string;
  alt: string;
  caption?: string;
}

/**
 * Penampil foto layar penuh: foto tampil utuh (object-contain, tidak terpotong),
 * navigasi tombol / panah keyboard / geser (sentuh), Escape menutup, fokus dikunci di dalam dialog
 * dan dikembalikan ke pemicu saat ditutup. Animasi mengikuti prefers-reduced-motion (lihat index.css).
 */
export function ImageLightbox({
  images,
  index,
  onClose,
  onIndexChange,
  title,
}: {
  images: LightboxImage[];
  index: number | null;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  title: string;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const touchStartX = useRef<number | null>(null);
  const count = images.length;
  const open = index !== null && count > 0;
  const current = open ? images[Math.min(index, count - 1)] : null;
  const activeIndex = open ? Math.min(index, count - 1) : 0;

  // Referensi terbaru untuk handler keyboard tanpa memasang ulang listener tiap ganti foto.
  const stateRef = useRef({ activeIndex, count, onClose, onIndexChange });
  stateRef.current = { activeIndex, count, onClose, onIndexChange };

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      const s = stateRef.current;
      if (event.key === 'Escape') {
        event.preventDefault();
        s.onClose();
      } else if (event.key === 'ArrowRight' && s.count > 1) {
        event.preventDefault();
        s.onIndexChange((s.activeIndex + 1) % s.count);
      } else if (event.key === 'ArrowLeft' && s.count > 1) {
        event.preventDefault();
        s.onIndexChange((s.activeIndex - 1 + s.count) % s.count);
      } else if (event.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'));
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = originalOverflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!open || !current) return null;

  const go = (delta: number) => onIndexChange((activeIndex + delta + count) % count);

  const onTouchStart = (event: React.TouchEvent) => {
    touchStartX.current = event.touches[0]?.clientX ?? null;
  };
  const onTouchEnd = (event: React.TouchEvent) => {
    const start = touchStartX.current;
    touchStartX.current = null;
    const end = event.changedTouches[0]?.clientX;
    if (start === null || end === undefined || count < 2) return;
    const delta = end - start;
    if (Math.abs(delta) > 48) go(delta < 0 ? 1 : -1);
  };

  const navButton = 'flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[70] flex flex-col bg-black/95 text-white animate-fade-in"
    >
      {/* Bilah atas: judul, penghitung, tutup */}
      <div className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <h2 id={titleId} className="truncate text-sm font-semibold">{title}</h2>
          <p className="text-xs text-white/70" aria-live="polite">
            Foto {activeIndex + 1} dari {count}
            {current.caption ? ` · ${current.caption}` : ''}
          </p>
        </div>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Tutup galeri" className={navButton}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Foto utama: utuh, tidak terpotong */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-20"
        onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <img
          key={current.src}
          src={current.src}
          alt={current.alt}
          referrerPolicy="no-referrer"
          className="max-h-full max-w-full select-none rounded-lg object-contain animate-fade-in"
          draggable={false}
        />
        {count > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} aria-label="Foto sebelumnya" className={cn(navButton, 'absolute left-3 top-1/2 hidden -translate-y-1/2 sm:flex')}>
              <ChevronLeft className="h-6 w-6" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Foto berikutnya" className={cn(navButton, 'absolute right-3 top-1/2 hidden -translate-y-1/2 sm:flex')}>
              <ChevronRight className="h-6 w-6" aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {/* Strip thumbnail */}
      {count > 1 && (
        <div className="flex justify-center gap-2 relative overflow-x-auto px-4 py-3 sm:py-4">
          {images.map((image, i) => (
            <button
              key={`${image.src}-${i}`}
              type="button"
              onClick={() => onIndexChange(i)}
              aria-label={`Tampilkan foto ${i + 1}`}
              aria-current={i === activeIndex ? 'true' : undefined}
              className={cn(
                'h-12 w-16 shrink-0 overflow-hidden rounded-md ring-2 transition sm:h-14 sm:w-20',
                i === activeIndex ? 'opacity-100 ring-white' : 'opacity-55 ring-transparent hover:opacity-90'
              )}
            >
              <img src={image.src} alt="" referrerPolicy="no-referrer" loading="lazy" className="h-full w-full object-cover" draggable={false} />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body
  );
}
