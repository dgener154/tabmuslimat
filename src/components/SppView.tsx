import { useCallback, useEffect, useMemo, useState } from 'react';
import { CopyrightFooter } from './CopyrightFooter.tsx';
import {
  Ban,
  CalendarPlus,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  Plus,
  Printer,
  ReceiptText,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  KelasRecord,
  KeringananSppRecord,
  PembayaranSppRecord,
  PeriodeSppRecord,
  SafeUser,
  SppBillStatus,
  SppClassArrearsRow,
  SppDiscountType,
  SppPaymentMethod,
  SppReportResult,
  SppReportType,
  SppStudentSummary,
  StudentWithBalance,
  TagihanSppRecord,
  TahunPelajaranRecord,
  TarifSppRecord,
} from '../../shared/types.ts';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api.ts';
import {
  formatDateTimeWIB,
  formatDDMMYYYY,
  formatRupiah,
  formatRupiahCompact,
  getIndonesianMonthName,
  getTodayDateKey,
  resolvePrintSignatureDate,
} from '../lib/format.ts';
import { downloadSppReportPdf, type SppSchoolInfo } from '../lib/sppPdf.ts';
import { ChartCanvas } from './ChartCanvas.tsx';
import { TablePagination, usePagination } from './TablePagination.tsx';

type StaffTab = 'bayar' | 'tagihan' | 'riwayat' | 'laporan' | 'admin';

