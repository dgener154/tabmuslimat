import type {
  DatabaseSchema,
  KeringananSppRecord,
  PembayaranSppItem,
  PembayaranSppRecord,
  PeriodeSppRecord,
  SppBillStatus,
  SppClassArrearsRow,
  SppPaymentMethod,
  SppReportResult,
  SppReportType,
  SppStudentArrearsRow,
  SppStudentSummary,
  TagihanSppRecord,
  TarifSppRecord,
  UserRecord,
} from '../../shared/types.ts';
import { appendAuditLog } from './browserLedger.ts';
import {
  addDaysToDateKey,
  formatJakartaDateKey,
  formatJakartaDDMMYYYY,
  generateId,
  getIndonesianMonthName,
  getMonthRange,
  getWeekStartMonday,
} from './browserUtils.ts';

export function ensureSppTables(db: DatabaseSchema): boolean {
  let mutated = false;
  if (!Array.isArray(db.tarifSpp)) {
    db.tarifSpp = [];
    mutated = true;
  }
  if (!Array.isArray(db.periodeSpp)) {
    db.periodeSpp = [];
    mutated = true;
  }
  if (!Array.isArray(db.keringananSpp)) {
    db.keringananSpp = [];
    mutated = true;
  }
  if (!Array.isArray(db.tagihanSpp)) {
    db.tagihanSpp = [];
    mutated = true;
  }
  if (!Array.isArray(db.pembayaranSpp)) {
    db.pembayaranSpp = [];
    mutated = true;
  }

  // Initial seed once for brand-new SPP module so Admin/Bendahara/Orang Tua immediately have usable tariffs & monthly periods
  if (
    db.tarifSpp.length === 0 &&
    db.periodeSpp.length === 0 &&
    db.tagihanSpp.length === 0 &&
    db.pembayaranSpp.length === 0 &&
    db.kelas.length > 0
  ) {
    const now = new Date().toISOString();
    const activeTp = db.tahunPelajaran.find((t) => t.aktif) ?? db.tahunPelajaran[0] ?? {
      idTahunPelajaran: 'TP-2026-2027',
      nama: '2026/2027',
    };

    for (const k of db.kelas) {
      const base = k.tingkat === '9' ? 175000 : k.tingkat === '8' ? 160000 : 150000;
      db.tarifSpp.push({
        idTarif: generateId('TRF'),
        idKelas: k.idKelas,
        namaKelas: k.namaKelas,
        tahunPelajaranId: activeTp.idTahunPelajaran,
        tahunPelajaran: activeTp.nama,
        nominal: base,
        aktif: true,
        createdAt: now,
        updatedAt: now,
      });
    }

    // Seed Semester Ganjil periods (Juli – Desember 2026)
    const months = [7, 8, 9, 10, 11, 12];
    const year = 2026;
    for (const m of months) {
      const mStr = String(m).padStart(2, '0');
      const periodeKey = `${year}-${mStr}`;
      db.periodeSpp.push({
        idPeriode: generateId('PRD'),
        tahunPelajaranId: activeTp.idTahunPelajaran,
        tahunPelajaran: activeTp.nama,
        bulan: m,
        tahun: year,
        periodeKey,
        label: `${getIndonesianMonthName(m)} ${year}`,
        tanggalJatuhTempo: `${periodeKey}-10`,
        aktif: true,
        createdAt: now,
      });
    }

    // Auto-generate duplicate-free bills for seeded active periods
    for (const p of db.periodeSpp) {
      generateBillsForPeriod(db, p.periodeKey, {
        idUser: 'SYSTEM',
        username: 'system',
        role: 'SYSTEM',
      }, false);
    }

    mutated = true;
  }

  return mutated;
}

