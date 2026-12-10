<?php
// POST multipart: path=<folder/…/name.ext>, file=<the file>, upsert=1 (optional)
// → { url, path }
require __DIR__ . '/lib.php';
cors();
$user = current_user();

$path = clean_path($_POST['path'] ?? '');
if (!$path) reply(400, ['error' => 'Bad file path']);

$f = $_FILES['file'] ?? null;
if (!$f || ($f['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
  $err = $f['error'] ?? UPLOAD_ERR_NO_FILE;
  $big = in_array($err, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) || empty($_FILES);
  reply($big ? 413 : 400, ['error' => $big ? 'That file is too big for the server.' : 'No file arrived.']);
}

$max = $user ? $CONFIG['max_bytes'] : $CONFIG['guest_max_bytes'];
if ($f['size'] > $max) reply(413, ['error' => 'That file is over ' . round($max / 1048576) . ' MB.']);

// Guests (the public submission form) may only add new images to submissions/.
if (!$user) {
  if (explode('/', $path)[0] !== 'submissions') reply(401, ['error' => 'Sign in to upload files.']);
  $type = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']);
  if (!in_array($type, ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], true)) reply(415, ['error' => 'Only images can be submitted.']);
}

$dest = FILES_DIR . '/' . $path;
if (is_file($dest) && !($user && !empty($_POST['upsert']))) reply(409, ['error' => 'A file with that name already exists.']);
if (!is_dir(dirname($dest)) && !mkdir(dirname($dest), 0755, true)) reply(500, ['error' => 'Could not create the folder.']);
if (!move_uploaded_file($f['tmp_name'], $dest)) reply(500, ['error' => 'Could not save the file.']);
@chmod($dest, 0644);

reply(200, ['url' => public_url($path), 'path' => $path]);
