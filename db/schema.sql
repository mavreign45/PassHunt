-- Pass Hunt MySQL schema
-- Import this in cPanel/phpMyAdmin if your database user cannot create tables.
-- The server also creates these tables automatically on first start.

CREATE TABLE IF NOT EXISTS app_state (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  state LONGTEXT NOT NULL,
  updated_at VARCHAR(24) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  created_at VARCHAR(24) NOT NULL,
  expires_at VARCHAR(24) NOT NULL,
  INDEX idx_sessions_expires (expires_at),
  INDEX idx_sessions_user (user_id),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
