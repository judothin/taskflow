<?php
// Shared by upload.php and delete.php. Not reachable on its own (.htaccess).

if (!is_file(__DIR__ . '/config.php')) {
  http_response_code(500);
  header('Content-Type: application/json');
  echo json_encode(['error' => 'config.php is missing: copy config.sample.php to config.php and fill it in']);
  exit;
}
$CONFIG = require __DIR__ . '/config.php';

const FILES_DIR = __DIR__ . '/files';

// Top-level folders the app uploads into. Anything else is refused.
const FOLDERS = ['tasks', 'comments', 'chat', 'context', 'backgrounds', 'avatars', 'projects', 'reviews', 'org-logos', 'submissions',
  // Older folders, kept so moved files can still be deleted.
  'file-entries', 'project-comments', 'pet-environments'];

// Never stored, whatever the folder: anything the server could run.
const BLOCKED_EXT = '/\.(php\d?|phtml|phar|pht|phps|cgi|pl|py|rb|sh|bash|asp|aspx|jsp|shtml|htaccess|htpasswd|ini|user\.ini)$/i';

function reply($status, $body) {
  http_response_code($status);
  header('Content-Type: application/json');
  header('Cache-Control: no-store');
  echo json_encode($body);
  exit;
}

// Lets the Kordelo site (and only it) call these scripts from the browser.
function cors() {
  global $CONFIG;
  $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
  if ($origin !== '' && in_array($origin, $CONFIG['allowed_origins'], true)) {
    header("Access-Control-Allow-Origin: $origin");
    header('Vary: Origin');
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Authorization, Content-Type');
    header('Access-Control-Max-Age: 86400');
  }
  if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') { http_response_code(204); exit; }
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') reply(405, ['error' => 'POST only']);
}

function b64url_decode($s) {
  return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4));
}

// Neon Auth's public signing keys, kept for an hour (or fetched again when a
// token names a key we don't have).
function neon_keys($fresh = false) {
  global $CONFIG;
  $cache = __DIR__ . '/.neon-jwks.json';
  if (!$fresh && is_file($cache) && filemtime($cache) > time() - 3600) {
    $keys = json_decode((string)file_get_contents($cache), true);
    if (is_array($keys)) return $keys;
  }
  $ch = curl_init(rtrim($CONFIG['neon_auth_url'], '/') . '/.well-known/jwks.json');
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10]);
  $body = curl_exec($ch);
  $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
  curl_close($ch);
  $keys = $code === 200 ? (json_decode($body, true)['keys'] ?? null) : null;
  if (!is_array($keys)) return [];
  @file_put_contents($cache, json_encode($keys));
  return $keys;
}

// A Neon Auth token: the user it's for if its signature (Ed25519) checks
// out and it hasn't expired, false if it's a Neon token that doesn't, or
// null if it isn't one (so the Supabase check gets it).
function neon_user($token) {
  global $CONFIG;
  if (empty($CONFIG['neon_auth_url'])) return null;
  $parts = explode('.', $token);
  if (count($parts) !== 3) return null;
  $head = json_decode(b64url_decode($parts[0]), true);
  if (!is_array($head) || ($head['alg'] ?? '') !== 'EdDSA') return null;
  if (!function_exists('sodium_crypto_sign_verify_detached')) return neon_user_via_api($token, $parts);
  $find = function ($keys) use ($head) {
    foreach ($keys as $k) if (($k['kty'] ?? '') === 'OKP' && ($k['crv'] ?? '') === 'Ed25519' && (!isset($head['kid']) || ($k['kid'] ?? null) === $head['kid'])) return $k;
    return null;
  };
  $key = $find(neon_keys()) ?: $find(neon_keys(true));
  if (!$key) return false;
  $ok = sodium_crypto_sign_verify_detached(b64url_decode($parts[2]), $parts[0] . '.' . $parts[1], b64url_decode($key['x']));
  if (!$ok) return false;
  $claims = json_decode(b64url_decode($parts[1]), true);
  if (!is_array($claims) || empty($claims['sub']) || (isset($claims['exp']) && $claims['exp'] < time())) return false;
  return ['id' => $claims['sub'], 'email' => $claims['email'] ?? null];
}

