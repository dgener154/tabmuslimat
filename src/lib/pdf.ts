import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { PassbookReportResult, ReportResult, TransaksiRecord } from '../../shared/types.ts';
import { formatDateTimeWIB, formatDDMMYYYY, formatRupiah, resolvePrintSignatureDate } from './format.ts';

interface SchoolInfo {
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
  footerStruk?: string;
}

export function downloadReceiptPdf(
  tx: TransaksiRecord,
  sekolah: SchoolInfo,
  mode: 'THERMAL' | 'A4' = 'THERMAL'
): void {
  const isThermal = mode === 'THERMAL';
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: isThermal ? [80, 175] : 'a4',
  });

  const width = doc.internal.pageSize.getWidth();
  const pad = isThermal ? 6 : 20;
  let y = isThermal ? 10 : 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isThermal ? 11 : 16);
  doc.setTextColor(29, 78, 216);
  doc.text(sekolah.namaSekolah.toUpperCase(), width / 2, y, { align: 'center' });
  y += isThermal ? 4.5 : 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isThermal ? 7.5 : 10);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${sekolah.alamatSekolah}${sekolah.kota ? `, ${sekolah.kota}` : ''}`,
    width / 2,
    y,
    { align: 'center', maxWidth: width - pad * 2 }
  );
  y += isThermal ? 5 : 6;

  if (sekolah.noTelepon) {
    doc.text(`Telp: ${sekolah.noTelepon}`, width / 2, y, { align: 'center' });
    y += isThermal ? 4 : 5;
  }

  doc.setDrawColor(29, 78, 216);
  doc.setLineWidth(isThermal ? 0.4 : 0.6);
  doc.line(pad, y, width - pad, y);
  y += isThermal ? 6 : 8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isThermal ? 9 : 13);
  doc.setTextColor(15, 23, 42);
  doc.text('BUKTI TRANSAKSI TABUNGAN', width / 2, y, { align: 'center' });
  y += isThermal ? 3 : 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isThermal ? 7.5 : 9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    tx.status === 'DIBATALKAN' ? 'STATUS: DIBATALKAN' : 'STATUS: BERHASIL / SAH',
    width / 2,
    y + 2,
    { align: 'center' }
  );
  y += isThermal ? 7 : 10;

  const rows: Array<[string, string]> = [
    ['Nomor Transaksi', tx.noTransaksi],
    ['Tanggal & Waktu', formatDateTimeWIB(tx.tanggal)],
    ['Nama Siswa', tx.namaSiswa],
    ['NIS / NISN', `${tx.nis} / ${tx.nisn}`],
    ['Kelas', tx.kelas],
    ['Jenis Transaksi', tx.jenisTransaksi],
    ['Jenis Tabungan', `Tabungan ${tx.jenisTabungan}`],
    ['Nominal', formatRupiah(tx.nominal)],
    ['Saldo Sebelum', formatRupiah(tx.saldoSebelum)],
    ['Saldo Sesudah', formatRupiah(tx.saldoSesudah)],
    ['Keterangan', tx.keterangan || '-'],
    ['Petugas', tx.namaPetugas],
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: pad, right: pad },
    theme: 'plain',
    styles: {
      fontSize: isThermal ? 7.5 : 10,
      cellPadding: isThermal ? 1.6 : 3,
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.1,
    },
    columnStyles: {
      0: { textColor: [71, 85, 105], cellWidth: isThermal ? 26 : 55 },
      1: { halign: 'right', fontStyle: 'bold' },
    },
    body: rows,
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 60) + (isThermal ? 8 : 14);
  doc.setDrawColor(203, 213, 225);
  doc.setLineDashPattern([1, 1], 0);
  doc.line(pad, finalY - 3, width - pad, finalY - 3);
  doc.setLineDashPattern([], 0);

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(isThermal ? 8 : 10);
  doc.setTextColor(71, 85, 105);
  doc.text(sekolah.footerStruk || 'Terima kasih telah menabung.', width / 2, finalY + 3, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isThermal ? 6.5 : 8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Dicetak melalui SITAB pada ${formatDateTimeWIB(new Date())}`,
    width / 2,
    finalY + (isThermal ? 8 : 10),
    { align: 'center' }
  );
  doc.setFontSize(isThermal ? 6 : 7.5);
  doc.text(
    'Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k',
    width / 2,
    finalY + (isThermal ? 12.5 : 15),
    { align: 'center' }
  );

  doc.save(`STRUK_${tx.noTransaksi}.pdf`);
}

