import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  FolderLock,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type {
  KelasRecord,
  SafeUser,
  StudentWithBalance,
  WhatsappDeliveryLogRecord,
  WhatsappDeliveryMethod,
  WhatsappDeliveryStatus,
  WhatsappReportType,
  WhatsappTargetScope,
} from '../../shared/types.ts';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api.ts';
import { formatDateTimeWIB, getIndonesianMonthName } from '../lib/format.ts';
import { TablePagination, usePagination } from './TablePagination.tsx';

const REPORT_TYPES: Array<{ value: WhatsappReportType; label: string; folder: string }> = [
  { value: 'TABUNGAN_WAJIB', label: 'Laporan Tabungan Wajib', folder: 'TABUNGAN_WAJIB' },
  { value: 'TABUNGAN_REGULER', label: 'Laporan Tabungan Reguler', folder: 'TABUNGAN_REGULER' },
  { value: 'PEMBAYARAN_SPP', label: 'Laporan Pembayaran SPP', folder: 'PEMBAYARAN_SPP' },
  { value: 'LAPORAN_KESELURUHAN', label: 'Laporan Keseluruhan Siswa', folder: 'LAPORAN_KESELURUHAN' },
];

const REPORT_TYPE_BADGE: Record<WhatsappReportType, string> = {
  TABUNGAN_WAJIB: 'Tabungan Wajib',
  TABUNGAN_REGULER: 'Tabungan Reguler',
  PEMBAYARAN_SPP: 'Pembayaran SPP',
  LAPORAN_KESELURUHAN: 'Keseluruhan',
};

