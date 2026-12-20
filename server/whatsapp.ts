import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response, NextFunction } from 'express';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  DatabaseSchema,
  SharedReportPdfRecord,
  StudentWithBalance,
  UserRecord,
  UserRole,
  WhatsappDeliveryLogRecord,
  WhatsappDeliveryMethod,
  WhatsappDeliveryStatus,
  WhatsappReportType,
  WhatsappTargetScope,
} from '../shared/types.ts';
import { loadDatabase, saveDatabase } from './db.ts';
import { appendAuditLog, enrichStudentsWithBalances } from './ledger.ts';
import { ledgerLock } from './lock.ts';
import { generatePassbookReport } from './reports.ts';
import {
  formatJakartaDDMMYYYY,
  formatJakartaDateTime,
  formatRupiah,
  generateId,
  getIndonesianMonthName,
  getMonthRange,
  sanitizeText,
} from './utils.ts';

interface AuthedRequest extends Request {
  user?: UserRecord;
}

export interface WhatsappRouteDeps {
  requireAuth: (req: AuthedRequest, res: Response, next: NextFunction) => void;
  requireRoles: (...roles: UserRole[]) => (req: AuthedRequest, res: Response, next: NextFunction) => void;
}

const REPORTS_ROOT = path.resolve(process.cwd(), 'data', 'reports', 'SITAB_DATABASE', 'LAPORAN', 'BULANAN');
const SHARE_LINK_TTL_DAYS = 30;

const VALID_REPORT_TYPES: WhatsappReportType[] = [
  'TABUNGAN_WAJIB',
  'TABUNGAN_REGULER',
  'PEMBAYARAN_SPP',
  'LAPORAN_KESELURUHAN',
];

const REPORT_TYPE_LABEL: Record<WhatsappReportType, string> = {
  TABUNGAN_WAJIB: 'Laporan Tabungan Wajib',
  TABUNGAN_REGULER: 'Laporan Tabungan Reguler',
  PEMBAYARAN_SPP: 'Laporan Pembayaran SPP',
  LAPORAN_KESELURUHAN: 'Laporan Keseluruhan Siswa',
};

function getSubfolderForType(type: WhatsappReportType): string {
  switch (type) {
    case 'TABUNGAN_WAJIB':
      return 'TABUNGAN_WAJIB';
    case 'TABUNGAN_REGULER':
      return 'TABUNGAN_REGULER';
    case 'PEMBAYARAN_SPP':
      return 'PEMBAYARAN_SPP';
    default:
      return 'LAPORAN_KESELURUHAN';
  }
}

function resolveConfinedReportFilePath(folderType: WhatsappReportType, fileName: string): string {
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const dirPath = path.resolve(REPORTS_ROOT, getSubfolderForType(folderType));
  if (!dirPath.startsWith(REPORTS_ROOT + path.sep)) {
    throw new Error('Path folder laporan tidak valid.');
  }
  const fullPath = path.resolve(dirPath, safeName);
  if (!fullPath.startsWith(dirPath + path.sep)) {
    throw new Error('Path file laporan tidak valid.');
  }
  return fullPath;
}

function ensureDir(dirPath: string): void {
  if (!dirPath.startsWith(REPORTS_ROOT)) {
    throw new Error('Akses folder laporan di luar batas yang diizinkan.');
  }
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function hashShareToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function normalizeWhatsappNumber(raw: string | undefined | null): {
  normalized: string;
  valid: boolean;
  error?: string;
} {
  const input = String(raw ?? '').trim();
  if (!input || input === '-') {
    return { normalized: '', valid: false, error: 'Nomor WhatsApp orang tua kosong.' };
  }
  let digits = input.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) {
    digits = digits.slice(1);
  }
  digits = digits.replace(/\D/g, '');
  if (!digits) {
    return { normalized: input, valid: false, error: 'Nomor WhatsApp tidak mengandung angka.' };
  }
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  } else if (digits.startsWith('8')) {
    digits = '62' + digits;
  }
  if (!/^628\d{7,12}$/.test(digits) && !/^\d{10,15}$/.test(digits)) {
    return {
      normalized: digits,
      valid: false,
      error: `Format nomor WhatsApp "${input}" tidak valid (gunakan 08xx atau 628xx).`,
    };
  }
  return { normalized: digits, valid: true };
}

function getBaseUrl(req: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && /^https?:\/\//i.test(envUrl) && !envUrl.includes('MY_APP_URL')) {
    return envUrl.replace(/\/+$/, '');
  }
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const safeProto = protoHeader === 'http' ? 'http' : 'https';
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  return `${safeProto}://${hostHeader}`.replace(/\/+$/, '');
}

