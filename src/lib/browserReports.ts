import type {
  DatabaseSchema,
  PassbookCombinedEntry,
  PassbookEntry,
  PassbookReportMode,
  PassbookReportResult,
  PassbookStudentBook,
  PassbookStudentSummary,
  ReportResult,
  SavingsBucketSummary,
  SavingsType,
  TransaksiRecord,
  TransactionType,
} from '../../shared/types.ts';
import { computeStudentBalanceFromLedger, enrichStudentsWithBalances } from './browserLedger.ts';
import {
  addDaysToDateKey,
  formatJakartaDDMMYYYY,
  getIndonesianMonthName,
  getMonthRange,
  getWeekStartMonday,
} from './browserUtils.ts';

export interface ReportFilterOptions {
  tipe: 'HARIAN' | 'MINGGUAN' | 'BULANAN' | 'TAHUNAN' | 'INDIVIDU';
  tanggal?: string; // YYYY-MM-DD (for HARIAN / MINGGUAN)
  tanggalMulai?: string; // optional override
  tanggalSelesai?: string; // optional override
  bulan?: number; // 1..12
  tahun?: number;
  jenisTabungan?: 'ALL' | SavingsType;
  jenisTransaksi?: 'ALL' | TransactionType;
  idKelas?: string;
  idSiswa?: string;
  search?: string;
}

function makeEmptyBucket(): SavingsBucketSummary {
  return {
    jumlahTransaksi: 0,
    jumlahSiswa: 0,
    totalSetoran: 0,
    totalPenarikan: 0,
    totalPenyesuaian: 0,
    saldoBersihPeriode: 0,
  };
}

function summarizeBucket(txs: TransaksiRecord[], jenis: SavingsType): SavingsBucketSummary {
  const bucket = makeEmptyBucket();
  const studentSet = new Set<string>();
  for (const tx of txs) {
    if (tx.jenisTabungan !== jenis || tx.status !== 'BERHASIL') continue;
    bucket.jumlahTransaksi += 1;
    studentSet.add(tx.idSiswa);
    if (tx.jenisTransaksi === 'SETORAN') bucket.totalSetoran += tx.nominal;
    else if (tx.jenisTransaksi === 'PENARIKAN') bucket.totalPenarikan += tx.nominal;
    else if (tx.jenisTransaksi === 'PENYESUAIAN') bucket.totalPenyesuaian += tx.nominal;
  }
  bucket.jumlahSiswa = studentSet.size;
  bucket.saldoBersihPeriode = bucket.totalSetoran - bucket.totalPenarikan + bucket.totalPenyesuaian;
  return bucket;
}

