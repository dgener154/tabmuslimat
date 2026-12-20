/**
 * SITAB - File: Auth.gs
 * Autentikasi, hashing password dengan salt (SHA-256 berlapis),
 * manajemen session token (CacheService) dan RBAC.
 */

var SESSION_TTL_SECONDS = 21600; // 6 jam (batas maksimum CacheService)
var HASH_ITERATIONS = 1000;

function hashPasswordWithSalt_(password, existingSalt) {
  var salt = existingSalt || Utilities.getUuid().replace(/-/g, '');
  var current = salt + ':' + String(password);
  for (var i = 0; i < HASH_ITERATIONS; i++) {
    var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, current, Utilities.Charset.UTF_8);
    current = digest.map(function (b) {
      var v = (b < 0 ? b + 256 : b).toString(16);
      return v.length === 1 ? '0' + v : v;
    }).join('');
  }
  return salt + ':' + current;
}

function verifyPasswordHash_(password, stored) {
  if (!stored || stored === 'UNCLAIMED' || stored.indexOf(':') === -1) return false;
  var salt = stored.split(':')[0];
  var candidate = hashPasswordWithSalt_(password, salt);
  if (candidate.length !== stored.length) return false;
  var diff = 0;
  for (var i = 0; i < candidate.length; i++) {
    diff |= candidate.charCodeAt(i) ^ stored.charCodeAt(i);
  }
  return diff === 0;
}

function authStatus_() {
  var users = readTable_('USERS');
  var claimed = users.some(function (u) {
    return u.ROLE === 'ADMIN' && u.PASSWORD_HASH && u.PASSWORD_HASH !== 'UNCLAIMED';
  });
  return {
    ok: true,
    setupRequired: !claimed,
    pengaturan: getPublicSettings_()
  };
}

function authInitialSetup_(data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var password = String(data.adminPassword || '').trim();
    if (password.length < 6) return { ok: false, error: 'Password Admin minimal 6 karakter.' };

    var users = readTable_('USERS');
    var admin = users.find(function (u) { return u.ROLE === 'ADMIN'; });
    if (admin && admin.PASSWORD_HASH && admin.PASSWORD_HASH !== 'UNCLAIMED') {
      return { ok: false, error: 'Password Admin awal sudah diklaim.' };
    }

    var hashed = hashPasswordWithSalt_(password);
    if (admin) {
      updateRowById_('USERS', 'ID_USER', admin.ID_USER, {
        PASSWORD_HASH: hashed,
        UPDATED_AT: new Date().toISOString()
      });
    } else {
      appendRowObject_('USERS', {
        ID_USER: 'USR-ADMIN-01',
        USERNAME: 'admin',
        NAMA: 'Administrator SITAB',
        PASSWORD_HASH: hashed,
        ROLE: 'ADMIN',
        STATUS: 'AKTIF',
        STUDENT_IDS: '',
        TELEPON: '',
        CREATED_AT: new Date().toISOString(),
        UPDATED_AT: new Date().toISOString()
      });
    }

    writeAuditLog_('USR-ADMIN-01', 'admin', 'ADMIN', 'SETUP_AWAL_ADMIN', 'AUTH', 'USR-ADMIN-01', 'Password Admin awal diaktifkan.', 'BERHASIL');
    return authLogin_('admin', password);
  } finally {
    lock.releaseLock();
  }
}

