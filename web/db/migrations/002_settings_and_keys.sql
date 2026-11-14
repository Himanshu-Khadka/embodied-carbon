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
