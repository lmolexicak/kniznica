ALTER TABLE copies ADD COLUMN isbn TEXT;
CREATE INDEX IF NOT EXISTS idx_copies_isbn ON copies(isbn);
