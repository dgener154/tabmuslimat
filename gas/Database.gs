/**
 * SITAB - File: Database.gs
 * Inisialisasi otomatis 12 sheet Google Spreadsheet & helper CRUD berbasis ID unik.
 */

var SITAB_TABLES = {
  USERS: ['ID_USER', 'USERNAME', 'NAMA', 'PASSWORD_HASH', 'ROLE', 'STATUS', 'STUDENT_IDS', 'TELEPON', 'CREATED_AT', 'UPDATED_AT'],
  SISWA: ['ID_SISWA', 'NIS', 'NISN', 'NAMA_LENGKAP', 'JENIS_KELAMIN', 'ID_KELAS', 'STATUS', 'NAMA_ORANG_TUA', 'NO_TELP_ORANG_TUA', 'FOTO_URL', 'CREATED_AT', 'UPDATED_AT'],
  ORANG_TUA: ['ID_ORANG_TUA', 'ID_USER', 'NAMA', 'NO_TELEPON', 'ALAMAT', 'STUDENT_IDS'],
  KELAS: ['ID_KELAS', 'NAMA_KELAS', 'WALI_KELAS', 'TAHUN_PELAJARAN_ID', 'TINGKAT'],
  TAHUN_PELAJARAN: ['ID_TAHUN_PELAJARAN', 'NAMA', 'AKTIF', 'TANGGAL_MULAI', 'TANGGAL_SELESAI'],
  JENIS_TABUNGAN: ['ID_JENIS', 'KODE', 'NAMA', 'DESKRIPSI', 'NOMINAL_WAJIB', 'FREKUENSI', 'AKTIF'],
  TRANSAKSI: ['ID_TRANSAKSI', 'NO_TRANSAKSI', 'TANGGAL', 'TANGGAL_KEY', 'ID_SISWA', 'NIS', 'NISN', 'NAMA_SISWA', 'ID_KELAS', 'KELAS', 'JENIS_TRANSAKSI', 'JENIS_TABUNGAN', 'NOMINAL', 'SALDO_SEBELUM', 'SALDO_SESUDAH', 'KETERANGAN', 'ID_PETUGAS', 'NAMA_PETUGAS', 'STATUS', 'CLIENT_REQUEST_ID', 'CANCEL_REASON', 'CANCELLED_BY', 'CANCELLED_AT'],
  PENARIKAN: ['ID_PENARIKAN', 'NO_PENGAJUAN', 'TANGGAL_PENGAJUAN', 'TANGGAL_KEY', 'ID_SISWA', 'NIS', 'NAMA_SISWA', 'KELAS', 'JENIS_TABUNGAN', 'NOMINAL', 'ALASAN', 'STATUS', 'ID_PEMOHON', 'NAMA_PEMOHON', 'ID_ADMIN', 'NAMA_ADMIN', 'TANGGAL_PERSETUJUAN', 'CATATAN_ADMIN', 'NO_TRANSAKSI', 'ID_TRANSAKSI'],
  SALDO: ['ID_SISWA', 'SALDO_WAJIB', 'SALDO_REGULER', 'TOTAL_SALDO', 'TOTAL_SETORAN_WAJIB', 'TOTAL_PENARIKAN_WAJIB', 'TOTAL_SETORAN_REGULER', 'TOTAL_PENARIKAN_REGULER', 'UPDATED_AT'],
  PENGATURAN: ['KUNCI', 'NILAI', 'DESKRIPSI', 'UPDATED_AT'],
  STRUK: ['ID_STRUK', 'NO_TRANSAKSI', 'ID_TRANSAKSI', 'JENIS_TRANSAKSI', 'JENIS_TABUNGAN', 'FILE_NAME', 'DRIVE_FILE_ID', 'DRIVE_URL', 'DIBUAT_PADA', 'DIBUAT_OLEH', 'CETAK_KE'],
  AUDIT_LOG: ['ID_AUDIT', 'WAKTU', 'ID_USER', 'USERNAME', 'ROLE', 'AKSI', 'MODUL', 'TARGET_ID', 'DETAIL', 'STATUS'],
  TARIF_SPP: ['ID_TARIF', 'ID_KELAS', 'NAMA_KELAS', 'TAHUN_PELAJARAN_ID', 'TAHUN_PELAJARAN', 'NOMINAL', 'AKTIF', 'CREATED_AT', 'UPDATED_AT'],
  PERIODE_SPP: ['ID_PERIODE', 'TAHUN_PELAJARAN_ID', 'TAHUN_PELAJARAN', 'BULAN', 'TAHUN', 'PERIODE_KEY', 'LABEL', 'TANGGAL_JATUH_TEMPO', 'AKTIF', 'CREATED_AT'],
  KERINGANAN_SPP: ['ID_KERINGANAN', 'ID_SISWA', 'NIS', 'NAMA_SISWA', 'TIPE', 'NILAI', 'BERLAKU_MULAI', 'BERLAKU_SAMPAI', 'ALASAN', 'AKTIF', 'CREATED_AT', 'UPDATED_AT'],
  TAGIHAN_SPP: ['ID_TAGIHAN', 'ID_SISWA', 'NIS', 'NAMA_SISWA', 'ID_KELAS', 'KELAS', 'TAHUN_PELAJARAN_ID', 'TAHUN_PELAJARAN', 'PERIODE_KEY', 'BULAN_LABEL', 'TANGGAL_JATUH_TEMPO', 'NOMINAL_AWAL', 'POTONGAN', 'NOMINAL_TAGIHAN', 'TOTAL_DIBAYAR', 'SISA_TAGIHAN', 'STATUS', 'AKTIF', 'KETERANGAN_KERINGANAN', 'CREATED_AT', 'UPDATED_AT'],
  PEMBAYARAN_SPP: ['ID_PEMBAYARAN', 'NO_BUKTI', 'TANGGAL', 'TANGGAL_KEY', 'ID_SISWA', 'NIS', 'NAMA_SISWA', 'KELAS', 'ITEMS_JSON', 'TOTAL_NOMINAL', 'METODE', 'KETERANGAN', 'ID_PETUGAS', 'NAMA_PETUGAS', 'STATUS', 'CANCEL_REASON', 'CANCELLED_BY', 'CANCELLED_AT', 'CLIENT_REQUEST_ID']
};

