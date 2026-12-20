import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { PembayaranSppRecord, SppReportResult } from '../../shared/types.ts';
import {
  formatDateTimeWIB,
  formatDDMMYYYY,
  formatRupiah,
  resolvePrintSignatureDate,
} from './format.ts';

export interface SppSchoolInfo {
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

export async function downloadSppReceiptPdf(
  payment: PembayaranSppRecord,
  sisaTunggakanTotal: number,
  sekolah: SppSchoolInfo,
  mode: 'THERMAL' | 'A4' = 'THERMAL'
): Promise<void> {
  const isThermal = mode === 'THERMAL';
  const extraHeight = Math.max(0, payment.items.length - 2) * (isThermal ? 7 : 6);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: isThermal ? [80, 185 + extraHeight] : 'a4',
  });

  const logoDataUrl = await loadImageAsDataUrl(sekolah.logoUrl);
  const width = doc.internal.pageSize.getWidth();
  const pad = isThermal ? 6 : 18;
  let y = isThermal ? 8 : 16;

  if (logoDataUrl) {
    try {
      const fmt = logoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      const logoSize = isThermal ? 12 : 16;
      if (isThermal) {
        doc.addImage(logoDataUrl, fmt, (width - logoSize) / 2, y, logoSize, logoSize, undefined, 'FAST');
        y += logoSize + 3;
      } else {
        doc.addImage(logoDataUrl, fmt, pad, y, logoSize, logoSize, undefined, 'FAST');
      }
    } catch {
      // skip broken logo safely
    }
  }

  if (isThermal) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(18, 59, 117);
    doc.text(sekolah.namaSekolah.toUpperCase(), width / 2, y, { align: 'center', maxWidth: width - pad * 2 });
    y += 4.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(`${sekolah.alamatSekolah}${sekolah.kota ? `, ${sekolah.kota}` : ''}`, width / 2, y, {
      align: 'center',
      maxWidth: width - pad * 2,
    });
    y += 4.5;
    if (sekolah.noTelepon) {
      doc.text(`Telp: ${sekolah.noTelepon}`, width / 2, y, { align: 'center' });
      y += 3.5;
    }
  } else {
    const textX = logoDataUrl ? pad + 20 : pad;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(23, 105, 232);
    doc.text('SITAB · MODUL PEMBAYARAN SPP', textX, y + 4);
    doc.setFontSize(14);
    doc.setTextColor(18, 59, 117);
    doc.text(sekolah.namaSekolah.toUpperCase(), textX, y + 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `${sekolah.alamatSekolah}${sekolah.kota ? `, ${sekolah.kota}` : ''}${sekolah.noTelepon ? ` · Telp: ${sekolah.noTelepon}` : ''}`,
      textX,
      y + 15,
      { maxWidth: width - textX - pad }
    );
    y += 20;
  }

  // Navy + Gold accent rule
  doc.setDrawColor(18, 59, 117);
  doc.setLineWidth(isThermal ? 0.5 : 0.8);
  doc.line(pad, y, width - pad, y);
  doc.setDrawColor(245, 184, 46);
  doc.setLineWidth(isThermal ? 0.4 : 0.7);
  doc.line(pad, y + 1, width - pad, y + 1);
  y += isThermal ? 6 : 9;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isThermal ? 9 : 13);
  doc.setTextColor(18, 59, 117);
  doc.text('BUKTI PEMBAYARAN SPP', width / 2, y, { align: 'center' });
  y += isThermal ? 4 : 5.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isThermal ? 7.2 : 9);
  if (payment.status === 'DIBATALKAN') {
    doc.setTextColor(185, 28, 28);
    doc.text('STATUS: DIBATALKAN (TIDAK SAH)', width / 2, y, { align: 'center' });
  } else {
    doc.setTextColor(4, 120, 87);
    doc.text('STATUS: LUNAS / TERVERIFIKASI', width / 2, y, { align: 'center' });
  }
  y += isThermal ? 5 : 8;

  const infoRows: Array<[string, string]> = [
    ['No. Bukti', payment.noBukti],
    ['Tanggal Transaksi', formatDateTimeWIB(payment.tanggal)],
    ['Nama Siswa', payment.namaSiswa],
    ['NIS', payment.nis],
    ['Kelas', payment.kelas],
    ['Metode Pembayaran', payment.metode === 'TRANSFER' ? 'Transfer Bank' : 'Tunai'],
    ['Petugas / Bendahara', payment.namaPetugas],
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: pad, right: pad },
    theme: 'plain',
    styles: {
      fontSize: isThermal ? 7.2 : 9.5,
      cellPadding: isThermal ? 1.2 : 2.3,
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.1,
    },
    columnStyles: {
      0: { textColor: [71, 85, 105], cellWidth: isThermal ? 25 : 52 },
      1: { halign: 'right', fontStyle: 'bold' },
    },
    body: infoRows,
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + (isThermal ? 3 : 5);

  // Payment item breakdown
  autoTable(doc, {
    startY: y,
    margin: { left: pad, right: pad },
    theme: 'grid',
    headStyles: {
      fillColor: [18, 59, 117],
      textColor: [255, 255, 255],
      fontSize: isThermal ? 6.8 : 8.5,
      halign: 'center',
    },
    styles: {
      fontSize: isThermal ? 6.8 : 8.8,
      cellPadding: isThermal ? 1.4 : 2.4,
      lineColor: [203, 213, 225],
      lineWidth: 0.15,
    },
    head: [['Bulan SPP', 'Dibayar', 'Sisa']],
    body: payment.items.map((it) => [
      it.bulanLabel,
      formatRupiah(it.nominal),
      formatRupiah(it.sisaSesudah),
    ]),
    columnStyles: {
      1: { halign: 'right', fontStyle: 'bold' },
      2: { halign: 'right' },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 20) + (isThermal ? 3 : 5);

  const summaryRows: Array<[string, string]> = [
    ['Total Pembayaran', formatRupiah(payment.totalNominal)],
    ['Total Sisa Tunggakan', formatRupiah(sisaTunggakanTotal)],
  ];
  if (payment.keterangan) summaryRows.push(['Keterangan', payment.keterangan]);
  if (payment.status === 'DIBATALKAN' && payment.cancelReason) {
    summaryRows.push(['Alasan Pembatalan', payment.cancelReason]);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: pad, right: pad },
    theme: 'plain',
    styles: {
      fontSize: isThermal ? 7.8 : 10,
      cellPadding: isThermal ? 1.4 : 2.5,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { textColor: [71, 85, 105], cellWidth: isThermal ? 30 : 58 },
      1: { halign: 'right', fontStyle: 'bold' },
    },
    body: summaryRows,
    didParseCell(hook) {
      if (hook.row.index === 0) {
        hook.cell.styles.fillColor = [239, 246, 255];
        hook.cell.styles.textColor = [18, 59, 117];
        hook.cell.styles.fontStyle = 'bold';
      }
    },
  });

  let finalY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 20) + (isThermal ? 6 : 12);

  if (!isThermal) {
    const sig = resolvePrintSignatureDate(sekolah);
    const sigX = width - pad - 35;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`${sig.combined}`, sigX, finalY, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(18, 59, 117);
    doc.text('Bendahara', sigX, finalY + 5, { align: 'center' });
    doc.setTextColor(15, 23, 42);
    doc.text(payment.namaPetugas || sekolah.namaBendahara || '_____________________', sigX, finalY + 24, {
      align: 'center',
    });
    doc.setDrawColor(148, 163, 184);
    doc.line(sigX - 28, finalY + 25.5, sigX + 28, finalY + 25.5);
    finalY += 34;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setLineDashPattern([1, 1], 0);
  doc.line(pad, finalY, width - pad, finalY);
  doc.setLineDashPattern([], 0);

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(isThermal ? 6.8 : 8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Bukti sah pembayaran SPP. Tidak mengubah saldo tabungan siswa.', width / 2, finalY + 4.5, {
    align: 'center',
    maxWidth: width - pad * 2,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isThermal ? 6.2 : 7.5);
  doc.setTextColor(148, 163, 184);
  doc.text(`Dicetak via SITAB · ${formatDateTimeWIB(new Date())}`, width / 2, finalY + 9, {
    align: 'center',
  });
  doc.setFontSize(isThermal ? 5.8 : 7);
  doc.text('Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k', width / 2, finalY + (isThermal ? 13.5 : 14), {
    align: 'center',
  });

  doc.save(`STRUK_${payment.noBukti}_${mode}.pdf`);
}