function StatusBadge({ status }: { status: WhatsappDeliveryStatus }) {
  const styles: Record<WhatsappDeliveryStatus, string> = {
    BELUM_DIKIRIM: 'bg-slate-100 text-slate-600 border-slate-200',
    MENUNGGU: 'bg-amber-50 text-amber-800 border-amber-200',
    DIBUKA: 'bg-blue-50 text-[#123B75] border-blue-200',
    TERKIRIM: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    GAGAL: 'bg-red-50 text-red-700 border-red-200',
  };
  const label: Record<WhatsappDeliveryStatus, string> = {
    BELUM_DIKIRIM: 'BELUM DIKIRIM',
    MENUNGGU: 'MENUNGGU',
    DIBUKA: 'DIBUKA',
    TERKIRIM: 'TERKIRIM',
    GAGAL: 'GAGAL',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap ${styles[status]}`}>
      {label[status]}
    </span>
  );
}

function isSafeWaUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith('https://wa.me/');
}

interface WhatsappReportModalProps {
  open: boolean;
  onClose: () => void;
  user: SafeUser;
  classes: KelasRecord[];
  students: StudentWithBalance[];
  defaultMonth: number;
  defaultYear: number;
  defaultStudentId?: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onSentOrPrepared: () => void;
}

export function WhatsappReportModal({
  open,
  onClose,
  user,
  classes,
  students,
  defaultMonth,
  defaultYear,
  defaultStudentId,
  onNotify,
  onSentOrPrepared,
}: WhatsappReportModalProps) {
  const [jenisLaporan, setJenisLaporan] = useState<WhatsappReportType>('LAPORAN_KESELURUHAN');
  const [bulan, setBulan] = useState(defaultMonth);
  const [tahun, setTahun] = useState(defaultYear);
  const [targetScope, setTargetScope] = useState<WhatsappTargetScope>('SISWA');
  const [selectedStudentId, setSelectedStudentId] = useState(defaultStudentId || '');
  const [studentSearch, setStudentSearch] = useState('');
  const [selectedKelasId, setSelectedKelasId] = useState('');
  const [metode, setMetode] = useState<WhatsappDeliveryMethod>('MANUAL_WA_ME');
  const [cloudConfigured, setCloudConfigured] = useState(false);
  const [cloudTemplateName, setCloudTemplateName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preparedLogs, setPreparedLogs] = useState<WhatsappDeliveryLogRecord[] | null>(null);
  const [preparedFolder, setPreparedFolder] = useState('');
  const [previewMsgLog, setPreviewMsgLog] = useState<WhatsappDeliveryLogRecord | null>(null);

  const activeStudents = useMemo(() => students.filter((s) => s.status === 'AKTIF'), [students]);
  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return activeStudents;
    return activeStudents.filter((s) =>
      `${s.namaLengkap} ${s.nis} ${s.namaKelas} ${s.namaOrangTua}`.toLowerCase().includes(q)
    );
  }, [activeStudents, studentSearch]);

  useEffect(() => {
    if (!open) return;
    setBulan(defaultMonth);
    setTahun(defaultYear);
    setSelectedStudentId(defaultStudentId || activeStudents[0]?.idSiswa || '');
    setSelectedKelasId(classes[0]?.idKelas || '');
    setPreparedLogs(null);
    setPreviewMsgLog(null);
    setMetode('MANUAL_WA_ME');
    apiFetch<{ cloudApiConfigured: boolean; templateName: string | null }>('/api/whatsapp/config-status')
      .then((res) => {
        setCloudConfigured(res.cloudApiConfigured);
        setCloudTemplateName(res.templateName);
      })
      .catch(() => setCloudConfigured(false));
  }, [open]);

  if (!open) return null;

  const targetCount =
    targetScope === 'SISWA'
      ? selectedStudentId
        ? 1
        : 0
      : targetScope === 'KELAS'
      ? activeStudents.filter((s) => s.idKelas === selectedKelasId).length
      : activeStudents.length;

  const handlePrepareOrSend = async () => {
    if (targetCount === 0) {
      onNotify('Pilih minimal satu siswa aktif terlebih dahulu.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{
        logs: WhatsappDeliveryLogRecord[];
        summary: { total: number; terkirim: number; menunggu: number; gagal: number };
        folderPath: string;
      }>('/api/whatsapp/prepare', {
        method: 'POST',
        body: JSON.stringify({
          jenisLaporan,
          bulan,
          tahun,
          targetScope,
          idSiswa: targetScope === 'SISWA' ? selectedStudentId : undefined,
          idKelas: targetScope === 'KELAS' ? selectedKelasId : undefined,
          metode,
        }),
      });
      setPreparedLogs(res.logs);
      setPreparedFolder(res.folderPath);
      onSentOrPrepared();
      if (metode === 'CLOUD_API') {
        onNotify(
          `Pengiriman Cloud API selesai: ${res.summary.terkirim} terkirim, ${res.summary.gagal} gagal.`,
          res.summary.terkirim > 0 ? 'success' : 'error'
        );
      } else {
        onNotify(
          `${res.summary.total} laporan PDF disiapkan (${res.summary.menunggu} siap dibuka via WhatsApp, ${res.summary.gagal} nomor tidak valid).`,
          res.summary.menunggu > 0 ? 'success' : 'error'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyiapkan laporan WhatsApp.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateStatus = async (logId: string, status: WhatsappDeliveryStatus) => {
    try {
      const res = await apiFetch<{ log: WhatsappDeliveryLogRecord }>(
        `/api/whatsapp/logs/${encodeURIComponent(logId)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        }
      );
      setPreparedLogs((prev) =>
        prev ? prev.map((l) => (l.idLog === logId ? { ...l, ...res.log, waLink: l.waLink, shareUrl: l.shareUrl } : l)) : null
      );
      onSentOrPrepared();
      if (status === 'TERKIRIM') {
        onNotify('Status pengiriman dikonfirmasi TERKIRIM.', 'success');
      } else if (status === 'GAGAL') {
        onNotify('Status pengiriman ditandai GAGAL.', 'error');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui status.', 'error');
    }
  };

  const handleDownloadPdf = async (log: WhatsappDeliveryLogRecord) => {
    try {
      await downloadAuthenticatedFile(
        `/api/whatsapp/reports/${encodeURIComponent(log.idLaporan)}/pdf`,
        log.pdfFileName
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuka file PDF.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Kirim Laporan via WhatsApp"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[92vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#123B75] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center">
              <MessageCircle className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold">Kirim Laporan via WhatsApp</h2>
              <p className="text-[11px] text-blue-100">
                PDF otomatis tersimpan aman di struktur folder laporan &amp; dibagikan via tautan terlindungi (berlaku 30 hari).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {!preparedLogs ? (
            <>
              {/* Step 1: Report Type */}
              <div>
                <label className="block font-semibold text-[#123B75] mb-2">1. Pilih Jenis Laporan</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {REPORT_TYPES.map((rt) => (
                    <button
                      key={rt.value}
                      type="button"
                      onClick={() => setJenisLaporan(rt.value)}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        jenisLaporan === rt.value
                          ? 'bg-blue-50 border-[#1769E8] text-[#123B75]'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="font-semibold">{rt.label}</div>
                      <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                        SITAB_DATABASE/LAPORAN/BULANAN/{rt.folder}/
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 2: Period */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                <div className="col-span-1 sm:col-span-2">
                  <label className="block font-semibold text-[#123B75] mb-1">2. Bulan Laporan</label>
                  <select
                    value={bulan}
                    onChange={(e) => setBulan(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={m}>
                        {getIndonesianMonthName(m)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-1 sm:col-span-2">
                  <label className="block font-semibold text-[#123B75] mb-1">Tahun</label>
                  <input
                    type="number"
                    min={2020}
                    max={2100}
                    value={tahun}
                    onChange={(e) => setTahun(Number(e.target.value) || defaultYear)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Step 3: Target Recipients */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <label className="block font-semibold text-[#123B75]">3. Pilih Penerima (Nomor WA Orang Tua dari Database)</label>
                <div className="flex flex-wrap gap-2">
                  {[
                    { value: 'SISWA' as WhatsappTargetScope, label: 'Siswa Tertentu' },
                    { value: 'KELAS' as WhatsappTargetScope, label: 'Per Kelas' },
                    { value: 'SEMUA_SISWA' as WhatsappTargetScope, label: 'Seluruh Siswa Aktif' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setTargetScope(opt.value)}
                      className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                        targetScope === opt.value
                          ? 'bg-[#123B75] text-white border-[#123B75]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {targetScope === 'SISWA' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        placeholder="Cari nama siswa / NIS / kelas..."
                        className="w-full pl-8 pr-2.5 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                    <select
                      value={selectedStudentId}
                      onChange={(e) => setSelectedStudentId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {filteredStudents.map((s) => (
                        <option key={s.idSiswa} value={s.idSiswa}>
                          {s.namaLengkap} ({s.namaKelas}) — WA: {s.noTelpOrangTua || '-'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {targetScope === 'KELAS' && (
                  <select
                    value={selectedKelasId}
                    onChange={(e) => setSelectedKelasId(e.target.value)}
                    className="w-full sm:w-80 px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {classes.map((k) => (
                      <option key={k.idKelas} value={k.idKelas}>
                        Kelas {k.namaKelas} ({activeStudents.filter((s) => s.idKelas === k.idKelas).length} siswa aktif)
                      </option>
                    ))}
                  </select>
                )}

                <div className="text-[11px] text-slate-600">
                  Target terpilih: <strong className="text-[#123B75]">{targetCount} siswa aktif</strong>
                </div>
              </div>

              {/* Step 4: Delivery Method */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <label className="block font-semibold text-[#123B75]">4. Metode Pengiriman</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setMetode('MANUAL_WA_ME')}
                    className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                      metode === 'MANUAL_WA_ME'
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <MessageCircle className="w-4 h-4 text-emerald-600" />
                      Metode 1: WhatsApp Click to Chat (wa.me)
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      Menyiapkan PDF, pesan otomatis, dan tautan <span className="font-mono">wa.me</span>. Status awal <strong>MENUNGGU / DIBUKA</strong> sampai petugas mengonfirmasi terkirim.
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={user.role !== 'ADMIN'}
                    onClick={() => setMetode('CLOUD_API')}
                    className={`p-3.5 rounded-xl border text-left transition-colors ${
                      user.role !== 'ADMIN'
                        ? 'opacity-60 cursor-not-allowed bg-slate-50 border-slate-200'
                        : metode === 'CLOUD_API'
                        ? 'bg-blue-50 border-[#1769E8] text-[#123B75] cursor-pointer'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer'
                    }`}
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <Send className="w-4 h-4 text-[#1769E8]" />
                      Metode 2: WhatsApp Business Cloud API
                    </div>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      Pengiriman otomatis massal khusus <strong>Admin</strong>. Token API disimpan eksklusif di server.
                    </p>
                    <div className="mt-1.5 text-[10px] font-semibold">
                      {cloudConfigured ? (
                        <span className="text-emerald-700">
                          ● Terkonfigurasi {cloudTemplateName ? `(Template: ${cloudTemplateName})` : '(Teks resmi)'}
                        </span>
                      ) : (
                        <span className="text-amber-700">
                          ● Belum dikonfigurasi di environment server
                        </span>
                      )}
                    </div>
                  </button>
                </div>
              </div>

              {/* Security Notice */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-[11px] text-slate-600">
                <FolderLock className="w-4 h-4 text-[#123B75] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-slate-800">Keamanan Dokumen:</strong> Setiap laporan PDF disimpan di subfolder kategori dan hanya dapat diakses melalui tautan token acak privat yang kedaluwarsa otomatis dalam 30 hari — bukan tautan publik terbuka. Untuk sinkronisasi langsung ke Google Drive sekolah, tersedia struktur folder &amp; helper privat pada paket Google Apps Script (<span className="font-mono">gas/Drive.gs</span>).
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-emerald-900">
                    {preparedLogs.length} Dokumen Laporan PDF Siap ({getIndonesianMonthName(bulan)} {tahun})
                  </div>
                  <div className="text-[11px] text-emerald-800 font-mono mt-0.5">
                    Arsip: {preparedFolder}/
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreparedLogs(null)}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-white border border-emerald-300 text-emerald-900 rounded-lg hover:bg-emerald-100 cursor-pointer"
                >
                  Buat Batch Baru
                </button>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Siswa &amp; Kelas</th>
                        <th className="py-2 px-3">Orang Tua &amp; No. WA</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3 text-right">Aksi Pengiriman</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preparedLogs.map((log) => (
                        <tr key={log.idLog} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{log.namaSiswa}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {log.nis} · {log.kelas}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div>{log.namaOrangTua}</div>
                            <div className={`text-[11px] font-mono ${log.nomorValid ? 'text-slate-600' : 'text-red-600 font-semibold'}`}>
                              {log.nomorWhatsapp}
                              {log.errorMessage ? ` (${log.errorMessage})` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <StatusBadge status={log.status} />
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex flex-wrap justify-end items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setPreviewMsgLog(log)}
                                className="px-2 py-1 text-[11px] font-medium border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                              >
                                Pesan
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadPdf(log)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-blue-200 text-[#123B75] bg-blue-50 rounded-md hover:bg-blue-100 cursor-pointer"
                              >
                                <FileText className="w-3 h-3" />
                                PDF
                              </button>
                              {isSafeWaUrl(log.waLink) && (
                                <a
                                  href={log.waLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => {
                                    if (log.status === 'MENUNGGU') {
                                      void handleUpdateStatus(log.idLog, 'DIBUKA');
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Kirim WA
                                </a>
                              )}
                              {log.status !== 'TERKIRIM' && log.nomorValid && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateStatus(log.idLog, 'TERKIRIM')}
                                  className="px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                                  title="Konfirmasi setelah pesan benar-benar terkirim di WhatsApp"
                                >
                                  Konfirmasi
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {previewMsgLog && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#123B75]">
                      Pratinjau Pesan — {previewMsgLog.namaSiswa}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(previewMsgLog.pesan).then(() => {
                            onNotify('Isi pesan WhatsApp disalin.', 'success');
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        Salin Pesan
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMsgLog(null)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-[11px] text-slate-700 bg-white border border-slate-200 rounded-lg p-3 max-h-52 overflow-y-auto leading-relaxed">
                    {previewMsgLog.pesan}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {!preparedLogs && (
          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#1769E8]" />
              Pesan manual tidak ditandai TERKIRIM otomatis.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || targetCount === 0 || (metode === 'CLOUD_API' && !cloudConfigured)}
                onClick={() => void handlePrepareOrSend()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {metode === 'CLOUD_API' ? <Send className="w-3.5 h-3.5" /> : <MessageCircle className="w-3.5 h-3.5" />}
                {busy
                  ? 'Membuat PDF & Pesan...'
                  : metode === 'CLOUD_API'
                  ? `Kirim Otomatis (${targetCount} Siswa)`
                  : `Siapkan PDF & Link WA (${targetCount} Siswa)`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface WhatsappHistoryViewProps {
  refreshSignal: number;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onOpenSendModal: () => void;
}

export function WhatsappHistoryView({ refreshSignal, onNotify, onOpenSendModal }: WhatsappHistoryViewProps) {
  const [logs, setLogs] = useState<WhatsappDeliveryLogRecord[]>([]);
  const [summary, setSummary] = useState({ total: 0, belumDikirim: 0, menunggu: 0, terkirim: 0, gagal: 0 });
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [periodeFilter, setPeriodeFilter] = useState('');
  const pager = usePagination(logs, 10);

  const loadLogs = async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams();
      if (statusFilter !== 'ALL') p.set('status', statusFilter);
      if (typeFilter !== 'ALL') p.set('jenisLaporan', typeFilter);
      if (periodeFilter) p.set('periodeKey', periodeFilter);
      if (q.trim()) p.set('q', q.trim());
      const res = await apiFetch<{
        logs: WhatsappDeliveryLogRecord[];
        summary: { total: number; belumDikirim: number; menunggu: number; terkirim: number; gagal: number };
      }>(`/api/whatsapp/logs?${p.toString()}`);
      setLogs(res.logs);
      setSummary(res.summary);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat riwayat pengiriman WhatsApp.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLogs();
  }, [statusFilter, typeFilter, periodeFilter, refreshSignal]);

  const handleUpdateStatus = async (logId: string, status: WhatsappDeliveryStatus) => {
    try {
      await apiFetch(`/api/whatsapp/logs/${encodeURIComponent(logId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onNotify(`Status diperbarui menjadi ${status}.`, status === 'GAGAL' ? 'error' : 'success');
      await loadLogs();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui status.', 'error');
    }
  };

  const handleDownloadPdf = async (log: WhatsappDeliveryLogRecord) => {
    try {
      await downloadAuthenticatedFile(
        `/api/whatsapp/reports/${encodeURIComponent(log.idLaporan)}/pdf`,
        log.pdfFileName
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuka PDF laporan.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total Riwayat</div>
          <div className="text-xl font-bold text-[#123B75] mt-0.5">{summary.total}</div>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-amber-800 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" /> Menunggu / Dibuka
          </div>
          <div className="text-xl font-bold text-amber-700 mt-0.5">{summary.menunggu}</div>
        </div>
        <div className="bg-white border border-emerald-200 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-emerald-800 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" /> Terkirim
          </div>
          <div className="text-xl font-bold text-emerald-700 mt-0.5">{summary.terkirim}</div>
        </div>
        <div className="bg-white border border-red-200 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-red-800 flex items-center gap-1">
            <XCircle className="w-3.5 h-3.5" /> Gagal
          </div>
          <div className="text-xl font-bold text-red-700 mt-0.5">{summary.gagal}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center gap-2.5 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void loadLogs()}
            placeholder="Cari siswa, NIS, orang tua, no. WA..."
            className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded-lg"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">Semua Jenis Laporan</option>
          {REPORT_TYPES.map((rt) => (
            <option key={rt.value} value={rt.value}>
              {rt.label}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">Semua Status</option>
          <option value="BELUM_DIKIRIM">BELUM DIKIRIM</option>
          <option value="MENUNGGU">MENUNGGU</option>
          <option value="DIBUKA">DIBUKA</option>
          <option value="TERKIRIM">TERKIRIM</option>
          <option value="GAGAL">GAGAL</option>
        </select>
        <input
          type="month"
          value={periodeFilter}
          onChange={(e) => setPeriodeFilter(e.target.value)}
          className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
        />
        <button
          type="button"
          onClick={() => void loadLogs()}
          className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Muat Ulang
        </button>
        <button
          type="button"
          onClick={onOpenSendModal}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer whitespace-nowrap"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          Kirim Laporan Baru
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="py-2.5 px-3">Tanggal Pengiriman</th>
                <th className="py-2.5 px-3">Nama Siswa</th>
                <th className="py-2.5 px-3">Nama Orang Tua</th>
                <th className="py-2.5 px-3">Nomor WhatsApp</th>
                <th className="py-2.5 px-3">Jenis Laporan</th>
                <th className="py-2.5 px-3">Periode</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Petugas</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    Memuat riwayat pengiriman WhatsApp...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    <AlertTriangle className="w-6 h-6 mx-auto mb-1.5 text-slate-300" />
                    Belum ada riwayat pengiriman laporan via WhatsApp.
                  </td>
                </tr>
              ) : (
                pager.pageItems.map((log) => (
                  <tr key={log.idLog} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 whitespace-nowrap text-[11px] text-slate-600 font-mono">
                      <div>{formatDateTimeWIB(log.terkirimPada || log.dibukaPada || log.dibuatPada)}</div>
                      <div className="text-[10px] text-slate-400">
                        {log.metode === 'CLOUD_API' ? 'Cloud API' : 'Manual wa.me'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900">{log.namaSiswa}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {log.nis} · {log.kelas}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">{log.namaOrangTua}</td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                      <span className={log.nomorValid ? 'text-slate-700' : 'text-red-600 font-semibold'}>
                        {log.nomorWhatsapp}
                      </span>
                      {log.errorMessage && (
                        <div className="text-[10px] text-red-600 max-w-[180px] truncate" title={log.errorMessage}>
                          {log.errorMessage}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="text-[11px] font-medium text-[#123B75]">
                        {REPORT_TYPE_BADGE[log.jenisLaporan]}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">{log.periodeLabel}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <StatusBadge status={log.status} />
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">{log.namaPetugas}</td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDownloadPdf(log)}
                          className="px-2 py-1 text-[11px] font-medium text-[#123B75] bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
                        >
                          PDF
                        </button>
                        {isSafeWaUrl(log.waLink) && (
                          <a
                            href={log.waLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              if (log.status === 'MENUNGGU') {
                                void handleUpdateStatus(log.idLog, 'DIBUKA');
                              }
                            }}
                            className="px-2 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                          >
                            Buka WA
                          </a>
                        )}
                        {log.status !== 'TERKIRIM' && log.nomorValid && (
                          <button
                            type="button"
                            onClick={() => void handleUpdateStatus(log.idLog, 'TERKIRIM')}
                            className="px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                          >
                            Konfirmasi
                          </button>
                        )}
                        {log.status !== 'GAGAL' && log.status !== 'TERKIRIM' && (
                          <button
                            type="button"
                            onClick={() => void handleUpdateStatus(log.idLog, 'GAGAL')}
                            className="px-2 py-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                          >
                            Gagal
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={pager.page}
          totalPages={pager.totalPages}
          totalItems={pager.total}
          shownCount={pager.pageItems.length}
          pageSize={pager.pageSize}
          itemLabel="pengiriman"
          onPageChange={pager.setPage}
          onPageSizeChange={pager.setPageSize}
        />
      </div>
    </div>
  );
}
