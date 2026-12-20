export type UserRole = 'ADMIN' | 'BENDAHARA' | 'SISWA';
export type AccountStatus = 'AKTIF' | 'NONAKTIF';
export type StudentStatus = 'AKTIF' | 'LULUS' | 'PINDAH' | 'NONAKTIF';
export type SavingsType = 'WAJIB' | 'REGULER';
export type TransactionType = 'SETORAN' | 'PENARIKAN' | 'PENYESUAIAN';
export type TransactionStatus = 'BERHASIL' | 'DIBATALKAN';
export type WithdrawalStatus = 'MENUNGGU_PERSETUJUAN' | 'DISETUJUI' | 'DITOLAK';
export type WajibFrequency = 'HARIAN' | 'MINGGUAN' | 'BULANAN';
export type Gender = 'L' | 'P';

export interface UserRecord {
  idUser: string;
  username: string;
  nama: string;
  passwordHash: string; // salt:scryptHex
  role: UserRole;
  status: AccountStatus;
  studentIds: string[]; // For SISWA/ORANG_TUA (supports multiple children)
  phone?: string;
  createdAt: string;
  updatedAt: string;
  passwordClaimed: boolean;
}

export interface SafeUser {
  idUser: string;
  username: string;
  nama: string;
  role: UserRole;
  status: AccountStatus;
  studentIds: string[];
  phone?: string;
  createdAt: string;
  updatedAt: string;
  passwordClaimed?: boolean;
}

export interface OrangTuaRecord {
  idOrangTua: string;
  idUser: string;
  nama: string;
  noTelepon: string;
  alamat: string;
  studentIds: string[];
}

export interface KelasRecord {
  idKelas: string;
  namaKelas: string;
  waliKelas: string;
  tahunPelajaranId: string;
  tingkat: string;
}

export interface TahunPelajaranRecord {
  idTahunPelajaran: string;
  nama: string;
  aktif: boolean;
  tanggalMulai: string;
  tanggalSelesai: string;
}

export interface JenisTabunganRecord {
  idJenis: string;
  kode: SavingsType;
  nama: string;
  deskripsi: string;
  nominalWajib: number;
  frekuensi: WajibFrequency;
  aktif: boolean;
}

