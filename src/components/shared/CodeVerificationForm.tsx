import React, { useEffect, useState } from 'react';
import { MailCheck } from 'lucide-react';
import { Alert, Button, Field, Input } from '../ui/primitives';

/**
 * Form kode 6 digit yang dikirim lewat email — dipakai untuk MFA login (Admin/Pegawai), verifikasi email
 * pendaftaran, dan konfirmasi email baru. Kirim ulang tersedia setelah jeda 30 detik.
 */
export function CodeVerificationForm({
  title,
  description,
  submitLabel = 'Verifikasi',
  showTrustDevice = false,
  onVerify,
  onResend,
  onCancel,
  cancelLabel = 'Batal',
}: {
  title: string;
  description: React.ReactNode;
  submitLabel?: string;
  showTrustDevice?: boolean;
  /** Lempar Error berisi pesan untuk ditampilkan bila gagal. */
  onVerify: (code: string, trustDevice: boolean) => Promise<void>;
  onResend: () => Promise<string | void>;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const [code, setCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [cooldown, setCooldown] = useState(30);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await onVerify(code, trustDevice);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Verifikasi gagal. Coba lagi.');
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setResending(true);
    setError('');
    setInfo('');
    try {
      const message = await onResend();
      setInfo(message || 'Kode baru telah dikirim. Kode sebelumnya tidak berlaku lagi.');
      setCooldown(30);
      setCode('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Gagal mengirim ulang kode.');
    } finally {
      setResending(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4" aria-labelledby="code-verification-title">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-fg"><MailCheck className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <h3 id="code-verification-title" className="font-display text-lg font-bold text-ink">{title}</h3>
          <p className="mt-0.5 text-sm text-ink-muted break-words">{description}</p>
        </div>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {info && <Alert tone="info">{info}</Alert>}
      <Field label="Kode verifikasi" htmlFor="verification-code" required hint="Periksa juga folder spam/promosi.">
        <Input
          id="verification-code"
          required
          autoFocus
          maxLength={6}
          pattern="[0-9]{6}"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          className="font-mono text-base tracking-[0.4em]"
        />
      </Field>
      {showTrustDevice && (
        <label className="flex cursor-pointer items-start gap-2 text-sm text-ink-soft">
          <input type="checkbox" checked={trustDevice} onChange={(event) => setTrustDevice(event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-line-strong accent-[var(--brand)]" />
          <span>Percayai perangkat ini selama 30 hari <span className="block text-xs text-ink-muted">Jangan centang di komputer umum/bersama.</span></span>
        </label>
      )}
      <Button type="submit" size="lg" loading={busy} disabled={code.length !== 6} className="w-full">{submitLabel}</Button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <button type="button" onClick={() => void resend()} disabled={cooldown > 0 || resending} className="font-semibold text-brand-fg hover:underline disabled:cursor-not-allowed disabled:text-ink-muted disabled:no-underline">
          {resending ? 'Mengirim…' : cooldown > 0 ? `Kirim ulang kode (${cooldown} dtk)` : 'Kirim ulang kode'}
        </button>
        {onCancel && <button type="button" onClick={onCancel} className="text-ink-muted hover:text-ink hover:underline">{cancelLabel}</button>}
      </div>
    </form>
  );
}

/** POST JSON dan lempar Error berisi pesan server bila gagal. */
export async function postJson<T = Record<string, unknown>>(url: string, body: unknown, method = 'POST'): Promise<T> {
  const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || 'Permintaan gagal. Coba lagi.');
  return data as T;
}
