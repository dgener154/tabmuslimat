/**
 * SITAB - File: Transaction.gs
 * Perhitungan saldo buku besar terpisah (WAJIB vs REGULER),
 * setoran dengan LockService, pencegahan transaksi ganda, pembatalan & koreksi.
 */

function computeStudentBalance_(idSiswa, allTx) {
  var txs = allTx || readTable_('TRANSAKSI');
  var sw = 0, pw = 0, adjw = 0;
  var sr = 0, pr = 0, adjr = 0;

  txs.forEach(function (t) {
    if (String(t.ID_SISWA) !== String(idSiswa) || t.STATUS !== 'BERHASIL') return;
    var nom = Number(t.NOMINAL || 0);
    if (t.JENIS_TABUNGAN === 'WAJIB') {
      if (t.JENIS_TRANSAKSI === 'SETORAN') sw += nom;
      else if (t.JENIS_TRANSAKSI === 'PENARIKAN') pw += nom;
      else if (t.JENIS_TRANSAKSI === 'PENYESUAIAN') adjw += nom;
    } else {
      if (t.JENIS_TRANSAKSI === 'SETORAN') sr += nom;
      else if (t.JENIS_TRANSAKSI === 'PENARIKAN') pr += nom;
      else if (t.JENIS_TRANSAKSI === 'PENYESUAIAN') adjr += nom;
    }
  });

  var saldoWajib = sw - pw + adjw;
  var saldoReguler = sr - pr + adjr;
  return {
    idSiswa: idSiswa,
    saldoWajib: saldoWajib,
    saldoReguler: saldoReguler,
    totalSaldo: saldoWajib + saldoReguler,
    totalSetoranWajib: sw,
    totalPenarikanWajib: pw,
    totalSetoranReguler: sr,
    totalPenarikanReguler: pr
  };
}

function syncSaldoCache_(idSiswa, allTx) {
  var bal = computeStudentBalance_(idSiswa, allTx);
  var rows = readTable_('SALDO');
  var payload = {
    ID_SISWA: idSiswa,
    SALDO_WAJIB: bal.saldoWajib,
    SALDO_REGULER: bal.saldoReguler,
    TOTAL_SALDO: bal.totalSaldo,
    TOTAL_SETORAN_WAJIB: bal.totalSetoranWajib,
    TOTAL_PENARIKAN_WAJIB: bal.totalPenarikanWajib,
    TOTAL_SETORAN_REGULER: bal.totalSetoranReguler,
    TOTAL_PENARIKAN_REGULER: bal.totalPenarikanReguler,
    UPDATED_AT: new Date().toISOString()
  };
  if (rows.some(function (r) { return r.ID_SISWA === idSiswa; })) {
    updateRowById_('SALDO', 'ID_SISWA', idSiswa, payload);
  } else {
    appendRowObject_('SALDO', payload);
  }
  return bal;
}

