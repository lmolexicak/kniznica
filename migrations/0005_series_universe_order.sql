-- Vlastné poradie sérií v rámci univerza / skupiny
ALTER TABLE series ADD COLUMN universe_order REAL;

CREATE INDEX IF NOT EXISTS idx_series_universe_order ON series(universe, universe_order);
