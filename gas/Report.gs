/**
 * SITAB - File: Report.gs
 * Laporan Harian, Mingguan, Bulanan, Tahunan, dan Individu Siswa
 * dengan pemisahan ketat Tabungan WAJIB dan REGULER.
 */

function generateReportData_(session, params) {
  params = params || {};
  var tipe = String(params.tipe || 'HARIAN').toUpperCase();
  var todayKey = params.tanggal || formatJakartaDateKey_(new Date());
  var start = params.startDate || todayKey;
  var end = params.endDate || todayKey;

  if (tipe === 'BULANAN' && params.tahun && params.bulan) {
    var mStr = String(params.bulan);
    if (mStr.length === 1) mStr = '0' + mStr;
    start = params.tahun + '-' + mStr + '-01';
    var lastDay = new Date(Number(params.tahun), Number(params.bulan), 0).getDate();
    end = params.tahun + '-' + mStr + '-' + (lastDay < 10 ? '0' + lastDay : String(lastDay));
  } else if (tipe === 'TAHUNAN' && params.tahun) {
    start = params.tahun + '-01-01';
    end = params.tahun + '-12-31';
  }

  var allTx = readTable_('TRANSAKSI').filter(function (t) { return t.STATUS === 'BERHASIL'; });
  if (session.role === 'SISWA') {
    allTx = allTx.filter(function (t) { return session.studentIds.indexOf(t.ID_SISWA) !== -1; });
  }

  var periodTx = allTx.filter(function (t) {
    var dk = String(t.TANGGAL_KEY);
    if (dk < start || dk > end) return false;
    if (params.jenisTabungan && params.jenisTabungan !== 'ALL' && t.JENIS_TABUNGAN !== params.jenisTabungan) return false;
    if (params.jenisTransaksi && params.jenisTransaksi !== 'ALL' && t.JENIS_TRANSAKSI !== params.jenisTransaksi) return false;
    if (params.idKelas && params.idKelas !== 'ALL' && t.ID_KELAS !== params.idKelas) return false;
    if (params.idSiswa && params.idSiswa !== 'ALL' && t.ID_SISWA !== params.idSiswa) return false;
    return true;
  });

  function calcBucket(code) {
    var setoran = 0, penarikan = 0, penyesuaian = 0, count = 0;
    var siswaMap = {};
    periodTx.forEach(function (t) {
      if (t.JENIS_TABUNGAN !== code) return;
      count++;
      siswaMap[t.ID_SISWA] = true;
      var nom = Number(t.NOMINAL || 0);
      if (t.JENIS_TRANSAKSI === 'SETORAN') setoran += nom;
      else if (t.JENIS_TRANSAKSI === 'PENARIKAN') penarikan += nom;
      else if (t.JENIS_TRANSAKSI === 'PENYESUAIAN') penyesuaian += nom;
    });
    return {
      jumlahTransaksi: count,
      jumlahSiswa: Object.keys(siswaMap).length,
      totalSetoran: setoran,
      totalPenarikan: penarikan,
      totalPenyesuaian: penyesuaian,
      saldoBersihPeriode: setoran - penarikan + penyesuaian
    };
  }

  var wajib = calcBucket('WAJIB');
  var reguler = calcBucket('REGULER');

  // Saldo akhir kumulatif sampai `end` (berbeda dari total setoran periode)
  var upToEnd = allTx.filter(function (t) { return String(t.TANGGAL_KEY) <= end; });
  var students = readTable_('SISWA');
  if (session.role === 'SISWA') students = students.filter(function (s) { return session.studentIds.indexOf(s.ID_SISWA) !== -1; });
  if (params.idKelas && params.idKelas !== 'ALL') students = students.filter(function (s) { return s.ID_KELAS === params.idKelas; });
  if (params.idSiswa && params.idSiswa !== 'ALL') students = students.filter(function (s) { return s.ID_SISWA === params.idSiswa; });

  var endWajib = 0, endReguler = 0;
  students.forEach(function (s) {
    var b = computeStudentBalance_(s.ID_SISWA, upToEnd);
    endWajib += b.saldoWajib;
    endReguler += b.saldoReguler;
  });

  return {
    ok: true,
    tipe: tipe,
    tanggalMulai: start,
    tanggalSelesai: end,
    rekapWajib: wajib,
    rekapReguler: reguler,
    rekapKeseluruhan: {
      totalSetoranWajib: wajib.totalSetoran,
      totalSetoranReguler: reguler.totalSetoran,
      totalSeluruhSetoran: wajib.totalSetoran + reguler.totalSetoran,
      totalPenarikanWajib: wajib.totalPenarikan,
      totalPenarikanReguler: reguler.totalPenarikan,
      totalSeluruhPenarikan: wajib.totalPenarikan + reguler.totalPenarikan,
      saldoAkhirKumulatifWajib: endWajib,
      saldoAkhirKumulatifReguler: endReguler,
      saldoAkhirKumulatifTotal: endWajib + endReguler
    },
    transaksi: periodTx
  };
}