function nextTransactionNumber_(dateKey) {
  var compact = String(dateKey).replace(/-/g, '');
  var prefix = 'STB-' + compact + '-';
  var txs = readTable_('TRANSAKSI');
  var maxSeq = 0;
  txs.forEach(function (t) {
    var no = String(t.NO_TRANSAKSI || '');
    if (no.indexOf(prefix) === 0) {
      var seq = Number(no.slice(prefix.length));
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  });
  var next = String(maxSeq + 1);
  while (next.length < 5) next = '0' + next;
  return prefix + next;
}

function recordDeposit_(session, data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var idSiswa = String(data.idSiswa || '').trim();
    var jenisTabungan = data.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER';
    var nominal = Math.floor(Number(data.nominal));
    var keterangan = String(data.keterangan || '').trim() || ('Setoran tabungan ' + jenisTabungan.toLowerCase());
    var clientRequestId = String(data.clientRequestId || '').trim();

    if (!idSiswa || isNaN(nominal) || nominal <= 0) {
      return { ok: false, error: 'Siswa dan nominal setoran positif wajib diisi.' };
    }

    var allTx = readTable_('TRANSAKSI');
    if (clientRequestId) {
      var dup = allTx.find(function (t) { return String(t.CLIENT_REQUEST_ID) === clientRequestId; });
      if (dup) return { ok: true, transaksi: dup, duplicatePrevented: true };
    }

    var student = readTable_('SISWA').find(function (s) { return s.ID_SISWA === idSiswa; });
    if (!student) return { ok: false, error: 'Siswa tidak ditemukan.' };
    var kelas = readTable_('KELAS').find(function (k) { return k.ID_KELAS === student.ID_KELAS; });

    var beforeBal = computeStudentBalance_(idSiswa, allTx);
    var saldoSebelum = jenisTabungan === 'WAJIB' ? beforeBal.saldoWajib : beforeBal.saldoReguler;
    var saldoSesudah = saldoSebelum + nominal;

    var now = new Date();
    var dateKey = formatJakartaDateKey_(now);
    var tx = {
      ID_TRANSAKSI: generateSitabId_('TRX'),
      NO_TRANSAKSI: nextTransactionNumber_(dateKey),
      TANGGAL: now.toISOString(),
      TANGGAL_KEY: dateKey,
      ID_SISWA: student.ID_SISWA,
      NIS: student.NIS,
      NISN: student.NISN,
      NAMA_SISWA: student.NAMA_LENGKAP,
      ID_KELAS: student.ID_KELAS,
      KELAS: kelas ? kelas.NAMA_KELAS : '-',
      JENIS_TRANSAKSI: 'SETORAN',
      JENIS_TABUNGAN: jenisTabungan,
      NOMINAL: nominal,
      SALDO_SEBELUM: saldoSebelum,
      SALDO_SESUDAH: saldoSesudah,
      KETERANGAN: keterangan,
      ID_PETUGAS: session.idUser,
      NAMA_PETUGAS: session.nama,
      STATUS: 'BERHASIL',
      CLIENT_REQUEST_ID: clientRequestId,
      CANCEL_REASON: '',
      CANCELLED_BY: '',
      CANCELLED_AT: ''
    };

    appendRowObject_('TRANSAKSI', tx);
    allTx.push(tx);
    var newBal = syncSaldoCache_(idSiswa, allTx);
    var receipt = ensureReceiptEntry_(tx, session.nama);
    writeAuditLog_(session.idUser, session.username, session.role, 'SETORAN_BERHASIL', 'TRANSAKSI', tx.NO_TRANSAKSI, 'Setoran ' + jenisTabungan + ' ' + student.NAMA_LENGKAP + ' ' + formatRupiahGas_(nominal), 'BERHASIL');
    return { ok: true, transaksi: tx, saldo: newBal, struk: receipt };
  } finally {
    lock.releaseLock();
  }
}

function cancelTransaction_(session, idTransaksi, reason) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (!reason || !String(reason).trim()) return { ok: false, error: 'Alasan pembatalan wajib diisi.' };
    var allTx = readTable_('TRANSAKSI');
    var tx = allTx.find(function (t) { return t.ID_TRANSAKSI === idTransaksi; });
    if (!tx) return { ok: false, error: 'Transaksi tidak ditemukan.' };
    if (tx.STATUS === 'DIBATALKAN') return { ok: false, error: 'Transaksi sudah dibatalkan.' };

    if (tx.JENIS_TRANSAKSI === 'SETORAN') {
      var cur = computeStudentBalance_(tx.ID_SISWA, allTx);
      var available = tx.JENIS_TABUNGAN === 'WAJIB' ? cur.saldoWajib : cur.saldoReguler;
      if (available - Number(tx.NOMINAL) < 0) {
        return { ok: false, error: 'Tidak dapat membatalkan karena saldo tidak mencukupi.' };
      }
    }

    updateRowById_('TRANSAKSI', 'ID_TRANSAKSI', idTransaksi, {
      STATUS: 'DIBATALKAN',
      CANCEL_REASON: String(reason).trim(),
      CANCELLED_BY: session.nama,
      CANCELLED_AT: new Date().toISOString()
    });
    tx.STATUS = 'DIBATALKAN';
    var bal = syncSaldoCache_(tx.ID_SISWA, allTx);
    writeAuditLog_(session.idUser, session.username, session.role, 'PEMBATALAN_TRANSAKSI', 'TRANSAKSI', tx.NO_TRANSAKSI, 'Dibatalkan. Alasan: ' + reason, 'BERHASIL');
    return { ok: true, saldo: bal };
  } finally {
    lock.releaseLock();
  }
}

