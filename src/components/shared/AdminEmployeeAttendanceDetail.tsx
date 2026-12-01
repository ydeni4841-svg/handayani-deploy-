import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, FileText, ImageOff } from 'lucide-react';
import { AttendanceProofViewer } from './AttendanceProofViewer';
import { DocumentViewer } from './DocumentViewer';
import type { Employee, EmployeeAttendance, UserAccount } from '../../shared/types';
import { UserAvatar } from '../ui/SharedUI';
import { Button, Td, Th, cn } from '../ui/primitives';
import {
  ROW_STATUS_LABELS,
  ROW_STATUS_ORDER,
  attendanceCsv,
  buildAttendanceRows,
  countByStatus,
  formatJakartaTime,
  formatRowDate,
  photoCell,
  rowNotes,
  type AttendanceRow,
  type AttendanceRowStatus,
} from '../../lib/attendanceTable';

interface AttendanceMonthData {
  month: string;
  today: string;
  employeeStartDate: string;
  records: EmployeeAttendance[];
  daysOff?: Record<string, string>;
}

const STATUS_COLORS: Record<AttendanceRowStatus, string> = {
  HADIR: 'border-success/30 bg-success-soft text-success',
  TERLAMBAT: 'border-warning/30 bg-warning-soft text-warning',
  IZIN: 'border-brand/30 bg-brand-soft text-brand-fg',
  SAKIT: 'border-danger/30 bg-danger-soft text-danger',
  DITOLAK: 'border-danger/40 bg-surface text-danger',
  TIDAK_MASUK: 'border-line-strong bg-canvas text-ink-soft',
  LIBUR: 'border-line bg-surface text-ink-muted',
};

function getJakartaMonth(): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  const year = parts.find((part) => part.type === 'year')?.value || '';
  const month = parts.find((part) => part.type === 'month')?.value || '';
  return `${year}-${month}`;
}

function StatusBadge({ status }: { status: AttendanceRowStatus }) {
  return (
    <span className={cn('inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold', STATUS_COLORS[status])}>
      {ROW_STATUS_LABELS[status]}
    </span>
  );
}

type Viewing =
  | { kind: 'photo'; record: EmployeeAttendance; phase: 'masuk' | 'pulang' }
  | { kind: 'proof'; record: EmployeeAttendance };

/** Isi sel foto: gambar kecil (klik untuk perbesar), ikon PDF bukti sakit, atau keterangan. */
function PhotoThumb({ row, phase, onOpen }: { row: AttendanceRow; phase: 'masuk' | 'pulang'; onOpen: (viewing: Viewing) => void }) {
  const cell = photoCell(row, phase);
  const record = row.record;
  if (!record || cell.kind === 'none') return <span className="text-ink-muted">-</span>;
  if (cell.kind === 'purged') {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-ink-muted" title="Foto bulan lalu dihapus otomatis tiap tanggal 1 pukul 00:01 WIB">
        <ImageOff className="h-3.5 w-3.5" aria-hidden="true" /> Dihapus otomatis
      </span>
    );
  }
  if (cell.kind === 'proof' && cell.isPdf) {
    return (
      <button type="button" onClick={() => onOpen({ kind: 'proof', record })}
        className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong px-2 py-1.5 text-xs font-semibold text-brand-fg hover:bg-canvas">
        <FileText className="h-4 w-4" aria-hidden="true" /> Bukti sakit (PDF)
      </button>
    );
  }
  const src = cell.kind === 'proof'
    ? `/api/attendance/${encodeURIComponent(record.id)}/proof`
    : `/api/attendance/${encodeURIComponent(record.id)}/photo/${phase}`;
  const label = cell.kind === 'proof' ? `Bukti sakit ${row.date}` : `Foto absen ${phase} ${row.date}`;
  return (
    <button type="button" onClick={() => onOpen(cell.kind === 'proof' ? { kind: 'proof', record } : { kind: 'photo', record, phase })}
      className="group relative block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40" aria-label={`Perbesar ${label.toLowerCase()}`}>
      <img src={src} alt={label} loading="lazy" className="h-14 w-14 rounded-lg border border-line object-cover group-hover:opacity-90" />
      {cell.kind === 'proof' && <span className="absolute bottom-0.5 left-0.5 rounded bg-ink/75 px-1 text-[10px] font-semibold text-white">Sakit</span>}
    </button>
  );
}

function Notes({ row }: { row: AttendanceRow }) {
  const notes = rowNotes(row);
  if (!notes.length) return <span className="text-ink-muted">-</span>;
  return (
    <ul className="space-y-0.5 text-xs text-ink-soft">
      {notes.map((note) => <li key={note} className="break-words">{note}</li>)}
    </ul>
  );
}

