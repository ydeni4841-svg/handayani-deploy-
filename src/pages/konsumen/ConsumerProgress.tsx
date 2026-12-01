import React from 'react';
import { ArrowRight, CalendarClock, Check, ClipboardCheck, FileWarning, FileUp, Hourglass, Landmark, PartyPopper, XCircle } from 'lucide-react';
import { APPLICATION_STAGE_LABELS } from '../../shared/domain';
import { Button, cn } from '../../components/ui/primitives';
import type { Application, ApplicationStage, DocumentCategory, DocumentRecord, Survey } from '../../shared/types';

/** Tahapan teknis diringkas menjadi milestone yang mudah dipahami konsumen awam. */
export const CONSUMER_MILESTONES: Array<{ label: string; stages: ApplicationStage[] }> = [
  { label: 'Pengajuan', stages: ['PENGAJUAN_DITERIMA'] },
  { label: 'Cek SLIK OJK', stages: ['MENUNGGU_SLIK_OJK'] },
  { label: 'Dokumen KPR', stages: ['SLIK_LOLOS', 'VERIFIKASI_DATA', 'VERIFIKASI_DOKUMEN', 'PROSES_SURVEI'] },
  { label: 'Proses bank', stages: ['PENGAJUAN_KE_BANK', 'ANALISIS_BANK', 'MENUNGGU_PERSETUJUAN'] },
  { label: 'SP3K', stages: ['SP3K'] },
  { label: 'Akad', stages: ['AKAD'] },
  { label: 'Serah terima', stages: ['SERAH_TERIMA'] },
];

export const CLOSED_STAGES: ApplicationStage[] = ['PENGAJUAN_DITOLAK', 'SLIK_TIDAK_LOLOS', 'DIBATALKAN'];

export function milestoneIndex(stage: ApplicationStage): number {
  return CONSUMER_MILESTONES.findIndex((milestone) => milestone.stages.includes(stage));
}

