import React, { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, ChevronRight, Circle, Clock, Info, Loader2, X, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { normalizeNumberDraft, parseNumberDraft, syncNumberDraft } from '../../lib/numberInput';
import { NIK_LENGTH, PHONE_INVALID_ERROR, PHONE_MAX_LENGTH, hasInvalidPhonePrefix, nikError, phoneError, sanitizeNikInput, sanitizePhoneInput } from '../../shared/identityNumbers';

/**
 * Komponen dasar design system. Semua halaman memakai komponen ini agar ukuran, warna,
 * jarak, fokus, dan state (loading/disabled/error) konsisten di seluruh website.
 */

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- Button

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent' | 'inverse' | 'link';
type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-white hover:bg-brand-strong shadow-card',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-canvas hover:border-ink-muted/40',
  ghost: 'text-ink-soft hover:bg-brand-soft hover:text-brand-fg',
  danger: 'bg-danger text-white hover:bg-danger/90 shadow-card',
  accent: 'bg-accent text-on-accent hover:brightness-95 shadow-card',
  /** Untuk latar gelap (hero/CTA/footer bernuansa merek). */
  inverse: 'bg-white/10 text-white ring-1 ring-inset ring-white/20 hover:bg-white/15',
  link: 'text-brand-fg underline-offset-4 hover:underline px-0',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-lg',
  lg: 'h-12 px-5 text-sm gap-2 rounded-xl',
};

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', className = ''): string {
  return cn(
    'inline-flex items-center justify-center font-semibold whitespace-nowrap select-none transition-[background-color,border-color,color,box-shadow,transform] duration-150',
    'active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50',
    BUTTON_VARIANTS[variant],
    variant === 'link' ? 'h-auto text-sm' : BUTTON_SIZES[size],
    className
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, icon: Icon, className = '', children, disabled, type = 'button', ...rest },
  ref
) {
  return (
    <button ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, size, className)} {...rest}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
      {children}
    </button>
  );
});

/** Tautan bergaya tombol (navigasi internal). */
export function ButtonLink({
  to, variant = 'primary', size = 'md', icon: Icon, className = '', children,
}: { to: string; variant?: ButtonVariant; size?: ButtonSize; icon?: React.ComponentType<{ className?: string }>; className?: string; children: React.ReactNode }) {
  return (
    <Link to={to} className={buttonClass(variant, size, className)}>
      {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {children}
    </Link>
  );
}

/** Tombol ikon saja: label wajib (dipakai sebagai aria-label & tooltip). */
export function IconButton({
  label, icon: Icon, className = '', variant = 'ghost', ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { label: string; icon: React.ComponentType<{ className?: string }>; variant?: 'ghost' | 'secondary' }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40',
        variant === 'secondary' ? 'border border-line-strong bg-surface text-ink-soft hover:bg-canvas' : 'text-ink-soft hover:bg-brand-soft hover:text-brand-fg',
        className
      )}
      {...rest}
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
    </button>
  );
}

// ---------------------------------------------------------------- Form controls

const CONTROL_BASE =
  'block w-full rounded-lg border bg-surface px-3 text-sm text-ink placeholder:text-ink-muted/70 transition-[border-color,box-shadow] duration-150 ' +
  'focus:outline-none focus:ring-4 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-ink-muted [&[readonly]]:cursor-default [&[readonly]]:bg-canvas [&[readonly]]:text-ink-muted';

/** Gaya input file native (tombol "Pilih file" bernada brand). */
export const FILE_INPUT_CLASS = 'block w-full rounded-lg border border-line-strong bg-surface p-1.5 text-sm text-ink-soft file:mr-3 file:h-8 file:rounded-md file:border-0 file:bg-brand-soft file:px-3 file:text-xs file:font-semibold file:text-brand-fg hover:file:bg-brand-soft/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30';

export function controlClass(invalid = false, className = ''): string {
  return cn(
    CONTROL_BASE,
    invalid
      ? 'border-danger/60 focus:border-danger focus:ring-danger/10'
      : 'border-line-strong hover:border-ink-muted/50 focus:border-brand focus:ring-brand/10',
    className
  );
}

interface FieldProps {
  label: string;
  htmlFor?: string;
  required?: boolean;
  hint?: React.ReactNode;
  error?: string | null;
  className?: string;
  children: React.ReactNode;
}

/** Label + kontrol + hint/error. Label selalu terlihat (tidak bergantung pada placeholder). */
export function Field({ label, htmlFor, required, hint, error, className = '', children }: FieldProps) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="flex items-center gap-1 text-sm font-medium text-ink">
        {label}
        {required && <span className="text-danger" aria-hidden="true">*</span>}
        {required && <span className="sr-only">(wajib)</span>}
      </label>
      {children}
      {error ? (
        <p className="flex items-start gap-1.5 text-xs font-medium text-danger" role="alert">
          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ invalid, className = '', ...rest }, ref) {
    return <input ref={ref} aria-invalid={invalid || undefined} className={controlClass(invalid, cn('h-10', className))} {...rest} />;
  }
);

type NumberInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number;
  onValueChange: (value: number) => void;
  invalid?: boolean;
  /** Tampilkan kotak kosong (bukan "0") saat nilainya 0, mis. untuk nominal yang wajib diisi. */
  emptyWhenZero?: boolean;
};

/**
 * Input angka yang bisa dihapus lalu diketik ulang (tidak memaksa kembali ke 0), tetap mendukung tombol panah.
 * Saat fokus, isinya terseleksi sehingga mengetik langsung mengganti angka lama. Roda mouse tidak mengubah angka.
 */
export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  { value, onValueChange, invalid, emptyWhenZero = false, className = '', onFocus, onBlur, onWheel, inputMode, ...rest },
  ref
) {
  const [draft, setDraft] = useState(() => (value === 0 && emptyWhenZero ? '' : String(value)));
  useEffect(() => {
    setDraft((current) => syncNumberDraft(current, value, emptyWhenZero));
  }, [value, emptyWhenZero]);
  return (
    <input
      ref={ref}
      type="number"
      inputMode={inputMode ?? 'decimal'}
      aria-invalid={invalid || undefined}
      className={controlClass(invalid, cn('h-10', className))}
      value={draft}
      onChange={(event) => {
        const next = normalizeNumberDraft(event.target.value);
        setDraft(next);
        onValueChange(parseNumberDraft(next));
      }}
      onFocus={(event) => {
        event.currentTarget.select();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        // Kotak dibiarkan kosong: tampilkan 0 lagi kecuali formulir memang ingin kosong (validasi "wajib diisi").
        if (draft.trim() === '' && !emptyWhenZero) setDraft('0');
        onBlur?.(event);
      }}
      onWheel={(event) => {
        // Cegah angka berubah tanpa sengaja saat halaman di-scroll di atas kotak yang sedang fokus.
        event.currentTarget.blur();
        onWheel?.(event);
      }}
      {...rest}
    />
  );
});

type DigitInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'pattern'> & {
  value: string;
  onValueChange: (value: string) => void;
  invalid?: boolean;
};

/** Pesan peringatan di bawah kotak (sama gayanya dengan error {@link Field}). */
function InlineWarning({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-danger" role="alert">
      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

/**
 * Input digit dengan aturan bersama: menyaring ketikan, menampilkan peringatan, dan memblokir submit form
 * (setCustomValidity) selama nilainya belum valid. Kotak kosong hanya diblokir bila `required`.
 */
function useDigitRule(value: string, required: boolean | undefined, ruleError: (value: string) => string | null, liveError: (value: string) => string | null) {
  const ref = useRef<HTMLInputElement | null>(null);
  const [touched, setTouched] = useState(false);
  const fullError = value ? ruleError(value) : null;
  const visible = liveError(value) ?? (touched ? fullError : null);
  useEffect(() => {
    ref.current?.setCustomValidity(fullError ?? '');
  }, [fullError, required]);
  return { ref, visible, fullError, markTouched: () => setTouched(true) };
}

function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const r of refs) {
      if (typeof r === 'function') r(node);
      else if (r) (r as React.MutableRefObject<T | null>).current = node;
    }
  };
}

/** NIK: hanya angka, tepat 16 digit. */
export const NikInput = forwardRef<HTMLInputElement, DigitInputProps>(function NikInput(
  { value, onValueChange, invalid, className = '', onBlur, required, id, ...rest },
  ref
) {
  const warningId = useId();
  const rule = useDigitRule(value, required, nikError, () => null);
  return (
    <div>
      <input
        ref={mergeRefs(ref, rule.ref)}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={NIK_LENGTH}
        required={required}
        aria-invalid={invalid || Boolean(rule.visible) || undefined}
        aria-describedby={rule.visible ? warningId : undefined}
        className={controlClass(invalid || Boolean(rule.visible), cn('h-10 tabular-nums', className))}
        value={value}
        onChange={(event) => onValueChange(sanitizeNikInput(event.target.value))}
        onBlur={(event) => { rule.markTouched(); onBlur?.(event); }}
        {...rest}
      />
      {rule.visible && <InlineWarning id={warningId} message={rule.visible} />}
    </div>
  );
});

