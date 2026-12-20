import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type {
  AuditLogRecord,
  DatabaseSchema,
  JenisTabunganRecord,
  KelasRecord,
  KeringananSppRecord,
  PembayaranSppRecord,
  PenarikanRecord,
  PengaturanRecord,
  PeriodeSppRecord,
  SafeUser,
  SaldoCacheRecord,
  SiswaRecord,
  StrukRecord,
  TagihanSppRecord,
  TahunPelajaranRecord,
  TarifSppRecord,
  TransaksiRecord,
  UserRole,
  WhatsappDeliveryLogRecord,
} from '../../shared/types.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  OperationType,
  db,
  handleFirestoreError,
} from './firebase.ts';
import {
  addDaysToDateKey,
  formatJakartaDateKey,
  getIndonesianMonthName,
} from './browserUtils.ts';
import { rebuildAllSaldoCache } from './browserLedger.ts';

export const DEFAULT_LOGO = '/src/assets/images/school_crest_logo_1797693042883.jpg';
export const DEFAULT_BG = '/src/assets/images/login_campus_visual_1797693041244.jpg';

export interface PublicBranding {
  namaSekolah: string;
  kota: string;
  logoUrl: string;
  backgroundUrl: string;
  studentLoginMode: 'NIS' | 'NISN';
  version: string;
  initialized: boolean;
  updatedAt: string;
}

export interface CloudSession {
  uid: string;
  email: string;
  user: SafeUser;
  role: UserRole;
  studentIds: string[];
  db: DatabaseSchema;
  isSeeded: boolean;
}

const DRIVE_FOLDER_MAP = {
  root: 'SITAB_DATABASE',
  strukSetoran: 'SITAB_DATABASE/STRUK_TRANSAKSI/SETORAN',
  strukPenarikan: 'SITAB_DATABASE/STRUK_TRANSAKSI/PENARIKAN',
  laporanHarian: 'SITAB_DATABASE/LAPORAN/HARIAN',
  laporanMingguan: 'SITAB_DATABASE/LAPORAN/MINGGUAN',
  laporanBulanan: 'SITAB_DATABASE/LAPORAN/BULANAN',
  laporanTahunan: 'SITAB_DATABASE/LAPORAN/TAHUNAN',
  backup: 'SITAB_DATABASE/BACKUP',
  dokumen: 'SITAB_DATABASE/DOKUMEN',
};

export function createDefaultSettings(): PengaturanRecord {
  return {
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
    logoUrl: DEFAULT_LOGO,
    backgroundUrl: DEFAULT_BG,
    footerStruk: 'Terima kasih telah menabung.',
    nominalWajibDefault: 50000,
    frekuensiWajib: 'BULANAN',
    tanggalMulaiPeriode: '2026-07-01',
    timezone: 'Asia/Jakarta',
    studentLoginMode: 'NIS',
    gasWebAppUrl: '',
    spreadsheetId: '',
    driveRootFolderId: '',
    driveFolderMap: { ...DRIVE_FOLDER_MAP },
  };
}

export function cleanFirestoreData<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    out[k] = v;
  }
  return out;
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'DOC';
}

function toBrandingUrl(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  if (raw.startsWith('data:')) return fallback; // keep publicConfig compact (<1000 chars)
  return raw.slice(0, 1000);
}

export function buildPublicBranding(pengaturan: PengaturanRecord, initialized: boolean): PublicBranding {
  return {
    namaSekolah: (pengaturan.namaSekolah || 'SITAB Sekolah').slice(0, 150),
    kota: (pengaturan.kota || '').slice(0, 100),
    logoUrl: toBrandingUrl(pengaturan.logoUrl, DEFAULT_LOGO),
    backgroundUrl: toBrandingUrl(pengaturan.backgroundUrl, DEFAULT_BG),
    studentLoginMode: pengaturan.studentLoginMode === 'NISN' ? 'NISN' : 'NIS',
    version: '2.0',
    initialized,
    updatedAt: new Date().toISOString(),
  };
}