function getSpreadsheet_() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty('SITAB_SPREADSHEET_ID');
  if (ssId) {
    try { return SpreadsheetApp.openById(ssId); } catch (e) {}
  }
  return ensureSpreadsheetDatabase_();
}

function ensureSpreadsheetDatabase_() {
  var props = PropertiesService.getScriptProperties();
  var existingId = props.getProperty('SITAB_SPREADSHEET_ID');
  var ss;
  if (existingId) {
    try { ss = SpreadsheetApp.openById(existingId); } catch (e) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('SITAB_DATABASE_SEKOLAH');
    props.setProperty('SITAB_SPREADSHEET_ID', ss.getId());
  }

  Object.keys(SITAB_TABLES).forEach(function (sheetName) {
    var headers = SITAB_TABLES[sheetName];
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#1d4ed8').setFontColor('#ffffff');
    } else if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
  });

  // Hapus sheet default Sheet1 bila sudah tidak diperlukan
  var defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1) {
    ss.deleteSheet(defaultSheet);
  }

  // Isi pengaturan awal jika kosong
  if (readTable_('PENGATURAN').length === 0) {
    var defaults = [
      ['NAMA_SEKOLAH', 'SMPN Budi Luhur', 'Nama resmi sekolah/madrasah'],
      ['NPSN', '20104892', 'Nomor Pokok Sekolah Nasional'],
      ['ALAMAT_SEKOLAH', 'Jl. Pendidikan No. 12', 'Alamat sekolah'],
      ['KOTA', 'Jakarta Selatan', 'Kota/Kabupaten'],
      ['NO_TELEPON', '(021) 724-8891', 'Telepon sekolah'],
      ['NAMA_KEPALA_SEKOLAH', 'Dr. Hj. Ratna Kusuma, M.Pd.', 'Nama Kepala Madrasah/Sekolah untuk tanda tangan laporan'],
      ['NIP_KEPALA_SEKOLAH', '', 'NIP Kepala Madrasah/Sekolah (opsional)'],
      ['NAMA_BENDAHARA', 'Siti Aminah, S.E.', 'Nama Bendahara untuk tanda tangan laporan'],
      ['TEMPAT_CETAK', 'Jakarta Selatan', 'Kota/tempat cetak dokumen laporan'],
      ['MODE_TANGGAL_CETAK', 'OTOMATIS', 'OTOMATIS atau MANUAL'],
      ['TANGGAL_CETAK_MANUAL', '', 'Tanggal cetak manual format YYYY-MM-DD'],
      ['LOGO_URL', '', 'URL logo sekolah untuk header laporan'],
      ['NOMINAL_WAJIB_DEFAULT', '50000', 'Nominal setoran tabungan wajib per periode'],
      ['FREKUENSI_WAJIB', 'BULANAN', 'HARIAN / MINGGUAN / BULANAN'],
      ['FOOTER_STRUK', 'Terima kasih telah menabung.', 'Pesan bagian bawah struk'],
      ['STUDENT_LOGIN_MODE', 'NIS', 'Mode username login siswa: NIS atau NISN'],
      ['TIMEZONE', 'Asia/Jakarta', 'Zona waktu aplikasi']
    ];
    defaults.forEach(function (row) {
      appendRowObject_('PENGATURAN', {
        KUNCI: row[0], NILAI: row[1], DESKRIPSI: row[2], UPDATED_AT: new Date().toISOString()
      });
    });
  }

  // Seed jenis tabungan
  if (readTable_('JENIS_TABUNGAN').length === 0) {
    appendRowObject_('JENIS_TABUNGAN', {
      ID_JENIS: 'JT-WAJIB', KODE: 'WAJIB', NAMA: 'Tabungan Wajib',
      DESKRIPSI: 'Simpanan wajib siswa sesuai ketentuan periode sekolah', NOMINAL_WAJIB: 50000, FREKUENSI: 'BULANAN', AKTIF: 'TRUE'
    });
    appendRowObject_('JENIS_TABUNGAN', {
      ID_JENIS: 'JT-REGULER', KODE: 'REGULER', NAMA: 'Tabungan Reguler',
      DESKRIPSI: 'Simpanan sukarela dengan nominal bebas', NOMINAL_WAJIB: 0, FREKUENSI: 'BULANAN', AKTIF: 'TRUE'
    });
  }

  // Seed tahun pelajaran aktif
  if (readTable_('TAHUN_PELAJARAN').length === 0) {
    appendRowObject_('TAHUN_PELAJARAN', {
      ID_TAHUN_PELAJARAN: 'TP-2026-2027', NAMA: '2026/2027', AKTIF: 'TRUE', TANGGAL_MULAI: '2026-07-13', TANGGAL_SELESAI: '2027-06-26'
    });
  }

  return ss;
}

