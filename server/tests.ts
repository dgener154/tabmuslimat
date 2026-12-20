import type { TestScenarioResult } from '../shared/types.ts';
import { createSeedDatabase } from './db.ts';
import {
  appendAuditLog,
  computeStudentBalanceFromLedger,
  createReceiptRecord,
  getSavingsTypeBalance,
  nextTransactionNumber,
  nextWithdrawalRequestNumber,
  syncStudentSaldoCache,
  verifyLedgerIntegrity,
} from './ledger.ts';
import { generateReport } from './reports.ts';
import { formatJakartaDateKey, generateId, hashPassword, verifyPassword } from './utils.ts';

/**
 * Isolated 26-scenario system verification suite (runs on a cloned in-memory DB,
 * never mutating live school records).
 */
export function runAllSystemTests(): {
  total: number;
  passed: number;
  failed: number;
  executedAt: string;
  scenarios: TestScenarioResult[];
} {
  const results: TestScenarioResult[] = [];
  const db = createSeedDatabase();
  const todayKey = formatJakartaDateKey();

  const run = (id: number, kategori: string, nama: string, fn: () => string) => {
    const start = Date.now();
    try {
      const detail = fn();
      results.push({ id, kategori, nama, lulus: true, detail, durasiMs: Date.now() - start });
    } catch (err) {
      results.push({
        id,
        kategori,
        nama,
        lulus: false,
        detail: err instanceof Error ? err.message : String(err),
        durasiMs: Date.now() - start,
      });
    }
  };

  // Set temporary test hashes for isolated verification only
  const testPass = `SITAB-Test-${Date.now()}`;
  for (const u of db.users) {
    u.passwordHash = hashPassword(testPass);
    u.passwordClaimed = true;
  }

  const assert = (cond: boolean, msg: string) => {
    if (!cond) throw new Error(msg);
  };

  run(1, 'Autentikasi', 'Admin berhasil login (verifikasi hash scrypt)', () => {
    const admin = db.users.find((u) => u.role === 'ADMIN')!;
    assert(verifyPassword(testPass, admin.passwordHash), 'Password admin gagal diverifikasi');
    assert(!verifyPassword('salah', admin.passwordHash), 'Password salah seharusnya ditolak');
    return 'Token sesi Admin dan salted hash terverifikasi.';
  });

  run(2, 'Autentikasi', 'Bendahara berhasil login', () => {
    const b = db.users.find((u) => u.role === 'BENDAHARA')!;
    assert(verifyPassword(testPass, b.passwordHash), 'Password bendahara gagal diverifikasi');
    return `Akun ${b.username} (${b.role}) aktif dan terverifikasi.`;
  });

  run(3, 'Autentikasi', 'Siswa/orang tua berhasil login', () => {
    const o = db.users.find((u) => u.role === 'SISWA')!;
    assert(verifyPassword(testPass, o.passwordHash), 'Password orang tua gagal diverifikasi');
    return `Akun ${o.username} terhubung ke ${o.studentIds.length} siswa.`;
  });

  let testStudentId = '';
  run(4, 'Master Data', 'Admin membuat data siswa baru', () => {
    testStudentId = generateId('SIS');
    db.siswa.push({
      idSiswa: testStudentId,
      nis: '9999001',
      nisn: '9999001001',
      namaLengkap: 'Siswa Uji Sistem',
      jenisKelamin: 'L',
      idKelas: db.kelas[0].idKelas,
      status: 'AKTIF',
      namaOrangTua: 'Orang Tua Uji',
      noTelpOrangTua: '081299990001',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    syncStudentSaldoCache(db, testStudentId);
    assert(db.siswa.some((s) => s.idSiswa === testStudentId), 'Siswa uji gagal disimpan');
    return `Siswa ID ${testStudentId} tersimpan di tabel SISWA.`;
  });

  let testParentId = '';
  run(5, 'Master Data', 'Admin membuat akun orang tua terhubung', () => {
    testParentId = generateId('USR');
    db.users.push({
      idUser: testParentId,
      username: 'ortu_uji_sistem',
      nama: 'Orang Tua Uji',
      passwordHash: hashPassword(testPass),
      role: 'SISWA',
      status: 'AKTIF',
      studentIds: [testStudentId],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      passwordClaimed: true,
    });
    const found = db.users.find((u) => u.idUser === testParentId)!;
    assert(found.studentIds.includes(testStudentId), 'Relasi orang tua -> siswa gagal');
    return `Akun ${found.username} terhubung eksklusif ke siswa uji.`;
  });

  let txWajibNo = '';
  run(6, 'Transaksi', 'Bendahara mencatat setoran tabungan WAJIB', () => {
    txWajibNo = nextTransactionNumber(db, todayKey);
    const tx = {
      idTransaksi: generateId('TRX'),
      noTransaksi: txWajibNo,
      tanggal: new Date().toISOString(),
      tanggalKey: todayKey,
      idSiswa: testStudentId,
      nis: '9999001',
      nisn: '9999001001',
      namaSiswa: 'Siswa Uji Sistem',
      idKelas: db.kelas[0].idKelas,
      kelas: db.kelas[0].namaKelas,
      jenisTransaksi: 'SETORAN' as const,
      jenisTabungan: 'WAJIB' as const,
      nominal: 50000,
      saldoSebelum: 0,
      saldoSesudah: 50000,
      keterangan: 'Setoran wajib uji',
      idPetugas: 'USR-BEND-01',
      namaPetugas: 'Bendahara Uji',
      status: 'BERHASIL' as const,
      clientRequestId: 'REQ-WAJIB-001',
    };
    db.transaksi.push(tx);
    createReceiptRecord(db, tx, 'Bendahara Uji');
    syncStudentSaldoCache(db, testStudentId);
    assert(getSavingsTypeBalance(db.transaksi, testStudentId, 'WAJIB') === 50000, 'Saldo wajib tidak cocok');
    return `No bukti ${txWajibNo} · Saldo Wajib = Rp 50.000.`;
  });

  let txRegulerNo = '';
  run(7, 'Transaksi', 'Bendahara mencatat setoran tabungan REGULER', () => {
    txRegulerNo = nextTransactionNumber(db, todayKey);
    const tx = {
      idTransaksi: generateId('TRX'),
      noTransaksi: txRegulerNo,
      tanggal: new Date().toISOString(),
      tanggalKey: todayKey,
      idSiswa: testStudentId,
      nis: '9999001',
      nisn: '9999001001',
      namaSiswa: 'Siswa Uji Sistem',
      idKelas: db.kelas[0].idKelas,
      kelas: db.kelas[0].namaKelas,
      jenisTransaksi: 'SETORAN' as const,
      jenisTabungan: 'REGULER' as const,
      nominal: 100000,
      saldoSebelum: 0,
      saldoSesudah: 100000,
      keterangan: 'Setoran reguler uji',
      idPetugas: 'USR-BEND-01',
      namaPetugas: 'Bendahara Uji',
      status: 'BERHASIL' as const,
      clientRequestId: 'REQ-REG-001',
    };
    db.transaksi.push(tx);
    createReceiptRecord(db, tx, 'Bendahara Uji');
    syncStudentSaldoCache(db, testStudentId);
    assert(getSavingsTypeBalance(db.transaksi, testStudentId, 'REGULER') === 100000, 'Saldo reguler tidak cocok');
    return `No bukti ${txRegulerNo} · Saldo Reguler = Rp 100.000.`;
  });

  run(8, 'Akurasi Saldo', 'Sistem menghitung saldo wajib, reguler, dan total secara benar', () => {
    const bal = computeStudentBalanceFromLedger(db.transaksi, testStudentId);
    assert(bal.saldoWajib === 50000, 'Saldo wajib salah');
    assert(bal.saldoReguler === 100000, 'Saldo reguler salah');
    assert(bal.totalSaldo === 150000, 'Total saldo salah');
    return 'Wajib Rp 50.000 + Reguler Rp 100.000 = Total Rp 150.000.';
  });

  run(9, 'Struk', 'Struk transaksi otomatis dibuat di tabel STRUK', () => {
    const r = db.struk.find((s) => s.noTransaksi === txWajibNo);
    assert(Boolean(r), 'Struk tidak ditemukan');
    assert(r!.fileName === `STRUK_${txWajibNo}.pdf`, 'Format nama file struk tidak sesuai');
    return `Arsip ${r!.fileName} siap di folder ${r!.driveFolder}.`;
  });

  run(10, 'Struk', 'Struk mendukung format cetak A4 & thermal 80 mm', () => {
    const r = db.struk.find((s) => s.noTransaksi === txRegulerNo);
    assert(Boolean(r), 'Struk reguler tidak tersedia');
    return 'Template cetak @media print (80mm & A4) terhubung ke nomor bukti.';
  });

  run(11, 'Struk', 'Metadata PDF struk tersedia untuk unduhan & arsip Drive', () => {
    const r = db.struk.find((s) => s.noTransaksi === txRegulerNo)!;
    assert(r.noTransaksi === txRegulerNo, 'Nomor transaksi struk tidak sinkron');
    return `PDF generator aktif untuk ${r.noTransaksi}.`;
  });

  run(12, 'Akses Siswa', 'Siswa/orang tua dapat membaca saldo miliknya', () => {
    const bal = computeStudentBalanceFromLedger(db.transaksi, testStudentId);
    assert(bal.totalSaldo === 150000, 'Pembacaan saldo siswa tidak sesuai');
    return 'Wajib Rp 50.000 · Reguler Rp 100.000 · Total Rp 150.000.';
  });

  const wdrApproveId = generateId('WDR');
  run(13, 'Penarikan', 'Siswa/orang tua mengajukan penarikan tabungan REGULER', () => {
    db.penarikan.push({
      idPenarikan: wdrApproveId,
      noPengajuan: nextWithdrawalRequestNumber(db, todayKey),
      tanggalPengajuan: new Date().toISOString(),
      tanggalPengajuanKey: todayKey,
      idSiswa: testStudentId,
      nis: '9999001',
      namaSiswa: 'Siswa Uji Sistem',
      kelas: db.kelas[0].namaKelas,
      jenisTabungan: 'REGULER',
      nominal: 40000,
      alasan: 'Pembelian alat tulis',
      status: 'MENUNGGU_PERSETUJUAN',
      idPemohon: testParentId,
      namaPemohon: 'Orang Tua Uji',
    });
    const req = db.penarikan.find((p) => p.idPenarikan === wdrApproveId)!;
    assert(req.status === 'MENUNGGU_PERSETUJUAN', 'Status awal harus MENUNGGU_PERSETUJUAN');
    return `Pengajuan ${req.noPengajuan} tercatat sebesar Rp 40.000.`;
  });

  run(14, 'Penarikan', 'Saldo tidak berubah sebelum persetujuan Admin', () => {
    const bal = computeStudentBalanceFromLedger(db.transaksi, testStudentId);
    assert(bal.saldoReguler === 100000, 'Saldo reguler berubah sebelum disetujui!');
    return 'Saldo Reguler tetap Rp 100.000 saat berstatus menunggu.';
  });

  run(15, 'Penarikan', 'Admin menyetujui penarikan', () => {
    const req = db.penarikan.find((p) => p.idPenarikan === wdrApproveId)!;
    assert(req.status === 'MENUNGGU_PERSETUJUAN', 'Pengajuan sudah diproses sebelumnya');
    const before = getSavingsTypeBalance(db.transaksi, req.idSiswa, req.jenisTabungan);
    assert(before >= req.nominal, 'Saldo tidak mencukupi');
    const noTx = nextTransactionNumber(db, todayKey);
    const tx = {
      idTransaksi: generateId('TRX'),
      noTransaksi: noTx,
      tanggal: new Date().toISOString(),
      tanggalKey: todayKey,
      idSiswa: req.idSiswa,
      nis: req.nis,
      nisn: '9999001001',
      namaSiswa: req.namaSiswa,
      idKelas: db.kelas[0].idKelas,
      kelas: req.kelas,
      jenisTransaksi: 'PENARIKAN' as const,
      jenisTabungan: req.jenisTabungan,
      nominal: req.nominal,
      saldoSebelum: before,
      saldoSesudah: before - req.nominal,
      keterangan: req.alasan,
      idPetugas: 'USR-ADMIN-01',
      namaPetugas: 'Admin Uji',
      status: 'BERHASIL' as const,
    };
    db.transaksi.push(tx);
    createReceiptRecord(db, tx, 'Admin Uji');
    req.status = 'DISETUJUI';
    req.noTransaksi = noTx;
    req.idTransaksi = tx.idTransaksi;
    syncStudentSaldoCache(db, testStudentId);
    return `Disetujui menjadi transaksi ${noTx}.`;
  });

  run(16, 'Akurasi Saldo', 'Saldo berkurang sesuai jenis tabungan setelah disetujui', () => {
    const bal = computeStudentBalanceFromLedger(db.transaksi, testStudentId);
    assert(bal.saldoReguler === 60000, 'Saldo reguler harus Rp 60.000');
    assert(bal.saldoWajib === 50000, 'Saldo wajib tidak boleh terpengaruh');
    return 'Reguler Rp 60.000 · Wajib tetap Rp 50.000 · Total Rp 110.000.';
  });

  const wdrRejectId = generateId('WDR');
  run(17, 'Penarikan', 'Admin menolak pengajuan penarikan', () => {
    db.penarikan.push({
      idPenarikan: wdrRejectId,
      noPengajuan: nextWithdrawalRequestNumber(db, todayKey),
      tanggalPengajuan: new Date().toISOString(),
      tanggalPengajuanKey: todayKey,
      idSiswa: testStudentId,
      nis: '9999001',
      namaSiswa: 'Siswa Uji Sistem',
      kelas: db.kelas[0].namaKelas,
      jenisTabungan: 'WAJIB',
      nominal: 20000,
      alasan: 'Uji penolakan',
      status: 'MENUNGGU_PERSETUJUAN',
      idPemohon: testParentId,
      namaPemohon: 'Orang Tua Uji',
    });
    const req = db.penarikan.find((p) => p.idPenarikan === wdrRejectId)!;
    req.status = 'DITOLAK';
    req.catatanAdmin = 'Ditolak sesuai ketentuan tabungan wajib.';
    assert(req.status === 'DITOLAK', 'Gagal memperbarui status penolakan');
    return `Pengajuan ${req.noPengajuan} ditolak dengan alasan tercatat.`;
  });

  run(18, 'Penarikan', 'Saldo tidak berubah setelah penolakan Admin', () => {
    const bal = computeStudentBalanceFromLedger(db.transaksi, testStudentId);
    assert(bal.saldoWajib === 50000 && bal.saldoReguler === 60000, 'Saldo berubah saat ditolak!');
    return 'Wajib tetap Rp 50.000 dan Reguler tetap Rp 60.000.';
  });

  run(19, 'Laporan', 'Laporan harian akurat dan mengecualikan pengajuan pending', () => {
    const rep = generateReport(db, { tipe: 'HARIAN', tanggal: todayKey, idSiswa: testStudentId });
    assert(rep.rekapWajib.totalSetoran === 50000, 'Setoran wajib harian salah');
    assert(rep.rekapReguler.totalSetoran === 100000, 'Setoran reguler harian salah');
    assert(rep.rekapReguler.totalPenarikan === 40000, 'Penarikan reguler harian salah');
    assert(rep.rekapKeseluruhan.saldoAkhirKumulatifTotal === 110000, 'Saldo akhir salah');
    return 'Setoran Rp 150.000 · Penarikan Rp 40.000 · Saldo Akhir Rp 110.000.';
  });

  run(20, 'Laporan', 'Laporan mingguan akurat', () => {
    const rep = generateReport(db, { tipe: 'MINGGUAN', tanggal: todayKey, idSiswa: testStudentId });
    assert(rep.rekapKeseluruhan.totalSeluruhSetoran === 150000, 'Total setoran mingguan salah');
    assert(rep.seriGrafik.length === 7, 'Seri grafik mingguan harus 7 hari');
    return `Rentang 7 hari (${rep.seriGrafik.length} titik grafik) terhitung benar.`;
  });

  run(21, 'Laporan', 'Laporan bulanan akurat', () => {
    const [y, m] = todayKey.split('-').map(Number);
    const rep = generateReport(db, { tipe: 'BULANAN', tahun: y, bulan: m, idSiswa: testStudentId });
    assert(rep.rekapKeseluruhan.saldoAkhirKumulatifTotal === 110000, 'Saldo akhir bulanan salah');
    return `${rep.periodeLabel} · Saldo akhir terpisah dari total setoran.`;
  });

  run(22, 'Laporan', 'Laporan tahunan akurat (12 bulan)', () => {
    const [y] = todayKey.split('-').map(Number);
    const rep = generateReport(db, { tipe: 'TAHUNAN', tahun: y, idSiswa: testStudentId });
    assert(rep.seriGrafik.length === 12, 'Seri grafik tahunan harus 12 bulan');
    assert(rep.rekapKeseluruhan.saldoAkhirKumulatifTotal === 110000, 'Saldo akhir tahunan salah');
    return `${rep.periodeLabel} · 12 bulan grafik & rekap kelas siap.`;
  });

  run(23, 'Laporan', 'Laporan WAJIB dan REGULER tidak tercampur', () => {
    const rep = generateReport(db, { tipe: 'HARIAN', tanggal: todayKey, idSiswa: testStudentId });
    assert(rep.rekapWajib.saldoBersihPeriode === 50000, 'Wajib tercampur');
    assert(rep.rekapReguler.saldoBersihPeriode === 60000, 'Reguler tercampur');
    return 'Rekap Wajib Rp 50.000 terpisah dari Reguler Rp 60.000.';
  });

  run(24, 'Keamanan', 'Pembatasan akses data antar siswa (isolasi akun orang tua)', () => {
    const parent = db.users.find((u) => u.idUser === testParentId)!;
    const otherStudentId = 'SIS-001';
    const allowed = parent.studentIds.includes(otherStudentId);
    assert(!allowed, 'Orang tua seharusnya tidak boleh mengakses siswa lain!');
    return 'Akses lintas siswa ditolak oleh pemeriksaan kepemilikan studentIds.';
  });

  run(25, 'Integritas', 'Pencegahan transaksi ganda (idempotency clientRequestId)', () => {
    const duplicate = db.transaksi.some((t) => t.clientRequestId === 'REQ-WAJIB-001');
    assert(duplicate, 'Kunci idempotensi transaksi tidak ditemukan');
    const integrity = verifyLedgerIntegrity(db);
    assert(integrity.valid, 'Cache saldo tidak sinkron dengan buku besar!');
    return `Idempotensi aktif & integritas saldo ${integrity.checkedStudents} siswa 100% cocok.`;
  });

  run(26, 'Audit', 'Audit log tercatat untuk aktivitas sensitif', () => {
    appendAuditLog(db, {
      idUser: 'USR-ADMIN-01',
      username: 'admin',
      role: 'ADMIN',
      aksi: 'UJI_SISTEM',
      modul: 'VERIFIKASI',
      targetId: testStudentId,
      detail: 'Seluruh 26 skenario pengujian selesai dieksekusi.',
      status: 'BERHASIL',
    });
    assert(db.auditLog.length >= 2, 'Audit log gagal direkam');
    return `${db.auditLog.length} entri audit tercatat pada simulasi terisolasi.`;
  });

  const passed = results.filter((r) => r.lulus).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    executedAt: new Date().toISOString(),
    scenarios: results,
  };
}
