CREATE TABLE IF NOT EXISTS series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  universe TEXT,
  default_author TEXT,
  total_planned INTEGER,
  owner_tags TEXT DEFAULT 'M', -- CSV napr. 'M', 'L', 'M,L', 'T', 'B'
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  series_id INTEGER REFERENCES series(id) ON DELETE SET NULL,
  series_order REAL,          -- pre numerické triedenie (0, 1, 2, 1.5, 99)
  series_label TEXT,          -- pre zobrazenie ('0', '1', 'Vianočná')
  title TEXT NOT NULL,
  original_title TEXT,
  author TEXT,
  owner_tags TEXT DEFAULT 'M',
  cover_r2_key TEXT,
  bazaar_price_note TEXT,     -- napr. 'KB 2.07 € | Restorio 1.84 €'
  watchdog_item_id TEXT,      -- pripravené pre Fázu 2 (GorilaWatchdog)
  normalized_key TEXT NOT NULL,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_works_series ON works(series_id, series_order);
CREATE INDEX IF NOT EXISTS idx_works_norm ON works(normalized_key);

CREATE TABLE IF NOT EXISTS copies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'owned'
    CHECK (status IN ('wishlist', 'ordered', 'owned', 'upgrade', 'vechsl', 'lent')),
  edition_label TEXT,         -- napr. 'EN 1980', 'CZ 2022', 'Evita', 'PT'
  language TEXT DEFAULT 'SK', -- SK, CZ, EN, OTHER
  binding TEXT,               -- PB, HB, komiks, box
  condition TEXT,             -- nová, výborná, dobrá, stará/salát
  source TEXT,                -- Vinted, Knihobot, Restorio, Antikvariát, Darček
  price_eur REAL,
  location TEXT,              -- Obývačka, Spálňa, Brian, Tia, Krabica
  lent_to TEXT,
  is_public_vechsl INTEGER DEFAULT 0,
  is_public_wishlist INTEGER DEFAULT 0,
  public_note TEXT,           -- bezpečná poznámka pre verejnú stránku
  private_note TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_copies_work ON copies(work_id);
CREATE INDEX IF NOT EXISTS idx_copies_status ON copies(status);

CREATE TABLE IF NOT EXISTS reading_progress (
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  reader TEXT NOT NULL CHECK (reader IN ('M', 'L', 'B', 'T')),
  state TEXT NOT NULL DEFAULT 'unread' CHECK (state IN ('unread', 'reading', 'read')),
  is_favorite INTEGER DEFAULT 0,
  note TEXT,
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (work_id, reader)
);
