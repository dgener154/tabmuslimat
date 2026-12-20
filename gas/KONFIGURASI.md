# Dokumentasi Konfigurasi SITAB

## 1. Struktur 12 Sheet Google Spreadsheet
| Sheet | Fungsi Utama |
|---|---|
| `USERS` | Akun Admin, Bendahara, dan Orang Tua/Siswa (password hashed + salt) |
| `SISWA` | Data induk siswa (NIS, NISN, kelas, status, orang tua) |
| `ORANG_TUA` | Relasi akun wali murid ke satu atau lebih siswa |
| `KELAS` | Data rombongan belajar dan wali kelas |
| `TAHUN_PELAJARAN` | Tahun ajaran aktif |
| `JENIS_TABUNGAN` | Pengaturan `WAJIB` dan `REGULER` |
| `TRANSAKSI` | Buku besar keuangan (sumber kebenaran saldo, tidak boleh dihapus) |
| `PENARIKAN` | Pengajuan penarikan siswa dan riwayat persetujuan Admin |
| `SALDO` | Cache saldo terpisah (Wajib, Reguler, Total) untuk akses cepat |
| `PENGATURAN` | Identitas sekolah, nominal wajib, frekuensi, dan ID Drive |
| `STRUK` | Indeks bukti transaksi & tautan file PDF Google Drive |
| `AUDIT_LOG` | Jejak aktivitas autentikasi, transaksi, koreksi, dan RBAC |

## 2. Pengaturan Identitas & Ketentuan Tabungan Wajib
Ubah melalui menu **Pengaturan Sekolah** atau langsung pada sheet `PENGATURAN`:
- `NAMA_SEKOLAH`: Nama resmi sekolah/madrasah yang tampil pada header dan struk.
- `ALAMAT_SEKOLAH` & `KOTA`: Tercetak di bagian kop struk dan laporan PDF.
- `NOMINAL_WAJIB_DEFAULT`: Nominal target setoran tabungan wajib per periode.
- `FREKUENSI_WAJIB`: Pilih `HARIAN`, `MINGGUAN`, atau `BULANAN`.
- `FOOTER_STRUK`: Pesan penutup pada bukti transaksi (default: `Terima kasih telah menabung.`).
- `TIMEZONE`: Pastikan selalu `Asia/Jakarta`.

## 3. Struktur Folder Google Drive
```text
SITAB_DATABASE/
├── STRUK_TRANSAKSI/
│   ├── SETORAN/
│   └── PENARIKAN/
├── LAPORAN/
│   ├── HARIAN/
│   ├── MINGGUAN/
│   ├── BULANAN/
│   └── TAHUNAN/
├── BACKUP/
└── DOKUMEN/
```
