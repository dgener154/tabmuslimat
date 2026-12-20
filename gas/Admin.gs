/**
 * SITAB - File: Admin.gs
 * Master data (Siswa, Kelas, Pengguna/Orang Tua), Pengaturan, Audit Log, Dashboard & Verifikasi Saldo.
 */

function getDashboardData_(session, requestedStudentId) {
  var allTx = readTable_('TRANSAKSI');
  var validTx = allTx.filter(function (t) { return t.STATUS === 'BERHASIL'; });
  var students = readTable_('SISWA');
  var classes = readTable_('KELAS');
  var withdrawals = readTable_('PENARIKAN');
  var todayKey = formatJakartaDateKey_(new Date());

  if (session.role === 'SISWA') {
    var linked = students.filter(function (s) { return session.studentIds.indexOf(s.ID_SISWA) !== -1; });
    var activeId = (requestedStudentId && session.studentIds.indexOf(requestedStudentId) !== -1) ? requestedStudentId : (linked[0] ? linked[0].ID_SISWA : '');
    var bal = activeId ? computeStudentBalance_(activeId, validTx) : { saldoWajib: 0, saldoReguler: 0, totalSaldo: 0 };
    return {
      ok: true,
      role: 'SISWA',
      linkedStudents: linked,
      activeStudentId: activeId,
      saldo: bal,
      recentTx: validTx.filter(function (t) { return t.ID_SISWA === activeId; }).slice(-10).reverse(),
      withdrawals: withdrawals.filter(function (w) { return w.ID_SISWA === activeId; }).reverse()
    };
  }

  var totalWajib = 0, totalReguler = 0;
  students.forEach(function (s) {
    var b = computeStudentBalance_(s.ID_SISWA, validTx);
    totalWajib += b.saldoWajib;
    totalReguler += b.saldoReguler;
  });

  var todayTx = validTx.filter(function (t) { return t.TANGGAL_KEY === todayKey; });
  var setoranWajibToday = todayTx.filter(function (t) { return t.JENIS_TRANSAKSI === 'SETORAN' && t.JENIS_TABUNGAN === 'WAJIB'; }).reduce(function (a, b) { return a + Number(b.NOMINAL); }, 0);
  var setoranRegulerToday = todayTx.filter(function (t) { return t.JENIS_TRANSAKSI === 'SETORAN' && t.JENIS_TABUNGAN === 'REGULER'; }).reduce(function (a, b) { return a + Number(b.NOMINAL); }, 0);
  var penarikanToday = todayTx.filter(function (t) { return t.JENIS_TRANSAKSI === 'PENARIKAN'; }).reduce(function (a, b) { return a + Number(b.NOMINAL); }, 0);

  return {
    ok: true,
    role: session.role,
    stats: {
      totalSiswa: students.length,
      totalKelas: classes.length,
      totalSaldoWajib: totalWajib,
      totalSaldoReguler: totalReguler,
      totalSaldoKeseluruhan: totalWajib + totalReguler,
      setoranWajibHariIni: setoranWajibToday,
      setoranRegulerHariIni: setoranRegulerToday,
      totalSetoranHariIni: setoranWajibToday + setoranRegulerToday,
      totalPenarikanHariIni: penarikanToday,
      pendingPenarikan: withdrawals.filter(function (w) { return w.STATUS === 'MENUNGGU_PERSETUJUAN'; }).length
    },
    recentTx: allTx.slice(-10).reverse()
  };
}

function getStudentLoginMode_() {
  var m = getSettingsMap_();
  return m.STUDENT_LOGIN_MODE === 'NISN' ? 'NISN' : 'NIS';
}

function matchesStaffPasswordGas_(users, rawPassword) {
  return users.some(function (u) {
    return (u.ROLE === 'ADMIN' || u.ROLE === 'BENDAHARA') && verifyPasswordHash_(rawPassword, String(u.PASSWORD_HASH || ''));
  });
}

function studentHasFinancialHistory_(idSiswa, allTx, allWd, allPaySpp, allBillSpp) {
  var tx = allTx || readTable_('TRANSAKSI');
  if (tx.some(function (t) { return t.ID_SISWA === idSiswa; })) return true;
  var wd = allWd || readTable_('PENARIKAN');
  if (wd.some(function (w) { return w.ID_SISWA === idSiswa; })) return true;
  var pay = allPaySpp || readTable_('PEMBAYARAN_SPP');
  if (pay.some(function (p) { return p.ID_SISWA === idSiswa; })) return true;
  var bills = allBillSpp || readTable_('TAGIHAN_SPP');
  if (bills.some(function (b) { return b.ID_SISWA === idSiswa && Number(b.TOTAL_DIBAYAR || 0) > 0; })) return true;
  return false;
}