export async function fetchPublicBranding(): Promise<PublicBranding> {
  const fallback: PublicBranding = {
    namaSekolah: 'SMPN Budi Luhur',
    kota: 'Jakarta Selatan',
    logoUrl: DEFAULT_LOGO,
    backgroundUrl: DEFAULT_BG,
    studentLoginMode: 'NIS',
    version: '2.0',
    initialized: true,
    updatedAt: new Date().toISOString(),
  };
  try {
    const snap = await getDoc(doc(db, 'publicConfig', 'branding'));
    if (snap.exists()) {
      return { ...fallback, ...(snap.data() as Partial<PublicBranding>) };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export async function savePublicBranding(pengaturan: PengaturanRecord, initialized = true): Promise<void> {
  const payload = buildPublicBranding(pengaturan, initialized);
  try {
    await setDoc(doc(db, 'publicConfig', 'branding'), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'publicConfig/branding');
  }
}

export async function saveSettingsDoc(pengaturan: PengaturanRecord): Promise<void> {
  const allowed: Record<string, unknown> = cleanFirestoreData({
    namaSekolah: (pengaturan.namaSekolah || 'SITAB Sekolah').slice(0, 150),
    npsn: (pengaturan.npsn || '').slice(0, 40),
    alamatSekolah: (pengaturan.alamatSekolah || '').slice(0, 300),
    kota: (pengaturan.kota || '').slice(0, 100),
    noTelepon: (pengaturan.noTelepon || '').slice(0, 40),
    emailSekolah: (pengaturan.emailSekolah || '').slice(0, 150),
    namaKepalaSekolah: (pengaturan.namaKepalaSekolah || '').slice(0, 150),
    nipKepalaSekolah: (pengaturan.nipKepalaSekolah || '').slice(0, 60),
    namaBendahara: (pengaturan.namaBendahara || '').slice(0, 150),
    tempatCetak: (pengaturan.tempatCetak || '').slice(0, 120),
    modeTanggalCetak: pengaturan.modeTanggalCetak === 'MANUAL' ? 'MANUAL' : 'OTOMATIS',
    tanggalCetakManual: (pengaturan.tanggalCetakManual || '').slice(0, 30),
    logoUrl: (pengaturan.logoUrl || '').slice(0, 150000),
    backgroundUrl: (pengaturan.backgroundUrl || '').slice(0, 150000),
    footerStruk: (pengaturan.footerStruk || '').slice(0, 300),
    nominalWajibDefault: Number.isFinite(pengaturan.nominalWajibDefault) ? pengaturan.nominalWajibDefault : 50000,
    frekuensiWajib:
      pengaturan.frekuensiWajib === 'HARIAN' || pengaturan.frekuensiWajib === 'MINGGUAN'
        ? pengaturan.frekuensiWajib
        : 'BULANAN',
    tanggalMulaiPeriode: (pengaturan.tanggalMulaiPeriode || '').slice(0, 20),
    timezone: (pengaturan.timezone || 'Asia/Jakarta').slice(0, 50),
    studentLoginMode: pengaturan.studentLoginMode === 'NISN' ? 'NISN' : 'NIS',
    gasWebAppUrl: (pengaturan.gasWebAppUrl || '').slice(0, 300),
    spreadsheetId: (pengaturan.spreadsheetId || '').slice(0, 150),
    driveRootFolderId: (pengaturan.driveRootFolderId || '').slice(0, 150),
    driveFolderMap: pengaturan.driveFolderMap || DRIVE_FOLDER_MAP,
    updatedAt: new Date().toISOString(),
  });
  try {
    await setDoc(doc(db, 'settings', 'main'), allowed);
    await savePublicBranding(pengaturan, true);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/main');
  }
}

export async function writeDocStrict(
  colName: string,
  docId: string,
  data: Record<string, unknown>
): Promise<void> {
  const id = safeId(docId);
  try {
    await setDoc(doc(db, colName, id), cleanFirestoreData(data));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${colName}/${id}`);
  }
}

export async function deleteDocStrict(colName: string, docId: string): Promise<void> {
  const id = safeId(docId);
  try {
    await deleteDoc(doc(db, colName, id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${colName}/${id}`);
  }
}

export async function commitBatchOps(
  ops: Array<{ type: 'set' | 'delete'; col: string; id: string; data?: Record<string, unknown> }>
): Promise<void> {
  const CHUNK = 350;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK)) {
      const ref = doc(db, op.col, safeId(op.id));
      if (op.type === 'delete') {
        batch.delete(ref);
      } else if (op.data) {
        batch.set(ref, cleanFirestoreData(op.data));
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'batch');
    }
  }
}

