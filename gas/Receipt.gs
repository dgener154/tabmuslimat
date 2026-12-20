/**
 * SITAB - File: Receipt.gs
 * Pembuatan metadata struk dan arsip PDF struk transaksi ke Google Drive.
 */

function ensureReceiptEntry_(tx, dibuatOleh) {
  var existing = readTable_('STRUK').find(function (s) { return s.NO_TRANSAKSI === tx.NO_TRANSAKSI; });
  if (existing) return existing;
  var entry = {
    ID_STRUK: generateSitabId_('STR'),
    NO_TRANSAKSI: tx.NO_TRANSAKSI,
    ID_TRANSAKSI: tx.ID_TRANSAKSI,
    JENIS_TRANSAKSI: tx.JENIS_TRANSAKSI,
    JENIS_TABUNGAN: tx.JENIS_TABUNGAN,
    FILE_NAME: 'STRUK_' + tx.NO_TRANSAKSI + '.pdf',
    DRIVE_FILE_ID: '',
    DRIVE_URL: '',
    DIBUAT_PADA: new Date().toISOString(),
    DIBUAT_OLEH: dibuatOleh,
    CETAK_KE: 0
  };
  appendRowObject_('STRUK', entry);
  return entry;
}

function getReceiptData_(session, noTransaksi) {
  var tx = readTable_('TRANSAKSI').find(function (t) { return t.NO_TRANSAKSI === noTransaksi; });
  if (!tx) return { ok: false, error: 'Transaksi tidak ditemukan.' };
  if (!canAccessStudent_(session, tx.ID_SISWA)) return { ok: false, error: 'Akses struk ditolak.' };
  var struk = ensureReceiptEntry_(tx, session.nama);
  return { ok: true, transaksi: tx, struk: struk, sekolah: getPublicSettings_() };
}

function saveReceiptPdfToDrive_(session, noTransaksi) {
  var info = getReceiptData_(session, noTransaksi);
  if (!info.ok) return info;

  var tx = info.transaksi;
  var sch = info.sekolah;
  var html = [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    'body{font-family:Arial,sans-serif;color:#0f172a;padding:24px;font-size:12px;}',
    '.box{max-width:480px;margin:0 auto;border:1px solid #cbd5e1;padding:20px;}',
    '.head{text-align:center;border-bottom:2px solid #1d4ed8;padding-bottom:10px;margin-bottom:14px;}',
    'h2{margin:0;font-size:16px;color:#1e3a8a;} .sub{color:#475569;font-size:11px;margin-top:4px;}',
    'table{width:100%;border-collapse:collapse;margin-top:8px;} td{padding:5px 0;border-bottom:1px dashed #e2e8f0;}',
    '.r{text-align:right;font-family:monospace;font-weight:bold;} .foot{text-align:center;margin-top:18px;font-style:italic;color:#475569;}',
    '</style></head><body><div class="box">',
    '<div class="head"><h2>' + escapeHtml_(sch.namaSekolah) + '</h2><div class="sub">' + escapeHtml_(sch.alamatSekolah) + '</div><h3 style="margin:8px 0 0">BUKTI TRANSAKSI TABUNGAN</h3></div>',
    '<table>',
    '<tr><td>No. Transaksi</td><td class="r">' + escapeHtml_(tx.NO_TRANSAKSI) + '</td></tr>',
    '<tr><td>Tanggal & Waktu</td><td class="r">' + formatJakartaDateTime_(new Date(tx.TANGGAL)) + '</td></tr>',
    '<tr><td>Nama Siswa</td><td class="r">' + escapeHtml_(tx.NAMA_SISWA) + '</td></tr>',
    '<tr><td>NIS / NISN</td><td class="r">' + escapeHtml_(tx.NIS) + ' / ' + escapeHtml_(tx.NISN) + '</td></tr>',
    '<tr><td>Kelas</td><td class="r">' + escapeHtml_(tx.KELAS) + '</td></tr>',
    '<tr><td>Jenis Transaksi</td><td class="r">' + escapeHtml_(tx.JENIS_TRANSAKSI) + '</td></tr>',
    '<tr><td>Jenis Tabungan</td><td class="r">' + escapeHtml_(tx.JENIS_TABUNGAN) + '</td></tr>',
    '<tr><td>Nominal</td><td class="r">' + formatRupiahGas_(tx.NOMINAL) + '</td></tr>',
    '<tr><td>Saldo Sebelum</td><td class="r">' + formatRupiahGas_(tx.SALDO_SEBELUM) + '</td></tr>',
    '<tr><td>Saldo Sesudah</td><td class="r">' + formatRupiahGas_(tx.SALDO_SESUDAH) + '</td></tr>',
    '<tr><td>Keterangan</td><td class="r">' + escapeHtml_(tx.KETERANGAN) + '</td></tr>',
    '<tr><td>Petugas</td><td class="r">' + escapeHtml_(tx.NAMA_PETUGAS) + '</td></tr>',
    '</table>',
    '<div class="foot">' + escapeHtml_(sch.footerStruk) + '</div></div></body></html>'
  ].join('');

  var blob = Utilities.newBlob(html, 'text/html', info.struk.FILE_NAME).getAs(MimeType.PDF).setName(info.struk.FILE_NAME);
  var subKey = tx.JENIS_TRANSAKSI === 'PENARIKAN' ? 'strukPenarikanId' : 'strukSetoranId';
  var file = saveBlobToSitabFolder_(subKey, blob);

  updateRowById_('STRUK', 'NO_TRANSAKSI', noTransaksi, {
    DRIVE_FILE_ID: file.getId(),
    DRIVE_URL: file.getUrl(),
    CETAK_KE: Number(info.struk.CETAK_KE || 0) + 1
  });

  writeAuditLog_(session.idUser, session.username, session.role, 'ARSIP_STRUK_PDF', 'STRUK', noTransaksi, 'File PDF tersimpan: ' + info.struk.FILE_NAME, 'BERHASIL');
  return { ok: true, fileId: file.getId(), fileUrl: file.getUrl(), fileName: info.struk.FILE_NAME };
}

function escapeHtml_(str) {
  return String(str || '').replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
