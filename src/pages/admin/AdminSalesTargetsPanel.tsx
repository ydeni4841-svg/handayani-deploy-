import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Save, Target } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useRealtimeRefresh } from '../../lib/realtime';
import { Alert, Badge, Button, Card, IconButton, Input, NumberInput, SectionHeader, Skeleton, TableShell } from '../../components/ui/primitives';
import { SALES_TARGET_MAX_UNITS, formatSalesPeriod, isValidSalesPeriod, type SalesTargetSource } from '../../shared/domain';

/**
 * Target penjualan bulanan (jumlah unit) per pegawai, di menu Pegawai dashboard Admin.
 * Kontrak API:
 *   GET /api/admin/sales-targets?period=YYYY-MM → 200 { period, currentPeriod, rows[] }
 *   PUT /api/admin/sales-targets { period, targets: [{ employeeId, targetUnits }] } → 200 { period, rows[] } | 400 | 403
 * Bulan yang belum diisi mengikuti target bulan terakhir sebelumnya. Capaian = penjualan aktif
 * yang tanggal penjualannya jatuh di bulan tersebut.
 */

interface TargetRow {
  employeeId: string;
  name: string;
  position: string;
  targetUnits: number;
  source: SalesTargetSource;
  fromPeriod?: string;
  achievedUnits: number;
  achievementPct: number | null;
}