async function listCollection<T>(colName: string, maxRows = 500): Promise<T[]> {
  try {
    const snap = await getDocs(query(collection(db, colName), limit(maxRows)));
    return snap.docs.map((d) => d.data() as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colName);
  }
}

async function listForStudents<T>(colName: string, studentIds: string[], maxRows = 500): Promise<T[]> {
  if (studentIds.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < studentIds.length; i += 10) {
    chunks.push(studentIds.slice(i, i + 10));
  }
  const results: T[] = [];
  for (const ch of chunks) {
    try {
      const q = query(collection(db, colName), where('idSiswa', 'in', ch), limit(maxRows));
      const snap = await getDocs(q);
      for (const d of snap.docs) results.push(d.data() as T);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, colName);
    }
  }
  return results;
}

export async function resolveAndHydrateSession(fbUser: User): Promise<CloudSession | { unauthorized: true; uid: string; email: string }> {
  const uid = fbUser.uid;
  const email = (fbUser.email || '').trim().toLowerCase();
  const displayName = (fbUser.displayName || email.split('@')[0] || 'Pengguna').slice(0, 150);
  const now = new Date().toISOString();

  if (!fbUser.emailVerified) {
    return { unauthorized: true, uid, email };
  }

  let role: UserRole | null = null;
  let studentIds: string[] = [];

  if (email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    role = 'ADMIN';
    // Ensure admin marker document exists for rule checks
    try {
      const adminRef = doc(db, 'admins', uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          email,
          nama: displayName,
          createdAt: now,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
    }
  } else {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      if (adminSnap.exists()) {
        role = 'ADMIN';
      }
    } catch {
      // not admin
    }
    if (!role) {
      try {
        const staffSnap = await getDoc(doc(db, 'staff', uid));
        if (staffSnap.exists()) {
          const sd = staffSnap.data() as { role?: UserRole; status?: string };
          if (sd.status === 'AKTIF' && (sd.role === 'ADMIN' || sd.role === 'BENDAHARA')) {
            role = sd.role;
          }
        }
      } catch {
        // not staff
      }
    }
    if (!role) {
      try {
        const pSnap = await getDoc(doc(db, 'parentLinks', uid));
        if (pSnap.exists()) {
          const pd = pSnap.data() as { status?: string; studentIds?: string[] };
          if (pd.status === 'AKTIF' && Array.isArray(pd.studentIds)) {
            role = 'SISWA';
            studentIds = pd.studentIds.filter((s) => typeof s === 'string');
          }
        }
      } catch {
        // not linked parent
      }
    }
  }

  if (!role) {
    return { unauthorized: true, uid, email };
  }

  const isStaff = role === 'ADMIN' || role === 'BENDAHARA';
  const dbState = await hydrateDatabaseForRole(role, studentIds);

  let isSeeded = dbState.siswa.length > 0 || dbState.kelas.length > 0;
  if (isStaff && !isSeeded) {
    try {
      const metaSnap = await getDoc(doc(db, 'meta', 'seedState'));
      isSeeded = metaSnap.exists();
    } catch {
      isSeeded = false;
    }
  }

  // Ensure initial default branding exists for Admin
  if (role === 'ADMIN') {
    try {
      const brandSnap = await getDoc(doc(db, 'publicConfig', 'branding'));
      if (!brandSnap.exists()) {
        await savePublicBranding(dbState.pengaturan, true);
      }
    } catch {
      // ignore non-critical branding init
    }
  }

  const safeUser: SafeUser = {
    idUser: uid,
    username: email,
    nama: displayName,
    role,
    status: 'AKTIF',
    studentIds,
    createdAt: now,
    updatedAt: now,
    passwordClaimed: true,
  };

  return {
    uid,
    email,
    user: safeUser,
    role,
    studentIds,
    db: dbState,
    isSeeded,
  };
}

