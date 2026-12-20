/**
 * SITAB - File: Withdrawal.gs
 * Alur pengajuan penarikan siswa/orang tua & persetujuan eksklusif Admin.
 */

function nextWithdrawalNo_(dateKey) {
  var compact = String(dateKey).replace(/-/g, '');
  var prefix = 'PNK-' + compact + '-';
  var rows = readTable_('PENARIKAN');
  var maxSeq = 0;
  rows.forEach(function (r) {
    var no = String(r.NO_PENGAJUAN || '');
    if (no.indexOf(prefix) === 0) {
      var seq = Number(no.slice(prefix.length));
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  });
  var next = String(maxSeq + 1);
  while (next.length < 5) next = '0' + next;
  return prefix + next;
}

function listWithdrawals_(session, status) {
  var rows = readTable_('PENARIKAN');
  if (session.role === 'SISWA') {
    rows = rows.filter(function (w) { return session.studentIds.indexOf(w.ID_SISWA) !== -1; });
  }
  if (status && status !== 'ALL') {
    rows = rows.filter(function (w) { return w.STATUS === status; });
  }
  rows.sort(function (a, b) { return a.TANGGAL_PENGAJUAN < b.TANGGAL_PENGAJUAN ? 1 : -1; });
  return { ok: true, withdrawals: rows };
}

function requestWithdrawal_(session, data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var idSiswa = String(data.idSiswa || '');
    var jenisTabungan = data.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER';
    var nominal = Math.floor(Number(data.nominal));
    var alasan = String(data.alasan || '').trim();

    if (!idSiswa || isNaN(nominal) || nominal <= 0 || !alasan) {
      return { ok: false, error: 'Siswa, nominal, dan alasan penarikan wajib diisi.' };
    }
    if (!canAccessStudent_(session, idSiswa)) {
      return { ok: false, error: 'Tidak berhak mengajukan penarikan untuk siswa ini.' };
    }

    var bal = computeStudentBalance_(idSiswa);
    var available = jenisTabungan === 'WAJIB' ? bal.saldoWajib : bal.saldoReguler;
    if (nominal > available) {
      return { ok: false, error: 'Nominal melebihi saldo ' + jenisTabungan + ' tersedia (' + formatRupiahGas_(available) + ').' };
    }

    var student = readTable_('SISWA').find(function (s) { return s.ID_SISWA === idSiswa; });
    var kelas = readTable_('KELAS').find(function (k) { return k.ID_KELAS === student.ID_KELAS; });
    var now = new Date();
    var dateKey = formatJakartaDateKey_(now);

    var rec = {
      ID_PENARIKAN: generateSitabId_('WDR'),
      NO_PENGAJUAN: nextWithdrawalNo_(dateKey),
      TANGGAL_PENGAJUAN: now.toISOString(),
      TANGGAL_KEY: dateKey,
      ID_SISWA: student.ID_SISWA,
      NIS: student.NIS,
      NAMA_SISWA: student.NAMA_LENGKAP,
      KELAS: kelas ? kelas.NAMA_KELAS : '-',
      JENIS_TABUNGAN: jenisTabungan,
      NOMINAL: nominal,
      ALASAN: alasan,
      STATUS: 'MENUNGGU_PERSETUJUAN',
      ID_PEMOHON: session.idUser,
      NAMA_PEMOHON: session.nama,
      ID_ADMIN: '',
      NAMA_ADMIN: '',
      TANGGAL_PERSETUJUAN: '',
      CATATAN_ADMIN: '',
      NO_TRANSAKSI: '',
      ID_TRANSAKSI: ''
    };

    appendRowObject_('PENARIKAN', rec);
    writeAuditLog_(session.idUser, session.username, session.role, 'PENGAJUAN_PENARIKAN', 'PENARIKAN', rec.NO_PENGAJUAN, 'Pengajuan ' + jenisTabungan + ' ' + formatRupiahGas_(nominal) + ' (saldo belum berubah).', 'BERHASIL');
    return { ok: true, withdrawal: rec };
  } finally {
    lock.releaseLock();
  }
}

