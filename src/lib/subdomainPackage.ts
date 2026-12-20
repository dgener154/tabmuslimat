export type SubdomainAccessMode = 'PROXY' | 'IFRAME' | 'REDIRECT';

export interface SubdomainPackageOptions {
  targetAppUrl: string;
  accessMode: SubdomainAccessMode;
  appTitle: string;
  schoolName: string;
  verifySsl?: boolean;
}

export interface SubdomainPackageFile {
  name: string;
  content: string;
  description: string;
}

function escapePhpSingleQuoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeTargetUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return trimmed;
  return trimmed;
}

export function buildSubdomainPackageFiles(opts: SubdomainPackageOptions): SubdomainPackageFile[] {
  const targetUrl = normalizeTargetUrl(opts.targetAppUrl);
  const mode: SubdomainAccessMode =
    opts.accessMode === 'IFRAME' || opts.accessMode === 'REDIRECT' ? opts.accessMode : 'PROXY';
  const title = (opts.appTitle || 'SITAB — Sistem Informasi Tabungan Siswa').trim();
  const school = (opts.schoolName || 'Sekolah').trim();
  const verifySsl = opts.verifySsl !== false;

  const configPhp = `<?php
/**
 * Konfigurasi Paket Akses Subdomain SITAB
 * Sekolah: ${school.replace(/\*\//g, '* /')}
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
    'TARGET_APP_URL' => '${escapePhpSingleQuoted(targetUrl)}',
    'ACCESS_MODE'    => '${mode}',
    'APP_TITLE'      => '${escapePhpSingleQuoted(title)}',
    'VERIFY_SSL'     => ${verifySsl ? 'true' : 'false'},
    'TIMEOUT_SEC'    => 60,
];
`;

  const indexPhp = `<?php
/**
 * Gateway Akses Subdomain SITAB (Proxy / Iframe / Redirect)
 * Seluruh penyimpanan database tetap berada di server utama TARGET_APP_URL.
 */

declare(strict_types=1);

$configPath = __DIR__ . '/config.php';
if (!is_file($configPath)) {
    http_response_code(500);
    echo 'File config.php tidak ditemukan. Pastikan semua file ZIP sudah diekstrak.';
    exit;
}

$config = require $configPath;
$targetBase = rtrim(trim((string)($config['TARGET_APP_URL'] ?? '')), '/');
$mode = strtoupper(trim((string)($config['ACCESS_MODE'] ?? 'PROXY')));
$appTitle = trim((string)($config['APP_TITLE'] ?? 'SITAB — Sistem Informasi Tabungan Siswa'));
$verifySsl = (bool)($config['VERIFY_SSL'] ?? true);
$timeoutSec = max(10, min(120, (int)($config['TIMEOUT_SEC'] ?? 60)));

function renderNotice(string $title, string $message, array $details = [], int $status = 200): void {
    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    $safeTitle = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
    $safeMessage = htmlspecialchars($message, ENT_QUOTES, 'UTF-8');
    echo "<!doctype html><html lang='id'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>";
    echo "<title>{$safeTitle}</title>";
    echo "<style>body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;display:flex;align-items:center;justify-content:center;min-height:100vh;box-sizing:border-box}.card{max-width:620px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px;box-shadow:0 4px 16px rgba(15,23,42,.06)}h1{font-size:18px;margin:0 0 8px;color:#123b75}p{font-size:14px;line-height:1.6;color:#475569;margin:0 0 14px}ul{margin:12px 0 0;padding-left:20px;font-size:13px;color:#334155;line-height:1.6}code{background:#f1f5f9;padding:2px 6px;border-radius:4px;font-size:12px}.ok{color:#047857;font-weight:600}.bad{color:#b91c1c;font-weight:600}</style></head><body><div class='card'>";
    echo "<h1>{$safeTitle}</h1><p>{$safeMessage}</p>";
    if (!empty($details)) {
        echo '<ul>';
        foreach ($details as $d) {
            echo '<li>' . $d . '</li>';
        }
        echo '</ul>';
    }
    echo '</div></body></html>';
    exit;
}

// Endpoint diagnostik ringan: https://subdomain.domain.com/?__sitab_check=1
if (isset($_GET['__sitab_check']) && $_GET['__sitab_check'] === '1') {
    $curlReady = function_exists('curl_init');
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https');
    $urlValid = $targetBase !== '' && (bool)preg_match('#^https?://#i', $targetBase);
    $isGithubRepo = $urlValid && (bool)preg_match('#^https?://(www\\.)?github\\.com/#i', $targetBase);

    renderNotice(
        'Status Koneksi Subdomain SITAB',
        'Pemeriksaan kesiapan hosting subdomain selesai.',
        [
            'Versi PHP: <code>' . htmlspecialchars(PHP_VERSION, ENT_QUOTES, 'UTF-8') . '</code>',
            'Ekstensi cURL: ' . ($curlReady ? '<span class="ok">Aktif</span>' : '<span class="bad">Tidak aktif (gunakan mode IFRAME atau REDIRECT)</span>'),
            'HTTPS Subdomain: ' . ($isHttps ? '<span class="ok">Aktif</span>' : '<span class="bad">Belum aktif (aktifkan AutoSSL di cPanel)</span>'),
            'Mode Akses: <code>' . htmlspecialchars($mode, ENT_QUOTES, 'UTF-8') . '</code>',
            'TARGET_APP_URL: ' . (!$urlValid
                ? '<span class="bad">Belum diisi di config.php</span>'
                : ($isGithubRepo
                    ? '<span class="bad">Tidak valid (link GitHub bukan URL server aktif)</span>'
                    : '<span class="ok">Terisi</span> (<code>' . htmlspecialchars($targetBase, ENT_QUOTES, 'UTF-8') . '</code>)')),
        ]
    );
}

// Validasi konfigurasi TARGET_APP_URL
if ($targetBase === '' || !preg_match('#^https?://#i', $targetBase)) {
    renderNotice(
        'Subdomain SITAB Belum Dikonfigurasi',
        'Paket akses subdomain sudah terpasang dengan benar. Langkah terakhir: buka file config.php di File Manager lalu isi TARGET_APP_URL dengan alamat server aplikasi SITAB yang aktif.',
        [
            'Gunakan URL hasil <strong>Publish</strong> (Cloud Run / Railway / Render / VPS Node.js), contoh: <code>https://sitab-sekolah.run.app</code>',
            'Jangan memasukkan tautan repositori <code>https://github.com/...</code> karena GitHub hanya menyimpan kode sumber.',
            'Setelah menyimpan <code>config.php</code>, uji kesiapan lewat alamat <code>?__sitab_check=1</code>.',
        ],
        503
    );
}

$parsedTarget = parse_url($targetBase);
$targetHost = strtolower((string)($parsedTarget['host'] ?? ''));
if ($targetHost === '' || $targetHost === 'github.com' || $targetHost === 'www.github.com') {
    renderNotice(
        'TARGET_APP_URL Tidak Valid',
        'URL yang Anda masukkan di config.php adalah tautan repositori GitHub, bukan server aplikasi yang sedang berjalan. Deploy terlebih dahulu aplikasi SITAB ke server aktif lalu masukkan URL produksinya.',
        [
            'Cek status hosting melalui <code>?__sitab_check=1</code>.',
        ],
        500
    );
}

// Hitung path relatif terhadap folder tempat index.php berada (mendukung root subdomain maupun subfolder)
$scriptDir = rtrim(str_replace('\\\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? ''))), '/');
$requestUri = (string)($_SERVER['REQUEST_URI'] ?? '/');
$uriParts = explode('?', $requestUri, 2);
$rawPath = $uriParts[0] !== '' ? $uriParts[0] : '/';
$rawQuery = $uriParts[1] ?? '';

if ($scriptDir !== '' && $scriptDir !== '.' && strpos($rawPath, $scriptDir) === 0) {
    $relativePath = substr($rawPath, strlen($scriptDir));
    if ($relativePath === '' || $relativePath === false) {
        $relativePath = '/';
    }
} else {
    $relativePath = $rawPath;
}

if ($relativePath[0] !== '/') {
    $relativePath = '/' . $relativePath;
}

$targetUrl = $targetBase . $relativePath . ($rawQuery !== '' ? '?' . $rawQuery : '');

// MODE 1: REDIRECT
if ($mode === 'REDIRECT') {
    header('Location: ' . $targetUrl, true, 302);
    exit;
}

// MODE 2: IFRAME
if ($mode === 'IFRAME') {
    header('Content-Type: text/html; charset=utf-8');
    $safeTitle = htmlspecialchars($appTitle, ENT_QUOTES, 'UTF-8');
    $safeUrl = htmlspecialchars($targetUrl, ENT_QUOTES, 'UTF-8');
    echo "<!doctype html><html lang='id'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>";
    echo "<title>{$safeTitle}</title>";
    echo "<style>html,body{margin:0;padding:0;height:100%;width:100%;overflow:hidden;background:#f8fafc}iframe{border:0;width:100%;height:100%;display:block}</style>";
    echo "</head><body><iframe src='{$safeUrl}' title='{$safeTitle}' allow='clipboard-read; clipboard-write' allowfullscreen></iframe></body></html>";
    exit;
}

// MODE 3: PROXY (Default — URL tetap di subdomain Anda)
if (!function_exists('curl_init')) {
    renderNotice(
        'Ekstensi PHP cURL Tidak Aktif',
        'Hosting subdomain Anda belum mengaktifkan ekstensi PHP cURL yang diperlukan oleh mode PROXY.',
        [
            'Aktifkan ekstensi <code>curl</code> pada menu <strong>Select PHP Version</strong> di cPanel, atau',
            'Ubah nilai <code>ACCESS_MODE</code> di <code>config.php</code> menjadi <code>IFRAME</code> atau <code>REDIRECT</code>.',
        ],
        500
    );
}

$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$body = in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true) ? file_get_contents('php://input') : null;

// Ambil header Authorization secara aman di semua tipe server Apache/LiteSpeed/CGI/FastCGI
function getAuthorizationHeader(): ?string {
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        return trim((string)$_SERVER['HTTP_AUTHORIZATION']);
    }
    if (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        return trim((string)$_SERVER['REDIRECT_HTTP_AUTHORIZATION']);
    }
    if (function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) {
            if (strtolower((string)$k) === 'authorization') {
                return trim((string)$v);
            }
        }
    }
    return null;
}

$clientProto = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
if (!empty($_SERVER['HTTP_X_FORWARDED_PROTO'])) {
    $fp = strtolower(trim(explode(',', (string)$_SERVER['HTTP_X_FORWARDED_PROTO'])[0]));
    if ($fp === 'https' || $fp === 'http') {
        $clientProto = $fp;
    }
}
$clientHost = (string)($_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? '');

$forwardHeaders = [
    'X-Forwarded-Proto: ' . $clientProto,
    'X-Forwarded-Host: ' . $clientHost,
];
if (!empty($_SERVER['REMOTE_ADDR'])) {
    $forwardHeaders[] = 'X-Forwarded-For: ' . $_SERVER['REMOTE_ADDR'];
}
if (!empty($_SERVER['CONTENT_TYPE'])) {
    $forwardHeaders[] = 'Content-Type: ' . $_SERVER['CONTENT_TYPE'];
}
if (!empty($_SERVER['HTTP_ACCEPT'])) {
    $forwardHeaders[] = 'Accept: ' . $_SERVER['HTTP_ACCEPT'];
}
if (!empty($_SERVER['HTTP_USER_AGENT'])) {
    $forwardHeaders[] = 'User-Agent: ' . $_SERVER['HTTP_USER_AGENT'];
}
if (!empty($_SERVER['HTTP_RANGE'])) {
    $forwardHeaders[] = 'Range: ' . $_SERVER['HTTP_RANGE'];
}
if (!empty($_SERVER['HTTP_IF_NONE_MATCH'])) {
    $forwardHeaders[] = 'If-None-Match: ' . $_SERVER['HTTP_IF_NONE_MATCH'];
}
if (!empty($_SERVER['HTTP_IF_MODIFIED_SINCE'])) {
    $forwardHeaders[] = 'If-Modified-Since: ' . $_SERVER['HTTP_IF_MODIFIED_SINCE'];
}
$authHeader = getAuthorizationHeader();
if ($authHeader !== null && $authHeader !== '') {
    $forwardHeaders[] = 'Authorization: ' . $authHeader;
}

$ch = curl_init($targetUrl);
curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HEADER => true,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 15,
    CURLOPT_TIMEOUT => $timeoutSec,
    CURLOPT_HTTPHEADER => $forwardHeaders,
    CURLOPT_SSL_VERIFYPEER => $verifySsl,
    CURLOPT_SSL_VERIFYHOST => $verifySsl ? 2 : 0,
    CURLOPT_ENCODING => '',
]);

if ($method === 'HEAD') {
    curl_setopt($ch, CURLOPT_NOBODY, true);
}
if ($body !== null && $body !== false && $body !== '') {
    curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
}

$rawResponse = curl_exec($ch);
if ($rawResponse === false) {
    $errMsg = curl_error($ch);
    curl_close($ch);
    renderNotice(
        'Gagal Menghubungi Server Aplikasi SITAB',
        'Subdomain tidak dapat terhubung ke server utama saat ini.',
        [
            'Detail teknis: <code>' . htmlspecialchars($errMsg, ENT_QUOTES, 'UTF-8') . '</code>',
            'Pastikan <code>TARGET_APP_URL</code> di <code>config.php</code> benar dan sedang aktif.',
        ],
        502
    );
}

$statusCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
$headerSize = (int)curl_getinfo($ch, CURLINFO_HEADER_SIZE);
curl_close($ch);

$rawHeaders = substr((string)$rawResponse, 0, $headerSize);
$responseBody = substr((string)$rawResponse, $headerSize);

// Tangani kemungkinan header bertingkat (mis. HTTP/1.1 100 Continue) dengan mengambil blok terakhir
$headerBlocks = preg_split("/\\r?\\n\\r?\\n/", trim($rawHeaders));
$finalHeaderBlock = is_array($headerBlocks) && count($headerBlocks) > 0
    ? (string)end($headerBlocks)
    : trim($rawHeaders);

http_response_code($statusCode > 0 ? $statusCode : 200);

$skipResponseHeaders = [
    'transfer-encoding',
    'content-encoding',
    'content-length',
    'connection',
    'keep-alive',
    'strict-transport-security',
    'x-frame-options',
];

$subdomainBase = $clientProto . '://' . $clientHost . ($scriptDir !== '' && $scriptDir !== '.' ? $scriptDir : '');
$headerLines = preg_split("/\\r\\n|\\n|\\r/", $finalHeaderBlock);
if (is_array($headerLines)) {
    foreach ($headerLines as $line) {
        if ($line === '' || strpos($line, 'HTTP/') === 0 || strpos($line, ':') === false) {
            continue;
        }
        [$name, $value] = explode(':', $line, 2);
        $lower = strtolower(trim($name));
        $val = trim($value);
        if (in_array($lower, $skipResponseHeaders, true)) {
            continue;
        }
        if ($lower === 'location' && $clientHost !== '' && stripos($val, $targetBase) === 0) {
            $val = $subdomainBase . substr($val, strlen($targetBase));
        }
        header(trim($name) . ': ' . $val, $lower !== 'set-cookie');
    }
}

if ($method !== 'HEAD') {
    echo $responseBody;
}
`;

  const htaccess = `# SITAB — Konfigurasi Apache / LiteSpeed untuk cPanel Subdomain
DirectoryIndex index.php index.html
Options -Indexes

# Lindungi file konfigurasi & panduan agar tidak bisa dibuka langsung dari browser
<FilesMatch "^(config\\.php|PANDUAN_PASANG_SUBDOMAIN\\.txt|README\\.md)$">
  <IfModule mod_authz_core.c>
    Require all denied
  </IfModule>
  <IfModule !mod_authz_core.c>
    Order allow,deny
    Deny from all
  </IfModule>
</FilesMatch>

<IfModule mod_setenvif.c>
  SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1
</IfModule>

<IfModule mod_rewrite.c>
  RewriteEngine On

  # Opsional: aktifkan baris berikut jika ingin memaksa HTTPS otomatis
  # RewriteCond %{HTTPS} !=on
  # RewriteCond %{HTTP:X-Forwarded-Proto} !https
  # RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]

  # Teruskan header Authorization ke PHP (penting untuk login Bearer token SITAB)
  RewriteCond %{HTTP:Authorization} .
  RewriteRule ^ - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]

  # Biarkan file robots.txt diakses langsung
  RewriteRule ^robots\\.txt$ - [L]

  # Arahkan seluruh permintaan (halaman, /api/*, /assets/*, dll.) ke gateway index.php
  RewriteCond %{REQUEST_FILENAME} !index\\.php$
  RewriteRule ^ index.php [QSA,L]
</IfModule>
`;

  const fallbackTarget = targetUrl && /^https?:\/\//i.test(targetUrl) ? targetUrl : '';
  const indexHtml = `<!doctype html>
<html lang="id">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)}</title>
    ${fallbackTarget ? `<meta http-equiv="refresh" content="0;url=${escapeHtml(fallbackTarget)}" />` : ''}
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; display: flex; align-items: center; justify-content: center; min-height: 100vh; box-sizing: border-box; }
      .card { max-width: 560px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 28px; box-shadow: 0 4px 16px rgba(15,23,42,.06); }
      h1 { font-size: 18px; margin: 0 0 8px; color: #123b75; }
      p { font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 12px; }
      code { background: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-size: 12px; }
      a.btn { display: inline-block; margin-top: 8px; padding: 10px 16px; background: #1d4ed8; color: #fff; text-decoration: none; border-radius: 8px; font-size: 13px; font-weight: 600; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${escapeHtml(title)}</h1>
      ${
        fallbackTarget
          ? `<p>Mengarahkan ke aplikasi SITAB...</p><a class="btn" href="${escapeHtml(fallbackTarget)}">Buka Aplikasi SITAB</a>`
          : `<p>Halaman ini adalah cadangan statis. Pada hosting cPanel dengan PHP aktif, file <code>index.php</code> akan dijalankan otomatis. Pastikan Anda sudah mengisi <code>TARGET_APP_URL</code> di <code>config.php</code>.</p>`
      }
    </div>
  </body>
</html>
`;

  const robotsTxt = `User-agent: *
Disallow: /api/
Disallow: /config.php
`;

  const guideTxt = `================================================================
PANDUAN PASANG PAKET AKSES SUBDOMAIN SITAB (cPanel File Manager)
================================================================
Sekolah : ${school}
Mode    : ${mode}
Target  : ${targetUrl || '(isi di config.php setelah diekstrak)'}

LANGKAH PEMASANGAN:
1. Buka cPanel Hosting -> menu "File Manager".
2. Masuk ke folder root subdomain Anda (contoh: public_html/tabungan atau tabungan.domainanda.com).
3. Klik tombol "Upload", lalu unggah file ZIP ini (SITAB_Subdomain_Hosting.zip).
4. Kembali ke File Manager, klik kanan file ZIP -> pilih "Extract".
   Pastikan file tersembunyi ".htaccess" ikut terekstrak (aktifkan "Show Hidden Files" di menu Settings pojok kanan atas File Manager untuk memastikan).
5. Klik kanan "config.php" -> pilih "Edit".
   Isi baris TARGET_APP_URL dengan alamat server aplikasi SITAB yang aktif.
   Contoh benar : https://sitab-sekolah-xyz.run.app
   Contoh salah : https://github.com/username/sitab (GitHub hanya tempat menyimpan kode!)
6. Pastikan SSL (HTTPS / AutoSSL) aktif untuk subdomain Anda di cPanel.
7. Uji koneksi dengan membuka:
   https://subdomain-anda.com/?__sitab_check=1
   Jika semua bertanda hijau ("Aktif" / "Terisi"), buka alamat subdomain utama Anda:
   https://subdomain-anda.com

CATATAN PENTING:
- Dengan mode PROXY, URL di browser tetap memakai nama subdomain Anda sendiri.
- Semua penyimpanan data tetap berjalan di server utama TARGET_APP_URL.
- Jika hosting menonaktifkan PHP cURL, ubah ACCESS_MODE di config.php menjadi 'IFRAME' atau 'REDIRECT'.
- Jika Anda menggunakan fitur tautan laporan PDF WhatsApp, atur juga variabel lingkungan APP_URL di server utama ke alamat subdomain Anda agar tautan PDF ikut memakai subdomain.
- Jangan lupa hapus file SITAB_Subdomain_Hosting.zip dari File Manager setelah selesai diekstrak demi kerapian.
`;

  return [
    {
      name: 'config.php',
      content: configPhp,
      description: 'Pengaturan URL server aktif, judul, dan mode akses (PROXY / IFRAME / REDIRECT).',
    },
    {
      name: 'index.php',
      content: indexPhp,
      description: 'Gateway utama PHP yang meneruskan halaman, API Bearer token, dan file PDF/gambar melalui subdomain.',
    },
    {
      name: '.htaccess',
      content: htaccess,
      description: 'Aturan Apache/LiteSpeed cPanel agar semua rute & header login diteruskan ke index.php serta melindungi config.php.',
    },
    {
      name: 'index.html',
      content: indexHtml,
      description: 'Halaman cadangan statis jika hosting tidak menjalankan PHP.',
    },
    {
      name: 'robots.txt',
      content: robotsTxt,
      description: 'Mencegah mesin pencari mengindeks endpoint API dan konfigurasi.',
    },
    {
      name: 'PANDUAN_PASANG_SUBDOMAIN.txt',
      content: guideTxt,
      description: 'Panduan langkah demi langkah pemasangan di cPanel File Manager.',
    },
  ];
}
