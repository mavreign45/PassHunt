'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const USER_COLUMNS =
  'id, player_id, name, email, email_normalized, password_hash, google_sub, picture, google_picture, provider, pass_phrase, created_at, last_login';

function mapUser(row) {
  if (!row) {
    return null;
  }

  let passPhrase = null;

  if (typeof row.pass_phrase === 'string' && row.pass_phrase) {
    try {
      const parsed = JSON.parse(row.pass_phrase);
      if (Array.isArray(parsed) && parsed.every((word) => typeof word === 'string')) {
        passPhrase = parsed.slice(0, 5);
      }
    } catch {
      passPhrase = null;
    }
  }

  return {
    id: Number(row.id),
    playerId: String(row.player_id),
    name: String(row.name),
    email: String(row.email || ''),
    emailNormalized: String(row.email_normalized || ''),
    passwordHash: row.password_hash ? String(row.password_hash) : '',
    googleSub: row.google_sub ? String(row.google_sub) : '',
    picture: String(row.picture || ''),
    googlePicture: String(row.google_picture || ''),
    provider: String(row.provider),
    passPhrase,
    createdAt: String(row.created_at),
    lastLogin: String(row.last_login),
  };
}

function mysqlErrorCode(error) {
  return error && typeof error === 'object' ? error.code : '';
}

async function createDatabase({ root, env = process.env }) {
  const configured = Boolean(env.DB_HOST && env.DB_NAME && env.DB_USER);

  if (configured) {
    return createMysqlDatabase({ root, env });
  }

  if (String(env.NODE_ENV || '').toLowerCase() === 'development') {
    return createDevelopmentDatabase({ root });
  }

  throw new Error(
    'MySQL is required. Set DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, and DB_NAME in .env, or set NODE_ENV=development for the local JSON fallback.',
  );
}