export async function hydrateDatabaseForRole(
  role: UserRole,
  studentIds: string[]
): Promise<DatabaseSchema> {
  const isStaff = role === 'ADMIN' || role === 'BENDAHARA';
  const defaultSettings = createDefaultSettings();

  const [tahunPelajaran, kelas, jenisTabungan, tarifSpp, periodeSpp] = await Promise.all([
    listCollection<TahunPelajaranRecord>('tahunPelajaran', 50),
    listCollection<KelasRecord>('kelas', 100),
    listCollection<JenisTabunganRecord>('jenisTabungan', 20),
    listCollection<TarifSppRecord>('tarifSpp', 100),
    listCollection<PeriodeSppRecord>('periodeSpp', 120),
  ]);

  let pengaturan = defaultSettings;
  let siswa: SiswaRecord[] = [];
  let transaksi: TransaksiRecord[] = [];
  let penarikan: PenarikanRecord[] = [];
  let saldo: SaldoCacheRecord[] = [];
  let struk: StrukRecord[] = [];
  let auditLog: AuditLogRecord[] = [];
  let keringananSpp: KeringananSppRecord[] = [];
  let tagihanSpp: TagihanSppRecord[] = [];
  let pembayaranSpp: PembayaranSppRecord[] = [];
  let whatsappLogs: WhatsappDeliveryLogRecord[] = [];
  let users: DatabaseSchema['users'] = [];

  if (isStaff) {
    const [
      settingsSnap,
      siswaList,
      txList,
      wdrList,
      saldoList,
      strukList,
      auditList,
      keringananList,
      tagihanList,
      bayarList,
      waList,
      appUserList,
    ] = await Promise.all([
      getDoc(doc(db, 'settings', 'main')).catch(() => null),
      listCollection<SiswaRecord>('siswa', 500),
      listCollection<TransaksiRecord>('transaksi', 1500),
      listCollection<PenarikanRecord>('penarikan', 500),
      listCollection<SaldoCacheRecord>('saldo', 500),
      listCollection<StrukRecord>('struk', 500),
      role === 'ADMIN' ? listCollection<AuditLogRecord>('auditLog', 300) : Promise.resolve([]),
      listCollection<KeringananSppRecord>('keringananSpp', 300),
      listCollection<TagihanSppRecord>('tagihanSpp', 1500),
      listCollection<PembayaranSppRecord>('pembayaranSpp', 1000),
      listCollection<WhatsappDeliveryLogRecord>('whatsappLogs', 300),
      listCollection<{
        idUser: string;
        username: string;
        nama: string;
        role: UserRole;
        status: 'AKTIF' | 'NONAKTIF';
        studentIds?: string[];
        phone?: string;
        createdAt?: string;
        updatedAt?: string;
        passwordClaimed?: boolean;
      }>('appUsers', 200),
    ]);

    if (settingsSnap && settingsSnap.exists()) {
      pengaturan = { ...defaultSettings, ...(settingsSnap.data() as Partial<PengaturanRecord>) };
    }
    siswa = siswaList;
    transaksi = txList;
    penarikan = wdrList;
    saldo = saldoList;
    struk = strukList;
    auditLog = auditList;
    keringananSpp = keringananList;
    tagihanSpp = tagihanList;
    pembayaranSpp = bayarList;
    whatsappLogs = waList;
    users = appUserList.map((u) => ({
      idUser: u.idUser,
      username: u.username,
      nama: u.nama,
      passwordHash: '',
      role: u.role,
      status: u.status,
      studentIds: Array.isArray(u.studentIds) ? u.studentIds : [],
      phone: u.phone,
      createdAt: u.createdAt || new Date().toISOString(),
      updatedAt: u.updatedAt || new Date().toISOString(),
      passwordClaimed: u.passwordClaimed ?? true,
    }));
  } else {
    const [siswaList, txList, wdrList, saldoList, keringananList, tagihanList, bayarList] =
      await Promise.all([
        listForStudents<SiswaRecord>('siswa', studentIds, 50),
        listForStudents<TransaksiRecord>('transaksi', studentIds, 500),
        listForStudents<PenarikanRecord>('penarikan', studentIds, 200),
        listForStudents<SaldoCacheRecord>('saldo', studentIds, 50),
        listForStudents<KeringananSppRecord>('keringananSpp', studentIds, 50),
        listForStudents<TagihanSppRecord>('tagihanSpp', studentIds, 200),
        listForStudents<PembayaranSppRecord>('pembayaranSpp', studentIds, 200),
      ]);
    siswa = siswaList;
    transaksi = txList;
    penarikan = wdrList;
    saldo = saldoList;
    keringananSpp = keringananList;
    tagihanSpp = tagihanList;
    pembayaranSpp = bayarList;
  }

  // Sort deterministically
  transaksi.sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  penarikan.sort((a, b) => b.tanggalPengajuan.localeCompare(a.tanggalPengajuan));
  auditLog.sort((a, b) => b.waktu.localeCompare(a.waktu));
  pembayaranSpp.sort((a, b) => b.tanggal.localeCompare(a.tanggal));

  const database: DatabaseSchema = {
    version: '2.0.0',
    initializedAt: new Date().toISOString(),
    adminPasswordClaimed: true,
    users,
    siswa,
    orangTua: [],
    kelas,
    tahunPelajaran,
    jenisTabungan:
      jenisTabungan.length > 0
        ? jenisTabungan
        : [
            {
              idJenis: 'JT-WAJIB',
              kode: 'WAJIB',
              nama: 'Tabungan Wajib',
              deskripsi: 'Simpanan wajib siswa per periode.',
              nominalWajib: pengaturan.nominalWajibDefault,
              frekuensi: pengaturan.frekuensiWajib,
              aktif: true,
            },
            {
              idJenis: 'JT-REGULER',
              kode: 'REGULER',
              nama: 'Tabungan Reguler',
              deskripsi: 'Simpanan sukarela siswa dengan nominal bebas.',
              nominalWajib: 0,
              frekuensi: 'BULANAN',
              aktif: true,
            },
          ],
    transaksi,
    penarikan,
    saldo,
    pengaturan,
    struk,
    auditLog,
    tarifSpp,
    periodeSpp,
    keringananSpp,
    tagihanSpp,
    pembayaranSpp,
    laporanPdf: [],
    whatsappLogs,
  };

  rebuildAllSaldoCache(database);
  return database;
}