function readTable_(sheetName) {
  var sheet = getSpreadsheet_().getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getValues();
  var headers = values[0];
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = values[r][c];
    }
    rows.push(obj);
  }
  return rows;
}

function appendRowObject_(sheetName, obj) {
  var headers = SITAB_TABLES[sheetName];
  var sheet = getSpreadsheet_().getSheetByName(sheetName);
  var row = headers.map(function (h) { return obj[h] !== undefined ? obj[h] : ''; });
  sheet.appendRow(row);
  return obj;
}

function updateRowById_(sheetName, idColumn, idValue, updates) {
  var headers = SITAB_TABLES[sheetName];
  var sheet = getSpreadsheet_().getSheetByName(sheetName);
  var data = sheet.getDataRange().getValues();
  var idIdx = headers.indexOf(idColumn);
  if (idIdx === -1) throw new Error('Kolom ID tidak ditemukan: ' + idColumn);

  for (var r = 1; r < data.length; r++) {
    if (String(data[r][idIdx]) === String(idValue)) {
      Object.keys(updates).forEach(function (k) {
        var colIdx = headers.indexOf(k);
        if (colIdx !== -1) {
          sheet.getRange(r + 1, colIdx + 1).setValue(updates[k]);
        }
      });
      return true;
    }
  }
  return false;
}