function findLinkedStudentUser_(users, idSiswa) {
  return users.find(function (u) {
    return u.ROLE === 'SISWA' && parseStudentIds_(u.STUDENT_IDS).indexOf(idSiswa) !== -1;
  }) || null;
}

function buildStudentUsername_(loginMode, nis, nisn) {
  var preferred = loginMode === 'NISN' ? String(nisn || '').trim() : String(nis || '').trim();
  return (preferred || String(nis || '').trim()).toLowerCase();
}

function listStudents_(session, filter) {
  var rows = readTable_('SISWA');
  var classes = readTable_('KELAS');
  var users = readTable_('USERS');
  var allTx = readTable_('TRANSAKSI');
  var allWd = readTable_('PENARIKAN');
  var allPaySpp = readTable_('PEMBAYARAN_SPP');
  var allBillSpp = readTable_('TAGIHAN_SPP');
  var loginMode = getStudentLoginMode_();

  if (session.role === 'SISWA') rows = rows.filter(function (s) { return session.studentIds.indexOf(s.ID_SISWA) !== -1; });
  if (filter && filter.idKelas && filter.idKelas !== 'ALL') rows = rows.filter(function (s) { return s.ID_KELAS === filter.idKelas; });

  var enriched = rows.map(function (s) {
    var k = classes.find(function (c) { return c.ID_KELAS === s.ID_KELAS; });
    var b = computeStudentBalance_(s.ID_SISWA, allTx);
    var linked = findLinkedStudentUser_(users, s.ID_SISWA);
    return Object.assign({}, s, {
      NAMA_KELAS: k ? k.NAMA_KELAS : '-',
      SALDO_WAJIB: b.saldoWajib,
      SALDO_REGULER: b.saldoReguler,
      TOTAL_SALDO: b.totalSaldo,
      LINKED_USER_ID: linked ? linked.ID_USER : '',
      LINKED_USERNAME: linked ? linked.USERNAME : '',
      LINKED_ACCOUNT_STATUS: linked ? linked.STATUS : '',
      HAS_FINANCIAL_HISTORY: studentHasFinancialHistory_(s.ID_SISWA, allTx, allWd, allPaySpp, allBillSpp)
    });
  });
  return { ok: true, students: enriched, studentLoginMode: loginMode };
}

function createStudent_(session, data) {
  var nis = String(data.nis || '').trim();
  var nisn = String(data.nisn || '').trim() || nis;
  var nama = String(data.namaLengkap || '').trim();
  if (!nis || !nama) return { ok: false, error: 'NIS dan Nama Lengkap wajib diisi.' };

  var allStudents = readTable_('SISWA');
  if (allStudents.some(function (s) { return String(s.NIS).trim().toLowerCase() === nis.toLowerCase(); })) {
    return { ok: false, error: 'NIS sudah terdaftar.' };
  }
  if (nisn && allStudents.some(function (s) { return String(s.NISN || '').trim().toLowerCase() === nisn.toLowerCase(); })) {
    return { ok: false, error: 'NISN sudah terdaftar.' };
  }

  var initialPassword = String(data.initialPassword || '').trim();
  var users = readTable_('USERS');
  if (initialPassword) {
    if (initialPassword.length < 6) return { ok: false, error: 'Password awal siswa minimal 6 karakter.' };
    if (matchesStaffPasswordGas_(users, initialPassword)) {
      return { ok: false, error: 'Password siswa tidak boleh sama dengan password Admin atau Bendahara.' };
    }
  }

  var now = new Date().toISOString();
  var rec = {
    ID_SISWA: generateSitabId_('SIS'),
    NIS: nis,
    NISN: nisn,
    NAMA_LENGKAP: nama,
    JENIS_KELAMIN: data.jenisKelamin === 'P' ? 'P' : 'L',
    ID_KELAS: String(data.idKelas || ''),
    STATUS: data.status || 'AKTIF',
    NAMA_ORANG_TUA: String(data.namaOrangTua || '-'),
    NO_TELP_ORANG_TUA: String(data.noTelpOrangTua || '-'),
    FOTO_URL: '',
    CREATED_AT: now,
    UPDATED_AT: now
  };
  appendRowObject_('SISWA', rec);
  syncSaldoCache_(rec.ID_SISWA);

  var linkedUser = null;
  if (initialPassword) {
    var loginMode = getStudentLoginMode_();
    var desiredUsername = buildStudentUsername_(loginMode, nis, nisn);
    var userExists = users.some(function (u) { return String(u.USERNAME).toLowerCase() === desiredUsername; });
    if (!userExists) {
      linkedUser = {
        ID_USER: generateSitabId_('USR'),
        USERNAME: desiredUsername,
        NAMA: nama,
        PASSWORD_HASH: hashPasswordWithSalt_(initialPassword),
        ROLE: 'SISWA',
        STATUS: rec.STATUS === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF',
        STUDENT_IDS: rec.ID_SISWA,
        TELEPON: rec.NO_TELP_ORANG_TUA === '-' ? '' : rec.NO_TELP_ORANG_TUA,
        CREATED_AT: now,
        UPDATED_AT: now
      };
      appendRowObject_('USERS', linkedUser);
    }
  }

  writeAuditLog_(
    session.idUser,
    session.username,
    session.role,
    'TAMBAH_SISWA',
    'SISWA',
    rec.ID_SISWA,
    'Menambahkan ' + nama + (linkedUser ? ' beserta akun login ' + linkedUser.USERNAME : ''),
    'BERHASIL'
  );
  return { ok: true, student: rec, accountCreated: !!linkedUser };
}

