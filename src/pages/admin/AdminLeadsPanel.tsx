import { useMemo, useState } from 'react';
import { Phone, Search, UserCheck } from 'lucide-react';
import { EmptyState, StatusLabel } from '../../components/ui/SharedUI';
import { useApp } from '../../context/AppContext';
import { isEligiblePj, LEAD_STATUS_LABELS } from '../../shared/domain';
import type { Employee, Lead } from '../../shared/types';

type AssignmentFilter = 'BELUM_DITUGASKAN' | 'SUDAH_DITUGASKAN' | 'SEMUA';

/**
 * Prospek dari website tidak memiliki Marketing PJ. Hanya Admin yang menugaskannya;
 * pegawai hanya melihat prospek yang sudah ditugaskan kepadanya.
 * Kontrak API: PUT /api/admin/leads/:id/assign { employeeId: string | null } → 200 { lead } | 400 | 403 | 404.
 */
export function AdminLeadsPanel({
  leads,
  employees,
  onReload,
}: {
  leads: Lead[];
  employees: Employee[];
  onReload: () => Promise<void>;
}) {
  const { addToast } = useApp();
  const [filter, setFilter] = useState<AssignmentFilter>('BELUM_DITUGASKAN');
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const marketingEmployees = useMemo(() => employees.filter(isEligiblePj), [employees]);
  const employeeName = (id?: string) => employees.find((employee) => employee.id === id)?.name;
  const unassignedCount = leads.filter((lead) => !lead.employeeId).length;

  const visibleLeads = useMemo(() => {
    const term = search.trim().toLowerCase();
    return leads
      .filter((lead) =>
        filter === 'SEMUA' ? true : filter === 'BELUM_DITUGASKAN' ? !lead.employeeId : Boolean(lead.employeeId)
      )
      .filter((lead) => !term || lead.name.toLowerCase().includes(term) || lead.phone.includes(term))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [leads, filter, search]);

  const assign = async (lead: Lead) => {
    const employeeId = selection[lead.id] ?? lead.employeeId ?? '';
    if (!employeeId) {
      addToast('error', 'Pilih Marketing PJ terlebih dahulu.');
      return;
    }
    setSavingId(lead.id);
    try {
      const response = await fetch(`/api/admin/leads/${encodeURIComponent(lead.id)}/assign`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ employeeId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        addToast('error', body.error || 'Gagal menugaskan prospek.');
        return;
      }
      addToast('success', body.unchanged ? 'Prospek sudah ditangani marketing tersebut.' : `Prospek ${lead.name} ditugaskan ke ${employeeName(employeeId) || 'marketing'}.`);
      setSelection((current) => {
        const next = { ...current };
        delete next[lead.id];
        return next;
      });
      await onReload();
    } catch {
      addToast('error', 'Koneksi terputus. Periksa jaringan lalu coba lagi.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="bg-surface rounded-xl border border-line p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-ink">Penugasan Prospek</h2>
          <p className="text-xs text-ink-muted mt-1">
            Prospek dari website hanya terlihat oleh Marketing PJ setelah Admin menugaskannya.
          </p>
        </div>
        <StatusLabel label={`${unassignedCount} belum ditugaskan`} tone={unassignedCount > 0 ? 'warning' : 'success'} />
      </div>

      <div className="flex flex-wrap gap-3">
        <label className="relative flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama atau nomor HP"
            aria-label="Cari prospek"
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-line-strong text-sm"
          />
        </label>
        <select
          value={filter}
          onChange={(event) => setFilter(event.target.value as AssignmentFilter)}
          aria-label="Filter penugasan"
          className="px-3 py-2 rounded-lg border border-line-strong text-sm"
        >
          <option value="BELUM_DITUGASKAN">Belum ditugaskan</option>
          <option value="SUDAH_DITUGASKAN">Sudah ditugaskan</option>
          <option value="SEMUA">Semua prospek</option>
        </select>
      </div>

      {marketingEmployees.length === 0 && (
        <p className="text-xs text-warning bg-warning-soft border border-warning/25 rounded-lg p-3">
          Belum ada pegawai aktif dengan jabatan Marketing. Tambahkan pegawai marketing agar prospek dapat ditugaskan.
        </p>
      )}

      {visibleLeads.length === 0 ? (
        <EmptyState
          title={filter === 'BELUM_DITUGASKAN' ? 'Semua prospek sudah ditugaskan' : 'Tidak ada prospek'}
          description="Prospek baru dari formulir website akan muncul di sini."
        />
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-line text-ink-muted">
                <th className="py-2 pr-4">Masuk</th>
                <th className="py-2 pr-4">Prospek</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Marketing PJ</th>
                <th className="py-2">Tugaskan ke</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {visibleLeads.map((lead) => {
                const selected = selection[lead.id] ?? lead.employeeId ?? '';
                const changed = selected !== (lead.employeeId ?? '');
                return (
                  <tr key={lead.id} className="align-top">
                    <td className="py-3 pr-4 whitespace-nowrap tabular-nums">{new Date(lead.createdAt).toLocaleString('id-ID')}</td>
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-brand-fg">{lead.name}</div>
                      <div className="flex items-center gap-1 text-ink-muted mt-0.5">
                        <Phone className="h-3 w-3" aria-hidden="true" />
                        <span className="tabular-nums">{lead.phone}</span>
                      </div>
                      {lead.message && <p className="text-ink-muted mt-1 max-w-xs line-clamp-2">{lead.message}</p>}
                    </td>
                    <td className="py-3 pr-4"><StatusLabel label={LEAD_STATUS_LABELS[lead.status] || lead.status} tone="info" /></td>
                    <td className="py-3 pr-4">
                      {lead.employeeId ? employeeName(lead.employeeId) || 'Pegawai tidak ditemukan' : <span className="text-warning font-semibold">Belum ditugaskan</span>}
                    </td>
                    <td className="py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selected}
                          onChange={(event) => setSelection((current) => ({ ...current, [lead.id]: event.target.value }))}
                          aria-label={`Marketing PJ untuk ${lead.name}`}
                          className="px-2 py-1.5 rounded-lg border border-line-strong text-xs min-w-[160px]"
                        >
                          <option value="">Pilih marketing…</option>
                          {marketingEmployees.map((employee) => (
                            <option key={employee.id} value={employee.id}>{employee.name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => assign(lead)}
                          disabled={!selected || !changed || savingId === lead.id}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand text-white text-xs font-semibold disabled:opacity-40"
                        >
                          <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          {savingId === lead.id ? 'Menyimpan…' : lead.employeeId ? 'Pindahkan' : 'Tugaskan'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
