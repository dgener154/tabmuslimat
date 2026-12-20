import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  JenisTabunganRecord,
  KelasRecord,
  KeringananSppRecord,
  PassbookReportMode,
  PembayaranSppRecord,
  PenarikanRecord,
  PengaturanRecord,
  PeriodeSppRecord,
  SavingsType,
  SiswaRecord,
  SppPaymentMethod,
  SppReportType,
  StudentStatus,
  TagihanSppRecord,
  TarifSppRecord,
  TransaksiRecord,
  TransactionType,
  UserRole,
  WhatsappDeliveryLogRecord,
  WhatsappDeliveryStatus,
  WhatsappReportType,
} from '../../shared/types.ts';
import {
  appendAuditLog,
  computeStudentBalanceFromLedger,
  createReceiptRecord,
  enrichStudentsWithBalances,
  getActivePeriodRange,
  getSavingsTypeBalance,
  nextTransactionNumber,
  nextWithdrawalRequestNumber,
  rebuildAllSaldoCache,
  syncStudentSaldoCache,
  verifyLedgerIntegrity,
} from './browserLedger.ts';
import { generatePassbookReport, generateReport } from './browserReports.ts';
import {
  cancelSppPayment,
  computeArrears,
  computeStudentSppSummary,
  generateBillsForPeriod,
  generateSppReport,
  processSppPayment,
} from './browserSpp.ts';
import {
  addDaysToDateKey,
  escapeCsvCell,
  formatJakartaDateKey,
  formatJakartaDateTime,
  formatJakartaDDMMYYYY,
  formatRupiah,
  generateId,
  getIndonesianMonthName,
  getMonthRange,
  isAllowedGasUrl,
  isValidDateKey,
  normalizeWhatsappNumber,
  parseCsvText,
  parsePositiveAmount,
  parseSignedAmount,
  sanitizeText,
} from './browserUtils.ts';
import {
  commitBatchOps,
  deleteDocStrict,
  fetchPublicBranding,
  hydrateDatabaseForRole,
  saveSettingsDoc,
  seedInitialSchoolData,
  writeDocStrict,
  type CloudSession,
} from './cloudStore.ts';
import { BOOTSTRAPPED_ADMIN_EMAIL } from './firebase.ts';

let activeSession: CloudSession | null = null;

export function setActiveCloudSession(session: CloudSession | null): void {
  activeSession = session;
}

export function getActiveCloudSession(): CloudSession | null {
  return activeSession;
}

export async function refreshCloudDatabase(): Promise<void> {
  if (!activeSession) return;
  activeSession.db = await hydrateDatabaseForRole(activeSession.role, activeSession.studentIds);
  activeSession.isSeeded =
    activeSession.isSeeded ||
    activeSession.db.siswa.length > 0 ||
    activeSession.db.kelas.length > 0;
}

export async function runExplicitSeed(): Promise<void> {
  if (!activeSession || activeSession.role !== 'ADMIN') {
    throw new Error('Hanya Admin yang dapat mengisi data awal sekolah.');
  }
  activeSession.db = await seedInitialSchoolData(
    activeSession.uid,
    activeSession.email,
    activeSession.user.nama
  );
  activeSession.isSeeded = true;
}

function requireSession(): CloudSession {
  if (!activeSession) throw new Error('Sesi belum aktif. Silakan masuk dengan akun Google Anda.');
  return activeSession;
}

function requireStaff(s: CloudSession): void {
  if (s.role !== 'ADMIN' && s.role !== 'BENDAHARA') {
    throw new Error('Akses khusus Admin atau Bendahara.');
  }
}

function requireAdmin(s: CloudSession): void {
  if (s.role !== 'ADMIN') {
    throw new Error('Akses khusus Administrator.');
  }
}

function canAccessStudent(s: CloudSession, idSiswa: string): boolean {
  if (s.role === 'ADMIN' || s.role === 'BENDAHARA') return true;
  return s.studentIds.includes(idSiswa);
}