interface SppViewProps {
  user: SafeUser;
  activeStudentId: string | null;
  schoolInfo: SppSchoolInfo;
  onOpenSppReceipt: (noBukti: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface SppOverviewPayload {
  stats: {
    totalTagihan: number;
    totalPenerimaan: number;
    totalTunggakan: number;
    siswaTertunggak: number;
    totalSiswa: number;
    penerimaanHariIni: number;
    jumlahPembayaranSah: number;
  };
  tarifSpp: TarifSppRecord[];
  periodeSpp: PeriodeSppRecord[];
  keringananSpp: KeringananSppRecord[];
  kelas: KelasRecord[];
  tahunPelajaran: TahunPelajaranRecord[];
  perKelas: SppClassArrearsRow[];
}

const REPORT_TYPES: Array<{ key: SppReportType; label: string }> = [
  { key: 'BULANAN', label: 'Bulanan' },
  { key: 'TAHUNAN', label: 'Tahunan' },
  { key: 'PER_SISWA', label: 'Per Siswa' },
  { key: 'PER_KELAS', label: 'Per Kelas' },
  { key: 'TUNGGAKAN', label: 'Tunggakan' },
  { key: 'PENERIMAAN', label: 'Penerimaan' },
];

function billStatusBadge(status: SppBillStatus): { text: string; cls: string } {
  switch (status) {
    case 'LUNAS':
      return { text: 'Lunas', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200' };
    case 'CICILAN':
      return { text: 'Cicilan', cls: 'text-blue-700 bg-blue-50 border-blue-200' };
    case 'DIBEBASKAN':
      return { text: 'Dibebaskan', cls: 'text-slate-600 bg-slate-100 border-slate-200' };
    default:
      return { text: 'Belum Bayar', cls: 'text-red-700 bg-red-50 border-red-200' };
  }
}

export function SppView({ user, activeStudentId, schoolInfo, onOpenSppReceipt, onNotify }: SppViewProps) {
  if (user.role === 'SISWA') {
    return (
      <StudentSppView
        activeStudentId={activeStudentId}
        onOpenSppReceipt={onOpenSppReceipt}
      />
    );
  }
  return (
    <StaffSppView
      isAdmin={user.role === 'ADMIN'}
      schoolInfo={schoolInfo}
      onOpenSppReceipt={onOpenSppReceipt}
      onNotify={onNotify}
    />
  );
}

// ============================================================================
// SISWA / ORANG TUA VIEW (READ-ONLY, SCOPED TO LINKED CHILD)
// ============================================================================
function StudentSppView({
  activeStudentId,
  onOpenSppReceipt,
}: {
  activeStudentId: string | null;
  onOpenSppReceipt: (noBukti: string) => void;
}) {
  const [summary, setSummary] = useState<SppStudentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const billPager = usePagination(summary?.tagihan ?? [], 10);
  const payPager = usePagination(summary?.riwayatPembayaran ?? [], 10);

  useEffect(() => {
    if (!activeStudentId) {
      setSummary(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    apiFetch<{ summary: SppStudentSummary }>(`/api/spp/student-summary/${encodeURIComponent(activeStudentId)}`)
      .then((res) => setSummary(res.summary))
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [activeStudentId]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
        {error || 'Data pembayaran SPP siswa belum tersedia.'}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Informasi Pembayaran SPP</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          {summary.namaSiswa} · NIS <span className="font-mono">{summary.nis}</span> · Kelas {summary.kelas}. Data SPP terpisah dari saldo tabungan.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiCard label="Total Tagihan SPP" value={formatRupiah(summary.totalTagihan)} meta={`${summary.tagihan.length} bulan tagihan`} />
        <KpiCard label="Total Pembayaran" value={formatRupiah(summary.totalPembayaran)} meta={`${summary.bulanLunas} bulan lunas / bebas`} tone="green" />
        <KpiCard
          label="Sisa Tunggakan"
          value={formatRupiah(summary.sisaTunggakan)}
          meta={summary.bulanBelumLunas > 0 ? `${summary.bulanBelumLunas} bulan belum lunas` : 'Semua tagihan lunas'}
          tone={summary.sisaTunggakan > 0 ? 'red' : 'green'}
          emphasis={summary.sisaTunggakan > 0}
        />
      </div>

      {/* Monthly Bills */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Status Tagihan Bulanan</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-2 pr-3">Bulan Tagihan</th>
                <th className="py-2 pr-3">Jatuh Tempo</th>
                <th className="py-2 pr-3 text-right">Tagihan</th>
                <th className="py-2 pr-3 text-right">Dibayar</th>
                <th className="py-2 pr-3 text-right">Sisa</th>
                <th className="py-2 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {summary.tagihan.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    Belum ada tagihan SPP yang diterbitkan.
                  </td>
                </tr>
              ) : (
                billPager.pageItems.map((t) => {
                  const badge = billStatusBadge(t.status);
                  return (
                    <tr key={t.idTagihan} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">{t.bulanLabel}</div>
                        <div className="text-[11px] text-slate-500">TP {t.tahunPelajaran}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">{formatDDMMYYYY(t.tanggalJatuhTempo)}</td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {formatRupiah(t.nominalTagihan)}
                        {t.potongan > 0 && (
                          <div className="text-[10px] text-emerald-700">Diskon {formatRupiah(t.potongan)}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-700">
                        {formatRupiah(t.totalDibayar)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatRupiah(t.sisaTagihan)}
                      </td>
                      <td className="py-2.5 text-center">
                        <span className={`inline-block px-2 py-0.5 text-[11px] font-medium border rounded-full ${badge.cls}`}>
                          {badge.text}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={billPager.page}
          totalPages={billPager.totalPages}
          totalItems={billPager.total}
          shownCount={billPager.pageItems.length}
          pageSize={billPager.pageSize}
          itemLabel="tagihan"
          onPageChange={billPager.setPage}
          onPageSizeChange={billPager.setPageSize}
          className="mt-2 -mx-5 -mb-5 rounded-b-xl"
        />
      </div>

      {/* Payment History */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Riwayat &amp; Bukti Pembayaran</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-2 pr-3">No. Bukti</th>
                <th className="py-2 pr-3">Tanggal</th>
                <th className="py-2 pr-3">Bulan Dibayar</th>
                <th className="py-2 pr-3">Metode</th>
                <th className="py-2 pr-3 text-right">Nominal</th>
                <th className="py-2 text-right">Bukti</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {summary.riwayatPembayaran.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    Belum ada riwayat pembayaran SPP.
                  </td>
                </tr>
              ) : (
                payPager.pageItems.map((p) => (
                  <tr key={p.idPembayaran} className={p.status === 'DIBATALKAN' ? 'opacity-60' : ''}>
                    <td className="py-2.5 pr-3 font-mono text-slate-900">{p.noBukti}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{formatDDMMYYYY(p.tanggalKey)}</td>
                    <td className="py-2.5 pr-3 text-slate-700">
                      {p.items.map((it) => it.bulanLabel).join(', ')}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600">{p.metode}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold">
                      <span className={p.status === 'DIBATALKAN' ? 'line-through text-slate-400' : 'text-emerald-700'}>
                        {formatRupiah(p.totalNominal)}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenSppReceipt(p.noBukti)}
                        className="inline-flex items-center gap-1 text-[#1769E8] hover:text-[#123B75] font-medium whitespace-nowrap"
                      >
                        <ReceiptText className="w-3.5 h-3.5" />
                        Unduh Bukti
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={payPager.page}
          totalPages={payPager.totalPages}
          totalItems={payPager.total}
          shownCount={payPager.pageItems.length}
          pageSize={payPager.pageSize}
          itemLabel="pembayaran"
          onPageChange={payPager.setPage}
          onPageSizeChange={payPager.setPageSize}
          className="mt-2 -mx-5 -mb-5 rounded-b-xl"
        />
      </div>
    </div>
  );
}

// ============================================================================
// STAFF (ADMIN & BENDAHARA) FULL SPP WORKSPACE
// ============================================================================
function StaffSppView({
  isAdmin,
  schoolInfo,
  onOpenSppReceipt,
  onNotify,
}: {
  isAdmin: boolean;
  schoolInfo: SppSchoolInfo;
  onOpenSppReceipt: (noBukti: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [tab, setTab] = useState<StaffTab>('bayar');
  const [overview, setOverview] = useState<SppOverviewPayload | null>(null);
  const [students, setStudents] = useState<StudentWithBalance[]>([]);
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async () => {
    try {
      const [ov, st] = await Promise.all([
        apiFetch<SppOverviewPayload>('/api/spp/overview'),
        apiFetch<{ students: StudentWithBalance[] }>('/api/students'),
      ]);
      setOverview(ov);
      setStudents(st.students.filter((s) => s.status === 'AKTIF'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat data SPP.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const tabs: Array<{ key: StaffTab; label: string; icon: typeof CreditCard }> = [
    { key: 'bayar', label: 'Bayar SPP', icon: CreditCard },
    { key: 'tagihan', label: 'Tagihan SPP', icon: CalendarPlus },
    { key: 'riwayat', label: 'Riwayat & Struk', icon: ReceiptText },
    { key: 'laporan', label: 'Laporan SPP', icon: FileSpreadsheet },
  ];
  if (isAdmin) {
    tabs.push({ key: 'admin', label: 'Administrasi SPP', icon: Settings2 });
  }

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Pembayaran SPP</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Pengelolaan tagihan, transaksi, dan laporan SPP — terpisah sepenuhnya dari saldo Tabungan Wajib &amp; Reguler.
          </p>
        </div>
      </div>

      {/* Overview KPI Strip */}
      {overview && (
        <div className="no-print grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <KpiCard
            label="Total Penerimaan SPP"
            value={formatRupiah(overview.stats.totalPenerimaan)}
            meta={`${overview.stats.jumlahPembayaranSah} transaksi sah`}
            tone="green"
            emphasis
          />
          <KpiCard
            label="Penerimaan Hari Ini"
            value={formatRupiah(overview.stats.penerimaanHariIni)}
            meta="Pembayaran terverifikasi"
            tone="blue"
          />
          <KpiCard
            label="Total Tagihan Aktif"
            value={formatRupiah(overview.stats.totalTagihan)}
            meta={`${overview.stats.totalSiswa} siswa aktif`}
          />
          <KpiCard
            label="Total Tunggakan"
            value={formatRupiah(overview.stats.totalTunggakan)}
            meta="Sisa belum terbayar"
            tone={overview.stats.totalTunggakan > 0 ? 'red' : 'green'}
          />
          <KpiCard
            label="Siswa Tertunggak"
            value={`${overview.stats.siswaTertunggak} siswa`}
            meta={`Dari ${overview.stats.totalSiswa} siswa aktif`}
            tone={overview.stats.siswaTertunggak > 0 ? 'amber' : 'green'}
          />
        </div>
      )}

      {/* Tabs */}
      <div className="no-print flex items-center gap-1 overflow-x-auto bg-white border border-slate-200 rounded-xl p-1.5">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#123B75] text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading || !overview ? (
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : (
        <>
          {tab === 'bayar' && (
            <PaymentTab
              students={students}
              preselectStudentId={null}
              onClearPreselect={() => {}}
              onSuccess={(noBukti) => {
                void loadOverview();
                onOpenSppReceipt(noBukti);
              }}
              onNotify={onNotify}
            />
          )}
          {tab === 'tagihan' && (
            <BillsTab
              isAdmin={isAdmin}
              overview={overview}
              onRefresh={loadOverview}
              onNotify={onNotify}
            />
          )}
          {tab === 'riwayat' && (
            <HistoryTab
              isAdmin={isAdmin}
              onOpenSppReceipt={onOpenSppReceipt}
              onChanged={loadOverview}
              onNotify={onNotify}
            />
          )}
          {tab === 'laporan' && (
            <ReportsTab
              overview={overview}
              students={students}
              schoolInfo={schoolInfo}
              onNotify={onNotify}
            />
          )}
          {tab === 'admin' && isAdmin && (
            <AdminSettingsTab
              overview={overview}
              students={students}
              onRefresh={loadOverview}
              onNotify={onNotify}
            />
          )}
        </>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
// TAB 1: BAYAR SPP (SINGLE, MULTI-MONTH, CICILAN)
// ----------------------------------------------------------------------------
function PaymentTab({
  students,
  preselectStudentId,
  onClearPreselect,
  onSuccess,
  onNotify,
}: {
  students: StudentWithBalance[];
  preselectStudentId: string | null;
  onClearPreselect: () => void;
  onSuccess: (noBukti: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [search, setSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [summary, setSummary] = useState<SppStudentSummary | null>(null);
  const [loadingBills, setLoadingBills] = useState(false);

  // Selected bill id -> amount string to pay
  const [selectedMap, setSelectedMap] = useState<Record<string, string>>({});
  const [metode, setMetode] = useState<SppPaymentMethod>('TUNAI');
  const [keterangan, setKeterangan] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadStudentSummary = useCallback(async (idSiswa: string) => {
    setSelectedStudentId(idSiswa);
    setSelectedMap({});
    if (!idSiswa) {
      setSummary(null);
      return;
    }
    setLoadingBills(true);
    try {
      const res = await apiFetch<{ summary: SppStudentSummary }>(
        `/api/spp/student-summary/${encodeURIComponent(idSiswa)}`
      );
      setSummary(res.summary);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat tagihan siswa.', 'error');
    } finally {
      setLoadingBills(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (preselectStudentId) {
      void loadStudentSummary(preselectStudentId);
      onClearPreselect();
    }
  }, [preselectStudentId, loadStudentSummary, onClearPreselect]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return students.slice(0, 12);
    return students
      .filter((s) => `${s.namaLengkap} ${s.nis} ${s.namaKelas}`.toLowerCase().includes(q))
      .slice(0, 20);
  }, [students, search]);

  const toggleBill = (bill: TagihanSppRecord) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (bill.idTagihan in next) {
        delete next[bill.idTagihan];
      } else {
        next[bill.idTagihan] = String(bill.sisaTagihan);
      }
      return next;
    });
  };

  const selectAllUnpaid = () => {
    if (!summary) return;
    const next: Record<string, string> = {};
    for (const b of summary.tagihan) {
      if (b.aktif && b.status !== 'LUNAS' && b.status !== 'DIBEBASKAN' && b.sisaTagihan > 0) {
        next[b.idTagihan] = String(b.sisaTagihan);
      }
    }
    setSelectedMap(next);
  };

  const totalBayar = Object.values(selectedMap).reduce((sum, v) => {
    const n = Number(v || 0);
    return sum + (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
  }, 0);

  const handleSubmit = async () => {
    if (!summary) return;
    const items = Object.entries(selectedMap)
      .map(([idTagihan, val]) => ({ idTagihan, nominal: Math.round(Number(val || 0)) }))
      .filter((it) => it.nominal > 0);

    if (items.length === 0) {
      onNotify('Pilih minimal satu bulan tagihan dan isi nominal pembayaran.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const clientRequestId =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `spp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      const res = await apiFetch<{ pembayaran: PembayaranSppRecord; duplicate?: boolean }>(
        '/api/spp/pembayaran',
        {
          method: 'POST',
          body: JSON.stringify({
            idSiswa: summary.idSiswa,
            items,
            metode,
            keterangan: keterangan.trim(),
            clientRequestId,
          }),
        }
      );
      onNotify(`Pembayaran SPP ${res.pembayaran.noBukti} berhasil disimpan.`, 'success');
      setSelectedMap({});
      setKeterangan('');
      await loadStudentSummary(summary.idSiswa);
      onSuccess(res.pembayaran.noBukti);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan pembayaran SPP.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Student Selector */}
      <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 space-y-3 h-fit">
        <h2 className="text-sm font-semibold text-slate-900">1. Cari &amp; Pilih Siswa</h2>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Ketik nama, NIS, atau kelas..."
            className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1769E8]"
          />
        </div>
        <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-lg">
          {filteredStudents.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">Siswa tidak ditemukan.</div>
          ) : (
            filteredStudents.map((s) => {
              const active = s.idSiswa === selectedStudentId;
              return (
                <button
                  key={s.idSiswa}
                  type="button"
                  onClick={() => void loadStudentSummary(s.idSiswa)}
                  className={`w-full text-left px-3 py-2.5 transition-colors ${
                    active ? 'bg-blue-50 text-[#123B75]' : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="text-xs font-semibold">{s.namaLengkap}</div>
                  <div className="text-[11px] text-slate-500">
                    NIS <span className="font-mono">{s.nis}</span> · Kelas {s.namaKelas}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Bills & Checkout */}
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        {!selectedStudentId ? (
          <div className="py-16 text-center">
            <CreditCard className="w-9 h-9 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-600">Pilih siswa di panel kiri untuk melihat &amp; membayar tagihan SPP.</p>
            <p className="text-xs text-slate-400 mt-1">Mendukung pembayaran satu bulan, beberapa bulan sekaligus, maupun cicilan.</p>
          </div>
        ) : loadingBills || !summary ? (
          <div className="py-12 text-center text-xs text-slate-500">Memuat daftar tagihan siswa...</div>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-[#123B75]">{summary.namaSiswa}</h2>
                <p className="text-xs text-slate-500">
                  NIS <span className="font-mono">{summary.nis}</span> · Kelas {summary.kelas} · Sisa Tunggakan:{' '}
                  <span className="font-mono font-semibold text-red-700">{formatRupiah(summary.sisaTunggakan)}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={selectAllUnpaid}
                className="px-3 py-1.5 text-xs font-medium text-[#123B75] bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 whitespace-nowrap"
              >
                Pilih Semua Belum Lunas
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 pr-2 w-8">Pilih</th>
                    <th className="py-2 pr-3">Bulan Tagihan</th>
                    <th className="py-2 pr-3 text-right">Tagihan</th>
                    <th className="py-2 pr-3 text-right">Dibayar</th>
                    <th className="py-2 pr-3 text-right">Sisa</th>
                    <th className="py-2 pr-3 text-center">Status</th>
                    <th className="py-2 text-right w-36">Nominal Bayar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {summary.tagihan.map((b) => {
                    const payable = b.aktif && b.status !== 'LUNAS' && b.status !== 'DIBEBASKAN' && b.sisaTagihan > 0;
                    const checked = b.idTagihan in selectedMap;
                    const badge = billStatusBadge(b.status);
                    return (
                      <tr key={b.idTagihan} className={!b.aktif ? 'opacity-50' : checked ? 'bg-blue-50/40' : ''}>
                        <td className="py-2.5 pr-2">
                          <input
                            type="checkbox"
                            disabled={!payable}
                            checked={checked}
                            onChange={() => toggleBill(b)}
                            className="w-4 h-4 rounded border-slate-300 text-[#123B75] focus:ring-[#1769E8]"
                          />
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{b.bulanLabel}</div>
                          <div className="text-[11px] text-slate-400">
                            Jatuh tempo {formatDDMMYYYY(b.tanggalJatuhTempo)}
                            {!b.aktif ? ' · Nonaktif' : ''}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                          {formatRupiah(b.nominalTagihan)}
                          {b.potongan > 0 && (
                            <div className="text-[10px] text-emerald-700">-{formatRupiah(b.potongan)}</div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-700">
                          {formatRupiah(b.totalDibayar)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums font-semibold">
                          {formatRupiah(b.sisaTagihan)}
                        </td>
                        <td className="py-2.5 pr-3 text-center">
                          <span className={`inline-block px-2 py-0.5 text-[10px] font-medium border rounded-full ${badge.cls}`}>
                            {badge.text}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {checked ? (
                            <input
                              type="number"
                              min={1}
                              max={b.sisaTagihan}
                              value={selectedMap[b.idTagihan]}
                              onChange={(e) =>
                                setSelectedMap((prev) => ({ ...prev, [b.idTagihan]: e.target.value }))
                              }
                              className="w-32 px-2 py-1 text-right font-mono text-xs border border-blue-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1769E8]"
                            />
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Payment Footer Form */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Metode Pembayaran</label>
                <select
                  value={metode}
                  onChange={(e) => setMetode(e.target.value as SppPaymentMethod)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TUNAI">Tunai</option>
                  <option value="TRANSFER">Transfer Bank</option>
                </select>
              </div>
              <div className="md:col-span-5">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Keterangan (opsional)</label>
                <input
                  type="text"
                  value={keterangan}
                  onChange={(e) => setKeterangan(e.target.value)}
                  placeholder="Mis. Lunas SPP semester ganjil / cicilan ke-1"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div className="md:col-span-4 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600">Total Dibayar</span>
                  <span className="text-base font-bold font-mono text-[#123B75]">{formatRupiah(totalBayar)}</span>
                </div>
                <button
                  type="button"
                  disabled={submitting || totalBayar <= 0}
                  onClick={() => void handleSubmit()}
                  className="w-full py-2.5 px-4 text-xs font-bold text-white bg-[#123B75] hover:bg-[#0e2e5c] disabled:opacity-50 rounded-lg transition-colors"
                >
                  {submitting ? 'Memproses...' : 'Simpan Pembayaran & Cetak Struk'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// TAB 2: TAGIHAN SPP
// ----------------------------------------------------------------------------
function BillsTab({
  isAdmin,
  overview,
  onRefresh,
  onNotify,
}: {
  isAdmin: boolean;
  overview: SppOverviewPayload;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [bills, setBills] = useState<TagihanSppRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterKelas, setFilterKelas] = useState('ALL');
  const [filterPeriode, setFilterPeriode] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [genPeriode, setGenPeriode] = useState(overview.periodeSpp[0]?.periodeKey ?? '');
  const [generating, setGenerating] = useState(false);
  const billsPager = usePagination(bills, 10);

  const loadBills = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        idKelas: filterKelas,
        periodeKey: filterPeriode,
        status: filterStatus,
        search,
      });
      const res = await apiFetch<{ tagihan: TagihanSppRecord[] }>(`/api/spp/tagihan?${qs.toString()}`);
      setBills(res.tagihan);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat daftar tagihan.', 'error');
    } finally {
      setLoading(false);
    }
  }, [filterKelas, filterPeriode, filterStatus, search, onNotify]);

  useEffect(() => {
    void loadBills();
  }, [loadBills]);

  const handleGenerate = async () => {
    if (!genPeriode) return;
    setGenerating(true);
    try {
      const res = await apiFetch<{ created: number; skipped: number }>('/api/spp/tagihan/generate', {
        method: 'POST',
        body: JSON.stringify({ periodeKey: genPeriode }),
      });
      onNotify(`Tagihan periode ${genPeriode}: ${res.created} dibuat baru, ${res.skipped} sudah ada (anti-duplikat).`, 'success');
      await Promise.all([loadBills(), onRefresh()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat tagihan.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleToggleBill = async (idTagihan: string) => {
    try {
      await apiFetch(`/api/spp/tagihan/${encodeURIComponent(idTagihan)}/toggle`, { method: 'PATCH' });
      onNotify('Status tagihan berhasil diperbarui.', 'success');
      await Promise.all([loadBills(), onRefresh()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengubah status tagihan.', 'error');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari siswa / NIS..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-48"
            />
          </div>
          <select value={filterKelas} onChange={(e) => setFilterKelas(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
            <option value="ALL">Semua Kelas</option>
            {overview.kelas.map((k) => (
              <option key={k.idKelas} value={k.idKelas}>Kelas {k.namaKelas}</option>
            ))}
          </select>
          <select value={filterPeriode} onChange={(e) => setFilterPeriode(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
            <option value="ALL">Semua Bulan</option>
            {overview.periodeSpp.map((p) => (
              <option key={p.idPeriode} value={p.periodeKey}>{p.label}</option>
            ))}
          </select>
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
            <option value="ALL">Semua Status</option>
            <option value="BELUM_BAYAR">Belum Bayar</option>
            <option value="CICILAN">Cicilan</option>
            <option value="LUNAS">Lunas</option>
            <option value="DIBEBASKAN">Dibebaskan</option>
          </select>
        </div>

        {isAdmin && overview.periodeSpp.length > 0 && (
          <div className="flex items-center gap-2">
            <select value={genPeriode} onChange={(e) => setGenPeriode(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              {overview.periodeSpp.map((p) => (
                <option key={p.idPeriode} value={p.periodeKey}>{p.label}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1769E8] hover:bg-[#123B75] rounded-lg disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {generating ? 'Membuat...' : 'Generate Tagihan'}
            </button>
          </div>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
              <th className="py-2 pr-3">Bulan</th>
              <th className="py-2 pr-3">Siswa</th>
              <th className="py-2 pr-3">Kelas</th>
              <th className="py-2 pr-3 text-right">Tagihan</th>
              <th className="py-2 pr-3 text-right">Dibayar</th>
              <th className="py-2 pr-3 text-right">Sisa</th>
              <th className="py-2 pr-3 text-center">Status</th>
              {isAdmin && <th className="py-2 text-right">Aksi</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {loading ? (
              <tr><td colSpan={8} className="py-8 text-center text-slate-400">Memuat tagihan...</td></tr>
            ) : bills.length === 0 ? (
              <tr><td colSpan={8} className="py-8 text-center text-slate-400">Tidak ada tagihan yang sesuai filter.</td></tr>
            ) : (
              billsPager.pageItems.map((b) => {
                const badge = billStatusBadge(b.status);
                return (
                  <tr key={b.idTagihan} className={!b.aktif ? 'opacity-50 bg-slate-50' : 'hover:bg-slate-50/70'}>
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-900">{b.bulanLabel}</div>
                      <div className="text-[10px] text-slate-400">TP {b.tahunPelajaran}</div>
                    </td>
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-900">{b.namaSiswa}</div>
                      <div className="text-[10px] text-slate-500 font-mono">{b.nis}</div>
                    </td>
                    <td className="py-2 pr-3 text-slate-700">{b.kelas}</td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums">
                      {formatRupiah(b.nominalTagihan)}
                      {b.potongan > 0 && <div className="text-[10px] text-emerald-700">Diskon {formatRupiah(b.potongan)}</div>}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-emerald-700">{formatRupiah(b.totalDibayar)}</td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums font-semibold">{formatRupiah(b.sisaTagihan)}</td>
                    <td className="py-2 pr-3 text-center">
                      <span className={`inline-block px-2 py-0.5 text-[10px] font-medium border rounded-full ${badge.cls}`}>
                        {badge.text}
                      </span>
                    </td>
                    {isAdmin && (
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void handleToggleBill(b.idTagihan)}
                          className="text-[11px] font-medium text-slate-600 hover:text-[#123B75] whitespace-nowrap"
                        >
                          {b.aktif ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <TablePagination
        page={billsPager.page}
        totalPages={billsPager.totalPages}
        totalItems={billsPager.total}
        shownCount={billsPager.pageItems.length}
        pageSize={billsPager.pageSize}
        loading={loading}
        itemLabel="tagihan"
        onPageChange={billsPager.setPage}
        onPageSizeChange={billsPager.setPageSize}
        className="-mx-5 -mb-5 rounded-b-xl"
      />
    </div>
  );
}

// ----------------------------------------------------------------------------
// TAB 4: RIWAYAT & STRUK + PEMBATALAN (ADMIN ONLY)
// ----------------------------------------------------------------------------
function HistoryTab({
  isAdmin,
  onOpenSppReceipt,
  onChanged,
  onNotify,
}: {
  isAdmin: boolean;
  onOpenSppReceipt: (noBukti: string) => void;
  onChanged: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [list, setList] = useState<PembayaranSppRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [cancelTarget, setCancelTarget] = useState<PembayaranSppRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const historyPager = usePagination(list, 10);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const res = await apiFetch<{ pembayaran: PembayaranSppRecord[] }>(`/api/spp/pembayaran${qs}`);
      setList(res.pembayaran);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat riwayat pembayaran.', 'error');
    } finally {
      setLoading(false);
    }
  }, [search, onNotify]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    if (cancelReason.trim().length < 5) {
      onNotify('Alasan pembatalan wajib minimal 5 karakter.', 'error');
      return;
    }
    setCancelling(true);
    try {
      await apiFetch(`/api/spp/pembayaran/${encodeURIComponent(cancelTarget.idPembayaran)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      onNotify(`Pembayaran ${cancelTarget.noBukti} dibatalkan dan sisa tagihan dipulihkan.`, 'success');
      setCancelTarget(null);
      setCancelReason('');
      await Promise.all([loadList(), onChanged()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membatalkan pembayaran.', 'error');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Riwayat Pembayaran SPP</h2>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari no. bukti, nama, NIS..."
            className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg w-60"
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
              <th className="py-2 pr-3">No. Bukti</th>
              <th className="py-2 pr-3">Tanggal</th>
              <th className="py-2 pr-3">Siswa</th>
              <th className="py-2 pr-3">Bulan Dibayar</th>
              <th className="py-2 pr-3">Metode</th>
              <th className="py-2 pr-3 text-right">Total</th>
              <th className="py-2 pr-3">Petugas</th>
              <th className="py-2 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {loading ? (
              <tr><td colSpan={8} className="py-8 text-center text-slate-400">Memuat riwayat...</td></tr>
            ) : list.length === 0 ? (
              <tr><td colSpan={8} className="py-8 text-center text-slate-400">Belum ada pembayaran SPP.</td></tr>
            ) : (
              historyPager.pageItems.map((p) => (
                <tr key={p.idPembayaran} className={p.status === 'DIBATALKAN' ? 'bg-red-50/30 opacity-75' : 'hover:bg-slate-50/70'}>
                  <td className="py-2.5 pr-3">
                    <div className="font-mono text-slate-900">{p.noBukti}</div>
                    {p.status === 'DIBATALKAN' && (
                      <div className="text-[10px] font-semibold text-red-700">DIBATALKAN</div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600">{formatDateTimeWIB(p.tanggal).replace(' WIB', '')}</td>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-900">{p.namaSiswa}</div>
                    <div className="text-[10px] text-slate-500">{p.nis} · {p.kelas}</div>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-700 max-w-[200px]">
                    {p.items.map((it) => it.bulanLabel).join(', ')}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600">{p.metode}</td>
                  <td className={`py-2.5 pr-3 text-right font-mono tabular-nums font-semibold ${p.status === 'DIBATALKAN' ? 'line-through text-slate-400' : 'text-emerald-700'}`}>
                    {formatRupiah(p.totalNominal)}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-600">{p.namaPetugas}</td>
                  <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onOpenSppReceipt(p.noBukti)}
                      className="inline-flex items-center gap-1 text-[#1769E8] hover:text-[#123B75] font-medium"
                    >
                      <ReceiptText className="w-3.5 h-3.5" />
                      Struk
                    </button>
                    {isAdmin && p.status === 'BERHASIL' && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelTarget(p);
                          setCancelReason('');
                        }}
                        className="inline-flex items-center gap-1 text-red-700 hover:text-red-900 font-medium"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Batal
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <TablePagination
        page={historyPager.page}
        totalPages={historyPager.totalPages}
        totalItems={historyPager.total}
        shownCount={historyPager.pageItems.length}
        pageSize={historyPager.pageSize}
        loading={loading}
        itemLabel="pembayaran"
        onPageChange={historyPager.setPage}
        onPageSizeChange={historyPager.setPageSize}
        className="-mx-5 -mb-5 rounded-b-xl"
      />

      {/* Cancel Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Batalkan Pembayaran SPP</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Bukti <span className="font-mono">{cancelTarget.noBukti}</span> ({formatRupiah(cancelTarget.totalNominal)}) akan ditandai batal &amp; tercatat di audit log.
                </p>
              </div>
              <button type="button" onClick={() => setCancelTarget(null)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Alasan Pembatalan</label>
              <textarea
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Mis. Kesalahan pencatatan nominal atau duplikasi input"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void confirmCancel()}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50"
              >
                {cancelling ? 'Membatalkan...' : 'Konfirmasi Pembatalan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
// TAB 5: LAPORAN SPP (6 JENIS + PREVIEW, CETAK, PDF, CSV)
// ----------------------------------------------------------------------------
function ReportsTab({
  overview,
  students,
  schoolInfo,
  onNotify,
}: {
  overview: SppOverviewPayload;
  students: StudentWithBalance[];
  schoolInfo: SppSchoolInfo;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const today = getTodayDateKey();
  const [tipe, setTipe] = useState<SppReportType>('BULANAN');
  const tanggal = today;
  const [bulan, setBulan] = useState(Number(today.slice(5, 7)));
  const [tahun, setTahun] = useState(Number(today.slice(0, 4)));
  const [idKelas, setIdKelas] = useState('ALL');
  const [idSiswa, setIdSiswa] = useState(students[0]?.idSiswa ?? '');
  const [tahunPelajaranId, setTahunPelajaranId] = useState('ALL');
  const [report, setReport] = useState<SppReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const buildQuery = useCallback(() => {
    const qs = new URLSearchParams({
      tipe,
      tanggal,
      bulan: String(bulan),
      tahun: String(tahun),
      idKelas,
      tahunPelajaranId,
    });
    if (tipe === 'PER_SISWA' && idSiswa) {
      qs.set('idSiswa', idSiswa);
    }
    return qs.toString();
  }, [tipe, tanggal, bulan, tahun, idKelas, idSiswa, tahunPelajaranId]);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ report: SppReportResult }>(`/api/spp/reports?${buildQuery()}`);
      setReport(res.report);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat laporan SPP.', 'error');
    } finally {
      setLoading(false);
    }
  }, [buildQuery, onNotify]);

  useEffect(() => {
    void fetchReport();
  }, [fetchReport]);

  const handleDownloadPdf = async () => {
    if (!report) return;
    setExportingPdf(true);
    try {
      await downloadSppReportPdf(report, schoolInfo);
      onNotify(`PDF ${report.judulLaporan} berhasil diunduh.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF laporan.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadCsv = async () => {
    try {
      await downloadAuthenticatedFile(
        `/api/spp/reports/export-csv?${buildQuery()}`,
        `LAPORAN_SPP_${tipe}_${tanggal}.csv`
      );
      onNotify('File CSV laporan SPP berhasil diunduh.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengunduh CSV.', 'error');
    }
  };

  const chartConfig = useMemo(() => {
    if (!report || report.seriGrafik.length === 0) return null;
    return {
      type: 'bar' as const,
      data: {
        labels: report.seriGrafik.map((s) => s.label),
        datasets: [
          {
            label: 'Penerimaan SPP',
            data: report.seriGrafik.map((s) => s.penerimaan),
            backgroundColor: '#1769E8',
            borderRadius: 4,
          },
          {
            label: 'Tunggakan',
            data: report.seriGrafik.map((s) => s.tunggakan),
            backgroundColor: '#dc2626',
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
    };
  }, [report]);

  const sig = resolvePrintSignatureDate(schoolInfo);

  return (
    <div className="space-y-4">
      <div className="no-print bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {REPORT_TYPES.map((rt) => (
            <button
              key={rt.key}
              type="button"
              onClick={() => setTipe(rt.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                tipe === rt.key
                  ? 'bg-[#123B75] text-white border-[#123B75]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {rt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-end gap-2.5">
            {(tipe === 'BULANAN' || tipe === 'PENERIMAAN') && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Bulan</label>
                <select value={bulan} onChange={(e) => setBulan(Number(e.target.value))} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>{getIndonesianMonthName(m)}</option>
                  ))}
                </select>
              </div>
            )}
            {(tipe === 'BULANAN' || tipe === 'TAHUNAN' || tipe === 'PENERIMAAN') && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Tahun</label>
                <input
                  type="number"
                  value={tahun}
                  onChange={(e) => setTahun(Number(e.target.value))}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-24"
                />
              </div>
            )}
            {tipe === 'PER_SISWA' && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Pilih Siswa</label>
                <select value={idSiswa} onChange={(e) => setIdSiswa(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[240px]">
                  {students.map((s) => (
                    <option key={s.idSiswa} value={s.idSiswa}>{s.namaLengkap} ({s.namaKelas})</option>
                  ))}
                </select>
              </div>
            )}
            {tipe !== 'PER_SISWA' && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Kelas</label>
                <select value={idKelas} onChange={(e) => setIdKelas(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="ALL">Semua Kelas</option>
                  {overview.kelas.map((k) => (
                    <option key={k.idKelas} value={k.idKelas}>Kelas {k.namaKelas}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Tahun Pelajaran</label>
              <select value={tahunPelajaranId} onChange={(e) => setTahunPelajaranId(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="ALL">Semua</option>
                {overview.tahunPelajaran.map((tp) => (
                  <option key={tp.idTahunPelajaran} value={tp.idTahunPelajaran}>TP {tp.nama}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!report}
              onClick={() => setPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#123B75] bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50"
            >
              <Eye className="w-3.5 h-3.5" /> Preview
            </button>
            <button
              type="button"
              disabled={!report}
              onClick={() => {
                setPreviewOpen(true);
                setTimeout(() => window.print(), 250);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#123B75] rounded-lg hover:bg-[#0e2e5c] disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" /> Cetak
            </button>
            <button
              type="button"
              disabled={!report || exportingPdf}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" /> {exportingPdf ? 'Menyiapkan...' : 'PDF'}
            </button>
            <button
              type="button"
              disabled={!report}
              onClick={() => void handleDownloadCsv()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> CSV / Excel
            </button>
          </div>
        </div>
      </div>

      {loading || !report ? (
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : (
        <div className="no-print space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard label="Total Penerimaan" value={formatRupiah(report.ringkasan.totalPenerimaan)} meta={`${report.ringkasan.jumlahPembayaran} transaksi sah`} tone="green" emphasis />
            <KpiCard label="Tunai / Transfer" value={`${formatRupiahCompact(report.ringkasan.totalTunai)} / ${formatRupiahCompact(report.ringkasan.totalTransfer)}`} meta="Rincian metode bayar" tone="blue" />
            <KpiCard label="Total Tunggakan" value={formatRupiah(report.ringkasan.totalTunggakan)} meta={`${report.ringkasan.jumlahSiswaTertunggak} siswa belum lunas`} tone={report.ringkasan.totalTunggakan > 0 ? 'red' : 'green'} />
            <KpiCard label="Tagihan Lunas / Belum" value={`${report.ringkasan.jumlahTagihanLunas} / ${report.ringkasan.jumlahTagihanBelumBayar}`} meta={`${report.ringkasan.jumlahTagihanCicilan} cicilan · ${report.ringkasan.jumlahTagihanDibebaskan} bebas`} />
          </div>

          {chartConfig && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">Grafik {report.judulLaporan}</h3>
              <ChartCanvas config={chartConfig} height={220} />
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="mb-3">
              <h3 className="text-sm font-bold text-[#123B75]">{report.judulLaporan}</h3>
              <p className="text-xs text-slate-500">Periode: {report.periodeLabel}</p>
            </div>
            <ReportTableBody report={report} />
          </div>
        </div>
      )}

      {/* Printable Preview Modal */}
      {previewOpen && report && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 p-4 overflow-y-auto passbook-print-modal flex justify-center">
          <div className="bg-white rounded-xl max-w-6xl w-full shadow-xl overflow-hidden passbook-print-modal-inner h-fit">
            <div className="no-print flex items-center justify-between px-5 py-3 bg-slate-50 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Pratinjau Cetak — {report.judulLaporan}</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#123B75] rounded-lg hover:bg-[#0e2e5c]"
                >
                  <Printer className="w-3.5 h-3.5" /> Cetak A4 Landscape
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 passbook-print-root">
              <div className="passbook-sheet space-y-4">
                <div className="flex items-center justify-between gap-4 border-b-2 border-[#123B75] pb-3 relative">
                  <div className="flex items-center gap-3">
                    {schoolInfo.logoUrl && (
                      <img src={schoolInfo.logoUrl} alt="Logo" referrerPolicy="no-referrer" className="w-12 h-12 object-contain" />
                    )}
                    <div>
                      <div className="text-[10px] font-bold tracking-wider text-[#1769E8] uppercase">SITAB · Modul Pembayaran SPP</div>
                      <div className="text-base font-bold text-[#123B75] uppercase">{schoolInfo.namaSekolah}</div>
                      <div className="text-[11px] text-slate-600">{schoolInfo.alamatSekolah}{schoolInfo.kota ? `, ${schoolInfo.kota}` : ''}</div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="inline-block px-3 py-1 text-xs font-bold text-white bg-[#123B75] rounded">{report.judulLaporan.toUpperCase()}</div>
                    <div className="text-[11px] text-slate-600 mt-1">{report.periodeLabel}</div>
                  </div>
                  <div className="absolute left-0 right-0 -bottom-[5px] h-[2px] bg-[#F5B82E]" />
                </div>

                <div className="grid grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div><div className="text-[10px] text-slate-500">Total Penerimaan</div><div className="font-bold font-mono text-emerald-700">{formatRupiah(report.ringkasan.totalPenerimaan)}</div></div>
                  <div><div className="text-[10px] text-slate-500">Tunai / Transfer</div><div className="font-semibold font-mono text-[#123B75]">{formatRupiah(report.ringkasan.totalTunai)} / {formatRupiah(report.ringkasan.totalTransfer)}</div></div>
                  <div><div className="text-[10px] text-slate-500">Total Tagihan</div><div className="font-semibold font-mono text-slate-900">{formatRupiah(report.ringkasan.totalTagihan)}</div></div>
                  <div><div className="text-[10px] text-slate-500">Total Tunggakan</div><div className="font-bold font-mono text-red-700">{formatRupiah(report.ringkasan.totalTunggakan)}</div></div>
                </div>

                <ReportTableBody report={report} printMode />

                <div className="grid grid-cols-2 gap-8 pt-6 text-xs text-center passbook-avoid-break">
                  <div>
                    <div>Mengetahui,</div>
                    <div className="font-bold text-[#123B75]">Kepala Madrasah</div>
                    <div className="h-14" />
                    <div className="font-bold underline">{schoolInfo.namaKepalaSekolah || '_______________________'}</div>
                    {schoolInfo.nipKepalaSekolah && <div className="text-[11px] text-slate-600">NIP. {schoolInfo.nipKepalaSekolah}</div>}
                  </div>
                  <div>
                    <div>{sig.combined},</div>
                    <div className="font-bold text-[#123B75]">Bendahara</div>
                    <div className="h-14" />
                    <div className="font-bold underline">{schoolInfo.namaBendahara || '_______________________'}</div>
                    <div className="text-[11px] text-slate-600">Pengelola Pembayaran SPP</div>
                  </div>
                </div>
                <CopyrightFooter variant="print" className="mt-4" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ReportTableBody({ report, printMode = false }: { report: SppReportResult; printMode?: boolean }) {
  const tunggakanPager = usePagination(report.rekapTunggakanSiswa, 10);
  const kelasPager = usePagination(report.rekapPerKelas, 10);
  const pembayaranPager = usePagination(report.pembayaran, 10);

  const visibleTunggakan = printMode ? report.rekapTunggakanSiswa : tunggakanPager.pageItems;
  const visibleKelas = printMode ? report.rekapPerKelas : kelasPager.pageItems;
  const visiblePembayaran = printMode ? report.pembayaran : pembayaranPager.pageItems;

  const tableCls = printMode ? 'w-full text-[11px] border-collapse passbook-table' : 'w-full text-left border-collapse text-xs';
  const thCls = printMode
    ? 'border border-slate-300 bg-[#123B75] text-white px-2 py-1.5 font-semibold'
    : 'py-2 pr-3 border-b border-slate-200 text-[11px] font-semibold text-slate-500';
  const tdCls = printMode
    ? 'border border-slate-200 px-2 py-1'
    : 'py-2 pr-3 border-b border-slate-100';

  return (
    <div>
      <div className="overflow-x-auto">
        {report.tipe === 'TUNGGAKAN' ? (
          <table className={tableCls}>
            <thead>
              <tr>
                <th className={thCls}>NIS</th>
                <th className={thCls}>Nama Siswa</th>
                <th className={thCls}>Kelas</th>
                <th className={`${thCls} text-center`}>Bulan</th>
                <th className={`${thCls} text-right`}>Tagihan</th>
                <th className={`${thCls} text-right`}>Dibayar</th>
                <th className={`${thCls} text-right`}>Tunggakan</th>
                <th className={`${thCls} text-center`}>Status</th>
              </tr>
            </thead>
            <tbody>
              {visibleTunggakan.map((r) => (
                <tr key={r.idSiswa}>
                  <td className={`${tdCls} font-mono`}>{r.nis}</td>
                  <td className={tdCls}>{r.namaSiswa}</td>
                  <td className={tdCls}>{r.kelas}</td>
                  <td className={`${tdCls} text-center`}>{r.jumlahBulanTertunggak}</td>
                  <td className={`${tdCls} text-right font-mono`}>{formatRupiah(r.totalTagihan)}</td>
                  <td className={`${tdCls} text-right font-mono text-emerald-700`}>{formatRupiah(r.totalDibayar)}</td>
                  <td className={`${tdCls} text-right font-mono font-bold text-red-700`}>{formatRupiah(r.totalTunggakan)}</td>
                  <td className={`${tdCls} text-center`}>{r.statusPenyelesaian === 'LUNAS' ? 'Lunas' : 'Belum Lunas'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : report.tipe === 'PER_KELAS' ? (
          <table className={tableCls}>
            <thead>
              <tr>
                <th className={thCls}>Kelas</th>
                <th className={`${thCls} text-center`}>Jml Siswa</th>
                <th className={`${thCls} text-center`}>Tertunggak</th>
                <th className={`${thCls} text-right`}>Total Tagihan</th>
                <th className={`${thCls} text-right`}>Penerimaan</th>
                <th className={`${thCls} text-right`}>Tunggakan</th>
                <th className={`${thCls} text-right`}>% Lunas</th>
              </tr>
            </thead>
            <tbody>
              {visibleKelas.map((c) => (
                <tr key={c.idKelas}>
                  <td className={`${tdCls} font-semibold`}>Kelas {c.namaKelas}</td>
                  <td className={`${tdCls} text-center`}>{c.jumlahSiswa}</td>
                  <td className={`${tdCls} text-center`}>{c.siswaTertunggak}</td>
                  <td className={`${tdCls} text-right font-mono`}>{formatRupiah(c.totalTagihan)}</td>
                  <td className={`${tdCls} text-right font-mono text-emerald-700`}>{formatRupiah(c.totalPenerimaan)}</td>
                  <td className={`${tdCls} text-right font-mono text-red-700`}>{formatRupiah(c.totalTunggakan)}</td>
                  <td className={`${tdCls} text-right font-mono`}>{c.persentaseLunas}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className={tableCls}>
            <thead>
              <tr>
                <th className={thCls}>No. Bukti</th>
                <th className={thCls}>Tanggal</th>
                <th className={thCls}>Siswa</th>
                <th className={thCls}>Kelas</th>
                <th className={thCls}>Bulan Dibayar</th>
                <th className={thCls}>Metode</th>
                <th className={`${thCls} text-right`}>Nominal</th>
                <th className={thCls}>Petugas</th>
                <th className={`${thCls} text-center`}>Status</th>
              </tr>
            </thead>
            <tbody>
              {report.pembayaran.length === 0 ? (
                <tr>
                  <td colSpan={9} className={`${tdCls} py-6 text-center text-slate-400`}>
                    Tidak ada transaksi pembayaran SPP pada periode ini.
                  </td>
                </tr>
              ) : (
                visiblePembayaran.map((p) => (
                  <tr key={p.idPembayaran}>
                    <td className={`${tdCls} font-mono`}>{p.noBukti}</td>
                    <td className={tdCls}>{formatDDMMYYYY(p.tanggalKey)}</td>
                    <td className={tdCls}>{p.namaSiswa}</td>
                    <td className={tdCls}>{p.kelas}</td>
                    <td className={tdCls}>{p.items.map((i) => i.bulanLabel).join(', ')}</td>
                    <td className={tdCls}>{p.metode}</td>
                    <td className={`${tdCls} text-right font-mono font-semibold`}>{formatRupiah(p.totalNominal)}</td>
                    <td className={tdCls}>{p.namaPetugas}</td>
                    <td className={`${tdCls} text-center`}>{p.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {!printMode && report.tipe === 'TUNGGAKAN' && (
        <TablePagination
          page={tunggakanPager.page}
          totalPages={tunggakanPager.totalPages}
          totalItems={tunggakanPager.total}
          shownCount={tunggakanPager.pageItems.length}
          pageSize={tunggakanPager.pageSize}
          itemLabel="siswa"
          onPageChange={tunggakanPager.setPage}
          onPageSizeChange={tunggakanPager.setPageSize}
          className="mt-2 rounded-b-xl"
        />
      )}
      {!printMode && report.tipe === 'PER_KELAS' && (
        <TablePagination
          page={kelasPager.page}
          totalPages={kelasPager.totalPages}
          totalItems={kelasPager.total}
          shownCount={kelasPager.pageItems.length}
          pageSize={kelasPager.pageSize}
          itemLabel="kelas"
          onPageChange={kelasPager.setPage}
          onPageSizeChange={kelasPager.setPageSize}
          className="mt-2 rounded-b-xl"
        />
      )}
      {!printMode && report.tipe !== 'TUNGGAKAN' && report.tipe !== 'PER_KELAS' && (
        <TablePagination
          page={pembayaranPager.page}
          totalPages={pembayaranPager.totalPages}
          totalItems={pembayaranPager.total}
          shownCount={pembayaranPager.pageItems.length}
          pageSize={pembayaranPager.pageSize}
          itemLabel="transaksi"
          onPageChange={pembayaranPager.setPage}
          onPageSizeChange={pembayaranPager.setPageSize}
          className="mt-2 rounded-b-xl"
        />
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------
// TAB 6: ADMINISTRASI SPP (ADMIN ONLY — TARIF, PERIODE, KERINGANAN)
// ----------------------------------------------------------------------------
function AdminSettingsTab({
  overview,
  students,
  onRefresh,
  onNotify,
}: {
  overview: SppOverviewPayload;
  students: StudentWithBalance[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  // Tarif form
  const [tarifKelas, setTarifKelas] = useState(overview.kelas[0]?.idKelas ?? '');
  const [tarifTp, setTarifTp] = useState(overview.tahunPelajaran.find((t) => t.aktif)?.idTahunPelajaran ?? overview.tahunPelajaran[0]?.idTahunPelajaran ?? '');
  const [tarifNominal, setTarifNominal] = useState('150000');
  const [deleteTarifTarget, setDeleteTarifTarget] = useState<TarifSppRecord | null>(null);
  const [deletingTarif, setDeletingTarif] = useState(false);

  // Periode form
  const [prdTp, setPrdTp] = useState(tarifTp);
  const [prdBulan, setPrdBulan] = useState(1);
  const [prdTahun, setPrdTahun] = useState(2027);
  const [prdDue, setPrdDue] = useState('2027-01-10');
  const [prdAutoGen, setPrdAutoGen] = useState(true);

  // Keringanan form
  const [krnSiswa, setKrnSiswa] = useState(students[0]?.idSiswa ?? '');
  const [krnTipe, setKrnTipe] = useState<SppDiscountType>('NOMINAL');
  const [krnNilai, setKrnNilai] = useState('25000');
  const [krnMulai, setKrnMulai] = useState(overview.periodeSpp[0]?.periodeKey ?? '2026-07');
  const [krnSampai, setKrnSampai] = useState('');
  const [krnAlasan, setKrnAlasan] = useState('');
  const tarifPager = usePagination(overview.tarifSpp, 10);
  const keringananPager = usePagination(overview.keringananSpp, 10);

  const addTarif = async () => {
    try {
      await apiFetch('/api/spp/tarif', {
        method: 'POST',
        body: JSON.stringify({
          idKelas: tarifKelas,
          tahunPelajaranId: tarifTp,
          nominal: Number(tarifNominal),
        }),
      });
      onNotify('Tarif SPP baru berhasil ditambahkan.', 'success');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah tarif.', 'error');
    }
  };

  const updateTarifNominal = async (t: TarifSppRecord) => {
    const next = Math.round(Number(t.nominal));
    try {
      await apiFetch(`/api/spp/tarif/${encodeURIComponent(t.idTarif)}`, {
        method: 'PUT',
        body: JSON.stringify({ nominal: next, aktif: !t.aktif }),
      });
      onNotify(`Status tarif Kelas ${t.namaKelas} diperbarui.`, 'success');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui tarif.', 'error');
    }
  };

  const confirmDeleteTarif = async () => {
    if (!deleteTarifTarget) return;
    setDeletingTarif(true);
    try {
      const res = await apiFetch<{ message?: string }>(
        `/api/spp/tarif/${encodeURIComponent(deleteTarifTarget.idTarif)}`,
        { method: 'DELETE' }
      );
      onNotify(res.message || `Tarif SPP Kelas ${deleteTarifTarget.namaKelas} berhasil dihapus.`, 'success');
      setDeleteTarifTarget(null);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus tarif SPP.', 'error');
    } finally {
      setDeletingTarif(false);
    }
  };

  const addPeriode = async () => {
    try {
      const res = await apiFetch<{ periode: PeriodeSppRecord; generated: { created: number; skipped: number } }>(
        '/api/spp/periode',
        {
          method: 'POST',
          body: JSON.stringify({
            tahunPelajaranId: prdTp,
            bulan: prdBulan,
            tahun: prdTahun,
            tanggalJatuhTempo: prdDue,
            autoGenerate: prdAutoGen,
          }),
        }
      );
      onNotify(
        `Periode ${res.periode.label} ditambahkan${prdAutoGen ? ` (${res.generated.created} tagihan otomatis dibuat)` : ''}.`,
        'success'
      );
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah periode.', 'error');
    }
  };

  const togglePeriode = async (p: PeriodeSppRecord) => {
    try {
      await apiFetch(`/api/spp/periode/${encodeURIComponent(p.idPeriode)}`, {
        method: 'PUT',
        body: JSON.stringify({ aktif: !p.aktif }),
      });
      onNotify(`Status periode ${p.label} diperbarui.`, 'success');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui periode.', 'error');
    }
  };

  const addKeringanan = async () => {
    try {
      await apiFetch('/api/spp/keringanan', {
        method: 'POST',
        body: JSON.stringify({
          idSiswa: krnSiswa,
          tipe: krnTipe,
          nilai: krnTipe === 'BEBAS' ? 100 : Number(krnNilai),
          berlakuMulai: krnMulai,
          berlakuSampai: krnSampai || undefined,
          alasan: krnAlasan,
        }),
      });
      onNotify('Keringanan/pembebasan SPP berhasil disimpan & tagihan diperbarui.', 'success');
      setKrnAlasan('');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah keringanan.', 'error');
    }
  };

  const toggleKeringanan = async (k: KeringananSppRecord) => {
    try {
      await apiFetch(`/api/spp/keringanan/${encodeURIComponent(k.idKeringanan)}/toggle`, { method: 'PATCH' });
      onNotify(`Status keringanan ${k.namaSiswa} diperbarui.`, 'success');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengubah status keringanan.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Tarif SPP */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-[#123B75]" />
          <h2 className="text-sm font-semibold text-slate-900">Tarif SPP per Kelas &amp; Tahun Pelajaran</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end bg-slate-50 p-3 rounded-lg border border-slate-200">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Kelas</label>
            <select value={tarifKelas} onChange={(e) => setTarifKelas(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              {overview.kelas.map((k) => <option key={k.idKelas} value={k.idKelas}>Kelas {k.namaKelas}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Tahun Pelajaran</label>
            <select value={tarifTp} onChange={(e) => setTarifTp(e.target.value)} className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              {overview.tahunPelajaran.map((tp) => <option key={tp.idTahunPelajaran} value={tp.idTahunPelajaran}>{tp.nama}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Nominal / Bulan (Rp)</label>
            <input type="number" min={1} value={tarifNominal} onChange={(e) => setTarifNominal(e.target.value)} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white" />
          </div>
          <button type="button" onClick={() => void addTarif()} className="py-1.5 px-3 text-xs font-semibold text-white bg-[#123B75] rounded-lg hover:bg-[#0e2e5c]">
            Tambah Tarif
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                <th className="py-2 pr-3">Kelas</th>
                <th className="py-2 pr-3">Tahun Pelajaran</th>
                <th className="py-2 pr-3 text-right">Tarif Bulanan</th>
                <th className="py-2 pr-3 text-center">Status</th>
                <th className="py-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tarifPager.pageItems.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-400">
                    Belum ada tarif SPP yang terdaftar.
                  </td>
                </tr>
              ) : (
                tarifPager.pageItems.map((t) => (
                  <tr key={t.idTarif}>
                    <td className="py-2 pr-3 font-semibold">Kelas {t.namaKelas}</td>
                    <td className="py-2 pr-3 text-slate-600">{t.tahunPelajaran}</td>
                    <td className="py-2 pr-3 text-right font-mono font-semibold text-[#123B75]">{formatRupiah(t.nominal)}</td>
                    <td className="py-2 pr-3 text-center">
                      <span className={`text-[11px] font-medium ${t.aktif ? 'text-emerald-700' : 'text-slate-400'}`}>
                        {t.aktif ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="py-2 text-right">
                      <div className="inline-flex items-center justify-end gap-3 whitespace-nowrap">
                        <button type="button" onClick={() => void updateTarifNominal(t)} className="text-[11px] text-[#1769E8] hover:text-[#123B75] font-medium">
                          {t.aktif ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarifTarget(t)}
                          className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:text-red-800 font-medium"
                          title={`Hapus tarif Kelas ${t.namaKelas}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={tarifPager.page}
          totalPages={tarifPager.totalPages}
          totalItems={tarifPager.total}
          shownCount={tarifPager.pageItems.length}
          pageSize={tarifPager.pageSize}
          itemLabel="tarif"
          onPageChange={tarifPager.setPage}
          onPageSizeChange={tarifPager.setPageSize}
          className="-mx-5 -mb-5 rounded-b-xl"
        />
      </div>

      {/* Periode Bulanan */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <CalendarPlus className="w-4 h-4 text-[#123B75]" />
          <h2 className="text-sm font-semibold text-slate-900">Periode Pembayaran Bulanan &amp; Jatuh Tempo</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-end bg-slate-50 p-3 rounded-lg border border-slate-200">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Tahun Pelajaran</label>
            <select value={prdTp} onChange={(e) => setPrdTp(e.target.value)} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              {overview.tahunPelajaran.map((tp) => <option key={tp.idTahunPelajaran} value={tp.idTahunPelajaran}>{tp.nama}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Bulan</label>
            <select value={prdBulan} onChange={(e) => setPrdBulan(Number(e.target.value))} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>{getIndonesianMonthName(m)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Tahun</label>
            <input type="number" value={prdTahun} onChange={(e) => setPrdTahun(Number(e.target.value))} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white" />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Jatuh Tempo</label>
            <input type="date" value={prdDue} onChange={(e) => setPrdDue(e.target.value)} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white" />
          </div>
          <label className="flex items-center gap-1.5 text-[11px] text-slate-700 pb-2">
            <input type="checkbox" checked={prdAutoGen} onChange={(e) => setPrdAutoGen(e.target.checked)} className="rounded" />
            Buat tagihan otomatis
          </label>
          <button type="button" onClick={() => void addPeriode()} className="py-1.5 px-3 text-xs font-semibold text-white bg-[#123B75] rounded-lg hover:bg-[#0e2e5c]">
            Tambah Periode
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {overview.periodeSpp.map((p) => (
            <div key={p.idPeriode} className="border border-slate-200 rounded-lg p-3 flex items-center justify-between text-xs">
              <div>
                <div className="font-semibold text-slate-900">{p.label}</div>
                <div className="text-[11px] text-slate-500">TP {p.tahunPelajaran} · Jatuh tempo {formatDDMMYYYY(p.tanggalJatuhTempo)}</div>
              </div>
              <button
                type="button"
                onClick={() => void togglePeriode(p)}
                className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                  p.aktif ? 'text-emerald-700 border-emerald-200 bg-emerald-50' : 'text-slate-500 border-slate-200 bg-slate-50'
                }`}
              >
                {p.aktif ? 'Aktif' : 'Nonaktif'}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Diskon & Pembebasan */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Diskon &amp; Pembebasan SPP Siswa</h2>

        <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-end bg-slate-50 p-3 rounded-lg border border-slate-200">
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">Siswa</label>
            <select value={krnSiswa} onChange={(e) => setKrnSiswa(e.target.value)} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              {students.map((s) => <option key={s.idSiswa} value={s.idSiswa}>{s.namaLengkap} ({s.namaKelas})</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Jenis</label>
            <select value={krnTipe} onChange={(e) => setKrnTipe(e.target.value as SppDiscountType)} className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              <option value="NOMINAL">Potongan Rp</option>
              <option value="PERSEN">Potongan %</option>
              <option value="BEBAS">Bebas SPP</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">{krnTipe === 'PERSEN' ? 'Nilai (%)' : 'Nilai (Rp)'}</label>
            <input
              type="number"
              disabled={krnTipe === 'BEBAS'}
              value={krnTipe === 'BEBAS' ? '100' : krnNilai}
              onChange={(e) => setKrnNilai(e.target.value)}
              className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Mulai (YYYY-MM)</label>
            <input type="text" value={krnMulai} onChange={(e) => setKrnMulai(e.target.value)} placeholder="2026-07" className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white" />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Sampai (opsional)</label>
            <input type="text" value={krnSampai} onChange={(e) => setKrnSampai(e.target.value)} placeholder="2026-12" className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white" />
          </div>
          <div className="sm:col-span-5">
            <label className="block text-[11px] text-slate-500 mb-1">Alasan</label>
            <input type="text" value={krnAlasan} onChange={(e) => setKrnAlasan(e.target.value)} placeholder="Mis. Beasiswa prestasi / yatim / keringanan orang tua" className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white" />
          </div>
          <button type="button" onClick={() => void addKeringanan()} className="py-1.5 px-3 text-xs font-semibold text-white bg-[#123B75] rounded-lg hover:bg-[#0e2e5c]">
            Simpan
          </button>
        </div>

        {overview.keringananSpp.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">Belum ada keringanan atau pembebasan SPP terdaftar.</p>
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                  <th className="py-2 pr-3">Siswa</th>
                  <th className="py-2 pr-3">Jenis</th>
                  <th className="py-2 pr-3">Nilai</th>
                  <th className="py-2 pr-3">Periode Berlaku</th>
                  <th className="py-2 pr-3">Alasan</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {keringananPager.pageItems.map((k) => (
                  <tr key={k.idKeringanan}>
                    <td className="py-2 pr-3 font-medium">{k.namaSiswa} <span className="text-slate-400 font-mono">({k.nis})</span></td>
                    <td className="py-2 pr-3">{k.tipe}</td>
                    <td className="py-2 pr-3 font-mono font-semibold text-[#123B75]">
                      {k.tipe === 'BEBAS' ? '100% (Bebas)' : k.tipe === 'PERSEN' ? `${k.nilai}%` : formatRupiah(k.nilai)}
                    </td>
                    <td className="py-2 pr-3 font-mono">{k.berlakuMulai}{k.berlakuSampai ? ` s/d ${k.berlakuSampai}` : ' dst.'}</td>
                    <td className="py-2 pr-3 text-slate-600">{k.alasan}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void toggleKeringanan(k)}
                        className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                          k.aktif ? 'text-emerald-700 border-emerald-200 bg-emerald-50' : 'text-slate-500 border-slate-200 bg-slate-50'
                        }`}
                      >
                        {k.aktif ? 'Aktif' : 'Nonaktif'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={keringananPager.page}
            totalPages={keringananPager.totalPages}
            totalItems={keringananPager.total}
            shownCount={keringananPager.pageItems.length}
            pageSize={keringananPager.pageSize}
            itemLabel="keringanan"
            onPageChange={keringananPager.setPage}
            onPageSizeChange={keringananPager.setPageSize}
            className="-mx-5 -mb-5 rounded-b-xl"
          />
        </>
        )}
      </div>

      {deleteTarifTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Hapus Tarif SPP?</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Anda akan menghapus tarif SPP <span className="font-semibold text-slate-900">Kelas {deleteTarifTarget.namaKelas}</span>{' '}
                  tahun pelajaran <span className="font-semibold text-slate-900">{deleteTarifTarget.tahunPelajaran}</span> sebesar{' '}
                  <span className="font-mono font-semibold text-[#123B75]">{formatRupiah(deleteTarifTarget.nominal)}</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarifTarget(null)}
                disabled={deletingTarif}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Tutup dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
              Tagihan dan riwayat pembayaran SPP yang sudah pernah diterbitkan tidak akan ikut terhapus.
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarifTarget(null)}
                disabled={deletingTarif}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteTarif()}
                disabled={deletingTarif}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingTarif ? 'Menghapus...' : 'Hapus Tarif'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  meta,
  tone = 'slate',
  emphasis = false,
}: {
  label: string;
  value: string;
  meta: string;
  tone?: 'slate' | 'blue' | 'green' | 'red' | 'amber';
  emphasis?: boolean;
}) {
  const valColor =
    tone === 'blue'
      ? 'text-[#1769E8]'
      : tone === 'green'
        ? 'text-emerald-700'
        : tone === 'red'
          ? 'text-red-700'
          : tone === 'amber'
            ? 'text-amber-700'
            : 'text-slate-900';

  return (
    <div
      className={`rounded-xl border p-4 ${
        emphasis ? 'bg-blue-50/50 border-blue-200' : 'bg-white border-slate-200'
      }`}
    >
      <div className="text-[11px] font-medium text-slate-500">{label}</div>
      <div className={`text-lg font-bold font-mono tabular-nums mt-1 ${valColor}`}>{value}</div>
      <div className="text-[11px] text-slate-500 mt-0.5">{meta}</div>
    </div>
  );
}