function updateStudent_(session, data) {
  var idSiswa = String(data.idSiswa || '').trim();
  var allStudents = readTable_('SISWA');
  var existing = allStudents.find(function (s) { return s.ID_SISWA === idSiswa; });
  if (!existing) return { ok: false, error: 'Siswa tidak ditemukan.' };

  var nextNis = data.nis !== undefined ? String(data.nis).trim() : String(existing.NIS).trim();
  var nextNisn = data.nisn !== undefined ? String(data.nisn).trim() : String(existing.NISN || '').trim();
  if (!nextNis) return { ok: false, error: 'NIS wajib diisi.' };

  if (allStudents.some(function (s) { return s.ID_SISWA !== idSiswa && String(s.NIS).trim().toLowerCase() === nextNis.toLowerCase(); })) {
    return { ok: false, error: 'NIS sudah digunakan oleh siswa lain.' };
  }
  if (nextNisn && allStudents.some(function (s) { return s.ID_SISWA !== idSiswa && String(s.NISN || '').trim().toLowerCase() === nextNisn.toLowerCase(); })) {
    return { ok: false, error: 'NISN sudah digunakan oleh siswa lain.' };
  }

  var users = readTable_('USERS');
  var newPassword = String(data.newPassword || '').trim();
  if (newPassword) {
    if (newPassword.length < 6) return { ok: false, error: 'Password baru minimal 6 karakter.' };
    if (matchesStaffPasswordGas_(users, newPassword)) {
      return { ok: false, error: 'Password siswa tidak boleh sama dengan password Admin atau Bendahara.' };
    }
  }

  var now = new Date().toISOString();
  var nextStatus = data.status || existing.STATUS || 'AKTIF';
  var nextNama = data.namaLengkap !== undefined ? String(data.namaLengkap).trim() : existing.NAMA_LENGKAP;
  var nextTelp = data.noTelpOrangTua !== undefined ? String(data.noTelpOrangTua).trim() : existing.NO_TELP_ORANG_TUA;

  updateRowById_('SISWA', 'ID_SISWA', idSiswa, {
    NIS: nextNis,
    NISN: nextNisn,
    NAMA_LENGKAP: nextNama,
    JENIS_KELAMIN: data.jenisKelamin === 'P' ? 'P' : (data.jenisKelamin === 'L' ? 'L' : existing.JENIS_KELAMIN),
    ID_KELAS: data.idKelas !== undefined ? data.idKelas : existing.ID_KELAS,
    STATUS: nextStatus,
    NAMA_ORANG_TUA: data.namaOrangTua !== undefined ? data.namaOrangTua : existing.NAMA_ORANG_TUA,
    NO_TELP_ORANG_TUA: nextTelp,
    UPDATED_AT: now
  });

  var loginMode = getStudentLoginMode_();
  var linked = findLinkedStudentUser_(users, idSiswa);
  var passwordReset = false;

  if (linked) {
    var linkedIds = parseStudentIds_(linked.STUDENT_IDS);
    var userUpdates = { UPDATED_AT: now };
    if (linkedIds.length === 1) {
      var prevUname = String(linked.USERNAME).trim().toLowerCase();
      var oldNis = String(existing.NIS || '').trim().toLowerCase();
      var oldNisn = String(existing.NISN || '').trim().toLowerCase();
      if (prevUname === oldNis || (oldNisn && prevUname === oldNisn)) {
        var desiredUsername = buildStudentUsername_(loginMode, nextNis, nextNisn);
        var conflict = users.some(function (u) {
          return u.ID_USER !== linked.ID_USER && String(u.USERNAME).toLowerCase() === desiredUsername;
        });
        if (!conflict) userUpdates.USERNAME = desiredUsername;
      }
      userUpdates.NAMA = nextNama;
      userUpdates.TELEPON = nextTelp === '-' ? '' : nextTelp;
    }

    if (data.accountStatus === 'AKTIF' || data.accountStatus === 'NONAKTIF') {
      userUpdates.STATUS = data.accountStatus;
    } else if (nextStatus === 'NONAKTIF' && linkedIds.length === 1) {
      userUpdates.STATUS = 'NONAKTIF';
    }

    if (newPassword) {
      userUpdates.PASSWORD_HASH = hashPasswordWithSalt_(newPassword);
      passwordReset = true;
    }
    updateRowById_('USERS', 'ID_USER', linked.ID_USER, userUpdates);
  } else if (newPassword) {
    var freshUsername = buildStudentUsername_(loginMode, nextNis, nextNisn);
    var taken = users.some(function (u) { return String(u.USERNAME).toLowerCase() === freshUsername; });
    if (taken) {
      return { ok: false, error: 'Username ' + freshUsername + ' sudah digunakan akun lain.' };
    }
    appendRowObject_('USERS', {
      ID_USER: generateSitabId_('USR'),
      USERNAME: freshUsername,
      NAMA: nextNama,
      PASSWORD_HASH: hashPasswordWithSalt_(newPassword),
      ROLE: 'SISWA',
      STATUS: data.accountStatus === 'NONAKTIF' || nextStatus === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF',
      STUDENT_IDS: idSiswa,
      TELEPON: nextTelp === '-' ? '' : nextTelp,
      CREATED_AT: now,
      UPDATED_AT: now
    });
    passwordReset = true;
  }

  writeAuditLog_(
    session.idUser,
    session.username,
    session.role,
    passwordReset ? 'UBAH_SISWA_RESET_PASSWORD' : 'UBAH_SISWA',
    'SISWA',
    idSiswa,
    'Memperbarui data siswa ' + nextNama + (passwordReset ? ' beserta reset password akun.' : '.'),
    'BERHASIL'
  );
  return { ok: true, passwordReset: passwordReset };
}

