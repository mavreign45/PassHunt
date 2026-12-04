'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadEnvFile } = require('../lib/env');
const { createDatabase } = require('../lib/database');

const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env');
const envLoaded = loadEnvFile(envPath);

function print(label, value) {
  console.log(`${label.padEnd(16)} ${value}`);
}

function mask(value) {
  const text = String(value || '');
  return text ? `present (${text.slice(0, 6)}…)` : 'missing';
}

async function main() {
  print('Project', root);
  print('.env', envLoaded ? `found at ${envPath}` : `not found at ${envPath}`);
  print('NODE_ENV', process.env.NODE_ENV || '(unset)');
  const supabaseUrl =
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const anonKey =
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    '';
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    '';

  print('SUPABASE_URL', supabaseUrl || 'missing');
  print('Anon key', mask(anonKey));
  print('Service key', serviceKey ? 'present (hidden)' : 'missing');

  const configured = Boolean(supabaseUrl && anonKey && serviceKey);

  if (!configured) {
    console.log('');
    console.log('Supabase is not fully configured. Set SUPABASE_URL, SUPABASE_ANON_KEY,');
    console.log('and SUPABASE_SERVICE_ROLE_KEY in .env. The server will refuse to start.');
    process.exitCode = 1;
    return;
  }

  const database = await createDatabase({ root, env: process.env });

  try {
    await database.init();
    await database.ping();

    console.log('');
    print('Storage', database.kind);
    const target = database.describe?.() || {};
    print('Project host', target.host || 'unknown');
    print('Connection', 'OK');

    const stats = await database.stats();
    print('profiles', stats.profiles);
    print(
      'app_state',
      `${stats.stateBytes} bytes${stats.stateUpdatedAt ? ` (updated ${stats.stateUpdatedAt})` : ''}`,
    );

    const state = stats.stateBytes > 0 ? await database.peekState() : null;

    if (state && Object.keys(state).length > 0) {
      print('event players', Object.keys(state.players || {}).length);
      print('event booths', Object.keys(state.booths || {}).length);
      print('event attempts', Array.isArray(state.attempts) ? state.attempts.length : 0);
    } else {
      print('event state', 'EMPTY — no event data has been written yet');
      console.log('');
      console.log('Start the app once; it imports data/passhunt.json into app_state when the');
      console.log('state row is empty. Logging in alone only creates a profile row.');
    }

    const writeCheck = await database.checkWrite();
    print(
      'Write test',
      writeCheck?.skipped ? 'skipped (app_state row is absent; the app creates it)' : 'OK',
    );

    if (stats.profiles === 0 && stats.stateBytes === 0) {
      console.log('');
      console.log('Supabase is connected, but no player profile or event data exists yet.');
      console.log('Sign in through the app and start a booth to create rows.');
    }
  } finally {
    await database.close();
  }
}

main().catch((error) => {
  console.error('');
  console.error('Supabase check failed:', error.message);
  process.exitCode = 1;
});
