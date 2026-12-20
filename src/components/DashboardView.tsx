import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Plus, ReceiptText, Search } from 'lucide-react';
import type {
  AuditLogRecord,
  PenarikanRecord,
  SafeUser,
  SppStudentSummary,
  StudentWithBalance,
  TransaksiRecord,
} from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import {
  formatDateTimeWIB,
  formatDDMMYYYY,
  formatRupiah,
  formatRupiahCompact,
  labelWithdrawalStatus,
} from '../lib/format.ts';
import { ChartCanvas } from './ChartCanvas.tsx';

interface DashboardViewProps {
  user: SafeUser;
  activeStudentId: string | null;
  onSelectStudentId: (id: string) => void;
  onNavigate: (page: string) => void;
  onOpenReceipt: (noTransaksi: string) => void;
}

interface AdminTreasurerDashboard {
  role: 'ADMIN' | 'BENDAHARA';
  todayKey: string;
  periodLabel: string;
  stats: {
    totalSiswa: number;
    totalSaldoWajib: number;
    totalSaldoReguler: number;
    totalSaldoKeseluruhan: number;
    totalSetoranHariIni: number;
    totalSetoranWajibHariIni: number;
    totalSetoranRegulerHariIni: number;
    totalPenarikanHariIni: number;
    totalTransaksiHariIni: number;
    totalPenarikanDisetujui: number;
    jumlahPendingPenarikan: number;
    wajibSudah: number;
    wajibBelum: number;
  };
  dailySeries: Array<{ label: string; setoranWajib: number; setoranReguler: number; penarikan: number }>;
  monthlySeries: Array<{ label: string; setoranWajib: number; setoranReguler: number; saldoTotal: number }>;
  yearlySeries: Array<{ label: string; setoranWajib: number; setoranReguler: number; penarikan: number }>;
  recentTransactions: TransaksiRecord[];
  pendingWithdrawals: PenarikanRecord[];
  treasurerActivity: AuditLogRecord[];
}

interface StudentDashboard {
  role: 'SISWA';
  linkedStudents: StudentWithBalance[];
  activeStudent: StudentWithBalance | null;
  periodLabel?: string;
  recentTx: TransaksiRecord[];
  withdrawals: PenarikanRecord[];
  monthlySeries: Array<{ label: string; saldoWajib: number; saldoReguler: number; totalSaldo: number }>;
}

export function DashboardView({
  user,
  activeStudentId,
  onSelectStudentId,
  onNavigate,
  onOpenReceipt,
}: DashboardViewProps) {
  const [data, setData] = useState<AdminTreasurerDashboard | StudentDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quickSearch, setQuickSearch] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    const qs = user.role === 'SISWA' && activeStudentId ? `?studentId=${encodeURIComponent(activeStudentId)}` : '';
    apiFetch<AdminTreasurerDashboard | StudentDashboard>(`/api/dashboard${qs}`)
      .then((res) => setData(res))
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [user.role, activeStudentId]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div key={k} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-5 text-sm">
        {error || 'Gagal memuat dashboard.'}
      </div>
    );
  }

  if (data.role === 'SISWA') {
    return (
      <StudentDashboardContent
        data={data}
        onSelectStudentId={onSelectStudentId}
        onNavigate={onNavigate}
        onOpenReceipt={onOpenReceipt}
      />
    );
  }

  return (
    <StaffDashboardContent
      data={data}
      isAdmin={data.role === 'ADMIN'}
      quickSearch={quickSearch}
      onQuickSearchChange={setQuickSearch}
      onNavigate={onNavigate}
      onOpenReceipt={onOpenReceipt}
    />
  );
}

