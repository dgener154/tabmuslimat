# Panduan Deployment Google Apps Script Web App

## 1. Pengaturan Proyek Apps Script
1. Buka **Pengaturan Proyek (ikon roda gigi)** di Google Apps Script.
2. Pastikan **Zona waktu** diatur ke `(GMT+07:00) Jakarta` (`Asia/Jakarta`).
3. Simpan perubahan.

## 2. Publikasi Web App
1. Klik **Terapkan (Deploy)** > **Deployment baru**.
2. Pilih jenis: **Aplikasi web (Web app)**.
3. Isi konfigurasi:
   - **Deskripsi**: `SITAB v1.0.0 Produksi`
   - **Jalankan sebagai**: `Saya (akun pengelola sekolah)`
   - **Siapa yang memiliki akses**: `Siapa saja` (autentikasi tetap dikunci di dalam aplikasi SITAB menggunakan username, password hash, dan session token).
4. Klik **Terapkan (Deploy)** dan salin URL Web App (`https://script.google.com/macros/s/.../exec`).

## 3. Pengujian Koneksi
1. Uji endpoint health check dengan membuka URL berikut di browser:
   `https://script.google.com/macros/s/<ID_DEPLOYMENT>/exec?action=ping`
2. Jika berhasil, respons JSON menampilkan `"ok": true` dan `"app": "SITAB"`.
3. Anda dapat menempelkan URL tersebut ke menu **Admin → Integrasi GAS & Drive** pada aplikasi web SITAB untuk memeriksa koneksi langsung.

## 4. Pembaruan Versi & Backup Berkala
- Setiap kali memperbarui kode, gunakan **Kelola deployment → Edit → Versi baru** agar URL Web App tidak berubah.
- Jalankan fitur **Backup ke Drive** setiap minggu agar salinan Spreadsheet selalu tersimpan di `SITAB_DATABASE/BACKUP/`.
- Gunakan tombol **Verifikasi Saldo** secara berkala untuk memastikan cache sheet `SALDO` 100% konsisten dengan buku besar `TRANSAKSI`.
