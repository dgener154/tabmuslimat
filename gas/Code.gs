/**
 * SITAB - Sistem Informasi Tabungan Siswa
 * File: Code.gs (Entry point Web App & REST API Router)
 * Zona Waktu: Asia/Jakarta
 */

var SITAB_VERSION = '1.0.0';
var SITAB_TIMEZONE = 'Asia/Jakarta';

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  if (params.action === 'ping') {
    return jsonResponse_({
      ok: true,
      app: 'SITAB',
      version: SITAB_VERSION,
      timezone: SITAB_TIMEZONE,
      timestamp: formatJakartaDateTime_(new Date())
    });
  }

  var template = HtmlService.createTemplateFromFile('Index');
  template.appVersion = SITAB_VERSION;
  return template.evaluate()
    .setTitle('SITAB — Sistem Informasi Tabungan Siswa')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  try {
    var payload = {};
    if (e && e.postData && e.postData.contents) {
      payload = JSON.parse(e.postData.contents);
    }
    var action = String(payload.action || '');
    var token = String(payload.token || '');
    var data = payload.data || {};
    var result = apiDispatch(action, data, token);
    return jsonResponse_(result);
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  }
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Dispatcher tunggal untuk google.script.run dan REST doPost.
 * Semua aksi selain auth_login & auth_setup wajib memiliki token sesi valid.
 */
function apiDispatch(action, data, token) {
  data = data || {};
  try {
    switch (action) {
      case 'ping':
        return { ok: true, message: 'Koneksi SITAB GAS aktif', time: formatJakartaDateTime_(new Date()) };
      case 'auth_status':
        return authStatus_();
      case 'auth_setup':
        return authInitialSetup_(data);
      case 'auth_login':
        return authLogin_(data.username, data.password);
      case 'auth_logout':
        return authLogout_(token);
    }

    var session = requireSession_(token);

    switch (action) {
      case 'auth_me':
        return { ok: true, user: safeUser_(session.user), pengaturan: getPublicSettings_() };
      case 'auth_change_password':
        return authChangePassword_(session, data.currentPassword, data.newPassword);

      // Dashboard
      case 'dashboard_get':
        return getDashboardData_(session, data.studentId);

      // Master Data
      case 'students_list':
        return listStudents_(session, data);
      case 'student_create':
        requireRole_(session, ['ADMIN']);
        return createStudent_(session, data);
      case 'student_update':
        requireRole_(session, ['ADMIN']);
        return updateStudent_(session, data);
      case 'student_delete':
        requireRole_(session, ['ADMIN']);
        return deleteStudent_(session, data.idSiswa);
      case 'students_import_csv':
        requireRole_(session, ['ADMIN']);
        return importStudentsBatch_(session, data.rows || [], { overwriteDuplicates: !!data.overwriteDuplicates });
      case 'classes_list':
        return listClasses_();
      case 'class_create':
        requireRole_(session, ['ADMIN']);
        return createClass_(session, data);

      // Transaksi
      case 'transactions_list':
        return listTransactions_(session, data);
      case 'deposit_create':
        requireRole_(session, ['ADMIN', 'BENDAHARA']);
        return recordDeposit_(session, data);
      case 'transaction_cancel':
        requireRole_(session, ['ADMIN']);
        return cancelTransaction_(session, data.idTransaksi, data.reason);
      case 'transaction_adjust':
        requireRole_(session, ['ADMIN']);
        return adjustTransaction_(session, data);

      // Penarikan
      case 'withdrawals_list':
        return listWithdrawals_(session, data.status);
      case 'withdrawal_request':
        requireRole_(session, ['SISWA', 'ADMIN']);
        return requestWithdrawal_(session, data);
      case 'withdrawal_approve':
        requireRole_(session, ['ADMIN']);
        return approveWithdrawal_(session, data.idPenarikan, data.catatanAdmin);
      case 'withdrawal_reject':
        requireRole_(session, ['ADMIN']);
        return rejectWithdrawal_(session, data.idPenarikan, data.catatanAdmin);

      // Struk
      case 'receipt_get':
        return getReceiptData_(session, data.noTransaksi);
      case 'receipt_save_pdf':
        return saveReceiptPdfToDrive_(session, data.noTransaksi);

      // Laporan
      case 'report_generate':
        return generateReportData_(session, data);
      case 'report_save_pdf':
        requireRole_(session, ['ADMIN', 'BENDAHARA']);
        return saveReportPdfToDrive_(session, data);

      // Administrasi
      case 'users_list':
        requireRole_(session, ['ADMIN']);
        return listUsers_();
      case 'user_create':
        requireRole_(session, ['ADMIN']);
        return createUser_(session, data);
      case 'user_update':
        requireRole_(session, ['ADMIN']);
        return updateUser_(session, data);
      case 'settings_get':
        return { ok: true, pengaturan: session.role === 'ADMIN' ? getSettingsMap_() : getPublicSettings_() };
      case 'settings_save':
        requireRole_(session, ['ADMIN']);
        return saveSettings_(session, data);
      case 'audit_list':
        requireRole_(session, ['ADMIN']);
        return listAuditLogs_(data);
      case 'system_init':
        requireRole_(session, ['ADMIN']);
        return initializeSitabSystem();
      case 'system_backup':
        requireRole_(session, ['ADMIN']);
        return backupDatabaseToDrive_(session);
      case 'system_verify_integrity':
        requireRole_(session, ['ADMIN']);
        return verifyAllBalances_(session);
      default:
        return { ok: false, error: 'Aksi tidak dikenali: ' + action };
    }
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

/** Helper format waktu Asia/Jakarta */
function formatJakartaDateKey_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), SITAB_TIMEZONE, 'yyyy-MM-dd');
}

function formatJakartaDDMMYYYY_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), SITAB_TIMEZONE, 'dd/MM/yyyy');
}

function formatJakartaDateTime_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), SITAB_TIMEZONE, 'dd/MM/yyyy HH:mm:ss') + ' WIB';
}

function generateSitabId_(prefix) {
  return prefix + '-' + Utilities.getUuid().slice(0, 8).toUpperCase();
}

function formatRupiahGas_(amount) {
  var num = Number(amount || 0);
  var abs = Math.abs(Math.round(num)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (num < 0 ? '-Rp ' : 'Rp ') + abs;
}

/**
 * Jalankan fungsi ini SEKALI dari Editor Apps Script untuk instalasi awal.
 */
function initializeSitabSystem() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = ensureSpreadsheetDatabase_();
    var folders = ensureDriveFolderStructure_();
    setSettingValue_('SPREADSHEET_ID', ss.getId());
    setSettingValue_('DRIVE_ROOT_FOLDER_ID', folders.rootId);
    setSettingValue_('DRIVE_FOLDER_MAP', JSON.stringify(folders));
    writeAuditLog_('SYSTEM', 'system', 'SYSTEM', 'INISIALISASI', 'SYSTEM', ss.getId(), 'Spreadsheet 12 tabel & struktur Google Drive berhasil dibuat.', 'BERHASIL');
    return { ok: true, spreadsheetId: ss.getId(), spreadsheetUrl: ss.getUrl(), folders: folders };
  } finally {
    lock.releaseLock();
  }
}
