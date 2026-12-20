import type {
  AuditLogRecord,
  DatabaseSchema,
  SaldoCacheRecord,
  SavingsType,
  StudentWithBalance,
  TransaksiRecord,
  TransactionType,
} from '../../shared/types.ts';
import {
  addDaysToDateKey,
  formatJakartaDateKey,
  formatJakartaDateKeyCompact,
  generateId,
  getMonthRange,
  getWeekStartMonday,
} from './browserUtils.ts';

/**
 * Authoritative balance calculator reading strictly from BERHASIL transactions.
 * Tabungan WAJIB and Tabungan REGULER are always computed separately.
 *
 * Rumus:
 * Saldo Wajib   = Total Setoran Wajib - Total Penarikan Wajib + Penyesuaian Wajib
 * Saldo Reguler = Total Setoran Reguler - Total Penarikan Reguler + Penyesuaian Reguler
 * Total Saldo   = Saldo Wajib + Saldo Reguler
 */
export function computeStudentBalanceFromLedger(
  transaksi: TransaksiRecord[],
  idSiswa: string
): SaldoCacheRecord {
  let totalSetoranWajib = 0;
  let totalPenarikanWajib = 0;
  let totalPenyesuaianWajib = 0;
  let totalSetoranReguler = 0;
  let totalPenarikanReguler = 0;
  let totalPenyesuaianReguler = 0;

  for (const tx of transaksi) {
    if (tx.idSiswa !== idSiswa || tx.status !== 'BERHASIL') continue;

    if (tx.jenisTabungan === 'WAJIB') {
      if (tx.jenisTransaksi === 'SETORAN') totalSetoranWajib += tx.nominal;
      else if (tx.jenisTransaksi === 'PENARIKAN') totalPenarikanWajib += tx.nominal;
      else if (tx.jenisTransaksi === 'PENYESUAIAN') totalPenyesuaianWajib += tx.nominal;
    } else {
      if (tx.jenisTransaksi === 'SETORAN') totalSetoranReguler += tx.nominal;
      else if (tx.jenisTransaksi === 'PENARIKAN') totalPenarikanReguler += tx.nominal;
      else if (tx.jenisTransaksi === 'PENYESUAIAN') totalPenyesuaianReguler += tx.nominal;
    }
  }

  const saldoWajib = totalSetoranWajib - totalPenarikanWajib + totalPenyesuaianWajib;
  const saldoReguler = totalSetoranReguler - totalPenarikanReguler + totalPenyesuaianReguler;

  return {
    idSiswa,
    saldoWajib,
    saldoReguler,
    totalSaldo: saldoWajib + saldoReguler,
    totalSetoranWajib,
    totalPenarikanWajib,
    totalPenyesuaianWajib,
    totalSetoranReguler,
    totalPenarikanReguler,
    totalPenyesuaianReguler,
    updatedAt: new Date().toISOString(),
  };
}

export function getSavingsTypeBalance(
  transaksi: TransaksiRecord[],
  idSiswa: string,
  jenisTabungan: SavingsType
): number {
  const bal = computeStudentBalanceFromLedger(transaksi, idSiswa);
  return jenisTabungan === 'WAJIB' ? bal.saldoWajib : bal.saldoReguler;
}

export function rebuildAllSaldoCache(db: DatabaseSchema): SaldoCacheRecord[] {
  const caches = db.siswa.map((s) => computeStudentBalanceFromLedger(db.transaksi, s.idSiswa));
  db.saldo = caches;
  return caches;
}

export function syncStudentSaldoCache(db: DatabaseSchema, idSiswa: string): SaldoCacheRecord {
  const fresh = computeStudentBalanceFromLedger(db.transaksi, idSiswa);
  const idx = db.saldo.findIndex((c) => c.idSiswa === idSiswa);
  if (idx >= 0) db.saldo[idx] = fresh;
  else db.saldo.push(fresh);
  return fresh;
}

export function getActivePeriodRange(db: DatabaseSchema, refDateKey?: string): { start: string; end: string; label: string } {
  const todayKey = refDateKey ?? formatJakartaDateKey();
  const freq = db.pengaturan.frekuensiWajib;
  if (freq === 'HARIAN') {
    return { start: todayKey, end: todayKey, label: `Harian (${todayKey})` };
  }
  if (freq === 'MINGGUAN') {
    const start = getWeekStartMonday(todayKey);
    const end = addDaysToDateKey(start, 6);
    return { start, end, label: `Mingguan (${start} s/d ${end})` };
  }
  const [y, m] = todayKey.split('-').map(Number);
  const range = getMonthRange(y, m);
  return { start: range.start, end: range.end, label: `Bulanan (${y}-${String(m).padStart(2, '0')})` };
}

