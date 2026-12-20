import { useEffect, useState } from 'react';
import { ArrowLeft, Download, Printer, X } from 'lucide-react';
import type { PembayaranSppRecord } from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import { formatDateTimeWIB, formatRupiah } from '../lib/format.ts';
import { downloadSppReceiptPdf, type SppSchoolInfo } from '../lib/sppPdf.ts';
import { CopyrightFooter } from './CopyrightFooter.tsx';

interface SppReceiptModalProps {
  noBukti: string | null;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface SppReceiptPayload {
  pembayaran: PembayaranSppRecord;
  sisaTunggakanTotal: number;
  sekolah: SppSchoolInfo;
}

export function SppReceiptModal({ noBukti, onClose, onNotify }: SppReceiptModalProps) {
  const [data, setData] = useState<SppReceiptPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [paperMode, setPaperMode] = useState<'THERMAL' | 'A4'>('THERMAL');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!noBukti) return;
    setLoading(true);
    setError('');
    apiFetch<SppReceiptPayload>(`/api/spp/receipts/${encodeURIComponent(noBukti)}`)
      .then((res) => setData(res))
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [noBukti]);

  if (!noBukti) return null;

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = async () => {
    if (!data) return;
    setDownloading(true);
    try {
      await downloadSppReceiptPdf(data.pembayaran, data.sisaTunggakanTotal, data.sekolah, paperMode);
      onNotify(`Struk ${data.pembayaran.noBukti} berhasil diunduh.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF struk SPP.', 'error');
    } finally {
      setDownloading(false);
    }
  };

  const p = data?.pembayaran;
  const sch = data?.sekolah;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto passbook-print-modal">
      <div
        className={`bg-white rounded-xl border border-slate-200 shadow-lg w-full ${
          paperMode === 'A4' ? 'max-w-2xl' : 'max-w-md'
        } overflow-hidden print-surface passbook-print-modal-inner`}
      >
        <div className="no-print flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold text-slate-900">Bukti Pembayaran SPP</h3>
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-lg">
              <button
                type="button"
                onClick={() => setPaperMode('THERMAL')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  paperMode === 'THERMAL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Thermal 80 mm
              </button>
              <button
                type="button"
                onClick={() => setPaperMode('A4')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  paperMode === 'A4' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ukuran A4
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-md hover:bg-slate-200/60"
            aria-label="Tutup struk SPP"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className={`p-6 ${paperMode === 'THERMAL' ? 'print-thermal' : 'print-a4'}`}>
          {loading && <div className="py-12 text-center text-sm text-slate-500">Menyiapkan bukti pembayaran SPP...</div>}
          {error && <div className="py-8 text-center text-sm text-red-700">{error}</div>}
          {p && sch && (
            <div className="border border-slate-200 rounded-lg p-5 bg-white text-slate-900">
              <div className="text-center border-b-2 border-[#123B75] pb-3.5 mb-4 relative">
                {sch.logoUrl && (
                  <img
                    src={sch.logoUrl}
                    alt={`Logo ${sch.namaSekolah}`}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 mx-auto mb-2 object-contain"
                  />
                )}
                <div className="text-base font-bold text-[#123B75] tracking-tight">{sch.namaSekolah}</div>
                <div className="text-xs text-slate-600 mt-0.5">
                  {sch.alamatSekolah}
                  {sch.kota ? `, ${sch.kota}` : ''}
                </div>
                {sch.noTelepon && <div className="text-xs text-slate-500">Telp: {sch.noTelepon}</div>}
                <div className="mt-3 text-xs font-bold tracking-wider text-[#123B75] uppercase">
                  Bukti Pembayaran SPP
                </div>
                <div
                  className={`text-xs mt-0.5 font-semibold ${
                    p.status === 'DIBATALKAN' ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {p.status === 'DIBATALKAN' ? 'Dibatalkan (Tidak Sah)' : 'Pembayaran Sah / Terverifikasi'}
                </div>
                <div className="absolute left-0 right-0 -bottom-[5px] h-[2px] bg-[#F5B82E]" />
              </div>

              <div className="space-y-1.5 text-xs mb-4">
                <Row label="Nomor Bukti" value={p.noBukti} mono bold />
                <Row label="Tanggal Transaksi" value={formatDateTimeWIB(p.tanggal)} />
                <Row label="Nama Siswa" value={p.namaSiswa} bold />
                <Row label="NIS" value={p.nis} mono />
                <Row label="Kelas" value={p.kelas} />
                <Row label="Metode" value={p.metode === 'TRANSFER' ? 'Transfer Bank' : 'Tunai'} />
                <Row label="Bendahara / Petugas" value={p.namaPetugas} />
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden mb-4">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#123B75] text-white text-[11px]">
                      <th className="py-1.5 px-2.5 text-left font-semibold">Bulan Pembayaran</th>
                      <th className="py-1.5 px-2.5 text-right font-semibold">Nominal</th>
                      <th className="py-1.5 px-2.5 text-right font-semibold">Sisa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {p.items.map((it) => (
                      <tr key={`${p.idPembayaran}-${it.idTagihan}`}>
                        <td className="py-1.5 px-2.5 font-medium text-slate-800">{it.bulanLabel}</td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700">
                          {formatRupiah(it.nominal)}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                          {formatRupiah(it.sisaSesudah)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3 space-y-1.5 text-xs">
                <Row label="Total Pembayaran" value={formatRupiah(p.totalNominal)} mono bold tone="navy" />
                <Row
                  label="Total Sisa Tunggakan"
                  value={formatRupiah(data.sisaTunggakanTotal)}
                  mono
                  bold
                  tone={data.sisaTunggakanTotal > 0 ? 'red' : 'green'}
                />
                {p.keterangan && <Row label="Keterangan" value={p.keterangan} />}
                {p.status === 'DIBATALKAN' && p.cancelReason && (
                  <Row label="Alasan Pembatalan" value={p.cancelReason} tone="red" />
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-dashed border-slate-300 text-center">
                <p className="text-[11px] italic text-slate-600">
                  Bukti pembayaran SPP ini terpisah dan tidak mengubah saldo tabungan siswa.
                </p>
                <p className="text-[10px] text-slate-400 mt-1 font-mono">
                  {p.noBukti} · SITAB
                </p>
                <CopyrightFooter variant="thermal" />
              </div>
            </div>
          )}
        </div>

        <div className="no-print flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Kembali
          </button>
          <button
            type="button"
            disabled={!data || downloading}
            onClick={() => void handleDownloadPdf()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            {downloading ? 'Menyiapkan...' : 'Download PDF'}
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#123B75] rounded-lg hover:bg-[#0e2e5c] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak Struk
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  mono,
  bold,
  tone,
}: {
  label: string;
  value: string;
  mono?: boolean;
  bold?: boolean;
  tone?: 'green' | 'red' | 'navy' | 'slate';
}) {
  const color =
    tone === 'green'
      ? 'text-emerald-700'
      : tone === 'red'
        ? 'text-red-700'
        : tone === 'navy'
          ? 'text-[#123B75]'
          : 'text-slate-900';
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-slate-500 shrink-0">{label}</span>
      <span className={`text-right break-words ${color} ${mono ? 'font-mono tabular-nums' : ''} ${bold ? 'font-bold' : ''}`}>
        {value}
      </span>
    </div>
  );
}
