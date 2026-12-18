<?php
// Copy this file to config.php on the server and fill it in.
// Nothing here is secret: the anon (publishable) key is already public in the app.
return [
  // The address this folder is served at, no trailing slash.
  'public_base_url' => 'https://files.palmerindustries.com',

  // The Kordelo Supabase project, used only to check who is signed in.
  'supabase_url' => 'https://cvoacnawebiaribihdtv.supabase.co',
  'supabase_anon_key' => 'PASTE_THE_REACT_APP_SUPABASE_ANON_KEY_HERE',

  // Neon Auth (Neon console → Better Auth → the Auth URL), when the app runs
  // on Neon. Tokens from either are accepted, so both work during the move.
  'neon_auth_url' => '',

  // Sites allowed to upload from the browser.
  'allowed_origins' => [
    'https://palmer-taskflow.vercel.app',
    'http://localhost:3000',
  ],

  // Largest upload for signed-in people, and for the public submission form.
  'max_bytes' => 100 * 1024 * 1024,
  'guest_max_bytes' => 15 * 1024 * 1024,
];