export interface SiswaRecord {
  idSiswa: string;
  nis: string;
  nisn: string;
  namaLengkap: string;
  jenisKelamin: Gender;
  idKelas: string;
  status: StudentStatus;
  namaOrangTua: string;
  noTelpOrangTua: string;
  fotoUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TransaksiRecord {
  idTransaksi: string;
  noTransaksi: string; // STB-YYYYMMDD-00001
  tanggal: string; // ISO string (Asia/Jakarta logical)
  tanggalKey: string; // YYYY-MM-DD in Asia/Jakarta
  idSiswa: string;
  nis: string;
  nisn: string;
  namaSiswa: string;
  idKelas: string;
  kelas: string;
  jenisTransaksi: TransactionType;
  jenisTabungan: SavingsType;
  nominal: number; // Always positive for SETORAN/PENARIKAN; signed for PENYESUAIAN
  saldoSebelum: number; // Balance of that specific savings type before tx
  saldoSesudah: number; // Balance of that specific savings type after tx
  keterangan: string;
  idPetugas: string;
  namaPetugas: string;
  status: TransactionStatus;
  cancelledBy?: string;
  cancelledAt?: string;
  cancelReason?: string;
  refTransaksiId?: string;
  clientRequestId?: string;
}

export interface PenarikanRecord {
  idPenarikan: string;
  noPengajuan: string; // PNK-YYYYMMDD-00001
  tanggalPengajuan: string;
  tanggalPengajuanKey: string; // YYYY-MM-DD
  idSiswa: string;
  nis: string;
  namaSiswa: string;
  kelas: string;
  jenisTabungan: SavingsType;
  nominal: number;
  alasan: string;
  status: WithdrawalStatus;
  idPemohon: string;
  namaPemohon: string;
  idAdmin?: string;
  namaAdmin?: string;
  tanggalPersetujuan?: string;
  catatanAdmin?: string;
  noTransaksi?: string;
  idTransaksi?: string;
  clientRequestId?: string;
}

export interface SaldoCacheRecord {
  idSiswa: string;
  saldoWajib: number;
  saldoReguler: number;
  totalSaldo: number;
  totalSetoranWajib: number;
  totalPenarikanWajib: number;
  totalPenyesuaianWajib: number;
  totalSetoranReguler: number;
  totalPenarikanReguler: number;
  totalPenyesuaianReguler: number;
  updatedAt: string;
}

export interface PengaturanRecord {
  namaSekolah: string;
  npsn: string;
  alamatSekolah: string;
  kota: string;
  noTelepon: string;
  emailSekolah: string;
  namaKepalaSekolah: string;
  nipKepalaSekolah: string;
  namaBendahara: string;
  tempatCetak?: string;
  modeTanggalCetak?: 'OTOMATIS' | 'MANUAL';
  tanggalCetakManual?: string;
  logoUrl: string;
  backgroundUrl: string;
  footerStruk: string;
  nominalWajibDefault: number;
  frekuensiWajib: WajibFrequency;
  tanggalMulaiPeriode: string;
  timezone: string;
  studentLoginMode?: 'NIS' | 'NISN';
  gasWebAppUrl: string;
  spreadsheetId: string;
  driveRootFolderId: string;
  driveFolderMap: {
    root: string;
    strukSetoran: string;
    strukPenarikan: string;
    laporanHarian: string;
    laporanMingguan: string;
    laporanBulanan: string;
    laporanTahunan: string;
    backup: string;
    dokumen: string;
  };
}

export interface StrukRecord {
  idStruk: string;
  noTransaksi: string;
  idTransaksi: string;
  jenisTransaksi: TransactionType;
  jenisTabungan: SavingsType;
  fileName: string;
  driveFolder: string;
  dibuatPada: string;
  dibuatOleh: string;
  cetakKe: number;
}

export interface AuditLogRecord {
  idAudit: string;
  waktu: string;
  idUser: string;
  username: string;
  role: string;
  aksi: string;
  modul: string;
  targetId: string;
  detail: string;
  status: 'BERHASIL' | 'DITOLAK' | 'GAGAL';
}

export interface DatabaseSchema {
  version: string;
  initializedAt: string;
  adminPasswordClaimed: boolean;
  users: UserRecord[];
  siswa: SiswaRecord[];
  orangTua: OrangTuaRecord[];
  kelas: KelasRecord[];
  tahunPelajaran: TahunPelajaranRecord[];
  jenisTabungan: JenisTabunganRecord[];
  transaksi: TransaksiRecord[];
  penarikan: PenarikanRecord[];
  saldo: SaldoCacheRecord[];
  pengaturan: PengaturanRecord;
  struk: StrukRecord[];
  auditLog: AuditLogRecord[];
  // Modul Pembayaran SPP (terpisah sepenuhnya dari saldo tabungan)
  tarifSpp?: TarifSppRecord[];
  periodeSpp?: PeriodeSppRecord[];
  keringananSpp?: KeringananSppRecord[];
  tagihanSpp?: TagihanSppRecord[];
  pembayaranSpp?: PembayaranSppRecord[];
  // Modul Pengiriman Laporan via WhatsApp & Arsip PDF Terlindungi
  laporanPdf?: SharedReportPdfRecord[];
  whatsappLogs?: WhatsappDeliveryLogRecord[];
}

export interface StudentWithBalance extends SiswaRecord {
  namaKelas: string;
  waliKelas: string;
  saldoWajib: number;
  saldoReguler: number;
  totalSaldo: number;
  totalSetoranWajib: number;
  totalPenarikanWajib: number;
  totalSetoranReguler: number;
  totalPenarikanReguler: number;
  wajibPeriodeTerpenuhi: boolean;
  wajibSetoranPeriodeIni: number;
  wajibTargetPeriodeIni: number;
  linkedUserId?: string;
  linkedUsername?: string;
  linkedAccountStatus?: AccountStatus;
  linkedPasswordClaimed?: boolean;
  hasFinancialHistory?: boolean;
}

export interface SavingsBucketSummary {
  jumlahTransaksi: number;
  jumlahSiswa: number;
  totalSetoran: number;
  totalPenarikan: number;
  totalPenyesuaian: number;
  saldoBersihPeriode: number;
}

export interface ReportResult {
  tipe: 'HARIAN' | 'MINGGUAN' | 'BULANAN' | 'TAHUNAN' | 'INDIVIDU';
  periodeLabel: string;
  tanggalMulai: string;
  tanggalSelesai: string;
  rekapWajib: SavingsBucketSummary;
  rekapReguler: SavingsBucketSummary;
  rekapKeseluruhan: {
    totalSetoranWajib: number;
    totalSetoranReguler: number;
    totalSeluruhSetoran: number;
    totalPenarikanWajib: number;
    totalPenarikanReguler: number;
    totalSeluruhPenarikan: number;
    totalPenyesuaian: number;
    saldoBersihPeriode: number;
    saldoAkhirKumulatifWajib: number;
    saldoAkhirKumulatifReguler: number;
    saldoAkhirKumulatifTotal: number;
  };
  perbandinganSebelumnya?: {
    periodeLabel: string;
    totalSetoran: number;
    totalPenarikan: number;
    deltaSetoranPersen: number | null;
  };
  seriGrafik: Array<{
    label: string;
    setoranWajib: number;
    setoranReguler: number;
    penarikan: number;
  }>;
  rekapPerKelas: Array<{
    idKelas: string;
    namaKelas: string;
    jumlahSiswa: number;
    setoranWajib: number;
    setoranReguler: number;
    penarikan: number;
    saldoAkhirWajib: number;
    saldoAkhirReguler: number;
    saldoAkhirTotal: number;
  }>;
  rekapPerSiswa: Array<{
    idSiswa: string;
    nis: string;
    namaSiswa: string;
    kelas: string;
    setoranWajib: number;
    setoranReguler: number;
    penarikanWajib: number;
    penarikanReguler: number;
    saldoAkhirWajib: number;
    saldoAkhirReguler: number;
    saldoAkhirTotal: number;
  }>;
  siswaIndividu?: {
    siswa: StudentWithBalance;
    totalSetoranWajib: number;
    totalSetoranReguler: number;
    totalPenarikanWajib: number;
    totalPenarikanReguler: number;
  };
  transaksi: TransaksiRecord[];
}

export interface TestScenarioResult {
  id: number;
  nama: string;
  kategori: string;
  lulus: boolean;
  detail: string;
  durasiMs: number;
}

export type PassbookReportMode =
  | 'PER_SISWA'
  | 'SEMUA_SISWA'
  | 'PER_KELAS'
  | 'PERIODE'
  | 'REKAP_WAJIB'
  | 'REKAP_REGULER';

export interface PassbookEntry {
  no: number;
  idTransaksi: string;
  noTransaksi: string;
  tanggal: string;
  tanggalKey: string;
  jenisTransaksi: TransactionType;
  jenisTabungan: SavingsType;
  keterangan: string;
  setoran: number;
  penarikan: number;
  penyesuaian: number;
  saldoWajib: number;
  saldoReguler: number;
  totalSaldo: number;
  namaPetugas: string;
}

export interface PassbookStudentBook {
  siswa: StudentWithBalance;
  saldoAwalWajib: number;
  saldoAwalReguler: number;
  saldoAwalTotal: number;
  totalSetoranWajib: number;
  totalSetoranReguler: number;
  totalSetoran: number;
  totalPenarikanWajib: number;
  totalPenarikanReguler: number;
  totalPenarikan: number;
  totalPenyesuaianWajib: number;
  totalPenyesuaianReguler: number;
  totalPenyesuaian: number;
  saldoAkhirWajib: number;
  saldoAkhirReguler: number;
  saldoAkhirTotal: number;
  entries: PassbookEntry[];
}

export interface PassbookCombinedEntry extends PassbookEntry {
  namaSiswa: string;
  nis: string;
  kelas: string;
}

export interface PassbookStudentSummary {
  idSiswa: string;
  nis: string;
  nisn: string;
  namaLengkap: string;
  namaKelas: string;
  namaOrangTua: string;
  saldoAwalWajib: number;
  saldoAwalReguler: number;
  saldoAwalTotal: number;
  totalSetoranWajib: number;
  totalSetoranReguler: number;
  totalPenarikanWajib: number;
  totalPenarikanReguler: number;
  saldoAkhirWajib: number;
  saldoAkhirReguler: number;
  saldoAkhirTotal: number;
  jumlahTransaksi: number;
}

export interface PassbookReportResult {
  mode: PassbookReportMode;
  judulLaporan: string;
  periodeLabel: string;
  tanggalMulai: string;
  tanggalSelesai: string;
  jenisTabunganFilter: 'ALL' | SavingsType;
  kelasFilterLabel: string;
  books: PassbookStudentBook[];
  ringkasan: {
    jumlahSiswa: number;
    jumlahTransaksi: number;
    saldoAwalWajib: number;
    saldoAwalReguler: number;
    saldoAwalTotal: number;
    totalSetoranWajib: number;
    totalSetoranReguler: number;
    totalSetoran: number;
    totalPenarikanWajib: number;
    totalPenarikanReguler: number;
    totalPenarikan: number;
    totalPenyesuaianWajib: number;
    totalPenyesuaianReguler: number;
    totalPenyesuaian: number;
    saldoAkhirWajib: number;
    saldoAkhirReguler: number;
    saldoAkhirTotal: number;
  };
  combinedEntries: PassbookCombinedEntry[];
  rekapPerSiswa: PassbookStudentSummary[];
}

// ============================================================================
// MODUL PEMBAYARAN SPP (TERPISAH DARI TABUNGAN WAJIB & REGULER)
// ============================================================================

export type SppBillStatus = 'BELUM_BAYAR' | 'CICILAN' | 'LUNAS' | 'DIBEBASKAN';
export type SppDiscountType = 'NOMINAL' | 'PERSEN' | 'BEBAS';
export type SppPaymentMethod = 'TUNAI' | 'TRANSFER';
export type SppPaymentStatus = 'BERHASIL' | 'DIBATALKAN';
export type SppReportType =
  | 'HARIAN'
  | 'MINGGUAN'
  | 'BULANAN'
  | 'TAHUNAN'
  | 'PER_SISWA'
  | 'PER_KELAS'
  | 'TUNGGAKAN'
  | 'PENERIMAAN';

export interface TarifSppRecord {
  idTarif: string;
  idKelas: string;
  namaKelas: string;
  tahunPelajaranId: string;
  tahunPelajaran: string;
  nominal: number;
  aktif: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PeriodeSppRecord {
  idPeriode: string;
  tahunPelajaranId: string;
  tahunPelajaran: string;
  bulan: number; // 1..12
  tahun: number;
  periodeKey: string; // YYYY-MM
  label: string; // e.g. "Juli 2026"
  tanggalJatuhTempo: string; // YYYY-MM-DD
  aktif: boolean;
  createdAt: string;
}

export interface KeringananSppRecord {
  idKeringanan: string;
  idSiswa: string;
  nis: string;
  namaSiswa: string;
  tipe: SppDiscountType;
  nilai: number; // nominal rupiah if NOMINAL, 0..100 if PERSEN, ignored if BEBAS
  berlakuMulai: string; // YYYY-MM
  berlakuSampai?: string; // YYYY-MM (optional)
  alasan: string;
  aktif: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TagihanSppRecord {
  idTagihan: string;
  idSiswa: string;
  nis: string;
  namaSiswa: string;
  idKelas: string;
  kelas: string;
  tahunPelajaranId: string;
  tahunPelajaran: string;
  periodeKey: string; // YYYY-MM
  bulanLabel: string;
  tanggalJatuhTempo: string;
  nominalAwal: number;
  potongan: number;
  nominalTagihan: number; // nominalAwal - potongan
  totalDibayar: number;
  sisaTagihan: number;
  status: SppBillStatus;
  aktif: boolean;
  keteranganKeringanan?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PembayaranSppItem {
  idTagihan: string;
  periodeKey: string;
  bulanLabel: string;
  nominal: number;
  sisaSebelum: number;
  sisaSesudah: number;
}

export interface PembayaranSppRecord {
  idPembayaran: string;
  noBukti: string; // SPP-YYYYMM-00001
  tanggal: string; // ISO string
  tanggalKey: string; // YYYY-MM-DD
  idSiswa: string;
  nis: string;
  namaSiswa: string;
  kelas: string;
  items: PembayaranSppItem[];
  totalNominal: number;
  metode: SppPaymentMethod;
  keterangan: string;
  idPetugas: string;
  namaPetugas: string;
  status: SppPaymentStatus;
  cancelReason?: string;
  cancelledBy?: string;
  cancelledAt?: string;
  clientRequestId?: string;
}

export interface SppStudentArrearsRow {
  idSiswa: string;
  nis: string;
  namaSiswa: string;
  idKelas: string;
  kelas: string;
  tahunPelajaran: string;
  jumlahBulanTertunggak: number;
  totalTagihan: number;
  totalDibayar: number;
  totalTunggakan: number;
  statusPenyelesaian: 'LUNAS' | 'BELUM_LUNAS';
  bulanTertunggak: string[];
  riwayatPembayaranCount: number;
}

export interface SppClassArrearsRow {
  idKelas: string;
  namaKelas: string;
  jumlahSiswa: number;
  siswaTertunggak: number;
  totalTagihan: number;
  totalPenerimaan: number;
  totalTunggakan: number;
  persentaseLunas: number;
}

export interface SppStudentSummary {
  idSiswa: string;
  nis: string;
  namaSiswa: string;
  kelas: string;
  totalTagihan: number;
  totalPembayaran: number;
  sisaTunggakan: number;
  bulanLunas: number;
  bulanBelumLunas: number;
  tagihan: TagihanSppRecord[];
  riwayatPembayaran: PembayaranSppRecord[];
}

export interface SppReportResult {
  tipe: SppReportType;
  judulLaporan: string;
  periodeLabel: string;
  tanggalMulai: string;
  tanggalSelesai: string;
  ringkasan: {
    jumlahPembayaran: number;
    totalPenerimaan: number;
    totalTunai: number;
    totalTransfer: number;
    totalTagihan: number;
    totalTunggakan: number;
    jumlahSiswaTertunggak: number;
    jumlahTagihanLunas: number;
    jumlahTagihanBelumBayar: number;
    jumlahTagihanCicilan: number;
    jumlahTagihanDibebaskan: number;
  };
  pembayaran: PembayaranSppRecord[];
  tagihan: TagihanSppRecord[];
  rekapTunggakanSiswa: SppStudentArrearsRow[];
  rekapPerKelas: SppClassArrearsRow[];
  seriGrafik: Array<{ label: string; penerimaan: number; tunggakan: number }>;
}

// ============================================================================
// MODUL PENGIRIMAN LAPORAN VIA WHATSAPP & ARSIP PDF TERLINDUNGI
// ============================================================================

export type WhatsappReportType =
  | 'TABUNGAN_WAJIB'
  | 'TABUNGAN_REGULER'
  | 'PEMBAYARAN_SPP'
  | 'LAPORAN_KESELURUHAN';

export type WhatsappTargetScope = 'SISWA' | 'KELAS' | 'SEMUA_SISWA';

export type WhatsappDeliveryMethod = 'MANUAL_WA_ME' | 'CLOUD_API';

export type WhatsappDeliveryStatus =
  | 'BELUM_DIKIRIM'
  | 'MENUNGGU'
  | 'DIBUKA'
  | 'TERKIRIM'
  | 'GAGAL';

export interface SharedReportPdfRecord {
  idLaporan: string;
  idSiswa: string;
  nis: string;
  namaSiswa: string;
  kelas: string;
  jenisLaporan: WhatsappReportType;
  bulan: number; // 1..12
  tahun: number;
  periodeKey: string; // YYYY-MM
  periodeLabel: string; // e.g. "Desember 2026"
  fileName: string;
  folderPath: string; // relative path inside SITAB_DATABASE/LAPORAN/BULANAN/...
  tokenHash: string; // SHA-256 hex hash of random access token (never store raw token)
  expiresAt: string;
  createdAt: string;
  createdBy: string;
  ringkasan: {
    saldoWajib: number;
    saldoReguler: number;
    totalSaldo: number;
    statusSpp: string;
    totalTagihanSpp: number;
    sisaTunggakanSpp: number;
  };
}

export interface WhatsappDeliveryLogRecord {
  idLog: string;
  idLaporan: string;
  idSiswa: string;
  nis: string;
  namaSiswa: string;
  kelas: string;
  namaOrangTua: string;
  nomorWhatsapp: string; // normalized 62... or raw if invalid
  nomorValid: boolean;
  jenisLaporan: WhatsappReportType;
  bulan: number;
  tahun: number;
  periodeKey: string;
  periodeLabel: string;
  metode: WhatsappDeliveryMethod;
  status: WhatsappDeliveryStatus;
  pesan: string;
  pdfFileName: string;
  folderPath: string;
  expiresAt: string;
  waLink?: string;
  shareUrl?: string; // populated on-demand in authorized API response (or right after generation)
  providerMessageId?: string;
  errorMessage?: string;
  dibuatPada: string;
  dibukaPada?: string;
  terkirimPada?: string;
  idPetugas: string;
  namaPetugas: string;
  catatanKonfirmasi?: string;
}

export interface CsvInitialCredential {
  nis: string;
  nisn: string;
  namaSiswa: string;
  kelas: string;
  username: string;
  password: string;
  statusAkun: AccountStatus;
}