function deleteRowById_(sheetName, idColumn, idValue) {
  var headers = SITAB_TABLES[sheetName];
  var sheet = getSpreadsheet_().getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return false;
  var data = sheet.getDataRange().getValues();
  var idIdx = headers.indexOf(idColumn);
  if (idIdx === -1) throw new Error('Kolom ID tidak ditemukan: ' + idColumn);

  for (var r = data.length - 1; r >= 1; r--) {
    if (String(data[r][idIdx]) === String(idValue)) {
      sheet.deleteRow(r + 1);
      return true;
    }
  }
  return false;
}

function getSettingsMap_() {
  var rows = readTable_('PENGATURAN');
  var map = {};
  rows.forEach(function (r) { map[r.KUNCI] = r.NILAI; });
  return map;
}

function getPublicSettings_() {
  var m = getSettingsMap_();
  return {
    namaSekolah: m.NAMA_SEKOLAH || 'SMPN Budi Luhur',
    npsn: m.NPSN || '',
    alamatSekolah: m.ALAMAT_SEKOLAH || '',
    kota: m.KOTA || '',
    noTelepon: m.NO_TELEPON || '',
    namaKepalaSekolah: m.NAMA_KEPALA_SEKOLAH || '',
    nipKepalaSekolah: m.NIP_KEPALA_SEKOLAH || '',
    namaBendahara: m.NAMA_BENDAHARA || '',
    tempatCetak: m.TEMPAT_CETAK || m.KOTA || '',
    modeTanggalCetak: m.MODE_TANGGAL_CETAK || 'OTOMATIS',
    tanggalCetakManual: m.TANGGAL_CETAK_MANUAL || '',
    logoUrl: m.LOGO_URL || '',
    nominalWajibDefault: Number(m.NOMINAL_WAJIB_DEFAULT || 50000),
    frekuensiWajib: m.FREKUENSI_WAJIB || 'BULANAN',
    footerStruk: m.FOOTER_STRUK || 'Terima kasih telah menabung.',
    studentLoginMode: m.STUDENT_LOGIN_MODE === 'NISN' ? 'NISN' : 'NIS',
    timezone: m.TIMEZONE || 'Asia/Jakarta'
  };
}

function setSettingValue_(kunci, nilai, deskripsi) {
  var existing = readTable_('PENGATURAN').find(function (r) { return r.KUNCI === kunci; });
  if (existing) {
    updateRowById_('PENGATURAN', 'KUNCI', kunci, { NILAI: nilai, UPDATED_AT: new Date().toISOString() });
  } else {
    appendRowObject_('PENGATURAN', { KUNCI: kunci, NILAI: nilai, DESKRIPSI: deskripsi || '', UPDATED_AT: new Date().toISOString() });
  }
}

function writeAuditLog_(idUser, username, role, aksi, modul, targetId, detail, status) {
  appendRowObject_('AUDIT_LOG', {
    ID_AUDIT: generateSitabId_('AUD'),
    WAKTU: new Date().toISOString(),
    ID_USER: idUser,
    USERNAME: username,
    ROLE: role,
    AKSI: aksi,
    MODUL: modul,
    TARGET_ID: targetId,
    DETAIL: detail,
    STATUS: status
  });
}