/**
 * Explicit one-time sample school data seed triggered ONLY by Admin button click.
 * Guarded by /meta/seedState sentinel document.
 */
export async function seedInitialSchoolData(
  adminUid: string,
  adminEmail: string,
  adminName: string
): Promise<DatabaseSchema> {
  const metaRef = doc(db, 'meta', 'seedState');
  const metaSnap = await getDoc(metaRef);
  if (metaSnap.exists()) {
    return hydrateDatabaseForRole('ADMIN', []);
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const todayKey = formatJakartaDateKey(now);
  const pengaturan = createDefaultSettings();

  const tp: TahunPelajaranRecord = {
    idTahunPelajaran: 'TP-2026-2027',
    nama: '2026/2027',
    aktif: true,
    tanggalMulai: '2026-07-13',
    tanggalSelesai: '2027-06-26',
  };

  const kelas: KelasRecord[] = [
    { idKelas: 'KLS-7A', namaKelas: '7A', waliKelas: 'Sri Rahayu, S.Pd.', tahunPelajaranId: tp.idTahunPelajaran, tingkat: '7' },
    { idKelas: 'KLS-8A', namaKelas: '8A', waliKelas: 'Nur Hidayah, M.Pd.', tahunPelajaranId: tp.idTahunPelajaran, tingkat: '8' },
    { idKelas: 'KLS-9A', namaKelas: '9A', waliKelas: 'Hendra Wijaya, S.Pd.', tahunPelajaranId: tp.idTahunPelajaran, tingkat: '9' },
  ];

  const jenisTabungan: JenisTabunganRecord[] = [
    {
      idJenis: 'JT-WAJIB',
      kode: 'WAJIB',
      nama: 'Tabungan Wajib',
      deskripsi: 'Simpanan wajib siswa sesuai ketentuan sekolah per periode bulanan.',
      nominalWajib: 50000,
      frekuensi: 'BULANAN',
      aktif: true,
    },
    {
      idJenis: 'JT-REGULER',
      kode: 'REGULER',
      nama: 'Tabungan Reguler',
      deskripsi: 'Simpanan sukarela siswa dengan nominal bebas.',
      nominalWajib: 0,
      frekuensi: 'BULANAN',
      aktif: true,
    },
  ];

  const siswaDefs: Array<[string, string, string, string, 'L' | 'P', string, string, string]> = [
    ['SIS-001', '2607001', '0112458001', 'Ahmad Fauzan Pratama', 'L', 'KLS-7A', 'H. Ridwan Pratama', '081234567801'],
    ['SIS-002', '2607002', '0112458002', 'Aulia Zahra Ramadhani', 'P', 'KLS-7A', 'H. Ridwan Pratama', '081234567801'],
    ['SIS-003', '2607003', '0112458003', 'Bagas Dwi Saputra', 'L', 'KLS-7A', 'Sutarno', '081234567803'],
    ['SIS-004', '2608001', '0102458004', 'Fajar Rizki Maulana', 'L', 'KLS-8A', 'M. Yusuf Maulana', '081234567807'],
    ['SIS-005', '2609001', '0092458005', 'Luthfi Hakim Alamsyah', 'L', 'KLS-9A', 'Rizal Alamsyah', '081234567813'],
    ['SIS-006', '2609002', '0092458006', 'Mutiara Indah Lestari', 'P', 'KLS-9A', 'Agus Salim', '081234567814'],
  ];

  const siswa: SiswaRecord[] = siswaDefs.map(([idSiswa, nis, nisn, namaLengkap, jenisKelamin, idKelas, namaOrangTua, noTelpOrangTua]) => ({
    idSiswa, nis, nisn, namaLengkap, jenisKelamin, idKelas, status: 'AKTIF', namaOrangTua, noTelpOrangTua, createdAt: nowIso, updatedAt: nowIso,
  }));

  const kMap = new Map(kelas.map((k) => [k.idKelas, k.namaKelas]));
  const sMap = new Map(siswa.map((s) => [s.idSiswa, s]));
  const runningWajib = new Map<string, number>();
  const runningReguler = new Map<string, number>();
  const transaksi: TransaksiRecord[] = [];
  const struk: StrukRecord[] = [];
  let seq = 0;

  const pushTx = (offset: number, idSiswa: string, jenisTabungan: 'WAJIB' | 'REGULER', nominal: number, ket: string) => {
    seq += 1;
    const dKey = addDaysToDateKey(todayKey, offset);
    const compact = dKey.replace(/-/g, '');
    const s = sMap.get(idSiswa)!;
    const map = jenisTabungan === 'WAJIB' ? runningWajib : runningReguler;
    const before = map.get(idSiswa) ?? 0;
    const after = before + nominal;
    map.set(idSiswa, after);
    const idTransaksi = `TRX-${compact}-${String(seq).padStart(4, '0')}`;
    const noTransaksi = `STB-${compact}-${String(seq).padStart(5, '0')}`;
    const tx: TransaksiRecord = {
      idTransaksi, noTransaksi, tanggal: new Date(Date.now() + offset * 86400000).toISOString(), tanggalKey: dKey,
      idSiswa, nis: s.nis, nisn: s.nisn, namaSiswa: s.namaLengkap, idKelas: s.idKelas, kelas: kMap.get(s.idKelas) ?? '',
      jenisTransaksi: 'SETORAN', jenisTabungan, nominal, saldoSebelum: before, saldoSesudah: after, keterangan: ket,
      idPetugas: adminUid, namaPetugas: adminName, status: 'BERHASIL',
    };
    transaksi.push(tx);
    struk.push({
      idStruk: `STR-${compact}-${String(seq).padStart(4, '0')}`,
      noTransaksi, idTransaksi, jenisTransaksi: 'SETORAN', jenisTabungan,
      fileName: `STRUK_${noTransaksi}.pdf`, driveFolder: 'STRUK_TRANSAKSI/SETORAN',
      dibuatPada: nowIso, dibuatOleh: adminName, cetakKe: 0,
    });
  };

  pushTx(-30, 'SIS-001', 'WAJIB', 50000, 'Setoran tabungan wajib bulan lalu');
  pushTx(-15, 'SIS-001', 'REGULER', 75000, 'Setoran tabungan reguler');
  pushTx(-10, 'SIS-002', 'WAJIB', 50000, 'Setoran tabungan wajib');
  pushTx(-5, 'SIS-003', 'WAJIB', 50000, 'Setoran tabungan wajib');
  pushTx(-2, 'SIS-004', 'REGULER', 100000, 'Setoran tabungan sukarela');
  pushTx(0, 'SIS-001', 'WAJIB', 50000, 'Setoran tabungan wajib bulan ini');
  pushTx(0, 'SIS-005', 'WAJIB', 50000, 'Setoran tabungan wajib bulan ini');
  pushTx(0, 'SIS-006', 'REGULER', 60000, 'Setoran tabungan reguler hari ini');

  const penarikan: PenarikanRecord[] = [
    {
      idPenarikan: 'WDR-001',
      noPengajuan: `PNK-${todayKey.replace(/-/g, '')}-00001`,
      tanggalPengajuan: nowIso,
      tanggalPengajuanKey: todayKey,
      idSiswa: 'SIS-002',
      nis: '2607002',
      namaSiswa: 'Aulia Zahra Ramadhani',
      kelas: '7A',
      jenisTabungan: 'WAJIB',
      nominal: 25000,
      alasan: 'Keperluan alat tulis kegiatan sekolah',
      status: 'MENUNGGU_PERSETUJUAN',
      idPemohon: adminUid,
      namaPemohon: adminName,
    },
  ];

  const tarifSpp: TarifSppRecord[] = kelas.map((k) => ({
    idTarif: `TRF-${k.idKelas}`,
    idKelas: k.idKelas,
    namaKelas: k.namaKelas,
    tahunPelajaranId: tp.idTahunPelajaran,
    tahunPelajaran: tp.nama,
    nominal: k.tingkat === '9' ? 175000 : k.tingkat === '8' ? 160000 : 150000,
    aktif: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const periodeSpp: PeriodeSppRecord[] = [7, 8, 9, 10, 11, 12].map((m) => {
    const pk = `2026-${String(m).padStart(2, '0')}`;
    return {
      idPeriode: `PRD-${pk}`,
      tahunPelajaranId: tp.idTahunPelajaran,
      tahunPelajaran: tp.nama,
      bulan: m,
      tahun: 2026,
      periodeKey: pk,
      label: `${getIndonesianMonthName(m)} 2026`,
      tanggalJatuhTempo: `${pk}-10`,
      aktif: true,
      createdAt: nowIso,
    };
  });

  const tempDb: DatabaseSchema = {
    version: '2.0.0', initializedAt: nowIso, adminPasswordClaimed: true,
    users: [], siswa, orangTua: [], kelas, tahunPelajaran: [tp], jenisTabungan,
    transaksi, penarikan, saldo: [], pengaturan, struk, auditLog: [],
    tarifSpp, periodeSpp, keringananSpp: [], tagihanSpp: [], pembayaranSpp: [],
  };
  const saldoCaches = rebuildAllSaldoCache(tempDb);

  const ops: Array<{ type: 'set'; col: string; id: string; data: Record<string, unknown> }> = [
    { type: 'set', col: 'settings', id: 'main', data: { ...pengaturan, updatedAt: nowIso } },
    { type: 'set', col: 'publicConfig', id: 'branding', data: { ...buildPublicBranding(pengaturan, true) } },
    { type: 'set', col: 'tahunPelajaran', id: tp.idTahunPelajaran, data: { ...tp } },
    { type: 'set', col: 'appUsers', id: safeId(adminUid), data: {
      idUser: safeId(adminUid), username: adminEmail, nama: adminName, role: 'ADMIN',
      status: 'AKTIF', studentIds: [], createdAt: nowIso, updatedAt: nowIso, passwordClaimed: true,
    } },
    { type: 'set', col: 'auditLog', id: `AUD-SEED-${Date.now().toString(36).toUpperCase()}`, data: {
      idAudit: `AUD-SEED-${Date.now().toString(36).toUpperCase()}`,
      waktu: nowIso, idUser: adminUid, username: adminEmail, role: 'ADMIN',
      aksi: 'INISIALISASI_DATA_AWAL', modul: 'DATABASE', targetId: 'SITAB_CLOUD',
      detail: 'Data awal contoh sekolah berhasil diinisialisasi ke Firebase Firestore.',
      status: 'BERHASIL',
    } },
    { type: 'set', col: 'meta', id: 'seedState', data: { seeded: true, seededBy: adminUid, seededAt: nowIso } },
  ];

  for (const k of kelas) ops.push({ type: 'set', col: 'kelas', id: k.idKelas, data: { ...k } });
  for (const j of jenisTabungan) ops.push({ type: 'set', col: 'jenisTabungan', id: j.idJenis, data: { ...j } });
  for (const s of siswa) ops.push({ type: 'set', col: 'siswa', id: s.idSiswa, data: { ...s } });
  for (const t of transaksi) ops.push({ type: 'set', col: 'transaksi', id: t.idTransaksi, data: { ...t } });
  for (const p of penarikan) ops.push({ type: 'set', col: 'penarikan', id: p.idPenarikan, data: { ...p } });
  for (const c of saldoCaches) ops.push({ type: 'set', col: 'saldo', id: c.idSiswa, data: { ...c } });
  for (const r of struk) ops.push({ type: 'set', col: 'struk', id: r.idStruk, data: { ...r } });
  for (const tf of tarifSpp) ops.push({ type: 'set', col: 'tarifSpp', id: tf.idTarif, data: { ...tf } });
  for (const pr of periodeSpp) ops.push({ type: 'set', col: 'periodeSpp', id: pr.idPeriode, data: { ...pr } });

  await commitBatchOps(ops);
  return hydrateDatabaseForRole('ADMIN', []);
}
