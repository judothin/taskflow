<?php
// POST JSON { "paths": ["comments/…/x.png", …] } → { removed: [...] }
// Signed-in Kordelo users only (the same rule Supabase Storage had).
require __DIR__ . '/lib.php';
cors();
if (!current_user()) reply(401, ['error' => 'Sign in to delete files.']);

$body = json_decode(file_get_contents('php://input'), true);
$paths = is_array($body['paths'] ?? null) ? array_slice($body['paths'], 0, 500) : [];
$removed = [];
foreach ($paths as $p) {
  $p = clean_path($p);
  if (!$p) continue;
  $file = FILES_DIR . '/' . $p;
  if (is_file($file) && unlink($file)) $removed[] = $p;
  // Its thumbnails (thumb.php) go with it.
  foreach (glob(__DIR__ . '/thumbs/*/' . $p . '.{webp,jpg}', GLOB_BRACE) ?: [] as $t) @unlink($t);
}
reply(200, ['removed' => $removed]);