function approveWithdrawal_(session, idPenarikan, catatanAdmin) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var rows = readTable_('PENARIKAN');
    var req = rows.find(function (r) { return r.ID_PENARIKAN === idPenarikan; });
    if (!req) return { ok: false, error: 'Pengajuan penarikan tidak ditemukan.' };
    if (req.STATUS !== 'MENUNGGU_PERSETUJUAN') {
      return { ok: false, error: 'Pengajuan sudah diproses dan tidak dapat diproses ulang.' };
    }

    var allTx = readTable_('TRANSAKSI');
    var bal = computeStudentBalance_(req.ID_SISWA, allTx);
    var available = req.JENIS_TABUNGAN === 'WAJIB' ? bal.saldoWajib : bal.saldoReguler;
    if (Number(req.NOMINAL) > available) {
      return { ok: false, error: 'Saldo tidak mencukupi saat persetujuan.' };
    }

    var student = readTable_('SISWA').find(function (s) { return s.ID_SISWA === req.ID_SISWA; });
    var now = new Date();
    var dateKey = formatJakartaDateKey_(now);
    var note = String(catatanAdmin || 'Disetujui Admin').trim();

    var tx = {
      ID_TRANSAKSI: generateSitabId_('TRX'),
      NO_TRANSAKSI: nextTransactionNumber_(dateKey),
      TANGGAL: now.toISOString(),
      TANGGAL_KEY: dateKey,
      ID_SISWA: req.ID_SISWA,
      NIS: req.NIS,
      NISN: student ? student.NISN : req.NIS,
      NAMA_SISWA: req.NAMA_SISWA,
      ID_KELAS: student ? student.ID_KELAS : '',
      KELAS: req.KELAS,
      JENIS_TRANSAKSI: 'PENARIKAN',
      JENIS_TABUNGAN: req.JENIS_TABUNGAN,
      NOMINAL: Number(req.NOMINAL),
      SALDO_SEBELUM: available,
      SALDO_SESUDAH: available - Number(req.NOMINAL),
      KETERANGAN: req.ALASAN + ' (' + note + ')',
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
    var newBal = syncSaldoCache_(req.ID_SISWA, allTx);
    ensureReceiptEntry_(tx, session.nama);

    updateRowById_('PENARIKAN', 'ID_PENARIKAN', idPenarikan, {
      STATUS: 'DISETUJUI',
      ID_ADMIN: session.idUser,
      NAMA_ADMIN: session.nama,
      TANGGAL_PERSETUJUAN: now.toISOString(),
      CATATAN_ADMIN: note,
      NO_TRANSAKSI: tx.NO_TRANSAKSI,
      ID_TRANSAKSI: tx.ID_TRANSAKSI
    });

    writeAuditLog_(session.idUser, session.username, session.role, 'PENARIKAN_DISETUJUI', 'PENARIKAN', req.NO_PENGAJUAN, 'Disetujui menjadi ' + tx.NO_TRANSAKSI, 'BERHASIL');
    return { ok: true, transaksi: tx, saldo: newBal };
  } finally {
    lock.releaseLock();
  }
}

function rejectWithdrawal_(session, idPenarikan, catatanAdmin) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var note = String(catatanAdmin || '').trim();
    if (!note) return { ok: false, error: 'Alasan penolakan wajib diisi.' };
    var req = readTable_('PENARIKAN').find(function (r) { return r.ID_PENARIKAN === idPenarikan; });
    if (!req) return { ok: false, error: 'Pengajuan tidak ditemukan.' };
    if (req.STATUS !== 'MENUNGGU_PERSETUJUAN') return { ok: false, error: 'Pengajuan sudah diproses sebelumnya.' };

    updateRowById_('PENARIKAN', 'ID_PENARIKAN', idPenarikan, {
      STATUS: 'DITOLAK',
      ID_ADMIN: session.idUser,
      NAMA_ADMIN: session.nama,
      TANGGAL_PERSETUJUAN: new Date().toISOString(),
      CATATAN_ADMIN: note
    });

    writeAuditLog_(session.idUser, session.username, session.role, 'PENARIKAN_DITOLAK', 'PENARIKAN', req.NO_PENGAJUAN, 'Ditolak: ' + note + ' (saldo tidak berubah).', 'BERHASIL');
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}