function getCloudApiConfig(): {
  configured: boolean;
  token: string;
  phoneNumberId: string;
  apiVersion: string;
  templateName: string | null;
  templateLang: string;
} {
  const token = (process.env.WHATSAPP_CLOUD_API_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const apiVersionRaw = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
  const apiVersion = /^v\d+\.\d+$/.test(apiVersionRaw) ? apiVersionRaw : 'v21.0';
  const templateName = (process.env.WHATSAPP_TEMPLATE_NAME || '').trim() || null;
  const templateLang = (process.env.WHATSAPP_TEMPLATE_LANG || 'id').trim() || 'id';
  return {
    configured: Boolean(token && phoneNumberId),
    token,
    phoneNumberId,
    apiVersion,
    templateName,
    templateLang,
  };
}

function computeStudentPeriodSppStatus(db: DatabaseSchema, idSiswa: string, periodeKey: string): {
  statusLabel: string;
  totalTagihan: number;
  totalDibayar: number;
  sisaTunggakan: number;
  bills: Array<{
    bulanLabel: string;
    periodeKey: string;
    nominalTagihan: number;
    totalDibayar: number;
    sisaTagihan: number;
    status: string;
  }>;
  payments: Array<{
    noBukti: string;
    tanggalKey: string;
    totalNominal: number;
    metode: string;
    keterangan: string;
  }>;
} {
  const allBills = (db.tagihanSpp ?? []).filter((b) => b.idSiswa === idSiswa && b.aktif !== false);
  const periodBills = allBills.filter((b) => b.periodeKey === periodeKey);
  const allPayments = (db.pembayaranSpp ?? []).filter(
    (p) => p.idSiswa === idSiswa && p.status === 'BERHASIL'
  );
  const periodPayments = allPayments.filter(
    (p) => p.tanggalKey.startsWith(periodeKey) || p.items.some((i) => i.periodeKey === periodeKey)
  );

  const totalTagihanAll = periodBills.reduce((s, b) => s + b.nominalTagihan, 0);
  const totalDibayarPeriod = periodBills.reduce((s, b) => s + b.totalDibayar, 0);
  const sisaPeriod = periodBills.reduce((s, b) => s + b.sisaTagihan, 0);
  const totalArrearsAll = allBills.reduce((s, b) => s + Math.max(0, b.sisaTagihan), 0);

  let statusLabel = 'Belum ada tagihan bulan ini';
  if (periodBills.length > 0) {
    if (periodBills.every((b) => b.status === 'DIBEBASKAN')) {
      statusLabel = 'DIBEBASKAN';
    } else if (periodBills.every((b) => b.status === 'LUNAS' || b.status === 'DIBEBASKAN')) {
      statusLabel = 'LUNAS';
    } else if (periodBills.some((b) => b.status === 'CICILAN' || b.totalDibayar > 0)) {
      statusLabel = `CICILAN (Sisa ${formatRupiah(sisaPeriod)})`;
    } else {
      statusLabel = `BELUM BAYAR (${formatRupiah(sisaPeriod)})`;
    }
  } else if (totalArrearsAll > 0) {
    statusLabel = `Tunggakan periode lain: ${formatRupiah(totalArrearsAll)}`;
  }

  return {
    statusLabel,
    totalTagihan: totalTagihanAll,
    totalDibayar: totalDibayarPeriod,
    sisaTunggakan: totalArrearsAll,
    bills: (periodBills.length > 0 ? periodBills : allBills.slice(-6)).map((b) => ({
      bulanLabel: b.bulanLabel,
      periodeKey: b.periodeKey,
      nominalTagihan: b.nominalTagihan,
      totalDibayar: b.totalDibayar,
      sisaTagihan: b.sisaTagihan,
      status: b.status,
    })),
    payments: periodPayments.map((p) => ({
      noBukti: p.noBukti,
      tanggalKey: p.tanggalKey,
      totalNominal: p.totalNominal,
      metode: p.metode,
      keterangan: p.keterangan,
    })),
  };
}

export function buildWhatsappMessage(params: {
  studentName: string;
  periodeLabel: string;
  reportType: WhatsappReportType;
  saldoWajib: number;
  saldoReguler: number;
  totalSaldo: number;
  statusSpp: string;
  shareUrl: string;
  schoolName: string;
}): string {
  const summaryLines: string[] = [];
  if (params.reportType === 'TABUNGAN_WAJIB') {
    summaryLines.push(`- Tabungan Wajib: ${formatRupiah(params.saldoWajib)}`);
  } else if (params.reportType === 'TABUNGAN_REGULER') {
    summaryLines.push(`- Tabungan Reguler: ${formatRupiah(params.saldoReguler)}`);
  } else if (params.reportType === 'PEMBAYARAN_SPP') {
    summaryLines.push(`- Pembayaran SPP: ${params.statusSpp}`);
  } else {
    summaryLines.push(`- Tabungan Wajib: ${formatRupiah(params.saldoWajib)}`);
    summaryLines.push(`- Tabungan Reguler: ${formatRupiah(params.saldoReguler)}`);
    summaryLines.push(`- Total Saldo Tabungan: ${formatRupiah(params.totalSaldo)}`);
    summaryLines.push(`- Pembayaran SPP: ${params.statusSpp}`);
  }

  return [
    "Assalamu'alaikum Wr. Wb.",
    '',
    `Yth. Bapak/Ibu Orang Tua/Wali dari ${params.studentName}.`,
    '',
    `Berikut kami sampaikan ${REPORT_TYPE_LABEL[params.reportType].toLowerCase()} periode ${params.periodeLabel}.`,
    '',
    'Ringkasan:',
    ...summaryLines,
    '',
    'Silakan melihat laporan lengkap melalui tautan berikut:',
    '',
    params.shareUrl,
    '',
    'Catatan: Tautan ini bersifat pribadi dan berlaku selama 30 hari. Mohon tidak disebarluaskan.',
    '',
    'Terima kasih atas perhatian dan kerja samanya.',
    '',
    "Wassalamu'alaikum Wr. Wb.",
    '',
    'Bendahara',
    `${params.schoolName}.`,
  ].join('\n');
}

function generateStudentMonthlyPdfBuffer(params: {
  db: DatabaseSchema;
  student: StudentWithBalance;
  reportType: WhatsappReportType;
  bulan: number;
  tahun: number;
  periodeKey: string;
  periodeLabel: string;
  sppInfo: ReturnType<typeof computeStudentPeriodSppStatus>;
}): Buffer {
  const { db, student, reportType, periodeLabel, sppInfo } = params;
  const { start, end } = getMonthRange(params.tahun, params.bulan);
  const sch = db.pengaturan;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;

  // Header
  doc.setFillColor(18, 59, 117);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(245, 184, 46);
  doc.rect(0, 26, pageWidth, 1.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(219, 234, 254);
  doc.text('SITAB · SISTEM INFORMASI TABUNGAN SISWA', marginX, 8);

  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  doc.text(sch.namaSekolah.toUpperCase(), marginX, 14.5, { maxWidth: pageWidth - marginX * 2 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(226, 232, 240);
  doc.text(
    `${sch.alamatSekolah}${sch.kota ? `, ${sch.kota}` : ''}${sch.noTelepon ? ` · Telp: ${sch.noTelepon}` : ''}`,
    marginX,
    20,
    { maxWidth: pageWidth - marginX * 2 }
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(245, 184, 46);
  doc.text(REPORT_TYPE_LABEL[reportType].toUpperCase(), pageWidth - marginX, 14.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text(`Periode: ${periodeLabel}`, pageWidth - marginX, 20, { align: 'right' });

  let y = 34;

  // Identity Card
  doc.setFillColor(244, 248, 253);
  doc.setDrawColor(191, 219, 254);
  doc.roundedRect(marginX, y, pageWidth - marginX * 2, 22, 1.5, 1.5, 'FD');

  const drawMeta = (x: number, yy: number, label: string, val: string, bold = false) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`${label}:`, x, yy);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setTextColor(bold ? 18 : 15, bold ? 59 : 23, bold ? 117 : 42);
    doc.text(val, x + 28, yy, { maxWidth: 62 });
  };

  drawMeta(marginX + 4, y + 6, 'Nama Siswa', student.namaLengkap, true);
  drawMeta(marginX + 4, y + 12, 'NIS / NISN', `${student.nis} / ${student.nisn || '-'}`);
  drawMeta(marginX + 4, y + 18, 'Kelas', student.namaKelas);

  const col2X = pageWidth / 2 + 4;
  drawMeta(col2X, y + 6, 'Orang Tua/Wali', student.namaOrangTua || '-');
  drawMeta(col2X, y + 12, 'Periode Laporan', periodeLabel, true);
  drawMeta(col2X, y + 18, 'Dicetak Pada', formatJakartaDateTime(new Date()));

  y += 28;

  // Summary strip
  const summaryBoxes: Array<{ label: string; value: string; color: [number, number, number] }> = [];
  if (reportType === 'TABUNGAN_WAJIB' || reportType === 'LAPORAN_KESELURUHAN') {
    summaryBoxes.push({ label: 'Saldo Tabungan Wajib', value: formatRupiah(student.saldoWajib), color: [23, 105, 232] });
  }
  if (reportType === 'TABUNGAN_REGULER' || reportType === 'LAPORAN_KESELURUHAN') {
    summaryBoxes.push({ label: 'Saldo Tabungan Reguler', value: formatRupiah(student.saldoReguler), color: [15, 118, 110] });
  }
  if (reportType === 'LAPORAN_KESELURUHAN') {
    summaryBoxes.push({ label: 'Total Saldo Tabungan', value: formatRupiah(student.totalSaldo), color: [18, 59, 117] });
  }
  if (reportType === 'PEMBAYARAN_SPP' || reportType === 'LAPORAN_KESELURUHAN') {
    summaryBoxes.push({ label: 'Status SPP Bulan Ini', value: sppInfo.statusLabel, color: [180, 83, 9] });
  }

  const gap = 3;
  const boxW = (pageWidth - marginX * 2 - gap * (summaryBoxes.length - 1)) / summaryBoxes.length;
  summaryBoxes.forEach((box, idx) => {
    const bx = marginX + idx * (boxW + gap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(bx, y, boxW, 15, 1.5, 1.5, 'FD');
    doc.setFillColor(box.color[0], box.color[1], box.color[2]);
    doc.rect(bx, y, 2, 15, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(box.label, bx + 4.5, y + 5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(box.value.length > 20 ? 7.5 : 9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(box.value, bx + 4.5, y + 11.2, { maxWidth: boxW - 6.5 });
  });

  y += 22;

  // Savings Table
  if (reportType === 'TABUNGAN_WAJIB' || reportType === 'TABUNGAN_REGULER' || reportType === 'LAPORAN_KESELURUHAN') {
    const mode =
      reportType === 'TABUNGAN_WAJIB'
        ? 'REKAP_WAJIB'
        : reportType === 'TABUNGAN_REGULER'
        ? 'REKAP_REGULER'
        : 'PER_SISWA';
    const passbook = generatePassbookReport(db, {
      mode,
      tanggalMulai: start,
      tanggalSelesai: end,
      idSiswa: student.idSiswa,
    });
    const book = passbook.books[0];

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(18, 59, 117);
    doc.text('RIWAYAT TRANSAKSI TABUNGAN', marginX, y);
    y += 3;

    const rows: string[][] = [];
    if (book) {
      rows.push([
        '-',
        formatJakartaDDMMYYYY(start),
        '-',
        'SALDO AWAL',
        '-',
        `Saldo awal periode ${periodeLabel}`,
        '-',
        '-',
        formatRupiah(book.saldoAwalWajib),
        formatRupiah(book.saldoAwalReguler),
        formatRupiah(book.saldoAwalTotal),
      ]);
      for (const e of book.entries) {
        rows.push([
          String(e.no),
          formatJakartaDDMMYYYY(e.tanggalKey),
          e.noTransaksi,
          e.jenisTransaksi,
          e.jenisTabungan,
          e.keterangan,
          e.setoran > 0 ? formatRupiah(e.setoran) : '-',
          e.penarikan > 0 ? formatRupiah(e.penarikan) : '-',
          formatRupiah(e.saldoWajib),
          formatRupiah(e.saldoReguler),
          formatRupiah(e.totalSaldo),
        ]);
      }
      if (book.entries.length === 0) {
        rows.push([
          '-',
          '-',
          '-',
          '-',
          '-',
          'Tidak ada transaksi sah pada periode ini.',
          '-',
          '-',
          formatRupiah(book.saldoAkhirWajib),
          formatRupiah(book.saldoAkhirReguler),
          formatRupiah(book.saldoAkhirTotal),
        ]);
      }
      rows.push([
        '-',
        formatJakartaDDMMYYYY(end),
        '-',
        'SALDO AKHIR',
        '-',
        `Setoran ${formatRupiah(book.totalSetoran)} · Tarik ${formatRupiah(book.totalPenarikan)}`,
        formatRupiah(book.totalSetoran),
        formatRupiah(book.totalPenarikan),
        formatRupiah(book.saldoAkhirWajib),
        formatRupiah(book.saldoAkhirReguler),
        formatRupiah(book.saldoAkhirTotal),
      ]);
    }

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['No', 'Tanggal', 'No. Bukti', 'Jenis', 'Tab.', 'Keterangan', 'Setoran', 'Penarikan', 'S. Wajib', 'S. Reguler', 'Total']],
      body: rows,
      styles: { fontSize: 6.4, cellPadding: 1.5, textColor: [30, 41, 59] },
      headStyles: { fillColor: [18, 59, 117], textColor: 255, fontStyle: 'bold', halign: 'center' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 7 },
        1: { halign: 'center', cellWidth: 16 },
        2: { cellWidth: 24 },
        3: { halign: 'center', cellWidth: 15 },
        4: { halign: 'center', cellWidth: 12 },
        5: { cellWidth: 32 },
        6: { halign: 'right', cellWidth: 15 },
        7: { halign: 'right', cellWidth: 15 },
        8: { halign: 'right', cellWidth: 15 },
        9: { halign: 'right', cellWidth: 15 },
        10: { halign: 'right', cellWidth: 16 },
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    const afterTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30;
    y = afterTableY + 8;
  }

  // SPP Section
  if (reportType === 'PEMBAYARAN_SPP' || reportType === 'LAPORAN_KESELURUHAN') {
    if (y > pageHeight - 60) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(18, 59, 117);
    doc.text('STATUS & RIWAYAT PEMBAYARAN SPP', marginX, y);
    y += 3;

    const billRows = sppInfo.bills.length > 0
      ? sppInfo.bills.map((b, i) => [
          String(i + 1),
          b.bulanLabel,
          formatRupiah(b.nominalTagihan),
          formatRupiah(b.totalDibayar),
          formatRupiah(b.sisaTagihan),
          b.status.replace('_', ' '),
        ])
      : [['-', periodeLabel, '-', '-', '-', 'Belum ada tagihan SPP terdaftar']];

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['No', 'Bulan Tagihan', 'Nominal Tagihan', 'Total Dibayar', 'Sisa Tagihan', 'Status']],
      body: billRows,
      styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [23, 105, 232], textColor: 255, fontStyle: 'bold' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'center' },
      },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 25) + 6;

    if (sppInfo.payments.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        head: [['No. Bukti', 'Tanggal', 'Metode', 'Keterangan', 'Nominal']],
        body: sppInfo.payments.map((p) => [
          p.noBukti,
          formatJakartaDDMMYYYY(p.tanggalKey),
          p.metode,
          p.keterangan,
          formatRupiah(p.totalNominal),
        ]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold' },
        columnStyles: { 4: { halign: 'right' } },
      });
      y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20) + 6;
    }
  }

  // Signature block
  if (y > pageHeight - 45) {
    doc.addPage();
    y = 24;
  }
  const sigY = Math.max(y + 4, pageHeight - 44);
  const place = sch.tempatCetak || sch.kota || 'Surabaya';
  const dateLabel = formatJakartaDDMMYYYY(new Date());
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  doc.text(`${place}, ${dateLabel}`, pageWidth - marginX - 30, sigY, { align: 'center' });
  doc.text('Bendahara,', pageWidth - marginX - 30, sigY + 5, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.text(sch.namaBendahara || 'Bendahara Sekolah', pageWidth - marginX - 30, sigY + 21, { align: 'center' });

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 13, pageWidth - marginX, pageHeight - 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Dokumen ini bersifat rahasia dan ditujukan khusus kepada orang tua/wali siswa bersangkutan.',
      marginX,
      pageHeight - 9
    );
    doc.text(`${sch.namaSekolah} · SITAB · Hal. ${i}/${totalPages}`, pageWidth - marginX, pageHeight - 9, { align: 'right' });
    doc.setFontSize(6.8);
    doc.setTextColor(120, 130, 145);
    doc.text('Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k', pageWidth / 2, pageHeight - 4.8, { align: 'center' });
  }

  const arrayBuf = doc.output('arraybuffer');
  return Buffer.from(arrayBuf);
}

