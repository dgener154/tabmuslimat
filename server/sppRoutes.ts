import type { Express, NextFunction, Request, Response } from 'express';
import type {
  SppDiscountType,
  SppPaymentMethod,
  SppReportType,
  UserRecord,
  UserRole,
} from '../shared/types.ts';
import { loadDatabase, saveDatabase } from './db.ts';
import { appendAuditLog } from './ledger.ts';
import { ledgerLock } from './lock.ts';
import {
  cancelSppPayment,
  computeArrears,
  computeStudentSppSummary,
  ensureSppTables,
  generateBillsForPeriod,
  generateSppReport,
  processSppPayment,
  recalculateStudentBills,
  recalculateTagihan,
} from './spp.ts';
import {
  escapeCsvCell,
  formatJakartaDateKey,
  formatJakartaDDMMYYYY,
  generateId,
  getIndonesianMonthName,
  isValidDateKey,
  parsePositiveAmount,
  sanitizeText,
} from './utils.ts';

interface AuthedRequest extends Request {
  user?: UserRecord;
  sessionToken?: string;
}

interface RouteDeps {
  requireAuth: (req: AuthedRequest, res: Response, next: NextFunction) => void;
  requireRoles: (...roles: UserRole[]) => (req: AuthedRequest, res: Response, next: NextFunction) => void;
  canAccessStudent: (user: UserRecord, idSiswa: string) => boolean;
}

const VALID_SPP_REPORTS: SppReportType[] = [
  'HARIAN',
  'MINGGUAN',
  'BULANAN',
  'TAHUNAN',
  'PER_SISWA',
  'PER_KELAS',
  'TUNGGAKAN',
  'PENERIMAAN',
];