function deleteStudent_(session, idSiswa) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var targetId = String(idSiswa || '').trim();
    var student = readTable_('SISWA').find(function (s) { return s.ID_SISWA === targetId; });
    if (!student) return { ok: false, error: 'Siswa tidak ditemukan.' };

    var hasHistory = studentHasFinancialHistory_(targetId);
    var users = readTable_('USERS');
    var linked = findLinkedStudentUser_(users, targetId);
    var now = new Date().toISOString();

    if (hasHistory) {
      updateRowById_('SISWA', 'ID_SISWA', targetId, { STATUS: 'NONAKTIF', UPDATED_AT: now });
      if (linked && parseStudentIds_(linked.STUDENT_IDS).length === 1) {
        updateRowById_('USERS', 'ID_USER', linked.ID_USER, { STATUS: 'NONAKTIF', UPDATED_AT: now });
      }
      writeAuditLog_(
        session.idUser,
        session.username,
        session.role,
        'NONAKTIFKAN_SISWA',
        'SISWA',
        targetId,
        'Siswa ' + student.NAMA_LENGKAP + ' (' + student.NIS + ') dinonaktifkan karena memiliki riwayat transaksi/SPP.',
        'BERHASIL'
      );
      return {
        ok: true,
        mode: 'DEACTIVATED',
        message: 'Siswa memiliki riwayat transaksi sehingga dinonaktifkan (riwayat keuangan tetap aman).'
      };
    }

    deleteRowById_('SISWA', 'ID_SISWA', targetId);
    deleteRowById_('SALDO', 'ID_SISWA', targetId);
    var unpaidBills = readTable_('TAGIHAN_SPP').filter(function (b) {
      return b.ID_SISWA === targetId && Number(b.TOTAL_DIBAYAR || 0) === 0;
    });
    unpaidBills.forEach(function (b) { deleteRowById_('TAGIHAN_SPP', 'ID_TAGIHAN', b.ID_TAGIHAN); });

    if (linked) {
      var remaining = parseStudentIds_(linked.STUDENT_IDS).filter(function (id) { return id !== targetId; });
      if (remaining.length === 0) {
        deleteRowById_('USERS', 'ID_USER', linked.ID_USER);
      } else {
        updateRowById_('USERS', 'ID_USER', linked.ID_USER, { STUDENT_IDS: remaining.join(','), UPDATED_AT: now });
      }
    }

    writeAuditLog_(
      session.idUser,
      session.username,
      session.role,
      'HAPUS_SISWA',
      'SISWA',
      targetId,
      'Siswa ' + student.NAMA_LENGKAP + ' (' + student.NIS + ') dihapus permanen (belum memiliki riwayat transaksi).',
      'BERHASIL'
    );
    return { ok: true, mode: 'DELETED', message: 'Data siswa berhasil dihapus permanen.' };
  } finally {
    lock.releaseLock();
  }
}

