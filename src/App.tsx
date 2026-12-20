import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  ArrowUpRight,
  Clock,
  CreditCard,
  Database,
  FileBarChart2,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { SafeUser, StudentWithBalance } from '../shared/types.ts';
import { apiFetch, setOnUnauthorized, setSessionToken } from './lib/api.ts';
import {
  refreshCloudDatabase,
  runExplicitSeed,
  setActiveCloudSession,
} from './lib/cloudApi.ts';
import { resolveAndHydrateSession } from './lib/cloudStore.ts';
import { auth } from './lib/firebase.ts';
import { labelRole } from './lib/format.ts';
import { AuthView } from './components/AuthView.tsx';
import { ChangePasswordModal } from './components/ChangePasswordModal.tsx';
import { CopyrightFooter } from './components/CopyrightFooter.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { DepositView } from './components/DepositView.tsx';
import { MasterDataView } from './components/MasterDataView.tsx';
import { ReceiptModal } from './components/ReceiptModal.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SppReceiptModal } from './components/SppReceiptModal.tsx';
import { SppView } from './components/SppView.tsx';
import { SystemToolsView } from './components/SystemToolsView.tsx';
import { ToastStack, type ToastItem } from './components/Toast.tsx';
import { TransactionsView } from './components/TransactionsView.tsx';
import { WithdrawalsView } from './components/WithdrawalsView.tsx';

type PageKey = 'dashboard' | 'deposit' | 'transactions' | 'withdrawals' | 'spp' | 'reports' | 'students' | 'system';

interface PublicSettings {
  namaSekolah: string;
  npsn?: string;
  alamatSekolah: string;
  kota?: string;
  noTelepon?: string;
  namaKepalaSekolah?: string;
  nipKepalaSekolah?: string;
  namaBendahara?: string;
  tempatCetak?: string;
  modeTanggalCetak?: 'OTOMATIS' | 'MANUAL';
  tanggalCetakManual?: string;
  studentLoginMode?: 'NIS' | 'NISN';
  logoUrl: string;
  backgroundUrl: string;
  nominalWajibDefault: number;
}

