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

// Lets the TaskFlow site (and only it) call these scripts from the browser.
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

// The signed-in TaskFlow user, asked of Supabase itself, or null for a guest.
// A token that is present but not accepted is refused outright.
function current_user() {
  global $CONFIG;
  $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
  if (!preg_match('/^Bearer\s+(\S+)$/', $auth, $m)) return null;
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
