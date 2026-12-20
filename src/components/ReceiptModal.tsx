import { useEffect, useState } from 'react';
import { ArrowLeft, Download, Printer, X } from 'lucide-react';
import type { StrukRecord, TransaksiRecord } from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import { formatDateTimeWIB, formatRupiah } from '../lib/format.ts';
import { downloadReceiptPdf } from '../lib/pdf.ts';
import { CopyrightFooter } from './CopyrightFooter.tsx';

interface ReceiptModalProps {
  noTransaksi: string | null;
  onClose: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface ReceiptPayload {
  transaksi: TransaksiRecord;
  struk: StrukRecord;
  sekolah: {
    namaSekolah: string;
    npsn?: string;
    alamatSekolah: string;
    kota?: string;
    noTelepon?: string;
    logoUrl: string;
    footerStruk: string;
  };
}

export function ReceiptModal({ noTransaksi, onClose, onNotify }: ReceiptModalProps) {
  const [data, setData] = useState<ReceiptPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [paperMode, setPaperMode] = useState<'THERMAL' | 'A4'>('THERMAL');

  useEffect(() => {
    if (!noTransaksi) return;
    setLoading(true);
    setError('');
    apiFetch<ReceiptPayload>(`/api/receipts/${encodeURIComponent(noTransaksi)}`)
      .then((res) => setData(res))
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [noTransaksi]);

  if (!noTransaksi) return null;

  const handlePrint = () => {
    apiFetch(`/api/receipts/${encodeURIComponent(noTransaksi)}/printed`, { method: 'POST' }).catch(() => {});
    window.print();
  };

  const handleDownloadPdf = () => {
    if (!data) return;
    try {
      downloadReceiptPdf(data.transaksi, data.sekolah, paperMode);
      apiFetch(`/api/receipts/${encodeURIComponent(noTransaksi)}/printed`, { method: 'POST' }).catch(() => {});
      onNotify(`Struk ${data.struk.fileName} berhasil diunduh.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat PDF struk.', 'error');
    }
  };

  const tx = data?.transaksi;
  const sch = data?.sekolah;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
      <div className={`bg-white rounded-xl border border-slate-200 shadow-lg w-full ${paperMode === 'A4' ? 'max-w-2xl' : 'max-w-md'} overflow-hidden print-surface`}>
        {/* Toolbar (hidden on print) */}
        <div className="no-print flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold text-slate-900">Bukti Transaksi Tabungan</h3>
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
            aria-label="Tutup struk"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Receipt Body */}
        <div className={`p-6 ${paperMode === 'THERMAL' ? 'print-thermal' : 'print-a4'}`}>
          {loading && <div className="py-12 text-center text-sm text-slate-500">Menyiapkan bukti transaksi...</div>}
          {error && <div className="py-8 text-center text-sm text-red-700">{error}</div>}
          {tx && sch && (
            <div className="border border-slate-200 rounded-lg p-5 bg-white text-slate-900">
              <div className="text-center border-b border-slate-300 pb-4 mb-4">
                {sch.logoUrl && (
                  <img
                    src={sch.logoUrl}
                    alt={`Logo ${sch.namaSekolah}`}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 mx-auto mb-2 object-contain"
                  />
                )}
                <div className="text-base font-bold text-blue-800 tracking-tight">{sch.namaSekolah}</div>
                <div className="text-xs text-slate-600 mt-0.5">
                  {sch.alamatSekolah}
                  {sch.kota ? `, ${sch.kota}` : ''}
                </div>
                {sch.noTelepon && <div className="text-xs text-slate-500">Telp: {sch.noTelepon}</div>}
                <div className="mt-3 text-xs font-semibold tracking-wider text-slate-900 uppercase">
                  Bukti Transaksi Tabungan
                </div>
                <div className={`text-xs mt-0.5 font-medium ${tx.status === 'DIBATALKAN' ? 'text-red-700' : 'text-emerald-700'}`}>
                  {tx.status === 'DIBATALKAN' ? 'Dibatalkan (Tidak Sah)' : 'Berhasil / Terverifikasi'}
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <ReceiptRow label="Nomor Transaksi" value={tx.noTransaksi} mono bold />
                <ReceiptRow label="Tanggal & Waktu" value={formatDateTimeWIB(tx.tanggal)} />
                <ReceiptRow label="Nama Siswa" value={tx.namaSiswa} bold />
                <ReceiptRow label="NIS / NISN" value={`${tx.nis} / ${tx.nisn}`} mono />
                <ReceiptRow label="Kelas" value={tx.kelas} />
                <ReceiptRow
                  label="Jenis Transaksi"
                  value={tx.jenisTransaksi}
                  tone={tx.jenisTransaksi === 'PENARIKAN' ? 'red' : tx.jenisTransaksi === 'SETORAN' ? 'green' : 'slate'}
                />
                <ReceiptRow label="Jenis Tabungan" value={`Tabungan ${tx.jenisTabungan}`} />
                <div className="border-t border-dashed border-slate-300 my-2 pt-2">
                  <ReceiptRow
                    label="Nominal Transaksi"
                    value={formatRupiah(tx.nominal)}
                    mono
                    bold
                    large
                    tone={tx.jenisTransaksi === 'PENARIKAN' ? 'red' : 'green'}
                  />
                </div>
                <ReceiptRow label="Saldo Sebelum" value={formatRupiah(tx.saldoSebelum)} mono />
                <ReceiptRow label="Saldo Sesudah" value={formatRupiah(tx.saldoSesudah)} mono bold />
                <ReceiptRow label="Keterangan" value={tx.keterangan || '-'} />
                <ReceiptRow label="Nama Petugas" value={tx.namaPetugas} />
                {tx.status === 'DIBATALKAN' && tx.cancelReason && (
                  <ReceiptRow label="Alasan Pembatalan" value={tx.cancelReason} tone="red" />
                )}
              </div>

              <div className="mt-5 pt-4 border-t border-dashed border-slate-300 text-center">
                <p className="text-xs italic text-slate-600">{sch.footerStruk || 'Terima kasih telah menabung.'}</p>
                <p className="text-[11px] text-slate-400 mt-1 font-mono">
                  {data.struk.fileName} · {data.struk.driveFolder}
                </p>
                <CopyrightFooter variant="thermal" />
              </div>
            </div>
          )}
        </div>

        {/* 3 Required Buttons */}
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
            disabled={!data}
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download PDF
          </button>
          <button
            type="button"
            disabled={!data}
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak Struk
          </button>
        </div>
      </div>
    </div>
  );
}

function ReceiptRow({
  label,
  value,
  mono,
  bold,
  large,
  tone,
}: {
  label: string;
  value: string;
  mono?: boolean;
  bold?: boolean;
  large?: boolean;
  tone?: 'green' | 'red' | 'slate';
}) {
  const color =
    tone === 'green' ? 'text-emerald-700' : tone === 'red' ? 'text-red-700' : 'text-slate-900';
  return (
    <div className="flex items-start justify-between gap-4 py-0.5 border-b border-slate-100 last:border-b-0">
      <span className="text-slate-500 shrink-0">{label}</span>
      <span
        className={`text-right break-words ${color} ${mono ? 'font-mono tabular-nums' : ''} ${
          bold ? 'font-semibold' : 'font-normal'
        } ${large ? 'text-sm' : 'text-xs'}`}
      >
        {value}
      </span>
    </div>
  );
}