export async function downloadSppReportPdf(
  report: SppReportResult,
  sekolah: SppSchoolInfo
): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const logoDataUrl = await loadImageAsDataUrl(sekolah.logoUrl);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  let textX = marginX;

  if (logoDataUrl) {
    try {
      const fmt = logoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(logoDataUrl, fmt, marginX, 8, 15, 15, undefined, 'FAST');
      textX = marginX + 19;
    } catch {
      textX = marginX;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(23, 105, 232);
  doc.text('SITAB · MODUL ADMINISTRASI & PEMBAYARAN SPP', textX, 11.5);
  doc.setFontSize(13);
  doc.setTextColor(18, 59, 117);
  doc.text(sekolah.namaSekolah.toUpperCase(), textX, 16.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${sekolah.alamatSekolah}${sekolah.kota ? `, ${sekolah.kota}` : ''}`,
    textX,
    21,
    { maxWidth: 155 }
  );

  doc.setFillColor(18, 59, 117);
  const titleBadge = report.judulLaporan.toUpperCase();
  const badgeW = Math.max(70, doc.getTextWidth(titleBadge) + 16);
  doc.roundedRect(pageWidth - marginX - badgeW, 9, badgeW, 8, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text(titleBadge, pageWidth - marginX - badgeW / 2, 14.3, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${report.periodeLabel} (${formatDDMMYYYY(report.tanggalMulai)} – ${formatDDMMYYYY(report.tanggalSelesai)})`,
    pageWidth - marginX,
    21,
    { align: 'right' }
  );

  doc.setDrawColor(18, 59, 117);
  doc.setLineWidth(0.9);
  doc.line(marginX, 25, pageWidth - marginX, 25);
  doc.setDrawColor(245, 184, 46);
  doc.setLineWidth(0.9);
  doc.line(marginX, 26.3, pageWidth - marginX, 26.3);

  let y = 30;

  // Summary strip
  const r = report.ringkasan;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(marginX, y, contentWidth, 13, 1.5, 1.5, 'FD');
  const kpis: Array<[string, string, [number, number, number]]> = [
    ['Total Penerimaan SPP', formatRupiah(r.totalPenerimaan), [4, 120, 87]],
    ['Tunai / Transfer', `${formatRupiah(r.totalTunai)} / ${formatRupiah(r.totalTransfer)}`, [18, 59, 117]],
    ['Total Tagihan', formatRupiah(r.totalTagihan), [30, 41, 59]],
    ['Total Tunggakan', formatRupiah(r.totalTunggakan), [185, 28, 28]],
    ['Siswa Tertunggak', `${r.jumlahSiswaTertunggak} siswa`, [180, 83, 9]],
  ];
  const cellW = contentWidth / kpis.length;
  kpis.forEach(([label, val, rgb], i) => {
    const cx = marginX + i * cellW + 3.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(100, 116, 139);
    doc.text(label, cx, y + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    doc.text(val, cx, y + 9.8, { maxWidth: cellW - 5 });
  });
  y += 17;

  if (report.tipe === 'TUNGGAKAN') {
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 14 },
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      theme: 'grid',
      headStyles: { fillColor: [18, 59, 117], textColor: [255, 255, 255], fontSize: 7.4, halign: 'center' },
      styles: { fontSize: 7.2, cellPadding: 1.8, lineColor: [203, 213, 225], lineWidth: 0.15 },
      head: [['No.', 'NIS', 'Nama Siswa', 'Kelas', 'Bln Tertunggak', 'Total Tagihan', 'Total Dibayar', 'Total Tunggakan', 'Status']],
      body: report.rekapTunggakanSiswa.map((row, idx) => [
        String(idx + 1),
        row.nis,
        row.namaSiswa,
        row.kelas,
        `${row.jumlahBulanTertunggak} bln`,
        formatRupiah(row.totalTagihan),
        formatRupiah(row.totalDibayar),
        formatRupiah(row.totalTunggakan),
        row.statusPenyelesaian === 'LUNAS' ? 'LUNAS' : 'BELUM LUNAS',
      ]),
      columnStyles: {
        0: { halign: 'center', cellWidth: 8 },
        4: { halign: 'center', cellWidth: 22 },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right', fontStyle: 'bold' },
        8: { halign: 'center', cellWidth: 24 },
      },
    });
  } else if (report.tipe === 'PER_KELAS') {
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 14 },
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      theme: 'grid',
      headStyles: { fillColor: [18, 59, 117], textColor: [255, 255, 255], fontSize: 7.5, halign: 'center' },
      styles: { fontSize: 7.5, cellPadding: 2, lineColor: [203, 213, 225], lineWidth: 0.15 },
      head: [['No.', 'Kelas', 'Jml Siswa', 'Siswa Tertunggak', 'Total Tagihan', 'Total Penerimaan', 'Total Tunggakan', '% Lunas']],
      body: report.rekapPerKelas.map((c, idx) => [
        String(idx + 1),
        c.namaKelas,
        String(c.jumlahSiswa),
        String(c.siswaTertunggak),
        formatRupiah(c.totalTagihan),
        formatRupiah(c.totalPenerimaan),
        formatRupiah(c.totalTunggakan),
        `${c.persentaseLunas}%`,
      ]),
      columnStyles: {
        0: { halign: 'center', cellWidth: 9 },
        2: { halign: 'center' },
        3: { halign: 'center' },
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right', fontStyle: 'bold' },
        7: { halign: 'right' },
      },
    });
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 14 },
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      theme: 'grid',
      headStyles: { fillColor: [18, 59, 117], textColor: [255, 255, 255], fontSize: 7.2, halign: 'center' },
      styles: { fontSize: 7, cellPadding: 1.7, lineColor: [203, 213, 225], lineWidth: 0.15 },
      head: [['No.', 'No. Bukti', 'Tanggal', 'NIS', 'Nama Siswa', 'Kelas', 'Bulan Dibayar', 'Metode', 'Nominal', 'Petugas', 'Status']],
      body: report.pembayaran.map((p, idx) => [
        String(idx + 1),
        p.noBukti,
        formatDDMMYYYY(p.tanggalKey),
        p.nis,
        p.namaSiswa,
        p.kelas,
        p.items.map((it) => it.bulanLabel).join(', '),
        p.metode,
        formatRupiah(p.totalNominal),
        p.namaPetugas,
        p.status,
      ]),
      columnStyles: {
        0: { halign: 'center', cellWidth: 7 },
        8: { halign: 'right', fontStyle: 'bold' },
        10: { halign: 'center', cellWidth: 20 },
      },
    });
  }

  let endY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 10;
  if (endY + 34 > pageHeight - 12) {
    doc.addPage();
    endY = 18;
  }

  const sig = resolvePrintSignatureDate(sekolah);
  const leftCenter = marginX + contentWidth * 0.25;
  const rightCenter = marginX + contentWidth * 0.75;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  doc.text('Mengetahui,', leftCenter, endY, { align: 'center' });
  doc.text(`${sig.combined},`, rightCenter, endY, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(18, 59, 117);
  doc.text('Kepala Madrasah', leftCenter, endY + 4.5, { align: 'center' });
  doc.text('Bendahara', rightCenter, endY + 4.5, { align: 'center' });

  const nameY = endY + 22;
  doc.setTextColor(15, 23, 42);
  doc.text(sekolah.namaKepalaSekolah?.trim() || '___________________________', leftCenter, nameY, { align: 'center' });
  doc.text(sekolah.namaBendahara?.trim() || '___________________________', rightCenter, nameY, { align: 'center' });
  doc.setDrawColor(148, 163, 184);
  doc.line(leftCenter - 30, nameY + 1, leftCenter + 30, nameY + 1);
  doc.line(rightCenter - 30, nameY + 1, rightCenter + 30, nameY + 1);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  if (sekolah.nipKepalaSekolah) {
    doc.text(`NIP. ${sekolah.nipKepalaSekolah}`, leftCenter, nameY + 4.8, { align: 'center' });
  }
  doc.text('Pengelola Pembayaran SPP', rightCenter, nameY + 4.8, { align: 'center' });

  const totalPages = doc.getNumberOfPages();
  const stamp = formatDateTimeWIB(new Date());
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 11.5, pageWidth - marginX, pageHeight - 11.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(`${sekolah.namaSekolah} · SITAB (Laporan Pembayaran SPP)`, marginX, pageHeight - 7.8);
    doc.text(`Dicetak: ${stamp}`, pageWidth / 2, pageHeight - 7.8, { align: 'center' });
    doc.text(`Halaman ${i} dari ${totalPages}`, pageWidth - marginX, pageHeight - 7.8, { align: 'right' });
    doc.setFontSize(6.6);
    doc.setTextColor(120, 130, 145);
    doc.text('Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k', pageWidth / 2, pageHeight - 4, { align: 'center' });
  }

  doc.save(`LAPORAN_SPP_${report.tipe}_${report.tanggalMulai}.pdf`);
}
