import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpenCheck,
  Download,
  Eye,
  FileSpreadsheet,
  MessageCircle,
  Printer,
  ReceiptText,
  Search,
  X,
} from 'lucide-react';
import type {
  KelasRecord,
  PassbookReportMode,
  PassbookReportResult,
  ReportResult,
  SafeUser,
  StudentWithBalance,
} from '../../shared/types.ts';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api.ts';
import {
  formatDDMMYYYY,
  formatRupiah,
  formatRupiahCompact,
  getIndonesianMonthName,
  getTodayDateKey,
} from '../lib/format.ts';
import { downloadPassbookPdf, downloadReportPdf } from '../lib/pdf.ts';
import { ChartCanvas } from './ChartCanvas.tsx';
import {
  PassbookPrintDocument,
  type PassbookSchoolInfo,
} from './PassbookPrintDocument.tsx';
import { TablePagination, usePagination } from './TablePagination.tsx';
import { WhatsappHistoryView, WhatsappReportModal } from './WhatsappReportPanel.tsx';

interface ReportsViewProps {
  user: SafeUser;
  schoolInfo: PassbookSchoolInfo;
  onOpenReceipt: (noTransaksi: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type ReportType = 'HARIAN' | 'MINGGUAN' | 'BULANAN' | 'TAHUNAN' | 'INDIVIDU';
type ViewTab = 'PASSBOOK' | 'ANALYTICS' | 'WHATSAPP';

const ALL_PASSBOOK_MODES: Array<{ value: PassbookReportMode; label: string; staffOnly?: boolean }> = [
  { value: 'PER_SISWA', label: 'Buku Tabungan Per Siswa' },
  { value: 'SEMUA_SISWA', label: 'Buku Tabungan Seluruh Siswa', staffOnly: true },
  { value: 'PER_KELAS', label: 'Laporan Per Kelas', staffOnly: true },
  { value: 'PERIODE', label: 'Laporan Periode Tertentu', staffOnly: true },
  { value: 'REKAP_WAJIB', label: 'Rekap Tabungan Wajib' },
  { value: 'REKAP_REGULER', label: 'Rekap Tabungan Reguler' },
];

export function ReportsView({ user, schoolInfo, onOpenReceipt, onNotify }: ReportsViewProps) {
  const today = getTodayDateKey();
  const [curYear, curMonth] = today.split('-').map(Number);
  const firstOfMonth = `${curYear}-${String(curMonth).padStart(2, '0')}-01`;

  const [viewTab, setViewTab] = useState<ViewTab>('PASSBOOK');

  // Master reference lists
  const [classes, setClasses] = useState<KelasRecord[]>([]);
  const [students, setStudents] = useState<StudentWithBalance[]>([]);

  // --- Passbook State ---
  const [pbMode, setPbMode] = useState<PassbookReportMode>('PER_SISWA');
  const [pbStartDate, setPbStartDate] = useState<string>('2000-01-01');
  const [pbEndDate, setPbEndDate] = useState<string>(today);
  const [pbKelasId, setPbKelasId] = useState<string>('ALL');
  const [pbSiswaId, setPbSiswaId] = useState<string>('');
  const [pbStudentSearch, setPbStudentSearch] = useState<string>('');
  const [pbLayoutOverride, setPbLayoutOverride] = useState<'BOOKS' | 'COMBINED' | null>(null);
  const [passbook, setPassbook] = useState<PassbookReportResult | null>(null);
  const [pbLoading, setPbLoading] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [waModalOpen, setWaModalOpen] = useState(false);
  const [waRefreshSignal, setWaRefreshSignal] = useState(0);

  // --- Legacy Analytics Report State (preserved intact) ---
  const [tipe, setTipe] = useState<ReportType>('HARIAN');
  const [tanggal, setTanggal] = useState(today);
  const [bulan, setBulan] = useState(curMonth);
  const [tahun, setTahun] = useState(curYear);
  const [jenisTabungan, setJenisTabungan] = useState('ALL');
  const [jenisTransaksi, setJenisTransaksi] = useState('ALL');
  const [idKelas, setIdKelas] = useState('ALL');
  const [idSiswa, setIdSiswa] = useState('ALL');
  const [search, setSearch] = useState('');
  const [report, setReport] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const reportTxPager = usePagination(report?.transaksi ?? [], 10);

  const visibleModes = useMemo(
    () => ALL_PASSBOOK_MODES.filter((m) => user.role !== 'SISWA' || !m.staffOnly),
    [user.role]
  );

  // Live student search by name, NIS, NISN, or class
  const filteredStudents = useMemo(() => {
    const q = pbStudentSearch.trim().toLowerCase();
    return students.filter((s) => {
      if (pbKelasId !== 'ALL' && pbMode !== 'PER_SISWA' && s.idKelas !== pbKelasId) return false;
      if (!q) return true;
      const hay = `${s.namaLengkap} ${s.nis} ${s.nisn} ${s.namaKelas}`.toLowerCase();
      return hay.includes(q);
    });
  }, [students, pbStudentSearch, pbKelasId, pbMode]);

  useEffect(() => {
    Promise.all([
      apiFetch<{ classes: KelasRecord[] }>('/api/classes'),
      apiFetch<{ students: StudentWithBalance[] }>('/api/students'),
    ])
      .then(([cRes, sRes]) => {
        setClasses(cRes.classes);
        setStudents(sRes.students);
        if (sRes.students.length > 0) {
          setPbSiswaId((curr) => curr || sRes.students[0].idSiswa);
        }
      })
      .catch(() => {});
  }, []);

  // Auto-select first matching student when searching in PER_SISWA mode
  useEffect(() => {
    if (pbMode === 'PER_SISWA' && filteredStudents.length > 0) {
      if (!filteredStudents.some((s) => s.idSiswa === pbSiswaId)) {
        setPbSiswaId(filteredStudents[0].idSiswa);
      }
    }
  }, [pbMode, filteredStudents, pbSiswaId]);

  // Fetch Passbook data
  useEffect(() => {
    if (viewTab !== 'PASSBOOK') return;
    if (pbMode === 'PER_SISWA' && !pbSiswaId && students.length > 0) return;

    const p = new URLSearchParams({
      mode: pbMode,
      tanggalMulai: pbStartDate,
      tanggalSelesai: pbEndDate,
      idKelas: pbKelasId,
      idSiswa: pbMode === 'PER_SISWA' ? pbSiswaId || 'ALL' : 'ALL',
    });

    setPbLoading(true);
    apiFetch<{ passbook: PassbookReportResult }>(`/api/reports/passbook?${p.toString()}`)
      .then((res) => setPassbook(res.passbook))
      .catch((err: Error) => onNotify(err.message, 'error'))
      .finally(() => setPbLoading(false));
  }, [viewTab, pbMode, pbStartDate, pbEndDate, pbKelasId, pbSiswaId, students.length]);

  const effectivePbLayout: 'BOOKS' | 'COMBINED' =
    pbLayoutOverride ??
    (pbMode === 'PER_SISWA' || pbMode === 'SEMUA_SISWA' ? 'BOOKS' : 'COMBINED');

  const handleDownloadPassbookPdf = async () => {
    if (!passbook) return;
    setPdfBusy(true);
    try {
      await downloadPassbookPdf(passbook, schoolInfo, effectivePbLayout);
      onNotify(`PDF ${passbook.judulLaporan} berhasil diunduh.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF buku rekening.', 'error');
    } finally {
      setPdfBusy(false);
    }
  };

  // --- Legacy Analytics Report Fetch ---
  const buildAnalyticsQuery = () => {
    const p = new URLSearchParams({
      tipe,
      tanggal,
      bulan: String(bulan),
      tahun: String(tahun),
      jenisTabungan,
      jenisTransaksi,
      idKelas,
      idSiswa,
    });
    if (search.trim()) p.set('search', search.trim());
    return p.toString();
  };

  useEffect(() => {
    if (viewTab !== 'ANALYTICS') return;
    if (tipe === 'INDIVIDU' && idSiswa === 'ALL' && students.length > 0) {
      setIdSiswa(students[0].idSiswa);
      return;
    }
    setLoading(true);
    apiFetch<{ report: ReportResult }>(`/api/reports?${buildAnalyticsQuery()}`)
      .then((res) => setReport(res.report))
      .catch((err: Error) => onNotify(err.message, 'error'))
      .finally(() => setLoading(false));
  }, [viewTab, tipe, tanggal, bulan, tahun, jenisTabungan, jenisTransaksi, idKelas, idSiswa, students.length]);

  const chartConfig = useMemo(() => {
    const series = report?.seriGrafik ?? [];
    return {
      type: 'bar' as const,
      data: {
        labels: series.map((s) => s.label),
        datasets: [
          {
            label: 'Setoran Wajib',
            data: series.map((s) => s.setoranWajib),
            backgroundColor: '#1769E8',
            borderRadius: 3,
          },
          {
            label: 'Setoran Reguler',
            data: series.map((s) => s.setoranReguler),
            backgroundColor: '#0F766E',
            borderRadius: 3,
          },
          {
            label: 'Penarikan',
            data: series.map((s) => s.penarikan),
            backgroundColor: '#b91c1c',
            borderRadius: 3,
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
  }, [report?.seriGrafik]);

  const handleExportCsv = async () => {
    try {
      await downloadAuthenticatedFile(
        `/api/reports/export-csv?${buildAnalyticsQuery()}`,
        `LAPORAN_${tipe}_${tanggal}.csv`
      );
      onNotify('Laporan CSV berhasil diunduh.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengunduh CSV.', 'error');
    }
  };

  const handleDownloadLegacyPdf = () => {
    if (!report) return;
    try {
      downloadReportPdf(report, schoolInfo);
      onNotify(`Laporan PDF ${report.periodeLabel} berhasil dibuat.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header & Top Mode Switcher */}
      <div className="no-print flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#123B75]">
            Buku Rekening &amp; Laporan Tabungan
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Format buku rekening bank resmi (A4 Landscape) dengan saldo berjalan terpisah untuk Tabungan Wajib &amp; Reguler.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/80 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setViewTab('PASSBOOK')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              viewTab === 'PASSBOOK'
                ? 'bg-[#123B75] text-white shadow-xs'
                : 'text-slate-700 hover:text-[#123B75]'
            }`}
          >
            <BookOpenCheck className="w-3.5 h-3.5" />
            Buku Rekening &amp; Cetak
          </button>
          <button
            type="button"
            onClick={() => setViewTab('ANALYTICS')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              viewTab === 'ANALYTICS'
                ? 'bg-[#123B75] text-white shadow-xs'
                : 'text-slate-700 hover:text-[#123B75]'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Rekap Grafik &amp; CSV
          </button>
          {user.role !== 'SISWA' && (
            <button
              type="button"
              onClick={() => setViewTab('WHATSAPP')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                viewTab === 'WHATSAPP'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-700 hover:text-emerald-700'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              Riwayat WhatsApp
            </button>
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: BUKU REKENING TABUNGAN SISWA (PASSBOOK PRINT & PDF)        */}
      {/* ================================================================= */}
      {viewTab === 'PASSBOOK' && (
        <div className="space-y-4">
          {/* Action Bar */}
          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-4 shadow-xs">
            {/* 6 Print Report Choices */}
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                Pilihan Jenis Laporan Cetak
              </div>
              <div className="flex flex-wrap gap-1.5">
                {visibleModes.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => {
                      setPbMode(m.value);
                      setPbLayoutOverride(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      pbMode === m.value
                        ? 'bg-[#1769E8] text-white border-[#1769E8] shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-blue-50 hover:text-[#123B75]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Filters Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 text-xs pt-3 border-t border-slate-100">
              {pbMode === 'PER_SISWA' && user.role !== 'SISWA' && (
                <div className="lg:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Cari Siswa (Nama / NIS / NISN / Kelas)
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={pbStudentSearch}
                      onChange={(e) => setPbStudentSearch(e.target.value)}
                      placeholder="Ketik nama, NIS, NISN, kelas..."
                      className="w-full pl-8 pr-2.5 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              )}

              {pbMode === 'PER_SISWA' && (
                <div className={user.role !== 'SISWA' ? 'lg:col-span-3' : 'lg:col-span-4'}>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Pilih Siswa
                  </label>
                  <select
                    value={pbSiswaId}
                    onChange={(e) => setPbSiswaId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {filteredStudents.length === 0 ? (
                      <option value="">Tidak ada siswa cocok</option>
                    ) : (
                      filteredStudents.map((s) => (
                        <option key={s.idSiswa} value={s.idSiswa}>
                          {s.namaLengkap} — NIS {s.nis} ({s.namaKelas})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {pbMode !== 'PER_SISWA' && user.role !== 'SISWA' && (
                <div className="lg:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Filter Kelas
                  </label>
                  <select
                    value={pbKelasId}
                    onChange={(e) => setPbKelasId(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ALL">Semua Kelas</option>
                    {classes.map((k) => (
                      <option key={k.idKelas} value={k.idKelas}>
                        Kelas {k.namaKelas}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="lg:col-span-2">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Dari Tanggal
                </label>
                <input
                  type="date"
                  value={pbStartDate}
                  onChange={(e) => setPbStartDate(e.target.value || '2000-01-01')}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Sampai Tanggal
                </label>
                <input
                  type="date"
                  value={pbEndDate}
                  onChange={(e) => setPbEndDate(e.target.value || today)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="lg:col-span-2 flex items-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPbStartDate('2000-01-01');
                    setPbEndDate(today);
                  }}
                  className="flex-1 py-2 px-2 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Semua
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPbStartDate(firstOfMonth);
                    setPbEndDate(today);
                  }}
                  className="flex-1 py-2 px-2 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Bulan Ini
                </button>
              </div>
            </div>

            {/* Layout option for class mode + Primary Action Buttons */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                {pbMode === 'PER_KELAS' && (
                  <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setPbLayoutOverride('COMBINED')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        effectivePbLayout === 'COMBINED'
                          ? 'bg-white text-[#123B75] shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Rekap Gabungan
                    </button>
                    <button
                      type="button"
                      onClick={() => setPbLayoutOverride('BOOKS')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                        effectivePbLayout === 'BOOKS'
                          ? 'bg-white text-[#123B75] shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Buku per Siswa
                    </button>
                  </div>
                )}
                <span className="text-[11px] text-slate-500">
                  Hanya transaksi sah (disetujui) yang ditampilkan · Urut terlama ke terbaru
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!passbook || pbLoading}
                  onClick={() => setPreviewOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#123B75] bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Preview
                </button>
                <button
                  type="button"
                  disabled={!passbook || pbLoading}
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#123B75] rounded-lg hover:bg-[#0D2B57] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak
                </button>
                <button
                  type="button"
                  disabled={!passbook || pbLoading || pdfBusy}
                  onClick={() => void handleDownloadPassbookPdf()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1769E8] rounded-lg hover:bg-[#1255C7] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  {pdfBusy ? 'Menyiapkan PDF...' : 'Download PDF'}
                </button>
                {user.role !== 'SISWA' && (
                  <button
                    type="button"
                    onClick={() => setWaModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    KIRIM LAPORAN VIA WHATSAPP
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Inline Passbook Document Preview (hidden during print ONLY if modal preview is open to avoid duplicate pages) */}
          {pbLoading || !passbook ? (
            <div className="py-12 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">
              Menyusun buku rekening tabungan...
            </div>
          ) : (
            <div className={previewOpen ? 'no-print' : ''}>
              <PassbookPrintDocument
                data={passbook}
                schoolInfo={schoolInfo}
                layoutVariant={effectivePbLayout}
              />
            </div>
          )}

          {/* Full-Screen Preview Modal */}
          {previewOpen && passbook && (
            <div
              className="passbook-print-modal fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
              role="dialog"
              aria-modal="true"
              aria-label="Preview Buku Rekening Tabungan Siswa"
              onClick={() => setPreviewOpen(false)}
            >
              <div
                className="passbook-print-modal-inner w-full max-w-[1220px] max-h-[92vh] bg-slate-100 rounded-2xl shadow-2xl border border-slate-300 flex flex-col overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="no-print px-5 py-3.5 bg-[#123B75] text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div>
                    <h2 className="text-sm font-bold">Preview Cetak — {passbook.judulLaporan}</h2>
                    <p className="text-[11px] text-blue-100">
                      Ukuran A4 Landscape · {passbook.periodeLabel} · {passbook.ringkasan.jumlahSiswa} siswa
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#123B75] bg-[#F5B82E] hover:bg-amber-300 rounded-lg cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Cetak Sekarang
                    </button>
                    <button
                      type="button"
                      disabled={pdfBusy}
                      onClick={() => void handleDownloadPassbookPdf()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1769E8] hover:bg-blue-500 rounded-lg disabled:opacity-60 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewOpen(false)}
                      aria-label="Tutup preview"
                      className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-4 sm:p-6">
                  <PassbookPrintDocument
                    data={passbook}
                    schoolInfo={schoolInfo}
                    layoutVariant={effectivePbLayout}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: REKAP GRAFIK, ANALITIK & EXPORT CSV (PRESERVED FEATURE)    */}
      {/* ================================================================= */}
      {viewTab === 'ANALYTICS' && (
        <div className="space-y-5">
          <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
              {(['HARIAN', 'MINGGUAN', 'BULANAN', 'TAHUNAN', 'INDIVIDU'] as ReportType[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setTipe(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    tipe === tab ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'HARIAN'
                    ? 'Harian'
                    : tab === 'MINGGUAN'
                      ? 'Mingguan'
                      : tab === 'BULANAN'
                        ? 'Bulanan'
                        : tab === 'TAHUNAN'
                          ? 'Tahunan'
                          : 'Individu Siswa'}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!report}
                onClick={handleDownloadLegacyPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                PDF Rekap
              </button>
              {user.role !== 'SISWA' && (
                <>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Export CSV (Excel)
                  </button>
                  <button
                    type="button"
                    onClick={() => setWaModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    KIRIM LAPORAN VIA WHATSAPP
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            {(tipe === 'HARIAN' || tipe === 'MINGGUAN') && (
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Tanggal Acuan</label>
                <input
                  type="date"
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            )}
            {tipe === 'BULANAN' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Bulan</label>
                <select
                  value={bulan}
                  onChange={(e) => setBulan(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>
                      {getIndonesianMonthName(m)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {(tipe === 'BULANAN' || tipe === 'TAHUNAN') && (
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Tahun</label>
                <input
                  type="number"
                  value={tahun}
                  min={2020}
                  max={2035}
                  onChange={(e) => setTahun(Number(e.target.value) || curYear)}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Jenis Tabungan</label>
              <select
                value={jenisTabungan}
                onChange={(e) => setJenisTabungan(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">Semua Jenis</option>
                <option value="WAJIB">Tabungan Wajib</option>
                <option value="REGULER">Tabungan Reguler</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Kelas</label>
              <select
                value={idKelas}
                onChange={(e) => setIdKelas(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">Semua Kelas</option>
                {classes.map((k) => (
                  <option key={k.idKelas} value={k.idKelas}>
                    Kelas {k.namaKelas}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Siswa</label>
              <select
                value={idSiswa}
                onChange={(e) => setIdSiswa(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {tipe !== 'INDIVIDU' && <option value="ALL">Semua Siswa</option>}
                {students.map((s) => (
                  <option key={s.idSiswa} value={s.idSiswa}>
                    {s.namaLengkap} ({s.namaKelas})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Jenis Transaksi</label>
              <select
                value={jenisTransaksi}
                onChange={(e) => setJenisTransaksi(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">Semua Transaksi</option>
                <option value="SETORAN">Setoran</option>
                <option value="PENARIKAN">Penarikan</option>
                <option value="PENYESUAIAN">Penyesuaian</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Pencarian Cepat</label>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, NIS, atau no. bukti..."
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {loading || !report ? (
            <div className="py-12 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">
              Menghitung laporan keuangan...
            </div>
          ) : (
            <div className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">{report.periodeLabel}</h2>
                  <p className="text-xs text-slate-500">
                    Rentang data: {formatDDMMYYYY(report.tanggalMulai)} – {formatDDMMYYYY(report.tanggalSelesai)} ·{' '}
                    {schoolInfo.namaSekolah}
                  </p>
                </div>
                {report.perbandinganSebelumnya && (
                  <div className="text-xs text-slate-600 text-left sm:text-right">
                    <div>Pembanding: {report.perbandinganSebelumnya.periodeLabel}</div>
                    <div className="font-mono">
                      Setoran sebelumnya: {formatRupiah(report.perbandinganSebelumnya.totalSetoran)}
                      {report.perbandinganSebelumnya.deltaSetoranPersen !== null && (
                        <span
                          className={`ml-1.5 font-semibold ${
                            report.perbandinganSebelumnya.deltaSetoranPersen >= 0
                              ? 'text-emerald-700'
                              : 'text-red-700'
                          }`}
                        >
                          ({report.perbandinganSebelumnya.deltaSetoranPersen >= 0 ? '+' : ''}
                          {report.perbandinganSebelumnya.deltaSetoranPersen}%)
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <SummaryPanel
                  title="A. Rekap Tabungan Wajib"
                  accent="text-[#1769E8]"
                  rows={[
                    ['Jumlah Transaksi', `${report.rekapWajib.jumlahTransaksi}`],
                    ['Siswa Menabung', `${report.rekapWajib.jumlahSiswa} siswa`],
                    ['Total Setoran Wajib', formatRupiah(report.rekapWajib.totalSetoran), 'text-emerald-700'],
                    ['Total Penarikan Wajib', formatRupiah(report.rekapWajib.totalPenarikan), 'text-red-700'],
                    ['Saldo Bersih Periode', formatRupiah(report.rekapWajib.saldoBersihPeriode)],
                    ['Saldo Akhir Kumulatif', formatRupiah(report.rekapKeseluruhan.saldoAkhirKumulatifWajib), 'text-[#123B75] font-bold'],
                  ]}
                />
                <SummaryPanel
                  title="B. Rekap Tabungan Reguler"
                  accent="text-teal-700"
                  rows={[
                    ['Jumlah Transaksi', `${report.rekapReguler.jumlahTransaksi}`],
                    ['Siswa Menabung', `${report.rekapReguler.jumlahSiswa} siswa`],
                    ['Total Setoran Reguler', formatRupiah(report.rekapReguler.totalSetoran), 'text-emerald-700'],
                    ['Total Penarikan Reguler', formatRupiah(report.rekapReguler.totalPenarikan), 'text-red-700'],
                    ['Saldo Bersih Periode', formatRupiah(report.rekapReguler.saldoBersihPeriode)],
                    ['Saldo Akhir Kumulatif', formatRupiah(report.rekapKeseluruhan.saldoAkhirKumulatifReguler), 'text-teal-800 font-bold'],
                  ]}
                />
                <SummaryPanel
                  title="C. Rekap Keseluruhan"
                  accent="text-[#123B75]"
                  highlight
                  rows={[
                    ['Total Seluruh Setoran', formatRupiah(report.rekapKeseluruhan.totalSeluruhSetoran), 'text-emerald-700 font-semibold'],
                    ['Total Seluruh Penarikan', formatRupiah(report.rekapKeseluruhan.totalSeluruhPenarikan), 'text-red-700 font-semibold'],
                    ['Total Penyesuaian', formatRupiah(report.rekapKeseluruhan.totalPenyesuaian)],
                    ['Saldo Bersih Periode Ini', formatRupiah(report.rekapKeseluruhan.saldoBersihPeriode)],
                    ['Saldo Akhir Wajib', formatRupiah(report.rekapKeseluruhan.saldoAkhirKumulatifWajib)],
                    ['Saldo Akhir Keseluruhan', formatRupiah(report.rekapKeseluruhan.saldoAkhirKumulatifTotal), 'text-[#123B75] font-bold'],
                  ]}
                />
              </div>

              {report.seriGrafik.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="text-sm font-semibold text-slate-900 mb-3">Grafik Perkembangan Transaksi</h3>
                  <ChartCanvas config={chartConfig} height={240} />
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Detail Transaksi ({report.transaksi.length})
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                        <th className="py-2.5 px-4">No. Bukti</th>
                        <th className="py-2.5 px-3">Tanggal</th>
                        <th className="py-2.5 px-3">Siswa</th>
                        <th className="py-2.5 px-3">Tabungan</th>
                        <th className="py-2.5 px-3">Jenis</th>
                        <th className="py-2.5 px-3 text-right">Nominal</th>
                        <th className="py-2.5 px-3 text-right">Saldo Sesudah</th>
                        <th className="py-2.5 px-4 text-right">Struk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.transaksi.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-slate-400">
                            Tidak ada transaksi sah pada periode ini.
                          </td>
                        </tr>
                      ) : (
                        reportTxPager.pageItems.map((tx) => (
                          <tr key={tx.idTransaksi}>
                            <td className="py-2 px-4 font-mono">{tx.noTransaksi}</td>
                            <td className="py-2 px-3">{formatDDMMYYYY(tx.tanggalKey)}</td>
                            <td className="py-2 px-3">
                              {tx.namaSiswa} <span className="text-slate-400">({tx.kelas})</span>
                            </td>
                            <td className="py-2 px-3">{tx.jenisTabungan}</td>
                            <td className="py-2 px-3">
                              <span
                                className={
                                  tx.jenisTransaksi === 'PENARIKAN'
                                    ? 'text-red-700 font-medium'
                                    : 'text-emerald-700 font-medium'
                                }
                              >
                                {tx.jenisTransaksi}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                              {formatRupiah(tx.nominal)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {formatRupiah(tx.saldoSesudah)}
                            </td>
                            <td className="py-2 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => onOpenReceipt(tx.noTransaksi)}
                                className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium cursor-pointer"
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
                <TablePagination
                  page={reportTxPager.page}
                  totalPages={reportTxPager.totalPages}
                  totalItems={reportTxPager.total}
                  shownCount={reportTxPager.pageItems.length}
                  pageSize={reportTxPager.pageSize}
                  itemLabel="transaksi"
                  onPageChange={reportTxPager.setPage}
                  onPageSizeChange={reportTxPager.setPageSize}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: RIWAYAT PENGIRIMAN LAPORAN VIA WHATSAPP                    */}
      {/* ================================================================= */}
      {viewTab === 'WHATSAPP' && user.role !== 'SISWA' && (
        <WhatsappHistoryView
          refreshSignal={waRefreshSignal}
          onNotify={onNotify}
          onOpenSendModal={() => setWaModalOpen(true)}
        />
      )}

      {user.role !== 'SISWA' && (
        <WhatsappReportModal
          open={waModalOpen}
          onClose={() => setWaModalOpen(false)}
          user={user}
          classes={classes}
          students={students}
          defaultMonth={bulan}
          defaultYear={tahun}
          defaultStudentId={pbMode === 'PER_SISWA' ? pbSiswaId : undefined}
          onNotify={onNotify}
          onSentOrPrepared={() => setWaRefreshSignal((n) => n + 1)}
        />
      )}
    </div>
  );
}

function SummaryPanel({
  title,
  accent,
  rows,
  highlight = false,
}: {
  title: string;
  accent: string;
  rows: Array<[string, string, string?]>;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-5 ${
        highlight ? 'bg-blue-50/40 border-blue-200' : 'bg-white border-slate-200'
      }`}
    >
      <h3 className={`text-xs font-bold mb-3 ${accent}`}>{title}</h3>
      <div className="space-y-2 text-xs">
        {rows.map(([label, val, cls]) => (
          <div
            key={label}
            className="flex items-center justify-between gap-3 py-0.5 border-b border-slate-100 last:border-b-0"
          >
            <span className="text-slate-600">{label}</span>
            <span className={`font-mono tabular-nums ${cls ?? 'text-slate-900'}`}>{val}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