export function findApplicableDiscount(
  db: DatabaseSchema,
  idSiswa: string,
  periodeKey: string
): KeringananSppRecord | null {
  const list = (db.keringananSpp ?? []).filter((k) => {
    if (!k.aktif || k.idSiswa !== idSiswa) return false;
    if (k.berlakuMulai && periodeKey < k.berlakuMulai) return false;
    if (k.berlakuSampai && periodeKey > k.berlakuSampai) return false;
    return true;
  });
  if (list.length === 0) return null;
  // Prioritize BEBAS (full waiver), then most recently updated
  const bebas = list.find((k) => k.tipe === 'BEBAS');
  if (bebas) return bebas;
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

export function computeDiscountAmount(
  nominalAwal: number,
  discount: KeringananSppRecord | null
): { potongan: number; label: string } {
  if (!discount) return { potongan: 0, label: '' };
  if (discount.tipe === 'BEBAS') {
    return { potongan: nominalAwal, label: `Bebas SPP: ${discount.alasan || 'Pembebasan'}` };
  }
  if (discount.tipe === 'PERSEN') {
    const pct = Math.min(100, Math.max(0, Number(discount.nilai || 0)));
    const pot = Math.round((nominalAwal * pct) / 100);
    return { potongan: Math.min(nominalAwal, pot), label: `Diskon ${pct}%: ${discount.alasan || ''}`.trim() };
  }
  const nom = Math.max(0, Math.round(Number(discount.nilai || 0)));
  return {
    potongan: Math.min(nominalAwal, nom),
    label: `Potongan Rp ${nom.toLocaleString('id-ID')}: ${discount.alasan || ''}`.trim(),
  };
}

/**
 * Deterministically recalculates a bill strictly from KERINGANAN_SPP + valid BERHASIL payments.
 * Never trusts cached/client totals.
 */
export function recalculateTagihan(db: DatabaseSchema, tagihan: TagihanSppRecord): TagihanSppRecord {
  const discount = findApplicableDiscount(db, tagihan.idSiswa, tagihan.periodeKey);
  const { potongan, label } = computeDiscountAmount(tagihan.nominalAwal, discount);
  const nominalTagihan = Math.max(0, tagihan.nominalAwal - potongan);

  const paid = (db.pembayaranSpp ?? [])
    .filter((p) => p.status === 'BERHASIL')
    .reduce((sum, p) => {
      const matched = p.items.filter((it) => it.idTagihan === tagihan.idTagihan);
      return sum + matched.reduce((a, b) => a + b.nominal, 0);
    }, 0);

  const totalDibayar = Math.max(0, Math.round(paid));
  const sisaTagihan = Math.max(0, nominalTagihan - totalDibayar);

  let status: SppBillStatus = 'BELUM_BAYAR';
  if (discount?.tipe === 'BEBAS' || nominalTagihan === 0) {
    status = 'DIBEBASKAN';
  } else if (totalDibayar >= nominalTagihan) {
    status = 'LUNAS';
  } else if (totalDibayar > 0) {
    status = 'CICILAN';
  } else {
    status = 'BELUM_BAYAR';
  }

  tagihan.potongan = potongan;
  tagihan.nominalTagihan = nominalTagihan;
  tagihan.totalDibayar = totalDibayar;
  tagihan.sisaTagihan = sisaTagihan;
  tagihan.status = status;
  tagihan.keteranganKeringanan = label || undefined;
  tagihan.updatedAt = new Date().toISOString();
  return tagihan;
}

export function recalculateStudentBills(db: DatabaseSchema, idSiswa: string): void {
  for (const t of db.tagihanSpp ?? []) {
    if (t.idSiswa === idSiswa) {
      recalculateTagihan(db, t);
    }
  }
}

export function findTarifForStudent(
  db: DatabaseSchema,
  idKelas: string,
  tahunPelajaranId: string
): TarifSppRecord | null {
  const list = db.tarifSpp ?? [];
  return (
    list.find((t) => t.aktif && t.idKelas === idKelas && t.tahunPelajaranId === tahunPelajaranId) ??
    list.find((t) => t.aktif && t.idKelas === idKelas) ??
    null
  );
}

export function generateBillsForPeriod(
  db: DatabaseSchema,
  periodeKey: string,
  actor: { idUser: string; username: string; role: string },
  writeAudit = true
): { created: number; skipped: number; reason?: string } {
  const period = (db.periodeSpp ?? []).find((p) => p.periodeKey === periodeKey);
  if (!period) {
    return { created: 0, skipped: 0, reason: `Periode ${periodeKey} belum terdaftar.` };
  }
  if (!period.aktif) {
    return { created: 0, skipped: 0, reason: `Periode ${period.label} sedang nonaktif.` };
  }

  const tagihanList = db.tagihanSpp ?? (db.tagihanSpp = []);
  const kelasMap = new Map(db.kelas.map((k) => [k.idKelas, k.namaKelas]));
  const existingKeys = new Set(tagihanList.map((t) => `${t.idSiswa}::${t.periodeKey}`));

  let created = 0;
  let skipped = 0;
  const now = new Date().toISOString();

  for (const s of db.siswa) {
    if (s.status !== 'AKTIF') continue;
    const dedupKey = `${s.idSiswa}::${periodeKey}`;
    if (existingKeys.has(dedupKey)) {
      skipped++;
      continue;
    }

    const tarif = findTarifForStudent(db, s.idKelas, period.tahunPelajaranId);
    if (!tarif) {
      skipped++;
      continue;
    }

    const bill: TagihanSppRecord = {
      idTagihan: generateId('TGH'),
      idSiswa: s.idSiswa,
      nis: s.nis,
      namaSiswa: s.namaLengkap,
      idKelas: s.idKelas,
      kelas: kelasMap.get(s.idKelas) ?? '-',
      tahunPelajaranId: period.tahunPelajaranId,
      tahunPelajaran: period.tahunPelajaran,
      periodeKey: period.periodeKey,
      bulanLabel: period.label,
      tanggalJatuhTempo: period.tanggalJatuhTempo,
      nominalAwal: tarif.nominal,
      potongan: 0,
      nominalTagihan: tarif.nominal,
      totalDibayar: 0,
      sisaTagihan: tarif.nominal,
      status: 'BELUM_BAYAR',
      aktif: true,
      createdAt: now,
      updatedAt: now,
    };

    recalculateTagihan(db, bill);
    tagihanList.push(bill);
    existingKeys.add(dedupKey);
    created++;
  }

  if (writeAudit) {
    appendAuditLog(db, {
      idUser: actor.idUser,
      username: actor.username,
      role: actor.role,
      aksi: 'GENERATE_TAGIHAN_SPP',
      modul: 'SPP',
      targetId: periodeKey,
      detail: `Generate tagihan SPP ${period.label}: ${created} dibuat, ${skipped} dilewati (sudah ada / tanpa tarif).`,
      status: 'BERHASIL',
    });
  }

  return { created, skipped };
}

/**
 * Generates sequential receipt numbers strictly matching SPP-YYYYMM-00001
 */
export function nextSppReceiptNumber(db: DatabaseSchema, dateKey: string): string {
  const ym = dateKey.slice(0, 7).replace(/-/g, '');
  const prefix = `SPP-${ym}-`;
  let maxSeq = 0;
  for (const p of db.pembayaranSpp ?? []) {
    if (p.noBukti.startsWith(prefix)) {
      const seq = Number(p.noBukti.slice(prefix.length));
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(5, '0')}`;
}

export function processSppPayment(
  db: DatabaseSchema,
  input: {
    idSiswa: string;
    items: Array<{ idTagihan: string; nominal: number }>;
    metode: SppPaymentMethod;
    keterangan?: string;
    clientRequestId?: string;
  },
  actor: UserRecord
): { ok: true; payment: PembayaranSppRecord; duplicate?: boolean } | { ok: false; status: number; error: string } {
  const payList = db.pembayaranSpp ?? (db.pembayaranSpp = []);

  // Idempotency check (prevent double payment submissions)
  if (input.clientRequestId) {
    const existing = payList.find((p) => p.clientRequestId === input.clientRequestId);
    if (existing) {
      return { ok: true, payment: existing, duplicate: true };
    }
  }

  const student = db.siswa.find((s) => s.idSiswa === input.idSiswa);
  if (!student) {
    return { ok: false, status: 404, error: 'Data siswa tidak ditemukan.' };
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return { ok: false, status: 400, error: 'Pilih minimal satu tagihan bulan SPP yang akan dibayar.' };
  }

  const seenBills = new Set<string>();
  const resolvedItems: PembayaranSppItem[] = [];
  let totalNominal = 0;

  for (const reqItem of input.items) {
    if (seenBills.has(reqItem.idTagihan)) {
      return { ok: false, status: 400, error: 'Terdapat tagihan ganda dalam satu transaksi pembayaran.' };
    }
    seenBills.add(reqItem.idTagihan);

    const bill = (db.tagihanSpp ?? []).find((t) => t.idTagihan === reqItem.idTagihan);
    if (!bill) {
      return { ok: false, status: 404, error: 'Tagihan SPP tidak ditemukan.' };
    }
    if (bill.idSiswa !== student.idSiswa) {
      return { ok: false, status: 403, error: 'Tagihan yang dipilih bukan milik siswa tersebut.' };
    }
    if (!bill.aktif) {
      return { ok: false, status: 400, error: `Tagihan bulan ${bill.bulanLabel} sedang dinonaktifkan.` };
    }

    recalculateTagihan(db, bill);
    if (bill.status === 'DIBEBASKAN') {
      return { ok: false, status: 400, error: `Tagihan bulan ${bill.bulanLabel} dibebaskan dari pembayaran.` };
    }
    if (bill.sisaTagihan <= 0) {
      return { ok: false, status: 400, error: `Tagihan bulan ${bill.bulanLabel} sudah lunas.` };
    }

    const nominal = Math.round(Number(reqItem.nominal || 0));
    if (!Number.isFinite(nominal) || nominal <= 0) {
      return { ok: false, status: 400, error: `Nominal pembayaran bulan ${bill.bulanLabel} harus lebih dari Rp 0.` };
    }
    if (nominal > bill.sisaTagihan) {
      return {
        ok: false,
        status: 400,
        error: `Nominal pembayaran bulan ${bill.bulanLabel} melebihi sisa tagihan (Rp ${bill.sisaTagihan.toLocaleString('id-ID')}).`,
      };
    }

    resolvedItems.push({
      idTagihan: bill.idTagihan,
      periodeKey: bill.periodeKey,
      bulanLabel: bill.bulanLabel,
      nominal,
      sisaSebelum: bill.sisaTagihan,
      sisaSesudah: bill.sisaTagihan - nominal,
    });
    totalNominal += nominal;
  }

  const now = new Date();
  const tanggalKey = formatJakartaDateKey(now);
  const kelasMap = new Map(db.kelas.map((k) => [k.idKelas, k.namaKelas]));

  const payment: PembayaranSppRecord = {
    idPembayaran: generateId('SPP'),
    noBukti: nextSppReceiptNumber(db, tanggalKey),
    tanggal: now.toISOString(),
    tanggalKey,
    idSiswa: student.idSiswa,
    nis: student.nis,
    namaSiswa: student.namaLengkap,
    kelas: kelasMap.get(student.idKelas) ?? '-',
    items: resolvedItems,
    totalNominal,
    metode: input.metode === 'TRANSFER' ? 'TRANSFER' : 'TUNAI',
    keterangan:
      input.keterangan?.trim() ||
      `Pembayaran SPP ${resolvedItems.map((i) => i.bulanLabel).join(', ')}`,
    idPetugas: actor.idUser,
    namaPetugas: actor.nama,
    status: 'BERHASIL',
    clientRequestId: input.clientRequestId,
  };

  // Record payment ONLY inside pembayaranSpp (NEVER modifies db.transaksi or db.saldo!)
  payList.push(payment);

  // Recalculate every affected bill strictly from DB records
  for (const item of resolvedItems) {
    const bill = (db.tagihanSpp ?? []).find((t) => t.idTagihan === item.idTagihan);
    if (bill) recalculateTagihan(db, bill);
  }

  appendAuditLog(db, {
    idUser: actor.idUser,
    username: actor.username,
    role: actor.role,
    aksi: 'PEMBAYARAN_SPP',
    modul: 'SPP',
    targetId: payment.noBukti,
    detail: `Mencatat pembayaran SPP ${student.namaLengkap} (${payment.kelas}) sebesar Rp ${totalNominal.toLocaleString('id-ID')} untuk ${resolvedItems.map((i) => i.bulanLabel).join(', ')}. Metode: ${payment.metode}.`,
    status: 'BERHASIL',
  });

  return { ok: true, payment };
}

export function cancelSppPayment(
  db: DatabaseSchema,
  idPembayaran: string,
  reason: string,
  actor: UserRecord
): { ok: true; payment: PembayaranSppRecord } | { ok: false; status: number; error: string } {
  const payment = (db.pembayaranSpp ?? []).find((p) => p.idPembayaran === idPembayaran);
  if (!payment) {
    return { ok: false, status: 404, error: 'Transaksi pembayaran SPP tidak ditemukan.' };
  }
  if (payment.status === 'DIBATALKAN') {
    return { ok: false, status: 409, error: 'Pembayaran ini sudah dibatalkan sebelumnya.' };
  }
  if (!reason.trim()) {
    return { ok: false, status: 400, error: 'Alasan pembatalan wajib diisi.' };
  }

  payment.status = 'DIBATALKAN';
  payment.cancelReason = reason.trim();
  payment.cancelledBy = actor.nama;
  payment.cancelledAt = new Date().toISOString();

  // Recalculate every affected bill so sisaTagihan is restored accurately
  for (const item of payment.items) {
    const bill = (db.tagihanSpp ?? []).find((t) => t.idTagihan === item.idTagihan);
    if (bill) recalculateTagihan(db, bill);
  }

  appendAuditLog(db, {
    idUser: actor.idUser,
    username: actor.username,
    role: actor.role,
    aksi: 'PEMBATALAN_SPP',
    modul: 'SPP',
    targetId: payment.noBukti,
    detail: `Membatalkan pembayaran SPP ${payment.noBukti} (${payment.namaSiswa}) Rp ${payment.totalNominal.toLocaleString('id-ID')}. Alasan: ${reason.trim()}.`,
    status: 'BERHASIL',
  });

  return { ok: true, payment };
}

export function computeStudentSppSummary(db: DatabaseSchema, idSiswa: string): SppStudentSummary | null {
  const student = db.siswa.find((s) => s.idSiswa === idSiswa);
  if (!student) return null;

  const kelasMap = new Map(db.kelas.map((k) => [k.idKelas, k.namaKelas]));
  const tagihan = (db.tagihanSpp ?? [])
    .filter((t) => t.idSiswa === idSiswa && t.aktif)
    .sort((a, b) => a.periodeKey.localeCompare(b.periodeKey));
  tagihan.forEach((t) => recalculateTagihan(db, t));

  const riwayatPembayaran = (db.pembayaranSpp ?? [])
    .filter((p) => p.idSiswa === idSiswa)
    .sort((a, b) => b.tanggal.localeCompare(a.tanggal));

  const totalTagihan = tagihan.reduce((s, t) => s + t.nominalTagihan, 0);
  const totalPembayaran = tagihan.reduce((s, t) => s + t.totalDibayar, 0);
  const sisaTunggakan = tagihan.reduce((s, t) => s + t.sisaTagihan, 0);
  const bulanLunas = tagihan.filter((t) => t.status === 'LUNAS' || t.status === 'DIBEBASKAN').length;
  const bulanBelumLunas = tagihan.filter((t) => t.status === 'BELUM_BAYAR' || t.status === 'CICILAN').length;

  return {
    idSiswa: student.idSiswa,
    nis: student.nis,
    namaSiswa: student.namaLengkap,
    kelas: kelasMap.get(student.idKelas) ?? '-',
    totalTagihan,
    totalPembayaran,
    sisaTunggakan,
    bulanLunas,
    bulanBelumLunas,
    tagihan,
    riwayatPembayaran,
  };
}

export function computeArrears(
  db: DatabaseSchema,
  filters: {
    idKelas?: string;
    search?: string;
    periodeKey?: string;
    tahunPelajaranId?: string;
    status?: string;
  } = {}
): {
  rows: SppStudentArrearsRow[];
  perKelas: SppClassArrearsRow[];
  totals: {
    totalTagihan: number;
    totalPenerimaan: number;
    totalTunggakan: number;
    siswaTertunggak: number;
    totalSiswa: number;
  };
} {
  const searchLower = (filters.search ?? '').trim().toLowerCase();
  const kelasMap = new Map(db.kelas.map((k) => [k.idKelas, k.namaKelas]));

  const relevantBills = (db.tagihanSpp ?? []).filter((t) => {
    if (!t.aktif) return false;
    recalculateTagihan(db, t);
    if (filters.idKelas && filters.idKelas !== 'ALL' && t.idKelas !== filters.idKelas) return false;
    if (filters.periodeKey && filters.periodeKey !== 'ALL' && t.periodeKey !== filters.periodeKey) return false;
    if (filters.tahunPelajaranId && filters.tahunPelajaranId !== 'ALL' && t.tahunPelajaranId !== filters.tahunPelajaranId) return false;
    if (filters.status && filters.status !== 'ALL' && t.status !== filters.status) return false;
    if (searchLower) {
      const hay = `${t.namaSiswa} ${t.nis} ${t.kelas}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const payCountMap = new Map<string, number>();
  for (const p of db.pembayaranSpp ?? []) {
    if (p.status !== 'BERHASIL') continue;
    payCountMap.set(p.idSiswa, (payCountMap.get(p.idSiswa) ?? 0) + 1);
  }

  const byStudent = new Map<string, SppStudentArrearsRow>();
  for (const b of relevantBills) {
    let row = byStudent.get(b.idSiswa);
    if (!row) {
      row = {
        idSiswa: b.idSiswa,
        nis: b.nis,
        namaSiswa: b.namaSiswa,
        idKelas: b.idKelas,
        kelas: b.kelas || kelasMap.get(b.idKelas) || '-',
        tahunPelajaran: b.tahunPelajaran,
        jumlahBulanTertunggak: 0,
        totalTagihan: 0,
        totalDibayar: 0,
        totalTunggakan: 0,
        statusPenyelesaian: 'LUNAS',
        bulanTertunggak: [],
        riwayatPembayaranCount: payCountMap.get(b.idSiswa) ?? 0,
      };
      byStudent.set(b.idSiswa, row);
    }
    row.totalTagihan += b.nominalTagihan;
    row.totalDibayar += b.totalDibayar;
    row.totalTunggakan += b.sisaTagihan;
    if (b.sisaTagihan > 0) {
      row.jumlahBulanTertunggak += 1;
      row.bulanTertunggak.push(b.bulanLabel);
      row.statusPenyelesaian = 'BELUM_LUNAS';
    }
  }

  const rows = Array.from(byStudent.values()).sort((a, b) => {
    if (b.totalTunggakan !== a.totalTunggakan) return b.totalTunggakan - a.totalTunggakan;
    return a.namaSiswa.localeCompare(b.namaSiswa, 'id');
  });

  const classMap = new Map<string, SppClassArrearsRow>();
  for (const row of rows) {
    let cr = classMap.get(row.idKelas);
    if (!cr) {
      cr = {
        idKelas: row.idKelas,
        namaKelas: row.kelas,
        jumlahSiswa: 0,
        siswaTertunggak: 0,
        totalTagihan: 0,
        totalPenerimaan: 0,
        totalTunggakan: 0,
        persentaseLunas: 0,
      };
      classMap.set(row.idKelas, cr);
    }
    cr.jumlahSiswa += 1;
    if (row.totalTunggakan > 0) cr.siswaTertunggak += 1;
    cr.totalTagihan += row.totalTagihan;
    cr.totalPenerimaan += row.totalDibayar;
    cr.totalTunggakan += row.totalTunggakan;
  }

  const perKelas = Array.from(classMap.values()).map((c) => ({
    ...c,
    persentaseLunas: c.totalTagihan > 0 ? Math.round((c.totalPenerimaan / c.totalTagihan) * 1000) / 10 : 100,
  })).sort((a, b) => a.namaKelas.localeCompare(b.namaKelas, 'id'));

  const totals = rows.reduce(
    (acc, r) => ({
      totalTagihan: acc.totalTagihan + r.totalTagihan,
      totalPenerimaan: acc.totalPenerimaan + r.totalDibayar,
      totalTunggakan: acc.totalTunggakan + r.totalTunggakan,
      siswaTertunggak: acc.siswaTertunggak + (r.totalTunggakan > 0 ? 1 : 0),
      totalSiswa: acc.totalSiswa + 1,
    }),
    { totalTagihan: 0, totalPenerimaan: 0, totalTunggakan: 0, siswaTertunggak: 0, totalSiswa: 0 }
  );

  return { rows, perKelas, totals };
}

export function generateSppReport(
  db: DatabaseSchema,
  opts: {
    tipe: SppReportType;
    tanggal?: string;
    tanggalMulai?: string;
    tanggalSelesai?: string;
    bulan?: number;
    tahun?: number;
    idKelas?: string;
    idSiswa?: string;
    tahunPelajaranId?: string;
    allowedStudentIds?: string[];
  }
): SppReportResult {
  const todayKey = opts.tanggal ?? formatJakartaDateKey();
  const [defYear, defMonth] = todayKey.split('-').map(Number);

  let start = todayKey;
  let end = todayKey;
  let periodeLabel = '';

  if (opts.tipe === 'HARIAN') {
    start = opts.tanggalMulai ?? todayKey;
    end = opts.tanggalSelesai ?? start;
    periodeLabel = start === end
      ? `Harian ${formatJakartaDDMMYYYY(start)}`
      : `${formatJakartaDDMMYYYY(start)} – ${formatJakartaDDMMYYYY(end)}`;
  } else if (opts.tipe === 'MINGGUAN') {
    start = opts.tanggalMulai ?? getWeekStartMonday(todayKey);
    end = opts.tanggalSelesai ?? addDaysToDateKey(start, 6);
    periodeLabel = `Minggu ${formatJakartaDDMMYYYY(start)} – ${formatJakartaDDMMYYYY(end)}`;
  } else if (opts.tipe === 'BULANAN') {
    const y = opts.tahun ?? defYear;
    const m = opts.bulan ?? defMonth;
    const r = getMonthRange(y, m);
    start = opts.tanggalMulai ?? r.start;
    end = opts.tanggalSelesai ?? r.end;
    periodeLabel = `${getIndonesianMonthName(m)} ${y}`;
  } else if (opts.tipe === 'TAHUNAN') {
    const y = opts.tahun ?? defYear;
    start = opts.tanggalMulai ?? `${y}-01-01`;
    end = opts.tanggalSelesai ?? `${y}-12-31`;
    periodeLabel = `Tahun ${y}`;
  } else {
    start = opts.tanggalMulai ?? '2000-01-01';
    end = opts.tanggalSelesai ?? '2099-12-31';
    periodeLabel = opts.tanggalMulai && opts.tanggalSelesai
      ? `${formatJakartaDDMMYYYY(start)} – ${formatJakartaDDMMYYYY(end)}`
      : 'Seluruh Periode Aktif';
  }

  const allowedSet = opts.allowedStudentIds ? new Set(opts.allowedStudentIds) : null;
  const studentClassMap = new Map(db.siswa.map((s) => [s.idSiswa, s.idKelas]));

  const payments = (db.pembayaranSpp ?? [])
    .filter((p) => {
      if (p.status !== 'BERHASIL') return false;
      if (allowedSet && !allowedSet.has(p.idSiswa)) return false;
      if (p.tanggalKey < start || p.tanggalKey > end) return false;
      if (opts.idSiswa && opts.idSiswa !== 'ALL' && p.idSiswa !== opts.idSiswa) return false;
      if (opts.idKelas && opts.idKelas !== 'ALL' && studentClassMap.get(p.idSiswa) !== opts.idKelas) return false;
      return true;
    })
    .sort((a, b) => a.tanggal.localeCompare(b.tanggal));

  const bills = (db.tagihanSpp ?? [])
    .filter((t) => {
      if (!t.aktif) return false;
      recalculateTagihan(db, t);
      if (allowedSet && !allowedSet.has(t.idSiswa)) return false;
      if (opts.idSiswa && opts.idSiswa !== 'ALL' && t.idSiswa !== opts.idSiswa) return false;
      if (opts.idKelas && opts.idKelas !== 'ALL' && t.idKelas !== opts.idKelas) return false;
      if (opts.tahunPelajaranId && opts.tahunPelajaranId !== 'ALL' && t.tahunPelajaranId !== opts.tahunPelajaranId) return false;
      return true;
    })
    .sort((a, b) => {
      const pc = a.periodeKey.localeCompare(b.periodeKey);
      if (pc !== 0) return pc;
      return a.namaSiswa.localeCompare(b.namaSiswa, 'id');
    });

  const arrears = computeArrears(db, {
    idKelas: opts.idKelas,
    tahunPelajaranId: opts.tahunPelajaranId,
  });

  const filteredArrearsRows = arrears.rows.filter((r) => {
    if (allowedSet && !allowedSet.has(r.idSiswa)) return false;
    if (opts.idSiswa && opts.idSiswa !== 'ALL' && r.idSiswa !== opts.idSiswa) return false;
    return true;
  });

  const totalPenerimaan = payments.reduce((a, b) => a + b.totalNominal, 0);
  const totalTunai = payments.filter((p) => p.metode === 'TUNAI').reduce((a, b) => a + b.totalNominal, 0);
  const totalTransfer = payments.filter((p) => p.metode === 'TRANSFER').reduce((a, b) => a + b.totalNominal, 0);
  const totalTagihan = bills.reduce((a, b) => a + b.nominalTagihan, 0);
  const totalTunggakan = bills.reduce((a, b) => a + b.sisaTagihan, 0);

  // Build chart series
  const seriGrafik: Array<{ label: string; penerimaan: number; tunggakan: number }> = [];
  if (opts.tipe === 'PER_KELAS' || opts.tipe === 'TUNGGAKAN') {
    for (const c of arrears.perKelas) {
      seriGrafik.push({ label: `Kls ${c.namaKelas}`, penerimaan: c.totalPenerimaan, tunggakan: c.totalTunggakan });
    }
  } else {
    const map = new Map<string, { penerimaan: number; tunggakan: number }>();
    for (const b of bills) {
      const e = map.get(b.periodeKey) ?? { penerimaan: 0, tunggakan: 0 };
      e.penerimaan += b.totalDibayar;
      e.tunggakan += b.sisaTagihan;
      map.set(b.periodeKey, e);
    }
    Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([pk, val]) => {
        const [yy, mm] = pk.split('-').map(Number);
        seriGrafik.push({ label: `${getIndonesianMonthName(mm).slice(0, 3)} ${yy}`, ...val });
      });
  }

  const judulMap: Record<SppReportType, string> = {
    HARIAN: 'LAPORAN PENERIMAAN SPP HARIAN',
    MINGGUAN: 'LAPORAN PENERIMAAN SPP MINGGUAN',
    BULANAN: 'LAPORAN PENERIMAAN SPP BULANAN',
    TAHUNAN: 'LAPORAN PENERIMAAN SPP TAHUNAN',
    PER_SISWA: 'LAPORAN PEMBAYARAN SPP PER SISWA',
    PER_KELAS: 'LAPORAN PEMBAYARAN SPP PER KELAS',
    TUNGGAKAN: 'LAPORAN REKAP TUNGGAKAN SPP',
    PENERIMAAN: 'REKAP PENERIMAAN SPP KESELURUHAN',
  };

  return {
    tipe: opts.tipe,
    judulLaporan: judulMap[opts.tipe],
    periodeLabel,
    tanggalMulai: start,
    tanggalSelesai: end,
    ringkasan: {
      jumlahPembayaran: payments.length,
      totalPenerimaan,
      totalTunai,
      totalTransfer,
      totalTagihan,
      totalTunggakan,
      jumlahSiswaTertunggak: filteredArrearsRows.filter((r) => r.totalTunggakan > 0).length,
      jumlahTagihanLunas: bills.filter((b) => b.status === 'LUNAS').length,
      jumlahTagihanBelumBayar: bills.filter((b) => b.status === 'BELUM_BAYAR').length,
      jumlahTagihanCicilan: bills.filter((b) => b.status === 'CICILAN').length,
      jumlahTagihanDibebaskan: bills.filter((b) => b.status === 'DIBEBASKAN').length,
    },
    pembayaran: payments,
    tagihan: bills,
    rekapTunggakanSiswa: filteredArrearsRows,
    rekapPerKelas: arrears.perKelas,
    seriGrafik,
  };
}
