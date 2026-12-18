<?php
// POST JSON { "url": "<Asana file download link>", "path": "comments/<task id>/<name.ext>" }
// → { url, path, size, type, w?, h? }
//
// Copies a file from Asana into files/, server to server. Browsers can't
// download Asana's files from another site (no CORS), so the Asana import
// asks this script instead. Signed-in Kordelo users only, and only from
// Asana's own file storage.
require __DIR__ . '/lib.php';
cors();
if (!current_user()) reply(401, ['error' => 'Sign in to import files.']);

$body = json_decode(file_get_contents('php://input'), true);
$src = (string)($body['url'] ?? '');
$path = clean_path($body['path'] ?? '');
if (!$path) reply(400, ['error' => 'Bad file path']);

// Only Asana's storage: its S3 buckets (asana-….s3…amazonaws.com) and app.asana.com.
$u = parse_url($src);
$host = strtolower($u['host'] ?? '');
$okHost = ($u['scheme'] ?? '') === 'https' && (
  preg_match('/^asana[a-z0-9.-]*\.s3([.-][a-z0-9-]+)*\.amazonaws\.com$/', $host)
  || ($host === 's3.amazonaws.com' && preg_match('#^/asana#', $u['path'] ?? ''))
  || $host === 'app.asana.com'
);
if (!$okHost) reply(400, ['error' => 'Only files stored by Asana can be copied.']);

$dest = FILES_DIR . '/' . $path;
if (is_file($dest)) reply(409, ['error' => 'A file with that name already exists.']);
if (!is_dir(dirname($dest)) && !mkdir(dirname($dest), 0755, true)) reply(500, ['error' => 'Could not create the folder.']);

$max = $CONFIG['max_bytes'];
$tmp = $dest . '.' . getmypid() . '.part';
$fh = fopen($tmp, 'wb');
if (!$fh) reply(500, ['error' => 'Could not save the file.']);
$got = 0;
$ch = curl_init($src);
curl_setopt_array($ch, [
  CURLOPT_FOLLOWLOCATION => false, // a redirect could lead anywhere
  CURLOPT_CONNECTTIMEOUT => 10,
  CURLOPT_TIMEOUT => 120,
  CURLOPT_HTTPHEADER => ['Accept: */*'],
  CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use ($fh, &$got, $max) {
    $got += strlen($chunk);
    if ($got > $max) return 0; // stops the download
    return fwrite($fh, $chunk);
  },
]);
$ok = curl_exec($ch);
$code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
fclose($fh);

if ($got > $max) { @unlink($tmp); reply(413, ['error' => 'That file is over ' . round($max / 1048576) . ' MB.']); }
if (!$ok || $code !== 200 || !$got) { @unlink($tmp); reply(502, ['error' => "Asana didn't hand the file over (status $code). Its link may have expired."]); }
if (!@rename($tmp, $dest)) { @unlink($tmp); reply(500, ['error' => 'Could not save the file.']); }
@chmod($dest, 0644);

$type = (new finfo(FILEINFO_MIME_TYPE))->file($dest) ?: 'application/octet-stream';
$out = ['url' => public_url($path), 'path' => $path, 'size' => $got, 'type' => $type];
if (strpos($type, 'image/') === 0) {
  $info = @getimagesize($dest);
  if ($info) { $out['w'] = $info[0]; $out['h'] = $info[1]; }
}
reply(200, $out);