function importStudentsBatch_(session, rows, options) {
  var overwriteDuplicates = !!(options && options.overwriteDuplicates);
  var loginMode = getStudentLoginMode_();
  var classes = readTable_('KELAS');
  var imported = 0;
  var updated = 0;
  var accountsCreated = 0;
  var accountsUpdated = 0;
  var errors = [];
  var skipped = [];
  var seenNis = {};
  var seenNisn = {};
  var seenPasswords = {};

  (rows || []).forEach(function (raw, idx) {
    var rowNum = idx + 2;
    var nis = String(raw.NIS || raw.nis || '').trim();
    var nisn = String(raw.NISN || raw.nisn || '').trim();
    var nama = String(raw.NAMA_SISWA || raw.NAMA_LENGKAP || raw.namaLengkap || raw.namaSiswa || '').trim();
    var kelasRaw = String(raw.KELAS || raw.kelas || raw.ID_KELAS || raw.idKelas || '').trim();
    var namaOrtu = String(raw.NAMA_ORANG_TUA || raw.namaOrangTua || '-').trim() || '-';
    var telpOrtu = String(raw.NO_HP_ORANG_TUA || raw.NO_TELP_ORANG_TUA || raw.noTelpOrangTua || raw.noHpOrangTua || '-').trim() || '-';
    var rawPassword = String(raw.PASSWORD || raw.password || '').trim();

    if (!nis) {
      errors.push({ row: rowNum, nis: '-', reason: 'Kolom NIS wajib diisi.' });
      return;
    }
    if (!nama) {
      errors.push({ row: rowNum, nis: nis, reason: 'Kolom NAMA_SISWA wajib diisi.' });
      return;
    }
    if (seenNis[nis.toLowerCase()]) {
      errors.push({ row: rowNum, nis: nis, reason: 'Duplikat NIS di dalam file CSV.' });
      return;
    }
    if (nisn && seenNisn[nisn.toLowerCase()]) {
      errors.push({ row: rowNum, nis: nis, reason: 'Duplikat NISN (' + nisn + ') di dalam file CSV.' });
      return;
    }
    if (loginMode === 'NISN' && !nisn) {
      errors.push({ row: rowNum, nis: nis, reason: 'NISN wajib diisi karena mode login siswa menggunakan NISN.' });
      return;
    }

    var matchedClass = classes.find(function (c) {
      return String(c.NAMA_KELAS).trim().toLowerCase() === kelasRaw.toLowerCase() ||
        String(c.ID_KELAS).trim().toLowerCase() === kelasRaw.toLowerCase();
    });
    if (!matchedClass && kelasRaw) {
      errors.push({ row: rowNum, nis: nis, reason: 'Kelas "' + kelasRaw + '" tidak ditemukan.' });
      return;
    }
    var idKelas = matchedClass ? matchedClass.ID_KELAS : (classes[0] ? classes[0].ID_KELAS : '');

    var usersNow = readTable_('USERS');
    if (rawPassword) {
      if (rawPassword.length < 6) {
        errors.push({ row: rowNum, nis: nis, reason: 'Password minimal 6 karakter.' });
        return;
      }
      if (matchesStaffPasswordGas_(usersNow, rawPassword)) {
        errors.push({ row: rowNum, nis: nis, reason: 'Password siswa tidak boleh sama dengan password Admin/Bendahara.' });
        return;
      }
      if (seenPasswords[rawPassword]) {
        errors.push({ row: rowNum, nis: nis, reason: 'Password duplikat dengan baris lain dalam file CSV.' });
        return;
      }
    }

    var allStudents = readTable_('SISWA');
    var existingByNis = allStudents.find(function (s) { return String(s.NIS).trim().toLowerCase() === nis.toLowerCase(); });
    var existingByNisn = nisn ? allStudents.find(function (s) { return String(s.NISN || '').trim().toLowerCase() === nisn.toLowerCase(); }) : null;
    var existing = existingByNis || existingByNisn;

    seenNis[nis.toLowerCase()] = true;
    if (nisn) seenNisn[nisn.toLowerCase()] = true;
    if (rawPassword) seenPasswords[rawPassword] = true;

    if (existing) {
      if (!overwriteDuplicates) {
        skipped.push('Baris ' + rowNum + ' (' + nis + '): dilewati karena NIS/NISN sudah terdaftar.');
        return;
      }
      var upd = updateStudent_(session, {
        idSiswa: existing.ID_SISWA,
        nis: nis,
        nisn: nisn || existing.NISN,
        namaLengkap: nama,
        idKelas: idKelas,
        namaOrangTua: namaOrtu,
        noTelpOrangTua: telpOrtu,
        newPassword: rawPassword || undefined
      });
      if (!upd.ok) {
        errors.push({ row: rowNum, nis: nis, reason: upd.error || 'Gagal memperbarui data duplikat.' });
        return;
      }
      updated++;
      if (rawPassword) {
        var alreadyLinked = findLinkedStudentUser_(usersNow, existing.ID_SISWA);
        if (alreadyLinked) accountsUpdated++; else accountsCreated++;
      }
      return;
    }

    var res = createStudent_(session, {
      nis: nis,
      nisn: nisn || nis,
      namaLengkap: nama,
      idKelas: idKelas,
      namaOrangTua: namaOrtu,
      noTelpOrangTua: telpOrtu,
      initialPassword: rawPassword || undefined
    });
    if (!res.ok) {
      errors.push({ row: rowNum, nis: nis, reason: res.error || 'Gagal menambahkan siswa.' });
      return;
    }
    imported++;
    if (res.accountCreated) accountsCreated++;
  });

  writeAuditLog_(
    session.idUser,
    session.username,
    session.role,
    'IMPORT_CSV_SISWA',
    'SISWA',
    'CSV',
    'Import CSV selesai: ' + imported + ' baru, ' + updated + ' diperbarui, ' + accountsCreated + ' akun dibuat, ' + errors.length + ' gagal, ' + skipped.length + ' dilewati.',
    'BERHASIL'
  );

  return {
    ok: true,
    imported: imported,
    updated: updated,
    accountsCreated: accountsCreated,
    accountsUpdated: accountsUpdated,
    failedCount: errors.length,
    skippedCount: skipped.length,
    errors: errors,
    skipped: skipped,
    loginMode: loginMode
  };
}

