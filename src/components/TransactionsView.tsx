import { useEffect, useState, type FormEvent } from 'react';
import { ReceiptText, Search, SlidersHorizontal, X } from 'lucide-react';
import type { KelasRecord, SafeUser, SavingsType, StudentWithBalance, TransaksiRecord } from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import { formatDateTimeWIB, formatRupiah } from '../lib/format.ts';
import { TablePagination, type PageSizeOption } from './TablePagination.tsx';

interface TransactionsViewProps {
  user: SafeUser;
  activeStudentId: string | null;
  onOpenReceipt: (noTransaksi: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function TransactionsView({ user, activeStudentId, onOpenReceipt, onNotify }: TransactionsViewProps) {
  const [items, setItems] = useState<TransaksiRecord[]>([]);
  const [classes, setClasses] = useState<KelasRecord[]>([]);
  const [students, setStudents] = useState<StudentWithBalance[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(10);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [jenisTabungan, setJenisTabungan] = useState('ALL');
  const [jenisTransaksi, setJenisTransaksi] = useState('ALL');
  const [idKelas, setIdKelas] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [q, setQ] = useState('');

  // Admin Void / Cancel modal
  const [cancelTarget, setCancelTarget] = useState<TransaksiRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Admin Adjustment modal
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjStudentId, setAdjStudentId] = useState('');
  const [adjJenis, setAdjJenis] = useState<SavingsType>('REGULER');
  const [adjNominal, setAdjNominal] = useState('');
  const [adjReason, setAdjReason] = useState('');

  const isAdmin = user.role === 'ADMIN';
  const isStudent = user.role === 'SISWA';

  const loadMeta = async () => {
    try {
      const clsRes = await apiFetch<{ classes: KelasRecord[] }>('/api/classes');
      setClasses(clsRes.classes);
      if (isAdmin) {
        const stuRes = await apiFetch<{ students: StudentWithBalance[] }>('/api/students');
        setStudents(stuRes.students);
      }
    } catch {
      // handled gracefully
    }
  };

  const loadList = async (targetPage = page, targetPageSize: PageSizeOption = pageSize) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        pageSize: String(targetPageSize),
      });
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (jenisTabungan !== 'ALL') params.set('jenisTabungan', jenisTabungan);
      if (jenisTransaksi !== 'ALL') params.set('jenisTransaksi', jenisTransaksi);
      if (idKelas !== 'ALL') params.set('idKelas', idKelas);
      if (status !== 'ALL') params.set('status', status);
      if (q.trim()) params.set('q', q.trim());
      if (isStudent && activeStudentId) params.set('idSiswa', activeStudentId);