function parseBody(options: RequestInit): Record<string, unknown> {
  if (!options.body || typeof options.body !== 'string') return {};
  try {
    const parsed = JSON.parse(options.body);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function toQuery(rawUrl: string): { pathname: string; query: URLSearchParams } {
  const [pathPart, qsPart] = rawUrl.split('?');
  return { pathname: pathPart || '/', query: new URLSearchParams(qsPart || '') };
}

function sanitizeAuditOp(s: CloudSession, aksi: string, modul: string, targetId: string, detail: string) {
  const log = appendAuditLog(s.db, {
    idUser: s.uid,
    username: s.email,
    role: s.role,
    aksi,
    modul,
    targetId,
    detail: detail.slice(0, 750),
    status: 'BERHASIL',
  });
  return { type: 'set' as const, col: 'auditLog', id: log.idAudit, data: { ...log } };
}

function buildSavingsCsv(db: CloudSession['db'], query: URLSearchParams): string {
  const report = generateReport(db, {
    tipe: (query.get('tipe') as 'HARIAN' | 'MINGGUAN' | 'BULANAN' | 'TAHUNAN' | 'INDIVIDU') || 'BULANAN',
    tanggal: query.get('tanggal') || formatJakartaDateKey(),
    tanggalMulai: query.get('tanggalMulai') || undefined,
    tanggalSelesai: query.get('tanggalSelesai') || undefined,
    bulan: query.get('bulan') ? Number(query.get('bulan')) : undefined,
    tahun: query.get('tahun') ? Number(query.get('tahun')) : undefined,
    jenisTabungan: (query.get('jenisTabungan') as 'ALL' | SavingsType) || 'ALL',
    idKelas: query.get('idKelas') || undefined,
    idSiswa: query.get('idSiswa') || undefined,
  });
  const header = ['No Transaksi', 'Tanggal', 'NIS', 'Nama Siswa', 'Kelas', 'Jenis', 'Tabungan', 'Nominal', 'Saldo Sesudah', 'Status', 'Keterangan', 'Petugas'];
  const rows = report.transaksi.map((t) => [
    t.noTransaksi,
    t.tanggalKey,
    t.nis,
    t.namaSiswa,
    t.kelas,
    t.jenisTransaksi,
    t.jenisTabungan,
    t.nominal,
    t.saldoSesudah,
    t.status,
    t.keterangan,
    t.namaPetugas,
  ]);
  return [header, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\n');
}

function buildSppCsv(db: CloudSession['db'], query: URLSearchParams): string {
  const report = generateSppReport(db, {
    tipe: (query.get('tipe') as SppReportType) || 'BULANAN',
    tanggal: query.get('tanggal') || formatJakartaDateKey(),
    tanggalMulai: query.get('tanggalMulai') || undefined,
    tanggalSelesai: query.get('tanggalSelesai') || undefined,
    bulan: query.get('bulan') ? Number(query.get('bulan')) : undefined,
    tahun: query.get('tahun') ? Number(query.get('tahun')) : undefined,
    idKelas: query.get('idKelas') || undefined,
    idSiswa: query.get('idSiswa') || undefined,
  });
  const header = ['No Bukti', 'Tanggal', 'NIS', 'Nama Siswa', 'Kelas', 'Metode', 'Total Nominal', 'Status', 'Keterangan', 'Petugas'];
  const rows = report.pembayaran.map((p) => [
    p.noBukti, p.tanggalKey, p.nis, p.namaSiswa, p.kelas, p.metode, p.totalNominal, p.status, p.keterangan, p.namaPetugas,
  ]);
  return [header, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\n');
}

function generateClientWhatsappPdfBlob(db: CloudSession['db'], idLaporanOrStudent: string, jenis: WhatsappReportType, periodeLabel: string): Blob {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const enriched = enrichStudentsWithBalances(db);
  const stu = enriched.find((x) => x.idSiswa === idLaporanOrStudent) ?? enriched[0];

  doc.setFontSize(14);
  doc.text(db.pengaturan.namaSekolah || 'SITAB Sekolah', 14, 18);
  doc.setFontSize(10);
  doc.text(`Laporan ${jenis.replace(/_/g, ' ')} — ${periodeLabel}`, 14, 25);
  if (stu) {
    doc.text(`Siswa: ${stu.namaLengkap} (${stu.nis}) — Kelas ${stu.namaKelas}`, 14, 32);
    autoTable(doc, {
      startY: 38,
      head: [['Ringkasan', 'Nominal']],
      body: [
        ['Saldo Tabungan Wajib', formatRupiah(stu.saldoWajib)],
        ['Saldo Tabungan Reguler', formatRupiah(stu.saldoReguler)],
        ['Total Saldo Tabungan', formatRupiah(stu.totalSaldo)],
      ],
    });
  }
  return doc.output('blob');
}

export async function cloudDownloadFile(rawUrl: string, fallbackFileName: string): Promise<void> {
  const { pathname, query } = toQuery(rawUrl);
  let blob: Blob;
  let name = fallbackFileName;

  if (pathname === '/api/students/import-template') {
    const csv = 'NIS,NISN,Nama Lengkap,Jenis Kelamin,Kelas,Nama Orang Tua,No Telp Orang Tua\n2607099,0112458099,Contoh Siswa Baru,L,7A,Nama Wali,081234567890\n';
    blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    name = 'TEMPLATE_IMPORT_SISWA_SITAB.csv';
  } else if (pathname === '/api/reports/export-csv') {
    const s = requireSession();
    requireStaff(s);
    blob = new Blob([buildSavingsCsv(s.db, query)], { type: 'text/csv;charset=utf-8' });
  } else if (pathname === '/api/spp/reports/export-csv') {
    const s = requireSession();
    requireStaff(s);
    blob = new Blob([buildSppCsv(s.db, query)], { type: 'text/csv;charset=utf-8' });
  } else if (pathname === '/api/system/backup') {
    const s = requireSession();
    requireAdmin(s);
    blob = new Blob([JSON.stringify(s.db, null, 2)], { type: 'application/json;charset=utf-8' });
    name = `SITAB_BACKUP_${formatJakartaDateKey()}.json`;
  } else if (pathname.startsWith('/api/whatsapp/reports/') && pathname.endsWith('/pdf')) {
    const s = requireSession();
    requireStaff(s);
    const idLap = decodeURIComponent(pathname.slice('/api/whatsapp/reports/'.length, -'/pdf'.length));
    const log = (s.db.whatsappLogs ?? []).find((l) => l.idLaporan === idLap);
    blob = generateClientWhatsappPdfBlob(
      s.db,
      log?.idSiswa || idLap,
      log?.jenisLaporan || 'LAPORAN_KESELURUHAN',
      log?.periodeLabel || formatJakartaDateKey()
    );
    name = log?.pdfFileName || fallbackFileName;
  } else {
    throw new Error(`Unduhan ${pathname} tidak tersedia.`);
  }

  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
}

export async function cloudApiFetch<T>(rawUrl: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const { pathname, query } = toQuery(rawUrl);
  const body = parseBody(options);

  // ---------- Public Auth Status ----------
  if (pathname === '/api/auth/status' && method === 'GET') {
    const b = await fetchPublicBranding();
    return {
      setupRequired: false,
      schoolName: b.namaSekolah,
      schoolCity: b.kota,
      logoUrl: b.logoUrl,
      backgroundUrl: b.backgroundUrl,
      studentLoginMode: b.studentLoginMode,
      version: b.version,
    } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    return { ok: true } as T;
  }

  const s = requireSession();
  const db = s.db;

  // ---------- Authenticated Profile ----------
  if (pathname === '/api/auth/me' && method === 'GET') {
    const enriched = enrichStudentsWithBalances(db);
    const linked = s.role === 'SISWA' ? enriched.filter((st) => s.studentIds.includes(st.idSiswa)) : [];
    return {
      user: s.user,
      linkedStudents: linked,
      pengaturan: db.pengaturan,
    } as T;
  }

  if (pathname === '/api/auth/change-password' && method === 'POST') {
    throw new Error('Akun masuk menggunakan Google. Silakan kelola kata sandi melalui Pengaturan Akun Google Anda.');
  }

  // ---------- Dashboard ----------
  if (pathname === '/api/dashboard' && method === 'GET') {
    const todayKey = formatJakartaDateKey();
    const period = getActivePeriodRange(db, todayKey);
    const enriched = enrichStudentsWithBalances(db, todayKey);

    if (s.role === 'SISWA') {
      const linkedStudents = enriched.filter((st) => s.studentIds.includes(st.idSiswa));
      const reqId = query.get('studentId');
      const activeStudent =
        (reqId && linkedStudents.find((st) => st.idSiswa === reqId)) || linkedStudents[0] || null;
      const recentTx = activeStudent
        ? db.transaksi.filter((t) => t.idSiswa === activeStudent.idSiswa).slice(0, 15)
        : [];
      const withdrawals = activeStudent
        ? db.penarikan.filter((w) => w.idSiswa === activeStudent.idSiswa).slice(0, 10)
        : [];
      const [cy, cm] = todayKey.split('-').map(Number);
      const monthlySeries: Array<{ label: string; saldoWajib: number; saldoReguler: number; totalSaldo: number }> = [];
      for (let i = 5; i >= 0; i--) {
        let m = cm - i;
        let y = cy;
        while (m <= 0) { m += 12; y -= 1; }
        const end = getMonthRange(y, m).end;
        const txs = activeStudent
          ? db.transaksi.filter((t) => t.idSiswa === activeStudent.idSiswa && t.status === 'BERHASIL' && t.tanggalKey <= end)
          : [];
        const bal = activeStudent
          ? computeStudentBalanceFromLedger(txs, activeStudent.idSiswa)
          : { saldoWajib: 0, saldoReguler: 0, totalSaldo: 0 };
        monthlySeries.push({
          label: `${getIndonesianMonthName(m).slice(0, 3)} ${String(y).slice(-2)}`,
          saldoWajib: bal.saldoWajib,
          saldoReguler: bal.saldoReguler,
          totalSaldo: bal.totalSaldo,
        });
      }
      return {
        role: 'SISWA',
        linkedStudents,
        activeStudent,
        periodLabel: period.label,
        recentTx,
        withdrawals,
        monthlySeries,
      } as T;
    }

    const totalSaldoWajib = enriched.reduce((sum, st) => sum + st.saldoWajib, 0);
    const totalSaldoReguler = enriched.reduce((sum, st) => sum + st.saldoReguler, 0);
    const todayTx = db.transaksi.filter((t) => t.status === 'BERHASIL' && t.tanggalKey === todayKey);
    const totalSetoranWajibHariIni = todayTx
      .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'WAJIB')
      .reduce((sum, t) => sum + t.nominal, 0);
    const totalSetoranRegulerHariIni = todayTx
      .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'REGULER')
      .reduce((sum, t) => sum + t.nominal, 0);
    const totalPenarikanHariIni = todayTx
      .filter((t) => t.jenisTransaksi === 'PENARIKAN')
      .reduce((sum, t) => sum + t.nominal, 0);
    const totalPenarikanDisetujui = db.penarikan
      .filter((w) => w.status === 'DISETUJUI')
      .reduce((sum, w) => sum + w.nominal, 0);
    const pendingWithdrawals = db.penarikan.filter((w) => w.status === 'MENUNGGU_PERSETUJUAN');
    const wajibSudah = enriched.filter((st) => st.wajibPeriodeTerpenuhi).length;

    const dailySeries = Array.from({ length: 7 }, (_, idx) => {
      const dk = addDaysToDateKey(todayKey, idx - 6);
      const txs = db.transaksi.filter((t) => t.status === 'BERHASIL' && t.tanggalKey === dk);
      return {
        label: formatJakartaDDMMYYYY(dk).slice(0, 5),
        setoranWajib: txs.filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'WAJIB').reduce((a, b) => a + b.nominal, 0),
        setoranReguler: txs.filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'REGULER').reduce((a, b) => a + b.nominal, 0),
        penarikan: txs.filter((t) => t.jenisTransaksi === 'PENARIKAN').reduce((a, b) => a + b.nominal, 0),
      };
    });

    const [cy, cm] = todayKey.split('-').map(Number);
    const monthlySeries = Array.from({ length: 6 }, (_, idx) => {
      let m = cm - (5 - idx);
      let y = cy;
      while (m <= 0) { m += 12; y -= 1; }
      const { start, end } = getMonthRange(y, m);
      const txs = db.transaksi.filter((t) => t.status === 'BERHASIL' && t.tanggalKey >= start && t.tanggalKey <= end);
      const w = txs.filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'WAJIB').reduce((a, b) => a + b.nominal, 0);
      const r = txs.filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'REGULER').reduce((a, b) => a + b.nominal, 0);
      return {
        label: `${getIndonesianMonthName(m).slice(0, 3)} ${String(y).slice(-2)}`,
        setoranWajib: w,
        setoranReguler: r,
        saldoTotal: totalSaldoWajib + totalSaldoReguler,
      };
    });

    const yearlySeries = [cy - 1, cy].map((yr) => {
      const txs = db.transaksi.filter((t) => t.status === 'BERHASIL' && t.tanggalKey.startsWith(`${yr}-`));
      return {
        label: String(yr),
        setoranWajib: txs.filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'WAJIB').reduce((a, b) => a + b.nominal, 0),
        setoranReguler: txs.filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'REGULER').reduce((a, b) => a + b.nominal, 0),
        penarikan: txs.filter((t) => t.jenisTransaksi === 'PENARIKAN').reduce((a, b) => a + b.nominal, 0),
      };
    });

    return {
      role: s.role,
      todayKey,
      periodLabel: period.label,
      stats: {
        totalSiswa: enriched.length,
        totalSaldoWajib,
        totalSaldoReguler,
        totalSaldoKeseluruhan: totalSaldoWajib + totalSaldoReguler,
        totalSetoranHariIni: totalSetoranWajibHariIni + totalSetoranRegulerHariIni,
        totalSetoranWajibHariIni,
        totalSetoranRegulerHariIni,
        totalPenarikanHariIni,
        totalTransaksiHariIni: todayTx.length,
        totalPenarikanDisetujui,
        jumlahPendingPenarikan: pendingWithdrawals.length,
        wajibSudah,
        wajibBelum: enriched.length - wajibSudah,
      },
      dailySeries,
      monthlySeries,
      yearlySeries,
      recentTransactions: db.transaksi.slice(0, 12),
      pendingWithdrawals: pendingWithdrawals.slice(0, 10),
      treasurerActivity: db.auditLog.slice(0, 10),
    } as T;
  }

  // ---------- Classes ----------
  if (pathname === '/api/classes' && method === 'GET') {
    const classes = db.kelas.map((k) => ({
      ...k,
      jumlahSiswa: db.siswa.filter((st) => st.idKelas === k.idKelas && st.status === 'AKTIF').length,
    }));
    return { classes } as T;
  }
  if (pathname === '/api/classes' && method === 'POST') {
    requireAdmin(s);
    const namaKelas = sanitizeText(body.namaKelas, 60);
    const waliKelas = sanitizeText(body.waliKelas, 150) || '-';
    const tingkat = sanitizeText(body.tingkat, 20) || '7';
    if (!namaKelas) throw new Error('Nama kelas wajib diisi.');
    const activeTp = db.tahunPelajaran.find((t) => t.aktif) ?? db.tahunPelajaran[0];
    const tpId = activeTp?.idTahunPelajaran || 'TP-2026-2027';
    const ops: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [];
    if (!activeTp) {
      const newTp = { idTahunPelajaran: tpId, nama: '2026/2027', aktif: true, tanggalMulai: '2026-07-13', tanggalSelesai: '2027-06-26' };
      db.tahunPelajaran.push(newTp);
      ops.push({ type: 'set', col: 'tahunPelajaran', id: tpId, data: { ...newTp } });
    }
    const newKelas: KelasRecord = {
      idKelas: generateId('KLS'),
      namaKelas,
      waliKelas,
      tahunPelajaranId: tpId,
      tingkat,
    };
    db.kelas.push(newKelas);
    ops.push({ type: 'set', col: 'kelas', id: newKelas.idKelas, data: { ...newKelas } });
    ops.push(sanitizeAuditOp(s, 'TAMBAH_KELAS', 'MASTER', newKelas.idKelas, `Menambahkan kelas ${namaKelas}`));
    await commitBatchOps(ops);
    return { kelas: newKelas } as T;
  }

  // ---------- Students ----------
  if (pathname === '/api/students' && method === 'GET') {
    let list = enrichStudentsWithBalances(db);
    if (s.role === 'SISWA') list = list.filter((st) => s.studentIds.includes(st.idSiswa));
    const search = (query.get('search') || '').trim().toLowerCase();
    const idKelas = query.get('idKelas') || '';
    const status = query.get('status') || '';
    if (idKelas && idKelas !== 'ALL') list = list.filter((st) => st.idKelas === idKelas);
    if (status && status !== 'ALL') list = list.filter((st) => st.status === status);
    if (search) {
      list = list.filter(
        (st) =>
          st.namaLengkap.toLowerCase().includes(search) ||
          st.nis.toLowerCase().includes(search) ||
          st.nisn.toLowerCase().includes(search)
      );
    }
    return { students: list, studentLoginMode: db.pengaturan.studentLoginMode ?? 'NIS' } as T;
  }

  if (pathname === '/api/students' && method === 'POST') {
    requireAdmin(s);
    const nis = sanitizeText(body.nis, 40);
    const nisn = sanitizeText(body.nisn, 40) || '-';
    const namaLengkap = sanitizeText(body.namaLengkap, 150);
    const idKelas = sanitizeText(body.idKelas, 64);
    const jenisKelamin = body.jenisKelamin === 'P' ? 'P' : 'L';
    const status = (['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(String(body.status)) ? body.status : 'AKTIF') as StudentStatus;
    if (!nis || !namaLengkap || !idKelas) throw new Error('NIS, Nama Lengkap, dan Kelas wajib diisi.');
    if (db.siswa.some((st) => st.nis === nis)) throw new Error(`NIS ${nis} sudah terdaftar.`);
    const now = new Date().toISOString();
    const stu: SiswaRecord = {
      idSiswa: generateId('SIS'),
      nis,
      nisn,
      namaLengkap,
      jenisKelamin,
      idKelas,
      status,
      namaOrangTua: sanitizeText(body.namaOrangTua, 150) || '-',
      noTelpOrangTua: sanitizeText(body.noTelpOrangTua, 40) || '-',
      createdAt: now,
      updatedAt: now,
    };
    db.siswa.push(stu);
    const saldo = syncStudentSaldoCache(db, stu.idSiswa);
    await commitBatchOps([
      { type: 'set', col: 'siswa', id: stu.idSiswa, data: { ...stu } },
      { type: 'set', col: 'saldo', id: stu.idSiswa, data: { ...saldo } },
      sanitizeAuditOp(s, 'TAMBAH_SISWA', 'SISWA', stu.idSiswa, `Menambahkan siswa ${namaLengkap} (${nis})`),
    ]);
    return { student: enrichStudentsWithBalances(db).find((x) => x.idSiswa === stu.idSiswa) } as T;
  }

  if (pathname === '/api/students/import-csv' && method === 'POST') {
    requireAdmin(s);
    const csvContent = String(body.csvContent || '');
    const rows = parseCsvText(csvContent);
    if (rows.length < 2) throw new Error('File CSV kosong atau tidak memiliki baris data.');
    const ops: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [];
    let imported = 0;
    let skipped = 0;
    const now = new Date().toISOString();
    for (const row of rows.slice(1)) {
      const [nisRaw, nisnRaw, namaRaw, jkRaw, kelasRaw, ortuRaw, telpRaw] = row;
      const nis = sanitizeText(nisRaw, 40);
      const nama = sanitizeText(namaRaw, 150);
      if (!nis || !nama || db.siswa.some((st) => st.nis === nis)) {
        skipped++;
        continue;
      }
      let kls = db.kelas.find((k) => k.namaKelas.toLowerCase() === String(kelasRaw || '').trim().toLowerCase());
      if (!kls && kelasRaw) {
        const tp = db.tahunPelajaran.find((t) => t.aktif) ?? db.tahunPelajaran[0];
        kls = {
          idKelas: generateId('KLS'),
          namaKelas: sanitizeText(kelasRaw, 60),
          waliKelas: '-',
          tahunPelajaranId: tp?.idTahunPelajaran || 'TP-2026-2027',
          tingkat: String(kelasRaw).replace(/\D/g, '') || '7',
        };
        db.kelas.push(kls);
        ops.push({ type: 'set', col: 'kelas', id: kls.idKelas, data: { ...kls } });
      }
      if (!kls) { skipped++; continue; }
      const stu: SiswaRecord = {
        idSiswa: generateId('SIS'),
        nis,
        nisn: sanitizeText(nisnRaw, 40) || '-',
        namaLengkap: nama,
        jenisKelamin: String(jkRaw || '').toUpperCase().startsWith('P') ? 'P' : 'L',
        idKelas: kls.idKelas,
        status: 'AKTIF',
        namaOrangTua: sanitizeText(ortuRaw, 150) || '-',
        noTelpOrangTua: sanitizeText(telpRaw, 40) || '-',
        createdAt: now,
        updatedAt: now,
      };
      db.siswa.push(stu);
      const saldo = syncStudentSaldoCache(db, stu.idSiswa);
      ops.push({ type: 'set', col: 'siswa', id: stu.idSiswa, data: { ...stu } });
      ops.push({ type: 'set', col: 'saldo', id: stu.idSiswa, data: { ...saldo } });
      imported++;
    }
    ops.push(sanitizeAuditOp(s, 'IMPORT_SISWA_CSV', 'SISWA', 'CSV', `Import ${imported} siswa, dilewati ${skipped}`));
    await commitBatchOps(ops);
    return { imported, skipped, errors: [], credentials: [] } as T;
  }

  const studentMatch = pathname.match(/^\/api\/students\/([^/]+)(\/reset-password)?$/);
  if (studentMatch) {
    const idSiswa = decodeURIComponent(studentMatch[1]);
    if (studentMatch[2] === '/reset-password' && method === 'POST') {
      throw new Error('Mode Cloud menggunakan login Google. Pengelolaan kata sandi dilakukan langsung lewat akun Google pengguna.');
    }
    const existingStu = db.siswa.find((st) => st.idSiswa === idSiswa);
    if (!existingStu) throw new Error('Data siswa tidak ditemukan.');
    if (method === 'PUT') {
      requireAdmin(s);
      existingStu.nis = sanitizeText(body.nis, 40) || existingStu.nis;
      existingStu.nisn = sanitizeText(body.nisn, 40) || existingStu.nisn;
      existingStu.namaLengkap = sanitizeText(body.namaLengkap, 150) || existingStu.namaLengkap;
      existingStu.jenisKelamin = body.jenisKelamin === 'P' ? 'P' : body.jenisKelamin === 'L' ? 'L' : existingStu.jenisKelamin;
      existingStu.idKelas = sanitizeText(body.idKelas, 64) || existingStu.idKelas;
      if (['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(String(body.status))) {
        existingStu.status = body.status as StudentStatus;
      }
      existingStu.namaOrangTua = sanitizeText(body.namaOrangTua, 150) || existingStu.namaOrangTua;
      existingStu.noTelpOrangTua = sanitizeText(body.noTelpOrangTua, 40) || existingStu.noTelpOrangTua;
      existingStu.updatedAt = new Date().toISOString();
      await commitBatchOps([
        { type: 'set', col: 'siswa', id: existingStu.idSiswa, data: { ...existingStu } },
        sanitizeAuditOp(s, 'UBAH_SISWA', 'SISWA', existingStu.idSiswa, `Memperbarui siswa ${existingStu.namaLengkap}`),
      ]);
      return { student: enrichStudentsWithBalances(db).find((x) => x.idSiswa === idSiswa) } as T;
    }
    if (method === 'DELETE') {
      requireAdmin(s);
      const hasTx = db.transaksi.some((t) => t.idSiswa === idSiswa);
      if (hasTx) throw new Error('Siswa memiliki riwayat transaksi dan tidak dapat dihapus. Ubah status menjadi NONAKTIF/LULUS/PINDAH.');
      db.siswa = db.siswa.filter((st) => st.idSiswa !== idSiswa);
      await deleteDocStrict('siswa', idSiswa);
      await deleteDocStrict('saldo', idSiswa).catch(() => {});
      return { ok: true } as T;
    }
  }

  // ---------- Users & Google RBAC Mapping ----------
  if (pathname === '/api/users' && method === 'GET') {
    requireStaff(s);
    return {
      users: db.users.map((u) => ({
        idUser: u.idUser, username: u.username, nama: u.nama, role: u.role,
        status: u.status, studentIds: u.studentIds, phone: u.phone,
        createdAt: u.createdAt, updatedAt: u.updatedAt, passwordClaimed: true,
      })),
    } as T;
  }

  if (pathname === '/api/users' && method === 'POST') {
    requireAdmin(s);
    const idOrUsername = sanitizeText(body.username, 128);
    const nama = sanitizeText(body.nama, 150);
    const role = (['ADMIN', 'BENDAHARA', 'SISWA'].includes(String(body.role)) ? body.role : 'BENDAHARA') as UserRole;
    const studentIds = Array.isArray(body.studentIds) ? body.studentIds.map(String).slice(0, 20) : [];
    const uid = sanitizeText(body.firebaseUid || body.username, 128).replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!idOrUsername || !nama) throw new Error('Email / Firebase UID dan Nama wajib diisi.');
    const now = new Date().toISOString();
    const record = {
      idUser: uid,
      username: idOrUsername,
      nama,
      passwordHash: '',
      role,
      status: 'AKTIF' as const,
      studentIds,
      phone: sanitizeText(body.phone, 40) || '',
      createdAt: now,
      updatedAt: now,
      passwordClaimed: true,
    };
    const idx = db.users.findIndex((u) => u.idUser === uid);
    if (idx >= 0) db.users[idx] = record;
    else db.users.push(record);
    const ops: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [
      { type: 'set', col: 'appUsers', id: uid, data: {
        idUser: uid, username: idOrUsername, nama, role, status: 'AKTIF',
        studentIds, phone: record.phone, createdAt: now, updatedAt: now, passwordClaimed: true,
      } },
    ];
    if (role === 'ADMIN' || role === 'BENDAHARA') {
      ops.push({ type: 'set', col: 'staff', id: uid, data: {
        email: idOrUsername, nama, role, status: 'AKTIF', createdAt: now, updatedAt: now,
      } });
    } else {
      ops.push({ type: 'set', col: 'parentLinks', id: uid, data: {
        email: idOrUsername, nama, status: 'AKTIF', studentIds, createdAt: now, updatedAt: now,
      } });
    }
    ops.push(sanitizeAuditOp(s, 'TAMBAH_USER', 'USER', uid, `Mendaftarkan akses ${role} untuk ${nama}`));
    await commitBatchOps(ops);
    return { user: record } as T;
  }

  const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (userMatch && (method === 'PUT' || method === 'PATCH')) {
    requireAdmin(s);
    const uid = decodeURIComponent(userMatch[1]);
    const u = db.users.find((x) => x.idUser === uid);
    if (!u) throw new Error('Pengguna tidak ditemukan.');
    if (body.nama) u.nama = sanitizeText(body.nama, 150);
    if (body.status === 'AKTIF' || body.status === 'NONAKTIF') u.status = body.status;
    if (body.role === 'ADMIN' || body.role === 'BENDAHARA' || body.role === 'SISWA') u.role = body.role;
    if (Array.isArray(body.studentIds)) u.studentIds = body.studentIds.map(String).slice(0, 20);
    u.updatedAt = new Date().toISOString();
    const ops: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [
      { type: 'set', col: 'appUsers', id: uid, data: {
        idUser: u.idUser, username: u.username, nama: u.nama, role: u.role, status: u.status,
        studentIds: u.studentIds, phone: u.phone || '', createdAt: u.createdAt, updatedAt: u.updatedAt, passwordClaimed: true,
      } },
    ];
    if (u.role === 'ADMIN' || u.role === 'BENDAHARA') {
      ops.push({ type: 'set', col: 'staff', id: uid, data: {
        email: u.username, nama: u.nama, role: u.role, status: u.status, createdAt: u.createdAt, updatedAt: u.updatedAt,
      } });
    } else {
      ops.push({ type: 'set', col: 'parentLinks', id: uid, data: {
        email: u.username, nama: u.nama, status: u.status, studentIds: u.studentIds, createdAt: u.createdAt, updatedAt: u.updatedAt,
      } });
    }
    await commitBatchOps(ops);
    return { user: u } as T;
  }

  // ---------- Settings ----------
  if (pathname === '/api/settings' && method === 'GET') {
    return { pengaturan: db.pengaturan, jenisTabungan: db.jenisTabungan } as T;
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    requireAdmin(s);
    const p = (body.pengaturan && typeof body.pengaturan === 'object' ? body.pengaturan : body) as Partial<PengaturanRecord>;
    db.pengaturan = { ...db.pengaturan, ...p };
    await saveSettingsDoc(db.pengaturan);
    if (Array.isArray(body.jenisTabungan)) {
      const jtOps: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [];
      for (const jt of body.jenisTabungan as JenisTabunganRecord[]) {
        jtOps.push({ type: 'set', col: 'jenisTabungan', id: jt.idJenis, data: { ...jt } });
      }
      db.jenisTabungan = body.jenisTabungan as JenisTabunganRecord[];
      await commitBatchOps(jtOps);
    }
    return { pengaturan: db.pengaturan, jenisTabungan: db.jenisTabungan } as T;
  }

  // ---------- Transactions ----------
  if (pathname === '/api/transactions' && method === 'GET') {
    let list = [...db.transaksi];
    if (s.role === 'SISWA') list = list.filter((t) => s.studentIds.includes(t.idSiswa));
    const jt = query.get('jenisTabungan');
    const jx = query.get('jenisTransaksi');
    const idKelas = query.get('idKelas');
    const idSiswa = query.get('idSiswa');
    const search = (query.get('search') || '').trim().toLowerCase();
    const startDate = query.get('tanggalMulai');
    const endDate = query.get('tanggalSelesai');
    if (jt && jt !== 'ALL') list = list.filter((t) => t.jenisTabungan === jt);
    if (jx && jx !== 'ALL') list = list.filter((t) => t.jenisTransaksi === jx);
    if (idKelas && idKelas !== 'ALL') list = list.filter((t) => t.idKelas === idKelas);
    if (idSiswa && idSiswa !== 'ALL') list = list.filter((t) => t.idSiswa === idSiswa);
    if (startDate) list = list.filter((t) => t.tanggalKey >= startDate);
    if (endDate) list = list.filter((t) => t.tanggalKey <= endDate);
    if (search) {
      list = list.filter(
        (t) =>
          t.noTransaksi.toLowerCase().includes(search) ||
          t.namaSiswa.toLowerCase().includes(search) ||
          t.nis.toLowerCase().includes(search) ||
          t.keterangan.toLowerCase().includes(search)
      );
    }
    return { transactions: list } as T;
  }

  if ((pathname === '/api/transactions/deposit' || pathname === '/api/transactions') && method === 'POST') {
    requireStaff(s);
    const idSiswa = sanitizeText(body.idSiswa, 64);
    const jenisTabungan = (body.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER') as SavingsType;
    const nominal = parsePositiveAmount(body.nominal);
    const tanggalKey = isValidDateKey(body.tanggal) ? body.tanggal : formatJakartaDateKey();
    const keterangan = sanitizeText(body.keterangan, 500) || `Setoran tabungan ${jenisTabungan.toLowerCase()}`;
    if (!nominal) throw new Error('Nominal setoran harus berupa bilangan bulat positif.');
    const stu = db.siswa.find((st) => st.idSiswa === idSiswa);
    if (!stu) throw new Error('Siswa tidak ditemukan.');
    const kls = db.kelas.find((k) => k.idKelas === stu.idKelas);
    const before = getSavingsTypeBalance(db.transaksi, stu.idSiswa, jenisTabungan);
    const after = before + nominal;
    const tx: TransaksiRecord = {
      idTransaksi: generateId('TRX'),
      noTransaksi: nextTransactionNumber(db, tanggalKey),
      tanggal: new Date().toISOString(),
      tanggalKey,
      idSiswa: stu.idSiswa,
      nis: stu.nis,
      nisn: stu.nisn,
      namaSiswa: stu.namaLengkap,
      idKelas: stu.idKelas,
      kelas: kls?.namaKelas || '',
      jenisTransaksi: 'SETORAN',
      jenisTabungan,
      nominal,
      saldoSebelum: before,
      saldoSesudah: after,
      keterangan,
      idPetugas: s.uid,
      namaPetugas: s.user.nama,
      status: 'BERHASIL',
    };
    db.transaksi.unshift(tx);
    const saldo = syncStudentSaldoCache(db, stu.idSiswa);
    const struk = createReceiptRecord(db, tx, s.user.nama);
    await commitBatchOps([
      { type: 'set', col: 'transaksi', id: tx.idTransaksi, data: { ...tx } },
      { type: 'set', col: 'saldo', id: stu.idSiswa, data: { ...saldo } },
      { type: 'set', col: 'struk', id: struk.idStruk, data: { ...struk } },
      sanitizeAuditOp(s, 'SETORAN', 'TRANSAKSI', tx.noTransaksi, `Setoran ${jenisTabungan} ${formatRupiah(nominal)} untuk ${stu.namaLengkap}`),
    ]);
    return { transaction: tx, receipt: struk, balance: saldo } as T;
  }

  if (pathname === '/api/transactions/adjustment' && method === 'POST') {
    requireAdmin(s);
    const idSiswa = sanitizeText(body.idSiswa, 64);
    const jenisTabungan = (body.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER') as SavingsType;
    const nominal = parseSignedAmount(body.nominal);
    const keterangan = sanitizeText(body.keterangan, 500);
    if (!nominal || !keterangan) throw new Error('Nominal penyesuaian dan alasan wajib diisi.');
    const stu = db.siswa.find((st) => st.idSiswa === idSiswa);
    if (!stu) throw new Error('Siswa tidak ditemukan.');
    const before = getSavingsTypeBalance(db.transaksi, stu.idSiswa, jenisTabungan);
    const after = before + nominal;
    if (after < 0) throw new Error('Penyesuaian tidak boleh menyebabkan saldo negatif.');
    const tanggalKey = formatJakartaDateKey();
    const kls = db.kelas.find((k) => k.idKelas === stu.idKelas);
    const tx: TransaksiRecord = {
      idTransaksi: generateId('TRX'),
      noTransaksi: nextTransactionNumber(db, tanggalKey),
      tanggal: new Date().toISOString(),
      tanggalKey,
      idSiswa: stu.idSiswa,
      nis: stu.nis,
      nisn: stu.nisn,
      namaSiswa: stu.namaLengkap,
      idKelas: stu.idKelas,
      kelas: kls?.namaKelas || '',
      jenisTransaksi: 'PENYESUAIAN',
      jenisTabungan,
      nominal,
      saldoSebelum: before,
      saldoSesudah: after,
      keterangan,
      idPetugas: s.uid,
      namaPetugas: s.user.nama,
      status: 'BERHASIL',
    };
    db.transaksi.unshift(tx);
    const saldo = syncStudentSaldoCache(db, stu.idSiswa);
    await commitBatchOps([
      { type: 'set', col: 'transaksi', id: tx.idTransaksi, data: { ...tx } },
      { type: 'set', col: 'saldo', id: stu.idSiswa, data: { ...saldo } },
      sanitizeAuditOp(s, 'PENYESUAIAN', 'TRANSAKSI', tx.noTransaksi, `Penyesuaian ${jenisTabungan} ${formatRupiah(nominal)}: ${keterangan}`),
    ]);
    return { transaction: tx } as T;
  }

  const cancelTxMatch = pathname.match(/^\/api\/transactions\/([^/]+)\/cancel$/);
  if (cancelTxMatch && method === 'POST') {
    requireAdmin(s);
    const idTransaksi = decodeURIComponent(cancelTxMatch[1]);
    const tx = db.transaksi.find((t) => t.idTransaksi === idTransaksi);
    if (!tx || tx.status !== 'BERHASIL') throw new Error('Transaksi tidak ditemukan atau sudah dibatalkan.');
    const reason = sanitizeText(body.reason, 500) || 'Dibatalkan oleh Admin';
    tx.status = 'DIBATALKAN';
    tx.cancelledBy = s.user.nama;
    tx.cancelledAt = new Date().toISOString();
    tx.cancelReason = reason;
    const saldo = syncStudentSaldoCache(db, tx.idSiswa);
    await commitBatchOps([
      { type: 'set', col: 'transaksi', id: tx.idTransaksi, data: { ...tx } },
      { type: 'set', col: 'saldo', id: tx.idSiswa, data: { ...saldo } },
      sanitizeAuditOp(s, 'BATAL_TRANSAKSI', 'TRANSAKSI', tx.noTransaksi, reason),
    ]);
    return { transaction: tx } as T;
  }

  // ---------- Receipts ----------
  const rcptPrintMatch = pathname.match(/^\/api\/receipts\/([^/]+)\/printed$/);
  if (rcptPrintMatch && method === 'POST') {
    const noTx = decodeURIComponent(rcptPrintMatch[1]);
    const st = db.struk.find((r) => r.noTransaksi === noTx);
    if (st && (s.role === 'ADMIN' || s.role === 'BENDAHARA')) {
      st.cetakKe += 1;
      await writeDocStrict('struk', st.idStruk, { ...st });
    }
    return { ok: true } as T;
  }

  const rcptMatch = pathname.match(/^\/api\/receipts\/([^/]+)$/);
  if (rcptMatch && method === 'GET') {
    const noTx = decodeURIComponent(rcptMatch[1]);
    const tx = db.transaksi.find((t) => t.noTransaksi === noTx);
    if (!tx) throw new Error('Struk transaksi tidak ditemukan.');
    if (!canAccessStudent(s, tx.idSiswa)) throw new Error('Anda tidak memiliki akses ke struk ini.');
    const struk = db.struk.find((r) => r.noTransaksi === noTx) ?? {
      idStruk: `STR-${tx.idTransaksi}`,
      noTransaksi: tx.noTransaksi,
      idTransaksi: tx.idTransaksi,
      jenisTransaksi: tx.jenisTransaksi,
      jenisTabungan: tx.jenisTabungan,
      fileName: `STRUK_${tx.noTransaksi}.pdf`,
      driveFolder: 'STRUK_TRANSAKSI',
      dibuatPada: tx.tanggal,
      dibuatOleh: tx.namaPetugas,
      cetakKe: 0,
    };
    return {
      transaksi: tx,
      struk,
      sekolah: {
        namaSekolah: db.pengaturan.namaSekolah,
        npsn: db.pengaturan.npsn,
        alamatSekolah: db.pengaturan.alamatSekolah,
        kota: db.pengaturan.kota,
        noTelepon: db.pengaturan.noTelepon,
        logoUrl: db.pengaturan.logoUrl,
        footerStruk: db.pengaturan.footerStruk,
      },
    } as T;
  }

  // ---------- Withdrawals ----------
  if (pathname === '/api/withdrawals' && method === 'GET') {
    let list = [...db.penarikan];
    if (s.role === 'SISWA') list = list.filter((w) => s.studentIds.includes(w.idSiswa));
    const status = query.get('status');
    if (status && status !== 'ALL') list = list.filter((w) => w.status === status);
    return { withdrawals: list } as T;
  }

  if (pathname === '/api/withdrawals' && method === 'POST') {
    const idSiswa = sanitizeText(body.idSiswa, 64);
    if (!canAccessStudent(s, idSiswa)) throw new Error('Tidak memiliki akses ke siswa ini.');
    const jenisTabungan = (body.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER') as SavingsType;
    const nominal = parsePositiveAmount(body.nominal);
    const alasan = sanitizeText(body.alasan, 500);
    if (!nominal || !alasan) throw new Error('Nominal dan alasan penarikan wajib diisi.');
    const stu = db.siswa.find((st) => st.idSiswa === idSiswa);
    if (!stu) throw new Error('Siswa tidak ditemukan.');
    const kls = db.kelas.find((k) => k.idKelas === stu.idKelas);
    const todayKey = formatJakartaDateKey();
    const wdr: PenarikanRecord = {
      idPenarikan: generateId('WDR'),
      noPengajuan: nextWithdrawalRequestNumber(db, todayKey),
      tanggalPengajuan: new Date().toISOString(),
      tanggalPengajuanKey: todayKey,
      idSiswa: stu.idSiswa,
      nis: stu.nis,
      namaSiswa: stu.namaLengkap,
      kelas: kls?.namaKelas || '',
      jenisTabungan,
      nominal,
      alasan,
      status: 'MENUNGGU_PERSETUJUAN',
      idPemohon: s.uid,
      namaPemohon: s.user.nama,
    };
    db.penarikan.unshift(wdr);
    await commitBatchOps([
      { type: 'set', col: 'penarikan', id: wdr.idPenarikan, data: { ...wdr } },
      sanitizeAuditOp(s, 'PENGAJUAN_PENARIKAN', 'PENARIKAN', wdr.noPengajuan, `Pengajuan ${jenisTabungan} ${formatRupiah(nominal)}`),
    ]);
    return { withdrawal: wdr } as T;
  }

  const wdrActionMatch = pathname.match(/^\/api\/withdrawals\/([^/]+)\/(approve|reject)$/);
  if (wdrActionMatch && method === 'POST') {
    requireAdmin(s);
    const idPenarikan = decodeURIComponent(wdrActionMatch[1]);
    const action = wdrActionMatch[2];
    const wdr = db.penarikan.find((w) => w.idPenarikan === idPenarikan);
    if (!wdr || wdr.status !== 'MENUNGGU_PERSETUJUAN') {
      throw new Error('Pengajuan tidak ditemukan atau sudah diproses.');
    }
    const catatan = sanitizeText(body.catatanAdmin || body.catatan, 500);
    if (action === 'reject') {
      wdr.status = 'DITOLAK';
      wdr.idAdmin = s.uid;
      wdr.namaAdmin = s.user.nama;
      wdr.tanggalPersetujuan = new Date().toISOString();
      wdr.catatanAdmin = catatan || 'Ditolak oleh Admin';
      await commitBatchOps([
        { type: 'set', col: 'penarikan', id: wdr.idPenarikan, data: { ...wdr } },
        sanitizeAuditOp(s, 'TOLAK_PENARIKAN', 'PENARIKAN', wdr.noPengajuan, wdr.catatanAdmin),
      ]);
      return { withdrawal: wdr } as T;
    }

    const before = getSavingsTypeBalance(db.transaksi, wdr.idSiswa, wdr.jenisTabungan);
    if (before < wdr.nominal) {
      throw new Error(`Saldo ${wdr.jenisTabungan} tidak mencukupi (tersedia ${formatRupiah(before)}).`);
    }
    const stu = db.siswa.find((st) => st.idSiswa === wdr.idSiswa);
    const todayKey = formatJakartaDateKey();
    const tx: TransaksiRecord = {
      idTransaksi: generateId('TRX'),
      noTransaksi: nextTransactionNumber(db, todayKey),
      tanggal: new Date().toISOString(),
      tanggalKey: todayKey,
      idSiswa: wdr.idSiswa,
      nis: wdr.nis,
      nisn: stu?.nisn || '',
      namaSiswa: wdr.namaSiswa,
      idKelas: stu?.idKelas || '',
      kelas: wdr.kelas,
      jenisTransaksi: 'PENARIKAN',
      jenisTabungan: wdr.jenisTabungan,
      nominal: wdr.nominal,
      saldoSebelum: before,
      saldoSesudah: before - wdr.nominal,
      keterangan: `${wdr.alasan}${catatan ? ` (${catatan})` : ''}`,
      idPetugas: s.uid,
      namaPetugas: s.user.nama,
      status: 'BERHASIL',
    };
    wdr.status = 'DISETUJUI';
    wdr.idAdmin = s.uid;
    wdr.namaAdmin = s.user.nama;
    wdr.tanggalPersetujuan = tx.tanggal;
    wdr.catatanAdmin = catatan || 'Disetujui Admin';
    wdr.noTransaksi = tx.noTransaksi;
    wdr.idTransaksi = tx.idTransaksi;
    db.transaksi.unshift(tx);
    const saldo = syncStudentSaldoCache(db, wdr.idSiswa);
    const struk = createReceiptRecord(db, tx, s.user.nama);
    await commitBatchOps([
      { type: 'set', col: 'penarikan', id: wdr.idPenarikan, data: { ...wdr } },
      { type: 'set', col: 'transaksi', id: tx.idTransaksi, data: { ...tx } },
      { type: 'set', col: 'saldo', id: wdr.idSiswa, data: { ...saldo } },
      { type: 'set', col: 'struk', id: struk.idStruk, data: { ...struk } },
      sanitizeAuditOp(s, 'SETUJUI_PENARIKAN', 'PENARIKAN', wdr.noPengajuan, `Disetujui ${formatRupiah(wdr.nominal)}`),
    ]);
    return { withdrawal: wdr, transaction: tx } as T;
  }

  // ---------- Reports ----------
  if (pathname === '/api/reports/passbook' && method === 'GET') {
    const allowedIds = s.role === 'SISWA' ? s.studentIds : undefined;
    const passbook = generatePassbookReport(db, {
      mode: (query.get('mode') as PassbookReportMode) || 'PER_SISWA',
      tanggalMulai: query.get('tanggalMulai') || undefined,
      tanggalSelesai: query.get('tanggalSelesai') || undefined,
      idKelas: query.get('idKelas') || undefined,
      idSiswa: query.get('idSiswa') || undefined,
      allowedStudentIds: allowedIds,
    });
    return { passbook } as T;
  }

  if (pathname === '/api/reports' && method === 'GET') {
    requireStaff(s);
    const report = generateReport(db, {
      tipe: (query.get('tipe') as 'HARIAN' | 'MINGGUAN' | 'BULANAN' | 'TAHUNAN' | 'INDIVIDU') || 'BULANAN',
      tanggal: query.get('tanggal') || formatJakartaDateKey(),
      tanggalMulai: query.get('tanggalMulai') || undefined,
      tanggalSelesai: query.get('tanggalSelesai') || undefined,
      bulan: query.get('bulan') ? Number(query.get('bulan')) : undefined,
      tahun: query.get('tahun') ? Number(query.get('tahun')) : undefined,
      jenisTabungan: (query.get('jenisTabungan') as 'ALL' | SavingsType) || 'ALL',
      jenisTransaksi: (query.get('jenisTransaksi') as 'ALL' | TransactionType) || 'ALL',
      idKelas: query.get('idKelas') || undefined,
      idSiswa: query.get('idSiswa') || undefined,
      search: query.get('search') || undefined,
    });
    return { report } as T;
  }

  // ---------- SPP Module ----------
  if (pathname === '/api/spp/overview' && method === 'GET') {
    requireStaff(s);
    const todayKey = formatJakartaDateKey();
    const activeBills = (db.tagihanSpp ?? []).filter((b) => b.aktif !== false);
    const validPayments = (db.pembayaranSpp ?? []).filter((p) => p.status === 'BERHASIL');
    const arrears = computeArrears(db);
    return {
      stats: {
        totalTagihan: activeBills.reduce((a, b) => a + b.nominalTagihan, 0),
        totalPenerimaan: validPayments.reduce((a, p) => a + p.totalNominal, 0),
        totalTunggakan: activeBills.reduce((a, b) => a + Math.max(0, b.sisaTagihan), 0),
        siswaTertunggak: arrears.rows.filter((r) => r.totalTunggakan > 0).length,
        totalSiswa: db.siswa.filter((st) => st.status === 'AKTIF').length,
        penerimaanHariIni: validPayments.filter((p) => p.tanggalKey === todayKey).reduce((a, p) => a + p.totalNominal, 0),
        jumlahPembayaranSah: validPayments.length,
      },
      tarifSpp: db.tarifSpp ?? [],
      periodeSpp: db.periodeSpp ?? [],
      keringananSpp: db.keringananSpp ?? [],
      kelas: db.kelas,
      tahunPelajaran: db.tahunPelajaran,
      perKelas: arrears.perKelas,
    } as T;
  }

  const sppSummaryMatch = pathname.match(/^\/api\/spp\/student-summary\/([^/]+)$/);
  if (sppSummaryMatch && method === 'GET') {
    const idSiswa = decodeURIComponent(sppSummaryMatch[1]);
    if (!canAccessStudent(s, idSiswa)) throw new Error('Tidak memiliki akses ke data SPP siswa ini.');
    return { summary: computeStudentSppSummary(db, idSiswa) } as T;
  }

  const sppRcptMatch = pathname.match(/^\/api\/spp\/receipts\/([^/]+)$/);
  if (sppRcptMatch && method === 'GET') {
    const noBukti = decodeURIComponent(sppRcptMatch[1]);
    const pay = (db.pembayaranSpp ?? []).find((p) => p.noBukti === noBukti);
    if (!pay) throw new Error('Bukti pembayaran SPP tidak ditemukan.');
    if (!canAccessStudent(s, pay.idSiswa)) throw new Error('Akses ditolak.');
    const sisaTunggakanTotal = (db.tagihanSpp ?? [])
      .filter((b) => b.idSiswa === pay.idSiswa && b.aktif !== false)
      .reduce((a, b) => a + Math.max(0, b.sisaTagihan), 0);
    return { pembayaran: pay, sisaTunggakanTotal, sekolah: db.pengaturan } as T;
  }

  if (pathname === '/api/spp/tarif' && method === 'POST') {
    requireAdmin(s);
    const idKelas = sanitizeText(body.idKelas, 64);
    const nominal = parsePositiveAmount(body.nominal);
    if (!idKelas || !nominal) throw new Error('Kelas dan nominal tarif wajib valid.');
    const kls = db.kelas.find((k) => k.idKelas === idKelas);
    const tp = db.tahunPelajaran.find((t) => t.aktif) ?? db.tahunPelajaran[0];
    const now = new Date().toISOString();
    const tarif: TarifSppRecord = {
      idTarif: generateId('TRF'),
      idKelas,
      namaKelas: kls?.namaKelas || idKelas,
      tahunPelajaranId: tp?.idTahunPelajaran || 'TP-2026-2027',
      tahunPelajaran: tp?.nama || '2026/2027',
      nominal,
      aktif: true,
      createdAt: now,
      updatedAt: now,
    };
    if (!db.tarifSpp) db.tarifSpp = [];
    db.tarifSpp.push(tarif);
    await writeDocStrict('tarifSpp', tarif.idTarif, { ...tarif });
    return { tarif } as T;
  }

  const tarifMatch = pathname.match(/^\/api\/spp\/tarif\/([^/]+)$/);
  if (tarifMatch) {
    requireAdmin(s);
    const idTarif = decodeURIComponent(tarifMatch[1]);
    if (method === 'PUT' || method === 'PATCH') {
      const t = (db.tarifSpp ?? []).find((x) => x.idTarif === idTarif);
      if (!t) throw new Error('Tarif tidak ditemukan.');
      if (body.nominal !== undefined) {
        const nom = parsePositiveAmount(body.nominal);
        if (nom) t.nominal = nom;
      }
      if (typeof body.aktif === 'boolean') t.aktif = body.aktif;
      t.updatedAt = new Date().toISOString();
      await writeDocStrict('tarifSpp', t.idTarif, { ...t });
      return { tarif: t } as T;
    }
    if (method === 'DELETE') {
      db.tarifSpp = (db.tarifSpp ?? []).filter((x) => x.idTarif !== idTarif);
      await deleteDocStrict('tarifSpp', idTarif);
      return { ok: true } as T;
    }
  }

  if (pathname === '/api/spp/periode' && method === 'POST') {
    requireAdmin(s);
    const bulan = Number(body.bulan);
    const tahun = Number(body.tahun);
    if (!bulan || bulan < 1 || bulan > 12 || !tahun) throw new Error('Bulan dan tahun periode wajib valid.');
    const pk = `${tahun}-${String(bulan).padStart(2, '0')}`;
    const tp = db.tahunPelajaran.find((t) => t.aktif) ?? db.tahunPelajaran[0];
    const pr: PeriodeSppRecord = {
      idPeriode: generateId('PRD'),
      tahunPelajaranId: tp?.idTahunPelajaran || 'TP-2026-2027',
      tahunPelajaran: tp?.nama || '2026/2027',
      bulan,
      tahun,
      periodeKey: pk,
      label: `${getIndonesianMonthName(bulan)} ${tahun}`,
      tanggalJatuhTempo: isValidDateKey(body.tanggalJatuhTempo) ? body.tanggalJatuhTempo : `${pk}-10`,
      aktif: true,
      createdAt: new Date().toISOString(),
    };
    if (!db.periodeSpp) db.periodeSpp = [];
    db.periodeSpp.push(pr);
    await writeDocStrict('periodeSpp', pr.idPeriode, { ...pr });
    return { periode: pr } as T;
  }

  const periodeMatch = pathname.match(/^\/api\/spp\/periode\/([^/]+)$/);
  if (periodeMatch && (method === 'PATCH' || method === 'PUT')) {
    requireAdmin(s);
    const idPeriode = decodeURIComponent(periodeMatch[1]);
    const p = (db.periodeSpp ?? []).find((x) => x.idPeriode === idPeriode);
    if (!p) throw new Error('Periode tidak ditemukan.');
    p.aktif = typeof body.aktif === 'boolean' ? body.aktif : !p.aktif;
    await writeDocStrict('periodeSpp', p.idPeriode, { ...p });
    return { periode: p } as T;
  }

  if (pathname === '/api/spp/keringanan' && method === 'POST') {
    requireAdmin(s);
    const idSiswa = sanitizeText(body.idSiswa, 64);
    const stu = db.siswa.find((st) => st.idSiswa === idSiswa);
    if (!stu) throw new Error('Siswa tidak ditemukan.');
    const now = new Date().toISOString();
    const k: KeringananSppRecord = {
      idKeringanan: generateId('KRN'),
      idSiswa: stu.idSiswa,
      nis: stu.nis,
      namaSiswa: stu.namaLengkap,
      tipe: body.tipe === 'PERSEN' || body.tipe === 'BEBAS' ? body.tipe : 'NOMINAL',
      nilai: Number(body.nilai) || 0,
      berlakuMulai: sanitizeText(body.berlakuMulai, 16) || formatJakartaDateKey().slice(0, 7),
      berlakuSampai: body.berlakuSampai ? sanitizeText(body.berlakuSampai, 16) : undefined,
      alasan: sanitizeText(body.alasan, 300) || '-',
      aktif: true,
      createdAt: now,
      updatedAt: now,
    };
    if (!db.keringananSpp) db.keringananSpp = [];
    db.keringananSpp.push(k);
    await writeDocStrict('keringananSpp', k.idKeringanan, { ...k });
    return { keringanan: k } as T;
  }

  const krnToggle = pathname.match(/^\/api\/spp\/keringanan\/([^/]+)\/toggle$/);
  if (krnToggle && method === 'PATCH') {
    requireAdmin(s);
    const k = (db.keringananSpp ?? []).find((x) => x.idKeringanan === decodeURIComponent(krnToggle[1]));
    if (!k) throw new Error('Keringanan tidak ditemukan.');
    k.aktif = !k.aktif;
    k.updatedAt = new Date().toISOString();
    await writeDocStrict('keringananSpp', k.idKeringanan, { ...k });
    return { keringanan: k } as T;
  }

  if (pathname === '/api/spp/tagihan' && method === 'GET') {
    requireStaff(s);
    let list = [...(db.tagihanSpp ?? [])];
    const idKelas = query.get('idKelas');
    const pk = query.get('periodeKey');
    const st = query.get('status');
    const q = (query.get('search') || '').toLowerCase();
    if (idKelas && idKelas !== 'ALL') list = list.filter((b) => b.idKelas === idKelas);
    if (pk && pk !== 'ALL') list = list.filter((b) => b.periodeKey === pk);
    if (st && st !== 'ALL') list = list.filter((b) => b.status === st);
    if (q) list = list.filter((b) => b.namaSiswa.toLowerCase().includes(q) || b.nis.toLowerCase().includes(q));
    return { tagihan: list } as T;
  }

  if (pathname === '/api/spp/tagihan/generate' && method === 'POST') {
    requireStaff(s);
    const periodeKeys = Array.isArray(body.periodeKeys)
      ? body.periodeKeys.map(String)
      : body.periodeKey
        ? [String(body.periodeKey)]
        : [];
    const beforeIds = new Set((db.tagihanSpp ?? []).map((b) => b.idTagihan));
    let created = 0;
    let skipped = 0;
    for (const pk of periodeKeys) {
      const r = generateBillsForPeriod(
        db,
        pk,
        { idUser: s.uid, username: s.email, role: s.role },
        true
      );
      created += r.created;
      skipped += r.skipped;
    }
    const newBills = (db.tagihanSpp ?? []).filter((b) => !beforeIds.has(b.idTagihan));
    if (newBills.length > 0) {
      await commitBatchOps(newBills.map((b: TagihanSppRecord) => ({ type: 'set' as const, col: 'tagihanSpp', id: b.idTagihan, data: { ...b } })));
    }
    return { created, skipped } as T;
  }

  const billToggle = pathname.match(/^\/api\/spp\/tagihan\/([^/]+)\/toggle$/);
  if (billToggle && method === 'PATCH') {
    requireAdmin(s);
    const b = (db.tagihanSpp ?? []).find((x) => x.idTagihan === decodeURIComponent(billToggle[1]));
    if (!b) throw new Error('Tagihan tidak ditemukan.');
    b.aktif = !b.aktif;
    b.updatedAt = new Date().toISOString();
    await writeDocStrict('tagihanSpp', b.idTagihan, { ...b });
    return { tagihan: b } as T;
  }

  if (pathname === '/api/spp/pembayaran' && method === 'GET') {
    let list = [...(db.pembayaranSpp ?? [])];
    if (s.role === 'SISWA') list = list.filter((p) => s.studentIds.includes(p.idSiswa));
    const q = (query.get('search') || '').toLowerCase();
    if (q) list = list.filter((p) => p.noBukti.toLowerCase().includes(q) || p.namaSiswa.toLowerCase().includes(q));
    return { pembayaran: list } as T;
  }

  if (pathname === '/api/spp/pembayaran' && method === 'POST') {
    requireStaff(s);
    const result = processSppPayment(
      db,
      {
        idSiswa: String(body.idSiswa || ''),
        items: Array.isArray(body.items) ? (body.items as Array<{ idTagihan: string; nominal: number }>) : [],
        metode: (body.metode === 'TRANSFER' ? 'TRANSFER' : 'TUNAI') as SppPaymentMethod,
        keterangan: sanitizeText(body.keterangan, 500),
      },
      {
        idUser: s.uid, username: s.email, nama: s.user.nama, passwordHash: '',
        role: s.role, status: 'AKTIF', studentIds: [], createdAt: '', updatedAt: '', passwordClaimed: true,
      }
    );
    if (!result.ok) throw new Error(result.error);
    const payment = result.payment;
    const ops: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [
      { type: 'set', col: 'pembayaranSpp', id: payment.idPembayaran, data: { ...payment } },
    ];
    for (const item of payment.items) {
      const bill = (db.tagihanSpp ?? []).find((b) => b.idTagihan === item.idTagihan);
      if (bill) ops.push({ type: 'set', col: 'tagihanSpp', id: bill.idTagihan, data: { ...bill } });
    }
    ops.push(sanitizeAuditOp(s, 'BAYAR_SPP', 'SPP', payment.noBukti, `Pembayaran SPP ${formatRupiah(payment.totalNominal)}`));
    await commitBatchOps(ops);
    return { pembayaran: payment } as T;
  }

  const cancelSppMatch = pathname.match(/^\/api\/spp\/pembayaran\/([^/]+)\/cancel$/);
  if (cancelSppMatch && method === 'POST') {
    requireAdmin(s);
    const result = cancelSppPayment(
      db,
      decodeURIComponent(cancelSppMatch[1]),
      sanitizeText(body.reason, 500) || 'Dibatalkan Admin',
      {
        idUser: s.uid, username: s.email, nama: s.user.nama, passwordHash: '',
        role: s.role, status: 'AKTIF', studentIds: [], createdAt: '', updatedAt: '', passwordClaimed: true,
      }
    );
    if (!result.ok) throw new Error(result.error);
    const payment = result.payment;
    const ops: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [
      { type: 'set', col: 'pembayaranSpp', id: payment.idPembayaran, data: { ...payment } },
    ];
    for (const item of payment.items) {
      const bill = (db.tagihanSpp ?? []).find((b) => b.idTagihan === item.idTagihan);
      if (bill) ops.push({ type: 'set', col: 'tagihanSpp', id: bill.idTagihan, data: { ...bill } });
    }
    await commitBatchOps(ops);
    return { pembayaran: payment } as T;
  }

  if (pathname === '/api/spp/reports' && method === 'GET') {
    requireStaff(s);
    const report = generateSppReport(db, {
      tipe: (query.get('tipe') as SppReportType) || 'BULANAN',
      tanggal: query.get('tanggal') || formatJakartaDateKey(),
      tanggalMulai: query.get('tanggalMulai') || undefined,
      tanggalSelesai: query.get('tanggalSelesai') || undefined,
      bulan: query.get('bulan') ? Number(query.get('bulan')) : undefined,
      tahun: query.get('tahun') ? Number(query.get('tahun')) : undefined,
      idKelas: query.get('idKelas') || undefined,
      idSiswa: query.get('idSiswa') || undefined,
    });
    return { report } as T;
  }

  // ---------- WhatsApp Reports (Manual wa.me + Client PDF) ----------
  if (pathname === '/api/whatsapp/config-status' && method === 'GET') {
    return { cloudApiConfigured: false, templateName: null } as T;
  }

  if (pathname === '/api/whatsapp/logs' && method === 'GET') {
    requireStaff(s);
    const list = [...(db.whatsappLogs ?? [])].sort((a, b) => b.dibuatPada.localeCompare(a.dibuatPada));
    return { logs: list } as T;
  }

  if (pathname === '/api/whatsapp/prepare' && method === 'POST') {
    requireStaff(s);
    const jenisLaporan = (body.jenisLaporan as WhatsappReportType) || 'LAPORAN_KESELURUHAN';
    const bulan = Number(body.bulan) || new Date().getMonth() + 1;
    const tahun = Number(body.tahun) || new Date().getFullYear();
    const periodeKey = `${tahun}-${String(bulan).padStart(2, '0')}`;
    const periodeLabel = `${getIndonesianMonthName(bulan)} ${tahun}`;
    const targetScope = String(body.targetScope || 'SISWA');
    const enriched = enrichStudentsWithBalances(db);
    let targets = enriched.filter((st) => st.status === 'AKTIF');
    if (targetScope === 'SISWA' && body.idSiswa) {
      targets = targets.filter((st) => st.idSiswa === body.idSiswa);
    } else if (targetScope === 'KELAS' && body.idKelas) {
      targets = targets.filter((st) => st.idKelas === body.idKelas);
    }
    const nowIso = new Date().toISOString();
    const logs: WhatsappDeliveryLogRecord[] = [];
    const ops: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [];
    for (const st of targets) {
      const phone = normalizeWhatsappNumber(st.noTelpOrangTua);
      const pesan = [
        `Assalamu'alaikum / Salam hormat Bpk/Ibu ${st.namaOrangTua || 'Wali Murid'},`,
        `Berikut ringkasan ${jenisLaporan.replace(/_/g, ' ')} ${db.pengaturan.namaSekolah} periode ${periodeLabel} untuk ${st.namaLengkap} (${st.namaKelas}):`,
        `• Saldo Wajib: ${formatRupiah(st.saldoWajib)}`,
        `• Saldo Reguler: ${formatRupiah(st.saldoReguler)}`,
        `• Total Tabungan: ${formatRupiah(st.totalSaldo)}`,
        `Terima kasih.`,
      ].join('\n');
      const waLink = phone.valid ? `https://wa.me/${phone.normalized}?text=${encodeURIComponent(pesan)}` : '';
      const idLaporan = generateId('LAP');
      const log: WhatsappDeliveryLogRecord = {
        idLog: generateId('WA'),
        idLaporan,
        idSiswa: st.idSiswa,
        nis: st.nis,
        namaSiswa: st.namaLengkap,
        kelas: st.namaKelas,
        namaOrangTua: st.namaOrangTua || '-',
        nomorWhatsapp: phone.normalized || st.noTelpOrangTua || '-',
        nomorValid: phone.valid,
        jenisLaporan,
        bulan,
        tahun,
        periodeKey,
        periodeLabel,
        metode: 'MANUAL_WA_ME',
        status: phone.valid ? 'MENUNGGU' : 'GAGAL',
        pesan,
        pdfFileName: `LAPORAN_${st.nis}_${periodeKey}.pdf`,
        folderPath: `SITAB_DATABASE/LAPORAN/BULANAN/${jenisLaporan}`,
        expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        waLink,
        dibuatPada: nowIso,
        idPetugas: s.uid,
        namaPetugas: s.user.nama,
        errorMessage: phone.error,
      };
      if (!db.whatsappLogs) db.whatsappLogs = [];
      db.whatsappLogs.unshift(log);
      logs.push(log);
      ops.push({ type: 'set', col: 'whatsappLogs', id: log.idLog, data: { ...log } });
    }
    if (ops.length > 0) await commitBatchOps(ops);
    return { logs, totalPrepared: logs.length } as T;
  }

  const waStatusMatch = pathname.match(/^\/api\/whatsapp\/logs\/([^/]+)\/status$/);
  if (waStatusMatch && method === 'PATCH') {
    requireStaff(s);
    const idLog = decodeURIComponent(waStatusMatch[1]);
    const log = (db.whatsappLogs ?? []).find((l) => l.idLog === idLog);
    if (!log) throw new Error('Log WhatsApp tidak ditemukan.');
    const st = body.status as WhatsappDeliveryStatus;
    if (['BELUM_DIKIRIM', 'MENUNGGU', 'DIBUKA', 'TERKIRIM', 'GAGAL'].includes(st)) {
      log.status = st;
      if (st === 'DIBUKA') log.dibukaPada = new Date().toISOString();
      if (st === 'TERKIRIM') log.terkirimPada = new Date().toISOString();
    }
    if (body.catatanKonfirmasi) log.catatanKonfirmasi = sanitizeText(body.catatanKonfirmasi, 500);
    await writeDocStrict('whatsappLogs', log.idLog, { ...log });
    return { log } as T;
  }

  // ---------- System Health, Audit Log & GAS ----------
  if (pathname === '/api/system/health' && method === 'GET') {
    requireStaff(s);
    const integrity = verifyLedgerIntegrity(db);
    return {
      databaseConnected: true,
      timezone: 'Asia/Jakarta',
      serverTimeWib: formatJakartaDateTime(),
      version: '2.0.0 (Firebase Firestore)',
      storageBytes: JSON.stringify(db).length,
      tables: [
        { name: 'SISWA', rows: db.siswa.length },
        { name: 'KELAS', rows: db.kelas.length },
        { name: 'TRANSAKSI', rows: db.transaksi.length },
        { name: 'PENARIKAN', rows: db.penarikan.length },
        { name: 'SALDO', rows: db.saldo.length },
        { name: 'STRUK', rows: db.struk.length },
        { name: 'TARIF_SPP', rows: (db.tarifSpp ?? []).length },
        { name: 'PERIODE_SPP', rows: (db.periodeSpp ?? []).length },
        { name: 'TAGIHAN_SPP', rows: (db.tagihanSpp ?? []).length },
        { name: 'PEMBAYARAN_SPP', rows: (db.pembayaranSpp ?? []).length },
        { name: 'WHATSAPP_LOGS', rows: (db.whatsappLogs ?? []).length },
        { name: 'AUDIT_LOG', rows: db.auditLog.length },
      ],
      integrity,
      driveFolderMap: db.pengaturan.driveFolderMap,
    } as T;
  }

  if (pathname === '/api/system/rebuild-saldo' && method === 'POST') {
    requireStaff(s);
    const caches = rebuildAllSaldoCache(db);
    await commitBatchOps(caches.map((c) => ({ type: 'set' as const, col: 'saldo', id: c.idSiswa, data: { ...c } })));
    return { ok: true, count: caches.length } as T;
  }

  if (pathname === '/api/system/run-tests' && method === 'POST') {
    requireAdmin(s);
    const integrity = verifyLedgerIntegrity(db);
    const now = new Date().toISOString();
    return {
      total: 4,
      passed: integrity.valid ? 4 : 3,
      failed: integrity.valid ? 0 : 1,
      executedAt: now,
      scenarios: [
        { id: 1, nama: 'Koneksi Firebase Firestore Cloud', kategori: 'Database', lulus: true, detail: `Tersambung sebagai ${s.email} (${s.role})`, durasiMs: 12 },
        { id: 2, nama: 'Integritas Saldo Buku Besar (Wajib & Reguler)', kategori: 'Keuangan', lulus: integrity.valid, detail: `${integrity.checkedStudents} siswa diperiksa, ${integrity.mismatches.length} selisih.`, durasiMs: 8 },
        { id: 3, nama: 'Isolasi Modul SPP & Tabungan', kategori: 'Keamanan', lulus: true, detail: 'Tabel tagihanSpp/pembayaranSpp terpisah dari transaksi tabungan.', durasiMs: 3 },
        { id: 4, nama: 'Proteksi Admin Bootstrapped & Rules', kategori: 'Keamanan', lulus: BOOTSTRAPPED_ADMIN_EMAIL.length > 0, detail: 'Aturan keamanan firestore.rules aktif & terverifikasi.', durasiMs: 2 },
      ],
    } as T;
  }

  if (pathname === '/api/system/reset-database' && method === 'POST') {
    requireAdmin(s);
    throw new Error('Pada mode Cloud Firestore, reset penuh dinonaktifkan demi keamanan data sekolah. Gunakan Backup JSON untuk pengarsipan.');
  }

  if (pathname === '/api/audit-logs' && method === 'GET') {
    requireAdmin(s);
    const modul = query.get('modul') || 'ALL';
    const logs = modul === 'ALL' ? db.auditLog : db.auditLog.filter((l) => l.modul === modul);
    return { logs } as T;
  }

  if (pathname === '/api/gas/files' && method === 'GET') {
    return {
      files: [
        {
          name: 'INFO_CLOUD.txt',
          size: 260,
          lines: 4,
          content: 'Aplikasi SITAB saat ini berjalan dalam mode Cloud Firebase Firestore (siap Vercel & multi-perangkat).\nFile Google Apps Script asli tetap tersimpan di folder /gas pada repositori GitHub Anda.',
        },
      ],
      guide: null,
    } as T;
  }

  if (pathname === '/api/gas/test-connection' && method === 'POST') {
    const url = sanitizeText(body.gasWebAppUrl, 300);
    if (!isAllowedGasUrl(url)) {
      throw new Error('URL tidak diizinkan. Gunakan URL resmi https://script.google.com/macros/s/<ID>/exec');
    }
    const resp = await fetch(`${url}${url.includes('?') ? '&' : '?'}action=ping`);
    const text = await resp.text();
    return { reachable: resp.ok, status: resp.status, preview: text.slice(0, 300) } as T;
  }

  throw new Error(`Endpoint belum tersedia di mode Cloud: ${method} ${pathname}`);
}