function listClasses_() { return { ok: true, classes: readTable_('KELAS') }; }
function createClass_(session, data) {
  var rec = {
    ID_KELAS: generateSitabId_('KLS'),
    NAMA_KELAS: String(data.namaKelas || '').trim(),
    WALI_KELAS: String(data.waliKelas || '-'),
    TAHUN_PELAJARAN_ID: data.tahunPelajaranId || 'TP-2026-2027',
    TINGKAT: String(data.tingkat || '7')
  };
  appendRowObject_('KELAS', rec);
  writeAuditLog_(session.idUser, session.username, session.role, 'TAMBAH_KELAS', 'KELAS', rec.ID_KELAS, 'Menambah kelas ' + rec.NAMA_KELAS, 'BERHASIL');
  return { ok: true, kelas: rec };
}

function listUsers_() { return { ok: true, users: readTable_('USERS').map(safeUser_) }; }
function createUser_(session, data) {
  var uname = String(data.username || '').trim().toLowerCase();
  var pass = String(data.password || '');
  if (!uname || pass.length < 6) return { ok: false, error: 'Username & password (min 6 karakter) wajib diisi.' };
  var rec = {
    ID_USER: generateSitabId_('USR'),
    USERNAME: uname,
    NAMA: String(data.nama || uname),
    PASSWORD_HASH: hashPasswordWithSalt_(pass),
    ROLE: data.role || 'SISWA',
    STATUS: 'AKTIF',
    STUDENT_IDS: Array.isArray(data.studentIds) ? data.studentIds.join(',') : '',
    TELEPON: String(data.telepon || ''),
    CREATED_AT: new Date().toISOString(),
    UPDATED_AT: new Date().toISOString()
  };
  appendRowObject_('USERS', rec);
  writeAuditLog_(session.idUser, session.username, session.role, 'TAMBAH_PENGGUNA', 'PENGGUNA', rec.ID_USER, 'Akun ' + uname + ' (' + rec.ROLE + ')', 'BERHASIL');
  return { ok: true, user: safeUser_(rec) };
}

