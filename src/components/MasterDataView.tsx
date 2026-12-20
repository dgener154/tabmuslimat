import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, Copy, Download, Eye, EyeOff, ImagePlus, KeyRound, Phone, Plus, RotateCcw, Search, ShieldCheck, Shuffle, Trash2, Upload, X } from 'lucide-react';
import type {
  CsvInitialCredential,
  JenisTabunganRecord,
  KelasRecord,
  PengaturanRecord,
  SafeUser,
  StudentWithBalance,
  UserRole,
  WajibFrequency,
} from '../../shared/types.ts';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api.ts';
import { formatRupiah, labelRole } from '../lib/format.ts';
import { TablePagination, usePagination } from './TablePagination.tsx';

interface MasterDataViewProps {
  user: SafeUser;
  onSettingsUpdated: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type MasterTab = 'SISWA' | 'KELAS' | 'PENGGUNA' | 'PENGATURAN' | 'RESET';

interface ClassSummary extends KelasRecord {
  jumlahSiswa: number;
  saldoWajib: number;
  saldoReguler: number;
}

interface ResetTableOption {
  key: string;
  label: string;
  tableName: string;
  description: string;
  dangerLevel: 'high' | 'medium';
}

const RESET_TABLE_OPTIONS: ResetTableOption[] = [
  {
    key: 'TRANSAKSI',
    label: 'Transaksi Tabungan (Wajib & Reguler)',
    tableName: 'TRANSAKSI',
    description: 'Menghapus seluruh catatan setoran, penarikan, dan penyesuaian pada buku besar.',
    dangerLevel: 'high',
  },
  {
    key: 'PENARIKAN',
    label: 'Pengajuan & Riwayat Penarikan',
    tableName: 'PENARIKAN',
    description: 'Menghapus seluruh antrean dan riwayat persetujuan/penolakan penarikan.',
    dangerLevel: 'high',
  },
  {
    key: 'STRUK',
    label: 'Arsip Indeks Struk Transaksi',
    tableName: 'STRUK',
    description: 'Menghapus daftar referensi nomor struk transaksi.',
    dangerLevel: 'medium',
  },
  {
    key: 'SALDO',
    label: 'Cache Saldo Siswa',
    tableName: 'SALDO',
    description: 'Mengosongkan cache saldo (akan otomatis dihitung ulang dari sisa transaksi sah).',
    dangerLevel: 'medium',
  },
  {
    key: 'SISWA',
    label: 'Data Induk Siswa',
    tableName: 'SISWA',
    description: 'Menghapus seluruh data siswa dan melepas relasi anak pada akun orang tua.',
    dangerLevel: 'high',
  },
  {
    key: 'ORANG_TUA',
    label: 'Data Orang Tua / Wali',
    tableName: 'ORANG_TUA',
    description: 'Menghapus catatan profil orang tua/wali murid.',
    dangerLevel: 'medium',
  },
  {
    key: 'KELAS',
    label: 'Data Kelas',
    tableName: 'KELAS',
    description: 'Menghapus seluruh data rombongan belajar / kelas.',
    dangerLevel: 'high',
  },
  {
    key: 'USERS_NON_ADMIN',
    label: 'Akun Bendahara & Orang Tua (Non-Admin)',
    tableName: 'USERS',
    description: 'Menghapus akun bendahara dan siswa/orang tua. Akun Admin aktif tetap aman.',
    dangerLevel: 'high',
  },
  {
    key: 'AUDIT_LOG',
    label: 'Riwayat Audit Log',
    tableName: 'AUDIT_LOG',
    description: 'Mengosongkan log aktivitas sebelumnya (menyisakan 1 catatan bahwa reset dijalankan).',
    dangerLevel: 'medium',
  },
];

const DEFAULT_LOGO = '/src/assets/images/school_crest_logo_1797693042883.jpg';
const DEFAULT_BG = '/src/assets/images/login_campus_visual_1797693041244.jpg';

function generateUniquePassword(length = 10): string {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += charset[bytes[i] % charset.length];
  }
  return out;
}

