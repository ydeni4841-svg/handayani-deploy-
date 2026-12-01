import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, Eye, EyeOff, Loader2, XCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Alert, Button, Field, Input, Select, cn, PhoneInput } from '../../components/ui/primitives';
import type { CustomerEmploymentType, CustomerMaritalStatus } from '../../shared/types';
import { CodeVerificationForm, postJson } from '../../components/shared/CodeVerificationForm';
import { PASSWORD_MIN_LENGTH, PASSWORD_POLICY_HINT } from '../../shared/passwordPolicy';

interface MarketingEmployee {
  id: string;
  name: string;
  position: string;
}

type UsernameStatus = 'idle' | 'checking' | 'available' | 'taken' | 'error';

function FormSection({ step, title, description, children }: { step: number; title: string; description: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-5 border-t border-line pt-6 first:border-t-0 first:pt-0 md:grid-cols-3 md:gap-8">
      <legend className="sr-only">{title}</legend>
      <div>
        <p className="text-xs font-semibold tabular-nums text-accent-strong">Langkah {step}</p>
        <h2 className="mt-1 font-display text-base font-semibold text-ink">{title}</h2>
        <p className="mt-1 text-sm text-ink-muted">{description}</p>
      </div>
      <div className="space-y-4 md:col-span-2">{children}</div>
    </fieldset>
  );
}

