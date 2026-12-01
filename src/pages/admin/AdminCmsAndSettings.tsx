import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  AuditLog,
  Employee,
  FaqItem,
  JobApplication,
  JobVacancy,
  NewsArticle,
  RoleName,
  RolePermission,
} from '../../shared/types';
import { SafeImage, StatusLabel, UserAvatar } from '../../components/ui/SharedUI';
import { ImageUploadField } from '../../components/shared/ImageUploadField';
import { PERMISSION_CATALOG, PERMISSION_GROUPS, isRoleLocked } from '../../shared/permissions';

const DEFAULT_NEWS_CATEGORIES = ['Progres Proyek', 'Edukasi KPR'];

export function AdminNewsPanel({ news, onReload }: { news: NewsArticle[]; onReload: () => Promise<void> }) {
  const { addToast, refreshPublicData } = useApp();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Progres Proyek');
  const [content, setContent] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const categoryOptions = Array.from(
    new Set([...DEFAULT_NEWS_CATEGORIES, ...news.map((article) => article.category.trim()).filter(Boolean)]),
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thumbnailUrl) {
      addToast('error', 'Unggah foto yang sesuai dengan isi berita terlebih dahulu.');
      return;
    }
    setSaving(true);
    try {
      const resp = await fetch('/api/admin/news', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ title, category, content, thumbnailUrl, published: true }),
      });
      const result = await resp.json();
      if (resp.ok) {
        addToast('success', 'Berita dan foto berhasil diterbitkan.');
        setTitle('');
        setContent('');
        setThumbnailUrl('');
        await Promise.all([onReload(), refreshPublicData()]);
      } else {
        addToast('error', result.error || 'Gagal menerbitkan berita.');
      }
    } catch {
      addToast('error', 'Terjadi kesalahan jaringan saat menerbitkan berita.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const resp = await fetch(`/api/admin/news/${id}`, { method: 'DELETE', credentials: 'include' });
    if (resp.ok) {
      addToast('info', 'Berita dihapus.');
      await Promise.all([onReload(), refreshPublicData()]);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleCreate} className="bg-surface rounded-xl border border-line p-6 max-w-2xl space-y-4">
        <h2 className="font-display text-lg font-bold text-ink">Terbitkan Berita Baru</h2>
        <div>
          <label htmlFor="an-title" className="block text-xs font-semibold mb-1">Judul Berita *</label>
          <input id="an-title" required value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
        </div>
        <div>
          <label htmlFor="an-cat" className="block text-xs font-semibold mb-1">Kategori *</label>
          <select id="an-cat" required value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm bg-surface">
            {categoryOptions.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </div>
        <ImageUploadField
          id="an-photo"
          label="Foto Berita * (pilih gambar yang sesuai dengan isi artikel)"
          value={thumbnailUrl}
          onChange={setThumbnailUrl}
          successMessage="Foto berita berhasil diunggah. Klik Publikasikan agar tersimpan bersama artikel."
        />
        <div>
          <label htmlFor="an-body" className="block text-xs font-semibold mb-1">Isi Artikel *</label>
          <textarea id="an-body" required rows={4} value={content} onChange={(e) => setContent(e.target.value)} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
        </div>
        <button type="submit" disabled={saving || !thumbnailUrl} className="px-5 py-2 rounded-lg bg-brand text-white text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50">
          {saving ? 'Menerbitkan...' : 'Publikasikan'}
        </button>
      </form>

      <div className="bg-surface rounded-xl border border-line p-6">
        <h3 className="font-display text-base font-bold text-ink mb-4">Daftar Berita</h3>
        <div className="divide-y divide-line">
          {news.map((n) => (
            <div key={n.id} className="py-3 flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-3">
                  <SafeImage src={n.thumbnailUrl} alt={n.title} className="h-12 w-16 rounded object-cover border border-line" />
                  <div>
                    <p className="font-semibold text-sm text-brand-fg">{n.title}</p>
                    <p className="text-xs text-ink-muted">{n.category} · {n.publishedAt}</p>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(n.id)}
                className="text-xs font-semibold text-danger hover:underline shrink-0"
              >
                Hapus
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminFaqPanel({ faqs, onReload }: { faqs: FaqItem[]; onReload: () => Promise<void> }) {
  const { addToast, refreshPublicData } = useApp();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await fetch('/api/admin/faqs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ question, answer }),
    });
    if (resp.ok) {
      addToast('success', 'FAQ ditambahkan.');
      setQuestion('');
      setAnswer('');
      await Promise.all([onReload(), refreshPublicData()]);
    }
  };

  const handleDelete = async (id: string) => {
    const resp = await fetch(`/api/admin/faqs/${id}`, { method: 'DELETE', credentials: 'include' });
    if (resp.ok) {
      await Promise.all([onReload(), refreshPublicData()]);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleAdd} className="bg-surface rounded-xl border border-line p-6 max-w-2xl space-y-4">
        <h2 className="font-display text-lg font-bold text-ink">Tambah FAQ</h2>
        <div>
          <label htmlFor="fq-q" className="block text-xs font-semibold mb-1">Pertanyaan *</label>
          <input id="fq-q" required value={question} onChange={(e) => setQuestion(e.target.value)} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
        </div>
        <div>
          <label htmlFor="fq-a" className="block text-xs font-semibold mb-1">Jawaban *</label>
          <textarea id="fq-a" required rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
        </div>
        <button type="submit" className="px-5 py-2 rounded-lg bg-brand text-white text-sm font-semibold">
          Simpan FAQ
        </button>
      </form>
      <div className="bg-surface rounded-xl border border-line p-6 divide-y divide-line">
        {faqs.map((f) => (
          <div key={f.id} className="py-3 flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-brand-fg">{f.question}</p>
              <p className="text-xs text-ink-soft mt-1">{f.answer}</p>
            </div>
            <button type="button" onClick={() => handleDelete(f.id)} className="text-xs font-semibold text-danger">
              Hapus
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminCareerPanel({
  vacancies,
  applications,
  onReload,
}: {
  vacancies: JobVacancy[];
  applications: JobApplication[];
  onReload: () => Promise<void>;
}) {
  const { addToast, refreshPublicData } = useApp();
  const [title, setTitle] = useState('');
  const [department, setDepartment] = useState('Pemasaran');
  const [description, setDescription] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await fetch('/api/admin/vacancies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ title, department, description, requirements: ['Sesuai kebutuhan posisi'] }),
    });
    if (resp.ok) {
      addToast('success', 'Lowongan baru dibuat.');
      setTitle('');
      setDescription('');
      await Promise.all([onReload(), refreshPublicData()]);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleCreate} className="bg-surface rounded-xl border border-line p-6 max-w-2xl space-y-4">
        <h2 className="font-display text-lg font-bold text-ink">Buka Lowongan Kerja</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="jv-title" className="block text-xs font-semibold mb-1">Nama Posisi *</label>
            <input id="jv-title" required value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="jv-dept" className="block text-xs font-semibold mb-1">Divisi *</label>
            <input id="jv-dept" required value={department} onChange={(e) => setDepartment(e.target.value)} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
          </div>
        </div>
        <div>
          <label htmlFor="jv-desc" className="block text-xs font-semibold mb-1">Deskripsi Pekerjaan</label>
          <textarea id="jv-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm" />
        </div>
        <button type="submit" className="px-5 py-2 rounded-lg bg-brand text-white text-sm font-semibold">
          Tambah Lowongan
        </button>
      </form>

      <div className="bg-surface rounded-xl border border-line p-6">
        <h3 className="font-display text-base font-bold text-ink mb-4">
          Lowongan Aktif ({vacancies.length}) & Pelamar ({applications.length})
        </h3>
        {applications.length === 0 ? (
          <p className="text-sm text-ink-muted">Belum ada pelamar masuk.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-line text-xs text-ink-muted">
                  <th className="py-2 pr-4">Pelamar</th>
                  <th className="py-2 pr-4">Posisi</th>
                  <th className="py-2 pr-4">Kontak</th>
                  <th className="py-2">CV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {applications.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2.5 pr-4 font-semibold">{a.applicantName}</td>
                    <td className="py-2.5 pr-4">{a.vacancyTitle}</td>
                    <td className="py-2.5 pr-4 text-xs">{a.email} · {a.phone}</td>
                    <td className="py-2.5 text-xs">{a.cvOriginalName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function AdminRolesAndAuditPanel({
  mode,
  roles,
  employees = [],
  auditLogs,
  photoUrls = {},
  onReload,
}: {
  mode: 'roles' | 'audit';
  roles: RolePermission[];
  employees?: Employee[];
  auditLogs: AuditLog[];
  /** userId → URL foto profil (null/absen = tanpa foto, tampilkan inisial tanpa request). */
  photoUrls?: Record<string, string | null | undefined>;
  onReload: () => Promise<void>;
}) {
  if (mode === 'roles') return <RolePermissionsEditor roles={roles} employees={employees} photoUrls={photoUrls} onReload={onReload} />;
  return <AuditLogTable initialLogs={auditLogs} photoUrls={photoUrls} />;
}

/**
 * Menampilkan audit terbaru dari overview, lalu memuat riwayat lebih lama dari arsip lengkap.
 * Kontrak API: GET /api/admin/audit-logs?before=<ISO>&limit=100 → 200 { logs, hasMore } | 400 | 403 | 503.
 */
function AuditLogTable({ initialLogs, photoUrls }: { initialLogs: AuditLog[]; photoUrls: Record<string, string | null | undefined> }) {
  const { addToast } = useApp();
  const [olderLogs, setOlderLogs] = useState<AuditLog[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const seen = new Set<string>();
  const logs = [...initialLogs, ...olderLogs].filter((log) => (seen.has(log.id) ? false : (seen.add(log.id), true)));

  const loadOlder = async () => {
    const oldest = logs[logs.length - 1];
    if (!oldest) return;
    setLoadingMore(true);
    try {
      const response = await fetch(`/api/admin/audit-logs?before=${encodeURIComponent(oldest.createdAt)}&limit=100`, {
        credentials: 'include',
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        addToast('error', body.error || 'Gagal memuat riwayat audit.');
        return;
      }
      setOlderLogs((current) => [...current, ...(body.logs as AuditLog[])]);
      setHasMore(Boolean(body.hasMore));
    } catch {
      addToast('error', 'Koneksi terputus. Periksa jaringan lalu coba lagi.');
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="bg-surface rounded-xl border border-line p-6">
      <h2 className="font-display text-lg font-bold text-ink mb-4">Audit Log Sistem (Read-Only)</h2>
      <div className="relative overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead>
            <tr className="border-b border-line text-ink-muted">
              <th className="py-2 pr-4">Waktu</th>
              <th className="py-2 pr-4">Aktor</th>
              <th className="py-2 pr-4">Tindakan</th>
              <th className="py-2 pr-4">Entitas</th>
              <th className="py-2">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {logs.map((log) => (
              <tr key={log.id}>
                <td className="py-2 pr-4 whitespace-nowrap">{new Date(log.createdAt).toLocaleString('id-ID')}</td>
                <td className="py-2 pr-4">
                  <div className="flex items-center gap-2">
                    <UserAvatar
                      src={photoUrls[log.actorUserId] ?? null}
                      name={log.actorName}
                      className="h-7 w-7 shrink-0"
                    />
                    <span className="font-semibold text-brand-fg">{log.actorName} ({log.actorRole})</span>
                  </div>
                </td>
                <td className="py-2 pr-4"><StatusLabel label={log.action} tone="info" /></td>
                <td className="py-2 pr-4">{log.entity} ({log.entityId})</td>
                <td className="py-2 font-mono">{log.ipAddress}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex justify-center">
        {hasMore ? (
          <button
            type="button"
            onClick={loadOlder}
            disabled={loadingMore || logs.length === 0}
            className="px-4 py-2 rounded-lg border border-line-strong text-xs font-semibold text-brand-fg disabled:opacity-50"
          >
            {loadingMore ? 'Memuat…' : 'Muat riwayat lebih lama'}
          </button>
        ) : (
          <p className="text-xs text-ink-muted">Seluruh riwayat audit sudah ditampilkan.</p>
        )}
      </div>
    </div>
  );
}


const ROLE_TAB_LABELS: Record<RoleName, string> = { ADMIN: 'Admin', PEGAWAI: 'Pegawai', KONSUMEN: 'Konsumen' };
const DEFAULT_EMPLOYEE_TARGET = '__default__';
// Pilihan terakhir disimpan agar tidak kembali ke awal saat panel dimuat ulang setelah menyimpan.
const lastPermissionSelection: { role: RoleName; target: string } = { role: 'PEGAWAI', target: DEFAULT_EMPLOYEE_TARGET };

function RolePermissionsEditor({
  roles,
  employees,
  photoUrls,
  onReload,
}: {
  roles: RolePermission[];
  employees: Employee[];
  photoUrls: Record<string, string | null | undefined>;
  onReload: () => Promise<void>;
}) {
  const { addToast } = useApp();
  const [selectedRole, setSelectedRole] = useState<RoleName>(lastPermissionSelection.role);
  const [employeeTarget, setEmployeeTarget] = useState<string>(lastPermissionSelection.target);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [draft, setDraft] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);

  const catalog = PERMISSION_CATALOG[selectedRole];
  const locked = isRoleLocked(selectedRole);
  const rolePermissions = roles.find((r) => r.id === selectedRole)?.permissions || [];
  const selectedEmployee = selectedRole === 'PEGAWAI' && employeeTarget !== DEFAULT_EMPLOYEE_TARGET
    ? employees.find((e) => e.id === employeeTarget)
    : undefined;
  const pegawaiDefault = roles.find((r) => r.id === 'PEGAWAI')?.permissions || [];
  const savedPermissions = selectedEmployee ? selectedEmployee.permissions ?? pegawaiDefault : rolePermissions;
  const checked = draft ?? savedPermissions;
  const dirty = draft !== null && (draft.length !== savedPermissions.length || draft.some((key) => !savedPermissions.includes(key)));
  const sortedEmployees = [...employees].sort((a, b) => a.name.localeCompare(b.name, 'id'));
  const query = employeeSearch.trim().toLowerCase();
  const visibleEmployees = sortedEmployees.filter((e) => `${e.name} ${e.position}`.toLowerCase().includes(query));

  const confirmDiscard = () => !dirty || window.confirm('Perubahan hak akses belum disimpan. Buang perubahan?');
  const selectRole = (role: RoleName) => {
    if (role === selectedRole || !confirmDiscard()) return;
    setSelectedRole(role);
    setEmployeeTarget(DEFAULT_EMPLOYEE_TARGET);
    Object.assign(lastPermissionSelection, { role, target: DEFAULT_EMPLOYEE_TARGET });
    setDraft(null);
  };
  const selectEmployee = (id: string) => {
    if (id === employeeTarget || !confirmDiscard()) return;
    setEmployeeTarget(id);
    lastPermissionSelection.target = id;
    setDraft(null);
  };
  const toggle = (key: string) => {
    if (locked) return;
    setDraft(checked.includes(key) ? checked.filter((k) => k !== key) : [...checked, key]);
  };

  const submit = async (permissions: string[] | null) => {
    setSaving(true);
    try {
      const resp = selectedEmployee
        ? await fetch(`/api/admin/employees/${encodeURIComponent(selectedEmployee.id)}/permissions`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ permissions }),
          })
        : await fetch('/api/admin/roles', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ roleId: selectedRole, permissions }),
          });
      const result = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        addToast('error', result.error || 'Hak akses gagal disimpan.');
        return;
      }
      addToast('success', selectedEmployee
        ? permissions === null
          ? `Hak akses ${selectedEmployee.name} dikembalikan ke default pegawai.`
          : `Hak akses ${selectedEmployee.name} diperbarui.`
        : `Hak akses role ${ROLE_TAB_LABELS[selectedRole]} diperbarui.`);
      setDraft(null);
      await onReload();
    } catch {
      addToast('error', 'Gagal terhubung ke server.');
    } finally {
      setSaving(false);
    }
  };

  const targetTitle = selectedEmployee
    ? selectedEmployee.name
    : selectedRole === 'PEGAWAI'
      ? 'Default Semua Pegawai'
      : roles.find((r) => r.id === selectedRole)?.label || ROLE_TAB_LABELS[selectedRole];

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-line bg-surface p-6">
        <h2 className="font-display text-lg font-bold text-ink">Pengaturan Hak Akses (RBAC)</h2>
        <p className="mt-1 text-sm text-ink-muted">Pilih role, lalu centang izin yang diberikan.</p>
        <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Pilih role">
          {(['PEGAWAI', 'KONSUMEN'] as RoleName[]).map((role) => (
            <button
              key={role}
              type="button"
              role="tab"
              aria-selected={selectedRole === role}
              onClick={() => selectRole(role)}
              className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors ${
                selectedRole === role ? 'border-brand bg-brand text-white' : 'border-line-strong bg-surface text-ink-soft hover:bg-canvas'
              }`}
            >
              {ROLE_TAB_LABELS[role]}
              {isRoleLocked(role) && <Lock className="h-3.5 w-3.5" aria-label="Terkunci" />}
            </button>
          ))}
        </div>
      </div>

      <div className={`grid gap-5 ${selectedRole === 'PEGAWAI' ? 'lg:grid-cols-[300px_minmax(0,1fr)]' : ''}`}>
        {selectedRole === 'PEGAWAI' && (
          <aside className="rounded-xl border border-line bg-surface p-4" aria-label="Daftar nama pegawai">
            <h3 className="text-sm font-bold text-brand-fg">Daftar Pegawai</h3>
            <input
              type="search"
              value={employeeSearch}
              onChange={(e) => setEmployeeSearch(e.target.value)}
              placeholder="Cari nama pegawai..."
              aria-label="Cari nama pegawai"
              className="mt-3 w-full rounded-lg border border-line-strong px-3 py-2 text-sm"
            />
            <ul className="mt-3 max-h-[420px] space-y-1 overflow-y-auto">
              <li>
                <button
                  type="button"
                  onClick={() => selectEmployee(DEFAULT_EMPLOYEE_TARGET)}
                  aria-pressed={employeeTarget === DEFAULT_EMPLOYEE_TARGET}
                  className={`w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    employeeTarget === DEFAULT_EMPLOYEE_TARGET ? 'bg-brand text-white' : 'text-ink-soft hover:bg-canvas'
                  }`}
                >
                  <span className="block font-semibold">Default Semua Pegawai</span>
                  <span className={`block text-xs ${employeeTarget === DEFAULT_EMPLOYEE_TARGET ? 'text-line-strong' : 'text-ink-muted'}`}>
                    Berlaku untuk pegawai tanpa hak akses khusus
                  </span>
                </button>
              </li>
              {visibleEmployees.map((emp) => {
                const active = employeeTarget === emp.id;
                return (
                  <li key={emp.id}>
                    <button
                      type="button"
                      onClick={() => selectEmployee(emp.id)}
                      aria-pressed={active}
                      aria-label={`Pilih pegawai ${emp.name}`}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                        active ? 'bg-brand text-white' : 'text-ink-soft hover:bg-canvas'
                      }`}
                    >
                      <UserAvatar src={photoUrls[emp.userId] ?? null} name={emp.name} className="h-8 w-8 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{emp.name}</span>
                        <span className={`block truncate text-xs ${active ? 'text-line-strong' : 'text-ink-muted'}`}>
                          {emp.position}{emp.isActive ? '' : ' · Nonaktif'}
                        </span>
                      </span>
                      {emp.permissions && (
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${active ? 'bg-white/20 text-white' : 'bg-warning-soft text-warning'}`}>
                          Khusus
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
              {visibleEmployees.length === 0 && <li className="px-3 py-2 text-xs text-ink-muted">Pegawai tidak ditemukan.</li>}
            </ul>
          </aside>
        )}

        <section className="rounded-xl border border-line bg-surface p-6" aria-label={`Daftar izin ${targetTitle}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-ink">Daftar Izin — {targetTitle}</h3>
              <p className="mt-0.5 text-xs text-ink-muted">
                {checked.length} dari {catalog.length} izin aktif
                {selectedEmployee && (selectedEmployee.permissions ? ' · Hak akses khusus' : ' · Mengikuti default pegawai')}
              </p>
            </div>
            {!locked && (
              <div className="flex gap-2 text-xs">
                <button type="button" disabled={saving} onClick={() => setDraft(catalog.map((p) => p.key))} className="rounded-md border border-line-strong px-2.5 py-1.5 font-semibold text-ink-soft hover:bg-canvas">
                  Pilih Semua
                </button>
                <button type="button" disabled={saving} onClick={() => setDraft([])} className="rounded-md border border-line-strong px-2.5 py-1.5 font-semibold text-ink-soft hover:bg-canvas">
                  Kosongkan
                </button>
              </div>
            )}
          </div>

          {selectedRole === 'PEGAWAI' && (
            <p role="note" className="mt-4 rounded-lg border border-line bg-canvas p-3 text-xs text-ink-soft">
              Izin langsung berlaku di server. Menu pegawai diperbarui saat pegawai memuat ulang halaman atau login kembali.
            </p>
          )}
          {locked && (
            <div role="note" className="mt-4 flex items-start gap-2 rounded-lg border border-line bg-canvas p-3 text-sm text-ink-soft">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Hak akses akun konsumen bersifat tetap dan tidak dapat diubah oleh admin.
            </div>
          )}

          <div className="mt-4 space-y-5">
            {PERMISSION_GROUPS[selectedRole].map((group) => {
              const groupChecked = group.items.filter((perm) => checked.includes(perm.key)).length;
              return (
                <fieldset key={group.title} disabled={locked || saving} aria-label={group.title}>
                  <legend className="w-full">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-brand-fg">{group.title}</span>
                      <span className="text-xs text-ink-muted">{groupChecked}/{group.items.length} dicentang</span>
                    </span>
                    {group.description && <span className="mt-0.5 block text-xs text-ink-muted">{group.description}</span>}
                  </legend>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {group.items.map((perm) => {
                      const isChecked = checked.includes(perm.key);
                      return (
                        <label
                          key={perm.key}
                          className={`flex items-start gap-3 rounded-lg border p-3 text-sm transition-colors ${
                            locked
                              ? 'cursor-not-allowed border-line bg-canvas opacity-70'
                              : isChecked
                                ? 'cursor-pointer border-brand/40 bg-brand/5'
                                : 'cursor-pointer border-line hover:bg-canvas'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={locked}
                            onChange={() => toggle(perm.key)}
                            data-permission={perm.key}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-brand"
                          />
                          <span className="min-w-0">
                            <span className="block font-semibold text-ink">{perm.label}</span>
                            <span className="block text-xs text-ink-muted">{perm.description}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
          </div>

          {!locked && (
            <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
              {selectedEmployee?.permissions && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void submit(null)}
                  className="mr-auto rounded-lg border border-line-strong px-4 py-2 text-sm font-medium text-ink-soft hover:bg-canvas disabled:opacity-50"
                >
                  Kembalikan ke Default
                </button>
              )}
              <button
                type="button"
                disabled={!dirty || saving}
                onClick={() => setDraft(null)}
                className="rounded-lg bg-canvas px-4 py-2 text-sm font-medium text-ink-soft hover:bg-line disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!dirty || saving}
                onClick={() => void submit(checked)}
                className="rounded-lg bg-brand px-5 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Hak Akses'}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
