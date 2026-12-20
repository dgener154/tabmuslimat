import { useEffect, useState, type FormEvent } from 'react';
import { Check, ReceiptText, X } from 'lucide-react';
import type { PenarikanRecord, SafeUser, SavingsType, StudentWithBalance } from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import { formatDateTimeWIB, formatRupiah, labelWithdrawalStatus } from '../lib/format.ts';
import { TablePagination, usePagination } from './TablePagination.tsx';

interface WithdrawalsViewProps {
  user: SafeUser;
  activeStudentId: string | null;
  onOpenReceipt: (noTransaksi: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function WithdrawalsView({ user, activeStudentId, onOpenReceipt, onNotify }: WithdrawalsViewProps) {
  const [withdrawals, setWithdrawals] = useState<PenarikanRecord[]>([]);
  const [students, setStudents] = useState<StudentWithBalance[]>([]);
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const wdPager = usePagination(withdrawals, 10);

  // Request Form (for SISWA & ADMIN)
  const [reqStudentId, setReqStudentId] = useState('');
  const [reqJenis, setReqJenis] = useState<SavingsType>('REGULER');
  const [reqNominal, setReqNominal] = useState('');
  const [reqAlasan, setReqAlasan] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Admin decision modal
  const [decisionTarget, setDecisionTarget] = useState<{ item: PenarikanRecord; mode: 'APPROVE' | 'REJECT' } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [processing, setProcessing] = useState(false);

  const isAdmin = user.role === 'ADMIN';
  const isStudent = user.role === 'SISWA';
  const canSubmitRequest = isStudent || isAdmin;

  const loadData = async () => {
    setLoading(true);
    try {
      const [wRes, sRes] = await Promise.all([
        apiFetch<{ withdrawals: PenarikanRecord[] }>(`/api/withdrawals?status=${filterStatus}`),
        apiFetch<{ students: StudentWithBalance[] }>('/api/students'),
      ]);
      setWithdrawals(wRes.withdrawals);
      setStudents(sRes.students);
      if (isStudent && activeStudentId && sRes.students.some((s) => s.idSiswa === activeStudentId)) {
        setReqStudentId(activeStudentId);
      } else if (!reqStudentId && sRes.students.length > 0) {
        setReqStudentId(sRes.students[0].idSiswa);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat data penarikan.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [filterStatus, activeStudentId]);

  const targetStudent = students.find((s) => s.idSiswa === reqStudentId) ?? null;
  const availableSaldo = targetStudent
    ? reqJenis === 'WAJIB'
      ? targetStudent.saldoWajib
      : targetStudent.saldoReguler
    : 0;
  const reservedPending = targetStudent
    ? withdrawals
        .filter(
          (w) =>
            w.idSiswa === targetStudent.idSiswa &&
            w.jenisTabungan === reqJenis &&
            w.status === 'MENUNGGU_PERSETUJUAN'
        )
        .reduce((a, b) => a + b.nominal, 0)
    : 0;

  const handleRequestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetStudent) return;
    const amt = Math.floor(Number(reqNominal));
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('Masukkan nominal penarikan yang valid.', 'error');
      return;
    }
    if (amt > availableSaldo - reservedPending) {
      onNotify(`Nominal melebihi saldo yang tersedia (${formatRupiah(availableSaldo - reservedPending)}).`, 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ withdrawal: PenarikanRecord }>('/api/withdrawals', {
        method: 'POST',
        body: JSON.stringify({
          idSiswa: targetStudent.idSiswa,
          jenisTabungan: reqJenis,
          nominal: amt,
          alasan: reqAlasan.trim(),
          clientRequestId: `WDR-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        }),
      });
      onNotify(
        `Pengajuan ${res.withdrawal.noPengajuan} terkirim (MENUNGGU PERSETUJUAN). Saldo belum berkurang sebelum disetujui Admin.`,
        'success'
      );
      setReqNominal('');
      setReqAlasan('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengirim pengajuan penarikan.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecisionSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!decisionTarget) return;
    const { item, mode } = decisionTarget;
    if (mode === 'REJECT' && !decisionNote.trim()) {
      onNotify('Alasan penolakan wajib diisi.', 'error');
      return;
    }
    setProcessing(true);
    try {
      if (mode === 'APPROVE') {
        const res = await apiFetch<{ transaksi: { noTransaksi: string } }>(
          `/api/withdrawals/${encodeURIComponent(item.idPenarikan)}/approve`,
          { method: 'POST', body: JSON.stringify({ catatanAdmin: decisionNote.trim() || 'Disetujui oleh Admin.' }) }
        );
        onNotify(`Penarikan disetujui. No Bukti: ${res.transaksi.noTransaksi}`, 'success');
        setDecisionTarget(null);
        setDecisionNote('');
        await loadData();
        onOpenReceipt(res.transaksi.noTransaksi);
      } else {
        await apiFetch(`/api/withdrawals/${encodeURIComponent(item.idPenarikan)}/reject`, {
          method: 'POST',
          body: JSON.stringify({ catatanAdmin: decisionNote.trim() }),
        });
        onNotify('Pengajuan penarikan ditolak. Saldo siswa tidak berubah.', 'success');
        setDecisionTarget(null);
        setDecisionNote('');
        await loadData();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memproses keputusan.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Pengajuan &amp; Persetujuan Penarikan</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Saldo tidak berkurang ketika pengajuan dibuat. Hanya Admin yang berwenang menyetujui atau menolak penarikan.
        </p>
      </div>

      {canSubmitRequest && (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="text-sm font-semibold text-slate-900 mb-4">Formulir Pengajuan Penarikan</h2>
          <form onSubmit={handleRequestSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Siswa</label>
              <select
                value={reqStudentId}
                onChange={(e) => setReqStudentId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {students.map((s) => (
                  <option key={s.idSiswa} value={s.idSiswa}>
                    {s.namaLengkap} ({s.namaKelas})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Jenis Tabungan</label>
              <select
                value={reqJenis}
                onChange={(e) => setReqJenis(e.target.value as SavingsType)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="REGULER">Tabungan Reguler</option>
                <option value="WAJIB">Tabungan Wajib</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nominal (maks. <span className="font-mono">{formatRupiah(Math.max(0, availableSaldo - reservedPending))}</span>)
              </label>
              <input
                type="number"
                required
                min={1}
                value={reqNominal}
                onChange={(e) => setReqNominal(e.target.value)}
                placeholder="Contoh: 50000"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Alasan Penarikan</label>
              <input
                type="text"
                required
                value={reqAlasan}
                onChange={(e) => setReqAlasan(e.target.value)}
                placeholder="Keperluan pembelian buku..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2 lg:col-span-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="text-xs text-slate-500">
                Saldo {reqJenis} saat ini: <span className="font-mono font-semibold text-slate-900">{formatRupiah(availableSaldo)}</span>
                {reservedPending > 0 && (
                  <span className="ml-2 text-amber-700">
                    (Sedang menunggu persetujuan: <span className="font-mono">{formatRupiah(reservedPending)}</span>)
                  </span>
                )}
              </div>
              <button
                type="submit"
                disabled={submitting || !targetStudent}
                className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                {submitting ? 'Mengirim...' : 'Kirim Pengajuan Penarikan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {[
          { k: 'ALL', l: 'Semua Status' },
          { k: 'MENUNGGU_PERSETUJUAN', l: 'Menunggu Persetujuan' },
          { k: 'DISETUJUI', l: 'Disetujui' },
          { k: 'DITOLAK', l: 'Ditolak' },
        ].map((tab) => (
          <button
            key={tab.k}
            type="button"
            onClick={() => setFilterStatus(tab.k)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              filterStatus === tab.k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.l}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-4">No. Pengajuan &amp; Tanggal</th>
                <th className="py-2.5 px-3">Siswa</th>
                <th className="py-2.5 px-3">Jenis &amp; Alasan</th>
                <th className="py-2.5 px-3 text-right">Nominal</th>
                <th className="py-2.5 px-3">Status &amp; Catatan</th>
                <th className="py-2.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    Memuat pengajuan penarikan...
                  </td>
                </tr>
              ) : withdrawals.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    Belum ada pengajuan penarikan pada filter ini.
                  </td>
                </tr>
              ) : (
                wdPager.pageItems.map((w) => (
                  <tr key={w.idPenarikan} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-mono font-medium text-slate-900">{w.noPengajuan}</div>
                      <div className="text-[11px] text-slate-400">{formatDateTimeWIB(w.tanggalPengajuan)}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-medium text-slate-900">{w.namaSiswa}</div>
                      <div className="text-[11px] text-slate-500">
                        {w.nis} · {w.kelas} · Pemohon: {w.namaPemohon}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-medium text-slate-800">Tabungan {w.jenisTabungan}</div>
                      <div className="text-[11px] text-slate-500 max-w-xs">{w.alasan}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-red-700">
                      {formatRupiah(w.nominal)}
                    </td>
                    <td className="py-3 px-3">
                      <div
                        className={`font-semibold ${
                          w.status === 'DISETUJUI'
                            ? 'text-emerald-700'
                            : w.status === 'DITOLAK'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {labelWithdrawalStatus(w.status)}
                      </div>
                      {w.catatanAdmin && <div className="text-[11px] text-slate-500 mt-0.5">{w.catatanAdmin}</div>}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      {isAdmin && w.status === 'MENUNGGU_PERSETUJUAN' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionTarget({ item: w, mode: 'APPROVE' });
                              setDecisionNote('Disetujui sesuai prosedur.');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-700 text-white rounded-md hover:bg-emerald-800 font-medium"
                          >
                            <Check className="w-3 h-3" />
                            Setujui
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionTarget({ item: w, mode: 'REJECT' });
                              setDecisionNote('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-700 text-white rounded-md hover:bg-red-800 font-medium"
                          >
                            <X className="w-3 h-3" />
                            Tolak
                          </button>
                        </>
                      )}
                      {w.noTransaksi && (
                        <button
                          type="button"
                          onClick={() => onOpenReceipt(w.noTransaksi!)}
                          className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-medium"
                        >
                          <ReceiptText className="w-3.5 h-3.5" />
                          Struk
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
          page={wdPager.page}
          totalPages={wdPager.totalPages}
          totalItems={wdPager.total}
          shownCount={wdPager.pageItems.length}
          pageSize={wdPager.pageSize}
          loading={loading}
          itemLabel="pengajuan"
          onPageChange={wdPager.setPage}
          onPageSizeChange={wdPager.setPageSize}
        />
      </div>

      {/* Admin Approve / Reject Modal */}
      {decisionTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">
                {decisionTarget.mode === 'APPROVE' ? 'Setujui Penarikan Tabungan' : 'Tolak Pengajuan Penarikan'}
              </h3>
              <button type="button" onClick={() => setDecisionTarget(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleDecisionSubmit} className="p-5 space-y-4 text-xs">
              <div className="bg-slate-50 rounded-lg p-3 space-y-1 border border-slate-200">
                <div className="font-semibold text-slate-900">{decisionTarget.item.namaSiswa} ({decisionTarget.item.kelas})</div>
                <div className="text-slate-600">
                  Tabungan {decisionTarget.item.jenisTabungan} · Nominal{' '}
                  <span className="font-mono font-bold text-slate-900">{formatRupiah(decisionTarget.item.nominal)}</span>
                </div>
                <div className="text-slate-500">Alasan: {decisionTarget.item.alasan}</div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {decisionTarget.mode === 'APPROVE' ? 'Catatan Admin' : 'Alasan Penolakan (Wajib)'}
                </label>
                <textarea
                  required={decisionTarget.mode === 'REJECT'}
                  rows={3}
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setDecisionTarget(null)} className="px-4 py-2 border border-slate-300 rounded-lg">
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={processing}
                  className={`px-4 py-2 text-white font-semibold rounded-lg disabled:opacity-50 ${
                    decisionTarget.mode === 'APPROVE' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-red-700 hover:bg-red-800'
                  }`}
                >
                  {processing ? 'Memproses...' : decisionTarget.mode === 'APPROVE' ? 'Setujui & Kurangi Saldo' : 'Tolak Pengajuan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
