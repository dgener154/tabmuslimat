import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, Search } from 'lucide-react';
import type { KelasRecord, SavingsType, StudentWithBalance, TransaksiRecord } from '../../shared/types.ts';
import { apiFetch } from '../lib/api.ts';
import { formatRupiah } from '../lib/format.ts';

interface DepositViewProps {
  defaultWajibNominal: number;
  onOpenReceipt: (noTransaksi: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function DepositView({ defaultWajibNominal, onOpenReceipt, onNotify }: DepositViewProps) {
  const [classes, setClasses] = useState<KelasRecord[]>([]);
  const [students, setStudents] = useState<StudentWithBalance[]>([]);
  const [jenisTabungan, setJenisTabungan] = useState<SavingsType>('WAJIB');
  const [selectedKelas, setSelectedKelas] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [nominal, setNominal] = useState(String(defaultWajibNominal || 50000));
  const [keterangan, setKeterangan] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastTx, setLastTx] = useState<TransaksiRecord | null>(null);
  const reqIdRef = useRef<string>(`REQ-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  const loadData = async () => {
    try {
      const [clsRes, stuRes] = await Promise.all([
        apiFetch<{ classes: KelasRecord[] }>('/api/classes'),
        apiFetch<{ students: StudentWithBalance[] }>('/api/students'),
      ]);
      setClasses(clsRes.classes);
      setStudents(stuRes.students.filter((s) => s.status === 'AKTIF'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat daftar siswa.', 'error');
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (selectedKelas !== 'ALL' && s.idKelas !== selectedKelas) return false;
      if (q) {
        return `${s.namaLengkap} ${s.nis} ${s.nisn} ${s.namaKelas}`.toLowerCase().includes(q);
      }
      return true;
    });
  }, [students, selectedKelas, search]);

  const selectedStudent = students.find((s) => s.idSiswa === selectedStudentId) ?? null;

  const handleJenisChange = (jenis: SavingsType) => {
    setJenisTabungan(jenis);
    if (jenis === 'WAJIB') setNominal(String(defaultWajibNominal || 50000));
    else setNominal('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) {
      onNotify('Pilih siswa terlebih dahulu.', 'error');
      return;
    }
    const amt = Math.floor(Number(nominal));
    if (!Number.isFinite(amt) || amt <= 0) {
      onNotify('Masukkan nominal setoran yang valid (lebih dari Rp 0).', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ transaksi: TransaksiRecord; duplicatePrevented?: boolean }>(
        '/api/transactions/deposit',
        {
          method: 'POST',
          body: JSON.stringify({
            idSiswa: selectedStudent.idSiswa,
            jenisTabungan,
            nominal: amt,
            keterangan: keterangan.trim(),
            clientRequestId: reqIdRef.current,
          }),
        }
      );
      setLastTx(res.transaksi);
      reqIdRef.current = `REQ-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      onNotify(
        res.duplicatePrevented
          ? `Transaksi ${res.transaksi.noTransaksi} sudah tercatat sebelumnya.`
          : `Setoran ${jenisTabungan} berhasil: ${res.transaksi.noTransaksi}`,
        'success'
      );
      setKeterangan('');
      if (jenisTabungan === 'REGULER') setNominal('');
      await loadData();
      onOpenReceipt(res.transaksi.noTransaksi);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan setoran.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const currentTypeBalance = selectedStudent
    ? jenisTabungan === 'WAJIB'
      ? selectedStudent.saldoWajib
      : selectedStudent.saldoReguler
    : 0;
  const parsedNominal = Math.max(0, Math.floor(Number(nominal) || 0));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Catat Transaksi Setoran</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Pilih jenis tabungan secara terpisah (Wajib atau Reguler). Nomor bukti dibuat otomatis dan dilindungi kunci transaksi ganda.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Form Panel */}
        <form onSubmit={handleSubmit} className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          {/* Step 1: Jenis Tabungan */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">1. Pilih Jenis Tabungan</label>
            <div className="grid grid-cols-2 gap-3">
              {(['WAJIB', 'REGULER'] as SavingsType[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => handleJenisChange(type)}
                  className={`p-3.5 rounded-lg border text-left transition-colors ${
                    jenisTabungan === type
                      ? type === 'WAJIB'
                        ? 'bg-blue-50 border-blue-600 text-blue-900'
                        : 'bg-emerald-50 border-emerald-600 text-emerald-900'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-sm font-semibold">Tabungan {type === 'WAJIB' ? 'Wajib' : 'Reguler'}</div>
                  <div className="text-[11px] opacity-80 mt-0.5">
                    {type === 'WAJIB'
                      ? `Ketentuan ${formatRupiah(defaultWajibNominal)} / periode`
                      : 'Sukarela · Nominal bebas'}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Step 2: Filter kelas & cari siswa */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">2. Filter Kelas</label>
              <select
                value={selectedKelas}
                onChange={(e) => setSelectedKelas(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="ALL">Semua Kelas</option>
                {classes.map((k) => (
                  <option key={k.idKelas} value={k.idKelas}>
                    Kelas {k.namaKelas}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Cari Nama / NIS / NISN</label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Ketik nama, NIS, atau NISN siswa..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
          </div>

          {/* Step 3: Select student */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              3. Pilih Siswa ({filteredStudents.length} tersedia)
            </label>
            <select
              required
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="">-- Pilih nama siswa --</option>
              {filteredStudents.map((s) => (
                <option key={s.idSiswa} value={s.idSiswa}>
                  {s.namaLengkap} · NIS {s.nis} · Kelas {s.namaKelas}
                </option>
              ))}
            </select>
          </div>

          {/* Step 4: Nominal */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">4. Nominal Setoran (Rp)</label>
            <input
              type="number"
              required
              min={1}
              step={1}
              value={nominal}
              onChange={(e) => setNominal(e.target.value)}
              placeholder="Contoh: 50000"
              className="w-full px-3.5 py-2.5 text-base font-mono tabular-nums font-semibold border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {[10000, 20000, 25000, 50000, 100000, 200000].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setNominal(String(val))}
                  className="px-2.5 py-1 text-xs font-mono tabular-nums bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors"
                >
                  {formatRupiah(val)}
                </button>
              ))}
            </div>
          </div>

          {/* Step 5: Keterangan */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">5. Keterangan (Opsional)</label>
            <input
              type="text"
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              placeholder={`Setoran tabungan ${jenisTabungan.toLowerCase()}...`}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={submitting || !selectedStudent}
              className="px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Menyimpan Transaksi...' : 'Simpan Transaksi'}
            </button>
          </div>
        </form>

        {/* Live Student Summary & Preview */}
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Ringkasan Rekening Siswa</h2>
            {!selectedStudent ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Pilih siswa untuk menampilkan NIS/NISN serta saldo Tabungan Wajib dan Reguler saat ini.
              </p>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="pb-3 border-b border-slate-100">
                  <div className="text-base font-bold text-slate-900">{selectedStudent.namaLengkap}</div>
                  <div className="text-slate-500 mt-0.5">
                    NIS <span className="font-mono">{selectedStudent.nis}</span> · NISN{' '}
                    <span className="font-mono">{selectedStudent.nisn}</span> · Kelas {selectedStudent.namaKelas}
                  </div>
                  <div
                    className={`mt-1.5 font-medium ${
                      selectedStudent.wajibPeriodeTerpenuhi ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    Wajib periode ini:{' '}
                    {selectedStudent.wajibPeriodeTerpenuhi
                      ? 'Sudah terpenuhi'
                      : `Belum terpenuhi (${formatRupiah(selectedStudent.wajibSetoranPeriodeIni)} / ${formatRupiah(selectedStudent.wajibTargetPeriodeIni)})`}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Saldo Tabungan Wajib</span>
                    <span className="font-mono tabular-nums font-semibold text-blue-700">
                      {formatRupiah(selectedStudent.saldoWajib)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Saldo Tabungan Reguler</span>
                    <span className="font-mono tabular-nums font-semibold text-emerald-700">
                      {formatRupiah(selectedStudent.saldoReguler)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-100">
                    <span className="font-medium text-slate-700">Total Saldo Saat Ini</span>
                    <span className="font-mono tabular-nums font-bold text-slate-900">
                      {formatRupiah(selectedStudent.totalSaldo)}
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-dashed border-slate-300 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Simulasi Saldo {jenisTabungan === 'WAJIB' ? 'Wajib' : 'Reguler'} Setelah Setoran
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Saldo Sebelum</span>
                    <span className="font-mono tabular-nums">{formatRupiah(currentTypeBalance)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700">
                    <span>Nominal Setoran</span>
                    <span className="font-mono tabular-nums font-semibold">+{formatRupiah(parsedNominal)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-slate-900 pt-1">
                    <span>Saldo Sesudah</span>
                    <span className="font-mono tabular-nums">{formatRupiah(currentTypeBalance + parsedNominal)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {lastTx && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs">
              <div className="flex items-center gap-2 font-semibold text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <span>Setoran Terakhir Tersimpan</span>
              </div>
              <div className="mt-2 text-emerald-900 space-y-0.5">
                <div className="font-mono">{lastTx.noTransaksi}</div>
                <div>
                  {lastTx.namaSiswa} · {lastTx.jenisTabungan} ·{' '}
                  <span className="font-mono font-semibold">{formatRupiah(lastTx.nominal)}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenReceipt(lastTx.noTransaksi)}
                className="mt-3 text-xs font-semibold text-emerald-800 underline hover:text-emerald-950"
              >
                Buka / Cetak Struk
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