function adjustTransaction_(session, data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var idSiswa = String(data.idSiswa || '');
    var jenisTabungan = data.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER';
    var nominal = Math.floor(Number(data.nominal));
    var keterangan = String(data.keterangan || '').trim();
    if (!idSiswa || isNaN(nominal) || nominal === 0 || !keterangan) {
      return { ok: false, error: 'Siswa, nominal penyesuaian (+/-), dan alasan wajib diisi.' };
    }

    var allTx = readTable_('TRANSAKSI');
    var cur = computeStudentBalance_(idSiswa, allTx);
    var before = jenisTabungan === 'WAJIB' ? cur.saldoWajib : cur.saldoReguler;
    if (before + nominal < 0) return { ok: false, error: 'Penyesuaian menghasilkan saldo negatif.' };

    var student = readTable_('SISWA').find(function (s) { return s.ID_SISWA === idSiswa; });
    var kelas = readTable_('KELAS').find(function (k) { return k.ID_KELAS === student.ID_KELAS; });
    var now = new Date();
    var dateKey = formatJakartaDateKey_(now);
    var tx = {
      ID_TRANSAKSI: generateSitabId_('TRX'),
      NO_TRANSAKSI: nextTransactionNumber_(dateKey),
      TANGGAL: now.toISOString(),
      TANGGAL_KEY: dateKey,
      ID_SISWA: student.ID_SISWA,
      NIS: student.NIS,
      NISN: student.NISN,
      NAMA_SISWA: student.NAMA_LENGKAP,
      ID_KELAS: student.ID_KELAS,
      KELAS: kelas ? kelas.NAMA_KELAS : '-',
      JENIS_TRANSAKSI: 'PENYESUAIAN',
      JENIS_TABUNGAN: jenisTabungan,
      NOMINAL: nominal,
      SALDO_SEBELUM: before,
      SALDO_SESUDAH: before + nominal,
      KETERANGAN: 'Koreksi: ' + keterangan,
      ID_PETUGAS: session.idUser,
      NAMA_PETUGAS: session.nama,
      STATUS: 'BERHASIL',
      CLIENT_REQUEST_ID: '',
      CANCEL_REASON: '',
      CANCELLED_BY: '',
      CANCELLED_AT: ''
    };
    appendRowObject_('TRANSAKSI', tx);
    allTx.push(tx);
    var bal = syncSaldoCache_(idSiswa, allTx);
    ensureReceiptEntry_(tx, session.nama);
    writeAuditLog_(session.idUser, session.username, session.role, 'PENYESUAIAN_SALDO', 'TRANSAKSI', tx.NO_TRANSAKSI, 'Koreksi ' + jenisTabungan + ' ' + formatRupiahGas_(nominal), 'BERHASIL');
    return { ok: true, transaksi: tx, saldo: bal };
  } finally {
    lock.releaseLock();
  }
}

function listTransactions_(session, filter) {
  filter = filter || {};
  var rows = readTable_('TRANSAKSI');
  if (session.role === 'SISWA') {
    rows = rows.filter(function (t) { return session.studentIds.indexOf(t.ID_SISWA) !== -1; });
  }
  if (filter.startDate) rows = rows.filter(function (t) { return String(t.TANGGAL_KEY) >= filter.startDate; });
  if (filter.endDate) rows = rows.filter(function (t) { return String(t.TANGGAL_KEY) <= filter.endDate; });
  if (filter.jenisTabungan && filter.jenisTabungan !== 'ALL') rows = rows.filter(function (t) { return t.JENIS_TABUNGAN === filter.jenisTabungan; });
  if (filter.jenisTransaksi && filter.jenisTransaksi !== 'ALL') rows = rows.filter(function (t) { return t.JENIS_TRANSAKSI === filter.jenisTransaksi; });
  if (filter.idKelas && filter.idKelas !== 'ALL') rows = rows.filter(function (t) { return t.ID_KELAS === filter.idKelas; });
  if (filter.idSiswa && filter.idSiswa !== 'ALL') {
    if (!canAccessStudent_(session, filter.idSiswa)) return { ok: false, error: 'Akses lintas siswa ditolak.' };
    rows = rows.filter(function (t) { return t.ID_SISWA === filter.idSiswa; });
  }
  rows.sort(function (a, b) { return a.TANGGAL < b.TANGGAL ? 1 : -1; });
  return { ok: true, items: rows };
}
