#!/usr/bin/env node
/**
 * Jednorazový lokálny skript na doplnenie chýbajúcich obálok kníh do R2 (kniznica-covers)
 * a zápis cover_r2_key do remote D1 (kniznica-db).
 *
 * Použitie:
 *   node scripts/backfill-covers.mjs
 *   node scripts/backfill-covers.mjs --dry-run
 *   node scripts/backfill-covers.mjs --limit=20
 */

import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DB_NAME = 'kniznica-db';
const R2_BUCKET = 'kniznica-covers';
const DELAY_MS = 250;
const MAX_BYTES = 2 * 1024 * 1024;

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const limitArg = args.find((a) => a.startsWith('--limit='));
const LIMIT = limitArg ? Number.parseInt(limitArg.split('=')[1], 10) : 0;

const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function quoteArg(a) {
  const s = String(a);
  if (!/[\s"'()<>|&^]/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

function runWrangler(wranglerArgs) {
  const cmd = `${NPX} wrangler ${wranglerArgs.map(quoteArg).join(' ')}`;
  return execSync(cmd, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' },
  });
}

function runD1Sql(sql, { jsonOutput = false } = {}) {
  const oneLine = sql.replace(/\s+/g, ' ').trim();
  const cliArgs = ['d1', 'execute', DB_NAME, '--remote', '--yes'];
  if (jsonOutput) cliArgs.push('--json');
  cliArgs.push('--command', oneLine);
  return runWrangler(cliArgs);
}

function cleanIsbn(raw) {
  return String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

function extFromContentType(ct) {
  const clean = String(ct || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/webp') return 'webp';
  if (clean === 'image/png') return 'png';
  if (clean === 'image/gif') return 'gif';
  return 'jpg';
}

function pickGoogleCoverUrl(imageLinks) {
  if (!imageLinks || typeof imageLinks !== 'object') return null;
  const raw = imageLinks.medium || imageLinks.small || imageLinks.thumbnail || imageLinks.smallThumbnail;
  if (!raw) return null;
  return String(raw).replace(/^http:\/\//i, 'https://').replace(/&edge=curl/gi, '');
}

async function fetchJsonSafe(url) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': 'KniznicaBackfill/1.0 (kniznica.olexicak.link)' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function openLibraryCoverExists(url) {
  try {
    const res = await fetch(`${url}?default=false`, { method: 'HEAD', redirect: 'follow' });
    if (!res.ok) return false;
    return (res.headers.get('content-type') || '').startsWith('image/');
  } catch {
    return false;
  }
}

async function findCoverByIsbn(rawIsbn) {
  const isbn = cleanIsbn(rawIsbn);
  if (isbn.length !== 10 && isbn.length !== 13) return null;

  const gb = await fetchJsonSafe(
    `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(isbn)}&maxResults=3`
  );
  const gbUrl = pickGoogleCoverUrl(gb?.items?.[0]?.volumeInfo?.imageLinks);
  if (gbUrl) return gbUrl;

  const olUrl = `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-M.jpg`;
  if (await openLibraryCoverExists(olUrl)) return olUrl;
  return null;
}

async function searchGoogleBooks(title, author) {
  if (!title) return null;
  const q1 = encodeURIComponent([`intitle:${title}`, author ? `inauthor:${author}` : ''].filter(Boolean).join(' '));
  const d1 = await fetchJsonSafe(`https://www.googleapis.com/books/v1/volumes?q=${q1}&maxResults=5`);
  for (const item of d1?.items || []) {
    const url = pickGoogleCoverUrl(item?.volumeInfo?.imageLinks);
    if (url) return url;
  }

  const q2 = encodeURIComponent([title, author].filter(Boolean).join(' '));
  const d2 = await fetchJsonSafe(`https://www.googleapis.com/books/v1/volumes?q=${q2}&maxResults=5`);
  for (const item of d2?.items || []) {
    const url = pickGoogleCoverUrl(item?.volumeInfo?.imageLinks);
    if (url) return url;
  }
  return null;
}

async function searchOpenLibrary(title, author) {
  if (!title) return null;
  const qs = new URLSearchParams({ title, limit: '5' });
  if (author) qs.set('author', author);
  const data = await fetchJsonSafe(`https://openlibrary.org/search.json?${qs}`);
  for (const doc of data?.docs || []) {
    if (doc?.cover_i) {
      return `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`;
    }
  }
  return null;
}

async function findCoverForWork(work) {
  const isbns = String(work.isbns || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const isbn of isbns) {
    const u = await findCoverByIsbn(isbn);
    if (u) return u;
  }

  const byTitle = await searchGoogleBooks(work.title, work.author);
  if (byTitle) return byTitle;

  if (work.original_title && work.original_title.trim() !== work.title.trim()) {
    const byOrig = await searchGoogleBooks(work.original_title, work.author);
    if (byOrig) return byOrig;
  }

  const olTitle = await searchOpenLibrary(work.title, work.author);
  if (olTitle) return olTitle;

  if (work.original_title && work.original_title.trim() !== work.title.trim()) {
    const olOrig = await searchOpenLibrary(work.original_title, work.author);
    if (olOrig) return olOrig;
  }

  return null;
}

function loadWorksWithoutCover() {
  const sql = `SELECT w.id, w.title, w.original_title, w.author,
    GROUP_CONCAT(c.isbn, ',') AS isbns
    FROM works w
    LEFT JOIN copies c ON c.work_id = w.id AND c.isbn IS NOT NULL AND TRIM(c.isbn) != ''
    WHERE w.cover_r2_key IS NULL
    GROUP BY w.id
    ORDER BY w.id ASC${LIMIT > 0 ? ` LIMIT ${LIMIT}` : ''}`;

  const raw = runD1Sql(sql, { jsonOutput: true });
  const jsonStart = raw.indexOf('[');
  if (jsonStart === -1) {
    throw new Error(`Neočakávaný výstup wrangler d1: ${raw.slice(0, 300)}`);
  }
  const parsed = JSON.parse(raw.slice(jsonStart));
  return parsed?.[0]?.results || [];
}

async function downloadImage(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': 'KniznicaBackfill/1.0 (kniznica.olexicak.link)' },
  });
  if (!res.ok) return null;
  const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!ct.startsWith('image/')) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength < 200 || buf.byteLength > MAX_BYTES) return null;
  return { buf, ct };
}