function authLogin_(username, password) {
  var uname = String(username || '').trim().toLowerCase();
  var pass = String(password || '');
  if (!uname || !pass) return { ok: false, error: 'Username dan password wajib diisi.' };

  var users = readTable_('USERS');
  var user = users.find(function (u) { return String(u.USERNAME).toLowerCase() === uname; });

  // Fallback pencarian username siswa berdasarkan pengaturan STUDENT_LOGIN_MODE (NIS atau NISN)
  if (!user) {
    var settingsMap = getSettingsMap_();
    var loginMode = settingsMap.STUDENT_LOGIN_MODE === 'NISN' ? 'NISN' : 'NIS';
    var students = readTable_('SISWA');
    var matchedStudent = students.find(function (s) {
      var identifier = loginMode === 'NISN' ? String(s.NISN || '') : String(s.NIS || '');
      return identifier.trim().toLowerCase() === uname;
    });
    if (matchedStudent) {
      user = users.find(function (u) {
        return u.ROLE === 'SISWA' && parseStudentIds_(u.STUDENT_IDS).indexOf(matchedStudent.ID_SISWA) !== -1;
      });
    }
  }

  if (!user || user.STATUS !== 'AKTIF') {
    writeAuditLog_('UNKNOWN', uname, 'GUEST', 'LOGIN_GAGAL', 'AUTH', uname, 'Akun tidak ditemukan atau nonaktif.', 'GAGAL');
    return { ok: false, error: 'Username atau password salah.' };
  }

  if (!verifyPasswordHash_(pass, String(user.PASSWORD_HASH))) {
    writeAuditLog_(user.ID_USER, user.USERNAME, user.ROLE, 'LOGIN_GAGAL', 'AUTH', user.ID_USER, 'Password salah.', 'GAGAL');
    return { ok: false, error: 'Username atau password salah.' };
  }

  if (user.ROLE === 'SISWA') {
    var linkedIds = parseStudentIds_(user.STUDENT_IDS);
    if (linkedIds.length > 0) {
      var allStudents = readTable_('SISWA');
      var linkedStudents = allStudents.filter(function (s) { return linkedIds.indexOf(s.ID_SISWA) !== -1; });
      if (linkedStudents.length > 0 && linkedStudents.every(function (s) { return s.STATUS === 'NONAKTIF'; })) {
        writeAuditLog_(user.ID_USER, user.USERNAME, user.ROLE, 'LOGIN_DITOLAK', 'AUTH', user.ID_USER, 'Seluruh data siswa terhubung berstatus NONAKTIF.', 'DITOLAK');
        return { ok: false, error: 'Akun siswa nonaktif. Silakan hubungi admin sekolah.' };
      }
    }
  }

  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var cache = CacheService.getScriptCache();
  cache.put('SITAB_SES_' + token, JSON.stringify({
    idUser: user.ID_USER,
    username: user.USERNAME,
    role: user.ROLE,
    createdAt: Date.now()
  }), SESSION_TTL_SECONDS);

  writeAuditLog_(user.ID_USER, user.USERNAME, user.ROLE, 'LOGIN_BERHASIL', 'AUTH', user.ID_USER, 'Berhasil masuk ke aplikasi.', 'BERHASIL');
  return {
    ok: true,
    token: token,
    user: safeUser_(user),
    pengaturan: getPublicSettings_()
  };
}

function authLogout_(token) {
  if (token) CacheService.getScriptCache().remove('SITAB_SES_' + token);
  return { ok: true };
}

function requireSession_(token) {
  if (!token) throw new Error('Sesi tidak valid. Silakan login kembali.');
  var raw = CacheService.getScriptCache().get('SITAB_SES_' + token);
  if (!raw) throw new Error('Sesi telah kedaluwarsa. Silakan login ulang.');
  var info = JSON.parse(raw);
  var users = readTable_('USERS');
  var user = users.find(function (u) { return u.ID_USER === info.idUser && u.STATUS === 'AKTIF'; });
  if (!user) throw new Error('Akun tidak aktif atau tidak ditemukan.');
  return {
    idUser: user.ID_USER,
    username: user.USERNAME,
    nama: user.NAMA,
    role: user.ROLE,
    studentIds: parseStudentIds_(user.STUDENT_IDS),
    user: user
  };
}

function requireRole_(session, allowedRoles) {
  if (allowedRoles.indexOf(session.role) === -1) {
    writeAuditLog_(session.idUser, session.username, session.role, 'AKSES_DITOLAK', 'RBAC', allowedRoles.join(','), 'Role tidak memiliki izin.', 'DITOLAK');
    throw new Error('Akses ditolak: Anda tidak berwenang menjalankan operasi ini.');
  }
}

function canAccessStudent_(session, idSiswa) {
  if (session.role === 'ADMIN' || session.role === 'BENDAHARA') return true;
  return session.studentIds.indexOf(idSiswa) !== -1;
}

function authChangePassword_(session, currentPassword, newPassword) {
  var nextPass = String(newPassword || '').trim();
  if (nextPass.length < 6) return { ok: false, error: 'Password baru minimal 6 karakter.' };
  if (!verifyPasswordHash_(currentPassword, String(session.user.PASSWORD_HASH))) {
    return { ok: false, error: 'Password lama tidak sesuai.' };
  }
  updateRowById_('USERS', 'ID_USER', session.idUser, {
    PASSWORD_HASH: hashPasswordWithSalt_(nextPass),
    UPDATED_AT: new Date().toISOString()
  });
  writeAuditLog_(session.idUser, session.username, session.role, 'UBAH_PASSWORD', 'AUTH', session.idUser, 'Password berhasil diganti.', 'BERHASIL');
  return { ok: true, message: 'Password berhasil diperbarui.' };
}

function parseStudentIds_(raw) {
  if (!raw) return [];
  return String(raw).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

function safeUser_(u) {
  return {
    idUser: u.ID_USER,
    username: u.USERNAME,
    nama: u.NAMA,
    role: u.ROLE,
    status: u.STATUS,
    studentIds: parseStudentIds_(u.STUDENT_IDS),
    telepon: u.TELEPON || ''
  };
}