export function MasterDataView({ user, onSettingsUpdated, onNotify }: MasterDataViewProps) {
  const isAdmin = user.role === 'ADMIN';
  const [tab, setTab] = useState<MasterTab>('SISWA');
  const [students, setStudents] = useState<StudentWithBalance[]>([]);
  const [classes, setClasses] = useState<ClassSummary[]>([]);
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [pengaturan, setPengaturan] = useState<PengaturanRecord | null>(null);
  const [jenisTabungan, setJenisTabungan] = useState<JenisTabunganRecord[]>([]);
  const [periodLabel, setPeriodLabel] = useState('');
  const [tableRowCounts, setTableRowCounts] = useState<Record<string, number>>({});
  const studentPager = usePagination(students, 10);
  const userPager = usePagination(users, 10);

  // Filters
  const [search, setSearch] = useState('');
  const [kelasFilter, setKelasFilter] = useState('ALL');
  const [wajibFilter, setWajibFilter] = useState('ALL');

  // Reset Database State
  const [selectedResetTables, setSelectedResetTables] = useState<string[]>([]);
  const [resetPassword, setResetPassword] = useState('');
  const [resetting, setResetting] = useState(false);
  const [studentLoginMode, setStudentLoginMode] = useState<'NIS' | 'NISN'>('NIS');
  const [csvImportModalOpen, setCsvImportModalOpen] = useState(false);
  const [csvOverwriteDuplicates, setCsvOverwriteDuplicates] = useState(false);
  const [csvUploading, setCsvUploading] = useState(false);
  const [csvImportResult, setCsvImportResult] = useState<{
    imported: number;
    updated: number;
    accountsCreated: number;
    accountsUpdated: number;
    failedCount: number;
    skippedCount: number;
    errors: Array<{ row: number; nis: string; reason: string }>;
    skipped: string[];
    loginMode: 'NIS' | 'NISN';
    initialCredentials: CsvInitialCredential[];
  } | null>(null);

  // Ephemeral in-memory password map (ONLY populated during current Admin session after create/CSV import/reset; NEVER persisted)
  const [ephemeralPasswords, setEphemeralPasswords] = useState<Record<string, string>>({});
  const [revealedPasswordIds, setRevealedPasswordIds] = useState<Record<string, boolean>>({});

  // Dedicated Reset Password modal
  const [resetPwTarget, setResetPwTarget] = useState<StudentWithBalance | null>(null);
  const [resetPwMode, setResetPwMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [resetPwInput, setResetPwInput] = useState('');
  const [resetPwBusy, setResetPwBusy] = useState(false);
  const [resetPwResult, setResetPwResult] = useState<{
    namaSiswa: string;
    username: string;
    newPassword: string;
  } | null>(null);

  // Modals
  const [studentModal, setStudentModal] = useState<
    (Partial<StudentWithBalance> & {
      newPassword?: string;
      initialPassword?: string;
      accountStatus?: 'AKTIF' | 'NONAKTIF';
    }) | null
  >(null);
  const [deleteTarget, setDeleteTarget] = useState<StudentWithBalance | null>(null);
  const [deletingStudent, setDeletingStudent] = useState(false);
  const [classModal, setClassModal] = useState(false);
  const [newKelasName, setNewKelasName] = useState('');
  const [newWaliKelas, setNewWaliKelas] = useState('');

  const [userModal, setUserModal] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newUserNama, setNewUserNama] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('SISWA');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserStudents, setNewUserStudents] = useState<string[]>([]);

  // Edit user / unique password reset modal
  const [editUserTarget, setEditUserTarget] = useState<SafeUser | null>(null);
  const [editUserNama, setEditUserNama] = useState('');
  const [editUserPhone, setEditUserPhone] = useState('');
  const [editUserNewPass, setEditUserNewPass] = useState('');
  const [editUserStudents, setEditUserStudents] = useState<string[]>([]);
  const [showNewUserPass, setShowNewUserPass] = useState(false);

  const loadAll = async () => {
    try {
      const qs = new URLSearchParams();
      if (kelasFilter !== 'ALL') qs.set('idKelas', kelasFilter);
      if (wajibFilter !== 'ALL') qs.set('wajibStatus', wajibFilter);
      if (search.trim()) qs.set('q', search.trim());

      const [stuRes, clsRes] = await Promise.all([
        apiFetch<{
          students: StudentWithBalance[];
          periodLabel: string;
          studentLoginMode?: 'NIS' | 'NISN';
        }>(`/api/students?${qs.toString()}`),
        apiFetch<{ classes: ClassSummary[] }>('/api/classes'),
      ]);
      setStudents(stuRes.students);
      setPeriodLabel(stuRes.periodLabel);
      if (stuRes.studentLoginMode) setStudentLoginMode(stuRes.studentLoginMode);
      setClasses(clsRes.classes);

      if (isAdmin) {
        const [uRes, setRes, healthRes] = await Promise.all([
          apiFetch<{ users: SafeUser[] }>('/api/users'),
          apiFetch<{ pengaturan: PengaturanRecord; jenisTabungan: JenisTabunganRecord[] }>('/api/settings'),
          apiFetch<{ tables: Array<{ name: string; rows: number }> }>('/api/system/health'),
        ]);
        setUsers(uRes.users);
        setPengaturan(setRes.pengaturan);
        setJenisTabungan(setRes.jenisTabungan);
        const countMap: Record<string, number> = {};
        for (const t of healthRes.tables) countMap[t.name] = t.rows;
        setTableRowCounts(countMap);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat data master.', 'error');
    }
  };

  useEffect(() => {
    void loadAll();
  }, [kelasFilter, wajibFilter]);

  const handleSaveStudent = async (e: FormEvent) => {
    e.preventDefault();
    if (!studentModal) return;
    try {
      if (studentModal.idSiswa) {
        const res = await apiFetch<{
          student: StudentWithBalance;
          linkedAccount: { idUser: string; username: string; status: string } | null;
        }>(`/api/students/${encodeURIComponent(studentModal.idSiswa)}`, {
          method: 'PUT',
          body: JSON.stringify(studentModal),
        });
        if (studentModal.newPassword?.trim() && res.student?.idSiswa) {
          setEphemeralPasswords((prev) => ({
            ...prev,
            [res.student.idSiswa]: studentModal.newPassword!.trim(),
          }));
        }
        onNotify('Data siswa diperbarui.', 'success');
      } else {
        const res = await apiFetch<{
          student: StudentWithBalance;
        }>('/api/students', {
          method: 'POST',
          body: JSON.stringify(studentModal),
        });
        if (studentModal.initialPassword?.trim() && res.student?.idSiswa) {
          setEphemeralPasswords((prev) => ({
            ...prev,
            [res.student.idSiswa]: studentModal.initialPassword!.trim(),
          }));
        }
        onNotify('Siswa baru berhasil ditambahkan.', 'success');
      }
      setStudentModal(null);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan data siswa.', 'error');
    }
  };

  const escapeCsvValue = (raw: string): string => {
    const str = String(raw ?? '');
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const handleDownloadInitialCredentials = () => {
    const creds = csvImportResult?.initialCredentials ?? [];
    if (creds.length === 0) return;
    const headers = ['NIS', 'NISN', 'NAMA_SISWA', 'KELAS', 'USERNAME', 'PASSWORD_AWAL', 'STATUS_AKUN'];
    const lines = [
      headers.join(','),
      ...creds.map((c) =>
        [c.nis, c.nisn, c.namaSiswa, c.kelas, c.username, c.password, c.statusAkun]
          .map(escapeCsvValue)
          .join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KREDENSIAL_AWAL_SISWA_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify('Daftar kredensial awal diunduh. Simpan dengan aman & segera hapus file setelah dibagikan.', 'success');
  };

  const handleOpenResetPassword = (student: StudentWithBalance) => {
    setResetPwTarget(student);
    setResetPwMode('AUTO');
    setResetPwInput('');
    setResetPwResult(null);
  };

  const handleSubmitResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetPwTarget) return;
    setResetPwBusy(true);
    try {
      const res = await apiFetch<{
        idSiswa: string;
        namaSiswa: string;
        username: string;
        newPassword: string;
      }>(`/api/students/${encodeURIComponent(resetPwTarget.idSiswa)}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({
          mode: resetPwMode,
          newPassword: resetPwMode === 'MANUAL' ? resetPwInput.trim() : undefined,
        }),
      });
      setEphemeralPasswords((prev) => ({ ...prev, [res.idSiswa]: res.newPassword }));
      setRevealedPasswordIds((prev) => ({ ...prev, [res.idSiswa]: false }));
      setResetPwResult({
        namaSiswa: res.namaSiswa,
        username: res.username,
        newPassword: res.newPassword,
      });
      onNotify(`Password siswa ${res.namaSiswa} berhasil direset dan dicatat di Audit Log.`, 'success');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mereset password siswa.', 'error');
    } finally {
      setResetPwBusy(false);
    }
  };

  const handleConfirmDeleteStudent = async () => {
    if (!deleteTarget) return;
    setDeletingStudent(true);
    try {
      const res = await apiFetch<{ mode: 'DELETED' | 'DEACTIVATED'; message: string }>(
        `/api/students/${encodeURIComponent(deleteTarget.idSiswa)}`,
        { method: 'DELETE' }
      );
      onNotify(res.message, 'success');
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus/menonaktifkan siswa.', 'error');
    } finally {
      setDeletingStudent(false);
    }
  };

  const handleImportCsv = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvUploading(true);
    try {
      const csvText = await file.text();
      const res = await apiFetch<{
        imported: number;
        updated?: number;
        accountsCreated?: number;
        accountsUpdated?: number;
        failedCount?: number;
        skippedCount?: number;
        errors?: Array<{ row: number; nis: string; reason: string }>;
        skipped: string[];
        loginMode?: 'NIS' | 'NISN';
        initialCredentials?: CsvInitialCredential[];
      }>('/api/students/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText, overwriteDuplicates: csvOverwriteDuplicates }),
      });
      const initialCredentials = res.initialCredentials ?? [];
      const summary = {
        imported: res.imported,
        updated: res.updated ?? 0,
        accountsCreated: res.accountsCreated ?? 0,
        accountsUpdated: res.accountsUpdated ?? 0,
        failedCount: res.failedCount ?? 0,
        skippedCount: res.skippedCount ?? res.skipped?.length ?? 0,
        errors: res.errors ?? [],
        skipped: res.skipped ?? [],
        loginMode: res.loginMode ?? studentLoginMode,
        initialCredentials,
      };
      setCsvImportResult(summary);
      setCsvImportModalOpen(false);
      onNotify(
        `Import CSV selesai: ${summary.imported} berhasil, ${summary.updated} diperbarui, ${summary.skippedCount} dilewati, ${summary.failedCount} gagal.`,
        summary.failedCount > 0 && summary.imported === 0 ? 'error' : 'success'
      );
      await loadAll();
      // Map ephemeral credentials strictly in React state (never localStorage/server disk)
      if (initialCredentials.length > 0) {
        const refreshed = await apiFetch<{ students: StudentWithBalance[] }>('/api/students');
        const byNis = new Map(refreshed.students.map((st) => [st.nis, st.idSiswa]));
        setEphemeralPasswords((prev) => {
          const next = { ...prev };
          for (const cred of initialCredentials) {
            const sid = byNis.get(cred.nis);
            if (sid) next[sid] = cred.password;
          }
          return next;
        });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengimpor CSV.', 'error');
    } finally {
      setCsvUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveClass = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/classes', {
        method: 'POST',
        body: JSON.stringify({ namaKelas: newKelasName, waliKelas: newWaliKelas }),
      });
      onNotify('Kelas baru berhasil ditambahkan.', 'success');
      setClassModal(false);
      setNewKelasName('');
      setNewWaliKelas('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah kelas.', 'error');
    }
  };

  const handleSaveUser = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          nama: newUserNama,
          password: newUserPass,
          role: newUserRole,
          phone: newUserPhone,
          studentIds: newUserRole === 'SISWA' ? newUserStudents : [],
        }),
      });
      onNotify(`Akun ${newUsername} berhasil dibuat.`, 'success');
      setUserModal(false);
      setNewUsername('');
      setNewUserNama('');
      setNewUserPass('');
      setNewUserPhone('');
      setNewUserStudents([]);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat akun pengguna.', 'error');
    }
  };

  const handleToggleUserStatus = async (u: SafeUser) => {
    try {
      await apiFetch(`/api/users/${encodeURIComponent(u.idUser)}`, {
        method: 'PUT',
        body: JSON.stringify({ status: u.status === 'AKTIF' ? 'NONAKTIF' : 'AKTIF' }),
      });
      onNotify(`Status akun ${u.username} diperbarui.`, 'success');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengubah status.', 'error');
    }
  };

  const openEditUser = (u: SafeUser) => {
    setEditUserTarget(u);
    setEditUserNama(u.nama);
    setEditUserPhone(u.phone ?? '');
    setEditUserNewPass('');
    setEditUserStudents(u.studentIds ?? []);
  };

  const handleUpdateUser = async (e: FormEvent) => {
    e.preventDefault();
    if (!editUserTarget) return;
    try {
      await apiFetch(`/api/users/${encodeURIComponent(editUserTarget.idUser)}`, {
        method: 'PUT',
        body: JSON.stringify({
          nama: editUserNama,
          phone: editUserPhone,
          studentIds: editUserTarget.role === 'SISWA' ? editUserStudents : undefined,
          newPassword: editUserNewPass.trim() || undefined,
        }),
      });
      onNotify(
        editUserNewPass.trim()
          ? `Akun ${editUserTarget.username} dan password uniknya berhasil diperbarui.`
          : `Data akun ${editUserTarget.username} berhasil diperbarui.`,
        'success'
      );
      setEditUserTarget(null);
      setEditUserNewPass('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui akun pengguna.', 'error');
    }
  };

  const handleImageFileUpload = (
    e: ChangeEvent<HTMLInputElement>,
    field: 'logoUrl' | 'backgroundUrl',
    label: string
  ) => {
    const file = e.target.files?.[0];
    if (!file || !pengaturan) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onNotify(`${label} harus berformat PNG, JPG, atau WEBP.`, 'error');
      e.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onNotify(`Ukuran ${label} maksimal 2 MB.`, 'error');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPengaturan((prev) => (prev ? { ...prev, [field]: reader.result as string } : prev));
        onNotify(`${label} berhasil dimuat. Klik "Simpan Pengaturan" untuk menerapkan.`, 'success');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!pengaturan) return;
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ ...pengaturan, jenisTabungan }),
      });
      onNotify('Pengaturan sekolah, logo, dan background berhasil disimpan.', 'success');
      onSettingsUpdated();
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.', 'error');
    }
  };

  const toggleResetTable = (key: string) => {
    setSelectedResetTables((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const handleResetDatabase = async (e: FormEvent) => {
    e.preventDefault();
    if (selectedResetTables.length === 0) {
      onNotify('Centang minimal satu tabel database yang ingin dihapus.', 'error');
      return;
    }
    if (!resetPassword.trim()) {
      onNotify('Masukkan password Admin untuk mengonfirmasi reset database.', 'error');
      return;
    }
    setResetting(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/system/reset-database', {
        method: 'POST',
        body: JSON.stringify({
          tables: selectedResetTables,
          adminPassword: resetPassword,
        }),
      });
      onNotify(res.message, 'success');
      setSelectedResetTables([]);
      setResetPassword('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mereset database.', 'error');
    } finally {
      setResetting(false);
    }
  };

  const nonAdminCount = users.filter((u) => u.role !== 'ADMIN').length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">
          {isAdmin ? 'Data Master & Pengaturan Sekolah' : 'Daftar Siswa & Saldo'}
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Periode evaluasi Tabungan Wajib aktif: {periodLabel || '-'}
        </p>
      </div>

      {isAdmin && (
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          {[
            { k: 'SISWA' as MasterTab, l: 'Data Siswa' },
            { k: 'KELAS' as MasterTab, l: 'Data Kelas' },
            { k: 'PENGGUNA' as MasterTab, l: 'Pengguna & Orang Tua' },
            { k: 'PENGATURAN' as MasterTab, l: 'Identitas & Tampilan' },
            { k: 'RESET' as MasterTab, l: 'Reset Database' },
          ].map((t) => (
            <button
              key={t.k}
              type="button"
              onClick={() => setTab(t.k)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                tab === t.k
                  ? t.k === 'RESET'
                    ? 'bg-red-700 text-white shadow-xs'
                    : 'bg-white text-slate-900 shadow-xs'
                  : t.k === 'RESET'
                    ? 'text-red-700 hover:bg-red-50'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.l}
            </button>
          ))}
        </div>
      )}

      {/* TAB: SISWA */}
      {tab === 'SISWA' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void loadAll();
                  }}
                  placeholder="Cari nama, NIS, NISN, orang tua..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <select
                value={kelasFilter}
                onChange={(e) => setKelasFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">Semua Kelas</option>
                {classes.map((k) => (
                  <option key={k.idKelas} value={k.idKelas}>
                    Kelas {k.namaKelas}
                  </option>
                ))}
              </select>
              <select
                value={wajibFilter}
                onChange={(e) => setWajibFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">Status Wajib: Semua</option>
                <option value="SUDAH">Sudah Memenuhi Periode</option>
                <option value="BELUM">Belum Memenuhi Periode</option>
              </select>
            </div>

            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadAuthenticatedFile('/api/students/import-template', 'TEMPLATE_IMPORT_SISWA_SITAB.csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Template CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCsvOverwriteDuplicates(false);
                    setCsvImportModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import CSV
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStudentModal({
                      nis: '',
                      nisn: '',
                      namaLengkap: '',
                      jenisKelamin: 'L',
                      idKelas: classes[0]?.idKelas ?? '',
                      status: 'AKTIF',
                      namaOrangTua: '',
                      noTelpOrangTua: '',
                      initialPassword: '',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Siswa
                </button>
              </div>
            )}
          </div>

          {isAdmin && (
            <div className="bg-blue-50/70 border border-blue-200/80 rounded-xl px-4 py-2.5 text-[11px] text-[#123B75] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span>
                Mode username login siswa saat ini: <strong className="font-mono px-1.5 py-0.5 bg-white border border-blue-200 rounded">{studentLoginMode}</strong>. Kolom CSV: <span className="font-mono font-semibold">NIS, NISN, NAMA_SISWA, KELAS, NAMA_ORANG_TUA, NO_HP_ORANG_TUA, PASSWORD</span> (nomor HP digunakan untuk kirim laporan via WhatsApp).
              </span>
              <button
                type="button"
                onClick={() => setTab('PENGATURAN')}
                className="text-[#1769E8] hover:text-[#123B75] font-semibold whitespace-nowrap shrink-0 underline"
              >
                Ubah Pengaturan Login
              </button>
            </div>
          )}

          {csvImportResult && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">
                    Ringkasan Import CSV (Username: <span className="font-mono">{csvImportResult.loginMode}</span>)
                  </div>
                  <div className="text-slate-600 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    <span>Berhasil baru: <strong className="text-emerald-700">{csvImportResult.imported}</strong></span>
                    <span>Diperbarui: <strong className="text-[#123B75]">{csvImportResult.updated}</strong></span>
                    <span>Akun login dibuat: <strong className="text-[#1769E8]">{csvImportResult.accountsCreated}</strong></span>
                    <span>Password diperbarui: <strong className="text-[#123B75]">{csvImportResult.accountsUpdated}</strong></span>
                    <span>Dilewati: <strong className={csvImportResult.skippedCount ? 'text-amber-700' : 'text-slate-700'}>{csvImportResult.skippedCount}</strong></span>
                    <span>Gagal: <strong className={csvImportResult.failedCount ? 'text-red-700' : 'text-slate-700'}>{csvImportResult.failedCount}</strong></span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCsvImportResult(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                  aria-label="Tutup hasil import"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {csvImportResult.initialCredentials.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="text-[11px] text-amber-900 space-y-0.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-amber-700" />
                      {csvImportResult.initialCredentials.length} Kredensial Awal Tersedia Sementara (Sesi Ini Saja)
                    </div>
                    <p className="text-amber-800">
                      Password sudah di-hash di database dan tidak disimpan plaintext di server. Unduh daftar kredensial awal sekarang jika perlu dibagikan, lalu bersihkan dari layar.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleDownloadInitialCredentials}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-[#123B75] text-white rounded-lg hover:bg-[#0D2B57] cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Unduh Kredensial (.csv)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCsvImportResult((prev) => (prev ? { ...prev, initialCredentials: [] } : null))
                      }
                      className="px-2.5 py-1.5 text-[11px] font-medium border border-amber-300 text-amber-900 bg-white rounded-lg hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                    >
                      Bersihkan
                    </button>
                  </div>
                </div>
              )}
              {csvImportResult.errors.length > 0 && (
                <div className="max-h-40 overflow-y-auto border border-amber-200 rounded-lg">
                  <table className="w-full text-[11px] border-collapse">
                    <thead className="bg-amber-50 text-amber-900">
                      <tr>
                        <th className="py-1.5 px-2.5 text-left w-20">Baris</th>
                        <th className="py-1.5 px-2.5 text-left w-28">NIS</th>
                        <th className="py-1.5 px-2.5 text-left">Keterangan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-amber-100 bg-white text-slate-700">
                      {csvImportResult.errors.map((err, i) => (
                        <tr key={`${i}-${err.row}-${err.nis}`}>
                          <td className="py-1.5 px-2.5 font-mono font-semibold text-amber-900">Baris {err.row}</td>
                          <td className="py-1.5 px-2.5 font-mono">{err.nis}</td>
                          <td className="py-1.5 px-2.5">{err.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">NIS</th>
                    <th className="py-2.5 px-3">NISN</th>
                    <th className="py-2.5 px-3">Nama Siswa</th>
                    <th className="py-2.5 px-3">Kelas</th>
                    <th className="py-2.5 px-3">No. HP</th>
                    {isAdmin && <th className="py-2.5 px-3">Username</th>}
                    {isAdmin && <th className="py-2.5 px-3">Password</th>}
                    {isAdmin && <th className="py-2.5 px-3">Status Akun</th>}
                    {!isAdmin && <th className="py-2.5 px-3">Orang Tua</th>}
                    {!isAdmin && <th className="py-2.5 px-3">Wajib Periode Ini</th>}
                    <th className="py-2.5 px-3 text-right">Total Saldo</th>
                    {isAdmin && <th className="py-2.5 px-3 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {students.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 10 : 8} className="py-10 text-center text-slate-400">
                        Belum ada data siswa.
                      </td>
                    </tr>
                  ) : (
                    studentPager.pageItems.map((s) => {
                      const sessionPw = ephemeralPasswords[s.idSiswa];
                      const isRevealed = Boolean(revealedPasswordIds[s.idSiswa]);
                      const hasAccount = Boolean(s.linkedUsername);
                      const hasPhone = Boolean(s.noTelpOrangTua && s.noTelpOrangTua.trim() !== '' && s.noTelpOrangTua.trim() !== '-');
                      return (
                        <tr key={s.idSiswa} className={s.status !== 'AKTIF' ? 'bg-slate-50/80 opacity-75' : 'hover:bg-slate-50/70'}>
                          <td className="py-2.5 px-3 font-mono text-slate-900 whitespace-nowrap">{s.nis}</td>
                          <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">{s.nisn || '-'}</td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{s.namaLengkap}</span>
                              <span className="text-slate-400 font-normal">({s.jenisKelamin})</span>
                              {s.status !== 'AKTIF' && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-red-50 text-red-700 border border-red-200 rounded">
                                  {s.status}
                                </span>
                              )}
                            </div>
                            {isAdmin && s.namaOrangTua && s.namaOrangTua !== '-' && (
                              <div className="text-[11px] font-normal text-slate-400 mt-0.5">
                                Wali: {s.namaOrangTua}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">{s.namaKelas}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {hasPhone ? (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-700">
                                <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
                                {s.noTelpOrangTua}
                              </span>
                            ) : (
                              <span className="text-[11px] text-amber-600 italic">Belum diisi</span>
                            )}
                          </td>
                          {isAdmin && (
                            <td className="py-2.5 px-3 font-mono text-xs whitespace-nowrap">
                              {hasAccount ? (
                                <span className="text-[#123B75] font-medium">{s.linkedUsername}</span>
                              ) : (
                                <span className="text-slate-400 italic">Belum dibuat</span>
                              )}
                            </td>
                          )}
                          {isAdmin && (
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {hasAccount || sessionPw ? (
                                <div className="inline-flex items-center gap-1.5">
                                  {isRevealed ? (
                                    sessionPw ? (
                                      <>
                                        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                                          {sessionPw}
                                        </span>
                                        <button
                                          type="button"
                                          title="Salin password"
                                          onClick={() => {
                                            navigator.clipboard.writeText(sessionPw).then(() => {
                                              onNotify(`Password untuk ${s.namaLengkap} disalin.`, 'success');
                                            });
                                          }}
                                          className="p-1 text-slate-500 hover:text-[#123B75] rounded hover:bg-slate-100 cursor-pointer"
                                        >
                                          <Copy className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    ) : (
                                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-blue-50 text-[#123B75] border border-blue-200">
                                        Telah diatur (hash)
                                      </span>
                                    )
                                  ) : (
                                    <span className="font-mono tracking-widest text-slate-500 select-none">
                                      ••••••••
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRevealedPasswordIds((prev) => ({
                                        ...prev,
                                        [s.idSiswa]: !prev[s.idSiswa],
                                      }))
                                    }
                                    title={isRevealed ? 'Sembunyikan password' : 'Tampilkan status/password'}
                                    aria-label={isRevealed ? 'Sembunyikan password' : 'Tampilkan status/password'}
                                    className="p-1 text-slate-500 hover:text-[#1769E8] rounded hover:bg-blue-50 cursor-pointer"
                                  >
                                    {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-400 italic">Belum diatur</span>
                              )}
                            </td>
                          )}
                          {isAdmin && (
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {hasAccount ? (
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                    s.linkedAccountStatus === 'NONAKTIF'
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  }`}
                                >
                                  {s.linkedAccountStatus === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF'}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                                  BELUM ADA
                                </span>
                              )}
                            </td>
                          )}
                          {!isAdmin && (
                            <td className="py-2.5 px-3">
                              <div>{s.namaOrangTua || '-'}</div>
                            </td>
                          )}
                          {!isAdmin && (
                            <td className="py-2.5 px-3">
                              <span className={s.wajibPeriodeTerpenuhi ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                                {s.wajibPeriodeTerpenuhi ? 'Sudah terpenuhi' : 'Belum terpenuhi'}
                              </span>
                            </td>
                          )}
                          <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                            <div className="font-bold text-slate-900">{formatRupiah(s.totalSaldo)}</div>
                            <div className="text-[10px] text-slate-500">
                              W: {formatRupiah(s.saldoWajib)} · R: {formatRupiah(s.saldoReguler)}
                            </div>
                          </td>
                          {isAdmin && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenResetPassword(s)}
                                  title="Reset password akun siswa"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 transition-colors cursor-pointer"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  Reset
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setStudentModal({
                                      ...s,
                                      newPassword: '',
                                      accountStatus: s.linkedAccountStatus ?? (s.status === 'AKTIF' ? 'AKTIF' : 'NONAKTIF'),
                                    })
                                  }
                                  className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 transition-colors cursor-pointer"
                                >
                                  EDIT
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(s)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 transition-colors cursor-pointer"
                                >
                                  HAPUS
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={studentPager.page}
              totalPages={studentPager.totalPages}
              totalItems={studentPager.total}
              shownCount={studentPager.pageItems.length}
              pageSize={studentPager.pageSize}
              itemLabel="siswa"
              onPageChange={studentPager.setPage}
              onPageSizeChange={studentPager.setPageSize}
            />
          </div>
        </div>
      )}

      {/* TAB: KELAS */}
      {tab === 'KELAS' && isAdmin && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setClassModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Kelas
            </button>
          </div>
          {classes.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-400">
              Belum ada data kelas.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {classes.map((k) => (
                <div key={k.idKelas} className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-slate-900">Kelas {k.namaKelas}</h3>
                    <span className="text-xs text-slate-500">{k.jumlahSiswa} siswa</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">Wali Kelas: {k.waliKelas}</p>
                  <div className="mt-4 pt-3 border-t border-slate-100 space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Saldo Wajib</span>
                      <span className="font-mono text-blue-700 font-semibold">{formatRupiah(k.saldoWajib)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Saldo Reguler</span>
                      <span className="font-mono text-emerald-700 font-semibold">{formatRupiah(k.saldoReguler)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: PENGGUNA & ORANG TUA */}
      {tab === 'PENGGUNA' && isAdmin && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setUserModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Akun Pengguna
            </button>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Username</th>
                    <th className="py-2.5 px-3">Nama Lengkap</th>
                    <th className="py-2.5 px-3">Peran</th>
                    <th className="py-2.5 px-3">Siswa Terhubung</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {userPager.pageItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        Belum ada data pengguna.
                      </td>
                    </tr>
                  ) : (
                    userPager.pageItems.map((u) => (
                      <tr key={u.idUser}>
                      <td className="py-2.5 px-4 font-mono font-medium">{u.username}</td>
                      <td className="py-2.5 px-3">{u.nama}</td>
                      <td className="py-2.5 px-3">{labelRole(u.role)}</td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {u.role === 'SISWA'
                          ? u.studentIds
                              .map((id) => students.find((s) => s.idSiswa === id)?.namaLengkap ?? id)
                              .join(', ') || '-'
                          : 'Akses operasional'}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className={u.status === 'AKTIF' ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                          {u.status === 'AKTIF' ? 'Aktif' : 'Nonaktif'}
                        </div>
                        <div className={`text-[11px] ${u.passwordClaimed ? 'text-slate-400' : 'text-amber-700 font-medium'}`}>
                          {u.passwordClaimed ? 'Password sudah diatur' : 'Password belum diatur'}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-3">
                        <button
                          type="button"
                          onClick={() => openEditUser(u)}
                          className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          Atur Password / Edit
                        </button>
                        {u.idUser !== user.idUser && (
                          <button
                            type="button"
                            onClick={() => handleToggleUserStatus(u)}
                            className="text-slate-600 hover:text-slate-900 font-medium"
                          >
                            {u.status === 'AKTIF' ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                        )}
                      </td>
                    </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={userPager.page}
              totalPages={userPager.totalPages}
              totalItems={userPager.total}
              shownCount={userPager.pageItems.length}
              pageSize={userPager.pageSize}
              itemLabel="pengguna"
              onPageChange={userPager.setPage}
              onPageSizeChange={userPager.setPageSize}
            />
          </div>
        </div>
      )}

      {/* TAB: IDENTITAS, LOGO, BACKGROUND & TABUNGAN WAJIB */}
      {tab === 'PENGATURAN' && isAdmin && pengaturan && (
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-6 space-y-6 max-w-4xl">
          {/* Logo Sekolah & Background Aplikasi */}
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Logo Sekolah &amp; Background Aplikasi</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Logo tampil di tengah card login, sidebar, dan struk transaksi. Background tampil penuh satu layar pada halaman login dan secara lembut di latar aplikasi.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
              {/* Logo */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50">
                <div className="font-semibold text-slate-800">Logo Sekolah</div>
                <div className="flex items-center gap-4">
                  <div className="w-20 h-20 rounded-xl border border-slate-200 bg-white p-2 flex items-center justify-center shrink-0">
                    <img
                      src={pengaturan.logoUrl || DEFAULT_LOGO}
                      alt="Pratinjau logo sekolah"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="space-y-2 flex-1">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white font-medium rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap">
                      <ImagePlus className="w-3.5 h-3.5" />
                      Upload Logo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => handleImageFileUpload(e, 'logoUrl', 'Logo sekolah')}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setPengaturan({ ...pengaturan, logoUrl: DEFAULT_LOGO })}
                      className="ml-2 inline-flex items-center gap-1 px-2.5 py-1.5 text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Default
                    </button>
                    <p className="text-[11px] text-slate-500">PNG, JPG, atau WEBP (maks. 2 MB).</p>
                  </div>
                </div>
                <input
                  type="text"
                  value={pengaturan.logoUrl.startsWith('data:') ? '' : pengaturan.logoUrl}
                  onChange={(e) => setPengaturan({ ...pengaturan, logoUrl: e.target.value })}
                  placeholder={pengaturan.logoUrl.startsWith('data:') ? 'Gambar logo diunggah dari perangkat' : 'Atau masukkan URL logo (https://...)'}
                  className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px]"
                />
              </div>

              {/* Background */}
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50">
                <div className="font-semibold text-slate-800">Background Full Layar</div>
                <div className="relative h-24 rounded-xl border border-slate-200 overflow-hidden bg-slate-900">
                  {pengaturan.backgroundUrl ? (
                    <img
                      src={pengaturan.backgroundUrl}
                      alt="Pratinjau background aplikasi"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400 text-[11px]">
                      Tanpa gambar background (warna polos)
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white font-medium rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap">
                    <ImagePlus className="w-3.5 h-3.5" />
                    Ganti Background
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => handleImageFileUpload(e, 'backgroundUrl', 'Gambar background')}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setPengaturan({ ...pengaturan, backgroundUrl: DEFAULT_BG })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Default
                  </button>
                  <button
                    type="button"
                    onClick={() => setPengaturan({ ...pengaturan, backgroundUrl: '' })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                  >
                    Polos
                  </button>
                </div>
                <input
                  type="text"
                  value={(pengaturan.backgroundUrl ?? '').startsWith('data:') ? '' : (pengaturan.backgroundUrl ?? '')}
                  onChange={(e) => setPengaturan({ ...pengaturan, backgroundUrl: e.target.value })}
                  placeholder={(pengaturan.backgroundUrl ?? '').startsWith('data:') ? 'Gambar background diunggah dari perangkat' : 'Atau masukkan URL gambar (https://...)'}
                  className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-[11px]"
                />
              </div>
            </div>
          </div>

          {/* Identitas Sekolah */}
          <div className="pt-5 border-t border-slate-200 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Identitas Sekolah / Madrasah</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Sekolah / Madrasah</label>
                <input
                  type="text"
                  required
                  value={pengaturan.namaSekolah}
                  onChange={(e) => setPengaturan({ ...pengaturan, namaSekolah: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">NPSN</label>
                <input
                  type="text"
                  value={pengaturan.npsn}
                  onChange={(e) => setPengaturan({ ...pengaturan, npsn: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Alamat Sekolah</label>
                <input
                  type="text"
                  value={pengaturan.alamatSekolah}
                  onChange={(e) => setPengaturan({ ...pengaturan, alamatSekolah: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Kota / Kabupaten</label>
                <input
                  type="text"
                  value={pengaturan.kota}
                  onChange={(e) => setPengaturan({ ...pengaturan, kota: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">No. Telepon</label>
                <input
                  type="text"
                  value={pengaturan.noTelepon}
                  onChange={(e) => setPengaturan({ ...pengaturan, noTelepon: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Pesan Footer Struk</label>
                <input
                  type="text"
                  value={pengaturan.footerStruk}
                  onChange={(e) => setPengaturan({ ...pengaturan, footerStruk: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Pengaturan Penandatangan & Tanggal Cetak Laporan */}
          <div className="pt-5 border-t border-slate-200 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Pengaturan Identitas Cetak Laporan / Buku Rekening</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Digunakan secara otomatis pada header, tanda tangan, tempat cetak, dan tanggal cetak seluruh dokumen Buku Rekening Tabungan Siswa.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Kepala Madrasah / Sekolah</label>
                <input
                  type="text"
                  value={pengaturan.namaKepalaSekolah}
                  onChange={(e) => setPengaturan({ ...pengaturan, namaKepalaSekolah: e.target.value })}
                  placeholder="Contoh: H. Ahmad Fauzi, M.Pd."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">NIP Kepala Madrasah (Opsional)</label>
                <input
                  type="text"
                  value={pengaturan.nipKepalaSekolah}
                  onChange={(e) => setPengaturan({ ...pengaturan, nipKepalaSekolah: e.target.value })}
                  placeholder="Contoh: 19750412 200003 1 004"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Bendahara</label>
                <input
                  type="text"
                  value={pengaturan.namaBendahara}
                  onChange={(e) => setPengaturan({ ...pengaturan, namaBendahara: e.target.value })}
                  placeholder="Contoh: Siti Aminah, S.E."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Tempat Cetak</label>
                <input
                  type="text"
                  value={pengaturan.tempatCetak ?? pengaturan.kota}
                  onChange={(e) => setPengaturan({ ...pengaturan, tempatCetak: e.target.value })}
                  placeholder="Contoh: Surabaya"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2 p-3.5 rounded-xl bg-blue-50/60 border border-blue-100 space-y-3">
                <div className="font-semibold text-[#123B75]">Tanggal Cetak Dokumen</div>
                <div className="flex flex-wrap gap-4">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-800">
                    <input
                      type="radio"
                      name="modeTanggalCetak"
                      checked={(pengaturan.modeTanggalCetak ?? 'OTOMATIS') === 'OTOMATIS'}
                      onChange={() =>
                        setPengaturan({ ...pengaturan, modeTanggalCetak: 'OTOMATIS' })
                      }
                      className="accent-[#1769E8]"
                    />
                    <span>
                      <strong>Otomatis</strong> — mengikuti tanggal saat dokumen dicetak
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-800">
                    <input
                      type="radio"
                      name="modeTanggalCetak"
                      checked={pengaturan.modeTanggalCetak === 'MANUAL'}
                      onChange={() =>
                        setPengaturan({ ...pengaturan, modeTanggalCetak: 'MANUAL' })
                      }
                      className="accent-[#1769E8]"
                    />
                    <span>
                      <strong>Manual</strong> — tentukan tanggal cetak sendiri
                    </span>
                  </label>
                </div>
                {pengaturan.modeTanggalCetak === 'MANUAL' && (
                  <div className="max-w-xs pt-1">
                    <label className="block font-medium text-slate-700 mb-1">Pilih Tanggal Cetak Manual</label>
                    <input
                      type="date"
                      required
                      value={pengaturan.tanggalCetakManual ?? ''}
                      onChange={(e) =>
                        setPengaturan({ ...pengaturan, tanggalCetakManual: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="pt-5 border-t border-slate-200 space-y-4 text-xs">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Mode Username Login Siswa</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Menentukan identitas yang digunakan siswa untuk masuk ke portal SITAB serta username otomatis saat Import CSV siswa.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                className={`flex items-start gap-2.5 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  (pengaturan.studentLoginMode ?? 'NIS') === 'NIS'
                    ? 'bg-blue-50/70 border-[#1769E8]'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="studentLoginMode"
                  checked={(pengaturan.studentLoginMode ?? 'NIS') === 'NIS'}
                  onChange={() => setPengaturan({ ...pengaturan, studentLoginMode: 'NIS' })}
                  className="mt-0.5 accent-[#1769E8]"
                />
                <div>
                  <div className="font-semibold text-[#123B75]">Gunakan NIS</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Username login siswa dan pembuatan akun otomatis dari CSV memakai kolom <strong>NIS</strong>.
                  </div>
                </div>
              </label>
              <label
                className={`flex items-start gap-2.5 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  pengaturan.studentLoginMode === 'NISN'
                    ? 'bg-blue-50/70 border-[#1769E8]'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="studentLoginMode"
                  checked={pengaturan.studentLoginMode === 'NISN'}
                  onChange={() => setPengaturan({ ...pengaturan, studentLoginMode: 'NISN' })}
                  className="mt-0.5 accent-[#1769E8]"
                />
                <div>
                  <div className="font-semibold text-[#123B75]">Gunakan NISN</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Username login siswa dan pembuatan akun otomatis dari CSV memakai kolom <strong>NISN</strong>.
                  </div>
                </div>
              </label>
            </div>
          </div>

          <div className="pt-5 border-t border-slate-200 space-y-4 text-xs">
            <h2 className="text-sm font-semibold text-slate-900">Ketentuan Tabungan Wajib</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nominal Setoran Wajib (Rp)</label>
                <input
                  type="number"
                  min={1000}
                  value={pengaturan.nominalWajibDefault}
                  onChange={(e) =>
                    setPengaturan({ ...pengaturan, nominalWajibDefault: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Frekuensi Periode Wajib</label>
                <select
                  value={pengaturan.frekuensiWajib}
                  onChange={(e) =>
                    setPengaturan({ ...pengaturan, frekuensiWajib: e.target.value as WajibFrequency })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="HARIAN">Harian</option>
                  <option value="MINGGUAN">Mingguan</option>
                  <option value="BULANAN">Bulanan</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="px-5 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
            >
              Simpan Pengaturan
            </button>
          </div>
        </form>
      )}

      {/* TAB: RESET DATABASE (ADMIN ONLY + PASSWORD CONFIRMATION) */}
      {tab === 'RESET' && isAdmin && (
        <form onSubmit={handleResetDatabase} className="bg-white border border-red-200 rounded-xl p-6 space-y-5 max-w-4xl">
          <div className="flex items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-900">
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed">
              <div className="font-bold text-sm mb-0.5">Zona Berbahaya — Reset Database Selektif</div>
              <p>
                Data pada tabel yang Anda centang akan dikosongkan secara permanen. Pengaturan sekolah, tahun pelajaran, jenis tabungan, dan akun Admin aktif <strong>tidak akan dihapus</strong>. Disarankan mengunduh backup JSON terlebih dahulu di menu Audit &amp; GAS sebelum melakukan reset.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Pilih Tabel Database yang Akan Dihapus ({selectedResetTables.length} dipilih)
            </h2>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSelectedResetTables(RESET_TABLE_OPTIONS.map((o) => o.key))}
                className="px-3 py-1 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                Centang Semua
              </button>
              <button
                type="button"
                onClick={() => setSelectedResetTables([])}
                className="px-3 py-1 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                Hapus Pilihan
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {RESET_TABLE_OPTIONS.map((opt) => {
              const checked = selectedResetTables.includes(opt.key);
              const rowCount =
                opt.key === 'USERS_NON_ADMIN' ? nonAdminCount : (tableRowCounts[opt.tableName] ?? 0);
              return (
                <label
                  key={opt.key}
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-red-50/70 border-red-400'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleResetTable(opt.key)}
                    className="mt-1 rounded border-slate-300 text-red-700 focus:ring-red-600"
                  />
                  <div className="flex-1 min-w-0 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{opt.label}</span>
                      <span className="font-mono text-[11px] text-slate-500 shrink-0">{rowCount} baris</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{opt.description}</p>
                  </div>
                </label>
              );
            })}
          </div>

          {/* Admin Password Confirmation */}
          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                Konfirmasi Password Admin (Wajib untuk Keamanan)
              </label>
              <input
                type="password"
                required
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                placeholder="Masukkan password akun Admin Anda saat ini"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
              />
            </div>
            <button
              type="submit"
              disabled={resetting || selectedResetTables.length === 0 || !resetPassword}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-4 h-4" />
              {resetting ? 'Mereset Database...' : `Reset ${selectedResetTables.length} Tabel Terpilih`}
            </button>
          </div>
        </form>
      )}

      {/* Modal Tambah / Edit Siswa */}
      {studentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                {studentModal.idSiswa ? 'Edit Data & Akun Siswa' : 'Tambah Siswa Baru'}
              </h3>
              <button type="button" onClick={() => setStudentModal(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleSaveStudent} className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">NIS</label>
                <input
                  required
                  value={studentModal.nis ?? ''}
                  onChange={(e) => setStudentModal({ ...studentModal, nis: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">NISN</label>
                <input
                  value={studentModal.nisn ?? ''}
                  onChange={(e) => setStudentModal({ ...studentModal, nisn: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Nama Lengkap</label>
                <input
                  required
                  value={studentModal.namaLengkap ?? ''}
                  onChange={(e) => setStudentModal({ ...studentModal, namaLengkap: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Jenis Kelamin</label>
                <select
                  value={studentModal.jenisKelamin ?? 'L'}
                  onChange={(e) => setStudentModal({ ...studentModal, jenisKelamin: e.target.value as 'L' | 'P' })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="L">Laki-laki</option>
                  <option value="P">Perempuan</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Kelas</label>
                <select
                  required
                  value={studentModal.idKelas ?? ''}
                  onChange={(e) => setStudentModal({ ...studentModal, idKelas: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {classes.map((k) => (
                    <option key={k.idKelas} value={k.idKelas}>
                      Kelas {k.namaKelas}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Orang Tua / Wali</label>
                <input
                  value={studentModal.namaOrangTua ?? ''}
                  onChange={(e) => setStudentModal({ ...studentModal, namaOrangTua: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">No. HP / WhatsApp Orang Tua</label>
                <input
                  value={studentModal.noTelpOrangTua ?? ''}
                  onChange={(e) => setStudentModal({ ...studentModal, noTelpOrangTua: e.target.value })}
                  placeholder="Contoh: 081234567890"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Dipakai otomatis saat mengirim laporan keuangan via WhatsApp ke orang tua.
                </p>
              </div>

              {studentModal.idSiswa ? (
                <>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">Status Siswa</label>
                    <select
                      value={studentModal.status ?? 'AKTIF'}
                      onChange={(e) =>
                        setStudentModal({
                          ...studentModal,
                          status: e.target.value as StudentWithBalance['status'],
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="AKTIF">AKTIF</option>
                      <option value="LULUS">LULUS</option>
                      <option value="PINDAH">PINDAH</option>
                      <option value="NONAKTIF">NONAKTIF</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-[#1769E8]" />
                        Akun Login Siswa
                      </div>
                      <span className="font-mono text-[11px] text-slate-600">
                        {studentModal.linkedUsername
                          ? `Username: ${studentModal.linkedUsername}`
                          : `Belum ada akun (mode ${studentLoginMode})`}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Status Akun Login</label>
                        <select
                          value={studentModal.accountStatus ?? studentModal.linkedAccountStatus ?? 'AKTIF'}
                          onChange={(e) =>
                            setStudentModal({
                              ...studentModal,
                              accountStatus: e.target.value as 'AKTIF' | 'NONAKTIF',
                            })
                          }
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="AKTIF">AKTIF</option>
                          <option value="NONAKTIF">NONAKTIF</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Reset Password Baru (Opsional)</label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            minLength={6}
                            value={studentModal.newPassword ?? ''}
                            onChange={(e) => setStudentModal({ ...studentModal, newPassword: e.target.value })}
                            placeholder="Min. 6 karakter"
                            className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-lg font-mono bg-white"
                          />
                          <button
                            type="button"
                            title="Buat password acak"
                            onClick={() =>
                              setStudentModal({ ...studentModal, newPassword: generateUniquePassword(10) })
                            }
                            className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 text-slate-700 shrink-0"
                          >
                            <Shuffle className="w-3.5 h-3.5" />
                          </button>
                          {studentModal.newPassword && (
                            <button
                              type="button"
                              title="Salin password"
                              onClick={() => {
                                navigator.clipboard.writeText(studentModal.newPassword ?? '').then(() => {
                                  onNotify('Password baru siswa disalin.', 'success');
                                });
                              }}
                              className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 text-slate-700 shrink-0"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Kosongkan kolom password jika tidak ingin mengganti password. Password disimpan dalam bentuk terenkripsi (hash), tidak pernah plaintext.
                    </p>
                  </div>
                </>
              ) : (
                <div className="sm:col-span-2 p-3.5 rounded-xl bg-blue-50/60 border border-blue-100 space-y-2">
                  <label className="block font-semibold text-[#123B75]">
                    Password Awal Akun Siswa (Opsional)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      minLength={6}
                      value={studentModal.initialPassword ?? ''}
                      onChange={(e) => setStudentModal({ ...studentModal, initialPassword: e.target.value })}
                      placeholder={`Min. 6 karakter (username otomatis pakai ${studentLoginMode})`}
                      className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-lg font-mono bg-white"
                    />
                    <button
                      type="button"
                      title="Buat password acak"
                      onClick={() =>
                        setStudentModal({ ...studentModal, initialPassword: generateUniquePassword(10) })
                      }
                      className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 text-slate-700 shrink-0"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                    </button>
                    {studentModal.initialPassword && (
                      <button
                        type="button"
                        title="Salin password"
                        onClick={() => {
                          navigator.clipboard.writeText(studentModal.initialPassword ?? '').then(() => {
                            onNotify('Password awal siswa disalin.', 'success');
                          });
                        }}
                        className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white hover:bg-slate-100 text-slate-700 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Jika diisi, akun login siswa dibuat otomatis memakai <strong>{studentLoginMode}</strong> dan password tidak boleh sama dengan Admin/Bendahara.
                  </p>
                </div>
              )}

              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setStudentModal(null)} className="px-4 py-2 border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button type="submit" className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg hover:bg-blue-800">
                  Simpan Siswa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Reset Password Siswa (Satu Kali Tampil) */}
      {resetPwTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md overflow-hidden shadow-xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <h3 className="text-sm font-semibold text-[#123B75] flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-600" />
                Reset Password Akun Siswa
              </h3>
              <button
                type="button"
                onClick={() => {
                  setResetPwTarget(null);
                  setResetPwResult(null);
                }}
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 text-xs space-y-4">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-0.5">
                <div className="font-semibold text-slate-900">{resetPwTarget.namaLengkap}</div>
                <div className="text-slate-600 font-mono text-[11px]">
                  NIS: {resetPwTarget.nis} · Username: {resetPwTarget.linkedUsername || `otomatis (${studentLoginMode})`}
                </div>
              </div>

              {resetPwResult ? (
                <div className="space-y-3">
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                    <div className="font-semibold text-emerald-900">
                      Password Baru Berhasil Dibuat (Tampil Satu Kali)
                    </div>
                    <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-lg px-3 py-2">
                      <span className="font-mono text-sm font-bold text-[#123B75] select-all">
                        {resetPwResult.newPassword}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(resetPwResult.newPassword).then(() => {
                            onNotify('Password baru disalin ke clipboard.', 'success');
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#123B75] text-white rounded-md hover:bg-[#0D2B57] cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        Salin
                      </button>
                    </div>
                    <p className="text-[11px] text-emerald-800 leading-relaxed">
                      Bagikan kredensial ini kepada siswa/orang tua secara aman. Password disimpan dalam bentuk hash terenkripsi di server dan aktivitas reset telah dicatat di Audit Log.
                    </p>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setResetPwTarget(null);
                        setResetPwResult(null);
                      }}
                      className="px-4 py-2 bg-[#123B75] text-white font-semibold rounded-lg hover:bg-[#0D2B57] cursor-pointer"
                    >
                      Selesai &amp; Tutup
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmitResetPassword} className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setResetPwMode('AUTO')}
                      className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer ${
                        resetPwMode === 'AUTO'
                          ? 'bg-[#123B75] text-white border-[#123B75]'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      Buat Otomatis
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetPwMode('MANUAL')}
                      className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer ${
                        resetPwMode === 'MANUAL'
                          ? 'bg-[#123B75] text-white border-[#123B75]'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      Input Manual
                    </button>
                  </div>

                  {resetPwMode === 'MANUAL' ? (
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Password Baru (min. 6 karakter)</label>
                      <input
                        type="text"
                        required
                        minLength={6}
                        value={resetPwInput}
                        onChange={(e) => setResetPwInput(e.target.value)}
                        placeholder="Masukkan password baru unik"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-[11px] text-[#123B75]">
                      Sistem akan membuat password acak aman 10 karakter yang berbeda dari akun Admin/Bendahara, langsung meng-hash ke database, dan menampilkannya satu kali untuk Anda bagikan.
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setResetPwTarget(null)}
                      className="px-4 py-2 border border-slate-300 rounded-lg cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={resetPwBusy}
                      className="px-4 py-2 bg-amber-600 text-white font-semibold rounded-lg hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                    >
                      {resetPwBusy ? 'Memproses...' : 'Reset Password'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Import Data Siswa CSV */}
      {csvImportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Upload className="w-4 h-4 text-[#1769E8]" />
                Import Data Siswa &amp; Akun Login (CSV)
              </h3>
              <button type="button" onClick={() => setCsvImportModalOpen(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-100 text-slate-700 space-y-1.5">
                <div className="font-semibold text-[#123B75]">Format Kolom CSV Wajib:</div>
                <div className="font-mono text-[11px] bg-white px-2.5 py-1.5 rounded border border-blue-100 break-all">
                  NIS,NISN,NAMA_SISWA,KELAS,NAMA_ORANG_TUA,NO_HP_ORANG_TUA,PASSWORD
                </div>
                <p className="text-[11px] text-slate-600">
                  Isi <strong>NO_HP_ORANG_TUA</strong> (alias: <span className="font-mono">NO_HP</span> / <span className="font-mono">NO_WA</span>) dengan nomor WhatsApp orang tua (format <span className="font-mono">08xx</span>, <span className="font-mono">+628xx</span>, atau <span className="font-mono">8xx</span> otomatis dinormalisasi). Mode username aktif: <strong className="text-[#123B75]">{studentLoginMode}</strong>. Password dari kolom <strong>PASSWORD</strong> langsung di-hash aman sebelum disimpan.
                </p>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-200 bg-amber-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={csvOverwriteDuplicates}
                  onChange={(e) => setCsvOverwriteDuplicates(e.target.checked)}
                  className="mt-0.5 accent-amber-600"
                />
                <div className="text-[11px] text-amber-950">
                  <div className="font-semibold">Perbarui data siswa lama jika terjadi duplikasi NIS / NISN</div>
                  <div className="text-amber-800 mt-0.5">
                    Secara default tidak dicentang agar data lama aman dan baris duplikat otomatis dilewati.
                  </div>
                </div>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    void downloadAuthenticatedFile('/api/students/import-template', 'template-import-siswa-sitab.csv').catch(
                      (err) => onNotify(err instanceof Error ? err.message : 'Gagal mengunduh template.', 'error')
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh Template CSV
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCsvImportModalOpen(false)}
                    className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700"
                  >
                    Tutup
                  </button>
                  <label
                    className={`inline-flex items-center gap-1.5 px-4 py-2 bg-[#1769E8] text-white font-semibold rounded-lg hover:bg-[#123B75] cursor-pointer ${
                      csvUploading ? 'opacity-60 pointer-events-none' : ''
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {csvUploading ? 'Memproses...' : 'Pilih & Upload CSV'}
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleImportCsv}
                      disabled={csvUploading}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus / Nonaktifkan Siswa */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <AlertTriangle className={`w-4 h-4 ${deleteTarget.hasFinancialHistory ? 'text-amber-600' : 'text-red-600'}`} />
                {deleteTarget.hasFinancialHistory ? 'Nonaktifkan Siswa' : 'Konfirmasi Hapus Siswa'}
              </h3>
              <button type="button" onClick={() => setDeleteTarget(null)} disabled={deletingStudent}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-700">
              <p>
                Anda memilih aksi hapus untuk siswa <strong>{deleteTarget.namaLengkap}</strong> (<span className="font-mono">{deleteTarget.nis}</span> · Kelas {deleteTarget.namaKelas}).
              </p>
              {deleteTarget.hasFinancialHistory ? (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 leading-relaxed">
                  <strong>Perlindungan Riwayat Transaksi:</strong> Siswa ini sudah memiliki riwayat tabungan, penarikan, atau pembayaran SPP. Data tidak akan dihapus permanen, melainkan <strong>dinonaktifkan (status NONAKTIF)</strong> dan akses login dinonaktifkan agar seluruh riwayat keuangan tetap utuh.
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-900 leading-relaxed">
                  Siswa ini belum memiliki riwayat transaksi keuangan. Data siswa, cache saldo, tagihan SPP belum dibayar, serta akun login siswa tunggal yang terhubung akan <strong>dihapus permanen</strong>.
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={deletingStudent}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deletingStudent}
                  onClick={() => void handleConfirmDeleteStudent()}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-white font-semibold rounded-lg disabled:opacity-50 ${
                    deleteTarget.hasFinancialHistory
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-red-700 hover:bg-red-800'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deletingStudent
                    ? 'Memproses...'
                    : deleteTarget.hasFinancialHistory
                      ? 'Nonaktifkan Siswa'
                      : 'Hapus Permanen'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tambah Kelas */}
      {classModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Tambah Kelas Baru</h3>
              <button type="button" onClick={() => setClassModal(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleSaveClass} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Kelas (contoh: 9B)</label>
                <input
                  required
                  value={newKelasName}
                  onChange={(e) => setNewKelasName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Wali Kelas</label>
                <input
                  required
                  value={newWaliKelas}
                  onChange={(e) => setNewWaliKelas(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setClassModal(false)} className="px-4 py-2 border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button type="submit" className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg">
                  Simpan Kelas
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Tambah Pengguna */}
      {userModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Tambah Akun Pengguna</h3>
              <button type="button" onClick={() => setUserModal(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleSaveUser} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Username</label>
                  <input
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Peran</label>
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="SISWA">Siswa / Orang Tua</option>
                    <option value="BENDAHARA">Bendahara</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Lengkap</label>
                <input
                  required
                  value={newUserNama}
                  onChange={(e) => setNewUserNama(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Password Unik (min. 6)</label>
                  <div className="flex gap-1.5">
                    <input
                      type={showNewUserPass ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={newUserPass}
                      onChange={(e) => setNewUserPass(e.target.value)}
                      placeholder="Berbeda tiap akun"
                      className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                    <button
                      type="button"
                      title="Buat password acak unik"
                      onClick={() => {
                        const pw = generateUniquePassword(10);
                        setNewUserPass(pw);
                        setShowNewUserPass(true);
                      }}
                      className="px-2.5 py-2 border border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                    </button>
                    {newUserPass && (
                      <button
                        type="button"
                        title="Salin password"
                        onClick={() => {
                          navigator.clipboard.writeText(newUserPass).then(() => {
                            onNotify(`Password untuk ${newUsername || 'akun baru'} disalin.`, 'success');
                          });
                        }}
                        className="px-2.5 py-2 border border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Password orang tua tidak boleh sama dengan Admin atau Bendahara.
                  </p>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">No. Telepon</label>
                  <input
                    value={newUserPhone}
                    onChange={(e) => setNewUserPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
              {newUserRole === 'SISWA' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Hubungkan ke Siswa (bisa pilih lebih dari 1 anak)
                  </label>
                  <div className="border border-slate-200 rounded-lg max-h-40 overflow-y-auto divide-y divide-slate-100">
                    {students.map((s) => {
                      const checked = newUserStudents.includes(s.idSiswa);
                      return (
                        <label key={s.idSiswa} className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setNewUserStudents((prev) =>
                                checked ? prev.filter((id) => id !== s.idSiswa) : [...prev, s.idSiswa]
                              )
                            }
                          />
                          <span>
                            {s.namaLengkap} <span className="text-slate-400">({s.namaKelas} · {s.nis})</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setUserModal(false)} className="px-4 py-2 border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button type="submit" className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg">
                  Simpan Akun
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Edit Pengguna & Atur Password Unik */}
      {editUserTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                Atur Password &amp; Data — <span className="font-mono text-blue-700">{editUserTarget.username}</span>
              </h3>
              <button type="button" onClick={() => setEditUserTarget(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleUpdateUser} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Lengkap</label>
                <input
                  required
                  value={editUserNama}
                  onChange={(e) => setEditUserNama(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">No. Telepon</label>
                <input
                  value={editUserPhone}
                  onChange={(e) => setEditUserPhone(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Password Baru Unik ({labelRole(editUserTarget.role)})
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    minLength={6}
                    value={editUserNewPass}
                    onChange={(e) => setEditUserNewPass(e.target.value)}
                    placeholder="Kosongkan jika tidak ingin mengubah password"
                    className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <button
                    type="button"
                    title="Buat password acak unik"
                    onClick={() => setEditUserNewPass(generateUniquePassword(10))}
                    className="inline-flex items-center gap-1 px-2.5 py-2 border border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    Acak
                  </button>
                  {editUserNewPass && (
                    <button
                      type="button"
                      title="Salin password"
                      onClick={() => {
                        navigator.clipboard.writeText(editUserNewPass).then(() => {
                          onNotify(`Password baru untuk ${editUserTarget.username} disalin.`, 'success');
                        });
                      }}
                      className="px-2.5 py-2 border border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  {editUserTarget.role === 'SISWA'
                    ? 'Password setiap orang tua harus berbeda dari password Admin dan Bendahara.'
                    : editUserTarget.role === 'BENDAHARA'
                      ? 'Password Bendahara tidak boleh sama dengan password Admin.'
                      : 'Gunakan password kuat minimal 6 karakter.'}
                </p>
              </div>
              {editUserTarget.role === 'SISWA' && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1.5">
                    Hubungkan ke Siswa (bisa lebih dari 1 anak)
                  </label>
                  <div className="border border-slate-200 rounded-lg max-h-40 overflow-y-auto divide-y divide-slate-100">
                    {students.map((s) => {
                      const checked = editUserStudents.includes(s.idSiswa);
                      return (
                        <label key={s.idSiswa} className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setEditUserStudents((prev) =>
                                checked ? prev.filter((id) => id !== s.idSiswa) : [...prev, s.idSiswa]
                              )
                            }
                          />
                          <span>
                            {s.namaLengkap} <span className="text-slate-400">({s.namaKelas} · {s.nis})</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditUserTarget(null)} className="px-4 py-2 border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button type="submit" className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg">
                  Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