export function enrichStudentsWithBalances(db: DatabaseSchema, refDateKey?: string): StudentWithBalance[] {
  const kelasMap = new Map(db.kelas.map((k) => [k.idKelas, k]));
  const period = getActivePeriodRange(db, refDateKey);
  const wajibConfig = db.jenisTabungan.find((j) => j.kode === 'WAJIB');
  const wajibTarget = wajibConfig?.nominalWajib ?? db.pengaturan.nominalWajibDefault;

  return db.siswa.map((s) => {
    const bal = computeStudentBalanceFromLedger(db.transaksi, s.idSiswa);
    const kls = kelasMap.get(s.idKelas);

    let wajibPeriodeIni = 0;
    for (const tx of db.transaksi) {
      if (
        tx.idSiswa === s.idSiswa &&
        tx.status === 'BERHASIL' &&
        tx.jenisTabungan === 'WAJIB' &&
        tx.jenisTransaksi === 'SETORAN' &&
        tx.tanggalKey >= period.start &&
        tx.tanggalKey <= period.end
      ) {
        wajibPeriodeIni += tx.nominal;
      }
    }

    return {
      ...s,
      namaKelas: kls?.namaKelas ?? 'Belum Ditetapkan',
      waliKelas: kls?.waliKelas ?? '-',
      saldoWajib: bal.saldoWajib,
      saldoReguler: bal.saldoReguler,
      totalSaldo: bal.totalSaldo,
      totalSetoranWajib: bal.totalSetoranWajib,
      totalPenarikanWajib: bal.totalPenarikanWajib,
      totalSetoranReguler: bal.totalSetoranReguler,
      totalPenarikanReguler: bal.totalPenarikanReguler,
      wajibPeriodeTerpenuhi: wajibPeriodeIni >= wajibTarget,
      wajibSetoranPeriodeIni: wajibPeriodeIni,
      wajibTargetPeriodeIni: wajibTarget,
    };
  });
}

export function nextTransactionNumber(db: DatabaseSchema, dateKey?: string): string {
  const compact = dateKey ? dateKey.replace(/-/g, '') : formatJakartaDateKeyCompact();
  const prefix = `STB-${compact}-`;
  let maxSeq = 0;
  for (const tx of db.transaksi) {
    if (tx.noTransaksi.startsWith(prefix)) {
      const seq = Number(tx.noTransaksi.slice(prefix.length));
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(5, '0')}`;
}

export function nextWithdrawalRequestNumber(db: DatabaseSchema, dateKey?: string): string {
  const compact = dateKey ? dateKey.replace(/-/g, '') : formatJakartaDateKeyCompact();
  const prefix = `PNK-${compact}-`;
  let maxSeq = 0;
  for (const p of db.penarikan) {
    if (p.noPengajuan.startsWith(prefix)) {
      const seq = Number(p.noPengajuan.slice(prefix.length));
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(5, '0')}`;
}

export function appendAuditLog(
  db: DatabaseSchema,
  entry: Omit<AuditLogRecord, 'idAudit' | 'waktu'>
): AuditLogRecord {
  const log: AuditLogRecord = {
    idAudit: generateId('AUD'),
    waktu: new Date().toISOString(),
    ...entry,
  };
  db.auditLog.unshift(log);
  if (db.auditLog.length > 1000) {
    db.auditLog = db.auditLog.slice(0, 1000);
  }
  return log;
}

export function createReceiptRecord(
  db: DatabaseSchema,
  tx: TransaksiRecord,
  dibuatOleh: string
) {
  const existing = db.struk.find((s) => s.noTransaksi === tx.noTransaksi);
  if (existing) return existing;
  const folder =
    tx.jenisTransaksi === 'PENARIKAN' ? 'STRUK_TRANSAKSI/PENARIKAN' : 'STRUK_TRANSAKSI/SETORAN';
  const record = {
    idStruk: generateId('STR'),
    noTransaksi: tx.noTransaksi,
    idTransaksi: tx.idTransaksi,
    jenisTransaksi: tx.jenisTransaksi as TransactionType,
    jenisTabungan: tx.jenisTabungan,
    fileName: `STRUK_${tx.noTransaksi}.pdf`,
    driveFolder: folder,
    dibuatPada: new Date().toISOString(),
    dibuatOleh,
    cetakKe: 0,
  };
  db.struk.unshift(record);
  return record;
}

/**
 * Checks whether all cached balances match authoritative ledger balances.
 */
export function verifyLedgerIntegrity(db: DatabaseSchema): {
  valid: boolean;
  checkedStudents: number;
  mismatches: Array<{ idSiswa: string; cached: number; ledger: number }>;
} {
  const mismatches: Array<{ idSiswa: string; cached: number; ledger: number }> = [];
  for (const s of db.siswa) {
    const ledger = computeStudentBalanceFromLedger(db.transaksi, s.idSiswa);
    const cached = db.saldo.find((c) => c.idSiswa === s.idSiswa);
    if (
      !cached ||
      cached.saldoWajib !== ledger.saldoWajib ||
      cached.saldoReguler !== ledger.saldoReguler ||
      cached.totalSaldo !== ledger.totalSaldo
    ) {
      mismatches.push({
        idSiswa: s.idSiswa,
        cached: cached?.totalSaldo ?? -1,
        ledger: ledger.totalSaldo,
      });
    }
  }
  return {
    valid: mismatches.length === 0,
    checkedStudents: db.siswa.length,
    mismatches,
  };
}
