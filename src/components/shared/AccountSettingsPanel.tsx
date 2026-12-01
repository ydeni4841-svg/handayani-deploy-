import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Button, Card, Field, Input, PhoneInput } from '../ui/primitives';
import { PASSWORD_MIN_LENGTH, PASSWORD_POLICY_HINT } from '../../shared/passwordPolicy';
import { CodeVerificationForm, postJson } from './CodeVerificationForm';

interface AccountProfileForm {
  name: string;
  nickname: string;
  email: string;
  whatsappNumber: string;
  tiktokUrl: string;
  instagramUrl: string;
  facebookUrl: string;
}

function SettingsSection({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <Card>
      <div className="grid gap-6 lg:grid-cols-3">
        <div>
          <h2 className="text-section-title">{title}</h2>
          <p className="mt-1 text-sm text-ink-muted">{description}</p>
        </div>
        <div className="lg:col-span-2">{children}</div>
      </div>
    </Card>
  );
}

/** Data akun & password — kontrak: PUT /api/profile/account, POST /api/auth/change-password. */
export function AccountSettingsPanel({ onProfileUpdated }: { onProfileUpdated?: () => Promise<void> | void }) {
  const { authUser, authEmployee, authCustomer, addToast, refreshAuth } = useApp();
  const [profile, setProfile] = useState<AccountProfileForm>({ name: '', nickname: '', email: '', whatsappNumber: '', tiktokUrl: '', instagramUrl: '', facebookUrl: '' });
  const [profileSaving, setProfileSaving] = useState(false);
  // Setelah email baru disimpan: gulir ke form kode (tengah layar) & taruh kursor di kolom kode.
  const codeFormRef = useRef<HTMLDivElement>(null);
  const [revealRequest, setRevealRequest] = useState(0);
  const handledRevealRef = useRef(0);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const isEmployeeOrAdmin = authUser?.role === 'ADMIN' || authUser?.role === 'PEGAWAI';
  const mismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  useEffect(() => {
    if (!authUser) return;
    setProfile({
      name: authUser.name,
      nickname: authUser.nickname || '',
      email: authUser.email,
      whatsappNumber: authUser.whatsappNumber || authEmployee?.phone || authCustomer?.phone || '',
      tiktokUrl: authUser.tiktokUrl || '',
      instagramUrl: authUser.instagramUrl || '',
      facebookUrl: authUser.facebookUrl || '',
    });
  }, [authUser, authEmployee, authCustomer]);

  const pendingEmail = authUser?.pendingEmail;
  useEffect(() => {
    // Satu permintaan = satu kali gulir; tidak mengubah state di sini agar frame tidak dibatalkan render ulang.
    if (!pendingEmail || revealRequest === handledRevealRef.current) return;
    handledRevealRef.current = revealRequest;
    const frame = window.requestAnimationFrame(() => {
      const container = codeFormRef.current;
      if (!container) return;
      container.scrollIntoView({ block: 'center', behavior: 'smooth' });
      container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [revealRequest, pendingEmail]);

  const update = (key: keyof AccountProfileForm, value: string) => setProfile((current) => ({ ...current, [key]: value }));

  const handleProfileSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setProfileSaving(true);
    try {
      const response = await fetch('/api/profile/account', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(isEmployeeOrAdmin ? profile : { name: profile.name, nickname: profile.nickname, email: profile.email, whatsappNumber: profile.whatsappNumber }),
      });
      const result = await response.json();
      if (!response.ok) {
        addToast('error', result.error || 'Gagal menyimpan data profil.');
        return;
      }
      await refreshAuth();
      await onProfileUpdated?.();
      if (result.emailChangePending) setRevealRequest((count) => count + 1);
      addToast(
        result.emailChangePending ? 'info' : 'success',
        result.emailChangePending
          ? `Data akun disimpan. Email baru menunggu verifikasi: masukkan kode yang dikirim ke ${result.emailHint}.`
          : 'Data akun berhasil diperbarui.'
      );
    } catch {
      addToast('error', 'Terjadi kesalahan jaringan saat menyimpan profil.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePasswordChange = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) return;
    setPasswordSaving(true);
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ oldPassword, newPassword }),
      });
      const result = await response.json();
      if (!response.ok) {
        addToast('error', result.error || 'Gagal mengubah password.');
        return;
      }
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      addToast('success', `${result.message || 'Password berhasil diperbarui.'} Sesi di perangkat lain telah dikeluarkan.`);
    } catch {
      addToast('error', 'Terjadi kesalahan jaringan saat mengubah password.');
    } finally {
      setPasswordSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsSection title="Data akun" description="Email di sini dipakai untuk masuk dan menerima kode pemulihan password.">
        {authUser?.pendingEmail && (
          <div ref={codeFormRef} className="mb-5 scroll-mt-24 rounded-xl border border-warning/30 bg-warning-soft/40 p-4 sm:p-5">
            <CodeVerificationForm
              key={authUser.pendingEmail}
              title="Email baru menunggu verifikasi"
              description={<>Email login tetap <strong className="text-ink">{authUser.email}</strong> sampai kode yang dikirim ke <strong className="text-ink">{authUser.pendingEmail}</strong> dimasukkan.</>}
              submitLabel="Konfirmasi email baru"
              onVerify={async (code) => {
                await postJson('/api/profile/email/verify', { code });
                await refreshAuth();
                await onProfileUpdated?.();
                addToast('success', 'Email login berhasil diganti. Sesi di perangkat lain telah dikeluarkan.');
              }}
              onResend={async () => {
                await postJson('/api/profile/email/resend', {});
                return `Kode baru dikirim ke ${authUser.pendingEmail}.`;
              }}
              onCancel={async () => {
                try {
                  await postJson('/api/profile/email/pending', {}, 'DELETE');
                  await refreshAuth();
                  addToast('info', 'Permintaan ganti email dibatalkan.');
                } catch (failure) {
                  addToast('error', failure instanceof Error ? failure.message : 'Gagal membatalkan.');
                }
              }}
              cancelLabel="Batalkan ganti email"
            />
          </div>
        )}
        <form onSubmit={handleProfileSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nama lengkap" htmlFor="account-full-name" required>
              <Input id="account-full-name" required minLength={2} maxLength={120} autoComplete="name" value={profile.name} onChange={(e) => update('name', e.target.value)} />
            </Field>
            <Field label="Nama panggilan" htmlFor="account-nickname">
              <Input id="account-nickname" maxLength={60} value={profile.nickname} onChange={(e) => update('nickname', e.target.value)} />
            </Field>
            <Field label="Email login" htmlFor="account-email" required hint="Email baru harus dikonfirmasi lewat kode yang dikirim ke alamat baru sebelum berlaku.">
              <Input id="account-email" type="email" required maxLength={254} autoComplete="email" value={profile.email} onChange={(e) => update('email', e.target.value)} />
            </Field>
            <Field label="Nomor WhatsApp" htmlFor="account-whatsapp" hint="Diawali 62 (awalan 0 otomatis menjadi 62), 12–14 angka.">
              <PhoneInput id="account-whatsapp" autoComplete="tel" value={profile.whatsappNumber} onValueChange={(value) => update('whatsappNumber', value)} />
            </Field>
          </div>
          {isEmployeeOrAdmin && (
            <div className="border-t border-line pt-4">
              <p className="text-sm font-medium text-ink">Media sosial</p>
              <div className="mt-3 grid gap-4 sm:grid-cols-3">
                <Field label="TikTok" htmlFor="account-tiktok">
                  <Input id="account-tiktok" maxLength={256} placeholder="@pengguna" value={profile.tiktokUrl} onChange={(e) => update('tiktokUrl', e.target.value)} />
                </Field>
                <Field label="Instagram" htmlFor="account-instagram">
                  <Input id="account-instagram" maxLength={256} placeholder="@pengguna" value={profile.instagramUrl} onChange={(e) => update('instagramUrl', e.target.value)} />
                </Field>
                <Field label="Facebook" htmlFor="account-facebook">
                  <Input id="account-facebook" maxLength={256} placeholder="Tautan profil" value={profile.facebookUrl} onChange={(e) => update('facebookUrl', e.target.value)} />
                </Field>
              </div>
            </div>
          )}
          <div className="flex justify-end">
            <Button type="submit" loading={profileSaving}>Simpan data akun</Button>
          </div>
        </form>
      </SettingsSection>

      <SettingsSection title="Password" description="Setelah password diganti, sesi di perangkat lain otomatis dikeluarkan.">
        <form onSubmit={handlePasswordChange} className="space-y-4">
          <Field label="Password lama" htmlFor="account-old-password" required>
            <Input id="account-old-password" type="password" autoComplete="current-password" required value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Password baru" htmlFor="account-new-password" required hint={PASSWORD_POLICY_HINT}>
              <Input id="account-new-password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} maxLength={128} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </Field>
            <Field label="Konfirmasi password baru" htmlFor="account-confirm-password" required error={mismatch ? 'Konfirmasi password belum sama.' : null}>
              <Input id="account-confirm-password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} maxLength={128} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} invalid={mismatch} />
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" variant="secondary" loading={passwordSaving} disabled={mismatch}>Ubah password</Button>
          </div>
        </form>
      </SettingsSection>
    </div>
  );
}
