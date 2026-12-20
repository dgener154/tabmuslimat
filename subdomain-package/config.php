<?php
/**
 * Konfigurasi Paket Akses Subdomain SITAB
 * Sekolah: SMPN Budi Luhur
 *
 * PETUNJUK:
 * 1. Isi TARGET_APP_URL dengan alamat server aplikasi SITAB yang aktif
 *    (contoh: URL hasil Publish Cloud Run / Railway / Render / hosting Node.js).
 *    PENTING: Jangan isi dengan link repositori github.com.
 * 2. Pilih ACCESS_MODE:
 *    - 'PROXY'    : Disarankan. URL browser tetap di subdomain Anda & semua penyimpanan tetap di server utama.
 *    - 'IFRAME'   : Alternatif jika ekstensi PHP cURL diblokir hosting.
 *    - 'REDIRECT' : Mengarahkan langsung pengunjung ke TARGET_APP_URL.
 */

return [
    'TARGET_APP_URL' => '',
    'ACCESS_MODE'    => 'PROXY',
    'APP_TITLE'      => 'SITAB — Sistem Informasi Tabungan Siswa',
    'VERIFY_SSL'     => true,
    'TIMEOUT_SEC'    => 60,
];