/** Nomor HP: hanya angka, awalan 0 otomatis jadi 62, harus diawali 62, 12–14 digit. */
export const PhoneInput = forwardRef<HTMLInputElement, DigitInputProps>(function PhoneInput(
  { value, onValueChange, invalid, className = '', onBlur, required, id, placeholder = '628xxxxxxxxxx', ...rest },
  ref
) {
  const warningId = useId();
  const rule = useDigitRule(
    sanitizePhoneInput(value),
    required,
    phoneError,
    (current) => (hasInvalidPhonePrefix(current) ? PHONE_INVALID_ERROR : null)
  );
  return (
    <div>
      <input
        ref={mergeRefs(ref, rule.ref)}
        id={id}
        type="tel"
        inputMode="numeric"
        maxLength={PHONE_MAX_LENGTH}
        required={required}
        placeholder={placeholder}
        aria-invalid={invalid || Boolean(rule.visible) || undefined}
        aria-describedby={rule.visible ? warningId : undefined}
        className={controlClass(invalid || Boolean(rule.visible), cn('h-10 tabular-nums', className))}
        value={sanitizePhoneInput(value)}
        onChange={(event) => onValueChange(sanitizePhoneInput(event.target.value))}
        onBlur={(event) => { rule.markTouched(); onBlur?.(event); }}
        {...rest}
      />
      {rule.visible && <InlineWarning id={warningId} message={rule.visible} />}
    </div>
  );
});

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }>(
  function Select({ invalid, className = '', children, ...rest }, ref) {
    return (
      <select ref={ref} aria-invalid={invalid || undefined} className={controlClass(invalid, cn('h-10 pr-8', className))} {...rest}>
        {children}
      </select>
    );
  }
);

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(
  function Textarea({ invalid, className = '', rows = 4, ...rest }, ref) {
    return <textarea ref={ref} rows={rows} aria-invalid={invalid || undefined} className={controlClass(invalid, cn('py-2.5 leading-relaxed', className))} {...rest} />;
  }
);

// ---------------------------------------------------------------- Badge / status

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'accent';

const TONE_STYLES: Record<Tone, string> = {
  success: 'bg-success-soft text-success ring-success/15',
  warning: 'bg-warning-soft text-warning ring-warning/15',
  danger: 'bg-danger-soft text-danger ring-danger/15',
  info: 'bg-brand-soft text-brand-fg ring-brand/10',
  neutral: 'bg-canvas text-ink-soft ring-line-strong/60',
  accent: 'bg-accent-soft text-accent-strong ring-accent/25',
};

const TONE_ICONS: Record<Tone, React.ComponentType<{ className?: string }>> = {
  success: CheckCircle2,
  warning: Clock,
  danger: XCircle,
  info: Info,
  neutral: Circle,
  accent: Info,
};

/** Status selalu berupa ikon + teks (tidak hanya mengandalkan warna). */
export function Badge({ tone = 'neutral', children, icon = true, className = '' }: { tone?: Tone; children: React.ReactNode; icon?: boolean; className?: string }) {
  const Icon = TONE_ICONS[tone];
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', TONE_STYLES[tone], className)}>
      {icon && <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />}
      <span className="truncate">{children}</span>
    </span>
  );
}

// ---------------------------------------------------------------- Surfaces

export function Card({ children, className = '', padded = true, as: Component = 'section' }: { children: React.ReactNode; className?: string; padded?: boolean; as?: 'section' | 'div' | 'article' }) {
  return <Component className={cn('rounded-xl border border-line bg-surface shadow-card', padded && 'p-5 sm:p-6', className)}>{children}</Component>;
}

