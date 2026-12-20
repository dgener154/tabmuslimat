import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import type {
  CsvInitialCredential,
  PassbookReportMode,
  SafeUser,
  SavingsType,
  StudentStatus,
  TransactionType,
  UserRecord,
  UserRole,
  WajibFrequency,
} from './shared/types.ts';
import { getDatabaseFilePath, loadDatabase, saveDatabase } from './server/db.ts';
import {
  appendAuditLog,
  computeStudentBalanceFromLedger,
  createReceiptRecord,
  enrichStudentsWithBalances,
  getActivePeriodRange,
  getSavingsTypeBalance,
  nextTransactionNumber,
  nextWithdrawalRequestNumber,
  rebuildAllSaldoCache,
  syncStudentSaldoCache,
  verifyLedgerIntegrity,
} from './server/ledger.ts';
import { ledgerLock } from './server/lock.ts';
import { generatePassbookReport, generateReport } from './server/reports.ts';
import { registerSppRoutes } from './server/sppRoutes.ts';
import { runAllSystemTests } from './server/tests.ts';
import { registerWhatsappRoutes } from './server/whatsapp.ts';
import {
  addDaysToDateKey,
  escapeCsvCell,
  formatJakartaDateKey,
  generateId,
  generateSessionToken,
  getMonthRange,
  hashPassword,
  isAllowedGasUrl,
  isValidDateKey,
  parseCsvText,
  parsePositiveAmount,
  parseSignedAmount,
  sanitizeText,
  verifyPassword,
} from './server/utils.ts';

interface SessionEntry {
  token: string;
  idUser: string;
  role: UserRole;
  createdAt: number;
  expiresAt: number;
}

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const sessions = new Map<string, SessionEntry>();

function cleanExpiredSessions(): void {
  const now = Date.now();
  for (const [token, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) {
      sessions.delete(token);
    }
  }
}

function toSafeUser(user: UserRecord): SafeUser {
  return {
    idUser: user.idUser,
    username: user.username,
    nama: user.nama,
    role: user.role,
    status: user.status,
    studentIds: user.studentIds,
    phone: user.phone,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    passwordClaimed: user.passwordClaimed,
  };
}

/**
 * Checks whether a candidate password for a parent/student matches any Admin or Bendahara password.
 */
function matchesStaffPassword(users: UserRecord[], candidatePassword: string): boolean {
  const envAdminPass = process.env.SITAB_ADMIN_PASSWORD?.trim();
  if (envAdminPass && envAdminPass.length >= 6 && candidatePassword === envAdminPass) {
    return true;
  }
  return users.some(
    (u) =>
      (u.role === 'ADMIN' || u.role === 'BENDAHARA') &&
      u.passwordClaimed &&
      verifyPassword(candidatePassword, u.passwordHash)
  );
}

interface AuthedRequest extends Request {
  user?: UserRecord;
  sessionToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  cleanExpiredSessions();
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk terlebih dahulu.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    sessions.delete(token);
    res.status(401).json({ error: 'Sesi telah berakhir. Silakan masuk kembali.' });
    return;
  }
  const db = loadDatabase();
  const user = db.users.find((u) => u.idUser === session.idUser && u.status === 'AKTIF');
  if (!user) {
    sessions.delete(token);
    res.status(401).json({ error: 'Akun pengguna tidak aktif atau tidak ditemukan.' });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Akses memerlukan autentikasi.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      const db = loadDatabase();
      appendAuditLog(db, {
        idUser: req.user.idUser,
        username: req.user.username,
        role: req.user.role,
        aksi: 'AKSES_DITOLAK',
        modul: 'RBAC',
        targetId: req.originalUrl,
        detail: `Percobaan akses endpoint ${req.method} ${req.originalUrl} oleh role ${req.user.role}.`,
        status: 'DITOLAK',
      });
      saveDatabase(db);
      res.status(403).json({ error: 'Anda tidak memiliki hak akses untuk fitur ini.' });
      return;
    }
    next();
  };
}

function canAccessStudent(user: UserRecord, idSiswa: string): boolean {
  if (user.role === 'ADMIN' || user.role === 'BENDAHARA') return true;
  return user.studentIds.includes(idSiswa);
}

function getGasDirectory(): string {
  return path.resolve(process.cwd(), 'gas');
}

function isEnvAdminPasswordSet(): boolean {
  return Boolean(process.env.SITAB_ADMIN_PASSWORD && process.env.SITAB_ADMIN_PASSWORD.trim().length >= 6);
}

/**
 * Safe image URL validation for school logo & background uploads:
 * Allows bundled /src/assets/images/ paths, safe https:// URLs, or raster base64 Data URLs (png/jpeg/webp).
 * Rejects SVG data URLs to prevent embedded script execution.
 */
