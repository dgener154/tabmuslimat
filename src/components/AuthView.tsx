import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BarChart3,
  Calendar,
  CloudUpload,
  Eye,
  EyeOff,
  GraduationCap,
  HelpCircle,
  Info,
  Lock,
  Loader2,
  LogIn,
  ShieldCheck,
  User,
  UserCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { SafeUser, UserRole } from '../../shared/types.ts';
import { apiFetch, setSessionToken } from '../lib/api.ts';
import { CopyrightFooter } from './CopyrightFooter.tsx';

interface AuthViewProps {
  setupRequired: boolean;
  schoolName: string;
  schoolCity: string;
  logoUrl: string;
  backgroundUrl: string;
  studentLoginMode?: 'NIS' | 'NISN';
  appVersion?: string;
  onAuthenticated: (token: string, user: SafeUser) => void;
}

const REMEMBER_USERNAME_KEY = 'sitab_remember_username';

const ROLE_OPTIONS: Array<{ value: UserRole; label: string; icon: typeof User }> = [
  { value: 'ADMIN', label: 'Admin', icon: UserCheck },
  { value: 'BENDAHARA', label: 'Bendahara', icon: Users },
  { value: 'SISWA', label: 'Siswa / Orang Tua', icon: GraduationCap },
];

function readRememberedUsername(): string {
  try {
    return window.localStorage.getItem(REMEMBER_USERNAME_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveRememberedUsername(username: string, remember: boolean): void {
  try {
    if (remember && username.trim()) {
      window.localStorage.setItem(REMEMBER_USERNAME_KEY, username.trim());
    } else {
      window.localStorage.removeItem(REMEMBER_USERNAME_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

function getJakartaDateStrings(): { dateLabel: string; year: string } {
  const now = new Date();
  const dateLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
  const year = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
  }).format(now);
  return { dateLabel, year };
}

const SITAB_LOGO_URL = '/assets/aistudio/Logo_Sitab_099ff941.png';

export function AuthView({
  setupRequired,
  schoolName,
  schoolCity,
  logoUrl,
  backgroundUrl,
  studentLoginMode = 'NIS',
  appVersion = '1.0',
  onAuthenticated,
}: AuthViewProps) {
  const [selectedRole, setSelectedRole] = useState<UserRole>('ADMIN');
  const [username, setUsername] = useState<string>(() => readRememberedUsername());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState<boolean>(() => Boolean(readRememberedUsername()));
  const [forgotOpen, setForgotOpen] = useState(false);
  const [bgFailed, setBgFailed] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  // First-run setup states (strictly preserved with distinct per-role/per-parent passwords)
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [bendaharaPassword, setBendaharaPassword] = useState('');
  const [orangtuaPassword, setOrangtuaPassword] = useState('');
  const [bagasPassword, setBagasPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const { dateLabel, year } = getJakartaDateStrings();
  const hasBgImage = Boolean(backgroundUrl && backgroundUrl.trim() && !bgFailed);

  const handleSetup = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (setupPassword.length < 6) {
      setError('Password Admin minimal 6 karakter.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setError('Konfirmasi password Admin tidak cocok.');
      return;
    }
    const used = new Set<string>([setupPassword]);
    if (bendaharaPassword.trim()) {
      if (bendaharaPassword.trim().length < 6) {
        setError('Password Bendahara minimal 6 karakter.');
        return;
      }
      if (used.has(bendaharaPassword.trim())) {
        setError('Password Bendahara harus berbeda dari password Admin.');
        return;
      }
      used.add(bendaharaPassword.trim());
    }
    for (const [uname, val] of [
      ['orangtua', orangtuaPassword.trim()],
      ['bagas', bagasPassword.trim()],
    ] as const) {
      if (val) {
        if (val.length < 6) {
          setError(`Password akun orang tua "${uname}" minimal 6 karakter.`);
          return;
        }
        if (used.has(val)) {
          setError(`Password akun orang tua "${uname}" harus berbeda dari Admin, Bendahara, dan orang tua lainnya.`);
          return;
        }
        used.add(val);
      }
    }

    setSubmitting(true);
    try {
      const parentPasswords: Record<string, string> = {};
      if (orangtuaPassword.trim()) parentPasswords.orangtua = orangtuaPassword.trim();
      if (bagasPassword.trim()) parentPasswords.bagas = bagasPassword.trim();

      const res = await apiFetch<{ token: string; user: SafeUser }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({
          adminPassword: setupPassword,
          bendaharaPassword: bendaharaPassword.trim(),
          parentPasswords,
        }),
      });
      setSessionToken(res.token);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan awal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: SafeUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password,
          expectedRole: selectedRole,
        }),
      });
      saveRememberedUsername(username, rememberMe);
      setSessionToken(res.token);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke sistem. Silakan coba kembali.');
    } finally {
      setSubmitting(false);
    }
  };

  const features = [
    { icon: ShieldCheck, title: 'Aman &', sub: 'Terpercaya' },
    { icon: Zap, title: 'Transaksi', sub: 'Real-Time' },
    { icon: BarChart3, title: 'Laporan', sub: 'Lengkap' },
    { icon: CloudUpload, title: 'Terintegrasi', sub: 'Google Drive' },
  ];

  const schoolDisplayWithCity = schoolCity ? `${schoolName} ${schoolCity}` : schoolName;

  return (
    <div
      className={`min-h-screen w-full flex flex-col relative overflow-x-hidden ${
        hasBgImage ? 'bg-[#123B75]' : 'bg-gradient-to-br from-[#123B75] via-[#1552A5] to-[#1769E8]'
      }`}
    >
      {/* Full-Screen Background Layer behind BOTH Left Info Panel & Right Login Card */}
      {hasBgImage ? (
        <>
          <img
            src={backgroundUrl}
            alt={`Gedung ${schoolName}`}
            referrerPolicy="no-referrer"
            onError={() => setBgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none"
          />
          {/* Balanced gradient overlay so navy headline on the left & login card on the right stay crisp over full-bleed photo */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'linear-gradient(180deg, rgba(214,235,255,0.88) 0%, rgba(226,241,255,0.62) 38%, rgba(18,59,117,0.28) 68%, rgba(18,59,117,0.62) 100%)',
            }}
          />
        </>
      ) : (
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-[#1769E8]/35 blur-3xl" />
          <div className="absolute bottom-0 right-0 w-[420px] h-[420px] rounded-full bg-[#F5B82E]/15 blur-3xl" />
          <div
            className="absolute inset-0 opacity-[0.07]"
            style={{
              backgroundImage:
                'radial-gradient(circle at 1px 1px, #ffffff 1px, transparent 0)',
              backgroundSize: '28px 28px',
            }}
          />
        </div>
      )}

      {/* Main Split-Screen Container */}
      <div className="relative z-10 flex-1 flex flex-col lg:grid lg:grid-cols-12 min-h-[calc(100vh-48px)]">
        {/* LEFT PANEL: Branding, Tagline & Features */}
        <section className="relative z-10 lg:col-span-7 flex flex-col justify-between bg-transparent">

          {/* Left Panel Foreground Content */}
          <div className="relative z-10 flex flex-col justify-between h-full px-5 pt-6 pb-8 sm:px-8 sm:pt-8 lg:pl-10 lg:pr-6 xl:pl-14 xl:pr-8 lg:py-10">
            {/* Top School Identity */}
            <header className="flex items-center gap-3.5 sm:gap-4">
              <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-2xl bg-white shadow-md border border-blue-100 p-1.5 flex items-center justify-center shrink-0">
                {!logoFailed && logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={`Logo ${schoolName}`}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoFailed(true)}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <GraduationCap className="w-8 h-8 text-[#123B75]" />
                )}
              </div>
              <div
                className={`h-9 sm:h-11 w-px ${hasBgImage ? 'bg-[#123B75]/35' : 'bg-white/30'}`}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p
                  className={`text-base sm:text-xl font-bold tracking-tight truncate ${
                    hasBgImage ? 'text-[#123B75]' : 'text-white'
                  }`}
                >
                  {schoolName}
                </p>
                <p
                  className={`text-[11px] sm:text-xs italic font-medium mt-0.5 truncate ${
                    hasBgImage ? 'text-[#123B75]/80' : 'text-blue-100'
                  }`}
                >
                  Berprestasi, Cerdas, dan Berakhlaqul Karimah
                </p>
              </div>
            </header>

            {/* Center SITAB Hero Lockup (Logo + Tagline in 1 Row) */}
            <div className="my-6 sm:my-10 lg:my-auto flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-5 xl:gap-7 lg:py-6">
              <h1 className="sr-only">SITAB — Sistem Informasi Tabungan Siswa</h1>
              <div
                className={`inline-flex items-center justify-center shrink-0 ${
                  hasBgImage ? '' : 'bg-white/95 rounded-3xl px-5 py-3 shadow-[0_18px_45px_rgba(11,35,71,0.3)]'
                }`}
              >
                <img
                  src={SITAB_LOGO_URL}
                  alt="SITAB — Tabungan Siswa Digital"
                  className={`w-56 sm:w-60 md:w-64 lg:w-[270px] xl:w-[320px] h-auto object-contain select-none ${
                    hasBgImage ? 'drop-shadow-[0_3px_16px_rgba(255,255,255,0.95)]' : ''
                  }`}
                />
              </div>

              <span
                className={`hidden sm:block h-20 lg:h-24 w-1 rounded-full shrink-0 ${
                  hasBgImage ? 'bg-[#F5B82E] shadow-[0_0_10px_rgba(255,255,255,0.8)]' : 'bg-[#F5B82E]'
                }`}
                aria-hidden="true"
              />

              <div className="max-w-xs sm:max-w-[260px] lg:max-w-[290px] xl:max-w-[330px] text-center sm:text-left">
                <p
                  className={`text-base sm:text-lg lg:text-xl xl:text-[22px] font-bold italic leading-snug ${
                    hasBgImage
                      ? 'text-[#0F2F5E] drop-shadow-[0_1px_10px_rgba(255,255,255,0.95)]'
                      : 'text-white'
                  }`}
                >
                  &ldquo;Menabung Hari Ini, Untuk Masa Depan yang Lebih Baik&rdquo;
                </p>
                {/* Gold Swoosh Underline */}
                <svg
                  viewBox="0 0 260 16"
                  fill="none"
                  className="w-40 sm:w-48 h-3.5 mt-2 mx-auto sm:mx-0"
                  aria-hidden="true"
                >
                  <path
                    d="M4 12C68 3 166 2 256 7"
                    stroke="#F5B82E"
                    strokeWidth="4.5"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
            </div>

            {/* Bottom 4 Separate Interactive Feature Cards (2x2 on mobile, 4-column on tablet/desktop) */}
            <div className="mt-2 sm:mt-4 lg:mt-0 mb-2 sm:mb-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-3.5">
                {features.map((feat) => {
                  const Icon = feat.icon;
                  return (
                    <div
                      key={feat.title}
                      tabIndex={0}
                      className="group relative flex flex-col items-center justify-center text-center px-3 py-3.5 sm:py-4 gap-2 bg-white/90 hover:bg-white backdrop-blur-md border border-white/85 hover:border-[#F5B82E] rounded-2xl shadow-[0_10px_24px_rgba(18,59,117,0.16)] hover:shadow-[0_18px_36px_rgba(18,59,117,0.3)] transition-all duration-300 ease-out hover:-translate-y-2 hover:scale-[1.03] active:translate-y-0 active:scale-[0.98] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#F5B82E]"
                    >
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#1769E8]/15 to-[#123B75]/10 group-hover:from-[#1769E8] group-hover:to-[#123B75] flex items-center justify-center text-[#1769E8] group-hover:text-white shadow-sm transition-all duration-300 ease-out group-hover:scale-110 group-hover:-rotate-3">
                        <Icon className="w-5 h-5" strokeWidth={2.2} />
                      </div>
                      <div className="text-[11px] sm:text-xs font-semibold text-[#123B75] group-hover:text-[#0B2347] leading-tight transition-colors duration-300">
                        <div>{feat.title}</div>
                        <div>{feat.sub}</div>
                      </div>
                      <span
                        className="absolute bottom-0 left-1/2 -translate-x-1/2 h-1 w-0 group-hover:w-10 rounded-full bg-[#F5B82E] transition-all duration-300 ease-out"
                        aria-hidden="true"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

        </section>

        {/* RIGHT PANEL: Elevated Login Card floating directly over full-screen background */}
        <section className="relative z-10 lg:col-span-5 flex items-center justify-center px-4 pt-2 pb-16 sm:px-8 sm:pt-4 sm:pb-20 lg:px-8 xl:px-12 lg:py-10 bg-transparent">
          <div className="relative z-10 w-full max-w-[440px] bg-white/95 backdrop-blur-md rounded-3xl border border-white/80 shadow-[0_24px_60px_rgba(11,35,71,0.3)] p-6 sm:p-8 lg:p-9">
            {/* Centered School Logo, Bold SITAB Text & School Name */}
            <div className="flex flex-col items-center text-center mb-6">
              <div className="w-20 h-20 rounded-2xl bg-white border border-blue-50 shadow-sm p-1.5 flex items-center justify-center mb-3">
                {!logoFailed && logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={`Logo ${schoolName}`}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoFailed(true)}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <GraduationCap className="w-10 h-10 text-[#123B75]" />
                )}
              </div>
              <h2 className="text-[34px] sm:text-4xl font-extrabold tracking-wide text-[#123B75] leading-none">
                SITAB
              </h2>
              <p className="text-xs sm:text-[13px] font-semibold text-[#123B75]/90 mt-1.5">
                Sistem Informasi Tabungan Siswa
              </p>
              <div className="w-full flex items-center gap-3 mt-2.5">
                <span className="h-px flex-1 bg-slate-200" />
                <span className="text-[11px] sm:text-xs font-medium text-slate-600 whitespace-nowrap truncate max-w-[230px]">
                  {schoolDisplayWithCity}
                </span>
                <span className="h-px flex-1 bg-slate-200" />
              </div>
            </div>

            {setupRequired ? (
              <div>
                <div className="flex items-center justify-center gap-1.5 text-[#123B75] font-semibold text-sm mb-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#1769E8]" />
                  <span>Aktivasi Awal Akun Administrator</span>
                </div>
                <p className="text-xs text-slate-600 text-center leading-relaxed mb-5">
                  Buat password utama untuk akun <span className="font-mono font-semibold text-[#123B75]">admin</span>.
                  Setiap password disimpan terenkripsi dengan salt unik di server.
                </p>

                <form onSubmit={handleSetup} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Password Admin Baru (minimal 6 karakter)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value)}
                      placeholder="Masukkan password baru"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1769E8]/35 focus:border-[#1769E8]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Konfirmasi Password Admin
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={setupConfirm}
                      onChange={(e) => setSetupConfirm(e.target.value)}
                      placeholder="Ulangi password baru"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1769E8]/35 focus:border-[#1769E8]"
                    />
                  </div>

                  <div className="pt-3 border-t border-slate-200/80 space-y-2.5">
                    <p className="text-[11px] text-slate-500 leading-snug">
                      Opsional sekarang (dapat diatur nanti di Data Master → Pengguna). Setiap peran dan setiap orang tua <strong>wajib berbeda password</strong>.
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Password Bendahara (<span className="font-mono">bendahara</span>)
                      </label>
                      <input
                        type="password"
                        minLength={6}
                        value={bendaharaPassword}
                        onChange={(e) => setBendaharaPassword(e.target.value)}
                        placeholder="Berbeda dari password Admin"
                        className="w-full px-3 py-2 text-xs bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1769E8]/35 focus:border-[#1769E8]"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Orang Tua 1 (<span className="font-mono">orangtua</span>)
                        </label>
                        <input
                          type="password"
                          minLength={6}
                          value={orangtuaPassword}
                          onChange={(e) => setOrangtuaPassword(e.target.value)}
                          placeholder="Password khusus"
                          className="w-full px-3 py-2 text-xs bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1769E8]/35 focus:border-[#1769E8]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Orang Tua 2 (<span className="font-mono">bagas</span>)
                        </label>
                        <input
                          type="password"
                          minLength={6}
                          value={bagasPassword}
                          onChange={(e) => setBagasPassword(e.target.value)}
                          placeholder="Password khusus"
                          className="w-full px-3 py-2 text-xs bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1769E8]/35 focus:border-[#1769E8]"
                        />
                      </div>
                    </div>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                      <span className="flex-1 leading-relaxed">{error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-white bg-gradient-to-r from-[#1769E8] to-[#123B75] rounded-xl shadow-[0_6px_18px_rgba(23,105,232,0.28)] hover:brightness-105 disabled:opacity-60 transition-all cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Mengaktifkan...
                      </>
                    ) : (
                      <>
                        <Lock className="w-4 h-4" />
                        Aktifkan SITAB &amp; Masuk
                      </>
                    )}
                  </button>
                </form>
              </div>
            ) : (
              <div>
                {/* Role Context Selector */}
                <div
                  role="tablist"
                  aria-label="Pilih peran akun"
                  className="grid grid-cols-3 gap-1.5 mb-5"
                >
                  {ROLE_OPTIONS.map((role) => {
                    const Icon = role.icon;
                    const active = selectedRole === role.value;
                    return (
                      <button
                        key={role.value}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setSelectedRole(role.value);
                          setError('');
                        }}
                        className={`flex items-center justify-center gap-1.5 px-2 py-2.5 rounded-xl text-[11px] sm:text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-gradient-to-r from-[#1769E8] to-[#1255C7] text-white shadow-[0_4px_12px_rgba(23,105,232,0.3)]'
                            : 'bg-slate-100 text-slate-600 hover:bg-blue-50 hover:text-[#123B75]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{role.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Login Form */}
                <form onSubmit={handleLogin} className="space-y-3.5" noValidate>
                  {/* Username */}
                  <div className="relative">
                    <User
                      className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="sitab-username"
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={
                        selectedRole === 'SISWA'
                          ? `Username / ${studentLoginMode} siswa`
                          : 'Username'
                      }
                      aria-label={selectedRole === 'SISWA' ? `Username atau ${studentLoginMode}` : 'Username'}
                      className="w-full pl-10 pr-9 py-3 text-sm text-slate-900 placeholder:text-slate-400 bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1769E8]/30 focus:border-[#1769E8] transition-colors"
                    />
                    {username && (
                      <button
                        type="button"
                        onClick={() => setUsername('')}
                        aria-label="Hapus username"
                        className="p-1 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Password */}
                  <div className="relative">
                    <Lock
                      className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="sitab-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      aria-label="Password"
                      className="w-full pl-10 pr-10 py-3 text-sm text-slate-900 placeholder:text-slate-400 bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1769E8]/30 focus:border-[#1769E8] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                      className="p-1 text-slate-400 hover:text-[#123B75] absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  {/* Remember Me & Forgot Password */}
                  <div className="flex items-center justify-between pt-0.5 text-xs">
                    <label className="inline-flex items-center gap-2 text-slate-700 font-medium cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => {
                          setRememberMe(e.target.checked);
                          if (!e.target.checked) saveRememberedUsername('', false);
                        }}
                        className="w-4 h-4 rounded border-slate-300 text-[#1769E8] focus:ring-[#1769E8] accent-[#1769E8] cursor-pointer"
                      />
                      Ingat Saya
                    </label>
                    <button
                      type="button"
                      onClick={() => setForgotOpen(true)}
                      className="inline-flex items-center gap-1 text-[#1769E8] hover:text-[#123B75] font-semibold transition-colors cursor-pointer"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      Lupa Password?
                    </button>
                  </div>

                  {/* Professional Error Alert */}
                  {error && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                      <span className="flex-1 leading-relaxed">{error}</span>
                      <button
                        type="button"
                        onClick={() => setError('')}
                        aria-label="Tutup pesan kesalahan"
                        className="text-red-500 hover:text-red-800 shrink-0 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-white bg-gradient-to-r from-[#1769E8] to-[#123B75] rounded-xl shadow-[0_6px_18px_rgba(23,105,232,0.3)] hover:brightness-105 active:scale-[0.99] disabled:opacity-65 disabled:cursor-not-allowed transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#F5B82E] focus:ring-offset-2"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Memverifikasi...
                      </>
                    ) : (
                      <>
                        <LogIn className="w-4 h-4" />
                        Masuk
                      </>
                    )}
                  </button>
                </form>

                {/* Security Info Notice */}
                <div className="mt-5 flex items-center gap-2.5 p-3 rounded-xl bg-[#EEF5FF] border border-[#BFDBFE]/80 text-[#123B75]">
                  <span className="w-6 h-6 rounded-full bg-[#1769E8] text-white flex items-center justify-center shrink-0">
                    <Info className="w-3.5 h-3.5" />
                  </span>
                  <p className="text-[11px] sm:text-xs leading-snug font-medium">
                    Pastikan Anda menggunakan akun resmi sekolah untuk keamanan data.
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Continuous full-width Bottom Navy/Royal Blue + Gold Wave Accent across both panels */}
        <svg
          viewBox="0 0 1440 96"
          preserveAspectRatio="none"
          className="hidden sm:block absolute bottom-0 left-0 right-0 w-full h-14 lg:h-16 pointer-events-none z-0"
          aria-hidden="true"
        >
          <path d="M0 36 C340 98, 920 92, 1440 14 L1440 96 L0 96 Z" fill="#F5B82E" />
          <path d="M0 48 C340 108, 940 98, 1440 24 L1440 96 L0 96 Z" fill="#1769E8" />
          <path d="M0 68 C400 112, 980 102, 1440 42 L1440 96 L0 96 Z" fill="#123B75" />
        </svg>
      </div>

      {/* Bottom Navy Footer Bar */}
      <footer className="relative z-20 bg-[#123B75] text-white border-t border-white/10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 pt-2.5 pb-3">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] sm:text-xs">
            <div className="flex items-center gap-2 font-medium text-blue-50">
              <GraduationCap className="w-4 h-4 text-[#F5B82E] shrink-0" />
              <span>{schoolName}</span>
              <span className="text-white/35">|</span>
              <span className="font-semibold text-white">SITAB v{appVersion}</span>
            </div>

            <div className="hidden md:block italic text-blue-100/90 font-medium">
              &ldquo;Bersama Memajukan Sekolah Kita&rdquo;
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-blue-100">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#F5B82E]" />
                {schoolCity ? `${schoolCity}, ${dateLabel}` : dateLabel}
              </span>
              <span className="text-white/35 hidden sm:inline">|</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-white">
                <Lock className="w-3.5 h-3.5 text-[#F5B82E]" />
                Keamanan Data Terjamin · &copy; {year}
              </span>
            </div>
          </div>
          <CopyrightFooter variant="auth" />
        </div>
      </footer>

      {/* Forgot Password Modal */}
      {forgotOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0B2347]/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="forgot-password-title"
          onClick={() => setForgotOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-blue-100 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EEF5FF] text-[#1769E8] flex items-center justify-center shrink-0">
                  <HelpCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="forgot-password-title" className="text-sm font-bold text-[#123B75]">
                    Bantuan Reset Password
                  </h3>
                  <p className="text-[11px] text-slate-500">{schoolName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setForgotOpen(false)}
                aria-label="Tutup dialog"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-slate-600 leading-relaxed">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <p className="font-semibold text-[#123B75] mb-1">Siswa / Orang Tua &amp; Bendahara</p>
                <p>
                  Demi keamanan saldo tabungan, reset password dilakukan secara resmi oleh Administrator sekolah melalui menu <span className="font-semibold text-slate-800">Data Master &rarr; Pengguna &amp; Orang Tua</span>.
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <p className="font-semibold text-[#123B75] mb-1">Administrator</p>
                <p>
                  Jika password Admin utama terlupa, hubungi pengelola server sekolah untuk pemulihan akses secara aman melalui konfigurasi sistem.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setForgotOpen(false)}
              className="mt-5 w-full py-2.5 px-4 text-xs font-semibold text-white bg-gradient-to-r from-[#1769E8] to-[#123B75] rounded-xl hover:brightness-105 transition-all cursor-pointer"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
