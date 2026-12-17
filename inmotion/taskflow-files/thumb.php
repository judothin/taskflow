<?php
// GET thumb.php?p=<path under files/>&w=<width>
// A smaller copy of an uploaded image, so boards and cards don't download
// full-size originals. Made once per size and kept in thumbs/; after that
// it's just a file read. Anything that isn't a resizable image (or is
// already small) redirects to the original.
//
// Public, like files/ itself: it only ever serves smaller versions of
// files that are already public.
require __DIR__ . '/lib.php';
header('Access-Control-Allow-Origin: *'); // the app checks this script is here

const WIDTHS = [240, 480, 960, 1600, 2400];
const THUMBS_DIR = __DIR__ . '/thumbs';

function to_original($path) {
  header('Cache-Control: public, max-age=86400');
  header('Location: ' . public_url($path), true, 302);
  exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET' && ($_SERVER['REQUEST_METHOD'] ?? '') !== 'HEAD') {
  http_response_code(405); exit;
}

$path = clean_path($_GET['p'] ?? '');
if (!$path) { http_response_code(400); exit; }
$src = FILES_DIR . '/' . $path;
if (!is_file($src)) { http_response_code(404); exit; }

// Snap to a few sizes so one image never has more than five thumbnails.
$want = max(1, (int)($_GET['w'] ?? 960));
$w = WIDTHS[count(WIDTHS) - 1];
foreach (WIDTHS as $s) { if ($s >= $want) { $w = $s; break; } }

$ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
if (!in_array($ext, ['jpg', 'jpeg', 'png', 'webp', 'gif'], true) || !function_exists('imagecreatetruecolor')) to_original($path);

$webp = function_exists('imagewebp');
$out = THUMBS_DIR . "/$w/$path." . ($webp ? 'webp' : 'jpg');
$type = $webp ? 'image/webp' : 'image/jpeg';

function send($file, $type) {
  header("Content-Type: $type");
  header('Content-Length: ' . filesize($file));
  // Upload names are unique, so a thumbnail never changes.
  header('Cache-Control: public, max-age=31536000, immutable');
  header('Access-Control-Allow-Origin: *');
  header('X-Content-Type-Options: nosniff');
  readfile($file);
  exit;
}

if (is_file($out) && filemtime($out) >= filemtime($src)) send($out, $type);

$info = @getimagesize($src);
if (!$info || empty($info[0]) || empty($info[1])) to_original($path);
[$ow, $oh] = $info;
// Already about this small, or an animated GIF (which would lose its motion): the original is fine.
if ($ow <= $w * 1.15) to_original($path);
if ($info[2] === IMAGETYPE_GIF && substr_count((string)file_get_contents($src, false, null, 0, 4 * 1024 * 1024), "\x21\xF9\x04") > 1) to_original($path);
// Very large originals need lots of memory to decode; skip them rather than fail.
if ($ow * $oh > 60000000) to_original($path);
@ini_set('memory_limit', '512M');
@set_time_limit(60);

$img = null;
switch ($info[2]) {
  case IMAGETYPE_JPEG: $img = @imagecreatefromjpeg($src); break;
  case IMAGETYPE_PNG:  $img = @imagecreatefrompng($src); break;
  case IMAGETYPE_GIF:  $img = @imagecreatefromgif($src); break;
  case IMAGETYPE_WEBP: $img = function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($src) : null; break;
}
if (!$img) to_original($path);

// Phone photos store their rotation separately; apply it.
if ($info[2] === IMAGETYPE_JPEG && function_exists('exif_read_data')) {
  $exif = @exif_read_data($src);
  $o = (int)($exif['Orientation'] ?? 1);
  if (in_array($o, [3, 6, 8], true)) {
    $img = imagerotate($img, [3 => 180, 6 => -90, 8 => 90][$o], 0);
    if (in_array($o, [6, 8], true)) [$ow, $oh] = [$oh, $ow];
  }
}

$h = max(1, (int)round($oh * $w / $ow));
$dst = imagecreatetruecolor($w, $h);
if ($webp) {
  imagealphablending($dst, false);
  imagesavealpha($dst, true);
  imagefill($dst, 0, 0, imagecolorallocatealpha($dst, 0, 0, 0, 127));
} else {
  imagefill($dst, 0, 0, imagecolorallocate($dst, 255, 255, 255)); // JPEG has no transparency
}
imagecopyresampled($dst, $img, 0, 0, 0, 0, $w, $h, $ow, $oh);
imagedestroy($img);

if (!is_dir(dirname($out)) && !@mkdir(dirname($out), 0755, true)) { imagedestroy($dst); to_original($path); }
$tmp = $out . '.' . getmypid() . '.tmp';
$ok = $webp ? imagewebp($dst, $tmp, 80) : imagejpeg($dst, $tmp, 82);
imagedestroy($dst);
if (!$ok || !@rename($tmp, $out)) { @unlink($tmp); to_original($path); }
@chmod($out, 0644);
send($out, $type);
