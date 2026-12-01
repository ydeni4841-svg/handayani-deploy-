import React, { useState } from 'react';
import { Download, ShieldCheck } from 'lucide-react';
import { useApp } from '../../context/AppContext';

/**
 * Backup aman (GET /api/admin/backup) tidak memuat hash password.
 * Backup lengkap untuk restore penuh (POST /api/admin/backup/full { password }) wajib konfirmasi password Admin.
 * Respons: 200 JSON | 401 password salah | 403 bukan Admin / akun tanpa password | 429 terlalu banyak percobaan.
 */
export function AdminBackupControls() {
  const { addToast } = useApp();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const close = () => {
    setOpen(false);
    setPassword('');
    setError('');
  };

  const downloadFull = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError('Masukkan password akun Anda.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/backup/full', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ password }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        setError(body.error || 'Backup lengkap gagal diunduh.');
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `backup-hck-lengkap-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      addToast('success', 'Backup lengkap diunduh. Simpan file ini di tempat yang aman.');
      close();
    } catch {
      setError('Koneksi terputus. Periksa jaringan lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <a href="/api/admin/backup" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-brand-strong text-xs font-semibold">
        <Download className="h-4 w-4" aria-hidden="true" />
        <span>Unduh Backup Aman (tanpa password)</span>
      </a>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-accent text-brand-fg text-xs font-semibold"
      >
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        <span>Backup Lengkap untuk Restore</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="full-backup-title">
          <form onSubmit={downloadFull} className="w-full max-w-sm rounded-xl bg-surface p-6 space-y-4 shadow-pop">
            <h3 id="full-backup-title" className="font-display text-base font-bold text-ink">Konfirmasi Backup Lengkap</h3>
            <p className="text-xs text-ink-soft">
              Backup lengkap memuat hash password seluruh akun dan hanya diperlukan untuk memulihkan sistem secara penuh.
              Masukkan ulang password Anda untuk melanjutkan.
            </p>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              aria-label="Password akun"
              maxLength={128}
              autoFocus
              className="w-full px-3 py-2 rounded-lg border border-line-strong text-sm"
            />
            {error && <p className="text-xs text-danger" role="alert">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={close} className="px-4 py-2 rounded-lg border border-line-strong text-xs font-semibold text-ink-soft">
                Batal
              </button>
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-brand text-white text-xs font-semibold disabled:opacity-50">
                {busy ? 'Memproses…' : 'Unduh'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