export function AdminEmployeeAttendanceDetail({
  employee,
  user,
  onBack,
  children,
}: {
  employee: Employee;
  user: Omit<UserAccount, 'passwordHash'>;
  onBack: () => void;
  /** Panel tambahan di bawah kartu profil (mis. ganti email login oleh Admin). */
  children?: ReactNode;
}) {
  const [month, setMonth] = useState(getJakartaMonth);
  const [data, setData] = useState<AttendanceMonthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<AttendanceRowStatus | 'SEMUA'>('SEMUA');
  const [viewing, setViewing] = useState<Viewing | null>(null);

  const loadMonth = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(
        `/api/admin/employees/${encodeURIComponent(employee.id)}/attendance?month=${encodeURIComponent(month)}`,
        { credentials: 'include' }
      );
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || 'Gagal memuat absensi pegawai.');
        return;
      }
      setData(result as AttendanceMonthData);
    } catch {
      setError('Tidak dapat terhubung ke server untuk memuat absensi.');
    } finally {
      setLoading(false);
    }
  }, [employee.id, month]);

  useEffect(() => {
    void loadMonth();
  }, [loadMonth]);

  const rows = useMemo(() => (data && data.month === month ? buildAttendanceRows(data) : []), [data, month]);
  const counts = useMemo(() => countByStatus(rows), [rows]);
  const visible = filter === 'SEMUA' ? rows : rows.filter((row) => row.status === filter);

  const [year, monthNumber] = month.split('-').map(Number);
  const monthLabel = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' })
    .format(new Date(`${month}-01T12:00:00+07:00`));
  const changeMonth = (offset: number) => {
    const date = new Date(year, monthNumber - 1 + offset, 1);
    setMonth(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`);
    setFilter('SEMUA');
  };

  const exportCsv = () => {
    const blob = new Blob([attendanceCsv(visible)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = user.name.replace(/[\\/:*?"<>|]+/g, ' ').trim();
    link.href = url;
    link.download = `Absensi - ${safeName} - ${monthLabel}${filter === 'SEMUA' ? '' : ` - ${ROW_STATUS_LABELS[filter]}`}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-semibold text-brand-fg hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        Kembali ke daftar pegawai
      </button>

      <section className="rounded-xl border border-line bg-surface p-6">
        <div className="flex flex-wrap items-center gap-4">
          <UserAvatar src={user.profilePhotoUrl} name={user.name} className="h-16 w-16" />
          <div>
            <h2 className="font-display text-xl font-bold text-ink">{user.name}</h2>
            <p className="text-sm text-ink-muted">{employee.position}</p>
          </div>
        </div>
        <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
          <p><span className="text-ink-muted">Email:</span> {user.email}</p>
          <p><span className="text-ink-muted">WhatsApp:</span> {user.whatsappNumber || employee.phone || '-'}</p>
          <p><span className="text-ink-muted">Nama panggilan:</span> {user.nickname || '-'}</p>
          <p><span className="text-ink-muted">Status akun:</span> {user.isActive ? 'Aktif' : 'Nonaktif'}</p>
        </div>
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-sm">
          <p><span className="text-ink-muted">TikTok:</span> {user.tiktokUrl || '-'}</p>
          <p><span className="text-ink-muted">Instagram:</span> {user.instagramUrl || '-'}</p>
          <p><span className="text-ink-muted">Facebook:</span> {user.facebookUrl || '-'}</p>
        </div>
      </section>

      {children}

      <section className="rounded-xl border border-line bg-surface p-5 sm:p-6" aria-labelledby="attendance-table-title">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 id="attendance-table-title" className="font-display text-lg font-bold text-ink">Rekap Absensi</h3>
            <p className="mt-1 text-xs text-ink-muted">Terbaru di atas. Hari kerja tanpa absen dihitung tidak masuk.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => changeMonth(-1)} aria-label="Bulan sebelumnya" className="rounded-lg border border-line-strong p-2 text-brand-fg hover:bg-canvas">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-32 text-center text-sm font-semibold capitalize text-brand-fg" aria-live="polite">{monthLabel}</span>
              <button type="button" onClick={() => changeMonth(1)} aria-label="Bulan berikutnya" className="rounded-lg border border-line-strong p-2 text-brand-fg hover:bg-canvas">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <Button variant="secondary" size="sm" icon={Download} disabled={loading || visible.length === 0} onClick={exportCsv}>
              Ekspor Excel (CSV)
            </Button>
          </div>
        </div>

        {/* Ringkasan per status = tombol filter */}
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter status absensi">
          <button type="button" onClick={() => setFilter('SEMUA')} aria-pressed={filter === 'SEMUA'}
            className={cn('rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
              filter === 'SEMUA' ? 'border-brand bg-brand text-white' : 'border-line-strong text-ink-soft hover:bg-canvas')}>
            Semua · {rows.length}
          </button>
          {ROW_STATUS_ORDER.filter((status) => counts[status] > 0 || status !== 'DITOLAK').map((status) => (
            <button key={status} type="button" onClick={() => setFilter(filter === status ? 'SEMUA' : status)} aria-pressed={filter === status}
              disabled={counts[status] === 0}
              className={cn('rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:cursor-default disabled:opacity-50',
                STATUS_COLORS[status], filter === status && 'ring-2 ring-brand/50 ring-offset-1')}>
              {ROW_STATUS_LABELS[status]} · {counts[status]}
            </button>
          ))}
        </div>

        {error && <p role="alert" className="mb-4 rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}
        {loading ? (
          <p className="py-8 text-center text-sm text-ink-muted">Memuat absensi…</p>
        ) : visible.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line py-8 text-center text-sm text-ink-muted">
            {rows.length === 0 ? 'Belum ada data absensi pada bulan ini.' : 'Tidak ada hari dengan status ini.'}
          </p>
        ) : (
          <>
            {/* Laptop/tablet: tabel */}
            <div className="relative hidden overflow-x-auto rounded-xl border border-line md:block">
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <thead className="bg-canvas">
                  <tr>
                    <Th>Tanggal</Th>
                    <Th>Status</Th>
                    <Th>Jam masuk</Th>
                    <Th>Foto absensi masuk</Th>
                    <Th>Jam pulang</Th>
                    <Th>Foto absensi pulang</Th>
                    <Th>Keterangan</Th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.date} className={cn('border-t border-line align-top', row.status === 'LIBUR' && 'bg-canvas/50')}>
                      <Td className="whitespace-nowrap font-medium text-ink">{formatRowDate(row.date)}</Td>
                      <Td><StatusBadge status={row.status} /></Td>
                      <Td className="whitespace-nowrap tabular-nums">{formatJakartaTime(row.record?.checkInAt)}</Td>
                      <Td><PhotoThumb row={row} phase="masuk" onOpen={setViewing} /></Td>
                      <Td className="whitespace-nowrap tabular-nums">{formatJakartaTime(row.record?.checkOutAt)}</Td>
                      <Td><PhotoThumb row={row} phase="pulang" onOpen={setViewing} /></Td>
                      <Td className="min-w-[220px] max-w-sm"><Notes row={row} /></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* HP: kartu per hari */}
            <ul className="space-y-3 md:hidden">
              {visible.map((row) => (
                <li key={row.date} className={cn('rounded-xl border border-line p-4', row.status === 'LIBUR' && 'bg-canvas/50')}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-ink">{formatRowDate(row.date)}</span>
                    <StatusBadge status={row.status} />
                  </div>
                  {row.record && (
                    <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                      <div className="space-y-1.5">
                        <p className="text-xs text-ink-muted">Masuk</p>
                        <p className="font-semibold tabular-nums text-ink">{formatJakartaTime(row.record.checkInAt)}</p>
                        <PhotoThumb row={row} phase="masuk" onOpen={setViewing} />
                      </div>
                      <div className="space-y-1.5">
                        <p className="text-xs text-ink-muted">Pulang</p>
                        <p className="font-semibold tabular-nums text-ink">{formatJakartaTime(row.record.checkOutAt)}</p>
                        <PhotoThumb row={row} phase="pulang" onOpen={setViewing} />
                      </div>
                    </div>
                  )}
                  {rowNotes(row).length > 0 && <div className="mt-3 border-t border-line pt-2"><Notes row={row} /></div>}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {viewing?.kind === 'photo' && (
        <DocumentViewer
          document={{
            url: `/api/attendance/${encodeURIComponent(viewing.record.id)}/photo/${viewing.phase}`,
            fileName: `foto-${viewing.phase}-${viewing.record.date}.jpg`,
            mimeType: 'image/jpeg',
            title: `Foto absen ${viewing.phase} · ${formatRowDate(viewing.record.date)}`,
          }}
          onClose={() => setViewing(null)}
        />
      )}
      {viewing?.kind === 'proof' && viewing.record.proofOriginalName && (
        <AttendanceProofViewer
          attendanceId={viewing.record.id}
          fileName={viewing.record.proofOriginalName}
          mimeType={viewing.record.proofMimeType}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}
