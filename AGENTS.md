# AGENTS.md — Knižnica (kniznica.olexicak.link)

## Projekt a cieľ
Rodinná knižnica, evidencia zbierky, sérií, vydaní, wishlistu a výmeny kníh („Vechsl“) pre štyroch čitateľov (`M`, `L`, `B`, `T`).
Doména: `kniznica.olexicak.link`.

## Technologický stack (STRIKTNÉ)
- **Zero-build Frontend:** Čisté HTML5, CSS3 (CSS variables, svetlý aj tmavý minimalistický režim), Vanilla JS ES Modules (`type="module"`). Žiadny React, Vue, Vite, Webpack ani npm build krok pre frontend.
- **Backend:** Cloudflare Workers (modulárny router v `src/`).
- **Databáza:** Cloudflare D1 (SQLite) — migrácie v `migrations/`.
- **Súbory/Obálky:** Cloudflare R2 (bucket pre cache obálok a vlastné fotky exemplárov).
- **Autentifikácia:** Cloudflare Zero Trust Access. V kóde NEIMPLEMENTUJ vlastné heslá, PIN ani login formuláre. Jediná verejná časť je `/verejne` a `GET /api/public/*`.

## Pravidlá práce a šetrenia kvót (Windows 11)
1. **Žiadne automatizované screenshoty ani headless browser testy.**
2. **Validácia syntaxe:** Po každej úprave JS súborov spusti `node --check <súbor>` pre overenie syntaxe.
3. **80/20 disciplína:** Udržuj súbory malé, modulárne (cieľ pod 300 riadkov na modul) a bez zbytočných abstrakcií.
4. **Dátový model Dielo → Exempláre:** Nikdy nemiešaj fyzické atribúty (edícia, stav, poloha, cena, vechsl) do tabuľky `works`. Vždy patria do `copies`.
5. **UI/UX:** Pokojný, minimalistický, čitateľný dizajn (bez reklamného balastu a vizuálneho preťaženia). Mobile-first pre režim „Antikvariát / Čo mi chýba“.
6. **Jazyk UI:** Slovenčina.
7. **Nasadenie cez Git:** Po dokončení a overení zmien ich automaticky commitni a pushni do gitu — Cloudflare si ich odtiaľ vezme a nasadí automaticky.

## Štruktúra repozitára
- `migrations/0001_init.sql` — D1 databázová schéma
- `src/index.js` — Worker entrypoint a routing
- `src/api/works.js` — CRUD pre diela + kontrola duplicít
- `src/api/copies.js` — CRUD pre exempláre, stavy a vechsl
- `src/api/series.js` — série, ghost cards data, hromadný generátor dielov `1..N`
- `src/api/import.js` — JSON dry-run analýza duplicít + potvrdený import
- `src/api/public.js` — read-only verejný výpis Vechsl + Wishlist
- `src/utils/normalize.js` — normalizácia textov (bez diakritiky) pre vyhľadávanie a duplicity
- `public/` — statické frontend súbory (`index.html`, `verejne.html`, `manifest.json`, `css/`, `js/`)