function updateUser_(session, data) {
  var updates = { UPDATED_AT: new Date().toISOString() };
  if (data.status) updates.STATUS = data.status;
  if (Array.isArray(data.studentIds)) updates.STUDENT_IDS = data.studentIds.join(',');
  if (data.newPassword && String(data.newPassword).length >= 6) updates.PASSWORD_HASH = hashPasswordWithSalt_(data.newPassword);
  updateRowById_('USERS', 'ID_USER', data.idUser, updates);
  return { ok: true };
}

function saveSettings_(session, data) {
  var keyMap = {
    namaSekolah: 'NAMA_SEKOLAH',
    npsn: 'NPSN',
    alamatSekolah: 'ALAMAT_SEKOLAH',
    kota: 'KOTA',
    noTelepon: 'NO_TELEPON',
    namaKepalaSekolah: 'NAMA_KEPALA_SEKOLAH',
    nipKepalaSekolah: 'NIP_KEPALA_SEKOLAH',
    namaBendahara: 'NAMA_BENDAHARA',
    tempatCetak: 'TEMPAT_CETAK',
    modeTanggalCetak: 'MODE_TANGGAL_CETAK',
    tanggalCetakManual: 'TANGGAL_CETAK_MANUAL',
    logoUrl: 'LOGO_URL',
    nominalWajibDefault: 'NOMINAL_WAJIB_DEFAULT',
    frekuensiWajib: 'FREKUENSI_WAJIB',
    footerStruk: 'FOOTER_STRUK',
    studentLoginMode: 'STUDENT_LOGIN_MODE',
    timezone: 'TIMEZONE'
  };
  Object.keys(data || {}).forEach(function (k) {
    var mappedKey = keyMap[k] || k;
    var val = data[k];
    if (mappedKey === 'STUDENT_LOGIN_MODE') val = val === 'NISN' ? 'NISN' : 'NIS';
    setSettingValue_(mappedKey, val);
  });
  writeAuditLog_(session.idUser, session.username, session.role, 'UBAH_PENGATURAN', 'PENGATURAN', 'SYSTEM', 'Identitas, mode login siswa & ketentuan tabungan diperbarui.', 'BERHASIL');
  return { ok: true, pengaturan: getPublicSettings_() };
}

function listAuditLogs_(filter) {
  var rows = readTable_('AUDIT_LOG');
  if (filter && filter.modul && filter.modul !== 'ALL') rows = rows.filter(function (l) { return l.MODUL === filter.modul; });
  return { ok: true, logs: rows.slice(-200).reverse() };
}

function verifyAllBalances_(session) {
  var students = readTable_('SISWA');
  var allTx = readTable_('TRANSAKSI');
  students.forEach(function (s) { syncSaldoCache_(s.ID_SISWA, allTx); });
  writeAuditLog_(session.idUser, session.username, session.role, 'VERIFIKASI_SALDO', 'DATABASE', 'SALDO', 'Sinkronisasi ulang ' + students.length + ' siswa selesai.', 'BERHASIL');
  return { ok: true, checked: students.length };
}