function shiftPeriod(period: string, months: number): string {
  const [year, month] = period.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function sourceBadge(row: TargetRow) {
  if (row.source === 'SET') return <Badge tone="success" icon={false}>Ditetapkan</Badge>;
  if (row.source === 'INHERITED') return <Badge tone="info" icon={false}>Mengikuti {formatSalesPeriod(row.fromPeriod || '')}</Badge>;
  return <Badge tone="neutral" icon={false}>Target bawaan</Badge>;
}

export function AdminSalesTargetsPanel() {
  const { addToast } = useApp();
  const [period, setPeriod] = useState('');
  const [currentPeriod, setCurrentPeriod] = useState('');
  const [rows, setRows] = useState<TargetRow[] | null>(null);
  /** Hanya nilai yang diubah Admin; pembaruan real-time tidak menimpanya. */
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (target: string, background = false) => {
    try {
      const response = await fetch(`/api/admin/sales-targets${target ? `?period=${encodeURIComponent(target)}` : ''}`, { credentials: 'include' });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Gagal memuat target penjualan.');
      setRows(json.rows);
      setCurrentPeriod(json.currentPeriod);
      if (!target) setPeriod(json.period);
      setLoadError('');
    } catch (error) {
      if (!background) setLoadError(error instanceof Error ? error.message : 'Gagal memuat target penjualan.');
    }
  }, []);

  useEffect(() => {
    void load(period);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period]);
  // Real-time: penjualan baru atau target yang diubah Admin lain langsung terlihat.
  useRealtimeRefresh(() => load(period, true));

  const dirtyIds = useMemo(
    () => (rows ?? []).filter((row) => drafts[row.employeeId] !== undefined && drafts[row.employeeId] !== row.targetUnits).map((row) => row.employeeId),
    [rows, drafts]
  );
  const hasUnconfirmed = (rows ?? []).some((row) => row.source !== 'SET');
  const invalid = Object.values(drafts).some((value) => !Number.isInteger(value) || value < 0 || value > SALES_TARGET_MAX_UNITS);
  const totals = useMemo(() => {
    const list = rows ?? [];
    const target = list.reduce((sum, row) => sum + (drafts[row.employeeId] ?? row.targetUnits), 0);
    const achieved = list.reduce((sum, row) => sum + row.achievedUnits, 0);
    return { target, achieved, pct: target > 0 ? Math.round((achieved / target) * 100) : null };
  }, [rows, drafts]);

  const changePeriod = (next: string) => {
    if (!isValidSalesPeriod(next) || next === period) return;
    if (dirtyIds.length > 0 && !window.confirm('Perubahan target belum disimpan. Pindah bulan dan buang perubahan?')) return;
    setDrafts({});
    setRows(null);
    setPeriod(next);
  };

  const save = async () => {
    if (!rows || rows.length === 0 || invalid) return;
    setSaving(true);
    try {
      const response = await fetch('/api/admin/sales-targets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        // Semua baris dikirim: bulan ini menjadi "ditetapkan" dan tidak lagi mengikuti bulan sebelumnya.
        body: JSON.stringify({ period, targets: rows.map((row) => ({ employeeId: row.employeeId, targetUnits: drafts[row.employeeId] ?? row.targetUnits })) }),
      });
      const json = await response.json();
      if (!response.ok) {
        addToast('error', json.error || 'Gagal menyimpan target.');
        return;
      }
      setRows(json.rows);
      setDrafts({});
      addToast('success', `Target ${formatSalesPeriod(period)} disimpan.`);
    } catch {
      addToast('error', 'Gagal terhubung ke server. Target belum tersimpan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <SectionHeader
        title={<span className="inline-flex items-center gap-2"><Target className="h-5 w-5 text-brand" aria-hidden="true" />Target penjualan bulanan</span>}
        description="Target jumlah unit per pegawai. Bulan yang belum diisi mengikuti target bulan terakhir. Capaian dihitung dari penjualan pada bulan tanggal penjualannya."
      />

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-1">
          <IconButton icon={ChevronLeft} label="Bulan sebelumnya" onClick={() => period && changePeriod(shiftPeriod(period, -1))} />
          <label htmlFor="sales-target-period" className="sr-only">Bulan target</label>
          <Input id="sales-target-period" type="month" value={period} onChange={(event) => changePeriod(event.target.value)} className="w-44" />
          <IconButton icon={ChevronRight} label="Bulan berikutnya" onClick={() => period && changePeriod(shiftPeriod(period, 1))} />
        </div>
        {period && currentPeriod && period !== currentPeriod && (
          <Button variant="ghost" size="sm" onClick={() => changePeriod(currentPeriod)}>Bulan ini</Button>
        )}
        <p className="text-sm text-ink-muted">
          {period ? formatSalesPeriod(period) : ''}
          {totals.target > 0 && <> · total {totals.achieved}/{totals.target} unit{totals.pct !== null ? ` (${totals.pct}%)` : ''}</>}
        </p>
      </div>

      {loadError && <div className="mt-4"><Alert tone="danger">{loadError}</Alert></div>}
      {!loadError && !rows && <div className="mt-4 space-y-2"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>}
      {rows && rows.length === 0 && <p className="mt-4 text-sm text-ink-muted">Belum ada pegawai aktif.</p>}

      {rows && rows.length > 0 && (
        <>
          {hasUnconfirmed && (
            <div className="mt-4">
              <Alert tone="info">Sebagian target bulan ini belum ditetapkan (masih mengikuti bulan sebelumnya/target bawaan). Tekan Simpan untuk menetapkannya.</Alert>
            </div>
          )}
          <TableShell className="mt-4">
            <thead className="border-b border-line bg-canvas text-xs text-ink-muted">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">Pegawai</th>
                <th scope="col" className="px-4 py-3 font-semibold">Target (unit)</th>
                <th scope="col" className="px-4 py-3 font-semibold">Terjual</th>
                <th scope="col" className="px-4 py-3 font-semibold">Capaian</th>
                <th scope="col" className="px-4 py-3 font-semibold">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((row) => {
                const value = drafts[row.employeeId] ?? row.targetUnits;
                const pct = value > 0 ? Math.round((row.achievedUnits / value) * 100) : null;
                const rowInvalid = !Number.isInteger(value) || value < 0 || value > SALES_TARGET_MAX_UNITS;
                return (
                  <tr key={row.employeeId}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink">{row.name}</p>
                      <p className="text-xs text-ink-muted">{row.position}</p>
                    </td>
                    <td className="px-4 py-3">
                      <label htmlFor={`target-${row.employeeId}`} className="sr-only">Target unit {row.name}</label>
                      <NumberInput
                        id={`target-${row.employeeId}`}
                        inputMode="numeric"
                        min={0}
                        max={SALES_TARGET_MAX_UNITS}
                        step={1}
                        value={value}
                        invalid={rowInvalid}
                        onValueChange={(next) => setDrafts((current) => ({ ...current, [row.employeeId]: next }))}
                        className="w-24"
                      />
                    </td>
                    <td className="px-4 py-3 tabular-nums text-ink">{row.achievedUnits} unit</td>
                    <td className="px-4 py-3">
                      {pct === null ? (
                        <span className="text-xs text-ink-muted">Tanpa target</span>
                      ) : (
                        <div className="w-32">
                          <p className="text-sm font-semibold tabular-nums text-ink">{pct}%</p>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={Math.min(pct, 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`Capaian ${row.name}`}>
                            <div className={pct >= 100 ? 'h-full bg-success' : 'h-full bg-brand'} style={{ width: `${Math.min(pct, 100)}%` }} />
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">{dirtyIds.includes(row.employeeId) ? <Badge tone="warning" icon={false}>Belum disimpan</Badge> : sourceBadge(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </TableShell>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            {invalid && <p className="text-sm text-danger">Target harus bilangan bulat 0–{SALES_TARGET_MAX_UNITS.toLocaleString('id-ID')}.</p>}
            {dirtyIds.length > 0 && <Button variant="ghost" onClick={() => setDrafts({})} disabled={saving}>Batal</Button>}
            <Button icon={Save} loading={saving} disabled={invalid || (!dirtyIds.length && !hasUnconfirmed)} onClick={() => void save()}>
              Simpan target {period ? formatSalesPeriod(period) : ''}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
