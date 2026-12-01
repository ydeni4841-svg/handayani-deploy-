import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { signInWithPopup } from 'firebase/auth';
import { Check, CheckCircle2, Eye, EyeOff, KeyRound } from 'lucide-react';
import { auth, googleAuthProvider } from '../../lib/firebase';
import { useApp } from '../../context/AppContext';
import { CompanyLogo } from '../../components/ui/SharedUI';
import { Alert, Button, Field, Input, Modal, cn } from '../../components/ui/primitives';
import type { RoleName } from '../../shared/types';
import { getGoogleLoginErrorMessage } from '../../lib/googleLoginError';
import { PASSWORD_MIN_LENGTH, PASSWORD_POLICY_HINT } from '../../shared/passwordPolicy';
import { CodeVerificationForm, postJson } from '../../components/shared/CodeVerificationForm';

/** Langkah kedua login: MFA (Admin/Pegawai) atau verifikasi email (konsumen yang baru mendaftar). */
type PendingStep = { kind: 'MFA' | 'EMAIL'; challengeId: string; emailHint: string; expiresInMinutes: number };

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7Z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z" />
    </svg>
  );
}

export function LoginPage() {
  const { refreshAuth, addToast, publicData } = useApp();
  const navigate = useNavigate();
  const settings = publicData.websiteSettings;
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingStep, setPendingStep] = useState<PendingStep | null>(null);

  // Lupa password
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetStep, setResetStep] = useState<'REQUEST' | 'VERIFY'>('REQUEST');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetInfo, setResetInfo] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [resetLoading, setResetLoading] = useState(false);

  const redirectByRole = (role: RoleName) => {
    if (role === 'ADMIN') navigate('/admin/dashboard');
    else if (role === 'PEGAWAI') navigate('/pegawai/dashboard');
    else navigate('/konsumen/dashboard');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ identifier, password, rememberMe }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setErrorMsg(data.error || 'Gagal masuk ke sistem.');
        return;
      }
      if (data.mfaRequired || data.requiresEmailVerification) {
        setPendingStep({ kind: data.mfaRequired ? 'MFA' : 'EMAIL', challengeId: data.challengeId, emailHint: data.emailHint, expiresInMinutes: data.expiresInMinutes });
        setPassword('');
        return;
      }
      await finishLogin(data.user);
    } catch {
      setErrorMsg('Gangguan koneksi ke server. Periksa internet Anda lalu coba lagi.');
    } finally {
      setLoading(false);
    }
  };

  const finishLogin = async (user: { name: string; role: RoleName }) => {
    await refreshAuth();
    addToast('success', `Selamat datang, ${user.name}`);
    redirectByRole(user.role);
  };

  const verifyPendingStep = async (code: string, trustDevice: boolean) => {
    if (!pendingStep) return;
    const data = pendingStep.kind === 'MFA'
      ? await postJson<{ user: { name: string; role: RoleName } }>('/api/auth/mfa/verify', { challengeId: pendingStep.challengeId, code, trustDevice })
      : await postJson<{ user: { name: string; role: RoleName } }>('/api/auth/verify-email', { challengeId: pendingStep.challengeId, code });
    setPendingStep(null);
    await finishLogin(data.user);
  };

  const resendPendingCode = async () => {
    if (!pendingStep) return;
    await postJson(pendingStep.kind === 'MFA' ? '/api/auth/mfa/resend' : '/api/auth/verify-email/resend', { challengeId: pendingStep.challengeId });
    return `Kode baru dikirim ke ${pendingStep.emailHint}. Kode sebelumnya tidak berlaku lagi.`;
  };

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await result.user.getIdToken();
      const resp = await fetch('/api/auth/firebase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ idToken }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setErrorMsg(data.error || 'Akun Google tidak memiliki akses.');
        return;
      }
      await refreshAuth();
      addToast('success', `Selamat datang, ${data.user.name}`);
      redirectByRole(data.user.role);
    } catch (error) {
      setErrorMsg(getGoogleLoginErrorMessage(error, window.location.hostname));
    } finally {
      setLoading(false);
    }
  };

  const closeForgot = () => {
    setForgotOpen(false);
    setResetStep('REQUEST');
    setResetCode('');
    setNewPassword('');
    setResetInfo(null);
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetInfo(null);
    setResetLoading(true);
    try {
      const resp = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resetEmail }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setResetInfo({ tone: 'danger', text: data.error || 'Gagal memproses permintaan.' });
        return;
      }
      setResetStep('VERIFY');
      setResetInfo({ tone: 'info', text: data.message });
    } catch {
      setResetInfo({ tone: 'danger', text: 'Tidak dapat terhubung ke server. Silakan coba lagi.' });
    } finally {
      setResetLoading(false);
    }
  };

  const handleVerifyReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetInfo(null);
    setResetLoading(true);
    try {
      const resp = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resetEmail, code: resetCode, newPassword }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setResetInfo({ tone: 'danger', text: data.error || 'Verifikasi gagal.' });
        return;
      }
      addToast('success', data.message);
      closeForgot();
    } catch {
      setResetInfo({ tone: 'danger', text: 'Tidak dapat terhubung ke server. Silakan coba lagi.' });
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div className="grid min-h-[calc(100vh-4rem)] lg:grid-cols-2">
      {/* Panel merek (desktop) */}
      <aside className="relative hidden overflow-hidden bg-brand p-12 text-white dark:bg-brand-soft dark:border-r dark:border-line lg:flex lg:flex-col lg:justify-between xl:pl-[max(3rem,calc((100vw-80rem)/2+2rem))]">
        <CompanyLogo companyName={settings?.companyName || 'PT Handayani Citra Khatulistiwa'} logoMode={settings?.logoMode} logoUrl={settings?.logoUrl} dark />
        <div className="max-w-md">
          <h1 className="font-display text-3xl font-bold leading-tight [text-wrap:balance]">Satu portal untuk seluruh proses hunian Anda.</h1>
          <ul className="mt-8 space-y-4 text-sm text-white/80">
            {['Pantau progres pengajuan KPR secara langsung', 'Unggah dan lengkapi dokumen tanpa datang ke kantor', 'Terhubung dengan Marketing PJ Anda'].map((item) => (
              <li key={item} className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-white/50">Akses untuk Admin, Pegawai, dan Konsumen terdaftar.</p>
      </aside>

      {/* Formulir */}
      <div className="flex items-center justify-center px-4 py-12 sm:px-8">
        <div className="w-full max-w-sm animate-rise-in">
          {pendingStep ? (
            <CodeVerificationForm
              title={pendingStep.kind === 'MFA' ? 'Verifikasi 2 langkah' : 'Verifikasi email Anda'}
              description={pendingStep.kind === 'MFA'
                ? <>Demi keamanan akun, kami mengirim kode 6 digit ke <strong className="text-ink">{pendingStep.emailHint}</strong>. Kode berlaku {pendingStep.expiresInMinutes} menit.</>
                : <>Akun Anda belum aktif. Masukkan kode 6 digit yang kami kirim ke <strong className="text-ink">{pendingStep.emailHint}</strong> (berlaku {pendingStep.expiresInMinutes} menit).</>}
              submitLabel={pendingStep.kind === 'MFA' ? 'Masuk' : 'Verifikasi & masuk'}
              showTrustDevice={pendingStep.kind === 'MFA'}
              onVerify={verifyPendingStep}
              onResend={resendPendingCode}
              onCancel={() => setPendingStep(null)}
              cancelLabel="Kembali ke login"
            />
          ) : (
          <>
          <h2 className="font-display text-2xl font-bold text-ink">Masuk ke akun Anda</h2>
          <p className="mt-1.5 text-sm text-ink-muted">Gunakan username atau email yang terdaftar.</p>

          {errorMsg && (
            <div className="mt-6">
              <Alert tone="danger">{errorMsg}</Alert>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <Field label="Username atau email" htmlFor="login-identifier">
              <Input id="login-identifier" required autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} invalid={Boolean(errorMsg)} />
            </Field>
            <Field label="Password" htmlFor="login-password">
              <div className="relative">
                <Input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  invalid={Boolean(errorMsg)}
                  className="pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-ink-muted hover:bg-canvas hover:text-ink"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                </button>
              </div>
            </Field>

            <div className="flex items-center justify-between text-sm">
              <label className="inline-flex cursor-pointer items-center gap-2 text-ink-soft">
                <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="h-4 w-4 rounded border-line-strong accent-[var(--brand)]" />
                Ingat saya
              </label>
              <button type="button" onClick={() => setForgotOpen(true)} className="font-semibold text-brand-fg hover:underline">
                Lupa password?
              </button>
            </div>

            <Button type="submit" size="lg" loading={loading} className="w-full">
              {loading ? 'Memverifikasi…' : 'Masuk'}
            </Button>
          </form>

          <div className="my-6 flex items-center gap-3 text-xs text-ink-muted">
            <span className="h-px flex-1 bg-line" />
            atau
            <span className="h-px flex-1 bg-line" />
          </div>

          <Button variant="secondary" size="lg" onClick={handleGoogleLogin} disabled={loading} className="w-full">
            <GoogleMark />
            Masuk dengan Google
          </Button>

          <p className="mt-8 text-center text-sm text-ink-muted">
            Belum punya akun konsumen?{' '}
            <Link to="/daftar-konsumen" className="font-semibold text-brand-fg hover:underline">Daftar sekarang</Link>
          </p>
          </>
          )}
        </div>
      </div>

      <Modal
        open={forgotOpen}
        onClose={closeForgot}
        title={<span className="flex items-center gap-2"><KeyRound className="h-5 w-5 text-brand-fg" aria-hidden="true" />Reset password</span>}
        description={resetStep === 'REQUEST' ? 'Kami akan mengirim kode 6 digit ke email akun Anda.' : `Masukkan kode yang dikirim ke ${resetEmail}.`}
      >
        <ol className="mb-5 flex items-center gap-2 text-xs font-medium" aria-label="Langkah reset password">
          {['Email', 'Kode & password baru'].map((label, index) => {
            const done = resetStep === 'VERIFY' && index === 0;
            const current = (resetStep === 'REQUEST' ? 0 : 1) === index;
            return (
              <li key={label} className="flex items-center gap-2">
                {index > 0 && <span className="h-px w-6 bg-line-strong" aria-hidden="true" />}
                <span className={cn('flex h-5 w-5 items-center justify-center rounded-full text-[11px]', done ? 'bg-success text-white' : current ? 'bg-brand text-white' : 'bg-canvas text-ink-muted ring-1 ring-line')}>
                  {done ? <Check className="h-3 w-3" aria-hidden="true" /> : index + 1}
                </span>
                <span className={current ? 'text-ink' : 'text-ink-muted'}>{label}</span>
              </li>
            );
          })}
        </ol>

        {resetInfo && (
          <div className="mb-4">
            <Alert tone={resetInfo.tone}>{resetInfo.text}</Alert>
          </div>
        )}

        {resetStep === 'REQUEST' ? (
          <form onSubmit={handleRequestReset} className="space-y-4">
            <Field label="Email terdaftar" htmlFor="reset-email" required>
              <Input id="reset-email" type="email" required autoComplete="email" value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={closeForgot}>Batal</Button>
              <Button type="submit" loading={resetLoading}>Kirim kode verifikasi</Button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleVerifyReset} className="space-y-4">
            <Field label="Kode verifikasi" htmlFor="reset-code" required hint="Kode berlaku 4 menit.">
              <Input
                id="reset-code"
                required
                maxLength={6}
                pattern="[0-9]{6}"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ''))}
                className="font-mono text-base tracking-[0.4em]"
              />
            </Field>
            <Field label="Password baru" htmlFor="reset-newpass" required hint={PASSWORD_POLICY_HINT}>
              <Input id="reset-newpass" type="password" required minLength={PASSWORD_MIN_LENGTH} maxLength={128} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <button type="button" onClick={() => { setResetStep('REQUEST'); setResetInfo(null); }} className="text-sm font-medium text-brand-fg hover:underline">
                Kirim ulang kode
              </button>
              <Button type="submit" loading={resetLoading}>Simpan password baru</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
