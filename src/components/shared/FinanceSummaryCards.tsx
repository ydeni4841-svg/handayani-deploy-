import { ArrowDownRight, ArrowUpRight, HandCoins, Receipt, Wallet } from 'lucide-react';
import { formatRupiah } from '../../shared/domain';
import { cn } from '../ui/primitives';

export interface FinanceSummaryMetrics {
  netCashFlow: number;
  actualIncome: number;
  actualExpense: number;
  totalPayables: number;
  totalReceivables: number;
  /** Rincian hutang dari pengajuan kredit (opsional). */
  requestPayables?: number;
}

type Tone = 'brand' | 'success' | 'danger' | 'warning';

const TONE_CLASS: Record<Tone, { icon: string; value: string }> = {
  brand: { icon: 'bg-brand-soft text-brand-fg', value: 'text-ink' },
  success: { icon: 'bg-success-soft text-success', value: 'text-success' },
  danger: { icon: 'bg-danger-soft text-danger', value: 'text-danger' },
  warning: { icon: 'bg-warning-soft text-warning', value: 'text-warning' },
};

/**
 * Lima kartu ringkasan keuangan: arus kas bersih, pemasukan, pengeluaran, hutang, piutang.
 * Pemasukan/pengeluaran hanya transaksi buku kas yang sudah TERVERIFIKASI (lihat computeFinancialSummary).
 */
export function FinanceSummaryCards({
  metrics,
  pendingTransactionsCount = 0,
  onOpen,
  canOpen = () => true,
}: {
  metrics: FinanceSummaryMetrics;
  pendingTransactionsCount?: number;
  /** Bila diisi, kartu bisa diklik (mis. dari dasbor menuju menu Keuangan / Komisi). */
  onOpen?: (target: 'keuangan' | 'komisi') => void;
  /** Kartu hanya bisa diklik bila tujuan diizinkan (mis. bukan menu yang sedang dibuka). */
  canOpen?: (target: 'keuangan' | 'komisi') => boolean;
}) {
  const cards: Array<{ key: string; label: string; value: number; hint: string; icon: typeof Wallet; tone: Tone; target: 'keuangan' | 'komisi' }> = [
    {
      key: 'net',
      label: 'Arus kas bersih',
      value: metrics.netCashFlow,
      hint: 'Pemasukan − pengeluaran',
      icon: Wallet,
      tone: metrics.netCashFlow < 0 ? 'danger' : 'brand',
      target: 'keuangan',
    },
    {
      key: 'income',
      label: 'Pemasukan',
      value: metrics.actualIncome,
      hint: pendingTransactionsCount > 0 ? `${pendingTransactionsCount} menunggu verifikasi` : 'Transaksi terverifikasi',
      icon: ArrowDownRight,
      tone: 'success',
      target: 'keuangan',
    },
    {
      key: 'expense',
      label: 'Pengeluaran',
      value: metrics.actualExpense,
      hint: 'Transaksi terverifikasi',
      icon: ArrowUpRight,
      tone: 'danger',
      target: 'keuangan',
    },
    {
      key: 'payables',
      label: 'Hutang',
      value: metrics.totalPayables,
      hint: metrics.requestPayables ? `Komisi + kredit ${formatRupiah(metrics.requestPayables)}` : 'Komisi belum dibayar',
      icon: HandCoins,
      tone: 'warning',
      target: 'komisi',
    },
    {
      key: 'receivables',
      label: 'Piutang',
      value: metrics.totalReceivables,
      hint: 'Tagihan konsumen',
      icon: Receipt,
      tone: 'warning',
      target: 'keuangan',
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5" data-testid="finance-summary-cards">
      {cards.map((card) => {
        const Icon = card.icon;
        const tone = TONE_CLASS[card.tone];
        const body = (
          <>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-medium text-ink-muted">{card.label}</p>
              <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', tone.icon)}>
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
            <p className={cn('mt-2 truncate font-display text-xl font-bold tabular-nums', tone.value)} title={formatRupiah(card.value)}>
              {formatRupiah(card.value)}
            </p>
            <p className="mt-0.5 text-xs text-ink-muted">{card.hint}</p>
          </>
        );
        const base = 'rounded-xl border border-line bg-surface p-5 text-left shadow-card';
        return onOpen && canOpen(card.target) ? (
          <button
            key={card.key}
            type="button"
            onClick={() => onOpen(card.target)}
            className={cn(base, 'transition-colors hover:border-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/30')}
          >
            {body}
          </button>
        ) : (
          <div key={card.key} className={base}>{body}</div>
        );
      })}
    </div>
  );
}