async function main() {
  const workDir = mkdtempSync(join(tmpdir(), 'kniznica-covers-'));
  console.log(`Načítavam knihy bez obálky z remote D1 (${DB_NAME})${DRY_RUN ? ' [DRY-RUN]' : ''}…`);
  let works;
  try {
    works = loadWorksWithoutCover();
  } catch (e) {
    rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
  console.log(`Nájdených ${works.length} kníh bez obálky.`);
  if (!works.length) {
    rmSync(workDir, { recursive: true, force: true });
    return;
  }

  let updated = 0;
  let notFound = 0;
  let errors = 0;

  try {
    for (let i = 0; i < works.length; i++) {
      const w = works[i];
      const prefix = `[${i + 1}/${works.length}] #${w.id} "${w.title}"`;
      try {
        const coverUrl = await findCoverForWork(w);
        if (!coverUrl) {
          console.log(`${prefix} -> nenájdená`);
          notFound++;
          await sleep(DELAY_MS);
          continue;
        }

        const img = await downloadImage(coverUrl);
        if (!img) {
          console.log(`${prefix} -> nepodarilo sa stiahnuť (${coverUrl})`);
          notFound++;
          await sleep(DELAY_MS);
          continue;
        }

        const ext = extFromContentType(img.ct);
        const key = `work-${w.id}.${ext}`;

        if (DRY_RUN) {
          console.log(`${prefix} -> [DRY-RUN] ${key} (${img.buf.byteLength} B) z ${coverUrl}`);
          updated++;
        } else {
          const tmpFile = join(workDir, key);
          writeFileSync(tmpFile, img.buf);

          runWrangler([
            'r2', 'object', 'put', `${R2_BUCKET}/${key}`,
            '--file', tmpFile,
            '--content-type', img.ct,
            '--remote',
          ]);

          runD1Sql(`UPDATE works SET cover_r2_key = '${key}' WHERE id = ${Number(w.id)}`);

          console.log(`${prefix} -> uložené ${key} (${img.buf.byteLength} B)`);
          updated++;
        }
      } catch (e) {
        console.error(`${prefix} -> CHYBA: ${e?.message || e}`);
        errors++;
      }

      await sleep(DELAY_MS);
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  console.log(`\nHotovo: uložené ${updated}, nenájdené ${notFound}, chyby ${errors}.`);
}

main().catch((e) => {
  console.error('Fatálna chyba:', e);
  process.exit(1);
});
