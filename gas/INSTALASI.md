# Dokumentasi Instalasi SITAB (Google Apps Script)

## 1. Persiapan Akun Google
1. Gunakan akun Google sekolah/madrasah yang memiliki akses ke **Google Apps Script**, **Google Spreadsheet**, dan **Google Drive**.
2. Buka [https://script.google.com](https://script.google.com) lalu klik **Proyek baru**.
3. Ubah nama proyek menjadi `SITAB - Sistem Informasi Tabungan Siswa`.

## 2. Mengunggah Kode Aplikasi
Buat file sesuai daftar berikut (salin isi masing-masing file dari folder `gas/`):

### File Script (.gs)
- `Code.gs`
- `Auth.gs`
- `Database.gs`
- `Transaction.gs`
- `Withdrawal.gs`
- `Receipt.gs`
- `Report.gs`
- `Drive.gs`
- `Admin.gs`

### File HTML (.html)
- `Index.html`
- `CSS.html`
- `JavaScript.html`

## 3. Menjalankan Inisialisasi Otomatis Database & Drive
1. Di Editor Google Apps Script, pilih file `Code.gs`.
2. Pada dropdown fungsi di toolbar atas, pilih `initializeSitabSystem`.
3. Klik **Jalankan (Run)**.
4. Setujui izin akses Spreadsheet dan Google Drive ketika diminta.
5. Setelah selesai, sistem otomatis membuat:
   - Google Spreadsheet `SITAB_DATABASE_SEKOLAH` dengan 12 sheet terstruktur.
   - Folder utama Google Drive `SITAB_DATABASE/` lengkap dengan subfolder `STRUK_TRANSAKSI`, `LAPORAN`, `BACKUP`, dan `DOKUMEN`.
   - ID Spreadsheet dan peta folder Drive tersimpan otomatis di `PropertiesService` dan sheet `PENGATURAN`.

## 4. Aktivasi Akun Admin Pertama Kali
1. Buka URL Web App hasil deployment (lihat `DEPLOYMENT.md`).
2. Sistem otomatis mendeteksi belum ada password Admin dan menampilkan formulir **Penyiapan Awal Admin**.
3. Masukkan password Admin minimal 6 karakter. Password langsung disimpan dalam bentuk hash SHA-256 berlapis dengan salt unik.