export function generateReport(db: DatabaseSchema, opts: ReportFilterOptions): ReportResult {
  const todayKey = opts.tanggal ?? new Date().toISOString().slice(0, 10);
  const [defYear, defMonth] = todayKey.split('-').map(Number);

  let start = todayKey;
  let end = todayKey;
  let periodeLabel = '';
  let prevStart = '';
  let prevEnd = '';
  let prevLabel = '';

  if (opts.tipe === 'HARIAN') {
    start = opts.tanggalMulai ?? todayKey;
    end = opts.tanggalSelesai ?? start;
    periodeLabel =
      start === end
        ? `Laporan Harian ${formatJakartaDDMMYYYY(start)}`
        : `Periode ${formatJakartaDDMMYYYY(start)} – ${formatJakartaDDMMYYYY(end)}`;
    prevStart = addDaysToDateKey(start, -1);
    prevEnd = prevStart;
    prevLabel = formatJakartaDDMMYYYY(prevStart);
  } else if (opts.tipe === 'MINGGUAN') {
    start = opts.tanggalMulai ?? getWeekStartMonday(todayKey);
    end = opts.tanggalSelesai ?? addDaysToDateKey(start, 6);
    periodeLabel = `Minggu ${formatJakartaDDMMYYYY(start)} – ${formatJakartaDDMMYYYY(end)}`;
    prevStart = addDaysToDateKey(start, -7);
    prevEnd = addDaysToDateKey(start, -1);
    prevLabel = `${formatJakartaDDMMYYYY(prevStart)} – ${formatJakartaDDMMYYYY(prevEnd)}`;
  } else if (opts.tipe === 'BULANAN') {
    const y = opts.tahun ?? defYear;
    const m = opts.bulan ?? defMonth;
    const r = getMonthRange(y, m);
    start = opts.tanggalMulai ?? r.start;
    end = opts.tanggalSelesai ?? r.end;
    periodeLabel = `${getIndonesianMonthName(m)} ${y}`;
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    const pr = getMonthRange(py, pm);
    prevStart = pr.start;
    prevEnd = pr.end;
    prevLabel = `${getIndonesianMonthName(pm)} ${py}`;
  } else if (opts.tipe === 'TAHUNAN') {
    const y = opts.tahun ?? defYear;
    start = opts.tanggalMulai ?? `${y}-01-01`;
    end = opts.tanggalSelesai ?? `${y}-12-31`;
    periodeLabel = `Tahun ${y}`;
    prevStart = `${y - 1}-01-01`;
    prevEnd = `${y - 1}-12-31`;
    prevLabel = `Tahun ${y - 1}`;
  } else {
    start = opts.tanggalMulai ?? '2000-01-01';
    end = opts.tanggalSelesai ?? '2099-12-31';
    periodeLabel = 'Laporan Individu Siswa';
  }

  const searchLower = (opts.search ?? '').trim().toLowerCase();

  // Only valid BERHASIL transactions are included in financial calculations
  const matchesStaticFilters = (tx: TransaksiRecord): boolean => {
    if (tx.status !== 'BERHASIL') return false;
    if (opts.jenisTabungan && opts.jenisTabungan !== 'ALL' && tx.jenisTabungan !== opts.jenisTabungan) {
      return false;
    }
    if (opts.jenisTransaksi && opts.jenisTransaksi !== 'ALL' && tx.jenisTransaksi !== opts.jenisTransaksi) {
      return false;
    }
    if (opts.idKelas && opts.idKelas !== 'ALL' && tx.idKelas !== opts.idKelas) return false;
    if (opts.idSiswa && opts.idSiswa !== 'ALL' && tx.idSiswa !== opts.idSiswa) return false;
    if (searchLower) {
      const hay = `${tx.namaSiswa} ${tx.nis} ${tx.nisn} ${tx.noTransaksi} ${tx.kelas}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  };

  const periodTx = db.transaksi
    .filter((tx) => tx.tanggalKey >= start && tx.tanggalKey <= end && matchesStaticFilters(tx))
    .sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1));

  // Cumulative transactions up to `end` for accurate "Saldo Akhir Periode" (distinct from total setoran!)
  const upToEndTx = db.transaksi.filter((tx) => tx.tanggalKey <= end && tx.status === 'BERHASIL');

  const rekapWajib = summarizeBucket(periodTx, 'WAJIB');
  const rekapReguler = summarizeBucket(periodTx, 'REGULER');

  // Filter target students for cumulative ending balance
  const targetStudents = db.siswa.filter((s) => {
    if (opts.idKelas && opts.idKelas !== 'ALL' && s.idKelas !== opts.idKelas) return false;
    if (opts.idSiswa && opts.idSiswa !== 'ALL' && s.idSiswa !== opts.idSiswa) return false;
    if (searchLower) {
      const hay = `${s.namaLengkap} ${s.nis} ${s.nisn}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  let saldoAkhirKumulatifWajib = 0;
  let saldoAkhirKumulatifReguler = 0;
  for (const s of targetStudents) {
    const b = computeStudentBalanceFromLedger(upToEndTx, s.idSiswa);
    saldoAkhirKumulatifWajib += b.saldoWajib;
    saldoAkhirKumulatifReguler += b.saldoReguler;
  }

  // Previous period comparison
  let perbandinganSebelumnya: ReportResult['perbandinganSebelumnya'];
  if (prevStart && prevEnd) {
    const prevTx = db.transaksi.filter(
      (tx) => tx.tanggalKey >= prevStart && tx.tanggalKey <= prevEnd && matchesStaticFilters(tx)
    );
    const prevSetoran = prevTx
      .filter((t) => t.jenisTransaksi === 'SETORAN')
      .reduce((sum, t) => sum + t.nominal, 0);
    const prevPenarikan = prevTx
      .filter((t) => t.jenisTransaksi === 'PENARIKAN')
      .reduce((sum, t) => sum + t.nominal, 0);
    const currSetoran = rekapWajib.totalSetoran + rekapReguler.totalSetoran;
    perbandinganSebelumnya = {
      periodeLabel: prevLabel,
      totalSetoran: prevSetoran,
      totalPenarikan: prevPenarikan,
      deltaSetoranPersen:
        prevSetoran > 0 ? Math.round(((currSetoran - prevSetoran) / prevSetoran) * 1000) / 10 : null,
    };
  }

  // Build chart series
  const seriGrafik: ReportResult['seriGrafik'] = [];
  if (opts.tipe === 'TAHUNAN') {
    const y = opts.tahun ?? defYear;
    for (let m = 1; m <= 12; m++) {
      const r = getMonthRange(y, m);
      const mTx = periodTx.filter((t) => t.tanggalKey >= r.start && t.tanggalKey <= r.end);
      seriGrafik.push({
        label: getIndonesianMonthName(m).slice(0, 3),
        setoranWajib: mTx
          .filter((t) => t.jenisTabungan === 'WAJIB' && t.jenisTransaksi === 'SETORAN')
          .reduce((a, b) => a + b.nominal, 0),
        setoranReguler: mTx
          .filter((t) => t.jenisTabungan === 'REGULER' && t.jenisTransaksi === 'SETORAN')
          .reduce((a, b) => a + b.nominal, 0),
        penarikan: mTx
          .filter((t) => t.jenisTransaksi === 'PENARIKAN')
          .reduce((a, b) => a + b.nominal, 0),
      });
    }
  } else {
    // Group by day between start and end (capped to 62 days for readability)
    const buckets = new Map<string, { setoranWajib: number; setoranReguler: number; penarikan: number }>();
    if (opts.tipe === 'MINGGUAN' || opts.tipe === 'BULANAN') {
      let cur = start;
      let guard = 0;
      while (cur <= end && guard < 40) {
        buckets.set(cur, { setoranWajib: 0, setoranReguler: 0, penarikan: 0 });
        cur = addDaysToDateKey(cur, 1);
        guard++;
      }
    }
    for (const tx of periodTx) {
      const entry = buckets.get(tx.tanggalKey) ?? { setoranWajib: 0, setoranReguler: 0, penarikan: 0 };
      if (tx.jenisTransaksi === 'SETORAN' && tx.jenisTabungan === 'WAJIB') entry.setoranWajib += tx.nominal;
      if (tx.jenisTransaksi === 'SETORAN' && tx.jenisTabungan === 'REGULER') entry.setoranReguler += tx.nominal;
      if (tx.jenisTransaksi === 'PENARIKAN') entry.penarikan += tx.nominal;
      buckets.set(tx.tanggalKey, entry);
    }
    const sortedKeys = Array.from(buckets.keys()).sort();
    for (const k of sortedKeys) {
      const val = buckets.get(k)!;
      seriGrafik.push({
        label: opts.tipe === 'BULANAN' ? k.slice(8, 10) : formatJakartaDDMMYYYY(k).slice(0, 5),
        ...val,
      });
    }
  }

  // Rekap per kelas
  const rekapPerKelas = db.kelas
    .filter((k) => !opts.idKelas || opts.idKelas === 'ALL' || k.idKelas === opts.idKelas)
    .map((k) => {
      const studentsInClass = targetStudents.filter((s) => s.idKelas === k.idKelas);
      const kTx = periodTx.filter((t) => t.idKelas === k.idKelas);
      let saldoAkhirWajib = 0;
      let saldoAkhirReguler = 0;
      for (const s of studentsInClass) {
        const b = computeStudentBalanceFromLedger(upToEndTx, s.idSiswa);
        saldoAkhirWajib += b.saldoWajib;
        saldoAkhirReguler += b.saldoReguler;
      }
      return {
        idKelas: k.idKelas,
        namaKelas: k.namaKelas,
        jumlahSiswa: studentsInClass.length,
        setoranWajib: kTx
          .filter((t) => t.jenisTabungan === 'WAJIB' && t.jenisTransaksi === 'SETORAN')
          .reduce((a, b) => a + b.nominal, 0),
        setoranReguler: kTx
          .filter((t) => t.jenisTabungan === 'REGULER' && t.jenisTransaksi === 'SETORAN')
          .reduce((a, b) => a + b.nominal, 0),
        penarikan: kTx
          .filter((t) => t.jenisTransaksi === 'PENARIKAN')
          .reduce((a, b) => a + b.nominal, 0),
        saldoAkhirWajib,
        saldoAkhirReguler,
        saldoAkhirTotal: saldoAkhirWajib + saldoAkhirReguler,
      };
    });

  // Rekap per siswa
  const kelasMap = new Map(db.kelas.map((k) => [k.idKelas, k.namaKelas]));
  const rekapPerSiswa = targetStudents.map((s) => {
    const sTx = periodTx.filter((t) => t.idSiswa === s.idSiswa);
    const ending = computeStudentBalanceFromLedger(upToEndTx, s.idSiswa);
    return {
      idSiswa: s.idSiswa,
      nis: s.nis,
      namaSiswa: s.namaLengkap,
      kelas: kelasMap.get(s.idKelas) ?? '-',
      setoranWajib: sTx
        .filter((t) => t.jenisTabungan === 'WAJIB' && t.jenisTransaksi === 'SETORAN')
        .reduce((a, b) => a + b.nominal, 0),
      setoranReguler: sTx
        .filter((t) => t.jenisTabungan === 'REGULER' && t.jenisTransaksi === 'SETORAN')
        .reduce((a, b) => a + b.nominal, 0),
      penarikanWajib: sTx
        .filter((t) => t.jenisTabungan === 'WAJIB' && t.jenisTransaksi === 'PENARIKAN')
        .reduce((a, b) => a + b.nominal, 0),
      penarikanReguler: sTx
        .filter((t) => t.jenisTabungan === 'REGULER' && t.jenisTransaksi === 'PENARIKAN')
        .reduce((a, b) => a + b.nominal, 0),
      saldoAkhirWajib: ending.saldoWajib,
      saldoAkhirReguler: ending.saldoReguler,
      saldoAkhirTotal: ending.totalSaldo,
    };
  });

  // Individual student payload
  let siswaIndividu: ReportResult['siswaIndividu'];
  if (opts.idSiswa && opts.idSiswa !== 'ALL') {
    const found = enrichStudentsWithBalances(db).find((s) => s.idSiswa === opts.idSiswa);
    if (found) {
      siswaIndividu = {
        siswa: found,
        totalSetoranWajib: found.totalSetoranWajib,
        totalSetoranReguler: found.totalSetoranReguler,
        totalPenarikanWajib: found.totalPenarikanWajib,
        totalPenarikanReguler: found.totalPenarikanReguler,
      };
    }
  }

  return {
    tipe: opts.tipe,
    periodeLabel,
    tanggalMulai: start,
    tanggalSelesai: end,
    rekapWajib,
    rekapReguler,
    rekapKeseluruhan: {
      totalSetoranWajib: rekapWajib.totalSetoran,
      totalSetoranReguler: rekapReguler.totalSetoran,
      totalSeluruhSetoran: rekapWajib.totalSetoran + rekapReguler.totalSetoran,
      totalPenarikanWajib: rekapWajib.totalPenarikan,
      totalPenarikanReguler: rekapReguler.totalPenarikan,
      totalSeluruhPenarikan: rekapWajib.totalPenarikan + rekapReguler.totalPenarikan,
      totalPenyesuaian: rekapWajib.totalPenyesuaian + rekapReguler.totalPenyesuaian,
      saldoBersihPeriode: rekapWajib.saldoBersihPeriode + rekapReguler.saldoBersihPeriode,
      saldoAkhirKumulatifWajib,
      saldoAkhirKumulatifReguler,
      saldoAkhirKumulatifTotal: saldoAkhirKumulatifWajib + saldoAkhirKumulatifReguler,
    },
    perbandinganSebelumnya,
    seriGrafik,
    rekapPerKelas,
    rekapPerSiswa,
    siswaIndividu,
    transaksi: periodTx,
  };
}

export interface PassbookReportOptions {
  mode: PassbookReportMode;
  tanggalMulai?: string; // YYYY-MM-DD
  tanggalSelesai?: string; // YYYY-MM-DD
  idKelas?: string;
  idSiswa?: string;
  allowedStudentIds?: string[]; // Enforced server-side for SISWA/Orang Tua
}

function compareTxChronological(a: TransaksiRecord, b: TransaksiRecord): number {
  const dateCmp = a.tanggalKey.localeCompare(b.tanggalKey);
  if (dateCmp !== 0) return dateCmp;
  const isoCmp = a.tanggal.localeCompare(b.tanggal);
  if (isoCmp !== 0) return isoCmp;
  return a.noTransaksi.localeCompare(b.noTransaksi);
}

export function generatePassbookReport(db: DatabaseSchema, opts: PassbookReportOptions): PassbookReportResult {
  const start = opts.tanggalMulai && /^\d{4}-\d{2}-\d{2}$/.test(opts.tanggalMulai)
    ? opts.tanggalMulai
    : '2000-01-01';
  const end = opts.tanggalSelesai && /^\d{4}-\d{2}-\d{2}$/.test(opts.tanggalSelesai)
    ? opts.tanggalSelesai
    : '2099-12-31';

  const jenisTabunganFilter: 'ALL' | SavingsType =
    opts.mode === 'REKAP_WAJIB'
      ? 'WAJIB'
      : opts.mode === 'REKAP_REGULER'
        ? 'REGULER'
        : 'ALL';

  const isFullRange = start <= '2000-01-01' && end >= '2099-12-31';
  const periodeLabel = isFullRange
    ? 'Seluruh Riwayat Transaksi'
    : `${formatJakartaDDMMYYYY(start)} – ${formatJakartaDDMMYYYY(end)}`;

  const enrichedAll = enrichStudentsWithBalances(db);
  const kelasObj = opts.idKelas && opts.idKelas !== 'ALL'
    ? db.kelas.find((k) => k.idKelas === opts.idKelas)
    : undefined;
  const kelasFilterLabel = kelasObj ? `Kelas ${kelasObj.namaKelas}` : 'Semua Kelas';

  // Target students filtered strictly by RBAC + mode
  let targetStudents = enrichedAll.filter((s) => {
    if (opts.allowedStudentIds && !opts.allowedStudentIds.includes(s.idSiswa)) return false;
    if (opts.mode === 'PER_SISWA') {
      if (opts.idSiswa && opts.idSiswa !== 'ALL') return s.idSiswa === opts.idSiswa;
      return true;
    }
    if (opts.mode === 'PER_KELAS' && opts.idKelas && opts.idKelas !== 'ALL') {
      return s.idKelas === opts.idKelas;
    }
    if (opts.idKelas && opts.idKelas !== 'ALL' && s.idKelas !== opts.idKelas) return false;
    if (opts.idSiswa && opts.idSiswa !== 'ALL' && s.idSiswa !== opts.idSiswa) return false;
    return true;
  });

  if (opts.mode === 'PER_SISWA' && targetStudents.length > 1 && (!opts.idSiswa || opts.idSiswa === 'ALL')) {
    targetStudents = [targetStudents[0]];
  }

  targetStudents.sort((a, b) => {
    const kc = a.namaKelas.localeCompare(b.namaKelas, 'id');
    if (kc !== 0) return kc;
    return a.namaLengkap.localeCompare(b.namaLengkap, 'id');
  });

  // Deduplicate valid BERHASIL transactions strictly by idTransaksi and sort oldest -> newest
  const seenTxIds = new Set<string>();
  const validTxSorted: TransaksiRecord[] = [];
  for (const tx of db.transaksi) {
    if (tx.status !== 'BERHASIL') continue;
    if (seenTxIds.has(tx.idTransaksi)) continue;
    seenTxIds.add(tx.idTransaksi);
    validTxSorted.push(tx);
  }
  validTxSorted.sort(compareTxChronological);

  const books: PassbookStudentBook[] = [];
  const rekapPerSiswa: PassbookStudentSummary[] = [];

  for (const siswa of targetStudents) {
    const studentTxAll = validTxSorted.filter((tx) => tx.idSiswa === siswa.idSiswa);
    const beforePeriodTx = studentTxAll.filter((tx) => tx.tanggalKey < start);
    const inPeriodAllTx = studentTxAll.filter((tx) => tx.tanggalKey >= start && tx.tanggalKey <= end);

    // Exact opening balance strictly before tanggalMulai
    const openBal = computeStudentBalanceFromLedger(beforePeriodTx, siswa.idSiswa);
    let runWajib = openBal.saldoWajib;
    let runReguler = openBal.saldoReguler;

    let totalSetoranWajib = 0;
    let totalSetoranReguler = 0;
    let totalPenarikanWajib = 0;
    let totalPenarikanReguler = 0;
    let totalPenyesuaianWajib = 0;
    let totalPenyesuaianReguler = 0;

    const entries: PassbookEntry[] = [];
    for (const tx of inPeriodAllTx) {
      // Always advance running balance chronologically for accuracy
      let setoran = 0;
      let penarikan = 0;
      let penyesuaian = 0;

      if (tx.jenisTransaksi === 'SETORAN') {
        setoran = tx.nominal;
        if (tx.jenisTabungan === 'WAJIB') {
          runWajib += tx.nominal;
          totalSetoranWajib += tx.nominal;
        } else {
          runReguler += tx.nominal;
          totalSetoranReguler += tx.nominal;
        }
      } else if (tx.jenisTransaksi === 'PENARIKAN') {
        penarikan = tx.nominal;
        if (tx.jenisTabungan === 'WAJIB') {
          runWajib -= tx.nominal;
          totalPenarikanWajib += tx.nominal;
        } else {
          runReguler -= tx.nominal;
          totalPenarikanReguler += tx.nominal;
        }
      } else if (tx.jenisTransaksi === 'PENYESUAIAN') {
        penyesuaian = tx.nominal;
        if (tx.nominal >= 0) setoran = tx.nominal;
        else penarikan = Math.abs(tx.nominal);
        if (tx.jenisTabungan === 'WAJIB') {
          runWajib += tx.nominal;
          totalPenyesuaianWajib += tx.nominal;
        } else {
          runReguler += tx.nominal;
          totalPenyesuaianReguler += tx.nominal;
        }
      }

      if (jenisTabunganFilter !== 'ALL' && tx.jenisTabungan !== jenisTabunganFilter) {
        continue;
      }

      entries.push({
        no: entries.length + 1,
        idTransaksi: tx.idTransaksi,
        noTransaksi: tx.noTransaksi,
        tanggal: tx.tanggal,
        tanggalKey: tx.tanggalKey,
        jenisTransaksi: tx.jenisTransaksi,
        jenisTabungan: tx.jenisTabungan,
        keterangan: tx.keterangan || '-',
        setoran,
        penarikan,
        penyesuaian,
        saldoWajib: runWajib,
        saldoReguler: runReguler,
        totalSaldo: runWajib + runReguler,
        namaPetugas: tx.namaPetugas,
      });
    }

    const totalSetoran =
      jenisTabunganFilter === 'WAJIB'
        ? totalSetoranWajib
        : jenisTabunganFilter === 'REGULER'
          ? totalSetoranReguler
          : totalSetoranWajib + totalSetoranReguler;
    const totalPenarikan =
      jenisTabunganFilter === 'WAJIB'
        ? totalPenarikanWajib
        : jenisTabunganFilter === 'REGULER'
          ? totalPenarikanReguler
          : totalPenarikanWajib + totalPenarikanReguler;

    books.push({
      siswa,
      saldoAwalWajib: openBal.saldoWajib,
      saldoAwalReguler: openBal.saldoReguler,
      saldoAwalTotal: openBal.totalSaldo,
      totalSetoranWajib,
      totalSetoranReguler,
      totalSetoran,
      totalPenarikanWajib,
      totalPenarikanReguler,
      totalPenarikan,
      totalPenyesuaianWajib,
      totalPenyesuaianReguler,
      totalPenyesuaian: totalPenyesuaianWajib + totalPenyesuaianReguler,
      saldoAkhirWajib: runWajib,
      saldoAkhirReguler: runReguler,
      saldoAkhirTotal: runWajib + runReguler,
      entries,
    });

    rekapPerSiswa.push({
      idSiswa: siswa.idSiswa,
      nis: siswa.nis,
      nisn: siswa.nisn,
      namaLengkap: siswa.namaLengkap,
      namaKelas: siswa.namaKelas,
      namaOrangTua: siswa.namaOrangTua,
      saldoAwalWajib: openBal.saldoWajib,
      saldoAwalReguler: openBal.saldoReguler,
      saldoAwalTotal: openBal.totalSaldo,
      totalSetoranWajib,
      totalSetoranReguler,
      totalPenarikanWajib,
      totalPenarikanReguler,
      saldoAkhirWajib: runWajib,
      saldoAkhirReguler: runReguler,
      saldoAkhirTotal: runWajib + runReguler,
      jumlahTransaksi: entries.length,
    });
  }

  // Combined chronological ledger across target students (used by PERIODE / PER_KELAS / REKAP_WAJIB / REKAP_REGULER)
  const targetIdSet = new Set(targetStudents.map((s) => s.idSiswa));
  const combinedBefore = validTxSorted.filter((tx) => targetIdSet.has(tx.idSiswa) && tx.tanggalKey < start);
  let combRunWajib = 0;
  let combRunReguler = 0;
  for (const s of targetStudents) {
    const b = computeStudentBalanceFromLedger(combinedBefore, s.idSiswa);
    combRunWajib += b.saldoWajib;
    combRunReguler += b.saldoReguler;
  }

  const combinedEntries: PassbookCombinedEntry[] = [];
  const combinedPeriodTx = validTxSorted.filter(
    (tx) => targetIdSet.has(tx.idSiswa) && tx.tanggalKey >= start && tx.tanggalKey <= end
  );
  for (const tx of combinedPeriodTx) {
    let setoran = 0;
    let penarikan = 0;
    let penyesuaian = 0;
    if (tx.jenisTransaksi === 'SETORAN') {
      setoran = tx.nominal;
      if (tx.jenisTabungan === 'WAJIB') combRunWajib += tx.nominal;
      else combRunReguler += tx.nominal;
    } else if (tx.jenisTransaksi === 'PENARIKAN') {
      penarikan = tx.nominal;
      if (tx.jenisTabungan === 'WAJIB') combRunWajib -= tx.nominal;
      else combRunReguler -= tx.nominal;
    } else if (tx.jenisTransaksi === 'PENYESUAIAN') {
      penyesuaian = tx.nominal;
      if (tx.nominal >= 0) setoran = tx.nominal;
      else penarikan = Math.abs(tx.nominal);
      if (tx.jenisTabungan === 'WAJIB') combRunWajib += tx.nominal;
      else combRunReguler += tx.nominal;
    }

    if (jenisTabunganFilter !== 'ALL' && tx.jenisTabungan !== jenisTabunganFilter) {
      continue;
    }

    combinedEntries.push({
      no: combinedEntries.length + 1,
      idTransaksi: tx.idTransaksi,
      noTransaksi: tx.noTransaksi,
      tanggal: tx.tanggal,
      tanggalKey: tx.tanggalKey,
      jenisTransaksi: tx.jenisTransaksi,
      jenisTabungan: tx.jenisTabungan,
      keterangan: tx.keterangan || '-',
      setoran,
      penarikan,
      penyesuaian,
      saldoWajib: combRunWajib,
      saldoReguler: combRunReguler,
      totalSaldo: combRunWajib + combRunReguler,
      namaPetugas: tx.namaPetugas,
      namaSiswa: tx.namaSiswa,
      nis: tx.nis,
      kelas: tx.kelas,
    });
  }

  const ringkasan = books.reduce(
    (acc, b) => ({
      jumlahSiswa: acc.jumlahSiswa + 1,
      jumlahTransaksi: acc.jumlahTransaksi + b.entries.length,
      saldoAwalWajib: acc.saldoAwalWajib + b.saldoAwalWajib,
      saldoAwalReguler: acc.saldoAwalReguler + b.saldoAwalReguler,
      saldoAwalTotal: acc.saldoAwalTotal + b.saldoAwalTotal,
      totalSetoranWajib: acc.totalSetoranWajib + b.totalSetoranWajib,
      totalSetoranReguler: acc.totalSetoranReguler + b.totalSetoranReguler,
      totalSetoran: acc.totalSetoran + b.totalSetoran,
      totalPenarikanWajib: acc.totalPenarikanWajib + b.totalPenarikanWajib,
      totalPenarikanReguler: acc.totalPenarikanReguler + b.totalPenarikanReguler,
      totalPenarikan: acc.totalPenarikan + b.totalPenarikan,
      totalPenyesuaianWajib: acc.totalPenyesuaianWajib + b.totalPenyesuaianWajib,
      totalPenyesuaianReguler: acc.totalPenyesuaianReguler + b.totalPenyesuaianReguler,
      totalPenyesuaian: acc.totalPenyesuaian + b.totalPenyesuaian,
      saldoAkhirWajib: acc.saldoAkhirWajib + b.saldoAkhirWajib,
      saldoAkhirReguler: acc.saldoAkhirReguler + b.saldoAkhirReguler,
      saldoAkhirTotal: acc.saldoAkhirTotal + b.saldoAkhirTotal,
    }),
    {
      jumlahSiswa: 0,
      jumlahTransaksi: 0,
      saldoAwalWajib: 0,
      saldoAwalReguler: 0,
      saldoAwalTotal: 0,
      totalSetoranWajib: 0,
      totalSetoranReguler: 0,
      totalSetoran: 0,
      totalPenarikanWajib: 0,
      totalPenarikanReguler: 0,
      totalPenarikan: 0,
      totalPenyesuaianWajib: 0,
      totalPenyesuaianReguler: 0,
      totalPenyesuaian: 0,
      saldoAkhirWajib: 0,
      saldoAkhirReguler: 0,
      saldoAkhirTotal: 0,
    }
  );

  const judulMap: Record<PassbookReportMode, string> = {
    PER_SISWA: 'BUKU REKENING TABUNGAN SISWA',
    SEMUA_SISWA: 'BUKU REKENING TABUNGAN SELURUH SISWA',
    PER_KELAS: `LAPORAN TABUNGAN ${kelasFilterLabel.toUpperCase()}`,
    PERIODE: 'LAPORAN TABUNGAN SISWA PERIODE TERTENTU',
    REKAP_WAJIB: 'REKAP TABUNGAN WAJIB SISWA',
    REKAP_REGULER: 'REKAP TABUNGAN REGULER SISWA',
  };

  return {
    mode: opts.mode,
    judulLaporan: judulMap[opts.mode],
    periodeLabel,
    tanggalMulai: start,
    tanggalSelesai: end,
    jenisTabunganFilter,
    kelasFilterLabel,
    books,
    ringkasan,
    combinedEntries,
    rekapPerSiswa,
  };
}
