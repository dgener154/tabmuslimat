import type {
  PassbookReportResult,
  PassbookStudentBook,
} from '../../shared/types.ts';
import {
  formatDateTimeWIB,
  formatDDMMYYYY,
  formatRupiah,
  resolvePrintSignatureDate,
} from '../lib/format.ts';
import { CopyrightFooter } from './CopyrightFooter.tsx';

export interface PassbookSchoolInfo {
  namaSekolah: string;
  npsn?: string;
  alamatSekolah: string;
  kota?: string;
  noTelepon?: string;
  namaKepalaSekolah?: string;
  nipKepalaSekolah?: string;
  namaBendahara?: string;
  tempatCetak?: string;
  modeTanggalCetak?: 'OTOMATIS' | 'MANUAL';
  tanggalCetakManual?: string;
  logoUrl?: string;
}

interface PassbookPrintDocumentProps {
  data: PassbookReportResult;
  schoolInfo: PassbookSchoolInfo;
  layoutVariant?: 'BOOKS' | 'COMBINED';
}

function labelTxType(jenis: string): string {
  if (jenis === 'SETORAN') return 'Setoran';
  if (jenis === 'PENARIKAN') return 'Penarikan';
  if (jenis === 'PENYESUAIAN') return 'Penyesuaian';
  return jenis;
}

function labelSavings(tab: string): string {
  return tab === 'WAJIB' ? 'Wajib' : 'Reguler';
}

