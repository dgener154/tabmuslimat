import { useEffect, useState } from 'react';
import JSZip from 'jszip';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  FileCode2,
  FolderOpen,
  Globe,
  Play,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { AuditLogRecord, TestScenarioResult } from '../../shared/types.ts';
import { apiFetch, downloadAuthenticatedFile } from '../lib/api.ts';
import { formatDateTimeWIB } from '../lib/format.ts';
import {
  buildSubdomainPackageFiles,
  normalizeTargetUrl,
  type SubdomainAccessMode,
} from '../lib/subdomainPackage.ts';
import { TablePagination, usePagination } from './TablePagination.tsx';

interface GasFile {
  name: string;
  size: number;
  lines: number;
  content: string;
}

interface HealthData {
  databaseConnected: boolean;
  timezone: string;
  serverTimeWib: string;
  version: string;
  storageBytes: number;
  tables: Array<{ name: string; rows: number }>;
  integrity: {
    valid: boolean;
    checkedStudents: number;
    mismatches: Array<{ idSiswa: string; cached: number; ledger: number }>;
  };
  driveFolderMap: Record<string, string>;
}

interface TestSuiteResponse {
  total: number;
  passed: number;
  failed: number;
  executedAt: string;
  scenarios: TestScenarioResult[];
}

