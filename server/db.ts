import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSchema, TransaksiRecord, UserRecord } from '../shared/types.ts';
import { createReceiptRecord, rebuildAllSaldoCache } from './ledger.ts';
import { ensureSppTables } from './spp.ts';
import {
  addDaysToDateKey,
  formatJakartaDateKey,
  generateId,
  hashPassword,
} from './utils.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.resolve(DATA_DIR, 'sitab-db.json');

function ensureDataDir(): void {
  if (!DB_FILE.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid database file path boundary.');
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function createSeedDatabase(): DatabaseSchema {
  const now = new Date();
  const todayKey = formatJakartaDateKey(now);

  // Placeholder non-matchable hash before first-run claim (prevents hardcoded plaintext passwords).
  const unclaimedHash = 'UNCLAIMED';

  const tahunPelajaran = [
    {
      idTahunPelajaran: 'TP-2026-2027',
      nama: '2026/2027',
      aktif: true,
      tanggalMulai: '2026-07-13',
      tanggalSelesai: '2027-06-26',
    },
  ];

  const kelas = [
    { idKelas: 'KLS-7A', namaKelas: '7A', waliKelas: 'Sri Rahayu, S.Pd.', tahunPelajaranId: 'TP-2026-2027', tingkat: '7' },
    { idKelas: 'KLS-7B', namaKelas: '7B', waliKelas: 'Budi Santoso, S.Pd.', tahunPelajaranId: 'TP-2026-2027', tingkat: '7' },
    { idKelas: 'KLS-8A', namaKelas: '8A', waliKelas: 'Nur Hidayah, M.Pd.', tahunPelajaranId: 'TP-2026-2027', tingkat: '8' },
    { idKelas: 'KLS-8B', namaKelas: '8B', waliKelas: 'Dedi Kurniawan, S.Pd.', tahunPelajaranId: 'TP-2026-2027', tingkat: '8' },
    { idKelas: 'KLS-9A', namaKelas: '9A', waliKelas: 'Hendra Wijaya, S.Pd.', tahunPelajaranId: 'TP-2026-2027', tingkat: '9' },
  ];

  const jenisTabungan = [
    {
      idJenis: 'JT-WAJIB',
      kode: 'WAJIB' as const,
      nama: 'Tabungan Wajib',
      deskripsi: 'Simpanan wajib siswa sesuai ketentuan sekolah per periode bulanan.',
      nominalWajib: 50000,
      frekuensi: 'BULANAN' as const,
      aktif: true,
    },
    {
      idJenis: 'JT-REGULER',
      kode: 'REGULER' as const,
      nama: 'Tabungan Reguler',
      deskripsi: 'Simpanan sukarela siswa dengan nominal bebas tanpa batas minimal.',
      nominalWajib: 0,
      frekuensi: 'BULANAN' as const,
      aktif: true,
    },
  ];

  const studentDefs: Array<[string, string, string, string, 'L' | 'P', string, string, string]> = [
    ['SIS-001', '2607001', '0112458001', 'Ahmad Fauzan Pratama', 'L', 'KLS-7A', 'H. Ridwan Pratama', '081234567801'],
    ['SIS-002', '2607002', '0112458002', 'Aulia Zahra Ramadhani', 'P', 'KLS-7A', 'H. Ridwan Pratama', '081234567801'],
    ['SIS-003', '2607003', '0112458003', 'Bagas Dwi Saputra', 'L', 'KLS-7A', 'Sutarno', '081234567803'],
    ['SIS-004', '2607004', '0112458004', 'Citra Kirana Dewi', 'P', 'KLS-7B', 'Eko Prasetyo', '081234567804'],
    ['SIS-005', '2607005', '0112458005', 'Dimas Aditya Nugroho', 'L', 'KLS-7B', 'Wahyudi Nugroho', '081234567805'],
    ['SIS-006', '2607006', '0112458006', 'Eka Putri Maharani', 'P', 'KLS-7B', 'Sumarno', '081234567806'],
    ['SIS-007', '2608001', '0102458007', 'Fajar Rizki Maulana', 'L', 'KLS-8A', 'M. Yusuf Maulana', '081234567807'],
    ['SIS-008', '2608002', '0102458008', 'Gita Nirmala Sari', 'P', 'KLS-8A', 'Irwan Setiawan', '081234567808'],
    ['SIS-009', '2608003', '0102458009', 'Hafiz Al-Farizi', 'L', 'KLS-8A', 'Drs. Hasanuddin', '081234567809'],
    ['SIS-010', '2608004', '0102458010', 'Intan Permata Hati', 'P', 'KLS-8B', 'Supriyadi', '081234567810'],
    ['SIS-011', '2608005', '0102458011', 'Joko Tri Wibowo', 'L', 'KLS-8B', 'Slamet Wibowo', '081234567811'],
    ['SIS-012', '2608006', '0102458012', 'Kayla Nazwa Salsabila', 'P', 'KLS-8B', 'Arif Rahman', '081234567812'],
    ['SIS-013', '2609001', '0092458013', 'Luthfi Hakim Alamsyah', 'L', 'KLS-9A', 'Rizal Alamsyah', '081234567813'],
    ['SIS-014', '2609002', '0092458014', 'Mutiara Indah Lestari', 'P', 'KLS-9A', 'Agus Salim', '081234567814'],
    ['SIS-015', '2609003', '0092458015', 'Naufal Arya Wicaksana', 'L', 'KLS-9A', 'Bambang Wicaksana', '081234567815'],
  ];

  const siswa = studentDefs.map(([idSiswa, nis, nisn, namaLengkap, jenisKelamin, idKelas, namaOrangTua, noTelpOrangTua]) => ({
    idSiswa,
    nis,
    nisn,
    namaLengkap,
    jenisKelamin,
    idKelas,
    status: 'AKTIF' as const,
    namaOrangTua,
    noTelpOrangTua,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }));

  const users: UserRecord[] = [
    {
      idUser: 'USR-ADMIN-01',
      username: 'admin',
      nama: 'Drs. H. Ahmad Fauzi (Admin)',
      passwordHash: unclaimedHash,
      role: 'ADMIN',
      status: 'AKTIF',
      studentIds: [],
      phone: '081100000001',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      passwordClaimed: false,
    },
    {
      idUser: 'USR-BEND-01',
      username: 'bendahara',
      nama: 'Siti Aminah, S.E.',
      passwordHash: unclaimedHash,
      role: 'BENDAHARA',
      status: 'AKTIF',
      studentIds: [],
      phone: '081100000002',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      passwordClaimed: false,
    },
    {
      idUser: 'USR-ORTU-01',
      username: 'orangtua',
      nama: 'H. Ridwan Pratama',
      passwordHash: unclaimedHash,
      role: 'SISWA',
      status: 'AKTIF',
      studentIds: ['SIS-001', 'SIS-002'], // Demonstrates multi-child profile switching
      phone: '081234567801',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      passwordClaimed: false,
    },
    {
      idUser: 'USR-ORTU-02',
      username: 'bagas',
      nama: 'Sutarno (Wali Bagas)',
      passwordHash: unclaimedHash,
      role: 'SISWA',
      status: 'AKTIF',
      studentIds: ['SIS-003'],
      phone: '081234567803',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      passwordClaimed: false,
    },
  ];

  const orangTua = [
    {
      idOrangTua: 'OT-001',
      idUser: 'USR-ORTU-01',
      nama: 'H. Ridwan Pratama',
      noTelepon: '081234567801',
      alamat: 'Jl. Merdeka No. 18, Jakarta Selatan',
      studentIds: ['SIS-001', 'SIS-002'],
    },
    {
      idOrangTua: 'OT-002',
      idUser: 'USR-ORTU-02',
      nama: 'Sutarno',
      noTelepon: '081234567803',
      alamat: 'Jl. Diponegoro No. 45, Jakarta Selatan',
      studentIds: ['SIS-003'],
    },
  ];

  const kelasMap = new Map(kelas.map((k) => [k.idKelas, k.namaKelas]));
  const studentMap = new Map(siswa.map((s) => [s.idSiswa, s]));

  // Track running balances during deterministic seed generation
  const runningWajib = new Map<string, number>();
  const runningReguler = new Map<string, number>();
  const seqByDay = new Map<string, number>();
  const transaksi: TransaksiRecord[] = [];

  const pushSeedTx = (
    dateKey: string,
    hour: number,
    idSiswa: string,
    jenisTransaksi: 'SETORAN' | 'PENARIKAN',
    jenisTabungan: 'WAJIB' | 'REGULER',
    nominal: number,
    keterangan: string,
    petugasId = 'USR-BEND-01',
    petugasNama = 'Siti Aminah, S.E.'
  ): TransaksiRecord => {
    const s = studentMap.get(idSiswa)!;
    const map = jenisTabungan === 'WAJIB' ? runningWajib : runningReguler;
    const before = map.get(idSiswa) ?? 0;
    const after = jenisTransaksi === 'SETORAN' ? before + nominal : before - nominal;
    map.set(idSiswa, after);

    const compact = dateKey.replace(/-/g, '');
    const seq = (seqByDay.get(compact) ?? 0) + 1;
    seqByDay.set(compact, seq);
    const noTransaksi = `STB-${compact}-${String(seq).padStart(5, '0')}`;

    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, Math.max(0, hour - 7), 15, 0));

    const tx: TransaksiRecord = {
      idTransaksi: `TRX-${compact}-${String(seq).padStart(4, '0')}`,
      noTransaksi,
      tanggal: dt.toISOString(),
      tanggalKey: dateKey,
      idSiswa: s.idSiswa,
      nis: s.nis,
      nisn: s.nisn,
      namaSiswa: s.namaLengkap,
      idKelas: s.idKelas,
      kelas: kelasMap.get(s.idKelas) ?? '',
      jenisTransaksi,
      jenisTabungan,
      nominal,
      saldoSebelum: before,
      saldoSesudah: after,
      keterangan,
      idPetugas: petugasId,
      namaPetugas: petugasNama,
      status: 'BERHASIL',
    };
    transaksi.push(tx);
    return tx;
  };

  // Seed historical monthly wajib + reguler deposits across last 5 months so charts look rich & authentic
  const monthOffsets = [-120, -90, -60, -30];
  monthOffsets.forEach((offset, mIdx) => {
    const dKey = addDaysToDateKey(todayKey, offset);
    siswa.forEach((s, idx) => {
      pushSeedTx(dKey, 8 + (idx % 4), s.idSiswa, 'SETORAN', 'WAJIB', 50000, `Setoran tabungan wajib bulan ke-${mIdx + 1}`);
      if (idx % 2 === 0 || mIdx >= 2) {
        const regAmt = 20000 + ((idx * 15000 + mIdx * 10000) % 90000);
        pushSeedTx(
          addDaysToDateKey(dKey, 1 + (idx % 3)),
          9 + (idx % 3),
          s.idSiswa,
          'SETORAN',
          'REGULER',
          regAmt,
          'Setoran tabungan reguler sukarela'
        );
      }
    });
  });

  // Recent week transactions (days -6 to -1)
  pushSeedTx(addDaysToDateKey(todayKey, -6), 8, 'SIS-001', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');
  pushSeedTx(addDaysToDateKey(todayKey, -6), 9, 'SIS-002', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');
  pushSeedTx(addDaysToDateKey(todayKey, -5), 9, 'SIS-004', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');
  pushSeedTx(addDaysToDateKey(todayKey, -5), 10, 'SIS-005', 'SETORAN', 'REGULER', 75000, 'Tabungan uang saku');
  pushSeedTx(addDaysToDateKey(todayKey, -4), 8, 'SIS-007', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');
  pushSeedTx(addDaysToDateKey(todayKey, -4), 11, 'SIS-008', 'SETORAN', 'REGULER', 100000, 'Hadiah juara lomba');
  pushSeedTx(addDaysToDateKey(todayKey, -3), 9, 'SIS-010', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');
  pushSeedTx(addDaysToDateKey(todayKey, -3), 10, 'SIS-013', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');
  const approvedWdrTx = pushSeedTx(
    addDaysToDateKey(todayKey, -2),
    11,
    'SIS-001',
    'PENARIKAN',
    'REGULER',
    50000,
    'Pembelian buku latihan ujian (Disetujui Admin)',
    'USR-ADMIN-01',
    'Drs. H. Ahmad Fauzi (Admin)'
  );
  pushSeedTx(addDaysToDateKey(todayKey, -1), 8, 'SIS-014', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');
  pushSeedTx(addDaysToDateKey(todayKey, -1), 9, 'SIS-015', 'SETORAN', 'REGULER', 60000, 'Setoran sukarela mingguan');

  // Today's transactions so Daily dashboard KPIs are live immediately
  pushSeedTx(todayKey, 8, 'SIS-001', 'SETORAN', 'REGULER', 45000, 'Setoran tabungan reguler pagi');
  pushSeedTx(todayKey, 9, 'SIS-003', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');
  pushSeedTx(todayKey, 9, 'SIS-006', 'SETORAN', 'REGULER', 30000, 'Setoran tabungan sukarela');
  pushSeedTx(todayKey, 10, 'SIS-009', 'SETORAN', 'WAJIB', 50000, 'Setoran tabungan wajib Desember 2026');

  const penarikan = [
    {
      idPenarikan: 'WDR-001',
      noPengajuan: `PNK-${addDaysToDateKey(todayKey, -3).replace(/-/g, '')}-00001`,
      tanggalPengajuan: addDaysToDateKey(todayKey, -3) + 'T03:00:00.000Z',
      tanggalPengajuanKey: addDaysToDateKey(todayKey, -3),
      idSiswa: 'SIS-001',
      nis: '2607001',
      namaSiswa: 'Ahmad Fauzan Pratama',
      kelas: '7A',
      jenisTabungan: 'REGULER' as const,
      nominal: 50000,
      alasan: 'Pembelian buku latihan ujian semester ganjil',
      status: 'DISETUJUI' as const,
      idPemohon: 'USR-ORTU-01',
      namaPemohon: 'H. Ridwan Pratama',
      idAdmin: 'USR-ADMIN-01',
      namaAdmin: 'Drs. H. Ahmad Fauzi (Admin)',
      tanggalPersetujuan: addDaysToDateKey(todayKey, -2) + 'T04:15:00.000Z',
      catatanAdmin: 'Disetujui sesuai kebutuhan perlengkapan belajar.',
      noTransaksi: approvedWdrTx.noTransaksi,
      idTransaksi: approvedWdrTx.idTransaksi,
    },
    {
      idPenarikan: 'WDR-002',
      noPengajuan: `PNK-${addDaysToDateKey(todayKey, -1).replace(/-/g, '')}-00001`,
      tanggalPengajuan: addDaysToDateKey(todayKey, -1) + 'T05:20:00.000Z',
      tanggalPengajuanKey: addDaysToDateKey(todayKey, -1),
      idSiswa: 'SIS-002',
      nis: '2607002',
      namaSiswa: 'Aulia Zahra Ramadhani',
      kelas: '7A',
      jenisTabungan: 'REGULER' as const,
      nominal: 40000,
      alasan: 'Biaya perlengkapan kegiatan pramuka',
      status: 'MENUNGGU_PERSETUJUAN' as const,
      idPemohon: 'USR-ORTU-01',
      namaPemohon: 'H. Ridwan Pratama',
    },
    {
      idPenarikan: 'WDR-003',
      noPengajuan: `PNK-${todayKey.replace(/-/g, '')}-00001`,
      tanggalPengajuan: now.toISOString(),
      tanggalPengajuanKey: todayKey,
      idSiswa: 'SIS-003',
      nis: '2607003',
      namaSiswa: 'Bagas Dwi Saputra',
      kelas: '7A',
      jenisTabungan: 'REGULER' as const,
      nominal: 35000,
      alasan: 'Pembelian seragam olahraga tambahan',
      status: 'MENUNGGU_PERSETUJUAN' as const,
      idPemohon: 'USR-ORTU-02',
      namaPemohon: 'Sutarno (Wali Bagas)',
    },
    {
      idPenarikan: 'WDR-004',
      noPengajuan: `PNK-${addDaysToDateKey(todayKey, -5).replace(/-/g, '')}-00001`,
      tanggalPengajuan: addDaysToDateKey(todayKey, -5) + 'T02:10:00.000Z',
      tanggalPengajuanKey: addDaysToDateKey(todayKey, -5),
      idSiswa: 'SIS-007',
      nis: '2608001',
      namaSiswa: 'Fajar Rizki Maulana',
      kelas: '8A',
      jenisTabungan: 'WAJIB' as const,
      nominal: 100000,
      alasan: 'Keperluan pribadi di luar kegiatan sekolah',
      status: 'DITOLAK' as const,
      idPemohon: 'USR-ORTU-02',
      namaPemohon: 'Wali Murid',
      idAdmin: 'USR-ADMIN-01',
      namaAdmin: 'Drs. H. Ahmad Fauzi (Admin)',
      tanggalPersetujuan: addDaysToDateKey(todayKey, -4) + 'T06:00:00.000Z',
      catatanAdmin: 'Tabungan wajib hanya dapat ditarik saat akhir tahun pelajaran atau keperluan mendesak dengan surat keterangan.',
    },
  ];

  const db: DatabaseSchema = {
    version: '1.0.0',
    initializedAt: now.toISOString(),
    adminPasswordClaimed: false,
    users,
    siswa,
    orangTua,
    kelas,
    tahunPelajaran,
    jenisTabungan,
    transaksi,
    penarikan,
    saldo: [],
    pengaturan: {
      namaSekolah: 'SMPN Budi Luhur',
      npsn: '20104892',
      alamatSekolah: 'Jl. Pendidikan No. 12, Kebayoran Baru',
      kota: 'Jakarta Selatan',
      noTelepon: '(021) 724-8891',
      emailSekolah: 'tu@smpnbudiluhur.sch.id',
      namaKepalaSekolah: 'Dr. Hj. Ratna Kusuma, M.Pd.',
      nipKepalaSekolah: '19750412 200003 2 004',
      namaBendahara: 'Siti Aminah, S.E.',
      tempatCetak: 'Jakarta Selatan',
      modeTanggalCetak: 'OTOMATIS',
      tanggalCetakManual: '',
      logoUrl: '/src/assets/images/school_crest_logo_1797693042883.jpg',
      backgroundUrl: '/src/assets/images/login_campus_visual_1797693041244.jpg',
      footerStruk: 'Terima kasih telah menabung.',
      nominalWajibDefault: 50000,
      frekuensiWajib: 'BULANAN',
      tanggalMulaiPeriode: '2026-07-01',
      timezone: 'Asia/Jakarta',
      gasWebAppUrl: '',
      spreadsheetId: '',
      driveRootFolderId: '',
      driveFolderMap: {
        root: 'SITAB_DATABASE',
        strukSetoran: 'SITAB_DATABASE/STRUK_TRANSAKSI/SETORAN',
        strukPenarikan: 'SITAB_DATABASE/STRUK_TRANSAKSI/PENARIKAN',
        laporanHarian: 'SITAB_DATABASE/LAPORAN/HARIAN',
        laporanMingguan: 'SITAB_DATABASE/LAPORAN/MINGGUAN',
        laporanBulanan: 'SITAB_DATABASE/LAPORAN/BULANAN',
        laporanTahunan: 'SITAB_DATABASE/LAPORAN/TAHUNAN',
        backup: 'SITAB_DATABASE/BACKUP',
        dokumen: 'SITAB_DATABASE/DOKUMEN',
      },
    },
    struk: [],
    auditLog: [
      {
        idAudit: generateId('AUD'),
        waktu: now.toISOString(),
        idUser: 'SYSTEM',
        username: 'system',
        role: 'SYSTEM',
        aksi: 'INISIALISASI_DATABASE',
        modul: 'DATABASE',
        targetId: 'SITAB_DB',
        detail: 'Struktur 12 tabel SITAB dan data awal sekolah berhasil disiapkan.',
        status: 'BERHASIL',
      },
    ],
  };

  // Create receipts for all seeded transactions
  for (const tx of db.transaksi) {
    createReceiptRecord(db, tx, tx.namaPetugas);
  }

  // Synchronize SALDO cache strictly from ledger
  rebuildAllSaldoCache(db);
  // Initialize SPP tables (strictly isolated from savings ledger)
  ensureSppTables(db);
  if (!Array.isArray(db.laporanPdf)) db.laporanPdf = [];
  if (!Array.isArray(db.whatsappLogs)) db.whatsappLogs = [];

  // If server-side override password is provided via env, immediately hash & claim admin
  const envAdminPass = process.env.SITAB_ADMIN_PASSWORD?.trim();
  if (envAdminPass && envAdminPass.length >= 6) {
    const admin = db.users.find((u) => u.role === 'ADMIN');
    if (admin) {
      admin.passwordHash = hashPassword(envAdminPass);
      admin.passwordClaimed = true;
      db.adminPasswordClaimed = true;
    }
  }

  return db;
}

let cachedDb: DatabaseSchema | null = null;

export function loadDatabase(): DatabaseSchema {
  if (cachedDb) return cachedDb;
  ensureDataDir();
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      cachedDb = JSON.parse(raw) as DatabaseSchema;
      rebuildAllSaldoCache(cachedDb);
      let migrated = ensureSppTables(cachedDb);
      if (!Array.isArray(cachedDb.laporanPdf)) {
        cachedDb.laporanPdf = [];
        migrated = true;
      }
      if (!Array.isArray(cachedDb.whatsappLogs)) {
        cachedDb.whatsappLogs = [];
        migrated = true;
      }
      if (migrated) {
        saveDatabase(cachedDb);
      }
      return cachedDb;
    } catch {
      // Fallback safely by backing up corrupted file
      const corruptBackup = path.resolve(DATA_DIR, `sitab-db-corrupt-${Date.now()}.json`);
      if (corruptBackup.startsWith(DATA_DIR + path.sep)) {
        fs.copyFileSync(DB_FILE, corruptBackup);
      }
    }
  }
  const seeded = createSeedDatabase();
  saveDatabase(seeded);
  return seeded;
}

export function saveDatabase(db: DatabaseSchema): void {
  ensureDataDir();
  const tmpFile = path.resolve(DATA_DIR, `.sitab-db-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
  if (!tmpFile.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid temp database path.');
  }
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
  cachedDb = db;
}

export function getDatabaseFilePath(): string {
  return DB_FILE;
}