      const res = await apiFetch<{ items: TransaksiRecord[]; total: number; totalPages: number }>(
        `/api/transactions?${params.toString()}`
      );
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setPage(targetPage);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat riwayat transaksi.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMeta();
  }, []);

  useEffect(() => {
    void loadList(1, pageSize);
  }, [startDate, endDate, jenisTabungan, jenisTransaksi, idKelas, status, activeStudentId, pageSize]);

  const handleCancelSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    try {
      await apiFetch(`/api/transactions/${encodeURIComponent(cancelTarget.idTransaksi)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason }),
      });
      onNotify(`Transaksi ${cancelTarget.noTransaksi} dibatalkan dan saldo dihitung ulang.`, 'success');
      setCancelTarget(null);
      setCancelReason('');
      await loadList(page);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membatalkan transaksi.', 'error');
    }
  };

  const handleAdjustSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/transactions/adjustment', {
        method: 'POST',
        body: JSON.stringify({
          idSiswa: adjStudentId,
          jenisTabungan: adjJenis,
          nominal: Number(adjNominal),
          keterangan: adjReason,
        }),
      });
      onNotify('Transaksi penyesuaian saldo berhasil dicatat.', 'success');
      setAdjOpen(false);
      setAdjNominal('');
      setAdjReason('');
      await loadList(1);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mencatat penyesuaian.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {isStudent ? 'Riwayat Transaksi Tabungan' : 'Buku Besar & Riwayat Transaksi'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Transaksi keuangan yang telah sah tidak pernah dihapus; koreksi dilakukan melalui pembatalan atau penyesuaian berjejak audit.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setAdjStudentId(students[0]?.idSiswa ?? '');
              setAdjOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Transaksi Penyesuaian
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadList(1);
            }}
            placeholder="Cari no. bukti, nama, NIS..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
        <select
          value={jenisTabungan}
          onChange={(e) => setJenisTabungan(e.target.value)}
          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">Semua Tabungan</option>
          <option value="WAJIB">Tabungan Wajib</option>
          <option value="REGULER">Tabungan Reguler</option>
        </select>
        <select
          value={jenisTransaksi}
          onChange={(e) => setJenisTransaksi(e.target.value)}
          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">Semua Jenis</option>
          <option value="SETORAN">Setoran</option>
          <option value="PENARIKAN">Penarikan</option>
          <option value="PENYESUAIAN">Penyesuaian</option>
        </select>
        {!isStudent ? (
          <select
            value={idKelas}
            onChange={(e) => setIdKelas(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">Semua Kelas</option>
            {classes.map((k) => (
              <option key={k.idKelas} value={k.idKelas}>
                Kelas {k.namaKelas}
              </option>
            ))}
          </select>
        ) : (
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="ALL">Semua Status</option>
            <option value="BERHASIL">Berhasil</option>
            <option value="DIBATALKAN">Dibatalkan</option>
          </select>
        )}
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
            title="Tanggal mulai"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
            title="Tanggal selesai"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-4">No. Bukti &amp; Waktu</th>
                <th className="py-2.5 px-3">Siswa</th>
                <th className="py-2.5 px-3">Jenis &amp; Tabungan</th>
                <th className="py-2.5 px-3 text-right">Nominal</th>
                <th className="py-2.5 px-3 text-right">Saldo Sesudah</th>
                <th className="py-2.5 px-3">Petugas &amp; Status</th>
                <th className="py-2.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Memuat transaksi...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Tidak ada transaksi ditemukan.
                  </td>
                </tr>
              ) : (
                items.map((tx) => (
                  <tr key={tx.idTransaksi} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <div className="font-mono text-slate-900 font-medium">{tx.noTransaksi}</div>
                      <div className="text-[11px] text-slate-400">{formatDateTimeWIB(tx.tanggal)}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{tx.namaSiswa}</div>
                      <div className="text-[11px] text-slate-500">
                        {tx.nis} · {tx.kelas}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div
                        className={`font-medium ${
                          tx.jenisTransaksi === 'PENARIKAN'
                            ? 'text-red-700'
                            : tx.jenisTransaksi === 'SETORAN'
                              ? 'text-emerald-700'
                              : 'text-slate-800'
                        }`}
                      >
                        {tx.jenisTransaksi} · {tx.jenisTabungan}
                      </div>
                      <div className="text-[11px] text-slate-500 max-w-xs truncate">{tx.keterangan}</div>
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                        tx.status === 'DIBATALKAN'
                          ? 'line-through text-slate-400'
                          : tx.jenisTransaksi === 'PENARIKAN'
                            ? 'text-red-700'
                            : 'text-slate-900'
                      }`}
                    >
                      {tx.jenisTransaksi === 'PENARIKAN' ? '-' : ''}
                      {formatRupiah(tx.nominal)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {formatRupiah(tx.saldoSesudah)}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="text-slate-700">{tx.namaPetugas}</div>
                      <div
                        className={`text-[11px] font-medium ${
                          tx.status === 'DIBATALKAN' ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {tx.status === 'DIBATALKAN' ? 'Dibatalkan' : 'Berhasil'}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onOpenReceipt(tx.noTransaksi)}
                        className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium"
                      >
                        <ReceiptText className="w-3.5 h-3.5" />
                        Struk
                      </button>
                      {isAdmin && tx.status === 'BERHASIL' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCancelTarget(tx);
                            setCancelReason('');
                          }}
                          className="text-red-700 hover:text-red-900 font-medium"
                        >
                          Batalkan
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <TablePagination
          page={page}
          totalPages={totalPages}
          totalItems={total}
          shownCount={items.length}
          pageSize={pageSize}
          loading={loading}
          itemLabel="transaksi"
          onPageChange={(nextPage) => void loadList(nextPage, pageSize)}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
        />
      </div>

      {/* Cancel / Void Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Pembatalan Transaksi</h3>
              <button type="button" onClick={() => setCancelTarget(null)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCancelSubmit} className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Transaksi <span className="font-mono font-semibold text-slate-900">{cancelTarget.noTransaksi}</span> atas nama{' '}
                <span className="font-semibold text-slate-900">{cancelTarget.namaSiswa}</span> sebesar{' '}
                <span className="font-mono font-semibold">{formatRupiah(cancelTarget.nominal)}</span> akan ditandai{' '}
                <span className="font-semibold text-red-700">DIBATALKAN</span> (tidak dihapus dari jejak audit).
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Alasan Pembatalan (Wajib)</label>
                <textarea
                  required
                  rows={3}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Contoh: Salah input nominal setoran oleh petugas."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  Kembali
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-red-700 text-white font-semibold rounded-lg hover:bg-red-800"
                >
                  Konfirmasi Pembatalan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Adjustment Modal */}
      {adjOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Transaksi Penyesuaian Saldo</h3>
              <button type="button" onClick={() => setAdjOpen(false)} className="text-slate-500 hover:text-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAdjustSubmit} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Siswa</label>
                <select
                  required
                  value={adjStudentId}
                  onChange={(e) => setAdjStudentId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {students.map((s) => (
                    <option key={s.idSiswa} value={s.idSiswa}>
                      {s.namaLengkap} ({s.namaKelas}) — W: {formatRupiah(s.saldoWajib)} / R: {formatRupiah(s.saldoReguler)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Jenis Tabungan</label>
                <select
                  value={adjJenis}
                  onChange={(e) => setAdjJenis(e.target.value as SavingsType)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="WAJIB">Tabungan Wajib</option>
                  <option value="REGULER">Tabungan Reguler</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Nominal Penyesuaian (gunakan tanda minus untuk mengurangi)
                </label>
                <input
                  type="number"
                  required
                  value={adjNominal}
                  onChange={(e) => setAdjNominal(e.target.value)}
                  placeholder="Contoh: 10000 atau -10000"
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Alasan Koreksi (Wajib)</label>
                <textarea
                  required
                  rows={2}
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setAdjOpen(false)} className="px-4 py-2 border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button type="submit" className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg hover:bg-blue-800">
                  Simpan Penyesuaian
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