export function CustomerRegistrationPage() {
  const { addToast, refreshAuth } = useApp();
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: '',
    employmentType: 'KARYAWAN_PNS' as CustomerEmploymentType,
    maritalStatus: 'BELUM_MENIKAH_CERAI' as CustomerMaritalStatus,
    username: '',
    email: '',
    password: '',
    phone: '',
    employeeId: '',
  });
  const [marketingEmployees, setMarketingEmployees] = useState<MarketingEmployee[]>([]);
  const [loadingMarketing, setLoadingMarketing] = useState(true);
  const [marketingError, setMarketingError] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<UsernameStatus>('idle');
  const [usernameMessage, setUsernameMessage] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  /** Setelah daftar: akun aktif setelah kode di email dimasukkan (audit SEC-013). */
  const [verification, setVerification] = useState<{ challengeId: string; emailHint: string; expiresInMinutes: number; emailSent: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const loadMarketing = async () => {
      try {
        const response = await fetch('/api/public/marketing-employees', { credentials: 'include', signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Gagal memuat daftar marketing.');
        setMarketingEmployees(result.employees || []);
      } catch (error) {
        if (controller.signal.aborted) return;
        setMarketingError(error instanceof Error ? error.message : 'Gagal memuat daftar marketing.');
      } finally {
        if (!controller.signal.aborted) setLoadingMarketing(false);
      }
    };
    loadMarketing();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const username = form.username.trim();
    if (!username) {
      setUsernameStatus('idle');
      setUsernameMessage('');
      return;
    }
    if (username.length < 3 || username.length > 60 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
      setUsernameStatus('error');
      setUsernameMessage('Username minimal 3 karakter; gunakan huruf, angka, titik, garis bawah, atau strip.');
      return;
    }
    const controller = new AbortController();
    setUsernameStatus('checking');
    setUsernameMessage('');
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/auth/username-availability', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({ username }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Gagal memeriksa username.');
        setUsernameStatus(result.available ? 'available' : 'taken');
        setUsernameMessage(result.available ? 'Username tersedia.' : 'Username sudah digunakan.');
      } catch (error) {
        if (controller.signal.aborted) return;
        setUsernameStatus('error');
        setUsernameMessage(error instanceof Error ? error.message : 'Gagal memeriksa username.');
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [form.username]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage('');
    if (usernameStatus !== 'available') {
      setErrorMessage(usernameMessage || 'Pastikan username tersedia terlebih dahulu.');
      return;
    }
    if (!form.employeeId) {
      setErrorMessage('Pilih marketing pendamping untuk melanjutkan pendaftaran.');
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(form),
      });
      const result = await response.json();
      if (!response.ok) {
        setErrorMessage(result.error || 'Pendaftaran akun gagal.');
        return;
      }
      if (result.requiresEmailVerification) {
        setVerification({ challengeId: result.challengeId, emailHint: result.emailHint, expiresInMinutes: result.expiresInMinutes, emailSent: result.emailSent !== false });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const user = await refreshAuth();
      if (user?.role === 'KONSUMEN') {
        addToast('success', `Akun berhasil dibuat. Selamat datang, ${user.name}.`);
        navigate('/konsumen/dashboard', { replace: true });
      } else {
        addToast('success', 'Akun konsumen berhasil dibuat. Silakan masuk.');
        navigate('/login', { replace: true });
      }
    } catch {
      setErrorMessage('Tidak dapat terhubung ke server. Data Anda tetap tersimpan di formulir, silakan coba kembali.');
    } finally {
      setSubmitting(false);
    }
  };

  const usernameInvalid = usernameStatus === 'taken' || usernameStatus === 'error';
  const usernameHint = (
    <span className={cn('inline-flex items-center gap-1.5', usernameStatus === 'available' && 'font-medium text-success')} role="status" aria-live="polite">
      {usernameStatus === 'checking' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
      {usernameStatus === 'available' && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
      {usernameStatus === 'idle' ? 'Huruf, angka, titik, garis bawah, atau strip.' : usernameStatus === 'checking' ? 'Memeriksa ketersediaan…' : usernameMessage}
    </span>
  );
  const update = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));

  if (verification) {
    return (
      <div className="px-4 py-10 sm:px-6 sm:py-14">
        <div className="mx-auto max-w-md rounded-2xl border border-line bg-surface p-6 shadow-card sm:p-8">
          {!verification.emailSent && (
            <div className="mb-4"><Alert tone="warning">Akun sudah dibuat, tetapi email kode belum terkirim. Tekan "Kirim ulang kode" beberapa saat lagi.</Alert></div>
          )}
          <CodeVerificationForm
            title="Verifikasi email Anda"
            description={<>Akun berhasil dibuat. Masukkan kode 6 digit yang kami kirim ke <strong className="text-ink">{verification.emailHint}</strong> untuk mengaktifkan akun (berlaku {verification.expiresInMinutes} menit).</>}
            submitLabel="Aktifkan akun & masuk"
            onVerify={async (code) => {
              const data = await postJson<{ user: { name: string } }>('/api/auth/verify-email', { challengeId: verification.challengeId, code });
              await refreshAuth();
              addToast('success', `Email terverifikasi. Selamat datang, ${data.user.name}.`);
              navigate('/konsumen/dashboard', { replace: true });
            }}
            onResend={async () => {
              await postJson('/api/auth/verify-email/resend', { challengeId: verification.challengeId });
              setVerification({ ...verification, emailSent: true });
              return `Kode baru dikirim ke ${verification.emailHint}.`;
            }}
            onCancel={() => navigate('/login')}
            cancelLabel="Verifikasi nanti (masuk lewat halaman login)"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 py-10 sm:px-6 sm:py-14">
      <div className="mx-auto max-w-4xl">
        <div className="mb-8 animate-rise-in">
          <p className="text-eyebrow">Portal konsumen</p>
          <h1 className="mt-2 font-display text-3xl font-bold text-ink">Buat akun konsumen</h1>
          <p className="mt-2 max-w-xl text-ink-soft">Dengan akun ini Anda dapat mengajukan rumah, mengunggah dokumen KPR, dan memantau progresnya kapan saja.</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6 rounded-2xl border border-line bg-surface p-6 shadow-card sm:p-8" noValidate={false}>
          {errorMessage && <Alert tone="danger">{errorMessage}</Alert>}

          <FormSection step={1} title="Data diri" description="Dipakai untuk menentukan dokumen KPR yang perlu disiapkan.">
            <Field label="Nama lengkap" htmlFor="register-name" required hint="Sesuai KTP.">
              <Input id="register-name" required minLength={2} maxLength={120} autoComplete="name" value={form.name} onChange={(e) => update('name', e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Pekerjaan" htmlFor="register-employment" required>
                <Select id="register-employment" required value={form.employmentType} onChange={(e) => update('employmentType', e.target.value as CustomerEmploymentType)}>
                  <option value="KARYAWAN_PNS">Karyawan tetap / PNS</option>
                  <option value="WIRASWASTA">Wiraswasta</option>
                </Select>
              </Field>
              <Field label="Status perkawinan" htmlFor="register-marital" required>
                <Select id="register-marital" required value={form.maritalStatus} onChange={(e) => update('maritalStatus', e.target.value as CustomerMaritalStatus)}>
                  <option value="MENIKAH">Menikah</option>
                  <option value="BELUM_MENIKAH_CERAI">Belum menikah / cerai</option>
                </Select>
              </Field>
            </div>
          </FormSection>

          <FormSection step={2} title="Akun login" description="Username atau email dipakai untuk masuk ke portal.">
            <Field label="Username" htmlFor="register-username" required hint={!usernameInvalid ? usernameHint : undefined} error={usernameInvalid ? usernameMessage : null}>
              <div className="relative">
                <Input
                  id="register-username"
                  required
                  minLength={3}
                  maxLength={60}
                  pattern="[a-zA-Z0-9._\-]+"
                  autoComplete="username"
                  value={form.username}
                  onChange={(e) => update('username', e.target.value)}
                  invalid={usernameInvalid}
                  className="pr-10"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
                  {usernameStatus === 'available' && <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />}
                  {usernameInvalid && <XCircle className="h-4 w-4 text-danger" aria-hidden="true" />}
                </span>
              </div>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email" htmlFor="register-email" required>
                <Input id="register-email" required type="email" maxLength={180} autoComplete="email" value={form.email} onChange={(e) => update('email', e.target.value)} />
              </Field>
              <Field label="Nomor HP / WhatsApp" htmlFor="register-phone" required hint="Diawali 62 (awalan 0 otomatis menjadi 62), 12–14 angka.">
                <PhoneInput id="register-phone" required autoComplete="tel" value={form.phone} onValueChange={(value) => update('phone', value)} />
              </Field>
            </div>
            <Field label="Password" htmlFor="register-password" required hint={PASSWORD_POLICY_HINT}>
              <div className="relative">
                <Input id="register-password" required type={showPassword ? 'text' : 'password'} minLength={PASSWORD_MIN_LENGTH} maxLength={128} autoComplete="new-password" value={form.password} onChange={(e) => update('password', e.target.value)} className="pr-11" />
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
          </FormSection>

          <FormSection step={3} title="Marketing pendamping" description="Marketing PJ akan memandu survei dan pengajuan KPR Anda.">
            <Field
              label="Pilih marketing"
              htmlFor="register-marketing"
              required
              error={marketingError || (!loadingMarketing && marketingEmployees.length === 0 ? 'Belum tersedia pegawai aktif dengan jabatan Marketing.' : null)}
            >
              <Select id="register-marketing" required value={form.employeeId} onChange={(e) => update('employeeId', e.target.value)} disabled={loadingMarketing || marketingEmployees.length === 0}>
                <option value="">{loadingMarketing ? 'Memuat daftar marketing…' : 'Pilih marketing pendamping'}</option>
                {marketingEmployees.map((employee) => (
                  <option key={employee.id} value={employee.id}>{employee.name} — {employee.position}</option>
                ))}
              </Select>
            </Field>
          </FormSection>

          <div className="flex flex-col-reverse gap-4 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-ink-muted">
              Sudah punya akun? <Link to="/login" className="font-semibold text-brand-fg hover:underline">Masuk</Link>
            </p>
            <Button type="submit" size="lg" loading={submitting} disabled={usernameStatus !== 'available' || loadingMarketing || marketingEmployees.length === 0}>
              {submitting ? 'Membuat akun…' : 'Daftar & buat akun'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