/** Judul bagian dalam kartu/halaman beserta aksi kontekstual di kanan. */
export function SectionHeader({ title, description, actions, className = '' }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h2 className="text-section-title">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export interface Crumb { label: string; onClick?: () => void; to?: string }

export function PageHeader({ title, description, actions, breadcrumbs, className = '' }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; breadcrumbs?: Crumb[]; className?: string }) {
  return (
    <header className={cn('mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between animate-rise-in', className)}>
      <div className="min-w-0">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-2">
            <ol className="flex flex-wrap items-center gap-1 text-xs text-ink-muted">
              {breadcrumbs.map((crumb, index) => (
                <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
                  {index > 0 && <ChevronRight className="h-3 w-3" aria-hidden="true" />}
                  {crumb.to ? (
                    <Link to={crumb.to} className="hover:text-brand-fg">{crumb.label}</Link>
                  ) : crumb.onClick ? (
                    <button type="button" onClick={crumb.onClick} className="hover:text-brand-fg">{crumb.label}</button>
                  ) : (
                    <span aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined} className="text-ink-soft">{crumb.label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="text-page-title">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Pasangan label–nilai untuk detail data (profil, ringkasan pengajuan). */
export function DescriptionList({ items, columns = 2 }: { items: Array<{ label: string; value: React.ReactNode }>; columns?: 1 | 2 | 3 }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-4', columns === 1 ? 'grid-cols-1' : columns === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3')}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs font-medium text-ink-muted">{item.label}</dt>
          <dd className="mt-1 break-words text-sm text-ink">{item.value || <span className="text-ink-muted">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------- Tabs

export function Tabs<T extends string>({ tabs, value, onChange, className = '' }: { tabs: Array<{ id: T; label: string; count?: number }>; value: T; onChange: (id: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cn('flex gap-1 relative overflow-x-auto border-b border-line [scrollbar-width:none]', className)}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={cn(
              '-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
              active ? 'border-brand text-brand-fg' : 'border-transparent text-ink-muted hover:text-ink'
            )}
          >
            {tab.label}
            {typeof tab.count === 'number' && (
              <span className={cn('rounded-full px-1.5 text-[11px] font-semibold tabular-nums', active ? 'bg-brand text-white' : 'bg-canvas text-ink-muted')}>{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- Table

/** Pembungkus tabel: gulir horizontal terkendali di layar kecil, tanpa melebarkan halaman. */
export function TableShell({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-xl border border-line bg-surface shadow-card', className)}>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-left text-sm">{children}</table>
      </div>
    </div>
  );
}

export function Th({ children, className = '', align = 'left' }: { children?: React.ReactNode; className?: string; align?: 'left' | 'right' | 'center' }) {
  return (
    <th scope="col" className={cn('border-b border-line bg-canvas/70 px-4 py-3 text-xs font-semibold text-ink-muted whitespace-nowrap', align === 'right' && 'text-right', align === 'center' && 'text-center', className)}>
      {children}
    </th>
  );
}

export function Td({ children, className = '', align = 'left' }: { children?: React.ReactNode; className?: string; align?: 'left' | 'right' | 'center' }) {
  return <td className={cn('border-b border-line/70 px-4 py-3.5 align-middle text-ink-soft', align === 'right' && 'text-right', align === 'center' && 'text-center', className)}>{children}</td>;
}

export function Tr({ children, onClick, className = '' }: { children: React.ReactNode; onClick?: () => void; className?: string }) {
  return (
    <tr onClick={onClick} className={cn('transition-colors last:[&>td]:border-b-0 hover:bg-canvas/60', onClick && 'cursor-pointer', className)}>
      {children}
    </tr>
  );
}

// ---------------------------------------------------------------- Modal

/** Dialog modal: portal, tutup dengan Escape/klik latar, fokus awal di dalam dialog, animasi ringan. */
export function Modal({
  open, onClose, title, description, children, footer, size = 'md',
}: { open: boolean; onClose: () => void; title: React.ReactNode; description?: React.ReactNode; children?: React.ReactNode; footer?: React.ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // onClose dari pemanggil biasanya fungsi inline (identitas baru tiap render). Disimpan di ref agar
  // efek di bawah HANYA berjalan saat dialog dibuka/ditutup — bukan setiap ketikan. Bila onClose masuk
  // dependensi, tiap ketikan memicu ulang efek → fokus dipaksa ke field pertama (bug: kursor Catatan
  // melompat ke "Status prospek" setelah satu huruf).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    const original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.querySelector<HTMLElement>('input, select, textarea, button:not([data-close])')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = original;
      previous?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4" role="presentation">
      <div className="absolute inset-0 bg-brand-strong/40 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-pop animate-scale-in sm:rounded-2xl',
          size === 'sm' ? 'sm:max-w-sm' : size === 'lg' ? 'sm:max-w-2xl' : 'sm:max-w-md'
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-section-title">{title}</h2>
            {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
          </div>
          <button type="button" data-close onClick={onClose} aria-label="Tutup" className="-mr-1 rounded-lg p-1.5 text-ink-muted hover:bg-canvas hover:text-ink">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {children && <div className="overflow-y-auto px-5 py-4 text-sm text-ink-soft">{children}</div>}
        {footer && <div className="flex flex-col-reverse gap-2 border-t border-line bg-canvas/50 px-5 py-3 sm:flex-row sm:justify-end">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

// ---------------------------------------------------------------- Feedback

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-lg bg-line/70', className)} aria-hidden="true" />;
}

export function Alert({ tone = 'info', title, children, action }: { tone?: Exclude<Tone, 'neutral' | 'accent'>; title?: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode }) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'warning' ? Clock : tone === 'danger' ? AlertCircle : Info;
  const styles = {
    info: 'border-brand/15 bg-brand-soft text-brand-fg',
    success: 'border-success/20 bg-success-soft text-success',
    warning: 'border-warning/20 bg-warning-soft text-warning',
    danger: 'border-danger/20 bg-danger-soft text-danger',
  }[tone];
  return (
    <div className={cn('flex items-start gap-3 rounded-xl border p-4', styles)} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 text-sm">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn('text-ink-soft', Boolean(title) && 'mt-0.5')}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
