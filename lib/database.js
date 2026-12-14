'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');

function supabaseError(error, context) {
  const message = error?.message || String(error || 'Unknown Supabase error.');
  return new Error(`${context}: ${message}`);
}

function readSupabaseConfig(env = process.env) {
  const url = String(
    env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '',
  )
    .trim()
    .replace(/\/+$/, '');
  const anonKey = String(
    env.SUPABASE_ANON_KEY ||
      env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      env.SUPABASE_PUBLISHABLE_KEY ||
      '',
  ).trim();
  const serviceRoleKey = String(
    env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SECRET_KEY ||
      env.SUPABASE_SERVICE_KEY ||
      '',
  ).trim();

  if (!url || !serviceRoleKey || !anonKey) {
    throw new Error(
      'Supabase is required. Set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env. NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY are also accepted.',
    );
  }

  if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) {
    throw new Error('SUPABASE_URL must be an https:// project URL.');
  }

  return { url, serviceRoleKey, anonKey };
}

async function createDatabase({ root, env = process.env }) {
  return createSupabaseDatabase({ root, env });
}

function createSupabaseDatabase({ root, env }) {
  const config = readSupabaseConfig(env);
  const client = createClient(config.url, config.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { 'X-Client-Info': 'passhunt-server' },
    },
  });

  let initialized = false;

  async function init() {
    if (initialized) {
      return;
    }

    const [stateResult, profileResult, authResult] = await Promise.all([
      client.from('app_state').select('id').limit(1),
      client.from('profiles').select('id').limit(1),
      client.auth.admin.listUsers({ page: 1, perPage: 1 }),
    ]);

    if (stateResult.error || profileResult.error) {
      throw new Error(
        `Supabase tables are not ready. Run db/supabase.sql in the Supabase SQL Editor. ${
          stateResult.error?.message || profileResult.error?.message || ''
        }`.trim(),
      );
    }

    if (authResult.error) {
      throw new Error(
        `SUPABASE_SERVICE_ROLE_KEY is not valid for admin access. ${
          authResult.error.message || ''
        }`.trim(),
      );
    }

    initialized = true;
  }

  const database = {
    kind: 'supabase',

    init,
    client,

    async ping() {
      await init();
      const { error } = await client.from('app_state').select('id').eq('id', 1).limit(1);
      if (error) {
        throw supabaseError(error, 'Supabase connection failed');
      }
      return true;
    },

    describe() {
      let host = '';

      try {
        host = new URL(config.url).host;
      } catch {
        host = config.url;
      }

      return {
        kind: 'supabase',
        host,
        database: 'profiles + app_state',
      };
    },

    async stats() {
      await init();
      const [profileCount, stateResult] = await Promise.all([
        client.from('profiles').select('id', { count: 'exact', head: true }),
        client.from('app_state').select('state, updated_at').eq('id', 1).maybeSingle(),
      ]);

      if (profileCount.error || stateResult.error) {
        throw supabaseError(
          profileCount.error || stateResult.error,
          'Could not read Supabase stats',
        );
      }

      const state = stateResult.data?.state;
      const serialized = state ? JSON.stringify(state) : '';

      return {
        profiles: Number(profileCount.count || 0),
        stateBytes: Buffer.byteLength(serialized, 'utf8'),
        stateUpdatedAt: stateResult.data?.updated_at || null,
      };
    },

    async peekState() {
      await init();
      const { data, error } = await client
        .from('app_state')
        .select('state')
        .eq('id', 1)
        .maybeSingle();

      if (error) {
        throw supabaseError(error, 'Could not read app_state');
      }

      return data?.state || null;
    },

    async loadState() {
      const state = await database.peekState();

      if (state && typeof state === 'object' && Object.keys(state).length > 0) {
        return JSON.stringify(state);
      }

      const seedFile = path.join(root, 'data', 'passhunt.json');
      let seed;

      try {
        seed = await fs.readFile(seedFile, 'utf8');
      } catch {
        return null;
      }

      JSON.parse(seed);
      await database.saveState(seed);
      return seed;
    },

    async saveState(snapshot) {
      await init();
      const state = JSON.parse(snapshot);
      const { error } = await client.from('app_state').upsert(
        {
          id: 1,
          state,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' },
      );

      if (error) {
        throw supabaseError(error, 'Could not save app_state');
      }
    },

    async checkWrite() {
      await init();
      const { data, error } = await client
        .from('app_state')
        .select('state')
        .eq('id', 1)
        .maybeSingle();

      if (error) {
        throw supabaseError(error, 'Could not read app_state for the write test');
      }

      if (!data) {
        return { skipped: true };
      }

      const { error: writeError } = await client
        .from('app_state')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', 1);

      if (writeError) {
        throw supabaseError(writeError, 'Could not write app_state');
      }

      return { skipped: false };
    },

    async getProfile(userId) {
      await init();
      const { data, error } = await client
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (error) {
        throw supabaseError(error, 'Could not load profile');
      }

      return data || null;
    },

    async upsertProfile(profile) {
      await init();
      const { data, error } = await client
        .from('profiles')
        .upsert(profile, { onConflict: 'id' })
        .select('*')
        .single();

      if (error) {
        throw supabaseError(error, 'Could not save profile');
      }

      return data;
    },

    async updateProfileName(userId, name) {
      await init();
      const { data, error } = await client
        .from('profiles')
        .update({ name })
        .eq('id', userId)
        .select('*')
        .single();

      if (error) {
        throw supabaseError(error, 'Could not update profile name');
      }

      return data;
    },

    async updateProfilePicture(userId, picture) {
      await init();
      const { data, error } = await client
        .from('profiles')
        .update({ picture })
        .eq('id', userId)
        .select('*')
        .single();

      if (error) {
        throw supabaseError(error, 'Could not update profile photo');
      }

      return data;
    },

    async updateProfilePassPhrase(userId, words) {
      await init();
      const { data, error } = await client
        .from('profiles')
        .update({ pass_phrase: words })
        .eq('id', userId)
        .select('*')
        .single();

      if (error) {
        throw supabaseError(error, 'Could not update Pass phrase');
      }

      return data;
    },

    async close() {
      // Supabase's REST client has no pool to close.
    },
  };

  return database;
}

module.exports = {
  createDatabase,
  readSupabaseConfig,
};