function PassbookHeader({
  schoolInfo,
  judul,
  subjudul,
}: {
  schoolInfo: PassbookSchoolInfo;
  judul: string;
  subjudul?: string;
}) {
  return (
    <div className="mb-4">
      <div className="flex items-center justify-between gap-4 pb-3 border-b-[3px] border-[#123B75]">
        <div className="flex items-center gap-3.5 min-w-0">
          {schoolInfo.logoUrl && (
            <div className="w-16 h-16 rounded-xl bg-white border border-slate-200 p-1.5 flex items-center justify-center shrink-0">
              <img
                src={schoolInfo.logoUrl}
                alt={`Logo ${schoolInfo.namaSekolah}`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
          )}
          <div className="min-w-0">
            <div className="text-[11px] font-bold tracking-[0.14em] uppercase text-[#1769E8]">
              SITAB · Sistem Informasi Tabungan Siswa
            </div>
            <h1 className="text-lg font-extrabold text-[#123B75] tracking-tight leading-tight">
              {schoolInfo.namaSekolah.toUpperCase()}
            </h1>
            <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
              {schoolInfo.alamatSekolah}
              {schoolInfo.kota ? `, ${schoolInfo.kota}` : ''}
              {schoolInfo.noTelepon ? ` · Telp: ${schoolInfo.noTelepon}` : ''}
            </p>
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="inline-block px-3 py-1 rounded-md bg-[#123B75] text-white text-[11px] font-bold tracking-wider uppercase">
            {judul}
          </div>
          {subjudul && (
            <div className="text-[10px] text-slate-500 mt-1 font-medium">{subjudul}</div>
          )}
        </div>
      </div>
      {/* Gold accent rule */}
      <div className="h-[3px] w-full bg-[#F5B82E]" />
    </div>
  );
}

function PassbookSignatures({ schoolInfo }: { schoolInfo: PassbookSchoolInfo }) {
  const sig = resolvePrintSignatureDate(schoolInfo);
  const kepala = schoolInfo.namaKepalaSekolah?.trim() || '___________________________';
  const bendahara = schoolInfo.namaBendahara?.trim() || '___________________________';

  return (
    <div className="passbook-avoid-break mt-6 pt-3 grid grid-cols-2 gap-8 text-xs text-slate-800">
      <div className="flex flex-col items-center text-center">
        <div>Mengetahui,</div>
        <div className="font-semibold text-[#123B75]">Kepala Madrasah</div>
        <div className="h-16" aria-hidden="true" />
        <div className="font-bold text-slate-900 underline underline-offset-4 decoration-slate-400 min-w-[200px]">
          {kepala}
        </div>
        {schoolInfo.nipKepalaSekolah && (
          <div className="text-[11px] text-slate-600 mt-0.5 font-mono">
            NIP. {schoolInfo.nipKepalaSekolah}
          </div>
        )}
      </div>

      <div className="flex flex-col items-center text-center">
        <div>{sig.combined},</div>
        <div className="font-semibold text-[#123B75]">Bendahara</div>
        <div className="h-16" aria-hidden="true" />
        <div className="font-bold text-slate-900 underline underline-offset-4 decoration-slate-400 min-w-[200px]">
          {bendahara}
        </div>
        <div className="text-[11px] text-slate-500 mt-0.5">Pengelola Tabungan Siswa</div>
      </div>
    </div>
  );
}

function PassbookFooter({
  schoolInfo,
  pageHint,
}: {
  schoolInfo: PassbookSchoolInfo;
  pageHint?: string;
}) {
  return (
    <div className="mt-5 pt-2.5 border-t border-slate-200 text-[10px] text-slate-500">
      <div className="flex items-center justify-between gap-2">
        <span>
          {schoolInfo.namaSekolah} · SITAB (Sistem Informasi Tabungan Siswa)
        </span>
        <span>Dicetak: {formatDateTimeWIB(new Date())}</span>
        {pageHint && <span className="font-medium text-slate-600">{pageHint}</span>}
      </div>
      <CopyrightFooter variant="print" />
    </div>
  );
}

function BalanceSummaryCards({
  saldoAwalTotal,
  totalSetoran,
  totalPenarikan,
  saldoAkhirWajib,
  saldoAkhirReguler,
  saldoAkhirTotal,
}: {
  saldoAwalTotal: number;
  totalSetoran: number;
  totalPenarikan: number;
  saldoAkhirWajib: number;
  saldoAkhirReguler: number;
  saldoAkhirTotal: number;
}) {
  return (
    <div className="passbook-avoid-break mt-4 space-y-2.5">
      {/* Period movement strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-[11px]">
        <div>
          <span className="text-slate-500 block">Saldo Awal Periode</span>
          <span className="font-mono font-semibold text-slate-800 tabular-nums">
            {formatRupiah(saldoAwalTotal)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Total Setoran Periode</span>
          <span className="font-mono font-semibold text-emerald-700 tabular-nums">
            {formatRupiah(totalSetoran)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Total Penarikan Periode</span>
          <span className="font-mono font-semibold text-red-700 tabular-nums">
            {formatRupiah(totalPenarikan)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Saldo Akhir Periode</span>
          <span className="font-mono font-bold text-[#123B75] tabular-nums">
            {formatRupiah(saldoAkhirTotal)}
          </span>
        </div>
      </div>

      {/* 3 Main Balance Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-lg border border-blue-200 bg-blue-50/60 px-4 py-3 border-l-4 border-l-[#1769E8]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#1769E8]">
            A. Saldo Tabungan Wajib
          </div>
          <div className="text-lg font-extrabold font-mono text-[#123B75] tabular-nums mt-0.5">
            {formatRupiah(saldoAkhirWajib)}
          </div>
        </div>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3 border-l-4 border-l-emerald-600">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
            B. Saldo Tabungan Reguler
          </div>
          <div className="text-lg font-extrabold font-mono text-emerald-900 tabular-nums mt-0.5">
            {formatRupiah(saldoAkhirReguler)}
          </div>
        </div>
        <div className="rounded-lg bg-[#123B75] text-white px-4 py-3 border-l-4 border-l-[#F5B82E]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#F5B82E]">
            C. Total Keseluruhan Saldo
          </div>
          <div className="text-lg font-extrabold font-mono tabular-nums mt-0.5">
            {formatRupiah(saldoAkhirTotal)}
          </div>
        </div>
      </div>
    </div>
  );
}

function SingleStudentPassbookSheet({
  book,
  periodeLabel,
  schoolInfo,
  bookIndex,
  totalBooks,
}: {
  book: PassbookStudentBook;
  periodeLabel: string;
  schoolInfo: PassbookSchoolInfo;
  bookIndex: number;
  totalBooks: number;
}) {
  const { siswa } = book;
  return (
    <article
      className={`passbook-sheet bg-white border border-slate-300 rounded-xl shadow-sm p-6 sm:p-7 ${
        bookIndex > 0 ? 'passbook-page-break mt-6 print:mt-0' : ''
      }`}
    >
      <PassbookHeader
        schoolInfo={schoolInfo}
        judul="BUKU REKENING TABUNGAN SISWA"
        subjudul={`No. Rekening / NIS: ${siswa.nis}`}
      />

      {/* Student Identity Panel */}
      <div className="passbook-avoid-break mb-4 rounded-xl border border-[#123B75]/20 bg-[#F4F8FD] px-4 py-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2 text-[11.5px]">
          <div className="space-y-1.5">
            <IdentityRow label="Nama Lengkap" value={siswa.namaLengkap} bold />
            <IdentityRow label="NIS" value={siswa.nis} mono />
          </div>
          <div className="space-y-1.5">
            <IdentityRow label="NISN" value={siswa.nisn || '-'} mono />
            <IdentityRow label="Kelas" value={siswa.namaKelas} />
          </div>
          <div className="space-y-1.5">
            <IdentityRow label="Orang Tua / Wali" value={siswa.namaOrangTua || '-'} />
            <IdentityRow label="Periode Laporan" value={periodeLabel} bold />
          </div>
        </div>
      </div>

      {/* 11-Column Bank Passbook Transaction Table */}
      <div className="overflow-x-auto">
        <table className="passbook-table w-full border-collapse text-[10.5px] leading-snug">
          <thead>
            <tr className="bg-[#123B75] text-white">
              <th className="py-2 px-1.5 border border-[#123B75] text-center w-8">No.</th>
              <th className="py-2 px-2 border border-[#123B75] text-left whitespace-nowrap">Tanggal &amp; Waktu</th>
              <th className="py-2 px-2 border border-[#123B75] text-left whitespace-nowrap">No. Bukti</th>
              <th className="py-2 px-1.5 border border-[#123B75] text-center whitespace-nowrap">Jenis Transaksi</th>
              <th className="py-2 px-1.5 border border-[#123B75] text-center whitespace-nowrap">Tabungan</th>
              <th className="py-2 px-2 border border-[#123B75] text-left">Keterangan</th>
              <th className="py-2 px-2 border border-[#123B75] text-right whitespace-nowrap">Setoran</th>
              <th className="py-2 px-2 border border-[#123B75] text-right whitespace-nowrap">Penarikan</th>
              <th className="py-2 px-2 border border-[#123B75] text-right whitespace-nowrap bg-[#1769E8]">Saldo Wajib</th>
              <th className="py-2 px-2 border border-[#123B75] text-right whitespace-nowrap bg-[#0F766E]">Saldo Reguler</th>
              <th className="py-2 px-2 border border-[#123B75] text-right whitespace-nowrap bg-[#0D2B57]">Total Saldo</th>
            </tr>
          </thead>
          <tbody>
            {/* Opening Balance Row */}
            <tr className="bg-amber-50/70 font-semibold text-[#123B75]">
              <td className="py-1.5 px-1.5 border border-slate-300 text-center">—</td>
              <td colSpan={5} className="py-1.5 px-2 border border-slate-300">
                Saldo Awal Periode
              </td>
              <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums">—</td>
              <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums">—</td>
              <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums">
                {formatRupiah(book.saldoAwalWajib)}
              </td>
              <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums">
                {formatRupiah(book.saldoAwalReguler)}
              </td>
              <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums font-bold">
                {formatRupiah(book.saldoAwalTotal)}
              </td>
            </tr>

            {book.entries.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-6 px-3 border border-slate-300 text-center text-slate-500 italic">
                  Tidak ada transaksi sah pada periode ini. Saldo tetap sesuai saldo awal periode.
                </td>
              </tr>
            ) : (
              book.entries.map((entry, idx) => (
                <tr
                  key={entry.idTransaksi}
                  className={idx % 2 === 1 ? 'bg-slate-50/75' : 'bg-white'}
                >
                  <td className="py-1.5 px-1.5 border border-slate-300 text-center font-mono">
                    {entry.no}
                  </td>
                  <td className="py-1.5 px-2 border border-slate-300 whitespace-nowrap font-mono text-[10px]">
                    {formatDateTimeWIB(entry.tanggal)}
                  </td>
                  <td className="py-1.5 px-2 border border-slate-300 whitespace-nowrap font-mono text-[10px]">
                    {entry.noTransaksi}
                  </td>
                  <td className="py-1.5 px-1.5 border border-slate-300 text-center font-medium">
                    <span
                      className={
                        entry.jenisTransaksi === 'PENARIKAN'
                          ? 'text-red-700'
                          : entry.jenisTransaksi === 'SETORAN'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                      }
                    >
                      {labelTxType(entry.jenisTransaksi)}
                    </span>
                  </td>
                  <td className="py-1.5 px-1.5 border border-slate-300 text-center font-semibold">
                    <span
                      className={
                        entry.jenisTabungan === 'WAJIB' ? 'text-[#1769E8]' : 'text-teal-700'
                      }
                    >
                      {labelSavings(entry.jenisTabungan)}
                    </span>
                  </td>
                  <td className="py-1.5 px-2 border border-slate-300 max-w-[190px] truncate">
                    {entry.keterangan}
                  </td>
                  <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                    {entry.setoran > 0 ? formatRupiah(entry.setoran) : '—'}
                  </td>
                  <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-red-700 font-medium whitespace-nowrap">
                    {entry.penarikan > 0 ? formatRupiah(entry.penarikan) : '—'}
                  </td>
                  <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-[#123B75] whitespace-nowrap">
                    {formatRupiah(entry.saldoWajib)}
                  </td>
                  <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-teal-800 whitespace-nowrap">
                    {formatRupiah(entry.saldoReguler)}
                  </td>
                  <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                    {formatRupiah(entry.totalSaldo)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot>
            <tr className="bg-[#EEF4FC] font-bold text-[#123B75]">
              <td colSpan={6} className="py-2 px-2 border border-slate-300 text-right uppercase tracking-wide text-[10px]">
                Total Periode &amp; Saldo Akhir
              </td>
              <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                {formatRupiah(book.totalSetoran)}
              </td>
              <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums text-red-800 whitespace-nowrap">
                {formatRupiah(book.totalPenarikan)}
              </td>
              <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap">
                {formatRupiah(book.saldoAkhirWajib)}
              </td>
              <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums text-teal-900 whitespace-nowrap">
                {formatRupiah(book.saldoAkhirReguler)}
              </td>
              <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap bg-[#123B75] text-white">
                {formatRupiah(book.saldoAkhirTotal)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <BalanceSummaryCards
        saldoAwalTotal={book.saldoAwalTotal}
        totalSetoran={book.totalSetoran}
        totalPenarikan={book.totalPenarikan}
        saldoAkhirWajib={book.saldoAkhirWajib}
        saldoAkhirReguler={book.saldoAkhirReguler}
        saldoAkhirTotal={book.saldoAkhirTotal}
      />

      <PassbookSignatures schoolInfo={schoolInfo} />

      <PassbookFooter
        schoolInfo={schoolInfo}
        pageHint={totalBooks > 1 ? `Buku ${bookIndex + 1} dari ${totalBooks}` : undefined}
      />
    </article>
  );
}

function IdentityRow({
  label,
  value,
  mono = false,
  bold = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  bold?: boolean;
}) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-slate-600 w-[108px] shrink-0">{label}</span>
      <span className="text-slate-400">:</span>
      <span
        className={`text-slate-900 truncate ${mono ? 'font-mono' : ''} ${
          bold ? 'font-bold text-[#123B75]' : 'font-medium'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

export function PassbookPrintDocument({
  data,
  schoolInfo,
  layoutVariant,
}: PassbookPrintDocumentProps) {
  const effectiveVariant =
    layoutVariant ??
    (data.mode === 'PER_SISWA' || data.mode === 'SEMUA_SISWA' ? 'BOOKS' : 'COMBINED');

  if (effectiveVariant === 'BOOKS') {
    if (data.books.length === 0) {
      return (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Tidak ada data siswa yang cocok untuk dicetak.
        </div>
      );
    }
    return (
      <div className="passbook-print-root">
        {data.books.map((book, idx) => (
          <SingleStudentPassbookSheet
            key={book.siswa.idSiswa}
            book={book}
            periodeLabel={data.periodeLabel}
            schoolInfo={schoolInfo}
            bookIndex={idx}
            totalBooks={data.books.length}
          />
        ))}
      </div>
    );
  }

  // Combined Report Sheet (PER_KELAS / PERIODE / REKAP_WAJIB / REKAP_REGULER)
  return (
    <div className="passbook-print-root">
      <article className="passbook-sheet bg-white border border-slate-300 rounded-xl shadow-sm p-6 sm:p-7">
        <PassbookHeader
          schoolInfo={schoolInfo}
          judul={data.judulLaporan}
          subjudul={`${data.kelasFilterLabel} · ${data.periodeLabel}`}
        />

        {/* Scope metadata panel */}
        <div className="passbook-avoid-break mb-4 rounded-xl border border-[#123B75]/20 bg-[#F4F8FD] px-4 py-2.5 grid grid-cols-1 sm:grid-cols-4 gap-3 text-[11.5px]">
          <IdentityRow label="Jenis Laporan" value={data.judulLaporan.replace('LAPORAN TABUNGAN ', '')} bold />
          <IdentityRow label="Cakupan Kelas" value={data.kelasFilterLabel} />
          <IdentityRow label="Periode" value={data.periodeLabel} bold />
          <IdentityRow
            label="Jumlah Siswa"
            value={`${data.ringkasan.jumlahSiswa} siswa (${data.ringkasan.jumlahTransaksi} transaksi)`}
          />
        </div>

        {/* Summary per Student table for class/rekap modes */}
        <div className="mb-5 overflow-x-auto">
          <div className="text-[11px] font-bold uppercase tracking-wide text-[#123B75] mb-1.5">
            Ringkasan Saldo per Siswa
          </div>
          <table className="passbook-table w-full border-collapse text-[10.5px]">
            <thead>
              <tr className="bg-[#123B75] text-white">
                <th className="py-2 px-1.5 border border-[#123B75] text-center w-8">No.</th>
                <th className="py-2 px-2 border border-[#123B75] text-left">NIS</th>
                <th className="py-2 px-2 border border-[#123B75] text-left">Nama Lengkap Siswa</th>
                <th className="py-2 px-2 border border-[#123B75] text-center">Kelas</th>
                <th className="py-2 px-2 border border-[#123B75] text-right">Saldo Awal</th>
                <th className="py-2 px-2 border border-[#123B75] text-right">Setoran Periode</th>
                <th className="py-2 px-2 border border-[#123B75] text-right">Penarikan Periode</th>
                <th className="py-2 px-2 border border-[#123B75] text-right bg-[#1769E8]">Saldo Wajib</th>
                <th className="py-2 px-2 border border-[#123B75] text-right bg-[#0F766E]">Saldo Reguler</th>
                <th className="py-2 px-2 border border-[#123B75] text-right bg-[#0D2B57]">Total Saldo</th>
              </tr>
            </thead>
            <tbody>
              {data.rekapPerSiswa.map((s, idx) => {
                const setoranShown =
                  data.jenisTabunganFilter === 'WAJIB'
                    ? s.totalSetoranWajib
                    : data.jenisTabunganFilter === 'REGULER'
                      ? s.totalSetoranReguler
                      : s.totalSetoranWajib + s.totalSetoranReguler;
                const penarikanShown =
                  data.jenisTabunganFilter === 'WAJIB'
                    ? s.totalPenarikanWajib
                    : data.jenisTabunganFilter === 'REGULER'
                      ? s.totalPenarikanReguler
                      : s.totalPenarikanWajib + s.totalPenarikanReguler;
                return (
                  <tr key={s.idSiswa} className={idx % 2 === 1 ? 'bg-slate-50/75' : 'bg-white'}>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-center font-mono">{idx + 1}</td>
                    <td className="py-1.5 px-2 border border-slate-300 font-mono">{s.nis}</td>
                    <td className="py-1.5 px-2 border border-slate-300 font-medium text-slate-900">{s.namaLengkap}</td>
                    <td className="py-1.5 px-2 border border-slate-300 text-center">{s.namaKelas}</td>
                    <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatRupiah(s.saldoAwalTotal)}
                    </td>
                    <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {formatRupiah(setoranShown)}
                    </td>
                    <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                      {formatRupiah(penarikanShown)}
                    </td>
                    <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-[#123B75] whitespace-nowrap">
                      {formatRupiah(s.saldoAkhirWajib)}
                    </td>
                    <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums text-teal-800 whitespace-nowrap">
                      {formatRupiah(s.saldoAkhirReguler)}
                    </td>
                    <td className="py-1.5 px-2 border border-slate-300 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                      {formatRupiah(s.saldoAkhirTotal)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-[#EEF4FC] font-bold text-[#123B75]">
                <td colSpan={4} className="py-2 px-2 border border-slate-300 text-right uppercase text-[10px]">
                  Jumlah Keseluruhan
                </td>
                <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap">
                  {formatRupiah(data.ringkasan.saldoAwalTotal)}
                </td>
                <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                  {formatRupiah(data.ringkasan.totalSetoran)}
                </td>
                <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums text-red-800 whitespace-nowrap">
                  {formatRupiah(data.ringkasan.totalPenarikan)}
                </td>
                <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap">
                  {formatRupiah(data.ringkasan.saldoAkhirWajib)}
                </td>
                <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums text-teal-900 whitespace-nowrap">
                  {formatRupiah(data.ringkasan.saldoAkhirReguler)}
                </td>
                <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums bg-[#123B75] text-white whitespace-nowrap">
                  {formatRupiah(data.ringkasan.saldoAkhirTotal)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Chronological Transaction Ledger */}
        <div className="overflow-x-auto">
          <div className="text-[11px] font-bold uppercase tracking-wide text-[#123B75] mb-1.5">
            Mutasi Riwayat Transaksi (Urut Terlama ke Terbaru)
          </div>
          <table className="passbook-table w-full border-collapse text-[10px]">
            <thead>
              <tr className="bg-[#123B75] text-white">
                <th className="py-2 px-1.5 border border-[#123B75] text-center w-8">No.</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-left whitespace-nowrap">Tanggal &amp; Waktu</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-left whitespace-nowrap">No. Bukti</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-left">Siswa</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-center">Jenis</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-center">Tabungan</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-left">Keterangan</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-right whitespace-nowrap">Setoran</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-right whitespace-nowrap">Penarikan</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-right whitespace-nowrap bg-[#1769E8]">Saldo Wajib</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-right whitespace-nowrap bg-[#0F766E]">Saldo Reguler</th>
                <th className="py-2 px-1.5 border border-[#123B75] text-right whitespace-nowrap bg-[#0D2B57]">Total Saldo</th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-amber-50/70 font-semibold text-[#123B75]">
                <td className="py-1.5 px-1.5 border border-slate-300 text-center">—</td>
                <td colSpan={6} className="py-1.5 px-2 border border-slate-300">
                  Saldo Awal Periode ({formatDDMMYYYY(data.tanggalMulai)})
                </td>
                <td className="py-1.5 px-1.5 border border-slate-300 text-right">—</td>
                <td className="py-1.5 px-1.5 border border-slate-300 text-right">—</td>
                <td className="py-1.5 px-1.5 border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap">
                  {formatRupiah(data.ringkasan.saldoAwalWajib)}
                </td>
                <td className="py-1.5 px-1.5 border border-slate-300 text-right font-mono tabular-nums whitespace-nowrap">
                  {formatRupiah(data.ringkasan.saldoAwalReguler)}
                </td>
                <td className="py-1.5 px-1.5 border border-slate-300 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                  {formatRupiah(data.ringkasan.saldoAwalTotal)}
                </td>
              </tr>
              {data.combinedEntries.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-5 text-center border border-slate-300 text-slate-500 italic">
                    Tidak ada transaksi sah pada periode ini.
                  </td>
                </tr>
              ) : (
                data.combinedEntries.map((entry, idx) => (
                  <tr key={entry.idTransaksi} className={idx % 2 === 1 ? 'bg-slate-50/75' : 'bg-white'}>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-center font-mono">{entry.no}</td>
                    <td className="py-1.5 px-1.5 border border-slate-300 font-mono whitespace-nowrap">
                      {formatDateTimeWIB(entry.tanggal)}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 font-mono whitespace-nowrap">
                      {entry.noTransaksi}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 whitespace-nowrap">
                      <span className="font-medium text-slate-900">{entry.namaSiswa}</span>{' '}
                      <span className="text-slate-500">({entry.kelas})</span>
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-center font-medium">
                      <span
                        className={
                          entry.jenisTransaksi === 'PENARIKAN'
                            ? 'text-red-700'
                            : entry.jenisTransaksi === 'SETORAN'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                        }
                      >
                        {labelTxType(entry.jenisTransaksi)}
                      </span>
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-center font-semibold">
                      <span className={entry.jenisTabungan === 'WAJIB' ? 'text-[#1769E8]' : 'text-teal-700'}>
                        {labelSavings(entry.jenisTabungan)}
                      </span>
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 max-w-[150px] truncate">
                      {entry.keterangan}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {entry.setoran > 0 ? formatRupiah(entry.setoran) : '—'}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                      {entry.penarikan > 0 ? formatRupiah(entry.penarikan) : '—'}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-right font-mono tabular-nums text-[#123B75] whitespace-nowrap">
                      {formatRupiah(entry.saldoWajib)}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-right font-mono tabular-nums text-teal-800 whitespace-nowrap">
                      {formatRupiah(entry.saldoReguler)}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-300 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                      {formatRupiah(entry.totalSaldo)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <BalanceSummaryCards
          saldoAwalTotal={data.ringkasan.saldoAwalTotal}
          totalSetoran={data.ringkasan.totalSetoran}
          totalPenarikan={data.ringkasan.totalPenarikan}
          saldoAkhirWajib={data.ringkasan.saldoAkhirWajib}
          saldoAkhirReguler={data.ringkasan.saldoAkhirReguler}
          saldoAkhirTotal={data.ringkasan.saldoAkhirTotal}
        />

        <PassbookSignatures schoolInfo={schoolInfo} />
        <PassbookFooter schoolInfo={schoolInfo} />
      </article>
    </div>
  );
}