export function SystemToolsView({ onNotify }: { onNotify: (msg: string, type?: 'success' | 'error') => void }) {
  const [tab, setTab] = useState<'HEALTH' | 'TESTS' | 'AUDIT' | 'GAS' | 'SUBDOMAIN'>('HEALTH');
  const [health, setHealth] = useState<HealthData | null>(null);
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [auditModul, setAuditModul] = useState('ALL');
  const auditPager = usePagination(logs, 10);
  const [testResult, setTestResult] = useState<TestSuiteResponse | null>(null);
  const [runningTests, setRunningTests] = useState(false);

  const [gasFiles, setGasFiles] = useState<GasFile[]>([]);
  const [selectedGasFile, setSelectedGasFile] = useState<string>('Code.gs');
  const [gasUrl, setGasUrl] = useState('');
  const [pingResult, setPingResult] = useState<string>('');
  const [showGasGuide, setShowGasGuide] = useState(false);
  const [gasGuideDocs, setGasGuideDocs] = useState<Array<{ name: string; content: string }>>([]);

  const [subTargetUrl, setSubTargetUrl] = useState('');
  const [subMode, setSubMode] = useState<SubdomainAccessMode>('PROXY');
  const [subSchoolName, setSubSchoolName] = useState('SITAB Sekolah');
  const [subVerifySsl, setSubVerifySsl] = useState(true);
  const [selectedSubFile, setSelectedSubFile] = useState<string>('config.php');

  const loadHealth = async () => {
    try {
      const h = await apiFetch<HealthData>('/api/system/health');
      setHealth(h);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memeriksa koneksi database.', 'error');
    }
  };

  const loadAudit = async () => {
    try {
      const res = await apiFetch<{ logs: AuditLogRecord[] }>(`/api/audit-logs?modul=${auditModul}`);
      setLogs(res.logs);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat audit log.', 'error');
    }
  };

  const loadGas = async () => {
    try {
      const [filesRes, setRes] = await Promise.all([
        apiFetch<{
          files: GasFile[];
          guide?: { includedModules?: number; docs?: Array<{ name: string; content: string }> } | null;
        }>('/api/gas/files'),
        apiFetch<{ pengaturan: { gasWebAppUrl?: string } }>('/api/settings'),
      ]);
      setGasFiles(filesRes.files);
      setGasGuideDocs(filesRes.guide?.docs ?? []);
      setGasUrl(setRes.pengaturan.gasWebAppUrl ?? '');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat paket Google Apps Script.', 'error');
    }
  };

  useEffect(() => {
    if (tab === 'HEALTH') void loadHealth();
    else if (tab === 'AUDIT') void loadAudit();
    else if (tab === 'GAS') void loadGas();
    else if (tab === 'SUBDOMAIN') {
      void apiFetch<{ pengaturan: { namaSekolah?: string } }>('/api/settings')
        .then((res) => {
          if (res.pengaturan?.namaSekolah) setSubSchoolName(res.pengaturan.namaSekolah);
        })
        .catch(() => {});
    }
  }, [tab, auditModul]);

  const handleRebuildSaldo = async () => {
    try {
      await apiFetch('/api/system/rebuild-saldo', { method: 'POST' });
      onNotify('Cache saldo seluruh siswa berhasil disinkronkan dari buku besar.', 'success');
      await loadHealth();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyinkronkan saldo.', 'error');
    }
  };

  const handleRunTests = async () => {
    setRunningTests(true);
    try {
      const res = await apiFetch<TestSuiteResponse>('/api/system/run-tests', { method: 'POST' });
      setTestResult(res);
      onNotify(`Pengujian selesai: ${res.passed}/${res.total} skenario lulus.`, res.failed === 0 ? 'success' : 'error');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menjalankan pengujian.', 'error');
    } finally {
      setRunningTests(false);
    }
  };

  const handleDownloadGasZip = async () => {
    try {
      const zip = new JSZip();
      const folder = zip.folder('SITAB_GAS');
      gasFiles.forEach((f) => folder?.file(f.name, f.content));
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'SITAB_GAS_2_File.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      onNotify('Paket 2 file (Code.gs & Index.html) berhasil diunduh (.zip).', 'success');
    } catch {
      onNotify('Gagal mengemas file ZIP.', 'error');
    }
  };

  const handleDownloadSingleGasFile = (file: GasFile) => {
    const mime = file.name.endsWith('.html') ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8';
    const blob = new Blob([file.content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    onNotify(`${file.name} berhasil diunduh.`, 'success');
  };

  const handleTestGasUrl = async () => {
    setPingResult('Menguji koneksi...');
    try {
      const res = await apiFetch<{ reachable: boolean; status: number; preview: string }>(
        '/api/gas/test-connection',
        { method: 'POST', body: JSON.stringify({ gasWebAppUrl: gasUrl }) }
      );
      setPingResult(`Status ${res.status}: ${res.preview}`);
      onNotify('URL Google Apps Script merespons.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungi GAS.';
      setPingResult(msg);
      onNotify(msg, 'error');
    }
  };

  const activeGasFile = gasFiles.find((f) => f.name === selectedGasFile) ?? gasFiles[0] ?? null;

  const subPackageFiles = buildSubdomainPackageFiles({
    targetAppUrl: subTargetUrl,
    accessMode: subMode,
    appTitle: `SITAB — ${subSchoolName}`,
    schoolName: subSchoolName,
    verifySsl: subVerifySsl,
  });
  const activeSubFile = subPackageFiles.find((f) => f.name === selectedSubFile) ?? subPackageFiles[0];
  const subNormalizedTarget = normalizeTargetUrl(subTargetUrl);
  const subIsGithubUrl = /^https?:\/\/(www\.)?github\.com(\/|$)/i.test(subNormalizedTarget);

  const handleDownloadSubdomainZip = async () => {
    try {
      const zip = new JSZip();
      for (const f of subPackageFiles) {
        zip.file(f.name, f.content);
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'SITAB_Subdomain_Hosting.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      onNotify('Paket akses subdomain (SITAB_Subdomain_Hosting.zip) berhasil diunduh.', 'success');
    } catch {
      onNotify('Gagal mengemas file ZIP subdomain.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Audit Log, Database &amp; Paket Deployment</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Pemeriksaan integritas 12 tabel, 26 skenario pengujian sistem, backup data, paket Google Apps Script, serta paket akses subdomain cPanel/File Manager.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {[
          { k: 'HEALTH' as const, l: 'Database & Drive' },
          { k: 'TESTS' as const, l: 'Pengujian 26 Skenario' },
          { k: 'AUDIT' as const, l: 'Audit Log' },
          { k: 'GAS' as const, l: 'Paket Google Apps Script' },
          { k: 'SUBDOMAIN' as const, l: 'Paket Subdomain Hosting' },
        ].map((t) => (
          <button
            key={t.k}
            type="button"
            onClick={() => setTab(t.k)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === t.k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.l}
          </button>
        ))}
      </div>

      {/* HEALTH */}
      {tab === 'HEALTH' && health && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Database className="w-5 h-5 text-blue-700 mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  Koneksi Database Aktif · Integritas Saldo{' '}
                  <span className={health.integrity.valid ? 'text-emerald-700' : 'text-red-700'}>
                    {health.integrity.valid ? '100% Konsisten' : `${health.integrity.mismatches.length} Selisih`}
                  </span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Zona waktu {health.timezone} · {health.integrity.checkedStudents} siswa diperiksa · Ukuran penyimpanan{' '}
                  {(health.storageBytes / 1024).toFixed(1)} KB
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleRebuildSaldo}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Sinkronkan Cache Saldo
              </button>
              <button
                type="button"
                onClick={() => downloadAuthenticatedFile('/api/system/backup', 'SITAB_BACKUP.json')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Backup Data (.json)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-3">Struktur 12 Tabel Database</h2>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {health.tables.map((t) => (
                  <div key={t.name} className="flex items-center justify-between py-1.5 px-3 rounded-lg bg-slate-50 border border-slate-100">
                    <span className="font-mono text-slate-700">{t.name}</span>
                    <span className="font-mono font-semibold text-slate-900">{t.rows}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center gap-2 mb-3">
                <FolderOpen className="w-4 h-4 text-blue-700" />
                <h2 className="text-sm font-semibold text-slate-900">Peta Struktur Folder Google Drive</h2>
              </div>
              <div className="space-y-1.5 text-xs font-mono text-slate-600">
                {Object.values(health.driveFolderMap).map((pathStr) => (
                  <div key={pathStr} className="py-1 px-2.5 bg-slate-50 rounded border border-slate-100">
                    {pathStr}/
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 26 SCENARIO TESTS */}
      {tab === 'TESTS' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-blue-700 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">Pengujian Otomatis 26 Skenario Wajib SITAB</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Berjalan pada database simulasi terisolasi tanpa mengubah data operasional sekolah Anda.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={runningTests}
              onClick={handleRunTests}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {runningTests ? 'Menjalankan Uji...' : 'Jalankan 26 Skenario Uji'}
            </button>
          </div>

          {testResult && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between text-xs bg-slate-50">
                <span className="font-semibold text-slate-900">
                  Hasil Uji: {testResult.passed} / {testResult.total} Lulus
                </span>
                <span className="text-slate-500">{formatDateTimeWIB(testResult.executedAt)}</span>
              </div>
              <div className="divide-y divide-slate-100">
                {testResult.scenarios.map((s) => (
                  <div key={s.id} className="px-5 py-2.5 flex items-start justify-between gap-4 text-xs">
                    <div className="flex items-start gap-2.5">
                      {s.lulus ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
                      )}
                      <div>
                        <div className="font-medium text-slate-900">
                          {s.id}. {s.nama} <span className="text-slate-400 font-normal">· {s.kategori}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{s.detail}</div>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 shrink-0">{s.durasiMs} ms</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* AUDIT LOG */}
      {tab === 'AUDIT' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <select
              value={auditModul}
              onChange={(e) => setAuditModul(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">Semua Modul</option>
              <option value="AUTH">AUTH</option>
              <option value="TRANSAKSI">TRANSAKSI</option>
              <option value="PENARIKAN">PENARIKAN</option>
              <option value="SISWA">SISWA</option>
              <option value="PENGGUNA">PENGGUNA</option>
              <option value="PENGATURAN">PENGATURAN</option>
              <option value="RBAC">RBAC</option>
              <option value="DATABASE">DATABASE</option>
            </select>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Waktu (WIB)</th>
                    <th className="py-2.5 px-3">Pengguna</th>
                    <th className="py-2.5 px-3">Modul &amp; Aksi</th>
                    <th className="py-2.5 px-3">Detail Aktivitas</th>
                    <th className="py-2.5 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditPager.pageItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        Belum ada catatan audit pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    auditPager.pageItems.map((l) => (
                      <tr key={l.idAudit}>
                      <td className="py-2 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {formatDateTimeWIB(l.waktu)}
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-mono font-medium">{l.username}</div>
                        <div className="text-[11px] text-slate-400">{l.role}</div>
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-800">{l.aksi}</div>
                        <div className="text-[11px] text-slate-400">{l.modul}</div>
                      </td>
                      <td className="py-2 px-3 text-slate-600 max-w-md">{l.detail}</td>
                      <td className="py-2 px-4 text-right font-medium whitespace-nowrap">
                        <span
                          className={
                            l.status === 'BERHASIL'
                              ? 'text-emerald-700'
                              : l.status === 'DITOLAK'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }
                        >
                          {l.status}
                        </span>
                      </td>
                    </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={auditPager.page}
              totalPages={auditPager.totalPages}
              totalItems={auditPager.total}
              shownCount={auditPager.pageItems.length}
              pageSize={auditPager.pageSize}
              itemLabel="log audit"
              onPageChange={auditPager.setPage}
              onPageSizeChange={auditPager.setPageSize}
            />
          </div>
        </div>
      )}

      {/* GAS PACKAGE */}
      {tab === 'GAS' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="flex-1 max-w-xl">
              <h2 className="text-sm font-bold text-slate-900">Koneksi Opsional Web App Google Apps Script</h2>
              <p className="text-xs text-slate-500 mt-0.5 mb-2">
                Masukkan URL deployment <span className="font-mono">https://script.google.com/macros/s/.../exec</span> untuk menguji koneksi ke Google Spreadsheet &amp; Drive live Anda.
              </p>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={gasUrl}
                  onChange={(e) => setGasUrl(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleTestGasUrl}
                  className="px-3.5 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 whitespace-nowrap"
                >
                  Uji Koneksi
                </button>
              </div>
              {pingResult && <div className="text-[11px] font-mono text-slate-600 mt-2">{pingResult}</div>}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowGasGuide((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                Panduan Instalasi
                {showGasGuide ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={handleDownloadGasZip}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Unduh 2 File (.zip)
              </button>
            </div>
          </div>

          {showGasGuide && (
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-5 space-y-3 text-xs text-slate-700">
              <div className="font-bold text-[#123B75] flex items-center gap-2">
                <BookOpen className="w-4 h-4" />
                Panduan Instalasi Cepat (Opsional — Versi 2 File)
              </div>
              <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                <li>
                  Buka <span className="font-mono text-[#123B75]">https://script.google.com</span> dan klik <strong>Proyek baru</strong>.
                </li>
                <li>
                  Salin seluruh isi <strong>Code.gs</strong> ke file <span className="font-mono">Code.gs</span> bawaan proyek.
                </li>
                <li>
                  Buat 1 file HTML baru bernama <span className="font-mono font-semibold">Index</span> (otomatis menjadi <span className="font-mono">Index.html</span>), lalu salin seluruh isi <strong>Index.html</strong>.
                </li>
                <li>
                  Di toolbar atas pilih fungsi <span className="font-mono font-semibold">initializeSitabSystem</span> lalu klik <strong>Jalankan</strong> untuk membuat Spreadsheet &amp; folder Google Drive otomatis.
                </li>
                <li>
                  Klik <strong>Terapkan → Deployment baru → Aplikasi Web</strong>, atur akses sesuai kebutuhan sekolah, lalu buka URL Web App untuk membuat password Admin pertama kali.
                </li>
              </ol>
              {gasGuideDocs.length > 0 && (
                <div className="pt-2 border-t border-blue-200/80 space-y-2">
                  {gasGuideDocs.map((doc) => (
                    <details key={doc.name} className="bg-white border border-blue-100 rounded-lg overflow-hidden">
                      <summary className="px-3 py-2 font-mono text-[11px] font-semibold text-[#123B75] cursor-pointer hover:bg-blue-50/50">
                        {doc.name}
                      </summary>
                      <pre className="p-3 text-[11px] font-mono text-slate-700 whitespace-pre-wrap overflow-auto max-h-60 border-t border-blue-100 bg-slate-50">
                        {doc.content}
                      </pre>
                    </details>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 h-fit">
              <div className="px-1 text-[11px] font-semibold text-slate-500">
                File Paket GAS ({gasFiles.length} file)
              </div>
              {gasFiles.map((f) => {
                const isActive = activeGasFile?.name === f.name;
                return (
                  <button
                    key={f.name}
                    type="button"
                    onClick={() => setSelectedGasFile(f.name)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs rounded-lg border text-left transition-colors ${
                      isActive
                        ? 'bg-blue-50 text-[#123B75] border-blue-200 font-semibold'
                        : 'text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 font-mono truncate">
                      <FileCode2 className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#1769E8]' : 'text-slate-400'}`} />
                      {f.name}
                    </span>
                    <span className="text-[10px] text-slate-500 shrink-0 text-right leading-tight">
                      <div>{f.lines} brs</div>
                      <div>{(f.size / 1024).toFixed(1)} KB</div>
                    </span>
                  </button>
                );
              })}
              <p className="px-1 pt-1 text-[10px] text-slate-500 leading-relaxed">
                Seluruh modul backend sudah digabung ke <strong>Code.gs</strong>, dan CSS serta JavaScript sudah disatukan ke <strong>Index.html</strong>.
              </p>
            </div>

            <div className="lg:col-span-3 bg-slate-950 text-slate-100 rounded-xl overflow-hidden border border-slate-800">
              {activeGasFile && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900 border-b border-slate-800 text-xs">
                    <span className="font-mono font-medium text-blue-300">
                      {activeGasFile.name} · {activeGasFile.lines} baris · {(activeGasFile.size / 1024).toFixed(1)} KB
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDownloadSingleGasFile(activeGasFile)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded text-[11px] text-slate-100"
                      >
                        <Download className="w-3 h-3" />
                        Unduh
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(activeGasFile.content).then(() => {
                            onNotify(`Isi ${activeGasFile.name} disalin ke clipboard.`, 'success');
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded text-[11px] text-slate-100"
                      >
                        <Copy className="w-3 h-3" />
                        Salin Kode
                      </button>
                    </div>
                  </div>
                  <pre className="p-4 text-[11px] font-mono leading-relaxed overflow-auto max-h-[520px]">
                    <code>{activeGasFile.content}</code>
                  </pre>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBDOMAIN HOSTING PACKAGE */}
      {tab === 'SUBDOMAIN' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Globe className="w-4 h-4 text-blue-700" />
                  Paket Akses Subdomain Hosting (Siap Ekstrak di File Manager)
                </h2>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Unduh paket ZIP berisi <span className="font-mono">index.php</span>, <span className="font-mono">config.php</span>, <span className="font-mono">.htaccess</span>, dan panduan instalasi untuk diunggah serta diekstrak ke folder subdomain cPanel Anda. Seluruh penyimpanan database tetap berjalan di server utama.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadSubdomainZip}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Unduh Paket Subdomain (.zip)
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  URL Server Aplikasi SITAB Aktif (TARGET_APP_URL)
                </label>
                <input
                  type="url"
                  value={subTargetUrl}
                  onChange={(e) => setSubTargetUrl(e.target.value)}
                  placeholder="https://sitab-sekolah.run.app"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                {subIsGithubUrl ? (
                  <p className="text-[11px] text-red-700 mt-1">
                    Link GitHub hanya menyimpan kode sumber. Isi dengan URL server aplikasi yang sedang berjalan (hasil Publish / Cloud Run / Node.js hosting).
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Boleh dikosongkan dulu lalu diisi nanti di file <span className="font-mono">config.php</span> setelah diekstrak.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Mode Akses Subdomain
                </label>
                <select
                  value={subMode}
                  onChange={(e) => setSubMode(e.target.value as SubdomainAccessMode)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="PROXY">PROXY — URL tetap di subdomain (Disarankan, butuh PHP cURL)</option>
                  <option value="IFRAME">IFRAME — Tampilan layar penuh di dalam subdomain</option>
                  <option value="REDIRECT">REDIRECT — Arahkan langsung ke URL server utama</option>
                </select>
                <label className="mt-2 inline-flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={subVerifySsl}
                    onChange={(e) => setSubVerifySsl(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Verifikasi sertifikat SSL server utama (disarankan tetap aktif)
                </label>
              </div>
            </div>

            <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-4 text-xs text-slate-700 space-y-1.5">
              <div className="font-semibold text-[#123B75]">Langkah singkat setelah mengunduh:</div>
              <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                <li>Buka <strong>cPanel → File Manager</strong> lalu masuk ke folder subdomain Anda (mis. <span className="font-mono">public_html/tabungan</span>).</li>
                <li>Klik <strong>Upload</strong>, unggah <span className="font-mono">SITAB_Subdomain_Hosting.zip</span>, lalu klik kanan → <strong>Extract</strong>.</li>
                <li>Pastikan file tersembunyi <span className="font-mono">.htaccess</span> ikut terekstrak, dan isi <span className="font-mono">TARGET_APP_URL</span> di <span className="font-mono">config.php</span>.</li>
                <li>Cek kesiapan melalui <span className="font-mono">https://subdomain-anda.com/?__sitab_check=1</span> sebelum membuka halaman utama.</li>
              </ol>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 h-fit">
              <div className="px-1 text-[11px] font-semibold text-slate-500">
                Isi Paket ZIP ({subPackageFiles.length} file)
              </div>
              {subPackageFiles.map((f) => {
                const isActive = activeSubFile.name === f.name;
                return (
                  <button
                    key={f.name}
                    type="button"
                    onClick={() => setSelectedSubFile(f.name)}
                    className={`w-full text-left px-3 py-2 text-xs rounded-lg border transition-colors ${
                      isActive
                        ? 'bg-blue-50 text-[#123B75] border-blue-200 font-semibold'
                        : 'text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-mono truncate">{f.name}</div>
                    <div className="text-[10px] font-normal text-slate-500 mt-0.5 line-clamp-2">{f.description}</div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-3 bg-slate-950 text-slate-100 rounded-xl overflow-hidden border border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900 border-b border-slate-800 text-xs">
                <span className="font-mono font-medium text-blue-300">
                  {activeSubFile.name} · {(activeSubFile.content.length / 1024).toFixed(1)} KB
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(activeSubFile.content).then(() => {
                      onNotify(`Isi ${activeSubFile.name} disalin ke clipboard.`, 'success');
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded text-[11px] text-slate-100"
                >
                  <Copy className="w-3 h-3" />
                  Salin Isi
                </button>
              </div>
              <pre className="p-4 text-[11px] font-mono leading-relaxed overflow-auto max-h-[500px]">
                <code>{activeSubFile.content}</code>
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