export function registerSppRoutes(app: Express, deps: RouteDeps): void {
  const { requireAuth, requireRoles, canAccessStudent } = deps;

  // =========================================================================
  // SPP OVERVIEW (ADMIN & BENDAHARA)
  // =========================================================================
  app.get('/api/spp/overview', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (_req, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    const todayKey = formatJakartaDateKey();
    const arrears = computeArrears(db);
    const validPayments = (db.pembayaranSpp ?? []).filter((p) => p.status === 'BERHASIL');
    const penerimaanHariIni = validPayments
      .filter((p) => p.tanggalKey === todayKey)
      .reduce((sum, p) => sum + p.totalNominal, 0);

    res.json({
      stats: {
        totalTagihan: arrears.totals.totalTagihan,
        totalPenerimaan: arrears.totals.totalPenerimaan,
        totalTunggakan: arrears.totals.totalTunggakan,
        siswaTertunggak: arrears.totals.siswaTertunggak,
        totalSiswa: arrears.totals.totalSiswa,
        penerimaanHariIni,
        jumlahPembayaranSah: validPayments.length,
      },
      tarifSpp: db.tarifSpp ?? [],
      periodeSpp: (db.periodeSpp ?? []).slice().sort((a, b) => a.periodeKey.localeCompare(b.periodeKey)),
      keringananSpp: db.keringananSpp ?? [],
      kelas: db.kelas,
      tahunPelajaran: db.tahunPelajaran,
      perKelas: arrears.perKelas,
    });
  });

  // =========================================================================
  // TARIF SPP (ADMIN WRITE, STAFF READ)
  // =========================================================================
  app.get('/api/spp/tarif', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (_req, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    res.json({ tarif: db.tarifSpp ?? [] });
  });

  app.post('/api/spp/tarif', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const idKelas = sanitizeText(req.body?.idKelas, 60);
      const tahunPelajaranId = sanitizeText(req.body?.tahunPelajaranId, 60);
      const nominal = parsePositiveAmount(req.body?.nominal);

      const kelas = db.kelas.find((k) => k.idKelas === idKelas);
      const tp = db.tahunPelajaran.find((t) => t.idTahunPelajaran === tahunPelajaranId);
      if (!kelas || !tp) {
        res.status(400).json({ error: 'Kelas dan Tahun Pelajaran wajib dipilih.' });
        return;
      }
      if (nominal === null) {
        res.status(400).json({ error: 'Nominal tarif SPP harus berupa angka lebih dari 0.' });
        return;
      }

      const existing = db.tarifSpp!.find(
        (t) => t.idKelas === idKelas && t.tahunPelajaranId === tahunPelajaranId
      );
      if (existing) {
        res.status(409).json({ error: `Tarif SPP untuk Kelas ${kelas.namaKelas} (${tp.nama}) sudah ada. Silakan edit tarif tersebut.` });
        return;
      }

      const now = new Date().toISOString();
      const rec = {
        idTarif: generateId('TRF'),
        idKelas: kelas.idKelas,
        namaKelas: kelas.namaKelas,
        tahunPelajaranId: tp.idTahunPelajaran,
        tahunPelajaran: tp.nama,
        nominal,
        aktif: true,
        createdAt: now,
        updatedAt: now,
      };
      db.tarifSpp!.push(rec);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'TAMBAH_TARIF_SPP',
        modul: 'SPP',
        targetId: rec.idTarif,
        detail: `Menetapkan tarif SPP Kelas ${kelas.namaKelas} (${tp.nama}): Rp ${nominal.toLocaleString('id-ID')}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.status(201).json({ tarif: rec });
    });
  });

  app.put('/api/spp/tarif/:idTarif', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const tarif = db.tarifSpp!.find((t) => t.idTarif === req.params.idTarif);
      if (!tarif) {
        res.status(404).json({ error: 'Tarif SPP tidak ditemukan.' });
        return;
      }
      if (req.body?.nominal !== undefined) {
        const nom = parsePositiveAmount(req.body.nominal);
        if (nom === null) {
          res.status(400).json({ error: 'Nominal tarif harus lebih dari 0.' });
          return;
        }
        tarif.nominal = nom;
      }
      if (typeof req.body?.aktif === 'boolean') {
        tarif.aktif = req.body.aktif;
      }
      tarif.updatedAt = new Date().toISOString();

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'UBAH_TARIF_SPP',
        modul: 'SPP',
        targetId: tarif.idTarif,
        detail: `Memperbarui tarif SPP Kelas ${tarif.namaKelas} (${tarif.tahunPelajaran}) -> Rp ${tarif.nominal.toLocaleString('id-ID')} (${tarif.aktif ? 'AKTIF' : 'NONAKTIF'}).`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ tarif });
    });
  });

  app.delete('/api/spp/tarif/:idTarif', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const idTarif = sanitizeText(req.params.idTarif, 80);
      const idx = db.tarifSpp!.findIndex((t) => t.idTarif === idTarif);
      if (idx === -1) {
        res.status(404).json({ error: 'Tarif SPP tidak ditemukan.' });
        return;
      }
      const [removed] = db.tarifSpp!.splice(idx, 1);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'HAPUS_TARIF_SPP',
        modul: 'SPP',
        targetId: removed.idTarif,
        detail: `Menghapus tarif SPP Kelas ${removed.namaKelas} (${removed.tahunPelajaran}): Rp ${removed.nominal.toLocaleString('id-ID')}. Tagihan & pembayaran yang sudah terbit tetap tersimpan.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({
        ok: true,
        idTarif: removed.idTarif,
        message: `Tarif SPP Kelas ${removed.namaKelas} (${removed.tahunPelajaran}) berhasil dihapus.`,
      });
    });
  });

  // =========================================================================
  // PERIODE SPP (ADMIN WRITE, STAFF READ)
  // =========================================================================
  app.get('/api/spp/periode', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (_req, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    res.json({
      periode: db.periodeSpp!.slice().sort((a, b) => a.periodeKey.localeCompare(b.periodeKey)),
    });
  });

  app.post('/api/spp/periode', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const tahunPelajaranId = sanitizeText(req.body?.tahunPelajaranId, 60);
      const bulan = Math.min(12, Math.max(1, Number(req.body?.bulan || 0)));
      const tahun = Number(req.body?.tahun || 0);
      const tanggalJatuhTempo = isValidDateKey(req.body?.tanggalJatuhTempo) ? req.body.tanggalJatuhTempo : '';
      const autoGenerate = Boolean(req.body?.autoGenerate);

      const tp = db.tahunPelajaran.find((t) => t.idTahunPelajaran === tahunPelajaranId);
      if (!tp || !bulan || tahun < 2020 || tahun > 2040) {
        res.status(400).json({ error: 'Tahun pelajaran, bulan (1–12), dan tahun wajib valid.' });
        return;
      }

      const periodeKey = `${tahun}-${String(bulan).padStart(2, '0')}`;
      if (db.periodeSpp!.some((p) => p.periodeKey === periodeKey)) {
        res.status(409).json({ error: `Periode ${getIndonesianMonthName(bulan)} ${tahun} sudah terdaftar.` });
        return;
      }

      const rec = {
        idPeriode: generateId('PRD'),
        tahunPelajaranId: tp.idTahunPelajaran,
        tahunPelajaran: tp.nama,
        bulan,
        tahun,
        periodeKey,
        label: `${getIndonesianMonthName(bulan)} ${tahun}`,
        tanggalJatuhTempo: tanggalJatuhTempo || `${periodeKey}-10`,
        aktif: true,
        createdAt: new Date().toISOString(),
      };
      db.periodeSpp!.push(rec);

      let genResult = { created: 0, skipped: 0 };
      if (autoGenerate) {
        genResult = generateBillsForPeriod(db, periodeKey, req.user!);
      }

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'TAMBAH_PERIODE_SPP',
        modul: 'SPP',
        targetId: rec.idPeriode,
        detail: `Menambah periode SPP ${rec.label} (jatuh tempo ${rec.tanggalJatuhTempo}).`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.status(201).json({ periode: rec, generated: genResult });
    });
  });

  app.put('/api/spp/periode/:idPeriode', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const period = db.periodeSpp!.find((p) => p.idPeriode === req.params.idPeriode);
      if (!period) {
        res.status(404).json({ error: 'Periode SPP tidak ditemukan.' });
        return;
      }
      if (req.body?.tanggalJatuhTempo !== undefined) {
        if (!isValidDateKey(req.body.tanggalJatuhTempo)) {
          res.status(400).json({ error: 'Format tanggal jatuh tempo harus YYYY-MM-DD.' });
          return;
        }
        period.tanggalJatuhTempo = req.body.tanggalJatuhTempo;
        for (const t of db.tagihanSpp ?? []) {
          if (t.periodeKey === period.periodeKey) {
            t.tanggalJatuhTempo = period.tanggalJatuhTempo;
          }
        }
      }
      if (typeof req.body?.aktif === 'boolean') {
        period.aktif = req.body.aktif;
      }
      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'UBAH_PERIODE_SPP',
        modul: 'SPP',
        targetId: period.idPeriode,
        detail: `Memperbarui periode ${period.label}: jatuh tempo ${period.tanggalJatuhTempo}, status ${period.aktif ? 'AKTIF' : 'NONAKTIF'}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ periode: period });
    });
  });

  // =========================================================================
  // KERINGANAN (DISKON & PEMBEBASAN SPP - ADMIN ONLY)
  // =========================================================================
  app.get('/api/spp/keringanan', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (_req, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    res.json({ keringanan: db.keringananSpp ?? [] });
  });

  app.post('/api/spp/keringanan', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const idSiswa = sanitizeText(req.body?.idSiswa, 60);
      const rawTipe = String(req.body?.tipe || 'NOMINAL').toUpperCase();
      const tipe: SppDiscountType =
        rawTipe === 'BEBAS' || rawTipe === 'PERSEN' ? rawTipe : 'NOMINAL';
      const nilai = tipe === 'BEBAS' ? 100 : Math.max(0, Number(req.body?.nilai || 0));
      const berlakuMulai = sanitizeText(req.body?.berlakuMulai, 7);
      const berlakuSampai = sanitizeText(req.body?.berlakuSampai, 7);
      const alasan = sanitizeText(req.body?.alasan, 200);

      const student = db.siswa.find((s) => s.idSiswa === idSiswa);
      if (!student) {
        res.status(404).json({ error: 'Siswa tidak ditemukan.' });
        return;
      }
      if (!/^\d{4}-\d{2}$/.test(berlakuMulai)) {
        res.status(400).json({ error: 'Bulan mulai berlaku wajib diisi (YYYY-MM).' });
        return;
      }
      if (berlakuSampai && !/^\d{4}-\d{2}$/.test(berlakuSampai)) {
        res.status(400).json({ error: 'Format bulan akhir berlaku harus YYYY-MM.' });
        return;
      }
      if (tipe === 'PERSEN' && (nilai <= 0 || nilai > 100)) {
        res.status(400).json({ error: 'Persentase diskon harus antara 1 sampai 100.' });
        return;
      }
      if (tipe === 'NOMINAL' && nilai <= 0) {
        res.status(400).json({ error: 'Nominal diskon harus lebih dari 0.' });
        return;
      }

      const now = new Date().toISOString();
      const rec = {
        idKeringanan: generateId('KRN'),
        idSiswa: student.idSiswa,
        nis: student.nis,
        namaSiswa: student.namaLengkap,
        tipe,
        nilai,
        berlakuMulai,
        berlakuSampai: berlakuSampai || undefined,
        alasan: alasan || (tipe === 'BEBAS' ? 'Pembebasan SPP' : 'Keringanan SPP'),
        aktif: true,
        createdAt: now,
        updatedAt: now,
      };
      db.keringananSpp!.push(rec);
      recalculateStudentBills(db, student.idSiswa);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'TAMBAH_KERINGANAN_SPP',
        modul: 'SPP',
        targetId: rec.idKeringanan,
        detail: `Menetapkan keringanan ${tipe} (${tipe === 'BEBAS' ? 'Bebas penuh' : tipe === 'PERSEN' ? `${nilai}%` : `Rp ${nilai.toLocaleString('id-ID')}`}) untuk ${student.namaLengkap} mulai ${berlakuMulai}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.status(201).json({ keringanan: rec });
    });
  });

  app.patch('/api/spp/keringanan/:idKeringanan/toggle', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const rec = db.keringananSpp!.find((k) => k.idKeringanan === req.params.idKeringanan);
      if (!rec) {
        res.status(404).json({ error: 'Data keringanan tidak ditemukan.' });
        return;
      }
      rec.aktif = !rec.aktif;
      rec.updatedAt = new Date().toISOString();
      recalculateStudentBills(db, rec.idSiswa);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'UBAH_KERINGANAN_SPP',
        modul: 'SPP',
        targetId: rec.idKeringanan,
        detail: `Mengubah status keringanan ${rec.namaSiswa} menjadi ${rec.aktif ? 'AKTIF' : 'NONAKTIF'}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ keringanan: rec });
    });
  });

  // =========================================================================
  // TAGIHAN SPP
  // =========================================================================
  app.post('/api/spp/tagihan/generate', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const periodeKey = sanitizeText(req.body?.periodeKey, 7);
      if (!/^\d{4}-\d{2}$/.test(periodeKey)) {
        res.status(400).json({ error: 'Pilih periode bulan yang valid (YYYY-MM).' });
        return;
      }
      const result = generateBillsForPeriod(db, periodeKey, req.user!, true);
      if (result.reason) {
        res.status(400).json({ error: result.reason });
        return;
      }
      saveDatabase(db);
      res.json(result);
    });
  });

  app.get('/api/spp/tagihan', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    ensureSppTables(db);

    const idKelas = sanitizeText(req.query.idKelas, 60) || 'ALL';
    const periodeKey = sanitizeText(req.query.periodeKey, 10) || 'ALL';
    const tahunPelajaranId = sanitizeText(req.query.tahunPelajaranId, 60) || 'ALL';
    const status = sanitizeText(req.query.status, 30) || 'ALL';
    let idSiswa = sanitizeText(req.query.idSiswa, 60) || 'ALL';
    const search = sanitizeText(req.query.search, 100).toLowerCase();

    if (req.user!.role === 'SISWA') {
      if (idSiswa !== 'ALL' && !req.user!.studentIds.includes(idSiswa)) {
        res.status(403).json({ error: 'Akses ditolak.' });
        return;
      }
      if (idSiswa === 'ALL' && req.user!.studentIds.length === 1) {
        idSiswa = req.user!.studentIds[0];
      }
    }

    const list = (db.tagihanSpp ?? [])
      .filter((t) => {
        if (req.user!.role === 'SISWA' && !req.user!.studentIds.includes(t.idSiswa)) return false;
        if (idSiswa !== 'ALL' && t.idSiswa !== idSiswa) return false;
        if (idKelas !== 'ALL' && t.idKelas !== idKelas) return false;
        if (periodeKey !== 'ALL' && t.periodeKey !== periodeKey) return false;
        if (tahunPelajaranId !== 'ALL' && t.tahunPelajaranId !== tahunPelajaranId) return false;
        if (status !== 'ALL' && t.status !== status) return false;
        if (search) {
          const hay = `${t.namaSiswa} ${t.nis} ${t.kelas} ${t.bulanLabel}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .map((t) => recalculateTagihan(db, t))
      .sort((a, b) => {
        const pc = a.periodeKey.localeCompare(b.periodeKey);
        if (pc !== 0) return pc;
        return a.namaSiswa.localeCompare(b.namaSiswa, 'id');
      });

    res.json({ tagihan: list });
  });

  app.patch('/api/spp/tagihan/:idTagihan/toggle', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const bill = db.tagihanSpp!.find((t) => t.idTagihan === req.params.idTagihan);
      if (!bill) {
        res.status(404).json({ error: 'Tagihan SPP tidak ditemukan.' });
        return;
      }
      if (bill.totalDibayar > 0 && bill.aktif) {
        res.status(409).json({ error: 'Tagihan yang sudah memiliki pembayaran sah tidak dapat dinonaktifkan.' });
        return;
      }
      bill.aktif = !bill.aktif;
      bill.updatedAt = new Date().toISOString();
      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'UBAH_STATUS_TAGIHAN_SPP',
        modul: 'SPP',
        targetId: bill.idTagihan,
        detail: `Mengubah status tagihan ${bill.namaSiswa} (${bill.bulanLabel}) menjadi ${bill.aktif ? 'AKTIF' : 'NONAKTIF'}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ tagihan: bill });
    });
  });

  // =========================================================================
  // PEMBAYARAN SPP (SINGLE, MULTI-MONTH, INSTALLMENT/CICILAN)
  // =========================================================================
  app.get('/api/spp/pembayaran', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    const idSiswa = sanitizeText(req.query.idSiswa, 60) || 'ALL';
    const search = sanitizeText(req.query.search, 100).toLowerCase();

    if (req.user!.role === 'SISWA' && idSiswa !== 'ALL' && !req.user!.studentIds.includes(idSiswa)) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }

    const list = (db.pembayaranSpp ?? [])
      .filter((p) => {
        if (req.user!.role === 'SISWA' && !req.user!.studentIds.includes(p.idSiswa)) return false;
        if (idSiswa !== 'ALL' && p.idSiswa !== idSiswa) return false;
        if (search) {
          const hay = `${p.noBukti} ${p.namaSiswa} ${p.nis} ${p.kelas} ${p.keterangan}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));

    res.json({ pembayaran: list });
  });

  app.post('/api/spp/pembayaran', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const idSiswa = sanitizeText(req.body?.idSiswa, 60);
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      const items = rawItems.map((it: { idTagihan?: unknown; nominal?: unknown }) => ({
        idTagihan: sanitizeText(it?.idTagihan, 60),
        nominal: Number(it?.nominal || 0),
      }));
      const metode: SppPaymentMethod =
        String(req.body?.metode || 'TUNAI').toUpperCase() === 'TRANSFER' ? 'TRANSFER' : 'TUNAI';
      const keterangan = sanitizeText(req.body?.keterangan, 250);
      const clientRequestId = sanitizeText(req.body?.clientRequestId, 80) || undefined;

      const result = processSppPayment(
        db,
        { idSiswa, items, metode, keterangan, clientRequestId },
        req.user!
      );

      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      if (!result.duplicate) {
        saveDatabase(db);
      }
      res.status(result.duplicate ? 200 : 201).json({
        pembayaran: result.payment,
        duplicate: Boolean(result.duplicate),
      });
    });
  });

  app.post('/api/spp/pembayaran/:idPembayaran/cancel', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      ensureSppTables(db);
      const reason = sanitizeText(req.body?.reason, 250);
      const result = cancelSppPayment(db, req.params.idPembayaran, reason, req.user!);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      saveDatabase(db);
      res.json({ pembayaran: result.payment });
    });
  });

  // =========================================================================
  // STRUK SPP
  // =========================================================================
  app.get('/api/spp/receipts/:noBukti', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    const payment = (db.pembayaranSpp ?? []).find((p) => p.noBukti === req.params.noBukti);
    if (!payment) {
      res.status(404).json({ error: 'Bukti pembayaran SPP tidak ditemukan.' });
      return;
    }
    if (!canAccessStudent(req.user!, payment.idSiswa)) {
      res.status(403).json({ error: 'Anda tidak berhak membuka bukti pembayaran siswa ini.' });
      return;
    }
    const summary = computeStudentSppSummary(db, payment.idSiswa);
    res.json({
      pembayaran: payment,
      sisaTunggakanTotal: summary?.sisaTunggakan ?? 0,
      sekolah: {
        namaSekolah: db.pengaturan.namaSekolah,
        npsn: db.pengaturan.npsn,
        alamatSekolah: db.pengaturan.alamatSekolah,
        kota: db.pengaturan.kota,
        noTelepon: db.pengaturan.noTelepon,
        namaKepalaSekolah: db.pengaturan.namaKepalaSekolah,
        namaBendahara: db.pengaturan.namaBendahara,
        tempatCetak: db.pengaturan.tempatCetak ?? db.pengaturan.kota,
        modeTanggalCetak: db.pengaturan.modeTanggalCetak ?? 'OTOMATIS',
        tanggalCetakManual: db.pengaturan.tanggalCetakManual ?? '',
        logoUrl: db.pengaturan.logoUrl,
        footerStruk: db.pengaturan.footerStruk,
      },
    });
  });

  // =========================================================================
  // MONITORING TUNGGAKAN & STUDENT SUMMARY
  // =========================================================================
  app.get('/api/spp/tunggakan', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (req, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    const data = computeArrears(db, {
      idKelas: sanitizeText(req.query.idKelas, 60) || 'ALL',
      search: sanitizeText(req.query.search, 100),
      periodeKey: sanitizeText(req.query.periodeKey, 10) || 'ALL',
      tahunPelajaranId: sanitizeText(req.query.tahunPelajaranId, 60) || 'ALL',
      status: sanitizeText(req.query.status, 30) || 'ALL',
    });
    res.json(data);
  });

  app.get('/api/spp/student-summary/:idSiswa', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    const idSiswa = req.params.idSiswa;
    if (!canAccessStudent(req.user!, idSiswa)) {
      res.status(403).json({ error: 'Anda tidak berhak mengakses data SPP siswa ini.' });
      return;
    }
    const summary = computeStudentSppSummary(db, idSiswa);
    if (!summary) {
      res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
      return;
    }
    res.json({ summary });
  });

  // =========================================================================
  // LAPORAN SPP (8 JENIS) + EXPORT CSV
  // =========================================================================
  app.get('/api/spp/reports', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    const rawTipe = String(req.query.tipe || 'BULANAN').toUpperCase() as SppReportType;
    const tipe: SppReportType = VALID_SPP_REPORTS.includes(rawTipe) ? rawTipe : 'BULANAN';
    let idSiswa = sanitizeText(req.query.idSiswa, 60) || 'ALL';
    let allowedStudentIds: string[] | undefined;

    if (req.user!.role === 'SISWA') {
      allowedStudentIds = [...req.user!.studentIds];
      if (idSiswa === 'ALL' || !allowedStudentIds.includes(idSiswa)) {
        idSiswa = allowedStudentIds[0] ?? 'NONE';
      }
    }

    const report = generateSppReport(db, {
      tipe,
      tanggal: isValidDateKey(req.query.tanggal) ? req.query.tanggal : formatJakartaDateKey(),
      tanggalMulai: isValidDateKey(req.query.tanggalMulai) ? req.query.tanggalMulai : undefined,
      tanggalSelesai: isValidDateKey(req.query.tanggalSelesai) ? req.query.tanggalSelesai : undefined,
      bulan: req.query.bulan ? Math.min(12, Math.max(1, Number(req.query.bulan))) : undefined,
      tahun: req.query.tahun ? Number(req.query.tahun) : undefined,
      idKelas: req.user!.role === 'SISWA' ? 'ALL' : sanitizeText(req.query.idKelas, 60) || 'ALL',
      idSiswa,
      tahunPelajaranId: sanitizeText(req.query.tahunPelajaranId, 60) || 'ALL',
      allowedStudentIds,
    });

    res.json({ report });
  });

  app.get('/api/spp/reports/export-csv', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (req, res) => {
    const db = loadDatabase();
    ensureSppTables(db);
    const rawTipe = String(req.query.tipe || 'BULANAN').toUpperCase() as SppReportType;
    const tipe: SppReportType = VALID_SPP_REPORTS.includes(rawTipe) ? rawTipe : 'BULANAN';

    const report = generateSppReport(db, {
      tipe,
      tanggal: isValidDateKey(req.query.tanggal) ? req.query.tanggal : formatJakartaDateKey(),
      tanggalMulai: isValidDateKey(req.query.tanggalMulai) ? req.query.tanggalMulai : undefined,
      tanggalSelesai: isValidDateKey(req.query.tanggalSelesai) ? req.query.tanggalSelesai : undefined,
      bulan: req.query.bulan ? Math.min(12, Math.max(1, Number(req.query.bulan))) : undefined,
      tahun: req.query.tahun ? Number(req.query.tahun) : undefined,
      idKelas: sanitizeText(req.query.idKelas, 60) || 'ALL',
      idSiswa: sanitizeText(req.query.idSiswa, 60) || 'ALL',
      tahunPelajaranId: sanitizeText(req.query.tahunPelajaranId, 60) || 'ALL',
    });

    const lines: string[] = [];
    if (tipe === 'TUNGGAKAN') {
      lines.push(['NIS', 'Nama Siswa', 'Kelas', 'Bulan Tertunggak', 'Total Tagihan', 'Total Dibayar', 'Total Tunggakan', 'Status'].map(escapeCsvCell).join(','));
      for (const r of report.rekapTunggakanSiswa) {
        lines.push([
          r.nis,
          r.namaSiswa,
          r.kelas,
          r.jumlahBulanTertunggak,
          r.totalTagihan,
          r.totalDibayar,
          r.totalTunggakan,
          r.statusPenyelesaian,
        ].map(escapeCsvCell).join(','));
      }
    } else if (tipe === 'PER_KELAS') {
      lines.push(['Kelas', 'Jumlah Siswa', 'Siswa Tertunggak', 'Total Tagihan', 'Total Penerimaan', 'Total Tunggakan', 'Persentase Lunas (%)'].map(escapeCsvCell).join(','));
      for (const c of report.rekapPerKelas) {
        lines.push([
          c.namaKelas,
          c.jumlahSiswa,
          c.siswaTertunggak,
          c.totalTagihan,
          c.totalPenerimaan,
          c.totalTunggakan,
          c.persentaseLunas,
        ].map(escapeCsvCell).join(','));
      }
    } else {
      lines.push(['No Bukti', 'Tanggal', 'NIS', 'Nama Siswa', 'Kelas', 'Bulan Dibayar', 'Metode', 'Total Nominal', 'Petugas', 'Status'].map(escapeCsvCell).join(','));
      for (const p of report.pembayaran) {
        lines.push([
          p.noBukti,
          formatJakartaDDMMYYYY(p.tanggalKey),
          p.nis,
          p.namaSiswa,
          p.kelas,
          p.items.map((i) => i.bulanLabel).join('; '),
          p.metode,
          p.totalNominal,
          p.namaPetugas,
          p.status,
        ].map(escapeCsvCell).join(','));
      }
    }

    const csv = `\uFEFF${lines.join('\r\n')}\r\n`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="LAPORAN_SPP_${tipe}_${report.tanggalMulai}.csv"`);
    res.send(csv);
  });
}
