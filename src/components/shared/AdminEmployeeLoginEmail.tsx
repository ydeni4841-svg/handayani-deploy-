import React, { useState } from 'react';
import { MailCheck } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Alert, Button, Field, Input } from '../ui/primitives';
import { postJson } from './CodeVerificationForm';
import type { UserAccount } from '../../shared/types';

/**
 * Admin mengganti email login pegawai — kontrak:
 *   PUT    /api/admin/employees/:id/login-email { email } → kode ke email BARU, pegawai memasukkannya di Profil miliknya
 *   DELETE /api/admin/employees/:id/login-email           → batalkan permintaan yang menunggu
 * Email lama tetap berlaku sampai kode dimasukkan. Hanya Admin asli (bukan pegawai delegasi).
 */
export function AdminEmployeeLoginEmail({
  employeeId,
  user,
  onChanged,
}: {
  employeeId: string;
  user: Pick<UserAccount, 'name' | 'email' | 'pendingEmail'>;
  onChanged: () => Promise<void> | void;
}) {
  const { addToast } = useApp();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<'send' | 'resend' | 'cancel' | null>(null);
  const [error, setError] = useState('');
  const endpoint = `/api/admin/employees/${encodeURIComponent(employeeId)}/login-email`;

  const send = async (target: string, mode: 'send' | 'resend') => {
    setBusy(mode);
    setError('');
    try {
      const result = await postJson<{ emailHint: string }>(endpoint, { email: target }, 'PUT');
      addToast('info', `Kode verifikasi dikirim ke ${result.emailHint}. ${user.name} harus memasukkannya di menu Profil miliknya.`);
      setEmail('');
      await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Gagal mengirim kode verifikasi.');
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    setBusy('cancel');
    setError('');
    try {
      await postJson(endpoint, {}, 'DELETE');
      addToast('info', 'Permintaan ganti email pegawai dibatalkan.');
      await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Gagal membatalkan.');
    } finally {
      setBusy(null);
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    void send(email.trim(), 'send');
  };

  return (
    <section className="rounded-xl border border-line bg-surface p-6" aria-labelledby="employee-login-email-title">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-fg"><MailCheck className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <h3 id="employee-login-email-title" className="font-display text-lg font-bold text-ink">Email login</h3>
          <p className="mt-0.5 text-sm text-ink-muted break-words">
            Saat ini <strong className="text-ink">{user.email}</strong>. Email baru berlaku setelah pegawai memasukkan kode yang dikirim ke alamat baru.
          </p>
        </div>
      </div>

      {error && <div className="mt-4"><Alert tone="danger">{error}</Alert></div>}

      {user.pendingEmail && (
        <div className="mt-4"><Alert tone="warning" title="Menunggu verifikasi pegawai">
          <span className="break-words">Kode dikirim ke <strong>{user.pendingEmail}</strong>. {user.name} tetap masuk dengan email lama sampai kode dimasukkan di menu Profil.</span>
          <span className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" loading={busy === 'resend'} disabled={Boolean(busy)} onClick={() => void send(user.pendingEmail!, 'resend')}>Kirim ulang kode</Button>
            <Button size="sm" variant="ghost" loading={busy === 'cancel'} disabled={Boolean(busy)} onClick={() => void cancel()}>Batalkan permintaan</Button>
          </span>
        </Alert></div>
      )}

      <form onSubmit={submit} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field label={user.pendingEmail ? 'Ganti ke email lain' : 'Email login baru'} htmlFor="employee-new-email" className="min-w-0 flex-1">
          <Input id="employee-new-email" type="email" required maxLength={254} autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nama@contoh.id" />
        </Field>
        <Button type="submit" loading={busy === 'send'} disabled={Boolean(busy) || !email.trim()}>Kirim kode verifikasi</Button>
      </form>
    </section>
  );
}