const DEFAULT_LOGO = '/src/assets/images/school_crest_logo_1797693042883.jpg';
const DEFAULT_BG = '/src/assets/images/login_campus_visual_1797693041244.jpg';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [appVersion, setAppVersion] = useState('1.0');
  const [schoolInfo, setSchoolInfo] = useState<PublicSettings>({
    namaSekolah: 'SMPN Budi Luhur',
    alamatSekolah: 'Jl. Pendidikan No. 12',
    kota: 'Jakarta Selatan',
    logoUrl: DEFAULT_LOGO,
    backgroundUrl: DEFAULT_BG,
    nominalWajibDefault: 50000,
  });

  const [user, setUser] = useState<SafeUser | null>(null);
  const [linkedStudents, setLinkedStudents] = useState<StudentWithBalance[]>([]);
  const [activeStudentId, setActiveStudentId] = useState<string | null>(null);
  const [unregisteredAccount, setUnregisteredAccount] = useState<{ uid: string; email: string } | null>(null);
  const [needsSeed, setNeedsSeed] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [activePage, setActivePage] = useState<PageKey>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [receiptNo, setReceiptNo] = useState<string | null>(null);
  const [sppReceiptNo, setSppReceiptNo] = useState<string | null>(null);
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const res = await apiFetch<{
        setupRequired: boolean;
        schoolName: string;
        schoolCity: string;
        logoUrl: string;
        backgroundUrl: string;
        studentLoginMode?: 'NIS' | 'NISN';
        version?: string;
      }>('/api/auth/status');
      setSetupRequired(res.setupRequired);
      if (res.version) setAppVersion(res.version);
      setSchoolInfo((prev) => ({
        ...prev,
        namaSekolah: res.schoolName || prev.namaSekolah,
        kota: res.schoolCity || prev.kota,
        logoUrl: res.logoUrl || DEFAULT_LOGO,
        backgroundUrl: res.backgroundUrl ?? DEFAULT_BG,
        studentLoginMode: res.studentLoginMode ?? 'NIS',
      }));
    } catch {
      // ignore boot failure gracefully
    } finally {
      setBooting(false);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      const res = await apiFetch<{
        user: SafeUser;
        linkedStudents: StudentWithBalance[];
        pengaturan: PublicSettings;
      }>('/api/auth/me');
      setUser(res.user);
      setLinkedStudents(res.linkedStudents);
      setSchoolInfo((prev) => ({ ...prev, ...res.pengaturan }));
      if (res.user.role === 'SISWA' && res.linkedStudents.length > 0) {
        setActiveStudentId((curr) =>
          curr && res.linkedStudents.some((s) => s.idSiswa === curr) ? curr : res.linkedStudents[0].idSiswa
        );
      }
    } catch {
      setUser(null);
      setSessionToken(null);
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setActiveCloudSession(null);
      setSessionToken(null);
      setUser(null);
      setActivePage('dashboard');
    });
    void fetchAuthStatus();

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setActiveCloudSession(null);
        setSessionToken(null);
        setUser(null);
        setLinkedStudents([]);
        setActiveStudentId(null);
        setNeedsSeed(false);
        setBooting(false);
        return;
      }
      setBooting(true);
      setUnregisteredAccount(null);
      try {
        const result = await resolveAndHydrateSession(fbUser);
        if ('unauthorized' in result) {
          setActiveCloudSession(null);
          setUser(null);
          setUnregisteredAccount({ uid: result.uid, email: result.email });
        } else {
          setActiveCloudSession(result);
          setSessionToken(result.uid);
          setUser(result.user);
          setNeedsSeed(result.role === 'ADMIN' && !result.isSeeded);
          await refreshProfile();
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Gagal terhubung ke Firebase Firestore.', 'error');
        setActiveCloudSession(null);
        setUser(null);
      } finally {
        setBooting(false);
      }
    });

    return () => {
      unsub();
      setOnUnauthorized(null);
    };
  }, [fetchAuthStatus, notify, refreshProfile]);

  const handleAuthenticated = async (_token: string, authedUser: SafeUser) => {
    setSetupRequired(false);
    setUser(authedUser);
    setActivePage('dashboard');
    await refreshProfile();
    notify(`Selamat datang, ${authedUser.nama}.`, 'success');
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch {
      // ignore signOut failure
    }
    setActiveCloudSession(null);
    setSessionToken(null);
    setUser(null);
    setLinkedStudents([]);
    setActiveStudentId(null);
    setUnregisteredAccount(null);
    setNeedsSeed(false);
    setActivePage('dashboard');
    void fetchAuthStatus();
  };

  const handleSeedInitial = async () => {
    setSeeding(true);
    try {
      await runExplicitSeed();
      setNeedsSeed(false);
      await refreshProfile();
      setRefreshNonce((n) => n + 1);
      notify('Data awal sekolah berhasil disimpan ke Firebase Firestore.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal mengisi data awal.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  const handleCloudSync = async () => {
    setSyncing(true);
    try {
      await refreshCloudDatabase();
      await refreshProfile();
      setRefreshNonce((n) => n + 1);
      notify('Data terbaru berhasil disinkronkan dari Cloud.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal menyinkronkan data.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Memuat SITAB Cloud...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthView
          setupRequired={setupRequired}
          schoolName={schoolInfo.namaSekolah}
          schoolCity={schoolInfo.kota || ''}
          logoUrl={schoolInfo.logoUrl || DEFAULT_LOGO}
          backgroundUrl={schoolInfo.backgroundUrl ?? DEFAULT_BG}
          studentLoginMode={schoolInfo.studentLoginMode ?? 'NIS'}
          appVersion={appVersion}
          unregisteredAccount={unregisteredAccount}
          onSignOutUnregistered={handleLogout}
          onAuthenticated={handleAuthenticated}
        />
        <ToastStack items={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const navItems: Array<{ key: PageKey; label: string; icon: typeof LayoutDashboard }> = [
    { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  ];

  if (user.role === 'ADMIN' || user.role === 'BENDAHARA') {
    navItems.push(
      { key: 'deposit', label: 'Setoran Tabungan', icon: PlusCircle },
      { key: 'transactions', label: 'Riwayat Transaksi', icon: Clock },
      { key: 'withdrawals', label: 'Penarikan', icon: ArrowUpRight },
      { key: 'spp', label: 'Pembayaran SPP', icon: CreditCard },
      { key: 'reports', label: 'Laporan Keuangan', icon: FileBarChart2 },
      { key: 'students', label: user.role === 'ADMIN' ? 'Data Master' : 'Daftar Siswa', icon: Users }
    );
  } else {
    navItems.push(
      { key: 'transactions', label: 'Riwayat Tabungan', icon: Clock },
      { key: 'withdrawals', label: 'Ajukan Penarikan', icon: ArrowUpRight },
      { key: 'spp', label: 'Pembayaran SPP', icon: CreditCard },
      { key: 'reports', label: 'Laporan Pribadi', icon: FileBarChart2 }
    );
  }

  if (user.role === 'ADMIN') {
    navItems.push({ key: 'system', label: 'Audit & GAS', icon: ShieldCheck });
  }

  const activeNavLabel = navItems.find((n) => n.key === activePage)?.label ?? 'Dashboard';

  return (
    <div className="min-h-screen bg-slate-50 flex relative overflow-x-clip">
      {/* Subtle Full-Screen App Background behind workspace */}
      {schoolInfo.backgroundUrl && (
        <div className="no-print fixed inset-0 z-0 pointer-events-none">
          <img
            src={schoolInfo.backgroundUrl}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-20"
          />
          <div className="absolute inset-0 bg-slate-50/85" />
        </div>
      )}

      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`no-print fixed lg:sticky top-0 left-0 z-40 h-screen w-[248px] bg-white/95 backdrop-blur-sm border-r border-slate-200 flex flex-col shrink-0 transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="px-4 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={schoolInfo.logoUrl || DEFAULT_LOGO}
              alt="Logo sekolah"
              referrerPolicy="no-referrer"
              className="w-8 h-8 object-contain shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold text-blue-800 tracking-tight truncate">SITAB</div>
              <div className="text-[11px] text-slate-500 truncate">{schoolInfo.namaSekolah}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-500 hover:text-slate-800"
            aria-label="Tutup menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActivePage(item.key);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-[13px] rounded-lg transition-colors text-left whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-800 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-2">
          <div className="px-2 py-1">
            <div className="text-xs font-semibold text-slate-900 truncate">{user.nama}</div>
            <div className="text-[11px] text-slate-500">
              {labelRole(user.role)} · <span className="font-mono">{user.username}</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setChangePwOpen(true)}
              className="inline-flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <KeyRound className="w-3 h-3" />
              Password
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center gap-1 py-1.5 px-2 text-[11px] font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3 h-3" />
              Keluar
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-20 h-14 bg-white/90 backdrop-blur-sm border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="hidden sm:inline">{schoolInfo.namaSekolah}</span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900 truncate">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {user.role === 'SISWA' && linkedStudents.length > 1 && (
              <select
                value={activeStudentId ?? ''}
                onChange={(e) => setActiveStudentId(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 max-w-[200px]"
              >
                {linkedStudents.map((s) => (
                  <option key={s.idSiswa} value={s.idSiswa}>
                    {s.namaLengkap} ({s.namaKelas})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={handleCloudSync}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
              title="Sinkronkan data terbaru dari Cloud Firestore"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sinkron</span>
            </button>
            {(user.role === 'ADMIN' || user.role === 'BENDAHARA') && activePage !== 'deposit' && (
              <button
                type="button"
                onClick={() => setActivePage('deposit')}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                Setoran Baru
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto" key={refreshNonce}>
          {needsSeed && user.role === 'ADMIN' && (
            <div className="no-print mb-5 bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Database className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-[#123B75]">Database Cloud Masih Kosong</div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Klik tombol di samping untuk mengisi contoh data awal sekolah (kelas, siswa, tabungan &amp; SPP) satu kali ke Firebase Firestore, atau langsung tambah data Anda sendiri melalui Data Master.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSeedInitial}
                disabled={seeding}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {seeding ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                {seeding ? 'Mengisi...' : 'Isi Data Awal (Sekali Saja)'}
              </button>
            </div>
          )}
          {activePage === 'dashboard' && (
            <DashboardView
              user={user}
              activeStudentId={activeStudentId}
              onSelectStudentId={setActiveStudentId}
              onNavigate={(p) => setActivePage(p as PageKey)}
              onOpenReceipt={(noTx) => setReceiptNo(noTx)}
            />
          )}
          {activePage === 'deposit' && (user.role === 'ADMIN' || user.role === 'BENDAHARA') && (
            <DepositView
              defaultWajibNominal={schoolInfo.nominalWajibDefault}
              onOpenReceipt={(noTx) => setReceiptNo(noTx)}
              onNotify={notify}
            />
          )}
          {activePage === 'transactions' && (
            <TransactionsView
              user={user}
              activeStudentId={activeStudentId}
              onOpenReceipt={(noTx) => setReceiptNo(noTx)}
              onNotify={notify}
            />
          )}
          {activePage === 'withdrawals' && (
            <WithdrawalsView
              user={user}
              activeStudentId={activeStudentId}
              onOpenReceipt={(noTx) => setReceiptNo(noTx)}
              onNotify={notify}
            />
          )}
          {activePage === 'spp' && (
            <SppView
              user={user}
              activeStudentId={activeStudentId}
              schoolInfo={schoolInfo}
              onOpenSppReceipt={(noBukti) => setSppReceiptNo(noBukti)}
              onNotify={notify}
            />
          )}
          {activePage === 'reports' && (
            <ReportsView
              user={user}
              schoolInfo={schoolInfo}
              onOpenReceipt={(noTx) => setReceiptNo(noTx)}
              onNotify={notify}
            />
          )}
          {activePage === 'students' && (user.role === 'ADMIN' || user.role === 'BENDAHARA') && (
            <MasterDataView
              user={user}
              onSettingsUpdated={() => void refreshProfile()}
              onNotify={notify}
            />
          )}
          {activePage === 'system' && user.role === 'ADMIN' && (
            <SystemToolsView onNotify={notify} />
          )}
        </main>
        <CopyrightFooter variant="app" />
      </div>

      {/* Modals & Toasts */}
      <ReceiptModal noTransaksi={receiptNo} onClose={() => setReceiptNo(null)} onNotify={notify} />
      <SppReceiptModal noBukti={sppReceiptNo} onClose={() => setSppReceiptNo(null)} onNotify={notify} />
      <ChangePasswordModal open={changePwOpen} onClose={() => setChangePwOpen(false)} onNotify={notify} />
      <ToastStack items={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}