export function downloadReportPdf(report: ReportResult, sekolah: SchoolInfo): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const width = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(29, 78, 216);
  doc.text(`${sekolah.namaSekolah.toUpperCase()} — LAPORAN TABUNGAN SISWA (${report.tipe})`, 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Periode: ${report.periodeLabel} (${formatDDMMYYYY(report.tanggalMulai)} – ${formatDDMMYYYY(report.tanggalSelesai)}) · Dicetak: ${formatDateTimeWIB(new Date())}`,
    14,
    22
  );

  autoTable(doc, {
    startY: 27,
    theme: 'grid',
    headStyles: { fillColor: [29, 78, 216], fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    head: [['Ringkasan Keuangan', 'Tabungan Wajib', 'Tabungan Reguler', 'Keseluruhan']],
    body: [
      [
        'Total Setoran Periode',
        formatRupiah(report.rekapWajib.totalSetoran),
        formatRupiah(report.rekapReguler.totalSetoran),
        formatRupiah(report.rekapKeseluruhan.totalSeluruhSetoran),
      ],
      [
        'Total Penarikan Periode',
        formatRupiah(report.rekapWajib.totalPenarikan),
        formatRupiah(report.rekapReguler.totalPenarikan),
        formatRupiah(report.rekapKeseluruhan.totalSeluruhPenarikan),
      ],
      [
        'Saldo Bersih Periode (Setoran - Penarikan + Penyesuaian)',
        formatRupiah(report.rekapWajib.saldoBersihPeriode),
        formatRupiah(report.rekapReguler.saldoBersihPeriode),
        formatRupiah(report.rekapKeseluruhan.saldoBersihPeriode),
      ],
      [
        'Saldo Akhir Kumulatif s/d Akhir Periode',
        formatRupiah(report.rekapKeseluruhan.saldoAkhirKumulatifWajib),
        formatRupiah(report.rekapKeseluruhan.saldoAkhirKumulatifReguler),
        formatRupiah(report.rekapKeseluruhan.saldoAkhirKumulatifTotal),
      ],
    ],
  });

  const nextY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 60) + 6;
  autoTable(doc, {
    startY: nextY,
    headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 2 },
    head: [['No. Bukti', 'Tanggal', 'NIS', 'Nama Siswa', 'Kelas', 'Tabungan', 'Jenis', 'Nominal', 'Saldo Sesudah', 'Petugas']],
    body: report.transaksi.map((tx) => [
      tx.noTransaksi,
      formatDDMMYYYY(tx.tanggalKey),
      tx.nis,
      tx.namaSiswa,
      tx.kelas,
      tx.jenisTabungan,
      tx.jenisTransaksi,
      formatRupiah(tx.nominal),
      formatRupiah(tx.saldoSesudah),
      tx.namaPetugas,
    ]),
    columnStyles: {
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
  });

  const reportPages = doc.getNumberOfPages();
  const reportPageH = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= reportPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(14, reportPageH - 10, width - 14, reportPageH - 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k', width / 2, reportPageH - 5.5, { align: 'center' });
    doc.text(`Hal. ${i}/${reportPages}`, width - 14, reportPageH - 5.5, { align: 'right' });
  }

  const fileName = `LAPORAN_${report.tipe}_${report.tanggalMulai}.pdf`;
  doc.save(fileName);
}

async function loadImageAsDataUrl(url?: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:image/')) {
    return url.startsWith('data:image/svg') ? null : url;
  }
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) return null;
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function drawPassbookHeaderPdf(
  doc: jsPDF,
  sekolah: SchoolInfo,
  logoDataUrl: string | null,
  judul: string,
  subjudul: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 12;
  let textX = marginX;

  if (logoDataUrl) {
    try {
      const fmt = logoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(logoDataUrl, fmt, marginX, 8, 16, 16, undefined, 'FAST');
      textX = marginX + 20;
    } catch {
      textX = marginX;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(23, 105, 232); // Royal Blue
  doc.text('SITAB · SISTEM INFORMASI TABUNGAN SISWA', textX, 11.5);

  doc.setFontSize(13.5);
  doc.setTextColor(18, 59, 117); // Navy Blue
  doc.text(sekolah.namaSekolah.toUpperCase(), textX, 17);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  const alamatLine = `${sekolah.alamatSekolah}${sekolah.kota ? `, ${sekolah.kota}` : ''}${sekolah.noTelepon ? ` · Telp: ${sekolah.noTelepon}` : ''}`;
  doc.text(alamatLine, textX, 21.5, { maxWidth: 165 });

  // Title Badge on Right
  doc.setFillColor(18, 59, 117);
  const badgeWidth = Math.max(66, doc.getTextWidth(judul) + 18);
  doc.roundedRect(pageWidth - marginX - badgeWidth, 9.5, badgeWidth, 8, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(255, 255, 255);
  doc.text(judul, pageWidth - marginX - badgeWidth / 2, 14.8, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(subjudul, pageWidth - marginX, 21.5, { align: 'right' });

  // Navy + Gold Double Rule
  doc.setDrawColor(18, 59, 117);
  doc.setLineWidth(0.9);
  doc.line(marginX, 25.5, pageWidth - marginX, 25.5);
  doc.setDrawColor(245, 184, 46); // Gold
  doc.setLineWidth(0.9);
  doc.line(marginX, 26.8, pageWidth - marginX, 26.8);

  return 31;
}

function drawSummaryAndSignaturesPdf(
  doc: jsPDF,
  startY: number,
  sekolah: SchoolInfo,
  totals: {
    saldoAwalTotal: number;
    totalSetoran: number;
    totalPenarikan: number;
    saldoAkhirWajib: number;
    saldoAkhirReguler: number;
    saldoAkhirTotal: number;
  }
): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  let y = startY;

  // Ensure summary cards + signatures fit cleanly together on current page
  if (y + 68 > pageHeight - 12) {
    doc.addPage();
    y = 14;
  }

  // Movement Strip
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, y, contentWidth, 12, 1.5, 1.5, 'FD');

  const stripItems = [
    ['Saldo Awal Periode', formatRupiah(totals.saldoAwalTotal), [30, 41, 59]],
    ['Total Setoran Periode', formatRupiah(totals.totalSetoran), [4, 120, 87]],
    ['Total Penarikan Periode', formatRupiah(totals.totalPenarikan), [185, 28, 28]],
    ['Saldo Akhir Periode', formatRupiah(totals.saldoAkhirTotal), [18, 59, 117]],
  ] as const;
  const cellW = contentWidth / 4;
  stripItems.forEach(([label, val, rgb], i) => {
    const cx = marginX + i * cellW + 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(label, cx, y + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    doc.text(val, cx, y + 9.2);
  });

  y += 15;

  // 3 Balance Summary Cards
  const cardGap = 4;
  const cardW = (contentWidth - cardGap * 2) / 3;
  const cards = [
    {
      label: 'A. SALDO TABUNGAN WAJIB',
      val: formatRupiah(totals.saldoAkhirWajib),
      bg: [239, 246, 255] as [number, number, number],
      border: [191, 219, 254] as [number, number, number],
      stripe: [23, 105, 232] as [number, number, number],
      labelColor: [23, 105, 232] as [number, number, number],
      valColor: [18, 59, 117] as [number, number, number],
    },
    {
      label: 'B. SALDO TABUNGAN REGULER',
      val: formatRupiah(totals.saldoAkhirReguler),
      bg: [236, 253, 245] as [number, number, number],
      border: [167, 243, 208] as [number, number, number],
      stripe: [15, 118, 110] as [number, number, number],
      labelColor: [15, 118, 110] as [number, number, number],
      valColor: [6, 78, 59] as [number, number, number],
    },
    {
      label: 'C. TOTAL KESELURUHAN SALDO',
      val: formatRupiah(totals.saldoAkhirTotal),
      bg: [18, 59, 117] as [number, number, number],
      border: [18, 59, 117] as [number, number, number],
      stripe: [245, 184, 46] as [number, number, number],
      labelColor: [245, 184, 46] as [number, number, number],
      valColor: [255, 255, 255] as [number, number, number],
    },
  ];
  cards.forEach((c, i) => {
    const cx = marginX + i * (cardW + cardGap);
    doc.setFillColor(c.bg[0], c.bg[1], c.bg[2]);
    doc.setDrawColor(c.border[0], c.border[1], c.border[2]);
    doc.roundedRect(cx, y, cardW, 15, 1.5, 1.5, 'FD');
    doc.setFillColor(c.stripe[0], c.stripe[1], c.stripe[2]);
    doc.rect(cx, y, 2.2, 15, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(c.labelColor[0], c.labelColor[1], c.labelColor[2]);
    doc.text(c.label, cx + 5.5, y + 5.2);
    doc.setFontSize(12);
    doc.setTextColor(c.valColor[0], c.valColor[1], c.valColor[2]);
    doc.text(c.val, cx + 5.5, y + 11.4);
  });

  y += 22;

  // 2-Column Signature Block
  const sig = resolvePrintSignatureDate(sekolah);
  const leftCenter = marginX + contentWidth * 0.25;
  const rightCenter = marginX + contentWidth * 0.75;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  doc.text('Mengetahui,', leftCenter, y, { align: 'center' });
  doc.text(`${sig.combined},`, rightCenter, y, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(18, 59, 117);
  doc.text('Kepala Madrasah', leftCenter, y + 4.5, { align: 'center' });
  doc.text('Bendahara', rightCenter, y + 4.5, { align: 'center' });

  const nameY = y + 23;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  const kepala = sekolah.namaKepalaSekolah?.trim() || '___________________________';
  const bendahara = sekolah.namaBendahara?.trim() || '___________________________';
  doc.text(kepala, leftCenter, nameY, { align: 'center' });
  doc.text(bendahara, rightCenter, nameY, { align: 'center' });

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.line(leftCenter - 32, nameY + 1, leftCenter + 32, nameY + 1);
  doc.line(rightCenter - 32, nameY + 1, rightCenter + 32, nameY + 1);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  if (sekolah.nipKepalaSekolah) {
    doc.text(`NIP. ${sekolah.nipKepalaSekolah}`, leftCenter, nameY + 4.8, { align: 'center' });
  }
  doc.text('Pengelola Tabungan Siswa', rightCenter, nameY + 4.8, { align: 'center' });
}

export async function downloadPassbookPdf(
  data: PassbookReportResult,
  sekolah: SchoolInfo,
  layoutVariant?: 'BOOKS' | 'COMBINED'
): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const logoDataUrl = await loadImageAsDataUrl(sekolah.logoUrl);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;

  const effectiveVariant =
    layoutVariant ??
    (data.mode === 'PER_SISWA' || data.mode === 'SEMUA_SISWA' ? 'BOOKS' : 'COMBINED');

  if (effectiveVariant === 'BOOKS') {
    data.books.forEach((book, idx) => {
      if (idx > 0) doc.addPage();
      let y = drawPassbookHeaderPdf(
        doc,
        sekolah,
        logoDataUrl,
        'BUKU REKENING TABUNGAN SISWA',
        `No. Rekening / NIS: ${book.siswa.nis}`
      );

      // Student Identity Box
      doc.setFillColor(244, 248, 253);
      doc.setDrawColor(191, 219, 254);
      doc.setLineWidth(0.3);
      doc.roundedRect(marginX, y, pageWidth - marginX * 2, 14.5, 1.5, 1.5, 'FD');

      const colW = (pageWidth - marginX * 2) / 3;
      const drawField = (col: number, row: number, label: string, val: string, bold = false) => {
        const fx = marginX + col * colW + 4;
        const fy = y + 5 + row * 6;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(71, 85, 105);
        doc.text(`${label}:`, fx, fy);
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setTextColor(bold ? 18 : 15, bold ? 59 : 23, bold ? 117 : 42);
        doc.text(val, fx + 27, fy, { maxWidth: colW - 31 });
      };

      drawField(0, 0, 'Nama Lengkap', book.siswa.namaLengkap, true);
      drawField(0, 1, 'NIS', book.siswa.nis);
      drawField(1, 0, 'NISN', book.siswa.nisn || '-');
      drawField(1, 1, 'Kelas', book.siswa.namaKelas);
      drawField(2, 0, 'Orang Tua / Wali', book.siswa.namaOrangTua || '-');
      drawField(2, 1, 'Periode Laporan', data.periodeLabel, true);

      y += 18;

      const bodyRows: Array<Array<string>> = [
        [
          '-',
          'Saldo Awal Periode',
          '',
          '',
          '',
          '',
          '-',
          '-',
          formatRupiah(book.saldoAwalWajib),
          formatRupiah(book.saldoAwalReguler),
          formatRupiah(book.saldoAwalTotal),
        ],
        ...book.entries.map((e) => [
          String(e.no),
          formatDateTimeWIB(e.tanggal).replace(' WIB', ''),
          e.noTransaksi,
          e.jenisTransaksi === 'SETORAN' ? 'Setoran' : e.jenisTransaksi === 'PENARIKAN' ? 'Penarikan' : 'Penyesuaian',
          e.jenisTabungan === 'WAJIB' ? 'Wajib' : 'Reguler',
          e.keterangan,
          e.setoran > 0 ? formatRupiah(e.setoran) : '-',
          e.penarikan > 0 ? formatRupiah(e.penarikan) : '-',
          formatRupiah(e.saldoWajib),
          formatRupiah(e.saldoReguler),
          formatRupiah(e.totalSaldo),
        ]),
      ];

      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX, bottom: 14 },
        showHead: 'everyPage',
        rowPageBreak: 'avoid',
        theme: 'grid',
        styles: {
          fontSize: 7.2,
          cellPadding: 1.8,
          lineColor: [203, 213, 225],
          lineWidth: 0.15,
          textColor: [15, 23, 42],
        },
        headStyles: {
          fillColor: [18, 59, 117],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 7.2,
          halign: 'center',
        },
        head: [[
          'No.',
          'Tanggal & Waktu',
          'No. Bukti',
          'Jenis Transaksi',
          'Tabungan',
          'Keterangan',
          'Setoran',
          'Penarikan',
          'Saldo Wajib',
          'Saldo Reguler',
          'Total Saldo',
        ]],
        body: bodyRows,
        foot: [[
          '',
          '',
          '',
          '',
          '',
          'TOTAL PERIODE & SALDO AKHIR',
          formatRupiah(book.totalSetoran),
          formatRupiah(book.totalPenarikan),
          formatRupiah(book.saldoAkhirWajib),
          formatRupiah(book.saldoAkhirReguler),
          formatRupiah(book.saldoAkhirTotal),
        ]],
        footStyles: {
          fillColor: [238, 244, 252],
          textColor: [18, 59, 117],
          fontStyle: 'bold',
          fontSize: 7.2,
          halign: 'right',
        },
        columnStyles: {
          0: { halign: 'center', cellWidth: 8 },
          1: { cellWidth: 27 },
          2: { cellWidth: 29 },
          3: { halign: 'center', cellWidth: 20 },
          4: { halign: 'center', cellWidth: 16 },
          5: { cellWidth: 'auto' },
          6: { halign: 'right', cellWidth: 24 },
          7: { halign: 'right', cellWidth: 24 },
          8: { halign: 'right', cellWidth: 25 },
          9: { halign: 'right', cellWidth: 25 },
          10: { halign: 'right', cellWidth: 26, fontStyle: 'bold' },
        },
        didParseCell(hookData) {
          if (hookData.section === 'body' && hookData.row.index === 0) {
            hookData.cell.styles.fillColor = [254, 249, 195];
            hookData.cell.styles.fontStyle = 'bold';
            hookData.cell.styles.textColor = [18, 59, 117];
          }
          if (hookData.section === 'head') {
            if (hookData.column.index === 8) hookData.cell.styles.fillColor = [23, 105, 232];
            if (hookData.column.index === 9) hookData.cell.styles.fillColor = [15, 118, 110];
            if (hookData.column.index === 10) hookData.cell.styles.fillColor = [13, 43, 87];
          }
        },
      });

      const lastY =
        ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 5;
      drawSummaryAndSignaturesPdf(doc, lastY, sekolah, {
        saldoAwalTotal: book.saldoAwalTotal,
        totalSetoran: book.totalSetoran,
        totalPenarikan: book.totalPenarikan,
        saldoAkhirWajib: book.saldoAkhirWajib,
        saldoAkhirReguler: book.saldoAkhirReguler,
        saldoAkhirTotal: book.saldoAkhirTotal,
      });
    });
  } else {
    let y = drawPassbookHeaderPdf(
      doc,
      sekolah,
      logoDataUrl,
      data.judulLaporan,
      `${data.kelasFilterLabel} · ${data.periodeLabel}`
    );

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 14 },
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      theme: 'grid',
      styles: {
        fontSize: 7.5,
        cellPadding: 2,
        lineColor: [203, 213, 225],
        lineWidth: 0.15,
      },
      headStyles: { fillColor: [18, 59, 117], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
      head: [['No.', 'NIS', 'Nama Lengkap Siswa', 'Kelas', 'Saldo Awal', 'Setoran', 'Penarikan', 'Saldo Wajib', 'Saldo Reguler', 'Total Saldo']],
      body: data.rekapPerSiswa.map((s, idx) => {
        const setoran =
          data.jenisTabunganFilter === 'WAJIB'
            ? s.totalSetoranWajib
            : data.jenisTabunganFilter === 'REGULER'
              ? s.totalSetoranReguler
              : s.totalSetoranWajib + s.totalSetoranReguler;
        const penarikan =
          data.jenisTabunganFilter === 'WAJIB'
            ? s.totalPenarikanWajib
            : data.jenisTabunganFilter === 'REGULER'
              ? s.totalPenarikanReguler
              : s.totalPenarikanWajib + s.totalPenarikanReguler;
        return [
          String(idx + 1),
          s.nis,
          s.namaLengkap,
          s.namaKelas,
          formatRupiah(s.saldoAwalTotal),
          formatRupiah(setoran),
          formatRupiah(penarikan),
          formatRupiah(s.saldoAkhirWajib),
          formatRupiah(s.saldoAkhirReguler),
          formatRupiah(s.saldoAkhirTotal),
        ];
      }),
      foot: [[
        '',
        '',
        'JUMLAH KESELURUHAN',
        '',
        formatRupiah(data.ringkasan.saldoAwalTotal),
        formatRupiah(data.ringkasan.totalSetoran),
        formatRupiah(data.ringkasan.totalPenarikan),
        formatRupiah(data.ringkasan.saldoAkhirWajib),
        formatRupiah(data.ringkasan.saldoAkhirReguler),
        formatRupiah(data.ringkasan.saldoAkhirTotal),
      ]],
      footStyles: { fillColor: [238, 244, 252], textColor: [18, 59, 117], fontStyle: 'bold', halign: 'right' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 9 },
        3: { halign: 'center', cellWidth: 16 },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right', fontStyle: 'bold' },
      },
    });

    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 5;
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 14 },
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      theme: 'grid',
      styles: { fontSize: 6.8, cellPadding: 1.6, lineColor: [203, 213, 225], lineWidth: 0.15 },
      headStyles: { fillColor: [18, 59, 117], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
      head: [['No.', 'Tanggal & Waktu', 'No. Bukti', 'Siswa', 'Jenis', 'Tabungan', 'Keterangan', 'Setoran', 'Penarikan', 'Saldo Wajib', 'Saldo Reguler', 'Total Saldo']],
      body: [
        [
          '-',
          `Saldo Awal (${formatDDMMYYYY(data.tanggalMulai)})`,
          '',
          '',
          '',
          '',
          '',
          '-',
          '-',
          formatRupiah(data.ringkasan.saldoAwalWajib),
          formatRupiah(data.ringkasan.saldoAwalReguler),
          formatRupiah(data.ringkasan.saldoAwalTotal),
        ],
        ...data.combinedEntries.map((e) => [
          String(e.no),
          formatDateTimeWIB(e.tanggal).replace(' WIB', ''),
          e.noTransaksi,
          `${e.namaSiswa} (${e.kelas})`,
          e.jenisTransaksi === 'SETORAN' ? 'Setoran' : e.jenisTransaksi === 'PENARIKAN' ? 'Penarikan' : 'Penyesuaian',
          e.jenisTabungan === 'WAJIB' ? 'Wajib' : 'Reguler',
          e.keterangan,
          e.setoran > 0 ? formatRupiah(e.setoran) : '-',
          e.penarikan > 0 ? formatRupiah(e.penarikan) : '-',
          formatRupiah(e.saldoWajib),
          formatRupiah(e.saldoReguler),
          formatRupiah(e.totalSaldo),
        ]),
      ],
      columnStyles: {
        0: { halign: 'center', cellWidth: 7 },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right' },
        10: { halign: 'right' },
        11: { halign: 'right', fontStyle: 'bold' },
      },
      didParseCell(hookData) {
        if (hookData.section === 'body' && hookData.row.index === 0) {
          hookData.cell.styles.fillColor = [254, 249, 195];
          hookData.cell.styles.fontStyle = 'bold';
          hookData.cell.styles.textColor = [18, 59, 117];
        }
      },
    });

    const lastY =
      ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 5;
    drawSummaryAndSignaturesPdf(doc, lastY, sekolah, {
      saldoAwalTotal: data.ringkasan.saldoAwalTotal,
      totalSetoran: data.ringkasan.totalSetoran,
      totalPenarikan: data.ringkasan.totalPenarikan,
      saldoAkhirWajib: data.ringkasan.saldoAkhirWajib,
      saldoAkhirReguler: data.ringkasan.saldoAkhirReguler,
      saldoAkhirTotal: data.ringkasan.saldoAkhirTotal,
    });
  }

  // Add Footer + Page X of Y on every page
  const totalPages = doc.getNumberOfPages();
  const printStamp = formatDateTimeWIB(new Date());
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 11.5, pageWidth - marginX, pageHeight - 11.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(`${sekolah.namaSekolah} · SITAB (Buku Rekening Tabungan Siswa)`, marginX, pageHeight - 7.8);
    doc.text(`Dicetak: ${printStamp}`, pageWidth / 2, pageHeight - 7.8, { align: 'center' });
    doc.text(`Halaman ${i} dari ${totalPages}`, pageWidth - marginX, pageHeight - 7.8, { align: 'right' });
    doc.setFontSize(6.6);
    doc.setTextColor(120, 130, 145);
    doc.text('Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k', pageWidth / 2, pageHeight - 4, { align: 'center' });
  }

  const targetSlug =
    data.mode === 'PER_SISWA' && data.books[0]
      ? `BUKU_TABUNGAN_${data.books[0].siswa.nis}`
      : `LAPORAN_${data.mode}`;
  doc.save(`${targetSlug}_${data.tanggalMulai === '2000-01-01' ? 'SEMUA' : data.tanggalMulai}.pdf`);
}