/** Stepper progres: horizontal di desktop, vertikal ringkas di mobile. */
export function ApplicationStepper({ application }: { application: Application }) {
  const closed = CLOSED_STAGES.includes(application.stage);
  const current = milestoneIndex(application.stage);
  const completed = application.stage === 'SERAH_TERIMA';
  const position = completed ? CONSUMER_MILESTONES.length : Math.max(current, 0) + 1;
  return (
    <>
    {/* Ponsel: bilah segmen ringkas */}
    <div className="sm:hidden" aria-hidden={false}>
      <div className="flex gap-1" aria-hidden="true">
        {CONSUMER_MILESTONES.map((milestone, index) => (
          <span key={milestone.label} className={cn('h-1.5 flex-1 rounded-full', closed ? 'bg-line' : index < current || completed ? 'bg-brand' : index === current ? 'bg-accent' : 'bg-line')} />
        ))}
      </div>
      <p className="mt-3 text-sm text-ink-soft">
        {closed ? 'Pengajuan tidak aktif' : <>Langkah <span className="font-semibold tabular-nums text-ink">{position}</span> dari {CONSUMER_MILESTONES.length}: <span className="font-semibold text-ink">{CONSUMER_MILESTONES[Math.min(position, CONSUMER_MILESTONES.length) - 1]?.label}</span></>}
      </p>
    </div>
    <ol className="hidden grid-cols-7 sm:grid" aria-label="Progres pengajuan">
      {CONSUMER_MILESTONES.map((milestone, index) => {
        const done = !closed && (index < current || completed);
        const active = !closed && index === current && !completed;
        return (
          <li key={milestone.label} className="relative flex flex-col items-start gap-2 pr-2">
            {index < CONSUMER_MILESTONES.length - 1 && (
              <span aria-hidden="true" className={cn('absolute left-9 right-1 top-3.5 h-0.5 rounded-full', done ? 'bg-brand' : 'bg-line')} />
            )}
            <span
              className={cn(
                'relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ring-4 ring-surface',
                done ? 'bg-brand text-white' : active ? 'bg-accent text-on-accent' : 'bg-surface text-ink-muted shadow-[inset_0_0_0_1px_var(--color-line-strong)]'
              )}
            >
              {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
            </span>
            <span className={cn('text-xs', active ? 'font-semibold text-ink' : done ? 'font-medium text-ink-soft' : 'text-ink-muted')}>
              {milestone.label}
              {active && <span className="sr-only"> (tahap saat ini)</span>}
            </span>
          </li>
        );
      })}
    </ol>
    </>
  );
}

interface NextStep {
  tone: 'action' | 'waiting' | 'success' | 'danger';
  title: string;
  description: string;
  actionLabel?: string;
  section?: string;
  icon: React.ComponentType<{ className?: string }>;
}

/** Menentukan "apa yang harus saya lakukan sekarang?" dari data konsumen. */
export function computeNextStep(params: {
  surveys: Survey[];
  activeApplication?: Application;
  latestApplication?: Application;
  documents: DocumentRecord[];
  requiredCategories: DocumentCategory[];
}): NextStep {
  const { surveys, activeApplication, latestApplication, documents, requiredCategories } = params;
  const awaitingDecision = surveys.find((survey) => survey.status === 'MENUNGGU_KONSUMEN');
  if (awaitingDecision) {
    return { tone: 'action', icon: CalendarClock, title: 'Tanggapi rekomendasi jadwal survei', description: 'Marketing PJ mengusulkan jadwal survei lain. Setujui atau tetap gunakan jadwal awal Anda.', actionLabel: 'Lihat jadwal', section: 'survey' };
  }
  if (!activeApplication) {
    if (latestApplication && CLOSED_STAGES.includes(latestApplication.stage)) {
      const reason = latestApplication.reviewNote || latestApplication.slikOutcomeNote || latestApplication.cancellationReason;
      return { tone: 'danger', icon: XCircle, title: `Pengajuan ${APPLICATION_STAGE_LABELS[latestApplication.stage].toLowerCase()}`, description: reason ? `Keterangan: ${reason}` : 'Anda dapat membuat pengajuan baru bila sudah siap.', actionLabel: 'Ajukan kembali', section: 'pengajuan' };
    }
    if (latestApplication?.stage === 'SERAH_TERIMA') {
      return { tone: 'success', icon: PartyPopper, title: 'Selamat, rumah Anda sudah diserahterimakan', description: 'Seluruh proses pengajuan telah selesai.' };
    }
    if (!surveys.some((survey) => survey.status !== 'DIBATALKAN')) {
      return { tone: 'action', icon: CalendarClock, title: 'Jadwalkan survei lokasi', description: 'Langkah pertama: pilih waktu untuk melihat lokasi bersama Marketing PJ.', actionLabel: 'Ajukan jadwal survei', section: 'survey' };
    }
    return { tone: 'action', icon: ClipboardCheck, title: 'Ajukan rumah pilihan Anda', description: 'Pilih tipe rumah dan lampirkan KTP serta Kartu Keluarga.', actionLabel: 'Buat pengajuan', section: 'pengajuan' };
  }

  const appDocuments = documents.filter((document) => document.applicationId === activeApplication.id);
  const latest = (category: DocumentCategory) =>
    appDocuments.filter((document) => document.category === category).sort((a, b) => b.revisionNumber - a.revisionNumber)[0];
  const needsRevision = requiredCategories.filter((category) => latest(category)?.status === 'PERLU_REVISI').concat(
    (['KTP', 'KK'] as DocumentCategory[]).filter((category) => !requiredCategories.includes(category) && latest(category)?.status === 'PERLU_REVISI')
  );
  if (needsRevision.length > 0) {
    return { tone: 'danger', icon: FileWarning, title: `${needsRevision.length} dokumen perlu diperbaiki`, description: 'Marketing PJ meminta revisi. Buka halaman dokumen untuk melihat alasannya dan unggah ulang.', actionLabel: 'Perbaiki dokumen', section: 'dokumen' };
  }

  switch (activeApplication.stage) {
    case 'PENGAJUAN_DITERIMA':
      return { tone: 'waiting', icon: Hourglass, title: 'Pengajuan sedang ditinjau', description: 'Marketing PJ sedang memeriksa pilihan rumah serta KTP & KK Anda.' };
    case 'MENUNGGU_SLIK_OJK':
      return { tone: 'waiting', icon: Hourglass, title: 'Menunggu hasil SLIK OJK', description: 'Riwayat kredit Anda sedang diperiksa. Anda akan diberi tahu begitu hasilnya keluar.' };
    case 'SLIK_LOLOS':
    case 'VERIFIKASI_DATA':
    case 'VERIFIKASI_DOKUMEN':
    case 'PROSES_SURVEI': {
      const missing = requiredCategories.filter((category) => !latest(category));
      const pending = requiredCategories.filter((category) => latest(category)?.status === 'MENUNGGU_VERIFIKASI');
      if (missing.length > 0) {
        return { tone: 'action', icon: FileUp, title: `Lengkapi ${missing.length} dokumen KPR`, description: 'Anda lolos SLIK OJK. Unggah dokumen persyaratan agar pengajuan bisa diteruskan ke bank.', actionLabel: 'Unggah dokumen', section: 'dokumen' };
      }
      if (pending.length > 0) {
        return { tone: 'waiting', icon: Hourglass, title: `${pending.length} dokumen menunggu verifikasi`, description: 'Semua dokumen sudah diunggah dan sedang diperiksa Marketing PJ.' };
      }
      return { tone: 'action', icon: Landmark, title: 'Dokumen lengkap — kirim ke bank', description: 'Semua dokumen telah diterima. Submit untuk meneruskan pengajuan ke bank.', actionLabel: 'Submit dokumen', section: 'dokumen' };
    }
    case 'PENGAJUAN_KE_BANK':
    case 'ANALISIS_BANK':
    case 'MENUNGGU_PERSETUJUAN':
      return { tone: 'waiting', icon: Landmark, title: 'Pengajuan diproses bank', description: 'Bank sedang menganalisis pengajuan KPR Anda. Tidak ada yang perlu Anda lakukan saat ini.' };
    case 'SP3K':
      return { tone: 'success', icon: ClipboardCheck, title: 'SP3K telah terbit', description: activeApplication.sp3kDate ? `Tanggal SP3K: ${activeApplication.sp3kDate}. Tahap berikutnya adalah akad.` : 'Tahap berikutnya adalah akad kredit.' };
    case 'AKAD':
      return { tone: 'success', icon: ClipboardCheck, title: 'Akad kredit', description: activeApplication.akadDate ? `Jadwal/tanggal akad: ${activeApplication.akadDate}.` : 'Akad sedang dipersiapkan bersama bank.' };
    default:
      return { tone: 'waiting', icon: Hourglass, title: APPLICATION_STAGE_LABELS[activeApplication.stage], description: 'Pengajuan Anda sedang diproses.' };
  }
}

const NEXT_STEP_STYLES: Record<NextStep['tone'], { box: string; icon: string }> = {
  action: { box: 'border-brand/20 bg-brand text-white', icon: 'bg-white/15 text-accent' },
  waiting: { box: 'border-line bg-surface text-ink', icon: 'bg-brand-soft text-brand-fg' },
  success: { box: 'border-success/20 bg-success-soft text-ink', icon: 'bg-surface text-success' },
  danger: { box: 'border-danger/20 bg-danger-soft text-ink', icon: 'bg-surface text-danger' },
};

export function NextStepCard({ step, onNavigate }: { step: NextStep; onNavigate: (section: string) => void }) {
  const style = NEXT_STEP_STYLES[step.tone];
  const Icon = step.icon;
  const inverted = step.tone === 'action';
  return (
    <section aria-label="Langkah berikutnya" className={cn('flex flex-col gap-4 rounded-2xl border p-5 shadow-card sm:flex-row sm:items-center sm:p-6', style.box)}>
      <span className={cn('flex h-12 w-12 shrink-0 items-center justify-center rounded-xl', style.icon)}>
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn('text-xs font-semibold uppercase tracking-[0.08em]', inverted ? 'text-white/60' : 'text-ink-muted')}>Langkah berikutnya</p>
        <h2 className="mt-1 font-display text-lg font-bold">{step.title}</h2>
        <p className={cn('mt-1 text-sm', inverted ? 'text-white/75' : 'text-ink-soft')}>{step.description}</p>
      </div>
      {step.actionLabel && step.section && (
        <Button variant={inverted ? 'accent' : 'primary'} size="lg" onClick={() => onNavigate(step.section!)} className="shrink-0">
          {step.actionLabel}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </section>
  );
}