function createMysqlDatabase({ root, env }) {
  let mysql;
  let pool;
  let initialized = false;

  const database = {
    kind: 'mysql',

    async init() {
      if (initialized) {
        return;
      }

      try {
        mysql = require('mysql2/promise');
      } catch {
        throw new Error('The mysql2 package is missing. Run npm install on the server.');
      }

      const ssl =
        String(env.DB_SSL || '').toLowerCase() === 'true'
          ? { rejectUnauthorized: false }
          : undefined;

      pool = mysql.createPool({
        host: env.DB_HOST,
        port: Number(env.DB_PORT) || 3306,
        user: env.DB_USER,
        password: env.DB_PASSWORD,
        database: env.DB_NAME,
        charset: 'utf8mb4',
        waitForConnections: true,
        connectionLimit: Number(env.DB_CONNECTION_LIMIT) || 5,
        queueLimit: 0,
        enableKeepAlive: true,
        allowPublicKeyRetrieval:
          String(env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL ?? 'true').toLowerCase() === 'true',
        ssl,
      });

      await pool.query('SELECT 1');
      await ensureSchema(pool);
      initialized = true;
    },

    async loadState() {
      await database.init();
      const [rows] = await pool.query('SELECT state FROM app_state WHERE id = 1 LIMIT 1');

      if (rows.length && typeof rows[0].state === 'string') {
        return rows[0].state;
      }

      const seedFile = path.join(root, 'data', 'passhunt.json');

      try {
        const seed = await fs.readFile(seedFile, 'utf8');
        await database.saveState(seed);
        return seed;
      } catch {
        return null;
      }
    },

    async saveState(snapshot) {
      await database.init();
      await pool.query(
        `INSERT INTO app_state (id, state, updated_at)
         VALUES (1, ?, ?)
         ON DUPLICATE KEY UPDATE state = VALUES(state), updated_at = VALUES(updated_at)`,
        [snapshot, new Date().toISOString()],
      );
    },

    async findUserByProviderEmail(provider, emailNormalized) {
      await database.init();
      const [rows] = await pool.query(
        `SELECT ${USER_COLUMNS} FROM users WHERE provider = ? AND email_normalized = ? LIMIT 1`,
        [provider, emailNormalized],
      );
      return mapUser(rows[0]);
    },

    async findUserByGoogleSub(googleSub) {
      await database.init();
      const [rows] = await pool.query(
        `SELECT ${USER_COLUMNS} FROM users WHERE google_sub = ? LIMIT 1`,
        [googleSub],
      );
      return mapUser(rows[0]);
    },

    async createUser(user) {
      await database.init();
      const [result] = await pool.query(
        `INSERT INTO users
          (player_id, name, email, email_normalized, password_hash, google_sub,
           picture, google_picture, provider, pass_phrase, created_at, last_login)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          user.playerId,
          user.name,
          user.email,
          user.emailNormalized,
          user.passwordHash || null,
          user.googleSub || null,
          user.picture || null,
          user.googlePicture || null,
          user.provider,
          user.passPhrase ? JSON.stringify(user.passPhrase) : null,
          user.createdAt,
          user.lastLogin,
        ],
      );

      return {
        ...user,
        id: Number(result.insertId),
      };
    },

    async getUserById(id) {
      await database.init();
      const [rows] = await pool.query(
        `SELECT ${USER_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
        [id],
      );
      return mapUser(rows[0]);
    },

    async touchUserLastLogin(id, lastLogin) {
      await database.init();
      await pool.query('UPDATE users SET last_login = ? WHERE id = ?', [lastLogin, id]);
    },

    async updateGoogleUser(id, { name, email, emailNormalized, picture, lastLogin }) {
      await database.init();
      await pool.query(
        `UPDATE users
         SET name = ?, email = ?, email_normalized = ?, google_picture = ?,
             picture = COALESCE(NULLIF(picture, ''), ?), last_login = ?
         WHERE id = ?`,
        [name, email, emailNormalized, picture || '', picture || '', lastLogin, id],
      );
    },

    async updateUserPicture(id, picture) {
      await database.init();
      await pool.query('UPDATE users SET picture = ? WHERE id = ?', [picture, id]);
    },

    async updateUserPassPhrase(id, words) {
      await database.init();
      await pool.query('UPDATE users SET pass_phrase = ? WHERE id = ?', [
        JSON.stringify(words),
        id,
      ]);
    },

    async createSession({ tokenHash, userId, createdAt, expiresAt }) {
      await database.init();
      await pool.query(
        'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
        [tokenHash, userId, createdAt, expiresAt],
      );
    },

    async getSessionUser(tokenHash, nowIso) {
      await database.init();
      const [rows] = await pool.query(
        `SELECT ${USER_COLUMNS.split(', ')
          .map((column) => `u.${column}`)
          .join(', ')}
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?
         LIMIT 1`,
        [tokenHash, nowIso],
      );
      return mapUser(rows[0]);
    },

    async deleteSession(tokenHash) {
      await database.init();
      await pool.query('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
    },

    async cleanupSessions(nowIso) {
      await database.init();
      await pool.query('DELETE FROM sessions WHERE expires_at <= ?', [nowIso]);
    },

    async close() {
      if (pool) {
        await pool.end();
      }
    },
  };

  return database;
}

async function ensureSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
      state LONGTEXT NOT NULL,
      updated_at VARCHAR(24) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      player_id VARCHAR(40) NOT NULL,
      name VARCHAR(64) NOT NULL,
      email VARCHAR(190) NOT NULL,
      email_normalized VARCHAR(190) NOT NULL,
      password_hash VARCHAR(255) NULL,
      google_sub VARCHAR(64) NULL,
      picture MEDIUMTEXT NULL,
      google_picture MEDIUMTEXT NULL,
      provider VARCHAR(16) NOT NULL,
      pass_phrase LONGTEXT NULL,
      created_at VARCHAR(24) NOT NULL,
      last_login VARCHAR(24) NOT NULL,
      UNIQUE KEY uq_users_player_id (player_id),
      UNIQUE KEY uq_users_google_sub (google_sub),
      UNIQUE KEY uq_users_provider_email (provider, email_normalized)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash CHAR(64) NOT NULL PRIMARY KEY,
      user_id BIGINT UNSIGNED NOT NULL,
      created_at VARCHAR(24) NOT NULL,
      expires_at VARCHAR(24) NOT NULL,
      INDEX idx_sessions_expires (expires_at),
      INDEX idx_sessions_user (user_id),
      CONSTRAINT fk_sessions_user FOREIGN KEY (user_id)
        REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

function createDevelopmentDatabase({ root }) {
  const stateFile = path.join(root, 'data', 'passhunt.json');
  const usersById = new Map();
  const userByEmail = new Map();
  const userByGoogleSub = new Map();
  const sessions = new Map();
  let nextUserId = 1;

  function devKey(provider, emailNormalized) {
    return `${provider}:${emailNormalized}`;
  }

  const database = {
    kind: 'development',

    async init() {
      // Development accounts and sessions intentionally live in memory.
    },

    async loadState() {
      try {
        return await fs.readFile(stateFile, 'utf8');
      } catch {
        return null;
      }
    },

    async saveState(snapshot) {
      await fs.mkdir(path.dirname(stateFile), { recursive: true });
      const temporary = `${stateFile}.${process.pid}.tmp`;
      await fs.writeFile(temporary, snapshot, { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temporary, stateFile);
    },

    async findUserByProviderEmail(provider, emailNormalized) {
      return usersById.get(userByEmail.get(devKey(provider, emailNormalized))) || null;
    },

    async findUserByGoogleSub(googleSub) {
      return usersById.get(userByGoogleSub.get(googleSub)) || null;
    },

    async createUser(user) {
      const created = { ...user, id: nextUserId };
      nextUserId += 1;
      usersById.set(created.id, created);
      userByEmail.set(devKey(created.provider, created.emailNormalized), created.id);

      if (created.googleSub) {
        userByGoogleSub.set(created.googleSub, created.id);
      }

      return created;
    },

    async getUserById(id) {
      return usersById.get(Number(id)) || null;
    },

    async touchUserLastLogin(id, lastLogin) {
      const user = usersById.get(Number(id));

      if (user) {
        user.lastLogin = lastLogin;
      }
    },

    async updateGoogleUser(id, { name, email, emailNormalized, picture, lastLogin }) {
      const user = usersById.get(Number(id));

      if (!user) {
        return;
      }

      user.name = name;
      user.email = email;
      user.emailNormalized = emailNormalized;
      user.googlePicture = picture || '';
      user.picture = user.picture || picture || '';
      user.lastLogin = lastLogin;
    },

    async updateUserPicture(id, picture) {
      const user = usersById.get(Number(id));

      if (user) {
        user.picture = picture;
      }
    },

    async updateUserPassPhrase(id, words) {
      const user = usersById.get(Number(id));

      if (user) {
        user.passPhrase = words.slice(0, 5);
      }
    },

    async createSession({ tokenHash, userId, createdAt, expiresAt }) {
      sessions.set(tokenHash, { userId: Number(userId), createdAt, expiresAt });
    },

    async getSessionUser(tokenHash, nowIso) {
      const session = sessions.get(tokenHash);

      if (!session) {
        return null;
      }

      if (session.expiresAt <= nowIso) {
        sessions.delete(tokenHash);
        return null;
      }

      return usersById.get(session.userId) || null;
    },

    async deleteSession(tokenHash) {
      sessions.delete(tokenHash);
    },

    async cleanupSessions(nowIso) {
      for (const [tokenHash, session] of sessions) {
        if (session.expiresAt <= nowIso) {
          sessions.delete(tokenHash);
        }
      }
    },

    async close() {
      // No external connection to close.
    },
  };

  return database;
}

module.exports = {
  createDatabase,
  mysqlErrorCode,
};
