// Database schema changes, oldest first. Each runs once and is recorded in schema_migrations.
// Shipped entries are never edited; a change is a new entry at the end.
// They live in code, not .sql files, so they are inside the built server wherever the host runs it.

export const MIGRATIONS = [
  {
    version: "001_accounts",
    sql: `
-- Accounts, sign-in sessions, one-time email links and rate-limit counters.
-- Works on MySQL 8 and MariaDB 10.6+ (Hostinger).

CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  name VARCHAR(100) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  email_verified_at DATETIME NULL,
  -- billing comes later: plan names the tier, the limits live in code
  plan VARCHAR(20) NOT NULL DEFAULT 'free',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The cookie holds a random token; only its SHA-256 is stored, so a leaked
-- database can't be used to sign in.
CREATE TABLE sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  ip VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  KEY sessions_user (user_id),
  KEY sessions_expires (expires_at),
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Password reset and email check links. Single use, short lived, stored hashed.
CREATE TABLE email_tokens (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  purpose VARCHAR(10) NOT NULL, -- 'reset' or 'verify'
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY email_tokens_user (user_id, purpose),
  CONSTRAINT email_tokens_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per counted event (failed login, signup, reset email) for rate limits.
CREATE TABLE rate_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bucket VARCHAR(191) NOT NULL,
  at DATETIME(3) NOT NULL,
  KEY rate_events_bucket (bucket, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`,
  },
  {
    version: "002_settings_and_keys",
    sql: `
-- Per-user defaults (JSON text, checked in code) and API keys stored in the database.

ALTER TABLE users ADD COLUMN prefs TEXT NULL;

-- A key is shown once. Only its SHA-256 is kept, plus the first characters to tell keys apart.
CREATE TABLE api_keys (
  id CHAR(12) NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(60) NOT NULL,
  key_hash CHAR(64) NOT NULL,
  shown_prefix VARCHAR(20) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME NULL,
  revoked_at DATETIME NULL,
  UNIQUE KEY api_keys_hash (key_hash),
  KEY api_keys_user (user_id),
  CONSTRAINT api_keys_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`,
  },
  {
    version: "003_projects",
    sql: `
-- Saved reports, one row per drawing set read. The engine's JSON is stored gzipped.

CREATE TABLE projects (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(200) NOT NULL,
  total_kg DOUBLE NULL,
  engine_version INT NULL,
  report LONGBLOB NOT NULL,
  report_bytes INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY projects_user (user_id, created_at),
  CONSTRAINT projects_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`,
  },
  {
    version: "004_kept_drawings",
    sql: `
-- SHA-256 of the PDF a project was read from. The engine keeps the file under that name;
-- it is deleted when no project points at it any more.

ALTER TABLE projects ADD COLUMN pdf_sha CHAR(64) NULL, ADD KEY projects_pdf (pdf_sha);
`,
  },
];