function formatLongDateId_(dateInput) {
  var months = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  var s = String(dateInput || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    var p = s.split('-');
    return Number(p[2]) + ' ' + months[Number(p[1]) - 1] + ' ' + p[0];
  }
  var d = new Date();
  var fmt = Utilities.formatDate(d, 'Asia/Jakarta', 'yyyy-MM-dd').split('-');
  return Number(fmt[2]) + ' ' + months[Number(fmt[1]) - 1] + ' ' + fmt[0];
}

function saveReportPdfToDrive_(session, params) {
  var rep = generateReportData_(session, params);
  if (!rep.ok) return rep;
  var sch = getPublicSettings_();
  var fileName = 'BUKU_REKENING_' + rep.tipe + '_' + rep.tanggalMulai + '.pdf';

  var txSorted = rep.transaksi.slice().sort(function (a, b) {
    var dc = String(a.TANGGAL_KEY).localeCompare(String(b.TANGGAL_KEY));
    if (dc !== 0) return dc;
    return String(a.NO_TRANSAKSI).localeCompare(String(b.NO_TRANSAKSI));
  });

  // Saldo awal sebelum tanggalMulai
  var allValidBefore = readTable_('TRANSAKSI').filter(function (t) {
    return t.STATUS === 'BERHASIL' && String(t.TANGGAL_KEY) < rep.tanggalMulai &&
      (!params.idSiswa || params.idSiswa === 'ALL' || t.ID_SISWA === params.idSiswa) &&
      (!params.idKelas || params.idKelas === 'ALL' || t.ID_KELAS === params.idKelas);
  });
  var runWajib = 0, runReguler = 0;
  allValidBefore.forEach(function (t) {
    var n = Number(t.NOMINAL || 0);
    var delta = t.JENIS_TRANSAKSI === 'PENARIKAN' ? -n : n;
    if (t.JENIS_TABUNGAN === 'WAJIB') runWajib += delta;
    else runReguler += delta;
  });
  var openWajib = runWajib, openReguler = runReguler;

  var rowsHtml = '<tr style="background:#fef9c3;font-weight:bold;color:#123B75"><td style="text-align:center">-</td><td colspan="5">Saldo Awal Periode</td><td style="text-align:right">-</td><td style="text-align:right">-</td><td style="text-align:right">' + formatRupiahGas_(openWajib) + '</td><td style="text-align:right">' + formatRupiahGas_(openReguler) + '</td><td style="text-align:right">' + formatRupiahGas_(openWajib + openReguler) + '</td></tr>';
  txSorted.forEach(function (t, i) {
    var n = Number(t.NOMINAL || 0);
    var setor = (t.JENIS_TRANSAKSI === 'SETORAN' || (t.JENIS_TRANSAKSI === 'PENYESUAIAN' && n >= 0)) ? Math.abs(n) : 0;
    var tarik = (t.JENIS_TRANSAKSI === 'PENARIKAN' || (t.JENIS_TRANSAKSI === 'PENYESUAIAN' && n < 0)) ? Math.abs(n) : 0;
    var delta = t.JENIS_TRANSAKSI === 'PENARIKAN' ? -n : n;
    if (t.JENIS_TABUNGAN === 'WAJIB') runWajib += delta;
    else runReguler += delta;
    rowsHtml += '<tr><td style="text-align:center">' + (i + 1) + '</td><td>' + escapeHtml_(t.TANGGAL_KEY) + '</td><td>' + escapeHtml_(t.NO_TRANSAKSI) + '</td><td>' + escapeHtml_(t.JENIS_TRANSAKSI) + '</td><td>' + escapeHtml_(t.JENIS_TABUNGAN) + '</td><td>' + escapeHtml_(t.KETERANGAN || t.NAMA_SISWA) + '</td><td style="text-align:right">' + (setor ? formatRupiahGas_(setor) : '-') + '</td><td style="text-align:right">' + (tarik ? formatRupiahGas_(tarik) : '-') + '</td><td style="text-align:right">' + formatRupiahGas_(runWajib) + '</td><td style="text-align:right">' + formatRupiahGas_(runReguler) + '</td><td style="text-align:right;font-weight:bold">' + formatRupiahGas_(runWajib + runReguler) + '</td></tr>';
  });

  var printPlace = sch.tempatCetak || sch.kota || '';
  var printDate = sch.modeTanggalCetak === 'MANUAL' && sch.tanggalCetakManual
    ? formatLongDateId_(sch.tanggalCetakManual)
    : formatLongDateId_();
  var placeDate = printPlace ? printPlace + ', ' + printDate : printDate;

  var html = '<html><head><meta charset="utf-8"><style>@page{size:A4 landscape;margin:10mm}body{font-family:Arial,sans-serif;font-size:9px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border:1px solid #cbd5e1;padding:4px 5px}th{background:#123B75;color:#fff;font-size:8.5px}.bar{height:3px;background:#F5B82E;margin-bottom:8px}.cards{width:100%;margin-top:10px;border:none}.cards td{border:1px solid #cbd5e1;padding:8px;width:33%}.sig{width:100%;margin-top:20px;border:none}.sig td{border:none;text-align:center;width:50%}</style></head><body>' +
    '<div style="border-bottom:3px solid #123B75;padding-bottom:6px"><b style="color:#1769E8;font-size:8px">SITAB · SISTEM INFORMASI TABUNGAN SISWA</b><br><b style="color:#123B75;font-size:14px">' + escapeHtml_(sch.namaSekolah.toUpperCase()) + '</b><br><span style="color:#475569;font-size:8.5px">' + escapeHtml_(sch.alamatSekolah) + '</span><span style="float:right;background:#123B75;color:#fff;padding:4px 8px;font-weight:bold;font-size:9px">BUKU REKENING TABUNGAN SISWA</span></div><div class="bar"></div>' +
    '<div style="font-size:8.5px;margin-bottom:4px">Periode: <b>' + rep.tanggalMulai + ' s/d ' + rep.tanggalSelesai + '</b></div>' +
    '<table><thead><tr><th>No.</th><th>Tanggal</th><th>No. Bukti</th><th>Jenis</th><th>Tabungan</th><th>Keterangan</th><th>Setoran</th><th>Penarikan</th><th>Saldo Wajib</th><th>Saldo Reguler</th><th>Total Saldo</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
    '<table class="cards"><tr><td style="background:#eff6ff"><b style="color:#1769E8;font-size:7.5px">A. SALDO TABUNGAN WAJIB</b><br><b style="font-size:12px;color:#123B75">' + formatRupiahGas_(runWajib) + '</b></td><td style="background:#ecfdf5"><b style="color:#0f766e;font-size:7.5px">B. SALDO TABUNGAN REGULER</b><br><b style="font-size:12px;color:#064e3b">' + formatRupiahGas_(runReguler) + '</b></td><td style="background:#123B75;color:#fff"><b style="color:#F5B82E;font-size:7.5px">C. TOTAL KESELURUHAN SALDO</b><br><b style="font-size:12px">' + formatRupiahGas_(runWajib + runReguler) + '</b></td></tr></table>' +
    '<table class="sig"><tr><td>Mengetahui,<br><b>Kepala Madrasah</b><br><br><br><br><u><b>' + escapeHtml_(sch.namaKepalaSekolah || '____________________') + '</b></u>' + (sch.nipKepalaSekolah ? '<br>NIP. ' + escapeHtml_(sch.nipKepalaSekolah) : '') + '</td><td>' + escapeHtml_(placeDate) + ',<br><b>Bendahara</b><br><br><br><br><u><b>' + escapeHtml_(sch.namaBendahara || '____________________') + '</b></u></td></tr></table></body></html>';

  var blob = Utilities.newBlob(html, 'text/html', fileName).getAs(MimeType.PDF).setName(fileName);
  var keyMap = { HARIAN: 'laporanHarianId', MINGGUAN: 'laporanMingguanId', BULANAN: 'laporanBulananId', TAHUNAN: 'laporanTahunanId' };
  var file = saveBlobToSitabFolder_(keyMap[rep.tipe] || 'laporanHarianId', blob);

  writeAuditLog_(session.idUser, session.username, session.role, 'ARSIP_LAPORAN_PDF', 'LAPORAN', fileName, 'Buku rekening PDF tersimpan di Google Drive.', 'BERHASIL');
  return { ok: true, fileId: file.getId(), fileUrl: file.getUrl(), fileName: fileName };
}
