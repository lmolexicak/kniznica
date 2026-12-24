# Implementačná špecifikácia — Knižnica (Fáza 1: MVP)

Postav kompletnú Fázu 1 webovej aplikácie **Knižnica** podľa pravidiel v `AGENTS.md`.

## 1. Databáza (`migrations/0001_init.sql`)
Vytvor D1 schému so 4 tabuľkami a indexmi:

```sql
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
```

## 2. Normalizácia a Soft Duplicate Guard (`src/utils/normalize.js`)
- Funkcia `normalizeText(str)`: odstráni diakritiku (`NFD` + strip combining marks), zmení na malé písmená, nahradí interpunkciu medzerou a zredukuje viacnásobné medzery.
- `buildNormalizedKey(title, author)` vráti `normalizeText(title)` (plus endpoint porovnáva zhodu aj na `original_title` a voliteľne `author`).
- Endpoint `GET /api/works/check-duplicate?title=...&author=...` vráti pole potenciálnych zhôd vrátane ich aktuálnych `copies` (status, edition_label, language, location).
- Pridanie duplicitného exemplára sa NIKDY natvrdo neblokuje — používateľ dostane varovanie a vyberie si:
  1. Pridať ako nový exemplár k existujúcemu dielu (`POST /api/copies` s `work_id`), alebo
  2. Vytvoriť samostatné dielo (`POST /api/works`).

## 3. Backend API (`src/api/`)
- `GET /api/dashboard` — rýchle počty (doma kusov, chýba v sériách, wishlist, na ceste, na vechsl, na upgrade) + filter podľa čitateľa (`M/L/B/T`).
- `GET /api/series` a `GET /api/series/:id` — zoznam sérií s progresom (`owned_works / total_works`), v detaile zoznam všetkých dielov vrátane chýbajúcich (Ghost Cards) a ich exemplárov.
- `POST /api/series/:id/generate-slots` — vygeneruje chýbajúce sloty dielov od `from` do `to` (napr. `1` až `120` pre komiksy NHM/DC), pričom preskočí už existujúce `series_order`.
- `GET /api/works` — vyhľadávanie (názov, originálny názov, autor, edícia), filtre: `owner` (`M/L/B/T`), `status`, `missing_only=1` (režim Antikvariát), `series_id`, `location`.
- `POST /api/works`, `PUT /api/works/:id`, `DELETE /api/works/:id`
- `POST /api/copies`, `PUT /api/copies/:id`, `DELETE /api/copies/:id` (ak sa `status` nastaví na `vechsl`, predvolene môže ponúknuť `is_public_vechsl = 1`).
- `PUT /api/reading/:workId/:reader` — rýchle prepínanie `unread` / `reading` / `read` a obľúbené.
- `POST /api/import/preview` a `POST /api/import/commit` — prijme štandardizovaný JSON zoznam kníh a sérií, v `preview` odhalí všetky zhody s existujúcou DB (bez zápisu), v `commit` zapíše podľa zvolenej akcie používateľa (`create_work`, `add_copy`, `skip`).
- `GET /api/public/showcase` — bez autentifikácie, vráti `{ vechsl: [...], wishlist: [...] }` s prísnym whitelistom verejných polí (bez cien, polôh a súkromných poznámok).

## 4. Frontend (`public/`) — Dizajn a obrazovky
- Čistý minimalistický dizajn, prepínač Tmavý / Svetlý režim (uložený v `localStorage`), PWA `manifest.json`.
- **Hlavná navigácia (5 záložiek):**
  1. **Prehľad / Knižnica:** Rýchle vyhľadávanie, farebné čipy rodiny (`M`, `L`, `B`, `T` — prepínateľné filtre), prehľad diel s malými odznakmi edícií/stavov (napr. `EN 1980`, `CZ 2022`, `Vechsl`).
  2. **Série (Kompletizátor):** Zoskupené podľa univerza/vlastníka, progress bar pri každej sérii. Po rozkliknutí mriežka kariet:
     - Diela s aspoň 1 `owned` kusom = plná karta (ukáže všetky vlastnené edície).
     - Diela bez `owned` kusu = **Ghost Card** (prerušovaný rámik, stlmená, tlačidlo `+ Mám / Kúpil som`).
  3. **Antikvariát (Mobilný lov):** Ultra-čistý zoznam len toho, čo chýba (`wishlist`, `upgrade` a chýbajúce diely rozbehnutých sérií). Pri každej položke zobrazená `bazaar_price_note` (ak existuje) a riadok 1-click vyhľadávacích odkazov:
     - **Vinted**, **Knihobot**, **Restorio**, **Antikvariátik**, **Bazoš**, **Databazeknih** (generované cez `encodeURIComponent` z názvu + autora).
     - Rýchle tlačidlo **„Ulovené (Na ceste)“** na 1 ťuknutie v bazáre.
  4. **Vechsl & Požičané:** Správa kusov na výmenu/predaj (s prepínačom `Zobraziť verejne`) a požičaných kníh.
  5. **Pridať / Import:**
     - Rýchly formulár na pridanie knihy/exemplára s live kontrolou duplicít (soft warning banner + voľba pripojiť ako ďalší exemplár).
     - Sekcia **JSON Import** (vloženie alebo upload `.json` súboru -> náhľad s označenými duplicitami -> hromadné uloženie).
- **Verejná stránka (`public/verejne.html` servovaná na `/verejne`):**
  - Samostatná čistá stránka bez admin prvkov. Dve karty: **„Na výmenu / Vechsl“** a **„Zháňam / Wishlist“**, s jednoduchým filtrom hľadania a tlačidlom na skopírovanie linku.

## 5. Výstup a overenie
- Vytvor `wrangler.toml` (s D1 bindingom `DB` a R2 bindingom `COVERS`, bez hardcodovaných secretov).
- Spusti `node --check` na všetky `.js` súbory v `src/` a `public/js/`.
- Priprav ukážkový `sample-import.json` (3 knihy, z toho 1 duplicitný exemplár), na ktorom si hneď otestujem import aj soft-warning kontrolu duplicít.