function StaffDashboardContent({
  data,
  isAdmin,
  quickSearch,
  onQuickSearchChange,
  onNavigate,
  onOpenReceipt,
}: {
  data: AdminTreasurerDashboard;
  isAdmin: boolean;
  quickSearch: string;
  onQuickSearchChange: (v: string) => void;
  onNavigate: (p: string) => void;
  onOpenReceipt: (noTx: string) => void;
}) {
  const st = data.stats;

  const doughnutConfig = useMemo(
    () => ({
      type: 'doughnut' as const,
      data: {
        labels: ['Tabungan Wajib', 'Tabungan Reguler'],
        datasets: [
          {
            data: [st.totalSaldoWajib, st.totalSaldoReguler],
            backgroundColor: ['#1d4ed8', '#15803d'],
            borderWidth: 0,
            hoverOffset: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        plugins: {
          legend: { position: 'bottom' as const, labels: { boxWidth: 10, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: (ctx: { label?: string; raw: unknown }) => `${ctx.label}: ${formatRupiah(Number(ctx.raw))}`,
            },
          },
        },
      },
    }),
    [st.totalSaldoWajib, st.totalSaldoReguler]
  );

  const dailyConfig = useMemo(
    () => ({
      type: 'bar' as const,
      data: {
        labels: data.dailySeries.map((d) => d.label),
        datasets: [
          {
            label: 'Setoran Wajib',
            data: data.dailySeries.map((d) => d.setoranWajib),
            backgroundColor: '#1d4ed8',
            borderRadius: 4,
          },
          {
            label: 'Setoran Reguler',
            data: data.dailySeries.map((d) => d.setoranReguler),
            backgroundColor: '#15803d',
            borderRadius: 4,
          },
          {
            label: 'Penarikan',
            data: data.dailySeries.map((d) => d.penarikan),
            backgroundColor: '#b91c1c',
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom' as const, labels: { boxWidth: 10, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: (ctx: { dataset: { label?: string }; raw: unknown }) =>
                `${ctx.dataset.label}: ${formatRupiah(Number(ctx.raw))}`,
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: { callback: (v: string | number) => formatRupiahCompact(Number(v)), font: { size: 10 } },
            grid: { color: '#f1f5f9' },
          },
          x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        },
      },
    }),
    [data.dailySeries]
  );

  const monthlyConfig = useMemo(
    () => ({
      type: 'line' as const,
      data: {
        labels: data.monthlySeries.map((m) => m.label),
        datasets: [
          {
            label: 'Total Saldo Kumulatif',
            data: data.monthlySeries.map((m) => m.saldoTotal),
            borderColor: '#1d4ed8',
            backgroundColor: 'rgba(29, 78, 216, 0.08)',
            fill: true,
            tension: 0.3,
            pointRadius: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx: { raw: unknown }) => `Saldo: ${formatRupiah(Number(ctx.raw))}`,
            },
          },
        },
        scales: {
          y: {
            ticks: { callback: (v: string | number) => formatRupiahCompact(Number(v)), font: { size: 10 } },
            grid: { color: '#f1f5f9' },
          },
          x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        },
      },
    }),
    [data.monthlySeries]
  );

  const yearlyConfig = useMemo(
    () => ({
      type: 'bar' as const,
      data: {
        labels: data.yearlySeries.map((y) => y.label),
        datasets: [
          {
            label: 'Setoran Wajib',
            data: data.yearlySeries.map((y) => y.setoranWajib),
            backgroundColor: '#1d4ed8',
            borderRadius: 4,
          },
          {
            label: 'Setoran Reguler',
            data: data.yearlySeries.map((y) => y.setoranReguler),
            backgroundColor: '#15803d',
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom' as const, labels: { boxWidth: 10, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: (ctx: { dataset: { label?: string }; raw: unknown }) =>
                `${ctx.dataset.label}: ${formatRupiah(Number(ctx.raw))}`,
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: { callback: (v: string | number) => formatRupiahCompact(Number(v)), font: { size: 10 } },
            grid: { color: '#f1f5f9' },
          },
          x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        },
      },
    }),
    [data.yearlySeries]
  );

  const filteredRecent = quickSearch.trim()
    ? data.recentTransactions.filter((t) =>
        `${t.namaSiswa} ${t.nis} ${t.noTransaksi} ${t.kelas}`.toLowerCase().includes(quickSearch.toLowerCase())
      )
    : data.recentTransactions;

  return (
    <div className="space-y-6">
      {/* Top quick context strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {isAdmin ? 'Ringkasan Keuangan Sekolah' : 'Ringkasan Operasional Bendahara'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Periode aktif: {data.periodLabel} · Tanggal hari ini {formatDDMMYYYY(data.todayKey)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('deposit')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Catat Setoran Baru
          </button>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            Lihat Laporan
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      {isAdmin ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Total Seluruh Saldo" value={formatRupiah(st.totalSaldoKeseluruhan)} meta={`${st.totalSiswa} siswa aktif`} emphasis />
          <StatCard label="Saldo Tabungan Wajib" value={formatRupiah(st.totalSaldoWajib)} meta={`${st.wajibSudah} sudah · ${st.wajibBelum} belum periode ini`} tone="blue" />
          <StatCard label="Saldo Tabungan Reguler" value={formatRupiah(st.totalSaldoReguler)} meta="Simpanan sukarela terpisah" tone="green" />
          <StatCard label="Menunggu Persetujuan" value={`${st.jumlahPendingPenarikan} pengajuan`} meta="Memerlukan tinjauan Admin" tone={st.jumlahPendingPenarikan > 0 ? 'amber' : 'slate'} action={() => onNavigate('withdrawals')} />
          <StatCard label="Setoran Hari Ini" value={formatRupiah(st.totalSetoranHariIni)} meta={`Wajib ${formatRupiahCompact(st.totalSetoranWajibHariIni)} · Reguler ${formatRupiahCompact(st.totalSetoranRegulerHariIni)}`} tone="green" />
          <StatCard label="Penarikan Hari Ini" value={formatRupiah(st.totalPenarikanHariIni)} meta="Transaksi penarikan sah" tone="red" />
          <StatCard label="Transaksi Hari Ini" value={`${st.totalTransaksiHariIni} transaksi`} meta="Tercatat & terverifikasi" />
          <StatCard label="Total Siswa Aktif" value={`${st.totalSiswa} siswa`} meta="Di seluruh rombongan belajar" action={() => onNavigate('students')} />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <StatCard label="Total Setoran Hari Ini" value={formatRupiah(st.totalSetoranHariIni)} meta={`${st.totalTransaksiHariIni} transaksi`} tone="green" emphasis />
          <StatCard label="Setoran Wajib Hari Ini" value={formatRupiah(st.totalSetoranWajibHariIni)} meta="Rekening Wajib" tone="blue" />
          <StatCard label="Setoran Reguler Hari Ini" value={formatRupiah(st.totalSetoranRegulerHariIni)} meta="Rekening Reguler" tone="green" />
          <StatCard label="Penarikan Disetujui" value={formatRupiah(st.totalPenarikanDisetujui)} meta={`${st.jumlahPendingPenarikan} masih menunggu`} tone="red" />
          <StatCard label="Total Saldo Sekolah" value={formatRupiah(st.totalSaldoKeseluruhan)} meta={`${st.totalSiswa} siswa aktif`} />
        </div>
      )}

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Arus Transaksi 7 Hari Terakhir</h2>
              <p className="text-xs text-slate-500">Perbandingan setoran wajib, reguler, dan penarikan sah</p>
            </div>
          </div>
          <ChartCanvas config={dailyConfig} height={240} />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900">Komposisi Saldo</h2>
          <p className="text-xs text-slate-500 mb-3">Tabungan Wajib vs Reguler</p>
          <ChartCanvas config={doughnutConfig} height={240} />
        </div>
      </div>

      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900">Tren Saldo Kumulatif 6 Bulan</h2>
            <p className="text-xs text-slate-500 mb-3">Akumulasi total saldo wajib dan reguler</p>
            <ChartCanvas config={monthlyConfig} height={220} />
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900">Pertumbuhan Setoran Tahunan</h2>
            <p className="text-xs text-slate-500 mb-3">Total setoran per tahun berdasarkan jenis tabungan</p>
            <ChartCanvas config={yearlyConfig} height={220} />
          </div>
        </div>
      )}

      {/* Lower Tables Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 xl:col-span-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <h2 className="text-sm font-semibold text-slate-900">Transaksi Terbaru</h2>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={quickSearch}
                onChange={(e) => onQuickSearchChange(e.target.value)}
                placeholder="Cari nama / NIS / no. bukti..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 w-full sm:w-64"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-2 pr-3">No. Bukti</th>
                  <th className="py-2 pr-3">Siswa</th>
                  <th className="py-2 pr-3">Jenis</th>
                  <th className="py-2 pr-3 text-right">Nominal</th>
                  <th className="py-2 text-right">Struk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredRecent.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      Tidak ada transaksi yang cocok.
                    </td>
                  </tr>
                ) : (
                  filteredRecent.map((tx) => (
                    <tr key={tx.idTransaksi} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        <div className="font-mono text-slate-900">{tx.noTransaksi}</div>
                        <div className="text-[11px] text-slate-400">{formatDDMMYYYY(tx.tanggalKey)}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">{tx.namaSiswa}</div>
                        <div className="text-[11px] text-slate-500">
                          {tx.nis} · {tx.kelas}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={tx.jenisTransaksi === 'PENARIKAN' ? 'text-red-700 font-medium' : 'text-emerald-700 font-medium'}>
                          {tx.jenisTransaksi === 'SETORAN' ? 'Setoran' : tx.jenisTransaksi === 'PENARIKAN' ? 'Penarikan' : 'Penyesuaian'}
                        </span>
                        <span className="text-slate-400 mx-1">·</span>
                        <span className="text-slate-600">{tx.jenisTabungan === 'WAJIB' ? 'Wajib' : 'Reguler'}</span>
                      </td>
                      <td className={`py-2.5 pr-3 text-right font-mono tabular-nums font-semibold ${tx.status === 'DIBATALKAN' ? 'line-through text-slate-400' : tx.jenisTransaksi === 'PENARIKAN' ? 'text-red-700' : 'text-slate-900'}`}>
                        {tx.jenisTransaksi === 'PENARIKAN' ? '-' : ''}
                        {formatRupiah(tx.nominal)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenReceipt(tx.noTransaksi)}
                          className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium whitespace-nowrap"
                        >
                          <ReceiptText className="w-3.5 h-3.5" />
                          Struk
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex justify-end">
            <button
              type="button"
              onClick={() => onNavigate('transactions')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
            >
              Semua riwayat transaksi
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900">Pengajuan Penarikan Menunggu</h2>
              <button
                type="button"
                onClick={() => onNavigate('withdrawals')}
                className="text-xs text-blue-700 hover:text-blue-900 font-medium"
              >
                Kelola
              </button>
            </div>
            {data.pendingWithdrawals.length === 0 ? (
              <p className="text-xs text-slate-400 py-4 text-center">Tidak ada pengajuan tertunda.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.pendingWithdrawals.map((w) => (
                  <div key={w.idPenarikan} className="py-2.5 flex items-start justify-between gap-2 text-xs">
                    <div>
                      <div className="font-medium text-slate-900">{w.namaSiswa}</div>
                      <div className="text-[11px] text-slate-500">
                        {w.kelas} · {w.jenisTabungan === 'WAJIB' ? 'Wajib' : 'Reguler'} · {formatDDMMYYYY(w.tanggalPengajuanKey)}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums font-semibold text-amber-700 whitespace-nowrap">
                      {formatRupiah(w.nominal)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {isAdmin && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900">Aktivitas Bendahara &amp; Kas</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('system')}
                  className="text-xs text-blue-700 hover:text-blue-900 font-medium"
                >
                  Audit Log
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {data.treasurerActivity.map((log) => (
                  <div key={log.idAudit} className="py-2 text-xs">
                    <div className="text-slate-800 leading-snug">{log.detail}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {log.username} · {formatDateTimeWIB(log.waktu)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StudentDashboardContent({
  data,
  onSelectStudentId,
  onNavigate,
  onOpenReceipt,
}: {
  data: StudentDashboard;
  onSelectStudentId: (id: string) => void;
  onNavigate: (p: string) => void;
  onOpenReceipt: (noTx: string) => void;
}) {
  const s = data.activeStudent;
  const [sppSummary, setSppSummary] = useState<SppStudentSummary | null>(null);

  useEffect(() => {
    if (!s?.idSiswa) {
      setSppSummary(null);
      return;
    }
    apiFetch<{ summary: SppStudentSummary }>(`/api/spp/student-summary/${encodeURIComponent(s.idSiswa)}`)
      .then((res) => setSppSummary(res.summary))
      .catch(() => setSppSummary(null));
  }, [s?.idSiswa]);

  const lineConfig = useMemo(
    () => ({
      type: 'line' as const,
      data: {
        labels: data.monthlySeries.map((m) => m.label),
        datasets: [
          {
            label: 'Tabungan Wajib',
            data: data.monthlySeries.map((m) => m.saldoWajib),
            borderColor: '#1d4ed8',
            tension: 0.3,
            pointRadius: 3,
          },
          {
            label: 'Tabungan Reguler',
            data: data.monthlySeries.map((m) => m.saldoReguler),
            borderColor: '#15803d',
            tension: 0.3,
            pointRadius: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom' as const, labels: { boxWidth: 10, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: (ctx: { dataset: { label?: string }; raw: unknown }) =>
                `${ctx.dataset.label}: ${formatRupiah(Number(ctx.raw))}`,
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: { callback: (v: string | number) => formatRupiahCompact(Number(v)), font: { size: 10 } },
            grid: { color: '#f1f5f9' },
          },
          x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        },
      },
    }),
    [data.monthlySeries]
  );

  if (!s) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
        <p className="text-sm text-slate-600">Akun ini belum dihubungkan ke data siswa mana pun. Silakan hubungi Admin sekolah.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500">Profil Tabungan Siswa</p>
          <h1 className="text-xl font-bold text-slate-900 mt-0.5">{s.namaLengkap}</h1>
          <p className="text-xs text-slate-600 mt-1">
            NIS <span className="font-mono">{s.nis}</span> · NISN <span className="font-mono">{s.nisn}</span> · Kelas {s.namaKelas} · Wali: {s.namaOrangTua}
          </p>
          <p className={`text-xs mt-1.5 font-medium ${s.wajibPeriodeTerpenuhi ? 'text-emerald-700' : 'text-amber-700'}`}>
            Status Tabungan Wajib ({data.periodLabel}):{' '}
            {s.wajibPeriodeTerpenuhi
              ? 'Sudah terpenuhi'
              : `Belum terpenuhi (${formatRupiah(s.wajibSetoranPeriodeIni)} dari ${formatRupiah(s.wajibTargetPeriodeIni)})`}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          {data.linkedStudents.length > 1 && (
            <select
              value={s.idSiswa}
              onChange={(e) => onSelectStudentId(e.target.value)}
              className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-900"
            >
              {data.linkedStudents.map((child) => (
                <option key={child.idSiswa} value={child.idSiswa}>
                  Anak: {child.namaLengkap} ({child.namaKelas})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => onNavigate('withdrawals')}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
          >
            Ajukan Penarikan
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Saldo Tabungan Wajib" value={formatRupiah(s.saldoWajib)} meta={`Total setoran ${formatRupiahCompact(s.totalSetoranWajib)}`} tone="blue" />
        <StatCard label="Saldo Tabungan Reguler" value={formatRupiah(s.saldoReguler)} meta={`Total setoran ${formatRupiahCompact(s.totalSetoranReguler)}`} tone="green" />
        <StatCard label="Total Saldo Keseluruhan" value={formatRupiah(s.totalSaldo)} meta="Wajib + Reguler" emphasis />
      </div>

      {sppSummary && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#123B75]">Status Pembayaran SPP</h2>
              <p className="text-[11px] text-slate-500">Terpisah dari saldo Tabungan Wajib &amp; Reguler</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('spp')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1769E8] hover:text-[#123B75] whitespace-nowrap"
            >
              Detail &amp; Unduh Bukti SPP
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <div className="text-slate-500">Total Tagihan SPP</div>
              <div className="text-base font-bold font-mono text-slate-900 mt-0.5">{formatRupiah(sppSummary.totalTagihan)}</div>
            </div>
            <div className="rounded-lg bg-emerald-50/60 border border-emerald-200 p-3">
              <div className="text-emerald-700">Total Pembayaran SPP</div>
              <div className="text-base font-bold font-mono text-emerald-700 mt-0.5">{formatRupiah(sppSummary.totalPembayaran)}</div>
            </div>
            <div className={`rounded-lg border p-3 ${sppSummary.sisaTunggakan > 0 ? 'bg-red-50/60 border-red-200' : 'bg-emerald-50/60 border-emerald-200'}`}>
              <div className={sppSummary.sisaTunggakan > 0 ? 'text-red-700' : 'text-emerald-700'}>Sisa Tunggakan</div>
              <div className={`text-base font-bold font-mono mt-0.5 ${sppSummary.sisaTunggakan > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {formatRupiah(sppSummary.sisaTunggakan)}
              </div>
            </div>
          </div>
          {sppSummary.tagihan.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {sppSummary.tagihan.map((t) => {
                const cls =
                  t.status === 'LUNAS'
                    ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                    : t.status === 'CICILAN'
                      ? 'text-blue-700 bg-blue-50 border-blue-200'
                      : t.status === 'DIBEBASKAN'
                        ? 'text-slate-600 bg-slate-100 border-slate-200'
                        : 'text-red-700 bg-red-50 border-red-200';
                const shortLabel = t.bulanLabel.split(' ')[0].slice(0, 3);
                return (
                  <span key={t.idTagihan} className={`px-2 py-0.5 text-[10px] font-medium border rounded-md ${cls}`} title={`${t.bulanLabel}: ${t.status}`}>
                    {shortLabel} · {t.status === 'LUNAS' ? 'Lunas' : t.status === 'CICILAN' ? 'Cicilan' : t.status === 'DIBEBASKAN' ? 'Bebas' : 'Belum'}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 lg:col-span-2">
          <h2 className="text-sm font-semibold text-slate-900">Perkembangan Tabungan 6 Bulan Terakhir</h2>
          <p className="text-xs text-slate-500 mb-3">Grafik saldo terpisah untuk Wajib dan Reguler</p>
          <ChartCanvas config={lineConfig} height={240} />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Status Pengajuan Penarikan</h2>
          {data.withdrawals.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">Belum ada pengajuan penarikan.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.withdrawals.slice(0, 5).map((w) => (
                <div key={w.idPenarikan} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-900">{formatRupiah(w.nominal)}</span>
                    <span
                      className={`font-medium ${
                        w.status === 'DISETUJUI'
                          ? 'text-emerald-700'
                          : w.status === 'DITOLAK'
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {labelWithdrawalStatus(w.status)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {w.jenisTabungan} · {formatDDMMYYYY(w.tanggalPengajuanKey)}
                  </div>
                  {w.catatanAdmin && <div className="text-[11px] text-slate-600 mt-1 italic">{w.catatanAdmin}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Riwayat Transaksi Terakhir</h2>
          <button
            type="button"
            onClick={() => onNavigate('transactions')}
            className="text-xs text-blue-700 hover:text-blue-900 font-medium"
          >
            Lihat semua
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-2 pr-3">No. Bukti</th>
                <th className="py-2 pr-3">Tanggal</th>
                <th className="py-2 pr-3">Jenis</th>
                <th className="py-2 pr-3">Keterangan</th>
                <th className="py-2 pr-3 text-right">Nominal</th>
                <th className="py-2 text-right">Struk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {data.recentTx.map((tx) => (
                <tr key={tx.idTransaksi}>
                  <td className="py-2.5 pr-3 font-mono">{tx.noTransaksi}</td>
                  <td className="py-2.5 pr-3 text-slate-600">{formatDDMMYYYY(tx.tanggalKey)}</td>
                  <td className="py-2.5 pr-3">
                    <span className={tx.jenisTransaksi === 'PENARIKAN' ? 'text-red-700 font-medium' : 'text-emerald-700 font-medium'}>
                      {tx.jenisTransaksi}
                    </span>{' '}
                    · {tx.jenisTabungan}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600">{tx.keterangan}</td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold">
                    {formatRupiah(tx.nominal)}
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onOpenReceipt(tx.noTransaksi)}
                      className="text-blue-700 hover:text-blue-900 font-medium"
                    >
                      Lihat Struk
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  meta,
  tone = 'slate',
  emphasis = false,
  action,
}: {
  label: string;
  value: string;
  meta: string;
  tone?: 'slate' | 'blue' | 'green' | 'red' | 'amber';
  emphasis?: boolean;
  action?: () => void;
}) {
  const valColor =
    tone === 'blue'
      ? 'text-blue-700'
      : tone === 'green'
        ? 'text-emerald-700'
        : tone === 'red'
          ? 'text-red-700'
          : tone === 'amber'
            ? 'text-amber-700'
            : 'text-slate-900';

  const Wrapper = action ? 'button' : 'div';
  return (
    <Wrapper
      type={action ? 'button' : undefined}
      onClick={action}
      className={`text-left w-full rounded-xl border p-4 transition-colors ${
        emphasis ? 'bg-blue-50/50 border-blue-200' : 'bg-white border-slate-200'
      } ${action ? 'hover:border-blue-300 cursor-pointer' : ''}`}
    >
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`text-xl font-bold font-mono tabular-nums mt-1.5 ${valColor}`}>{value}</div>
      <div className="text-[11px] text-slate-500 mt-1">{meta}</div>
    </Wrapper>
  );
}