async function sendViaCloudApi(params: {
  cfg: ReturnType<typeof getCloudApiConfig>;
  toDigits: string;
  message: string;
  studentName: string;
  periodeLabel: string;
  shareUrl: string;
}): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const endpoint = `https://graph.facebook.com/${params.cfg.apiVersion}/${encodeURIComponent(params.cfg.phoneNumberId)}/messages`;
  const payload = params.cfg.templateName
    ? {
        messaging_product: 'whatsapp',
        to: params.toDigits,
        type: 'template',
        template: {
          name: params.cfg.templateName,
          language: { code: params.cfg.templateLang },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.studentName },
                { type: 'text', text: params.periodeLabel },
                { type: 'text', text: params.shareUrl },
              ],
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        to: params.toDigits,
        type: 'text',
        text: { preview_url: true, body: params.message },
      };

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };
    if (!resp.ok) {
      return {
        ok: false,
        error: data?.error?.message || `WhatsApp Cloud API mengembalikan status ${resp.status}.`,
      };
    }
    const msgId = data?.messages?.[0]?.id;
    return { ok: true, messageId: msgId };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal menghubungi WhatsApp Business Cloud API.',
    };
  }
}

export function registerWhatsappRoutes(app: Express, deps: WhatsappRouteDeps): void {
  const { requireAuth, requireRoles } = deps;

  // Config status endpoint (never returns API tokens)
  app.get('/api/whatsapp/config-status', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (_req, res) => {
    const cfg = getCloudApiConfig();
    res.json({
      cloudApiConfigured: cfg.configured,
      templateName: cfg.templateName,
      driveFolderRoot: 'SITAB_DATABASE/LAPORAN/BULANAN',
    });
  });

  // Delivery history dashboard
  app.get('/api/whatsapp/logs', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : 'ALL';
    const typeFilter = typeof req.query.jenisLaporan === 'string' ? req.query.jenisLaporan.toUpperCase() : 'ALL';
    const periodeFilter = typeof req.query.periodeKey === 'string' ? req.query.periodeKey.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    let logs = [...(db.whatsappLogs ?? [])].sort((a, b) => b.dibuatPada.localeCompare(a.dibuatPada));
    if (statusFilter !== 'ALL') logs = logs.filter((l) => l.status === statusFilter);
    if (typeFilter !== 'ALL') logs = logs.filter((l) => l.jenisLaporan === typeFilter);
    if (periodeFilter) logs = logs.filter((l) => l.periodeKey === periodeFilter);
    if (q) {
      logs = logs.filter((l) =>
        `${l.namaSiswa} ${l.nis} ${l.kelas} ${l.namaOrangTua} ${l.nomorWhatsapp} ${l.namaPetugas}`
          .toLowerCase()
          .includes(q)
      );
    }

    const all = db.whatsappLogs ?? [];
    res.json({
      logs,
      summary: {
        total: all.length,
        belumDikirim: all.filter((l) => l.status === 'BELUM_DIKIRIM').length,
        menunggu: all.filter((l) => l.status === 'MENUNGGU' || l.status === 'DIBUKA').length,
        terkirim: all.filter((l) => l.status === 'TERKIRIM').length,
        gagal: all.filter((l) => l.status === 'GAGAL').length,
      },
    });
  });

  // Prepare reports (generate PDFs, store protected expiring link hash, build WA messages & wa.me links)
  app.post('/api/whatsapp/prepare', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), async (req: AuthedRequest, res) => {
    const reportTypeRaw = String(req.body?.jenisLaporan || 'LAPORAN_KESELURUHAN').toUpperCase();
    if (!VALID_REPORT_TYPES.includes(reportTypeRaw as WhatsappReportType)) {
      res.status(400).json({ error: 'Jenis laporan tidak valid.' });
      return;
    }
    const jenisLaporan = reportTypeRaw as WhatsappReportType;
    const targetScope = (['SISWA', 'KELAS', 'SEMUA_SISWA'].includes(req.body?.targetScope)
      ? req.body.targetScope
      : 'SISWA') as WhatsappTargetScope;
    const bulan = Math.min(12, Math.max(1, Number(req.body?.bulan) || new Date().getMonth() + 1));
    const tahun = Math.min(2100, Math.max(2020, Number(req.body?.tahun) || new Date().getFullYear()));
    const periodeKey = `${tahun}-${String(bulan).padStart(2, '0')}`;
    const periodeLabel = `${getIndonesianMonthName(bulan)} ${tahun}`;
    const metode: WhatsappDeliveryMethod =
      req.body?.metode === 'CLOUD_API' ? 'CLOUD_API' : 'MANUAL_WA_ME';

    if (metode === 'CLOUD_API' && req.user!.role !== 'ADMIN') {
      res.status(403).json({
        error: 'Pengiriman massal via WhatsApp Business Cloud API hanya dapat diotorisasi oleh Admin.',
      });
      return;
    }

    const baseUrl = getBaseUrl(req);

    await ledgerLock.runExclusive(async () => {
      const db = loadDatabase();
      if (!Array.isArray(db.laporanPdf)) db.laporanPdf = [];
      if (!Array.isArray(db.whatsappLogs)) db.whatsappLogs = [];

      const enriched = enrichStudentsWithBalances(db).filter((s) => s.status === 'AKTIF');
      let targets: StudentWithBalance[] = [];

      if (targetScope === 'SISWA') {
        const ids: string[] = Array.isArray(req.body?.studentIds)
          ? req.body.studentIds.map((id: unknown) => String(id))
          : req.body?.idSiswa
          ? [String(req.body.idSiswa)]
          : [];
        targets = enriched.filter((s) => ids.includes(s.idSiswa));
      } else if (targetScope === 'KELAS') {
        const idKelas = String(req.body?.idKelas || '');
        targets = enriched.filter((s) => s.idKelas === idKelas);
      } else {
        targets = enriched;
      }

      if (targets.length === 0) {
        res.status(400).json({ error: 'Tidak ada siswa aktif yang cocok dengan pilihan target.' });
        return;
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const expiresIso = new Date(now.getTime() + SHARE_LINK_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const folderSub = getSubfolderForType(jenisLaporan);
      const relativeFolder = `SITAB_DATABASE/LAPORAN/BULANAN/${folderSub}`;
      const targetDir = path.resolve(REPORTS_ROOT, folderSub);
      ensureDir(targetDir);

      const createdLogs: WhatsappDeliveryLogRecord[] = [];
      const cloudCfg = getCloudApiConfig();

      if (metode === 'CLOUD_API' && !cloudCfg.configured) {
        res.status(400).json({
          error:
            'WhatsApp Business Cloud API belum dikonfigurasi di server. Set WHATSAPP_CLOUD_API_TOKEN dan WHATSAPP_PHONE_NUMBER_ID pada environment server.',
        });
        return;
      }

      for (const student of targets) {
        const sppInfo = computeStudentPeriodSppStatus(db, student.idSiswa, periodeKey);
        const pdfBuffer = generateStudentMonthlyPdfBuffer({
          db,
          student,
          reportType: jenisLaporan,
          bulan,
          tahun,
          periodeKey,
          periodeLabel,
          sppInfo,
        });

        const safeNis = student.nis.replace(/[^a-zA-Z0-9_-]/g, '');
        const fileName = `${folderSub}_${periodeKey}_${safeNis}_${Date.now().toString(36)}.pdf`;
        const fullPath = resolveConfinedReportFilePath(jenisLaporan, fileName);
        fs.writeFileSync(fullPath, pdfBuffer);

        const rawToken = crypto.randomBytes(24).toString('base64url');
        const tokenHash = hashShareToken(rawToken);
        const shareUrl = `${baseUrl}/api/reports/share/${encodeURIComponent(rawToken)}`;
        const idLaporan = generateId('LPR');

        const pdfRecord: SharedReportPdfRecord = {
          idLaporan,
          idSiswa: student.idSiswa,
          nis: student.nis,
          namaSiswa: student.namaLengkap,
          kelas: student.namaKelas,
          jenisLaporan,
          bulan,
          tahun,
          periodeKey,
          periodeLabel,
          fileName,
          folderPath: `${relativeFolder}/${fileName}`,
          tokenHash,
          expiresAt: expiresIso,
          createdAt: nowIso,
          createdBy: req.user!.nama,
          ringkasan: {
            saldoWajib: student.saldoWajib,
            saldoReguler: student.saldoReguler,
            totalSaldo: student.totalSaldo,
            statusSpp: sppInfo.statusLabel,
            totalTagihanSpp: sppInfo.totalTagihan,
            sisaTunggakanSpp: sppInfo.sisaTunggakan,
          },
        };
        db.laporanPdf.push(pdfRecord);

        const phoneCheck = normalizeWhatsappNumber(student.noTelpOrangTua);
        const pesan = buildWhatsappMessage({
          studentName: student.namaLengkap,
          periodeLabel,
          reportType: jenisLaporan,
          saldoWajib: student.saldoWajib,
          saldoReguler: student.saldoReguler,
          totalSaldo: student.totalSaldo,
          statusSpp: sppInfo.statusLabel,
          shareUrl,
          schoolName: db.pengaturan.namaSekolah || 'MTs Makarimul Akhlaq',
        });

        let status: WhatsappDeliveryStatus = phoneCheck.valid ? 'MENUNGGU' : 'GAGAL';
        let waLink: string | undefined;
        let errorMessage: string | undefined = phoneCheck.valid ? undefined : phoneCheck.error;
        let providerMessageId: string | undefined;
        let terkirimPada: string | undefined;

        if (phoneCheck.valid) {
          waLink = `https://wa.me/${phoneCheck.normalized}?text=${encodeURIComponent(pesan)}`;
          if (metode === 'CLOUD_API') {
            const sendRes = await sendViaCloudApi({
              cfg: cloudCfg,
              toDigits: phoneCheck.normalized,
              message: pesan,
              studentName: student.namaLengkap,
              periodeLabel,
              shareUrl,
            });
            if (sendRes.ok) {
              status = 'TERKIRIM';
              providerMessageId = sendRes.messageId;
              terkirimPada = new Date().toISOString();
            } else {
              status = 'GAGAL';
              errorMessage = sendRes.error;
            }
          }
        }

        const logEntry: WhatsappDeliveryLogRecord = {
          idLog: generateId('WA'),
          idLaporan,
          idSiswa: student.idSiswa,
          nis: student.nis,
          namaSiswa: student.namaLengkap,
          kelas: student.namaKelas,
          namaOrangTua: student.namaOrangTua || '-',
          nomorWhatsapp: phoneCheck.normalized || sanitizeText(student.noTelpOrangTua, 30) || '-',
          nomorValid: phoneCheck.valid,
          jenisLaporan,
          bulan,
          tahun,
          periodeKey,
          periodeLabel,
          metode,
          status,
          pesan,
          pdfFileName: fileName,
          folderPath: `${relativeFolder}/${fileName}`,
          expiresAt: expiresIso,
          waLink,
          shareUrl,
          providerMessageId,
          errorMessage,
          dibuatPada: nowIso,
          terkirimPada,
          idPetugas: req.user!.idUser,
          namaPetugas: req.user!.nama,
        };
        db.whatsappLogs.push(logEntry);
        createdLogs.push(logEntry);
      }

      const terkirimCount = createdLogs.filter((l) => l.status === 'TERKIRIM').length;
      const menungguCount = createdLogs.filter((l) => l.status === 'MENUNGGU').length;
      const gagalCount = createdLogs.filter((l) => l.status === 'GAGAL').length;

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: metode === 'CLOUD_API' ? 'KIRIM_WA_CLOUD_API' : 'SIAPKAN_LAPORAN_WA',
        modul: 'WHATSAPP',
        targetId: `${jenisLaporan}:${periodeKey}`,
        detail: `${REPORT_TYPE_LABEL[jenisLaporan]} periode ${periodeLabel} untuk ${createdLogs.length} siswa (${metode}): ${terkirimCount} terkirim, ${menungguCount} menunggu, ${gagalCount} gagal.`,
        status: gagalCount === createdLogs.length ? 'GAGAL' : 'BERHASIL',
      });
      saveDatabase(db);

      res.json({
        logs: createdLogs,
        summary: {
          total: createdLogs.length,
          terkirim: terkirimCount,
          menunggu: menungguCount,
          gagal: gagalCount,
        },
        folderPath: relativeFolder,
      });
    });
  });

  // Update delivery status (never auto-mark TERKIRIM when opening wa.me; Admin/Bendahara explicitly confirms)
  app.patch(
    '/api/whatsapp/logs/:idLog/status',
    requireAuth,
    requireRoles('ADMIN', 'BENDAHARA'),
    async (req: AuthedRequest, res) => {
      const requestedStatus = String(req.body?.status || '').toUpperCase();
      if (!['MENUNGGU', 'DIBUKA', 'TERKIRIM', 'GAGAL'].includes(requestedStatus)) {
        res.status(400).json({ error: 'Status pengiriman tidak valid.' });
        return;
      }

      await ledgerLock.runExclusive(() => {
        const db = loadDatabase();
        const log = (db.whatsappLogs ?? []).find((l) => l.idLog === req.params.idLog);
        if (!log) {
          res.status(404).json({ error: 'Riwayat pengiriman tidak ditemukan.' });
          return;
        }
        const now = new Date().toISOString();
        log.status = requestedStatus as WhatsappDeliveryStatus;
        if (requestedStatus === 'DIBUKA' && !log.dibukaPada) {
          log.dibukaPada = now;
        }
        if (requestedStatus === 'TERKIRIM') {
          log.terkirimPada = now;
          log.catatanKonfirmasi =
            sanitizeText(req.body?.catatan, 200) || `Dikonfirmasi terkirim oleh ${req.user!.nama}`;
          log.errorMessage = undefined;
        }
        if (requestedStatus === 'GAGAL') {
          log.errorMessage =
            sanitizeText(req.body?.catatan, 200) || 'Ditandai gagal oleh petugas.';
        }

        appendAuditLog(db, {
          idUser: req.user!.idUser,
          username: req.user!.username,
          role: req.user!.role,
          aksi: `UPDATE_STATUS_WA_${requestedStatus}`,
          modul: 'WHATSAPP',
          targetId: log.idLog,
          detail: `Status pengiriman WA untuk ${log.namaSiswa} (${log.periodeLabel}) diubah menjadi ${requestedStatus}.`,
          status: 'BERHASIL',
        });
        saveDatabase(db);
        res.json({ log });
      });
    }
  );

  // Authorized staff download/preview of generated report PDF
  app.get(
    '/api/whatsapp/reports/:idLaporan/pdf',
    requireAuth,
    requireRoles('ADMIN', 'BENDAHARA'),
    (req: AuthedRequest, res) => {
      const db = loadDatabase();
      const rec = (db.laporanPdf ?? []).find((r) => r.idLaporan === req.params.idLaporan);
      if (!rec) {
        res.status(404).json({ error: 'Dokumen laporan tidak ditemukan.' });
        return;
      }
      let fullPath: string;
      try {
        fullPath = resolveConfinedReportFilePath(rec.jenisLaporan, rec.fileName);
      } catch {
        res.status(400).json({ error: 'Path dokumen laporan tidak valid.' });
        return;
      }
      if (!fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'File PDF tidak ditemukan di server.' });
        return;
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${rec.fileName}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(fullPath);
    }
  );

  // Protected tokenized link for parent access (unguessable 192-bit token, SHA-256 hash stored, expiring)
  app.get('/api/reports/share/:token', (req, res) => {
    const rawToken = String(req.params.token || '').trim();
    if (!rawToken || rawToken.length < 20) {
      res.status(404).send('Tautan laporan tidak valid atau telah kedaluwarsa.');
      return;
    }
    const tokenHash = hashShareToken(rawToken);
    const db = loadDatabase();
    const rec = (db.laporanPdf ?? []).find((r) => {
      try {
        const a = Buffer.from(r.tokenHash, 'hex');
        const b = Buffer.from(tokenHash, 'hex');
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      } catch {
        return false;
      }
    });

    if (!rec) {
      res.status(404).send('Dokumen laporan tidak ditemukan atau tautan tidak valid.');
      return;
    }
    if (new Date(rec.expiresAt).getTime() < Date.now()) {
      res.status(410).send('Tautan laporan sudah kedaluwarsa. Silakan hubungi Bendahara sekolah untuk mendapatkan tautan baru.');
      return;
    }
    let fullPath: string;
    try {
      fullPath = resolveConfinedReportFilePath(rec.jenisLaporan, rec.fileName);
    } catch {
      res.status(400).send('Permintaan tidak valid.');
      return;
    }
    if (!fs.existsSync(fullPath)) {
      res.status(404).send('File laporan belum tersedia di server.');
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${rec.fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(fullPath);
  });
}