function isSafeImageSrc(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const val = raw.trim();
  if (val === '') return true;
  if (val.startsWith('/src/assets/images/')) return !val.includes('..');
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val)) {
    return val.length <= 2_800_000; // ~2 MB binary image limit
  }
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // Initialize database on boot
  loadDatabase();

  // Security headers for iframe compatibility
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // =========================================================================
  // AUTH & FIRST-RUN SETUP
  // =========================================================================
  app.get('/api/auth/status', (_req, res) => {
    const db = loadDatabase();
    const envOverride = isEnvAdminPasswordSet();
    res.json({
      setupRequired: !db.adminPasswordClaimed && !envOverride,
      schoolName: db.pengaturan.namaSekolah,
      schoolCity: db.pengaturan.kota,
      logoUrl: db.pengaturan.logoUrl,
      backgroundUrl: db.pengaturan.backgroundUrl ?? '/src/assets/images/login_campus_visual_1797693041244.jpg',
      timezone: db.pengaturan.timezone,
      studentLoginMode: db.pengaturan.studentLoginMode ?? 'NIS',
      version: db.version || '1.0',
    });
  });

  app.post('/api/auth/setup', async (req, res) => {
    try {
      await ledgerLock.runExclusive(() => {
        const db = loadDatabase();
        if (db.adminPasswordClaimed || isEnvAdminPasswordSet()) {
          res.status(409).json({ error: 'Password awal Admin sudah ditetapkan dan terkunci.' });
          return;
        }
        const adminPassword = typeof req.body?.adminPassword === 'string' ? req.body.adminPassword.trim() : '';
        const bendaharaPassword = typeof req.body?.bendaharaPassword === 'string' ? req.body.bendaharaPassword.trim() : '';
        const parentPasswordsRaw =
          req.body?.parentPasswords && typeof req.body.parentPasswords === 'object'
            ? (req.body.parentPasswords as Record<string, unknown>)
            : {};

        if (adminPassword.length < 6) {
          res.status(400).json({ error: 'Password Admin minimal 6 karakter.' });
          return;
        }
        if (bendaharaPassword && bendaharaPassword.length < 6) {
          res.status(400).json({ error: 'Password Bendahara minimal 6 karakter.' });
          return;
        }
        if (bendaharaPassword && bendaharaPassword === adminPassword) {
          res.status(400).json({ error: 'Password Bendahara harus berbeda dari password Admin.' });
          return;
        }

        // Validate every parent password individually (must differ from Admin, Bendahara, and each other)
        const usedPasswords = new Set<string>([adminPassword]);
        if (bendaharaPassword) usedPasswords.add(bendaharaPassword);

        const parentUpdates: Array<{ user: UserRecord; password: string }> = [];
        for (const u of db.users) {
          if (u.role !== 'SISWA') continue;
          const raw = parentPasswordsRaw[u.username];
          if (typeof raw === 'string' && raw.trim().length > 0) {
            const pw = raw.trim();
            if (pw.length < 6) {
              res.status(400).json({ error: `Password akun orang tua "${u.username}" minimal 6 karakter.` });
              return;
            }
            if (usedPasswords.has(pw)) {
              res.status(400).json({
                error: `Password akun orang tua "${u.username}" harus berbeda dari Admin, Bendahara, dan orang tua lainnya.`,
              });
              return;
            }
            usedPasswords.add(pw);
            parentUpdates.push({ user: u, password: pw });
          }
        }

        const admin = db.users.find((u) => u.role === 'ADMIN');
        if (!admin) {
          res.status(500).json({ error: 'Akun Admin bawaan tidak ditemukan.' });
          return;
        }
        admin.passwordHash = hashPassword(adminPassword);
        admin.passwordClaimed = true;
        admin.updatedAt = new Date().toISOString();

        const bendahara = db.users.find((u) => u.role === 'BENDAHARA');
        if (bendahara && bendaharaPassword) {
          bendahara.passwordHash = hashPassword(bendaharaPassword);
          bendahara.passwordClaimed = true;
          bendahara.updatedAt = new Date().toISOString();
        }

        for (const item of parentUpdates) {
          item.user.passwordHash = hashPassword(item.password);
          item.user.passwordClaimed = true;
          item.user.updatedAt = new Date().toISOString();
        }

        db.adminPasswordClaimed = true;
        appendAuditLog(db, {
          idUser: admin.idUser,
          username: admin.username,
          role: admin.role,
          aksi: 'SETUP_AWAL_ADMIN',
          modul: 'AUTH',
          targetId: admin.idUser,
          detail: `Aktivasi awal selesai: Admin, ${bendaharaPassword ? 'Bendahara, ' : ''}${parentUpdates.length} akun orang tua masing-masing dengan password unik terenkripsi.`,
          status: 'BERHASIL',
        });
        saveDatabase(db);

        const token = generateSessionToken();
        const now = Date.now();
        sessions.set(token, {
          token,
          idUser: admin.idUser,
          role: admin.role,
          createdAt: now,
          expiresAt: now + SESSION_TTL_MS,
        });

        res.json({
          token,
          user: toSafeUser(admin),
          message: 'Pengaturan akun awal berhasil disimpan.',
        });
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan awal.' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const db = loadDatabase();
    const rawInput = sanitizeText(req.body?.username, 60);
    const username = rawInput.toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!username || !password) {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }

    const loginMode = db.pengaturan.studentLoginMode === 'NISN' ? 'NISN' : 'NIS';
    let user = db.users.find((u) => u.username.toLowerCase() === username);

    // Fallback: izinkan login siswa menggunakan NIS atau NISN sesuai pengaturan Admin
    if (!user) {
      const matchedStudent = db.siswa.find((s) =>
        loginMode === 'NISN'
          ? s.nisn.toLowerCase() === username
          : s.nis.toLowerCase() === username
      );
      if (matchedStudent) {
        user = db.users.find(
          (u) => u.role === 'SISWA' && u.studentIds.includes(matchedStudent.idSiswa)
        );
      }
    }

    if (!user || user.status !== 'AKTIF') {
      appendAuditLog(db, {
        idUser: 'UNKNOWN',
        username,
        role: 'GUEST',
        aksi: 'LOGIN_GAGAL',
        modul: 'AUTH',
        targetId: username,
        detail: 'Username/NIS/NISN tidak ditemukan atau akun nonaktif.',
        status: 'GAGAL',
      });
      saveDatabase(db);
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }

    const envAdminPass = process.env.SITAB_ADMIN_PASSWORD?.trim();
    const isValid =
      user.role === 'ADMIN' && envAdminPass && envAdminPass.length >= 6
        ? password === envAdminPass
        : user.passwordClaimed && verifyPassword(password, user.passwordHash);

    if (!isValid) {
      appendAuditLog(db, {
        idUser: user.idUser,
        username: user.username,
        role: user.role,
        aksi: 'LOGIN_GAGAL',
        modul: 'AUTH',
        targetId: user.idUser,
        detail: 'Password tidak sesuai.',
        status: 'GAGAL',
      });
      saveDatabase(db);
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }

    // Setelah password terverifikasi, tolak jika seluruh anak terhubung berstatus NONAKTIF
    if (user.role === 'SISWA' && user.studentIds.length > 0) {
      const hasActiveChild = user.studentIds.some((id) =>
        db.siswa.some((s) => s.idSiswa === id && s.status === 'AKTIF')
      );
      if (!hasActiveChild) {
        appendAuditLog(db, {
          idUser: user.idUser,
          username: user.username,
          role: user.role,
          aksi: 'LOGIN_DITOLAK',
          modul: 'AUTH',
          targetId: user.idUser,
          detail: 'Akun siswa/orang tua ditolak karena seluruh siswa terhubung berstatus nonaktif.',
          status: 'DITOLAK',
        });
        saveDatabase(db);
        res.status(403).json({ error: 'Akun siswa sedang nonaktif. Silakan hubungi Admin sekolah.' });
        return;
      }
    }

    const rawExpectedRole = typeof req.body?.expectedRole === 'string' ? req.body.expectedRole.toUpperCase() : '';
    const expectedRole: UserRole | null =
      rawExpectedRole === 'ADMIN' || rawExpectedRole === 'BENDAHARA' || rawExpectedRole === 'SISWA'
        ? rawExpectedRole
        : null;

    if (expectedRole && user.role !== expectedRole) {
      appendAuditLog(db, {
        idUser: user.idUser,
        username: user.username,
        role: user.role,
        aksi: 'LOGIN_PERAN_TIDAK_SESUAI',
        modul: 'AUTH',
        targetId: user.idUser,
        detail: `Percobaan login dengan konteks peran ${expectedRole}, sedangkan peran akun sebenarnya ${user.role}.`,
        status: 'DITOLAK',
      });
      saveDatabase(db);
      res.status(403).json({
        error: 'Akun ini tidak sesuai dengan peran yang dipilih. Silakan pilih peran yang tepat lalu coba masuk kembali.',
      });
      return;
    }

    const token = generateSessionToken();
    const now = Date.now();
    sessions.set(token, {
      token,
      idUser: user.idUser,
      role: user.role,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    });

    appendAuditLog(db, {
      idUser: user.idUser,
      username: user.username,
      role: user.role,
      aksi: 'LOGIN_BERHASIL',
      modul: 'AUTH',
      targetId: user.idUser,
      detail: `Pengguna ${user.nama} masuk ke sistem.`,
      status: 'BERHASIL',
    });
    saveDatabase(db);

    res.json({
      token,
      user: toSafeUser(user),
      expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.sessionToken) sessions.delete(req.sessionToken);
    if (req.user) {
      const db = loadDatabase();
      appendAuditLog(db, {
        idUser: req.user.idUser,
        username: req.user.username,
        role: req.user.role,
        aksi: 'LOGOUT',
        modul: 'AUTH',
        targetId: req.user.idUser,
        detail: 'Pengguna keluar dari sistem.',
        status: 'BERHASIL',
      });
      saveDatabase(db);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const enriched = enrichStudentsWithBalances(db);
    const linkedStudents =
      req.user!.role === 'SISWA'
        ? enriched.filter((s) => req.user!.studentIds.includes(s.idSiswa))
        : [];
    res.json({
      user: toSafeUser(req.user!),
      linkedStudents,
      pengaturan: {
        namaSekolah: db.pengaturan.namaSekolah,
        npsn: db.pengaturan.npsn,
        alamatSekolah: db.pengaturan.alamatSekolah,
        kota: db.pengaturan.kota,
        noTelepon: db.pengaturan.noTelepon,
        emailSekolah: db.pengaturan.emailSekolah,
        namaKepalaSekolah: db.pengaturan.namaKepalaSekolah,
        nipKepalaSekolah: db.pengaturan.nipKepalaSekolah,
        namaBendahara: db.pengaturan.namaBendahara,
        tempatCetak: db.pengaturan.tempatCetak ?? db.pengaturan.kota,
        modeTanggalCetak: db.pengaturan.modeTanggalCetak ?? 'OTOMATIS',
        tanggalCetakManual: db.pengaturan.tanggalCetakManual ?? '',
        logoUrl: db.pengaturan.logoUrl,
        backgroundUrl: db.pengaturan.backgroundUrl ?? '/src/assets/images/login_campus_visual_1797693041244.jpg',
        footerStruk: db.pengaturan.footerStruk,
        nominalWajibDefault: db.pengaturan.nominalWajibDefault,
        frekuensiWajib: db.pengaturan.frekuensiWajib,
        timezone: db.pengaturan.timezone,
      },
    });
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthedRequest, res) => {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

    if (newPassword.length < 6) {
      res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
      return;
    }

    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const user = db.users.find((u) => u.idUser === req.user!.idUser)!;
      if (!verifyPassword(currentPassword, user.passwordHash)) {
        res.status(400).json({ error: 'Password lama tidak sesuai.' });
        return;
      }
      user.passwordHash = hashPassword(newPassword);
      user.passwordClaimed = true;
      user.updatedAt = new Date().toISOString();
      appendAuditLog(db, {
        idUser: user.idUser,
        username: user.username,
        role: user.role,
        aksi: 'UBAH_PASSWORD',
        modul: 'AUTH',
        targetId: user.idUser,
        detail: 'Password pengguna berhasil diperbarui.',
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ ok: true, message: 'Password berhasil diperbarui.' });
    });
  });

  // =========================================================================
  // DASHBOARDS (ROLE-SPECIFIC)
  // =========================================================================
  app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const todayKey = formatJakartaDateKey();
    const user = req.user!;
    const students = enrichStudentsWithBalances(db, todayKey);
    const activeStudents = students.filter((s) => s.status === 'AKTIF');
    const period = getActivePeriodRange(db, todayKey);

    if (user.role === 'SISWA') {
      const activeStudentId =
        typeof req.query.studentId === 'string' && user.studentIds.includes(req.query.studentId)
          ? req.query.studentId
          : user.studentIds[0];

      const linkedStudents = students.filter((s) => user.studentIds.includes(s.idSiswa));
      const activeStudent = linkedStudents.find((s) => s.idSiswa === activeStudentId) ?? linkedStudents[0] ?? null;

      if (!activeStudent) {
        res.json({ role: 'SISWA', linkedStudents: [], activeStudent: null, recentTx: [], withdrawals: [], monthlySeries: [] });
        return;
      }

      const myTx = db.transaksi
        .filter((t) => t.idSiswa === activeStudent.idSiswa && t.status === 'BERHASIL')
        .sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1));

      const myWithdrawals = db.penarikan
        .filter((w) => w.idSiswa === activeStudent.idSiswa)
        .sort((a, b) => (a.tanggalPengajuan < b.tanggalPengajuan ? 1 : -1));

      const [y, m] = todayKey.split('-').map(Number);
      const monthlySeries = [];
      for (let i = 5; i >= 0; i--) {
        const dt = new Date(Date.UTC(y, m - 1 - i, 1));
        const yr = dt.getUTCFullYear();
        const mo = dt.getUTCMonth() + 1;
        const r = getMonthRange(yr, mo);
        const upTo = myTx.filter((t) => t.tanggalKey <= r.end);
        const bal = computeStudentBalanceFromLedger(upTo, activeStudent.idSiswa);
        monthlySeries.push({
          label: `${String(mo).padStart(2, '0')}/${String(yr).slice(2)}`,
          saldoWajib: bal.saldoWajib,
          saldoReguler: bal.saldoReguler,
          totalSaldo: bal.totalSaldo,
        });
      }

      res.json({
        role: 'SISWA',
        linkedStudents,
        activeStudent,
        periodLabel: period.label,
        recentTx: myTx.slice(0, 10),
        withdrawals: myWithdrawals,
        monthlySeries,
      });
      return;
    }

    // ADMIN / BENDAHARA shared calculations
    const validTx = db.transaksi.filter((t) => t.status === 'BERHASIL');
    const todayTx = validTx.filter((t) => t.tanggalKey === todayKey);

    const totalSaldoWajib = students.reduce((s, x) => s + x.saldoWajib, 0);
    const totalSaldoReguler = students.reduce((s, x) => s + x.saldoReguler, 0);
    const totalSetoranWajibHariIni = todayTx
      .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'WAJIB')
      .reduce((s, x) => s + x.nominal, 0);
    const totalSetoranRegulerHariIni = todayTx
      .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'REGULER')
      .reduce((s, x) => s + x.nominal, 0);
    const totalPenarikanHariIni = todayTx
      .filter((t) => t.jenisTransaksi === 'PENARIKAN')
      .reduce((s, x) => s + x.nominal, 0);
    const totalPenarikanDisetujui = db.penarikan
      .filter((p) => p.status === 'DISETUJUI')
      .reduce((s, x) => s + x.nominal, 0);
    const pendingWithdrawals = db.penarikan
      .filter((p) => p.status === 'MENUNGGU_PERSETUJUAN')
      .sort((a, b) => (a.tanggalPengajuan < b.tanggalPengajuan ? 1 : -1));

    // Daily series (last 7 days)
    const dailySeries = [];
    for (let i = 6; i >= 0; i--) {
      const dk = addDaysToDateKey(todayKey, -i);
      const dayTxs = validTx.filter((t) => t.tanggalKey === dk);
      dailySeries.push({
        label: `${dk.slice(8, 10)}/${dk.slice(5, 7)}`,
        setoranWajib: dayTxs
          .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'WAJIB')
          .reduce((s, x) => s + x.nominal, 0),
        setoranReguler: dayTxs
          .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'REGULER')
          .reduce((s, x) => s + x.nominal, 0),
        penarikan: dayTxs
          .filter((t) => t.jenisTransaksi === 'PENARIKAN')
          .reduce((s, x) => s + x.nominal, 0),
      });
    }

    // Monthly series (last 6 months)
    const [curYear, curMonth] = todayKey.split('-').map(Number);
    const monthlySeries = [];
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(Date.UTC(curYear, curMonth - 1 - i, 1));
      const yr = dt.getUTCFullYear();
      const mo = dt.getUTCMonth() + 1;
      const r = getMonthRange(yr, mo);
      const mTxs = validTx.filter((t) => t.tanggalKey >= r.start && t.tanggalKey <= r.end);
      const upToEnd = validTx.filter((t) => t.tanggalKey <= r.end);
      let kumWajib = 0;
      let kumReguler = 0;
      for (const s of db.siswa) {
        const b = computeStudentBalanceFromLedger(upToEnd, s.idSiswa);
        kumWajib += b.saldoWajib;
        kumReguler += b.saldoReguler;
      }
      monthlySeries.push({
        label: `${String(mo).padStart(2, '0')}/${String(yr).slice(2)}`,
        setoranWajib: mTxs
          .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'WAJIB')
          .reduce((s, x) => s + x.nominal, 0),
        setoranReguler: mTxs
          .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'REGULER')
          .reduce((s, x) => s + x.nominal, 0),
        saldoTotal: kumWajib + kumReguler,
      });
    }

    // Yearly growth (last 3 years)
    const yearlySeries = [];
    for (let yr = curYear - 2; yr <= curYear; yr++) {
      const yTxs = validTx.filter((t) => t.tanggalKey >= `${yr}-01-01` && t.tanggalKey <= `${yr}-12-31`);
      yearlySeries.push({
        label: String(yr),
        setoranWajib: yTxs
          .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'WAJIB')
          .reduce((s, x) => s + x.nominal, 0),
        setoranReguler: yTxs
          .filter((t) => t.jenisTransaksi === 'SETORAN' && t.jenisTabungan === 'REGULER')
          .reduce((s, x) => s + x.nominal, 0),
        penarikan: yTxs
          .filter((t) => t.jenisTransaksi === 'PENARIKAN')
          .reduce((s, x) => s + x.nominal, 0),
      });
    }

    const recentTransactions = [...db.transaksi]
      .sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1))
      .slice(0, 8);

    const wajibSudah = activeStudents.filter((s) => s.wajibPeriodeTerpenuhi).length;
    const wajibBelum = activeStudents.length - wajibSudah;

    const treasurerActivity =
      user.role === 'ADMIN'
        ? db.auditLog
            .filter((a) => a.role === 'BENDAHARA' || a.modul === 'TRANSAKSI')
            .slice(0, 6)
        : [];

    res.json({
      role: user.role,
      todayKey,
      periodLabel: period.label,
      stats: {
        totalSiswa: activeStudents.length,
        totalSaldoWajib,
        totalSaldoReguler,
        totalSaldoKeseluruhan: totalSaldoWajib + totalSaldoReguler,
        totalSetoranHariIni: totalSetoranWajibHariIni + totalSetoranRegulerHariIni,
        totalSetoranWajibHariIni,
        totalSetoranRegulerHariIni,
        totalPenarikanHariIni,
        totalTransaksiHariIni: todayTx.length,
        totalPenarikanDisetujui,
        jumlahPendingPenarikan: pendingWithdrawals.length,
        wajibSudah,
        wajibBelum,
      },
      dailySeries,
      monthlySeries,
      yearlySeries,
      recentTransactions,
      pendingWithdrawals: pendingWithdrawals.slice(0, 6),
      treasurerActivity,
    });
  });

  // =========================================================================
  // STUDENTS & CLASSES (MASTER DATA)
  // =========================================================================
  app.get('/api/students', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    let list = enrichStudentsWithBalances(db).map((s) => {
      const linked = db.users.find((u) => u.role === 'SISWA' && u.studentIds.includes(s.idSiswa));
      const hasHistory =
        db.transaksi.some((t) => t.idSiswa === s.idSiswa) ||
        db.penarikan.some((p) => p.idSiswa === s.idSiswa) ||
        (db.pembayaranSpp ?? []).some((p) => p.idSiswa === s.idSiswa) ||
        (db.tagihanSpp ?? []).some((t) => t.idSiswa === s.idSiswa && t.totalDibayar > 0);
      return {
        ...s,
        linkedUserId: linked?.idUser,
        linkedUsername: linked?.username,
        linkedAccountStatus: linked?.status,
        linkedPasswordClaimed: linked?.passwordClaimed ?? false,
        hasFinancialHistory: hasHistory,
      };
    });
    if (req.user!.role === 'SISWA') {
      list = list.filter((s) => req.user!.studentIds.includes(s.idSiswa));
    }
    const q = sanitizeText(req.query.q, 100).toLowerCase();
    const idKelas = sanitizeText(req.query.idKelas, 60);
    const wajibStatus = sanitizeText(req.query.wajibStatus, 20);
    if (idKelas && idKelas !== 'ALL') {
      list = list.filter((s) => s.idKelas === idKelas);
    }
    if (wajibStatus === 'SUDAH') {
      list = list.filter((s) => s.wajibPeriodeTerpenuhi);
    } else if (wajibStatus === 'BELUM') {
      list = list.filter((s) => !s.wajibPeriodeTerpenuhi);
    }
    if (q) {
      list = list.filter((s) =>
        `${s.namaLengkap} ${s.nis} ${s.nisn} ${s.namaKelas} ${s.namaOrangTua} ${s.noTelpOrangTua ?? ''} ${s.linkedUsername ?? ''}`
          .toLowerCase()
          .includes(q)
      );
    }
    const period = getActivePeriodRange(db);
    res.json({
      students: list,
      periodLabel: period.label,
      studentLoginMode: db.pengaturan.studentLoginMode ?? 'NIS',
    });
  });

  function normalizePhoneInput(raw: unknown): string {
    const cleaned = sanitizeText(raw, 30);
    if (!cleaned || cleaned === '-') return '-';
    const digitsOnly = cleaned.replace(/[^\d]/g, '');
    if (!digitsOnly) return cleaned;
    if (digitsOnly.startsWith('628') && digitsOnly.length >= 10 && digitsOnly.length <= 15) {
      return `0${digitsOnly.slice(2)}`;
    }
    if (digitsOnly.startsWith('8') && digitsOnly.length >= 9 && digitsOnly.length <= 13) {
      return `0${digitsOnly}`;
    }
    if (digitsOnly.startsWith('08') && digitsOnly.length >= 10 && digitsOnly.length <= 14) {
      return digitsOnly;
    }
    return cleaned;
  }

  app.post('/api/students', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const nis = sanitizeText(req.body?.nis, 30);
      const nisn = sanitizeText(req.body?.nisn, 30) || nis;
      const namaLengkap = sanitizeText(req.body?.namaLengkap, 120);
      const jenisKelamin = req.body?.jenisKelamin === 'P' ? 'P' : 'L';
      const idKelas = sanitizeText(req.body?.idKelas, 60);
      const status: StudentStatus = ['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(req.body?.status)
        ? req.body.status
        : 'AKTIF';
      const namaOrangTua = sanitizeText(req.body?.namaOrangTua, 120);
      const noTelpOrangTua = normalizePhoneInput(req.body?.noTelpOrangTua);
      const initialPassword = typeof req.body?.initialPassword === 'string' ? req.body.initialPassword.trim() : '';

      if (!nis || !namaLengkap || !idKelas) {
        res.status(400).json({ error: 'NIS, Nama Lengkap, dan Kelas wajib diisi.' });
        return;
      }
      if (db.siswa.some((s) => s.nis === nis)) {
        res.status(409).json({ error: `NIS ${nis} sudah terdaftar.` });
        return;
      }
      if (nisn && db.siswa.some((s) => s.nisn === nisn)) {
        res.status(409).json({ error: `NISN ${nisn} sudah terdaftar.` });
        return;
      }
      if (!db.kelas.some((k) => k.idKelas === idKelas)) {
        res.status(400).json({ error: 'Kelas yang dipilih tidak ditemukan.' });
        return;
      }
      if (initialPassword) {
        if (initialPassword.length < 6) {
          res.status(400).json({ error: 'Password awal siswa minimal 6 karakter.' });
          return;
        }
        if (matchesStaffPassword(db.users, initialPassword)) {
          res.status(400).json({ error: 'Password siswa tidak boleh sama dengan password Admin atau Bendahara.' });
          return;
        }
      }

      const now = new Date().toISOString();
      const student = {
        idSiswa: generateId('SIS'),
        nis,
        nisn,
        namaLengkap,
        jenisKelamin: jenisKelamin as 'L' | 'P',
        idKelas,
        status,
        namaOrangTua: namaOrangTua || '-',
        noTelpOrangTua: noTelpOrangTua || '-',
        createdAt: now,
        updatedAt: now,
      };
      db.siswa.push(student);
      syncStudentSaldoCache(db, student.idSiswa);

      if (initialPassword) {
        const loginMode = db.pengaturan.studentLoginMode === 'NISN' ? 'NISN' : 'NIS';
        const targetUsername = (loginMode === 'NISN' ? nisn : nis).toLowerCase().replace(/[^a-z0-9._-]/g, '');
        if (!db.users.some((u) => u.username.toLowerCase() === targetUsername)) {
          db.users.push({
            idUser: generateId('USR'),
            username: targetUsername,
            nama: student.namaOrangTua !== '-' ? student.namaOrangTua : student.namaLengkap,
            passwordHash: hashPassword(initialPassword),
            role: 'SISWA',
            status: student.status === 'AKTIF' ? 'AKTIF' : 'NONAKTIF',
            studentIds: [student.idSiswa],
            phone: student.noTelpOrangTua !== '-' ? student.noTelpOrangTua : undefined,
            createdAt: now,
            updatedAt: now,
            passwordClaimed: true,
          });
        }
      }

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'TAMBAH_SISWA',
        modul: 'SISWA',
        targetId: student.idSiswa,
        detail: `Menambahkan siswa ${student.namaLengkap} (NIS: ${student.nis}, NISN: ${student.nisn}).`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.status(201).json({ student });
    });
  });

  app.put('/api/students/:idSiswa', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const idSiswa = req.params.idSiswa;
      const student = db.siswa.find((s) => s.idSiswa === idSiswa);
      if (!student) {
        res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
        return;
      }
      const oldNis = student.nis;
      const oldNisn = student.nisn;
      const nis = sanitizeText(req.body?.nis, 30) || student.nis;
      const nisn = sanitizeText(req.body?.nisn, 30) || student.nisn;
      if (nis !== student.nis && db.siswa.some((s) => s.nis === nis && s.idSiswa !== idSiswa)) {
        res.status(409).json({ error: `NIS ${nis} sudah digunakan siswa lain.` });
        return;
      }
      if (nisn && nisn !== student.nisn && db.siswa.some((s) => s.nisn === nisn && s.idSiswa !== idSiswa)) {
        res.status(409).json({ error: `NISN ${nisn} sudah digunakan siswa lain.` });
        return;
      }

      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
      if (newPassword) {
        if (newPassword.length < 6) {
          res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
          return;
        }
        if (matchesStaffPassword(db.users, newPassword)) {
          res.status(400).json({ error: 'Password siswa tidak boleh sama dengan password Admin atau Bendahara.' });
          return;
        }
      }

      student.nis = nis;
      student.nisn = nisn;
      student.namaLengkap = sanitizeText(req.body?.namaLengkap, 120) || student.namaLengkap;
      if (req.body?.jenisKelamin === 'L' || req.body?.jenisKelamin === 'P') {
        student.jenisKelamin = req.body.jenisKelamin;
      }
      if (req.body?.idKelas && db.kelas.some((k) => k.idKelas === req.body.idKelas)) {
        student.idKelas = req.body.idKelas;
      }
      if (['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(req.body?.status)) {
        student.status = req.body.status;
      }
      if (req.body?.namaOrangTua !== undefined) {
        student.namaOrangTua = sanitizeText(req.body.namaOrangTua, 120) || '-';
      }
      if (req.body?.noTelpOrangTua !== undefined) {
        student.noTelpOrangTua = normalizePhoneInput(req.body.noTelpOrangTua);
      }
      const now = new Date().toISOString();
      student.updatedAt = now;

      // Sinkronkan akun login siswa yang terhubung
      const loginMode = db.pengaturan.studentLoginMode === 'NISN' ? 'NISN' : 'NIS';
      const preferredUsername = (loginMode === 'NISN' ? student.nisn : student.nis)
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '');

      let linkedUser = db.users.find((u) => u.role === 'SISWA' && u.studentIds.includes(student.idSiswa));
      if (linkedUser) {
        // Jika username sebelumnya adalah NIS/NISN lama, perbarui agar konsisten
        if (
          linkedUser.studentIds.length === 1 &&
          (linkedUser.username.toLowerCase() === oldNis.toLowerCase() ||
            linkedUser.username.toLowerCase() === oldNisn.toLowerCase())
        ) {
          if (
            preferredUsername &&
            !db.users.some((u) => u.idUser !== linkedUser!.idUser && u.username.toLowerCase() === preferredUsername)
          ) {
            linkedUser.username = preferredUsername;
          }
        }
        if (student.noTelpOrangTua !== '-') {
          linkedUser.phone = student.noTelpOrangTua;
        } else if (req.body?.noTelpOrangTua !== undefined) {
          linkedUser.phone = undefined;
        }
        if (newPassword) {
          linkedUser.passwordHash = hashPassword(newPassword);
          linkedUser.passwordClaimed = true;
        }
        if (req.body?.accountStatus === 'AKTIF' || req.body?.accountStatus === 'NONAKTIF') {
          linkedUser.status = req.body.accountStatus;
        } else if (student.status === 'NONAKTIF' && linkedUser.studentIds.length === 1) {
          linkedUser.status = 'NONAKTIF';
        }
        linkedUser.updatedAt = now;
      } else if (newPassword) {
        if (!db.users.some((u) => u.username.toLowerCase() === preferredUsername)) {
          linkedUser = {
            idUser: generateId('USR'),
            username: preferredUsername,
            nama: student.namaOrangTua !== '-' ? student.namaOrangTua : student.namaLengkap,
            passwordHash: hashPassword(newPassword),
            role: 'SISWA',
            status: req.body?.accountStatus === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF',
            studentIds: [student.idSiswa],
            phone: student.noTelpOrangTua !== '-' ? student.noTelpOrangTua : undefined,
            createdAt: now,
            updatedAt: now,
            passwordClaimed: true,
          };
          db.users.push(linkedUser);
        }
      }

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: newPassword ? 'UBAH_SISWA_RESET_PASSWORD' : 'UBAH_SISWA',
        modul: 'SISWA',
        targetId: student.idSiswa,
        detail: `Memperbarui data siswa ${student.namaLengkap} (NIS: ${student.nis}, NISN: ${student.nisn})${newPassword ? ' beserta reset password akun.' : '.'}`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({
        student,
        linkedAccount: linkedUser
          ? { idUser: linkedUser.idUser, username: linkedUser.username, status: linkedUser.status }
          : null,
      });
    });
  });

  app.post('/api/students/:idSiswa/reset-password', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const idSiswa = req.params.idSiswa;
      const student = db.siswa.find((s) => s.idSiswa === idSiswa);
      if (!student) {
        res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
        return;
      }

      const mode = req.body?.mode === 'AUTO' ? 'AUTO' : 'MANUAL';
      let newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

      if (mode === 'AUTO' || !newPassword) {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
        let attempts = 0;
        do {
          newPassword = '';
          const bytes = new Uint8Array(10);
          globalThis.crypto.getRandomValues(bytes);
          for (let i = 0; i < 10; i++) {
            newPassword += chars[bytes[i] % chars.length];
          }
          attempts++;
        } while (matchesStaffPassword(db.users, newPassword) && attempts < 5);
      }

      if (newPassword.length < 6) {
        res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
        return;
      }
      if (matchesStaffPassword(db.users, newPassword)) {
        res.status(400).json({
          error: 'Password siswa tidak boleh sama dengan password Admin atau Bendahara.',
        });
        return;
      }

      const now = new Date().toISOString();
      const loginMode = db.pengaturan.studentLoginMode === 'NISN' ? 'NISN' : 'NIS';
      const preferredUsername = (loginMode === 'NISN' ? student.nisn : student.nis)
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '');

      let linkedUser = db.users.find((u) => u.role === 'SISWA' && u.studentIds.includes(student.idSiswa));
      if (linkedUser) {
        linkedUser.passwordHash = hashPassword(newPassword);
        linkedUser.passwordClaimed = true;
        linkedUser.updatedAt = now;
      } else {
        if (!preferredUsername || db.users.some((u) => u.username.toLowerCase() === preferredUsername)) {
          res.status(409).json({
            error: `Username "${preferredUsername || '-'}" sudah digunakan akun lain. Ubah NIS/NISN atau kelola akun di tab Pengguna.`,
          });
          return;
        }
        linkedUser = {
          idUser: generateId('USR'),
          username: preferredUsername,
          nama: student.namaOrangTua && student.namaOrangTua !== '-' ? student.namaOrangTua : student.namaLengkap,
          passwordHash: hashPassword(newPassword),
          role: 'SISWA',
          status: student.status === 'AKTIF' ? 'AKTIF' : 'NONAKTIF',
          studentIds: [student.idSiswa],
          phone: student.noTelpOrangTua !== '-' ? student.noTelpOrangTua : undefined,
          createdAt: now,
          updatedAt: now,
          passwordClaimed: true,
        };
        db.users.push(linkedUser);
      }

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'RESET_PASSWORD_SISWA',
        modul: 'SISWA',
        targetId: student.idSiswa,
        detail: `Reset password akun login siswa ${student.namaLengkap} (${linkedUser.username}) via metode ${mode}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);

      // Kembalikan password baru satu kali hanya pada respons ini (tidak disimpan plaintext di database/log)
      res.json({
        idSiswa: student.idSiswa,
        namaSiswa: student.namaLengkap,
        username: linkedUser.username,
        statusAkun: linkedUser.status,
        newPassword,
        mode,
      });
    });
  });

  app.delete('/api/students/:idSiswa', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const idSiswa = req.params.idSiswa;
      const studentIdx = db.siswa.findIndex((s) => s.idSiswa === idSiswa);
      if (studentIdx === -1) {
        res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
        return;
      }
      const student = db.siswa[studentIdx];
      const hasTx = db.transaksi.some((t) => t.idSiswa === idSiswa);
      const hasWithdrawal = db.penarikan.some((p) => p.idSiswa === idSiswa);
      const hasSppPayment = (db.pembayaranSpp ?? []).some((p) => p.idSiswa === idSiswa);
      const hasPaidSppBill = (db.tagihanSpp ?? []).some((t) => t.idSiswa === idSiswa && t.totalDibayar > 0);
      const hasFinancialHistory = hasTx || hasWithdrawal || hasSppPayment || hasPaidSppBill;
      const now = new Date().toISOString();

      if (hasFinancialHistory) {
        // Soft delete: nonaktifkan siswa & akun login, pertahankan seluruh riwayat transaksi tabungan & SPP
        student.status = 'NONAKTIF';
        student.updatedAt = now;
        for (const u of db.users) {
          if (u.role === 'SISWA' && u.studentIds.includes(idSiswa) && u.studentIds.length === 1) {
            u.status = 'NONAKTIF';
            u.updatedAt = now;
          }
        }
        appendAuditLog(db, {
          idUser: req.user!.idUser,
          username: req.user!.username,
          role: req.user!.role,
          aksi: 'NONAKTIFKAN_SISWA',
          modul: 'SISWA',
          targetId: student.idSiswa,
          detail: `Siswa ${student.namaLengkap} (${student.nis}) dinonaktifkan (soft delete) karena memiliki riwayat transaksi tabungan/SPP. Seluruh riwayat keuangan tetap utuh.`,
          status: 'BERHASIL',
        });
        saveDatabase(db);
        res.json({
          mode: 'DEACTIVATED',
          student,
          message: `Siswa ${student.namaLengkap} memiliki riwayat transaksi tabungan/SPP, sehingga data dinonaktifkan dan seluruh riwayat keuangan tetap aman.`,
        });
        return;
      }

      // Hard delete hanya jika belum ada riwayat transaksi keuangan sama sekali
      db.siswa.splice(studentIdx, 1);
      db.saldo = db.saldo.filter((s) => s.idSiswa !== idSiswa);
      if (db.tagihanSpp) {
        db.tagihanSpp = db.tagihanSpp.filter((t) => t.idSiswa !== idSiswa);
      }
      db.orangTua.forEach((ot) => {
        ot.studentIds = ot.studentIds.filter((id) => id !== idSiswa);
      });
      const usersToKeep = [];
      for (const u of db.users) {
        if (u.role === 'SISWA' && u.studentIds.includes(idSiswa)) {
          u.studentIds = u.studentIds.filter((id) => id !== idSiswa);
          if (u.studentIds.length === 0) {
            continue; // Hapus akun yatim khusus siswa ini
          }
          u.updatedAt = now;
        }
        usersToKeep.push(u);
      }
      db.users = usersToKeep;

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'HAPUS_SISWA',
        modul: 'SISWA',
        targetId: idSiswa,
        detail: `Menghapus permanen data siswa ${student.namaLengkap} (NIS: ${student.nis}) karena belum memiliki riwayat transaksi.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({
        mode: 'DELETED',
        idSiswa,
        message: `Data siswa ${student.namaLengkap} berhasil dihapus karena belum memiliki riwayat transaksi.`,
      });
    });
  });

  app.get('/api/students/import-template', requireAuth, requireRoles('ADMIN'), (_req, res) => {
    const header = [
      'NIS',
      'NISN',
      'NAMA_SISWA',
      'KELAS',
      'NAMA_ORANG_TUA',
      'NO_HP_ORANG_TUA',
      'PASSWORD',
    ];
    const sample = [
      '2607099',
      '0112458099',
      'Contoh Siswa Baru',
      '7A',
      'Nama Wali Murid',
      '081234567899',
      '',
    ];
    const csv = `\uFEFF${header.map(escapeCsvCell).join(',')}\r\n${sample.map(escapeCsvCell).join(',')}\r\n`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="TEMPLATE_IMPORT_SISWA_SITAB.csv"');
    res.send(csv);
  });

  app.post('/api/students/import-csv', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
    const overwriteDuplicates = Boolean(req.body?.overwriteDuplicates);
    if (!csvText.trim()) {
      res.status(400).json({ error: 'Konten CSV kosong.' });
      return;
    }

    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const loginMode = db.pengaturan.studentLoginMode === 'NISN' ? 'NISN' : 'NIS';
      const rows = parseCsvText(csvText);
      if (rows.length < 2) {
        res.status(400).json({ error: 'File CSV minimal berisi header dan 1 baris data.' });
        return;
      }
      const headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toUpperCase().replace(/\s+/g, '_'));
      const idx = (...names: string[]) => {
        for (const n of names) {
          const pos = headers.indexOf(n);
          if (pos >= 0) return pos;
        }
        return -1;
      };
      const iNis = idx('NIS');
      const iNisn = idx('NISN');
      const iNama = idx('NAMA_SISWA', 'NAMA_LENGKAP', 'NAMA');
      const iJk = idx('JENIS_KELAMIN', 'JK');
      const iKelas = idx('KELAS');
      const iStatus = idx('STATUS');
      const iOrtu = idx('NAMA_ORANG_TUA', 'ORANG_TUA', 'WALI');
      const iTelp = idx(
        'NO_HP_ORANG_TUA',
        'NO_TELP_ORANG_TUA',
        'NO_WA_ORANG_TUA',
        'NO_WA',
        'WHATSAPP',
        'NO_WHATSAPP',
        'HP_ORANG_TUA',
        'NO_HP',
        'HP',
        'TELEPON'
      );
      const iUsername = idx('USERNAME', 'USER', 'AKUN');
      const iPassword = idx('PASSWORD', 'PASS', 'KATA_SANDI', 'KATASANDI');

      if (iNis < 0 || iNama < 0 || iKelas < 0) {
        res.status(400).json({ error: 'Kolom wajib CSV: NIS, NAMA_SISWA, dan KELAS.' });
        return;
      }

      let imported = 0;
      let updated = 0;
      let accountsCreated = 0;
      let accountsUpdated = 0;
      let failedCount = 0;
      let skippedCount = 0;
      const errors: Array<{ row: number; nis: string; reason: string }> = [];
      const skipped: string[] = [];
      const seenBatchPasswords = new Set<string>();
      const seenBatchNis = new Set<string>();
      const seenBatchNisn = new Set<string>();
      // Kredensial awal hanya dikembalikan sementara pada respons HTTP ini (tidak disimpan di server/database)
      const initialCredentials: CsvInitialCredential[] = [];

      for (let r = 1; r < rows.length; r++) {
        const cols = rows[r];
        const rowNum = r + 1;
        const nis = sanitizeText(cols[iNis], 30);
        const nisn = sanitizeText(iNisn >= 0 ? cols[iNisn] : nis, 30) || nis;
        const nama = sanitizeText(cols[iNama], 120);
        const kelasName = sanitizeText(cols[iKelas], 40);
        const rawUsername = iUsername >= 0 ? sanitizeText(cols[iUsername], 50).toLowerCase().replace(/[^a-z0-9._-]/g, '') : '';
        const rawPassword = iPassword >= 0 && typeof cols[iPassword] === 'string' ? cols[iPassword].trim() : '';

        if (!nis || !nama || !kelasName) {
          const reason = 'NIS, NAMA_SISWA, atau KELAS kosong.';
          failedCount++;
          errors.push({ row: rowNum, nis: nis || '-', reason });
          skipped.push(`Baris ${rowNum}: ${reason}`);
          continue;
        }

        if (loginMode === 'NISN' && !nisn) {
          const reason = 'NISN wajib diisi karena pengaturan username siswa menggunakan NISN.';
          failedCount++;
          errors.push({ row: rowNum, nis, reason });
          skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
          continue;
        }

        if (seenBatchNis.has(nis)) {
          const reason = `Duplikasi NIS ${nis} di dalam file CSV yang sama.`;
          skippedCount++;
          errors.push({ row: rowNum, nis, reason });
          skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
          continue;
        }
        if (nisn && seenBatchNisn.has(nisn)) {
          const reason = `Duplikasi NISN ${nisn} di dalam file CSV yang sama.`;
          skippedCount++;
          errors.push({ row: rowNum, nis, reason });
          skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
          continue;
        }

        // Validasi password terlebih dahulu sebelum menambah/mengubah data siswa
        if (rawPassword) {
          if (rawPassword.length < 6) {
            const reason = 'Password minimal 6 karakter.';
            failedCount++;
            errors.push({ row: rowNum, nis, reason });
            skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
            continue;
          }
          if (matchesStaffPassword(db.users, rawPassword)) {
            const reason = 'Password tidak boleh sama dengan password Admin atau Bendahara.';
            failedCount++;
            errors.push({ row: rowNum, nis, reason });
            skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
            continue;
          }
          if (seenBatchPasswords.has(rawPassword)) {
            const reason = 'Password duplikat dengan baris lain di file CSV ini.';
            failedCount++;
            errors.push({ row: rowNum, nis, reason });
            skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
            continue;
          }
        }

        const now = new Date().toISOString();
        const existingByNis = db.siswa.find((s) => s.nis === nis);
        const existingByNisn = nisn ? db.siswa.find((s) => s.nisn === nisn) : undefined;

        if (existingByNis && existingByNisn && existingByNis.idSiswa !== existingByNisn.idSiswa) {
          const reason = `Konflik data: NIS ${nis} dan NISN ${nisn} dimiliki oleh dua siswa berbeda.`;
          failedCount++;
          errors.push({ row: rowNum, nis, reason });
          skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
          continue;
        }

        let student = existingByNis ?? existingByNisn;
        const isExistingStudent = Boolean(student);

        if (student && !overwriteDuplicates) {
          const reason = existingByNis
            ? `NIS ${nis} sudah terdaftar (aktifkan opsi perbarui duplikat jika ingin mengubah).`
            : `NISN ${nisn} sudah terdaftar (aktifkan opsi perbarui duplikat jika ingin mengubah).`;
          skippedCount++;
          errors.push({ row: rowNum, nis, reason });
          skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
          continue;
        }

        const preDefaultUsername = (loginMode === 'NISN' ? nisn : nis)
          .toLowerCase()
          .replace(/[^a-z0-9._-]/g, '');
        const preTargetUsername = rawUsername || preDefaultUsername || `siswa${r}`;
        if (rawPassword) {
          const preUserConflict = db.users.find((u) => u.username.toLowerCase() === preTargetUsername);
          if (preUserConflict && preUserConflict.role !== 'SISWA') {
            const reason = `Username "${preTargetUsername}" sudah dipakai akun Admin/Bendahara.`;
            failedCount++;
            errors.push({ row: rowNum, nis, reason });
            skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
            continue;
          }
        }

        let kls = db.kelas.find((k) => k.namaKelas.toLowerCase() === kelasName.toLowerCase());
        if (!kls) {
          kls = {
            idKelas: generateId('KLS'),
            namaKelas: kelasName,
            waliKelas: '-',
            tahunPelajaranId: db.tahunPelajaran[0]?.idTahunPelajaran ?? 'TP-2026-2027',
            tingkat: kelasName.charAt(0),
          };
          db.kelas.push(kls);
        }

        if (!student) {
          student = {
            idSiswa: generateId('SIS'),
            nis,
            nisn,
            namaLengkap: nama,
            jenisKelamin: (iJk >= 0 && cols[iJk]?.toUpperCase() === 'P' ? 'P' : 'L') as 'L' | 'P',
            idKelas: kls.idKelas,
            status: (iStatus >= 0 && ['AKTIF', 'LULUS', 'PINDAH', 'NONAKTIF'].includes(cols[iStatus]?.toUpperCase())
              ? cols[iStatus].toUpperCase()
              : 'AKTIF') as StudentStatus,
            namaOrangTua: sanitizeText(iOrtu >= 0 ? cols[iOrtu] : '-', 120) || '-',
            noTelpOrangTua: iTelp >= 0 ? normalizePhoneInput(cols[iTelp]) : '-',
            createdAt: now,
            updatedAt: now,
          };
          db.siswa.push(student);
          syncStudentSaldoCache(db, student.idSiswa);
          imported++;
        } else {
          // overwriteDuplicates === true (dikonfirmasi Admin)
          student.nis = nis;
          student.nisn = nisn;
          student.namaLengkap = nama;
          student.idKelas = kls.idKelas;
          if (iJk >= 0 && (cols[iJk]?.toUpperCase() === 'L' || cols[iJk]?.toUpperCase() === 'P')) {
            student.jenisKelamin = cols[iJk].toUpperCase() as 'L' | 'P';
          }
          if (iOrtu >= 0 && cols[iOrtu]?.trim()) {
            student.namaOrangTua = sanitizeText(cols[iOrtu], 120) || student.namaOrangTua;
          }
          if (iTelp >= 0 && cols[iTelp]?.trim()) {
            const normalizedPhone = normalizePhoneInput(cols[iTelp]);
            student.noTelpOrangTua = normalizedPhone;
            const linkedAccount = db.users.find(
              (u) => u.role === 'SISWA' && u.studentIds.includes(student!.idSiswa)
            );
            if (linkedAccount && normalizedPhone !== '-') {
              linkedAccount.phone = normalizedPhone;
              linkedAccount.updatedAt = now;
            }
          }
          student.updatedAt = now;
          updated++;
        }

        seenBatchNis.add(nis);
        if (nisn) seenBatchNisn.add(nisn);

        // Buat atau perbarui akun login siswa secara otomatis (tanpa duplikasi)
        if (rawPassword) {
          const defaultUsername = (loginMode === 'NISN' ? nisn : nis)
            .toLowerCase()
            .replace(/[^a-z0-9._-]/g, '');
          const targetUsername = rawUsername || defaultUsername || `siswa${r}`;
          const existingByUsername = db.users.find((u) => u.username.toLowerCase() === targetUsername);
          const linkedByStudent = db.users.find(
            (u) => u.role === 'SISWA' && u.studentIds.includes(student!.idSiswa)
          );

          if (existingByUsername && existingByUsername.role !== 'SISWA') {
            const reason = `Username "${targetUsername}" sudah dipakai akun Admin/Bendahara.`;
            failedCount++;
            errors.push({ row: rowNum, nis, reason });
            skipped.push(`Baris ${rowNum} (${nis}): ${reason}`);
            continue;
          }

          if (linkedByStudent) {
            linkedByStudent.passwordHash = hashPassword(rawPassword);
            linkedByStudent.passwordClaimed = true;
            if (
              !existingByUsername &&
              linkedByStudent.studentIds.length === 1 &&
              targetUsername
            ) {
              linkedByStudent.username = targetUsername;
            }
            linkedByStudent.updatedAt = now;
            accountsUpdated++;
            seenBatchPasswords.add(rawPassword);
            initialCredentials.push({
              nis: student.nis,
              nisn: student.nisn,
              namaSiswa: student.namaLengkap,
              kelas: kls.namaKelas,
              username: linkedByStudent.username,
              password: rawPassword,
              statusAkun: linkedByStudent.status,
            });
          } else if (existingByUsername) {
            if (!existingByUsername.studentIds.includes(student.idSiswa)) {
              existingByUsername.studentIds.push(student.idSiswa);
            }
            if (overwriteDuplicates || !isExistingStudent) {
              existingByUsername.passwordHash = hashPassword(rawPassword);
              existingByUsername.passwordClaimed = true;
              existingByUsername.updatedAt = now;
              accountsUpdated++;
              seenBatchPasswords.add(rawPassword);
              initialCredentials.push({
                nis: student.nis,
                nisn: student.nisn,
                namaSiswa: student.namaLengkap,
                kelas: kls.namaKelas,
                username: existingByUsername.username,
                password: rawPassword,
                statusAkun: existingByUsername.status,
              });
            }
          } else {
            db.users.push({
              idUser: generateId('USR'),
              username: targetUsername,
              nama: student.namaOrangTua && student.namaOrangTua !== '-' ? student.namaOrangTua : student.namaLengkap,
              passwordHash: hashPassword(rawPassword),
              role: 'SISWA',
              status: 'AKTIF',
              studentIds: [student.idSiswa],
              phone: student.noTelpOrangTua && student.noTelpOrangTua !== '-' ? student.noTelpOrangTua : undefined,
              createdAt: now,
              updatedAt: now,
              passwordClaimed: true,
            });
            accountsCreated++;
            seenBatchPasswords.add(rawPassword);
            initialCredentials.push({
              nis: student.nis,
              nisn: student.nisn,
              namaSiswa: student.namaLengkap,
              kelas: kls.namaKelas,
              username: targetUsername,
              password: rawPassword,
              statusAkun: 'AKTIF',
            });
          }
        }
      }

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'IMPORT_SISWA_CSV',
        modul: 'SISWA',
        targetId: 'BATCH',
        detail: `Import CSV selesai (mode login: ${loginMode}): ${imported} baru, ${updated} diperbarui, ${accountsCreated} akun dibuat, ${accountsUpdated} akun diperbarui, ${skippedCount} dilewati, ${failedCount} gagal.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({
        imported,
        updated,
        accountsCreated,
        accountsUpdated,
        failedCount,
        skippedCount,
        errors,
        skipped,
        loginMode,
        initialCredentials,
      });
    });
  });

  app.get('/api/classes', requireAuth, (_req, res) => {
    const db = loadDatabase();
    const students = enrichStudentsWithBalances(db);
    const enriched = db.kelas.map((k) => {
      const members = students.filter((s) => s.idKelas === k.idKelas);
      return {
        ...k,
        jumlahSiswa: members.length,
        saldoWajib: members.reduce((a, b) => a + b.saldoWajib, 0),
        saldoReguler: members.reduce((a, b) => a + b.saldoReguler, 0),
      };
    });
    res.json({ classes: enriched, tahunPelajaran: db.tahunPelajaran });
  });

  app.post('/api/classes', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const namaKelas = sanitizeText(req.body?.namaKelas, 40);
      const waliKelas = sanitizeText(req.body?.waliKelas, 100);
      const tingkat = sanitizeText(req.body?.tingkat, 10) || namaKelas.charAt(0);
      const tahunPelajaranId =
        sanitizeText(req.body?.tahunPelajaranId, 60) ||
        db.tahunPelajaran.find((t) => t.aktif)?.idTahunPelajaran ||
        'TP-2026-2027';

      if (!namaKelas) {
        res.status(400).json({ error: 'Nama kelas wajib diisi.' });
        return;
      }
      if (db.kelas.some((k) => k.namaKelas.toLowerCase() === namaKelas.toLowerCase())) {
        res.status(409).json({ error: `Kelas ${namaKelas} sudah ada.` });
        return;
      }
      const kelas = {
        idKelas: generateId('KLS'),
        namaKelas,
        waliKelas: waliKelas || '-',
        tahunPelajaranId,
        tingkat,
      };
      db.kelas.push(kelas);
      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'TAMBAH_KELAS',
        modul: 'KELAS',
        targetId: kelas.idKelas,
        detail: `Menambahkan kelas ${kelas.namaKelas} (Wali: ${kelas.waliKelas}).`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.status(201).json({ kelas });
    });
  });

  // =========================================================================
  // TRANSACTIONS (DEPOSIT, HISTORY, VOID/ADJUST)
  // =========================================================================
  app.get('/api/transactions', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    let list = [...db.transaksi];
    if (req.user!.role === 'SISWA') {
      list = list.filter((t) => req.user!.studentIds.includes(t.idSiswa));
    }

    const startDate = sanitizeText(req.query.startDate, 10);
    const endDate = sanitizeText(req.query.endDate, 10);
    const jenisTabungan = sanitizeText(req.query.jenisTabungan, 20);
    const jenisTransaksi = sanitizeText(req.query.jenisTransaksi, 20);
    const idKelas = sanitizeText(req.query.idKelas, 60);
    const idSiswa = sanitizeText(req.query.idSiswa, 60);
    const status = sanitizeText(req.query.status, 20);
    const q = sanitizeText(req.query.q, 100).toLowerCase();

    if (isValidDateKey(startDate)) list = list.filter((t) => t.tanggalKey >= startDate);
    if (isValidDateKey(endDate)) list = list.filter((t) => t.tanggalKey <= endDate);
    if (jenisTabungan && jenisTabungan !== 'ALL') list = list.filter((t) => t.jenisTabungan === jenisTabungan);
    if (jenisTransaksi && jenisTransaksi !== 'ALL') list = list.filter((t) => t.jenisTransaksi === jenisTransaksi);
    if (idKelas && idKelas !== 'ALL') list = list.filter((t) => t.idKelas === idKelas);
    if (idSiswa && idSiswa !== 'ALL') {
      if (!canAccessStudent(req.user!, idSiswa)) {
        res.status(403).json({ error: 'Tidak berwenang mengakses transaksi siswa ini.' });
        return;
      }
      list = list.filter((t) => t.idSiswa === idSiswa);
    }
    if (status && status !== 'ALL') list = list.filter((t) => t.status === status);
    if (q) {
      list = list.filter((t) =>
        `${t.noTransaksi} ${t.namaSiswa} ${t.nis} ${t.nisn} ${t.kelas} ${t.keterangan}`.toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1));
    const total = list.length;
    const rawPageSize = String(req.query.pageSize ?? '10').trim().toUpperCase();
    const showAll = rawPageSize === 'ALL';
    const pageSize = showAll ? Math.max(1, total) : Math.min(1000, Math.max(1, Number(rawPageSize) || 10));
    const totalPages = showAll ? 1 : Math.max(1, Math.ceil(total / pageSize));
    const page = showAll ? 1 : Math.min(totalPages, Math.max(1, Number(req.query.page) || 1));
    const items = showAll ? list : list.slice((page - 1) * pageSize, page * pageSize);

    res.json({ items, total, page, pageSize: showAll ? 'ALL' : pageSize, totalPages });
  });

  app.post('/api/transactions/deposit', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const idSiswa = sanitizeText(req.body?.idSiswa, 80);
      const jenisTabungan: SavingsType = req.body?.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER';
      const nominal = parsePositiveAmount(req.body?.nominal);
      const keterangan = sanitizeText(req.body?.keterangan, 250) || `Setoran tabungan ${jenisTabungan.toLowerCase()}`;
      const clientRequestId = sanitizeText(req.body?.clientRequestId, 120);

      if (!idSiswa || nominal === null) {
        res.status(400).json({ error: 'Siswa dan nominal setoran bulat positif wajib diisi.' });
        return;
      }

      // Duplicate submission protection
      if (clientRequestId) {
        const existing = db.transaksi.find((t) => t.clientRequestId === clientRequestId);
        if (existing) {
          const receipt = createReceiptRecord(db, existing, req.user!.nama);
          res.json({ transaksi: existing, struk: receipt, duplicatePrevented: true });
          return;
        }
      }

      const student = db.siswa.find((s) => s.idSiswa === idSiswa);
      if (!student) {
        res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
        return;
      }
      const kelas = db.kelas.find((k) => k.idKelas === student.idKelas);
      const now = new Date();
      const dateKey = formatJakartaDateKey(now);
      const saldoSebelum = getSavingsTypeBalance(db.transaksi, student.idSiswa, jenisTabungan);
      const saldoSesudah = saldoSebelum + nominal;

      const tx = {
        idTransaksi: generateId('TRX'),
        noTransaksi: nextTransactionNumber(db, dateKey),
        tanggal: now.toISOString(),
        tanggalKey: dateKey,
        idSiswa: student.idSiswa,
        nis: student.nis,
        nisn: student.nisn,
        namaSiswa: student.namaLengkap,
        idKelas: student.idKelas,
        kelas: kelas?.namaKelas ?? '-',
        jenisTransaksi: 'SETORAN' as const,
        jenisTabungan,
        nominal,
        saldoSebelum,
        saldoSesudah,
        keterangan,
        idPetugas: req.user!.idUser,
        namaPetugas: req.user!.nama,
        status: 'BERHASIL' as const,
        clientRequestId: clientRequestId || undefined,
      };

      db.transaksi.push(tx);
      const saldo = syncStudentSaldoCache(db, student.idSiswa);
      const struk = createReceiptRecord(db, tx, req.user!.nama);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'SETORAN_BERHASIL',
        modul: 'TRANSAKSI',
        targetId: tx.noTransaksi,
        detail: `Setoran ${jenisTabungan} ${student.namaLengkap} sebesar Rp ${nominal.toLocaleString('id-ID')}.`,
        status: 'BERHASIL',
      });

      saveDatabase(db);
      res.status(201).json({ transaksi: tx, saldo, struk });
    });
  });

  // Admin correction: Void/Cancel transaction (NEVER hard-deletes financial records!)
  app.post('/api/transactions/:idTransaksi/cancel', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const tx = db.transaksi.find((t) => t.idTransaksi === req.params.idTransaksi);
      const reason = sanitizeText(req.body?.reason, 250);
      if (!tx) {
        res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
        return;
      }
      if (tx.status === 'DIBATALKAN') {
        res.status(409).json({ error: 'Transaksi sudah dibatalkan sebelumnya.' });
        return;
      }
      if (!reason) {
        res.status(400).json({ error: 'Alasan pembatalan wajib dicantumkan untuk jejak audit.' });
        return;
      }

      // Check cancelling a deposit won't make balance negative
      if (tx.jenisTransaksi === 'SETORAN') {
        const curBal = getSavingsTypeBalance(db.transaksi, tx.idSiswa, tx.jenisTabungan);
        if (curBal - tx.nominal < 0) {
          res.status(400).json({
            error: 'Tidak dapat membatalkan setoran ini karena saldo saat ini tidak mencukupi (sebagian telah ditarik).',
          });
          return;
        }
      }

      tx.status = 'DIBATALKAN';
      tx.cancelledBy = req.user!.nama;
      tx.cancelledAt = new Date().toISOString();
      tx.cancelReason = reason;

      const saldo = syncStudentSaldoCache(db, tx.idSiswa);
      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'PEMBATALAN_TRANSAKSI',
        modul: 'TRANSAKSI',
        targetId: tx.noTransaksi,
        detail: `Membatalkan ${tx.noTransaksi} (${tx.jenisTransaksi} ${tx.jenisTabungan} Rp ${tx.nominal.toLocaleString('id-ID')}). Alasan: ${reason}`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ transaksi: tx, saldo });
    });
  });

  // Admin correction: Adjustment transaction (PENYESUAIAN)
  app.post('/api/transactions/adjustment', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const idSiswa = sanitizeText(req.body?.idSiswa, 80);
      const jenisTabungan: SavingsType = req.body?.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER';
      const nominal = parseSignedAmount(req.body?.nominal);
      const keterangan = sanitizeText(req.body?.keterangan, 250);
      const refTransaksiId = sanitizeText(req.body?.refTransaksiId, 80);

      if (!idSiswa || nominal === null || !keterangan) {
        res.status(400).json({ error: 'Siswa, nominal penyesuaian (+/-), dan alasan koreksi wajib diisi.' });
        return;
      }

      const student = db.siswa.find((s) => s.idSiswa === idSiswa);
      if (!student) {
        res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
        return;
      }
      const saldoSebelum = getSavingsTypeBalance(db.transaksi, idSiswa, jenisTabungan);
      const saldoSesudah = saldoSebelum + nominal;
      if (saldoSesudah < 0) {
        res.status(400).json({ error: 'Penyesuaian tidak boleh menghasilkan saldo negatif.' });
        return;
      }

      const kelas = db.kelas.find((k) => k.idKelas === student.idKelas);
      const now = new Date();
      const dateKey = formatJakartaDateKey(now);

      const tx = {
        idTransaksi: generateId('TRX'),
        noTransaksi: nextTransactionNumber(db, dateKey),
        tanggal: now.toISOString(),
        tanggalKey: dateKey,
        idSiswa: student.idSiswa,
        nis: student.nis,
        nisn: student.nisn,
        namaSiswa: student.namaLengkap,
        idKelas: student.idKelas,
        kelas: kelas?.namaKelas ?? '-',
        jenisTransaksi: 'PENYESUAIAN' as const,
        jenisTabungan,
        nominal,
        saldoSebelum,
        saldoSesudah,
        keterangan: `Koreksi: ${keterangan}`,
        idPetugas: req.user!.idUser,
        namaPetugas: req.user!.nama,
        status: 'BERHASIL' as const,
        refTransaksiId: refTransaksiId || undefined,
      };
      db.transaksi.push(tx);
      const saldo = syncStudentSaldoCache(db, student.idSiswa);
      const struk = createReceiptRecord(db, tx, req.user!.nama);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'PENYESUAIAN_SALDO',
        modul: 'TRANSAKSI',
        targetId: tx.noTransaksi,
        detail: `Penyesuaian ${jenisTabungan} ${student.namaLengkap} sebesar ${nominal > 0 ? '+' : ''}Rp ${nominal.toLocaleString('id-ID')}. Alasan: ${keterangan}`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.status(201).json({ transaksi: tx, saldo, struk });
    });
  });

  // =========================================================================
  // WITHDRAWALS (REQUEST -> ADMIN APPROVAL/REJECTION)
  // =========================================================================
  app.get('/api/withdrawals', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    let list = [...db.penarikan];
    if (req.user!.role === 'SISWA') {
      list = list.filter((w) => req.user!.studentIds.includes(w.idSiswa));
    }
    const status = sanitizeText(req.query.status, 30);
    if (status && status !== 'ALL') {
      list = list.filter((w) => w.status === status);
    }
    list.sort((a, b) => (a.tanggalPengajuan < b.tanggalPengajuan ? 1 : -1));
    res.json({ withdrawals: list });
  });

  app.post('/api/withdrawals', requireAuth, requireRoles('SISWA', 'ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const idSiswa = sanitizeText(req.body?.idSiswa, 80);
      const jenisTabungan: SavingsType = req.body?.jenisTabungan === 'WAJIB' ? 'WAJIB' : 'REGULER';
      const nominal = parsePositiveAmount(req.body?.nominal);
      const alasan = sanitizeText(req.body?.alasan, 250);
      const clientRequestId = sanitizeText(req.body?.clientRequestId, 120);

      if (!idSiswa || nominal === null || !alasan) {
        res.status(400).json({ error: 'Siswa, nominal penarikan, dan alasan wajib diisi.' });
        return;
      }
      if (!canAccessStudent(req.user!, idSiswa)) {
        res.status(403).json({ error: 'Anda tidak memiliki izin mengajukan penarikan untuk siswa ini.' });
        return;
      }

      if (clientRequestId) {
        const dup = db.penarikan.find((w) => w.clientRequestId === clientRequestId);
        if (dup) {
          res.json({ withdrawal: dup, duplicatePrevented: true });
          return;
        }
      }

      const student = db.siswa.find((s) => s.idSiswa === idSiswa);
      if (!student) {
        res.status(404).json({ error: 'Data siswa tidak ditemukan.' });
        return;
      }

      // Check available balance (does NOT deduct yet!)
      const available = getSavingsTypeBalance(db.transaksi, idSiswa, jenisTabungan);
      const pendingReserved = db.penarikan
        .filter((w) => w.idSiswa === idSiswa && w.jenisTabungan === jenisTabungan && w.status === 'MENUNGGU_PERSETUJUAN')
        .reduce((a, b) => a + b.nominal, 0);

      if (nominal > available) {
        res.status(400).json({
          error: `Nominal penarikan melebihi saldo ${jenisTabungan} tersedia (Rp ${available.toLocaleString('id-ID')}).`,
        });
        return;
      }
      if (nominal > available - pendingReserved) {
        res.status(400).json({
          error: `Terdapat pengajuan penarikan ${jenisTabungan} lain yang sedang menunggu persetujuan. Sisa saldo yang dapat diajukan: Rp ${(available - pendingReserved).toLocaleString('id-ID')}.`,
        });
        return;
      }

      const kelas = db.kelas.find((k) => k.idKelas === student.idKelas);
      const now = new Date();
      const dateKey = formatJakartaDateKey(now);
      const withdrawal = {
        idPenarikan: generateId('WDR'),
        noPengajuan: nextWithdrawalRequestNumber(db, dateKey),
        tanggalPengajuan: now.toISOString(),
        tanggalPengajuanKey: dateKey,
        idSiswa: student.idSiswa,
        nis: student.nis,
        namaSiswa: student.namaLengkap,
        kelas: kelas?.namaKelas ?? '-',
        jenisTabungan,
        nominal,
        alasan,
        status: 'MENUNGGU_PERSETUJUAN' as const,
        idPemohon: req.user!.idUser,
        namaPemohon: req.user!.nama,
        clientRequestId: clientRequestId || undefined,
      };
      db.penarikan.push(withdrawal);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'PENGAJUAN_PENARIKAN',
        modul: 'PENARIKAN',
        targetId: withdrawal.noPengajuan,
        detail: `Pengajuan penarikan ${jenisTabungan} ${student.namaLengkap} sebesar Rp ${nominal.toLocaleString('id-ID')}. Saldo belum berubah.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.status(201).json({ withdrawal });
    });
  });

  app.post('/api/withdrawals/:idPenarikan/approve', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const withdrawal = db.penarikan.find((w) => w.idPenarikan === req.params.idPenarikan);
      if (!withdrawal) {
        res.status(404).json({ error: 'Pengajuan penarikan tidak ditemukan.' });
        return;
      }
      if (withdrawal.status !== 'MENUNGGU_PERSETUJUAN') {
        res.status(409).json({ error: 'Pengajuan ini sudah diproses dan tidak dapat diproses ulang.' });
        return;
      }

      const saldoSebelum = getSavingsTypeBalance(db.transaksi, withdrawal.idSiswa, withdrawal.jenisTabungan);
      if (withdrawal.nominal > saldoSebelum) {
        res.status(400).json({
          error: `Saldo ${withdrawal.jenisTabungan} tidak mencukupi (tersedia Rp ${saldoSebelum.toLocaleString('id-ID')}).`,
        });
        return;
      }

      const student = db.siswa.find((s) => s.idSiswa === withdrawal.idSiswa);
      const now = new Date();
      const dateKey = formatJakartaDateKey(now);
      const catatanAdmin = sanitizeText(req.body?.catatanAdmin, 250) || 'Disetujui oleh Admin.';
      const saldoSesudah = saldoSebelum - withdrawal.nominal;

      const tx = {
        idTransaksi: generateId('TRX'),
        noTransaksi: nextTransactionNumber(db, dateKey),
        tanggal: now.toISOString(),
        tanggalKey: dateKey,
        idSiswa: withdrawal.idSiswa,
        nis: withdrawal.nis,
        nisn: student?.nisn ?? withdrawal.nis,
        namaSiswa: withdrawal.namaSiswa,
        idKelas: student?.idKelas ?? '',
        kelas: withdrawal.kelas,
        jenisTransaksi: 'PENARIKAN' as const,
        jenisTabungan: withdrawal.jenisTabungan,
        nominal: withdrawal.nominal,
        saldoSebelum,
        saldoSesudah,
        keterangan: `${withdrawal.alasan} (${catatanAdmin})`,
        idPetugas: req.user!.idUser,
        namaPetugas: req.user!.nama,
        status: 'BERHASIL' as const,
      };
      db.transaksi.push(tx);

      withdrawal.status = 'DISETUJUI';
      withdrawal.idAdmin = req.user!.idUser;
      withdrawal.namaAdmin = req.user!.nama;
      withdrawal.tanggalPersetujuan = now.toISOString();
      withdrawal.catatanAdmin = catatanAdmin;
      withdrawal.noTransaksi = tx.noTransaksi;
      withdrawal.idTransaksi = tx.idTransaksi;

      const saldo = syncStudentSaldoCache(db, withdrawal.idSiswa);
      const struk = createReceiptRecord(db, tx, req.user!.nama);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'PENARIKAN_DISETUJUI',
        modul: 'PENARIKAN',
        targetId: withdrawal.noPengajuan,
        detail: `Menyetujui penarikan ${withdrawal.namaSiswa} (${withdrawal.jenisTabungan}) Rp ${withdrawal.nominal.toLocaleString('id-ID')} -> No Bukti ${tx.noTransaksi}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ withdrawal, transaksi: tx, saldo, struk });
    });
  });

  app.post('/api/withdrawals/:idPenarikan/reject', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const withdrawal = db.penarikan.find((w) => w.idPenarikan === req.params.idPenarikan);
      const catatanAdmin = sanitizeText(req.body?.catatanAdmin, 250);
      if (!withdrawal) {
        res.status(404).json({ error: 'Pengajuan penarikan tidak ditemukan.' });
        return;
      }
      if (withdrawal.status !== 'MENUNGGU_PERSETUJUAN') {
        res.status(409).json({ error: 'Pengajuan ini sudah diproses dan tidak dapat diproses ulang.' });
        return;
      }
      if (!catatanAdmin) {
        res.status(400).json({ error: 'Alasan penolakan wajib diisi.' });
        return;
      }

      withdrawal.status = 'DITOLAK';
      withdrawal.idAdmin = req.user!.idUser;
      withdrawal.namaAdmin = req.user!.nama;
      withdrawal.tanggalPersetujuan = new Date().toISOString();
      withdrawal.catatanAdmin = catatanAdmin;

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'PENARIKAN_DITOLAK',
        modul: 'PENARIKAN',
        targetId: withdrawal.noPengajuan,
        detail: `Menolak penarikan ${withdrawal.namaSiswa} Rp ${withdrawal.nominal.toLocaleString('id-ID')}. Alasan: ${catatanAdmin}. Saldo tidak berubah.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ withdrawal });
    });
  });

  // =========================================================================
  // RECEIPTS (STRUK TRANSAKSI)
  // =========================================================================
  app.get('/api/receipts/:noTransaksi', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const tx = db.transaksi.find((t) => t.noTransaksi === req.params.noTransaksi);
    if (!tx) {
      res.status(404).json({ error: 'Transaksi untuk struk tidak ditemukan.' });
      return;
    }
    if (!canAccessStudent(req.user!, tx.idSiswa)) {
      res.status(403).json({ error: 'Anda tidak berhak membuka struk siswa ini.' });
      return;
    }
    const struk = createReceiptRecord(db, tx, req.user!.nama);
    saveDatabase(db);
    res.json({
      transaksi: tx,
      struk,
      sekolah: {
        namaSekolah: db.pengaturan.namaSekolah,
        npsn: db.pengaturan.npsn,
        alamatSekolah: db.pengaturan.alamatSekolah,
        kota: db.pengaturan.kota,
        noTelepon: db.pengaturan.noTelepon,
        logoUrl: db.pengaturan.logoUrl,
        footerStruk: db.pengaturan.footerStruk,
      },
    });
  });

  app.post('/api/receipts/:noTransaksi/printed', requireAuth, async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const tx = db.transaksi.find((t) => t.noTransaksi === req.params.noTransaksi);
      if (!tx || !canAccessStudent(req.user!, tx.idSiswa)) {
        res.status(404).json({ error: 'Struk tidak ditemukan atau akses ditolak.' });
        return;
      }
      const struk = createReceiptRecord(db, tx, req.user!.nama);
      struk.cetakKe += 1;
      saveDatabase(db);
      res.json({ struk });
    });
  });

  // =========================================================================
  // REPORTS (HARIAN, MINGGUAN, BULANAN, TAHUNAN, INDIVIDU) + CSV EXPORT
  // =========================================================================
  app.get('/api/reports', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const rawTipe = String(req.query.tipe || 'HARIAN').toUpperCase();
    const tipe = (['HARIAN', 'MINGGUAN', 'BULANAN', 'TAHUNAN', 'INDIVIDU'].includes(rawTipe)
      ? rawTipe
      : 'HARIAN') as 'HARIAN' | 'MINGGUAN' | 'BULANAN' | 'TAHUNAN' | 'INDIVIDU';

    let idSiswa = sanitizeText(req.query.idSiswa, 60) || 'ALL';
    if (req.user!.role === 'SISWA') {
      if (idSiswa === 'ALL' || !req.user!.studentIds.includes(idSiswa)) {
        idSiswa = req.user!.studentIds[0] ?? 'NONE';
      }
    }

    const report = generateReport(db, {
      tipe,
      tanggal: isValidDateKey(req.query.tanggal) ? req.query.tanggal : formatJakartaDateKey(),
      tanggalMulai: isValidDateKey(req.query.tanggalMulai) ? req.query.tanggalMulai : undefined,
      tanggalSelesai: isValidDateKey(req.query.tanggalSelesai) ? req.query.tanggalSelesai : undefined,
      bulan: req.query.bulan ? Math.min(12, Math.max(1, Number(req.query.bulan))) : undefined,
      tahun: req.query.tahun ? Number(req.query.tahun) : undefined,
      jenisTabungan:
        req.query.jenisTabungan === 'WAJIB' || req.query.jenisTabungan === 'REGULER'
          ? req.query.jenisTabungan
          : 'ALL',
      jenisTransaksi:
        req.query.jenisTransaksi === 'SETORAN' ||
        req.query.jenisTransaksi === 'PENARIKAN' ||
        req.query.jenisTransaksi === 'PENYESUAIAN'
          ? (req.query.jenisTransaksi as TransactionType)
          : 'ALL',
      idKelas: sanitizeText(req.query.idKelas, 60) || 'ALL',
      idSiswa,
      search: sanitizeText(req.query.search, 100),
    });

    res.json({ report });
  });

  app.get('/api/reports/passbook', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const validModes: PassbookReportMode[] = [
      'PER_SISWA',
      'SEMUA_SISWA',
      'PER_KELAS',
      'PERIODE',
      'REKAP_WAJIB',
      'REKAP_REGULER',
    ];
    const rawMode = String(req.query.mode || 'PER_SISWA').toUpperCase() as PassbookReportMode;
    let mode: PassbookReportMode = validModes.includes(rawMode) ? rawMode : 'PER_SISWA';

    let idSiswa = sanitizeText(req.query.idSiswa, 60) || 'ALL';
    const idKelas = sanitizeText(req.query.idKelas, 60) || 'ALL';
    let allowedStudentIds: string[] | undefined;

    if (req.user!.role === 'SISWA') {
      allowedStudentIds = [...req.user!.studentIds];
      // Parents/students can only view their own linked child passbook(s)
      if (mode !== 'PER_SISWA' && mode !== 'REKAP_WAJIB' && mode !== 'REKAP_REGULER') {
        mode = 'PER_SISWA';
      }
      if (idSiswa === 'ALL' || !allowedStudentIds.includes(idSiswa)) {
        idSiswa = allowedStudentIds[0] ?? 'NONE';
      }
    }

    const tanggalMulai = isValidDateKey(req.query.tanggalMulai) ? req.query.tanggalMulai : undefined;
    const tanggalSelesai = isValidDateKey(req.query.tanggalSelesai) ? req.query.tanggalSelesai : undefined;

    const passbook = generatePassbookReport(db, {
      mode,
      tanggalMulai,
      tanggalSelesai,
      idKelas: req.user!.role === 'SISWA' ? 'ALL' : idKelas,
      idSiswa,
      allowedStudentIds,
    });

    res.json({ passbook });
  });

  app.get('/api/reports/export-csv', requireAuth, requireRoles('ADMIN', 'BENDAHARA'), (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const rawTipe = String(req.query.tipe || 'HARIAN').toUpperCase();
    const tipe = (['HARIAN', 'MINGGUAN', 'BULANAN', 'TAHUNAN', 'INDIVIDU'].includes(rawTipe)
      ? rawTipe
      : 'HARIAN') as 'HARIAN' | 'MINGGUAN' | 'BULANAN' | 'TAHUNAN' | 'INDIVIDU';

    const report = generateReport(db, {
      tipe,
      tanggal: isValidDateKey(req.query.tanggal) ? req.query.tanggal : formatJakartaDateKey(),
      tanggalMulai: isValidDateKey(req.query.tanggalMulai) ? req.query.tanggalMulai : undefined,
      tanggalSelesai: isValidDateKey(req.query.tanggalSelesai) ? req.query.tanggalSelesai : undefined,
      bulan: req.query.bulan ? Math.min(12, Math.max(1, Number(req.query.bulan))) : undefined,
      tahun: req.query.tahun ? Number(req.query.tahun) : undefined,
      jenisTabungan:
        req.query.jenisTabungan === 'WAJIB' || req.query.jenisTabungan === 'REGULER'
          ? req.query.jenisTabungan
          : 'ALL',
      jenisTransaksi:
        req.query.jenisTransaksi === 'SETORAN' ||
        req.query.jenisTransaksi === 'PENARIKAN' ||
        req.query.jenisTransaksi === 'PENYESUAIAN'
          ? (req.query.jenisTransaksi as TransactionType)
          : 'ALL',
      idKelas: sanitizeText(req.query.idKelas, 60) || 'ALL',
      idSiswa: sanitizeText(req.query.idSiswa, 60) || 'ALL',
      search: sanitizeText(req.query.search, 100),
    });

    const headers = [
      'NO_TRANSAKSI',
      'TANGGAL',
      'NIS',
      'NAMA_SISWA',
      'KELAS',
      'JENIS_TRANSAKSI',
      'JENIS_TABUNGAN',
      'NOMINAL',
      'SALDO_SEBELUM',
      'SALDO_SESUDAH',
      'KETERANGAN',
      'PETUGAS',
      'STATUS',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...report.transaksi.map((tx) =>
        [
          tx.noTransaksi,
          tx.tanggalKey,
          tx.nis,
          tx.namaSiswa,
          tx.kelas,
          tx.jenisTransaksi,
          tx.jenisTabungan,
          tx.nominal,
          tx.saldoSebelum,
          tx.saldoSesudah,
          tx.keterangan,
          tx.namaPetugas,
          tx.status,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];

    const fileName = `LAPORAN_${tipe}_${report.tanggalMulai}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(`\uFEFF${lines.join('\r\n')}`);
  });

  // =========================================================================
  // ADMIN: USERS, SETTINGS, AUDIT LOG, HEALTH, TESTS, BACKUP, GAS PACKAGE
  // =========================================================================
  app.get('/api/users', requireAuth, requireRoles('ADMIN'), (_req, res) => {
    const db = loadDatabase();
    res.json({
      users: db.users.map(toSafeUser),
    });
  });

  app.post('/api/users', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const username = sanitizeText(req.body?.username, 50).toLowerCase().replace(/[^a-z0-9_.-]/g, '');
      const nama = sanitizeText(req.body?.nama, 120);
      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      const role: UserRole = ['ADMIN', 'BENDAHARA', 'SISWA'].includes(req.body?.role) ? req.body.role : 'SISWA';
      const studentIds = Array.isArray(req.body?.studentIds)
        ? req.body.studentIds.filter((id: unknown) => typeof id === 'string' && db.siswa.some((s) => s.idSiswa === id))
        : [];
      const phone = sanitizeText(req.body?.phone, 30);

      if (!username || !nama || password.length < 6) {
        res.status(400).json({ error: 'Username, nama lengkap, dan password (minimal 6 karakter) wajib diisi.' });
        return;
      }
      if (db.users.some((u) => u.username.toLowerCase() === username)) {
        res.status(409).json({ error: `Username "${username}" sudah digunakan.` });
        return;
      }
      if (role === 'SISWA' && matchesStaffPassword(db.users, password)) {
        res.status(400).json({
          error: 'Password orang tua/siswa tidak boleh sama dengan password Admin atau Bendahara.',
        });
        return;
      }
      if (
        role === 'BENDAHARA' &&
        db.users.some((u) => u.role === 'ADMIN' && u.passwordClaimed && verifyPassword(password, u.passwordHash))
      ) {
        res.status(400).json({ error: 'Password Bendahara tidak boleh sama dengan password Admin.' });
        return;
      }

      const now = new Date().toISOString();
      const user: UserRecord = {
        idUser: generateId('USR'),
        username,
        nama,
        passwordHash: hashPassword(password),
        role,
        status: 'AKTIF',
        studentIds: role === 'SISWA' ? studentIds : [],
        phone,
        createdAt: now,
        updatedAt: now,
        passwordClaimed: true,
      };
      db.users.push(user);
      if (role === 'SISWA') {
        db.orangTua.push({
          idOrangTua: generateId('OT'),
          idUser: user.idUser,
          nama,
          noTelepon: phone || '-',
          alamat: '-',
          studentIds,
        });
      }
      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'TAMBAH_PENGGUNA',
        modul: 'PENGGUNA',
        targetId: user.idUser,
        detail: `Membuat akun ${user.username} (${user.role})${role === 'SISWA' ? ` terhubung ke ${studentIds.length} siswa` : ''}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.status(201).json({ user: toSafeUser(user) });
    });
  });

  app.put('/api/users/:idUser', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const user = db.users.find((u) => u.idUser === req.params.idUser);
      if (!user) {
        res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
        return;
      }
      user.nama = sanitizeText(req.body?.nama, 120) || user.nama;
      if (req.body?.status === 'AKTIF' || req.body?.status === 'NONAKTIF') {
        if (user.idUser === req.user!.idUser && req.body.status === 'NONAKTIF') {
          res.status(400).json({ error: 'Tidak dapat menonaktifkan akun Admin yang sedang digunakan.' });
          return;
        }
        user.status = req.body.status;
      }
      if (req.body?.phone !== undefined) user.phone = sanitizeText(req.body.phone, 30);
      if (Array.isArray(req.body?.studentIds) && user.role === 'SISWA') {
        user.studentIds = req.body.studentIds.filter(
          (id: unknown) => typeof id === 'string' && db.siswa.some((s) => s.idSiswa === id)
        );
        const ot = db.orangTua.find((o) => o.idUser === user.idUser);
        if (ot) ot.studentIds = user.studentIds;
      }
      if (typeof req.body?.newPassword === 'string' && req.body.newPassword.trim().length > 0) {
        const nextPass = req.body.newPassword.trim();
        if (nextPass.length < 6) {
          res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
          return;
        }
        if (user.role === 'SISWA' && matchesStaffPassword(db.users, nextPass)) {
          res.status(400).json({
            error: 'Password orang tua/siswa tidak boleh sama dengan password Admin atau Bendahara.',
          });
          return;
        }
        if (
          user.role === 'BENDAHARA' &&
          db.users.some((u) => u.role === 'ADMIN' && u.passwordClaimed && verifyPassword(nextPass, u.passwordHash))
        ) {
          res.status(400).json({ error: 'Password Bendahara tidak boleh sama dengan password Admin.' });
          return;
        }
        user.passwordHash = hashPassword(nextPass);
        user.passwordClaimed = true;
      }
      user.updatedAt = new Date().toISOString();

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'UBAH_PENGGUNA',
        modul: 'PENGGUNA',
        targetId: user.idUser,
        detail: `Memperbarui akun ${user.username} (${user.status}).`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ user: toSafeUser(user) });
    });
  });

  app.get('/api/settings', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    res.json({
      pengaturan: req.user!.role === 'ADMIN'
        ? {
            ...db.pengaturan,
            tempatCetak: db.pengaturan.tempatCetak ?? db.pengaturan.kota,
            modeTanggalCetak: db.pengaturan.modeTanggalCetak ?? 'OTOMATIS',
            tanggalCetakManual: db.pengaturan.tanggalCetakManual ?? '',
            studentLoginMode: db.pengaturan.studentLoginMode ?? 'NIS',
            backgroundUrl: db.pengaturan.backgroundUrl ?? '/src/assets/images/login_campus_visual_1797693041244.jpg',
          }
        : {
            namaSekolah: db.pengaturan.namaSekolah,
            alamatSekolah: db.pengaturan.alamatSekolah,
            kota: db.pengaturan.kota,
            noTelepon: db.pengaturan.noTelepon,
            namaKepalaSekolah: db.pengaturan.namaKepalaSekolah,
            nipKepalaSekolah: db.pengaturan.nipKepalaSekolah,
            namaBendahara: db.pengaturan.namaBendahara,
            tempatCetak: db.pengaturan.tempatCetak ?? db.pengaturan.kota,
            modeTanggalCetak: db.pengaturan.modeTanggalCetak ?? 'OTOMATIS',
            tanggalCetakManual: db.pengaturan.tanggalCetakManual ?? '',
            studentLoginMode: db.pengaturan.studentLoginMode ?? 'NIS',
            logoUrl: db.pengaturan.logoUrl,
            backgroundUrl: db.pengaturan.backgroundUrl ?? '/src/assets/images/login_campus_visual_1797693041244.jpg',
            footerStruk: db.pengaturan.footerStruk,
            nominalWajibDefault: db.pengaturan.nominalWajibDefault,
            frekuensiWajib: db.pengaturan.frekuensiWajib,
            timezone: db.pengaturan.timezone,
          },
      jenisTabungan: db.jenisTabungan,
      tahunPelajaran: db.tahunPelajaran,
    });
  });

  app.put('/api/settings', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const body = req.body ?? {};
      if (body.namaSekolah !== undefined) db.pengaturan.namaSekolah = sanitizeText(body.namaSekolah, 140) || db.pengaturan.namaSekolah;
      if (body.npsn !== undefined) db.pengaturan.npsn = sanitizeText(body.npsn, 30);
      if (body.alamatSekolah !== undefined) db.pengaturan.alamatSekolah = sanitizeText(body.alamatSekolah, 200);
      if (body.kota !== undefined) db.pengaturan.kota = sanitizeText(body.kota, 80);
      if (body.noTelepon !== undefined) db.pengaturan.noTelepon = sanitizeText(body.noTelepon, 40);
      if (body.emailSekolah !== undefined) db.pengaturan.emailSekolah = sanitizeText(body.emailSekolah, 100);
      if (body.namaKepalaSekolah !== undefined) db.pengaturan.namaKepalaSekolah = sanitizeText(body.namaKepalaSekolah, 120);
      if (body.nipKepalaSekolah !== undefined) db.pengaturan.nipKepalaSekolah = sanitizeText(body.nipKepalaSekolah, 40);
      if (body.namaBendahara !== undefined) db.pengaturan.namaBendahara = sanitizeText(body.namaBendahara, 120);
      if (body.tempatCetak !== undefined) db.pengaturan.tempatCetak = sanitizeText(body.tempatCetak, 80);
      if (body.modeTanggalCetak !== undefined) {
        db.pengaturan.modeTanggalCetak = body.modeTanggalCetak === 'MANUAL' ? 'MANUAL' : 'OTOMATIS';
      }
      if (body.tanggalCetakManual !== undefined) {
        const rawTgl = typeof body.tanggalCetakManual === 'string' ? body.tanggalCetakManual.trim() : '';
        if (rawTgl && !isValidDateKey(rawTgl)) {
          res.status(400).json({ error: 'Format tanggal cetak manual harus YYYY-MM-DD.' });
          return;
        }
        db.pengaturan.tanggalCetakManual = rawTgl;
      }
      if (body.footerStruk !== undefined) db.pengaturan.footerStruk = sanitizeText(body.footerStruk, 160);
      if (body.logoUrl !== undefined) {
        if (!isSafeImageSrc(body.logoUrl)) {
          res.status(400).json({ error: 'Format logo sekolah tidak valid. Gunakan PNG, JPG, WEBP (maks. 2 MB) atau URL HTTPS.' });
          return;
        }
        db.pengaturan.logoUrl = body.logoUrl.trim() || '/src/assets/images/school_crest_logo_1797693042883.jpg';
      }
      if (body.backgroundUrl !== undefined) {
        if (!isSafeImageSrc(body.backgroundUrl)) {
          res.status(400).json({ error: 'Format gambar background tidak valid. Gunakan PNG, JPG, WEBP (maks. 2 MB) atau URL HTTPS.' });
          return;
        }
        db.pengaturan.backgroundUrl = body.backgroundUrl.trim();
      }
      if (body.spreadsheetId !== undefined) db.pengaturan.spreadsheetId = sanitizeText(body.spreadsheetId, 120);
      if (body.driveRootFolderId !== undefined) db.pengaturan.driveRootFolderId = sanitizeText(body.driveRootFolderId, 120);
      if (body.gasWebAppUrl !== undefined) {
        const url = sanitizeText(body.gasWebAppUrl, 300);
        if (url && !isAllowedGasUrl(url)) {
          res.status(400).json({ error: 'URL Google Apps Script harus berformat https://script.google.com/macros/s/...' });
          return;
        }
        db.pengaturan.gasWebAppUrl = url;
      }

      if (body.nominalWajibDefault !== undefined) {
        const nom = parsePositiveAmount(body.nominalWajibDefault);
        if (nom !== null) {
          db.pengaturan.nominalWajibDefault = nom;
          const wajib = db.jenisTabungan.find((j) => j.kode === 'WAJIB');
          if (wajib) wajib.nominalWajib = nom;
        }
      }
      if (['HARIAN', 'MINGGUAN', 'BULANAN'].includes(body.frekuensiWajib)) {
        db.pengaturan.frekuensiWajib = body.frekuensiWajib as WajibFrequency;
        const wajib = db.jenisTabungan.find((j) => j.kode === 'WAJIB');
        if (wajib) wajib.frekuensi = body.frekuensiWajib as WajibFrequency;
      }
      if (body.studentLoginMode === 'NIS' || body.studentLoginMode === 'NISN') {
        db.pengaturan.studentLoginMode = body.studentLoginMode;
      }

      if (Array.isArray(body.jenisTabungan)) {
        for (const item of body.jenisTabungan) {
          const found = db.jenisTabungan.find((j) => j.kode === item.kode);
          if (found) {
            if (item.nama) found.nama = sanitizeText(item.nama, 80);
            if (item.deskripsi) found.deskripsi = sanitizeText(item.deskripsi, 200);
            if (typeof item.aktif === 'boolean') found.aktif = item.aktif;
          }
        }
      }

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'UBAH_PENGATURAN',
        modul: 'PENGATURAN',
        targetId: 'PENGATURAN',
        detail: `Memperbarui identitas sekolah dan ketentuan tabungan wajib (${db.pengaturan.frekuensiWajib} Rp ${db.pengaturan.nominalWajibDefault.toLocaleString('id-ID')}).`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ pengaturan: db.pengaturan, jenisTabungan: db.jenisTabungan });
    });
  });

  app.get('/api/audit-logs', requireAuth, requireRoles('ADMIN'), (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const modul = sanitizeText(req.query.modul, 40);
    const q = sanitizeText(req.query.q, 100).toLowerCase();
    let logs = [...db.auditLog];
    if (modul && modul !== 'ALL') logs = logs.filter((l) => l.modul === modul);
    if (q) {
      logs = logs.filter((l) =>
        `${l.username} ${l.aksi} ${l.modul} ${l.targetId} ${l.detail}`.toLowerCase().includes(q)
      );
    }
    res.json({ logs: logs.slice(0, 5000), total: logs.length });
  });

  app.get('/api/system/health', requireAuth, requireRoles('ADMIN'), (_req, res) => {
    const db = loadDatabase();
    const integrity = verifyLedgerIntegrity(db);
    const fileStats = fs.existsSync(getDatabaseFilePath()) ? fs.statSync(getDatabaseFilePath()) : null;
    res.json({
      databaseConnected: true,
      timezone: db.pengaturan.timezone,
      serverTimeWib: formatJakartaDateKey(),
      version: db.version,
      storageBytes: fileStats?.size ?? 0,
      tables: [
        { name: 'USERS', rows: db.users.length },
        { name: 'SISWA', rows: db.siswa.length },
        { name: 'ORANG_TUA', rows: db.orangTua.length },
        { name: 'KELAS', rows: db.kelas.length },
        { name: 'TAHUN_PELAJARAN', rows: db.tahunPelajaran.length },
        { name: 'JENIS_TABUNGAN', rows: db.jenisTabungan.length },
        { name: 'TRANSAKSI', rows: db.transaksi.length },
        { name: 'PENARIKAN', rows: db.penarikan.length },
        { name: 'SALDO', rows: db.saldo.length },
        { name: 'PENGATURAN', rows: 1 },
        { name: 'STRUK', rows: db.struk.length },
        { name: 'AUDIT_LOG', rows: db.auditLog.length },
      ],
      integrity,
      driveFolderMap: db.pengaturan.driveFolderMap,
    });
  });

  app.post('/api/system/rebuild-saldo', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const caches = rebuildAllSaldoCache(db);
      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'SINKRONISASI_SALDO',
        modul: 'DATABASE',
        targetId: 'SALDO',
        detail: `Menyinkronkan ulang cache saldo ${caches.length} siswa dari buku besar transaksi.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({ ok: true, checkedStudents: caches.length, integrity: verifyLedgerIntegrity(db) });
    });
  });

  app.post('/api/system/run-tests', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    const result = runAllSystemTests();
    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'PENGUJIAN_SISTEM',
        modul: 'DATABASE',
        targetId: 'TEST_SUITE_26',
        detail: `Menjalankan ${result.total} skenario pengujian: ${result.passed} lulus, ${result.failed} gagal.`,
        status: result.failed === 0 ? 'BERHASIL' : 'GAGAL',
      });
      saveDatabase(db);
    });
    res.json(result);
  });

  app.get('/api/system/backup', requireAuth, requireRoles('ADMIN'), (req: AuthedRequest, res) => {
    const db = loadDatabase();
    // Strip password hashes from downloadable JSON backup? Keep metadata clear & safe
    const safeBackup = {
      ...db,
      users: db.users.map((u) => ({ ...u, passwordHash: '[REDACTED_FOR_EXPORT]' })),
      exportedAt: new Date().toISOString(),
    };
    const fileName = `SITAB_BACKUP_${formatJakartaDateKey()}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(JSON.stringify(safeBackup, null, 2));
  });

  // Selective Database Reset protected by Admin password confirmation
  app.post('/api/system/reset-database', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    const adminPassword = typeof req.body?.adminPassword === 'string' ? req.body.adminPassword : '';
    const requestedTables = Array.isArray(req.body?.tables) ? req.body.tables : [];

    const allowedTargets = new Set([
      'TRANSAKSI',
      'PENARIKAN',
      'STRUK',
      'SALDO',
      'SISWA',
      'ORANG_TUA',
      'KELAS',
      'USERS_NON_ADMIN',
      'AUDIT_LOG',
    ]);
    const tables = requestedTables.filter((t: unknown): t is string => typeof t === 'string' && allowedTargets.has(t));

    if (tables.length === 0) {
      res.status(400).json({ error: 'Pilih minimal satu tabel database untuk direset.' });
      return;
    }
    if (!adminPassword) {
      res.status(400).json({ error: 'Password Admin wajib dimasukkan untuk konfirmasi reset database.' });
      return;
    }

    await ledgerLock.runExclusive(() => {
      const db = loadDatabase();
      const admin = db.users.find((u) => u.idUser === req.user!.idUser);
      const envAdminPass = process.env.SITAB_ADMIN_PASSWORD?.trim();
      const isPasswordValid =
        envAdminPass && envAdminPass.length >= 6
          ? adminPassword === envAdminPass
          : Boolean(admin && admin.passwordClaimed && verifyPassword(adminPassword, admin.passwordHash));

      if (!isPasswordValid) {
        appendAuditLog(db, {
          idUser: req.user!.idUser,
          username: req.user!.username,
          role: req.user!.role,
          aksi: 'RESET_DATABASE_GAGAL',
          modul: 'DATABASE',
          targetId: tables.join(', '),
          detail: 'Konfirmasi password Admin tidak sesuai saat mencoba reset database.',
          status: 'DITOLAK',
        });
        saveDatabase(db);
        res.status(403).json({ error: 'Password Admin tidak sesuai. Reset database dibatalkan.' });
        return;
      }

      const cleared: string[] = [];
      const set = new Set(tables);

      if (set.has('TRANSAKSI')) {
        cleared.push(`TRANSAKSI (${db.transaksi.length})`);
        db.transaksi = [];
      }
      if (set.has('PENARIKAN')) {
        cleared.push(`PENARIKAN (${db.penarikan.length})`);
        db.penarikan = [];
      }
      if (set.has('STRUK')) {
        cleared.push(`STRUK (${db.struk.length})`);
        db.struk = [];
      }
      if (set.has('SISWA')) {
        cleared.push(`SISWA (${db.siswa.length})`);
        db.siswa = [];
        // Bersihkan tautan studentIds pada akun orang tua agar tidak menggantung
        for (const u of db.users) {
          if (u.role === 'SISWA') u.studentIds = [];
        }
        for (const ot of db.orangTua) {
          ot.studentIds = [];
        }
      }
      if (set.has('ORANG_TUA')) {
        cleared.push(`ORANG_TUA (${db.orangTua.length})`);
        db.orangTua = [];
      }
      if (set.has('KELAS')) {
        cleared.push(`KELAS (${db.kelas.length})`);
        db.kelas = [];
      }
      if (set.has('USERS_NON_ADMIN')) {
        const before = db.users.length;
        db.users = db.users.filter((u) => u.role === 'ADMIN' || u.idUser === req.user!.idUser);
        cleared.push(`USERS_NON_ADMIN (${before - db.users.length})`);
      }
      if (set.has('SALDO')) {
        cleared.push(`SALDO (${db.saldo.length})`);
        db.saldo = [];
      }
      if (set.has('AUDIT_LOG')) {
        cleared.push(`AUDIT_LOG (${db.auditLog.length})`);
        db.auditLog = [];
      }

      // Sinkronkan kembali cache saldo terhadap buku besar tersisa
      rebuildAllSaldoCache(db);

      appendAuditLog(db, {
        idUser: req.user!.idUser,
        username: req.user!.username,
        role: req.user!.role,
        aksi: 'RESET_DATABASE',
        modul: 'DATABASE',
        targetId: tables.join(', '),
        detail: `Reset database berhasil dikonfirmasi Admin. Dihapus: ${cleared.join(', ')}.`,
        status: 'BERHASIL',
      });
      saveDatabase(db);
      res.json({
        ok: true,
        cleared,
        message: `Reset database berhasil: ${cleared.join(', ')} telah dikosongkan.`,
      });
    });
  });

  // Google Apps Script Package browser (bundled into 2 ready-to-deploy files: Code.gs & Index.html)
  app.get('/api/gas/files', requireAuth, requireRoles('ADMIN'), (_req, res) => {
    const gasDir = getGasDirectory();
    if (!fs.existsSync(gasDir)) {
      res.json({ files: [], guide: null });
      return;
    }

    const readGasFile = (name: string): string => {
      const full = path.resolve(gasDir, name);
      if (!full.startsWith(gasDir + path.sep) || !fs.existsSync(full)) return '';
      return fs.readFileSync(full, 'utf8');
    };

    const gsOrder = [
      'Code.gs',
      'Auth.gs',
      'Database.gs',
      'Transaction.gs',
      'Withdrawal.gs',
      'Receipt.gs',
      'Report.gs',
      'Drive.gs',
      'SPP.gs',
      'Admin.gs',
    ];
    const dirEntries = fs.readdirSync(gasDir).filter((name) => !name.startsWith('.'));
    const allGsNames = dirEntries
      .filter((name) => name.endsWith('.gs'))
      .sort((a, b) => {
        const ia = gsOrder.indexOf(a);
        const ib = gsOrder.indexOf(b);
        if (ia === -1 && ib === -1) return a.localeCompare(b);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });

    const headerBanner = [
      '/**',
      ' * ==========================================================================',
      ' * SITAB — Sistem Informasi Tabungan Siswa (Bundel Google Apps Script 2 File)',
      ' * File: Code.gs (Gabungan seluruh modul backend .gs)',
      ' * Zona Waktu: Asia/Jakarta',
      ' * Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k',
      ' * ==========================================================================',
      ' */',
      '',
    ].join('\n');

    const bundledCodeGs =
      headerBanner +
      allGsNames
        .map((name) => {
          const content = readGasFile(name).trimEnd();
          return [
            `// --------------------------------------------------------------------------`,
            `// BAGIAN: ${name}`,
            `// --------------------------------------------------------------------------`,
            content,
          ].join('\n');
        })
        .join('\n\n');

    const rawIndexHtml = readGasFile('Index.html');
    const rawCss = readGasFile('CSS.html').trim();
    const rawJs = readGasFile('JavaScript.html').trim();

    let bundledIndexHtml = rawIndexHtml
      .replace(/<\?!=\s*include\(['"]CSS['"]\);\s*\?>/, () => rawCss)
      .replace(/<\?!=\s*include\(['"]JavaScript['"]\);\s*\?>/, () => rawJs);

    // Ensure bundled Index.html cleanly carries the copyright footer notice in comment if not present
    if (bundledIndexHtml && !bundledIndexHtml.includes('DiengMediaSby')) {
      bundledIndexHtml = bundledIndexHtml.replace(
        /<\/body>/i,
        () =>
          `  <footer class="text-center text-muted small py-3 border-top mt-4">Hak Cipta © 2026 DiengMediaSby | Developed by masbro15h4k</footer>\n</body>`
      );
    }

    const makeEntry = (name: string, content: string) => ({
      name,
      size: Buffer.byteLength(content, 'utf8'),
      lines: content ? content.split('\n').length : 0,
      content,
    });

    const files = [
      makeEntry('Code.gs', bundledCodeGs),
      makeEntry('Index.html', bundledIndexHtml),
    ];

    const guideDocs = ['KONFIGURASI.md', 'DEPLOYMENT.md']
      .map((name) => {
        const content = readGasFile(name);
        return content ? { name, content } : null;
      })
      .filter(Boolean);

    res.json({
      files,
      guide: {
        includedModules: allGsNames.length,
        docs: guideDocs,
      },
    });
  });

  // Optional SSRF-safe live ping to a deployed Google Apps Script Web App
  app.post('/api/gas/test-connection', requireAuth, requireRoles('ADMIN'), async (req: AuthedRequest, res) => {
    const url = sanitizeText(req.body?.gasWebAppUrl, 300);
    if (!isAllowedGasUrl(url)) {
      res.status(400).json({
        error: 'URL tidak diizinkan. Gunakan URL resmi https://script.google.com/macros/s/<ID>/exec',
      });
      return;
    }
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const pingUrl = `${url}${url.includes('?') ? '&' : '?'}action=ping`;
      const response = await fetch(pingUrl, { method: 'GET', signal: controller.signal });
      clearTimeout(timeout);
      const text = await response.text();
      res.json({
        reachable: response.ok,
        status: response.status,
        preview: text.slice(0, 300),
      });
    } catch (err) {
      res.status(502).json({
        reachable: false,
        error: err instanceof Error ? err.message : 'Gagal menghubungi Web App GAS.',
      });
    }
  });

  // Register modular Pembayaran SPP routes (strictly separated from savings ledger)
  registerSppRoutes(app, { requireAuth, requireRoles, canAccessStudent });
  // Register modular WhatsApp reporting & protected PDF share routes
  registerWhatsappRoutes(app, { requireAuth, requireRoles });

  // Serve generated assets and Vite / static dist
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
        return;
      }
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SITAB Server berjalan di http://localhost:${PORT} (Asia/Jakarta)`);
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server SITAB:', err);
  process.exit(1);
});