// Without PHP's sodium extension (some hosts don't offer it), Neon checks
// the token: its Data API verifies the signature and expiry on every request
// and answers 401 to anything forged, altered or expired. Its address sits
// next to Neon Auth's (…neonauth…/db/auth → …apirest…/db/rest/v1), or set
// neon_data_api_url in config.php. A yes is remembered for five minutes.
function neon_user_via_api($token, $parts) {
  global $CONFIG;
  $claims = json_decode(b64url_decode($parts[1]), true);
  if (!is_array($claims) || empty($claims['sub']) || (isset($claims['exp']) && $claims['exp'] < time())) return false;
  $user = ['id' => $claims['sub'], 'email' => $claims['email'] ?? null];
  $cache = sys_get_temp_dir() . '/kordelo-neon-ok-' . hash('sha256', $token);
  if (is_file($cache) && filemtime($cache) > time() - 300) return $user;
  $api = $CONFIG['neon_data_api_url'] ?? '';
  if (!$api) $api = preg_replace(['~\.neonauth\.~', '~/auth/?$~'], ['.apirest.', '/rest/v1'], rtrim($CONFIG['neon_auth_url'], '/'));
  $ch = curl_init(rtrim($api, '/') . '/profiles?select=id&limit=1');
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token]]);
  curl_exec($ch);
  $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
  curl_close($ch);
  if ($code === 200) { @touch($cache); return $user; }
  if ($code === 401 || $code === 403) return false;
  reply(502, ['error' => "Couldn't reach Neon to check your sign-in. Try again in a moment."]);
}

// The signed-in Kordelo user, from a Neon Auth token or asked of Supabase
// itself, or null for a guest. A token that is present but not accepted is
// refused outright.
function current_user() {
  global $CONFIG;
  $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
  if (!preg_match('/^Bearer\s+(\S+)$/', $auth, $m)) return null;
  $neon = neon_user($m[1]);
  if (is_array($neon)) return $neon;
  // A Neon sign-in this server can't check yet: say why, not "expired".
  if ($neon === null) {
    $head = json_decode(b64url_decode(explode('.', $m[1])[0] ?? ''), true);
    if (is_array($head) && ($head['alg'] ?? '') === 'EdDSA') {
      reply(500, ['error' => "The file server can't check Neon sign-ins yet: set neon_auth_url in its config.php."]);
    }
  }
  if ($neon === false || empty($CONFIG['supabase_url'])) reply(401, ['error' => 'Your session has expired. Sign in again.']);
  $ch = curl_init(rtrim($CONFIG['supabase_url'], '/') . '/auth/v1/user');
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 10,
    CURLOPT_HTTPHEADER => ['apikey: ' . $CONFIG['supabase_anon_key'], 'Authorization: Bearer ' . $m[1]],
  ]);
  $body = curl_exec($ch);
  $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
  curl_close($ch);
  $user = $code === 200 ? json_decode($body, true) : null;
  if (!$user || empty($user['id'])) reply(401, ['error' => 'Your session has expired. Sign in again.']);
  return $user;
}

// A safe relative path such as "comments/<task id>/123-ab12cd.png", or null.
function clean_path($path) {
  $path = trim((string)$path, "/ \t\n\r");
  if ($path === '' || strlen($path) > 300) return null;
  if (!preg_match('#^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+){1,4}$#', $path)) return null;
  foreach (explode('/', $path) as $part) if ($part === '' || $part[0] === '.') return null;
  if (!in_array(explode('/', $path)[0], FOLDERS, true)) return null;
  if (preg_match(BLOCKED_EXT, $path)) return null;
  return $path;
}

function public_url($path) {
  global $CONFIG;
  return rtrim($CONFIG['public_base_url'], '/') . '/files/' . implode('/', array_map('rawurlencode', explode('/', $path)));
}
