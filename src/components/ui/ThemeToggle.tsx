import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { useColorMode, type ColorMode } from '../../lib/colorMode';
import { cn } from './primitives';

const OPTIONS: Array<{ mode: ColorMode; label: string; short: string; icon: React.ComponentType<{ className?: string }> }> = [
  { mode: 'light', label: 'Mode siang', short: 'Siang', icon: Sun },
  { mode: 'dark', label: 'Mode malam', short: 'Malam', icon: Moon },
  { mode: 'system', label: 'Ikuti perangkat', short: 'Sistem', icon: Monitor },
];

/**
 * Tombol mode tampilan untuk header: ikon matahari/bulan sesuai mode aktif, membuka menu 3 pilihan.
 * Navigasi keyboard: Enter/Spasi membuka, panah atas/bawah berpindah, Escape menutup.
 */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { mode, resolved, setMode } = useColorMode();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const CurrentIcon = resolved === 'dark' ? Moon : Sun;
  const currentLabel = OPTIONS.find((option) => option.mode === mode)?.label ?? 'Ikuti perangkat';

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    const activeIndex = Math.max(0, OPTIONS.findIndex((option) => option.mode === mode));
    itemRefs.current[activeIndex]?.focus();
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, mode]);

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const current = itemRefs.current.findIndex((item) => item === document.activeElement);
    const next = (current + (event.key === 'ArrowDown' ? 1 : -1) + OPTIONS.length) % OPTIONS.length;
    itemRefs.current[next]?.focus();
  };

  return (
    <div ref={wrapperRef} className={cn('relative', className)}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`Mode tampilan: ${currentLabel}`}
        title={`Mode tampilan: ${currentLabel}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-brand-soft hover:text-brand-fg"
      >
        <CurrentIcon key={resolved} className="h-[18px] w-[18px] animate-scale-in" aria-hidden="true" />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Pilih mode tampilan"
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-50 mt-2 w-48 origin-top-right rounded-xl border border-line bg-surface p-1 shadow-pop animate-scale-in"
        >
          {OPTIONS.map((option, index) => {
            const Icon = option.icon;
            const active = option.mode === mode;
            return (
              <button
                key={option.mode}
                ref={(element) => { itemRefs.current[index] = element; }}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => { setMode(option.mode); setOpen(false); buttonRef.current?.focus(); }}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30',
                  active ? 'bg-brand-soft font-medium text-brand-fg' : 'text-ink-soft hover:bg-canvas hover:text-ink'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="flex-1">{option.label}</span>
                {active && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Kontrol tersegmentasi (dipakai di menu ponsel): tiga pilihan selalu terlihat. */
export function ThemeSegmented({ className = '' }: { className?: string }) {
  const { mode, setMode } = useColorMode();
  return (
    <div role="radiogroup" aria-label="Mode tampilan" className={cn('grid grid-cols-3 gap-1 rounded-xl border border-line bg-canvas p-1', className)}>
      {OPTIONS.map((option) => {
        const Icon = option.icon;
        const active = option.mode === mode;
        return (
          <button
            key={option.mode}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.label}
            onClick={() => setMode(option.mode)}
            className={cn(
              'flex h-10 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors',
              active ? 'bg-surface text-brand-fg shadow-card' : 'text-ink-muted hover:text-ink'
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {option.short}
          </button>
        );
      })}
    </div>
  );
}
