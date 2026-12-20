/**
 * SITAB - File: Drive.gs
 * Pembuatan struktur folder otomatis Google Drive dan penyimpanan file arsip.
 */

function getOrCreateFolder_(parent, name) {
  var it = parent ? parent.getFoldersByName(name) : DriveApp.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent ? parent.createFolder(name) : DriveApp.createFolder(name);
}

function ensureDriveFolderStructure_() {
  var root = getOrCreateFolder_(null, 'SITAB_DATABASE');
  var struk = getOrCreateFolder_(root, 'STRUK_TRANSAKSI');
  var strukSetoran = getOrCreateFolder_(struk, 'SETORAN');
  var strukPenarikan = getOrCreateFolder_(struk, 'PENARIKAN');

  var laporan = getOrCreateFolder_(root, 'LAPORAN');
  var lapHarian = getOrCreateFolder_(laporan, 'HARIAN');
  var lapMingguan = getOrCreateFolder_(laporan, 'MINGGUAN');
  var lapBulanan = getOrCreateFolder_(laporan, 'BULANAN');
  var lapBulananWajib = getOrCreateFolder_(lapBulanan, 'TABUNGAN_WAJIB');
  var lapBulananReguler = getOrCreateFolder_(lapBulanan, 'TABUNGAN_REGULER');
  var lapBulananSpp = getOrCreateFolder_(lapBulanan, 'PEMBAYARAN_SPP');
  var lapBulananKeseluruhan = getOrCreateFolder_(lapBulanan, 'LAPORAN_KESELURUHAN');
  var lapTahunan = getOrCreateFolder_(laporan, 'TAHUNAN');

  var backup = getOrCreateFolder_(root, 'BACKUP');
  var dokumen = getOrCreateFolder_(root, 'DOKUMEN');

  var map = {
    rootId: root.getId(),
    strukSetoranId: strukSetoran.getId(),
    strukPenarikanId: strukPenarikan.getId(),
    laporanHarianId: lapHarian.getId(),
    laporanMingguanId: lapMingguan.getId(),
    laporanBulananId: lapBulanan.getId(),
    laporanBulananWajibId: lapBulananWajib.getId(),
    laporanBulananRegulerId: lapBulananReguler.getId(),
    laporanBulananSppId: lapBulananSpp.getId(),
    laporanBulananKeseluruhanId: lapBulananKeseluruhan.getId(),
    laporanTahunanId: lapTahunan.getId(),
    backupId: backup.getId(),
    dokumenId: dokumen.getId()
  };

  setSettingValue_('DRIVE_FOLDER_MAP', JSON.stringify(map), 'Peta ID folder Google Drive SITAB');
  return map;
}

function getDriveFolderMap_() {
  var raw = getSettingsMap_().DRIVE_FOLDER_MAP;
  if (raw) {
    try {
      var parsed = JSON.parse(raw);
      if (parsed.laporanBulananWajibId && parsed.laporanBulananRegulerId && parsed.laporanBulananSppId && parsed.laporanBulananKeseluruhanId) {
        return parsed;
      }
    } catch (e) {}
  }
  return ensureDriveFolderStructure_();
}

function saveBlobToSitabFolder_(folderKey, blob) {
  var map = getDriveFolderMap_();
  var folderId = map[folderKey] || map.rootId;
  var folder = DriveApp.getFolderById(folderId);
  return folder.createFile(blob);
}

/**
 * Menyimpan PDF laporan bulanan siswa ke subfolder sesuai jenis laporan
 * dengan akses PRIVATE (dilarang membagikan tautan publik tanpa perlindungan).
 * Opsional: jika authorizedEmail diberikan, berikan akses VIEW hanya kepada email tersebut.
 */
function saveMonthlyReportPdfPrivate_(reportType, blob, authorizedEmail) {
  var folderMap = {
    TABUNGAN_WAJIB: 'laporanBulananWajibId',
    TABUNGAN_REGULER: 'laporanBulananRegulerId',
    PEMBAYARAN_SPP: 'laporanBulananSppId',
    LAPORAN_KESELURUHAN: 'laporanBulananKeseluruhanId'
  };
  var key = folderMap[String(reportType || '').toUpperCase()] || 'laporanBulananKeseluruhanId';
  var file = saveBlobToSitabFolder_(key, blob);
  file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  if (authorizedEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(authorizedEmail).trim())) {
    file.addViewer(String(authorizedEmail).trim());
  }
  return {
    fileId: file.getId(),
    fileName: file.getName(),
    url: file.getUrl(),
    folderKey: key
  };
}

function backupDatabaseToDrive_(session) {
  var ss = getSpreadsheet_();
  var map = getDriveFolderMap_();
  var backupFolder = DriveApp.getFolderById(map.backupId);
  var stamp = formatJakartaDateKey_(new Date());
  var copy = DriveApp.getFileById(ss.getId()).makeCopy('SITAB_BACKUP_' + stamp, backupFolder);
  writeAuditLog_(session.idUser, session.username, session.role, 'BACKUP_DRIVE', 'DATABASE', copy.getId(), 'Backup spreadsheet dibuat di folder BACKUP.', 'BERHASIL');
  return { ok: true, fileId: copy.getId(), fileName: copy.getName(), url: copy.getUrl() };
}
