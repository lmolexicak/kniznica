#!/usr/bin/env node
/**
 * Lokálny skript na dotiahnutie kvalitných obálok a názvov dielov série
 * Nejmocnější hrdinové Marvelu (NHM) z comicsdb.cz do R2 a remote D1.
 *
 * Použitie:
 *   node scripts/sync-comicsdb-series.mjs --dry-run --limit=5
 *   node scripts/sync-comicsdb-series.mjs
 *   node scripts/sync-comicsdb-series.mjs --delay=1500 --force
 */

import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildNormalizedKey } from '../src/utils/normalize.js';

const DB_NAME = 'kniznica-db';
const R2_BUCKET = 'kniznica-covers';
const SERIES_ID = 32;
const LIST_PAGES = [
  'https://comicsdb.cz/serie/404/nejmocnejsi-hrdinove-marvelu/prehled/7',
  'https://comicsdb.cz/serie/404/nejmocnejsi-hrdinove-marvelu/prehled/7/2',
];
const MAX_BYTES = 4 * 1024 * 1024;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) KniznicaSync/1.0 (kniznica.olexicak.link)';

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const FORCE = args.includes('--force');
const limitArg = args.find((a) => a.startsWith('--limit='));
const LIMIT = limitArg ? Number.parseInt(limitArg.split('=')[1], 10) : 0;
const delayArg = args.find((a) => a.startsWith('--delay='));
const DELAY_MS = delayArg ? Number.parseInt(delayArg.split('=')[1], 10) : 1500;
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

function sqlLiteral(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function extFromContentType(ct) {
  const clean = String(ct || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/webp') return 'webp';
  if (clean === 'image/png') return 'png';
  if (clean === 'image/gif') return 'gif';
  return 'jpg';
}

function stripAutoCoverSkipNote(notes) {
  if (!notes) return null;
  const cleaned = String(notes)
    .replace(/\[AUTO-COVER:SKIP:[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || null;
}

async function fetchText(url, referer = 'https://comicsdb.cz/') {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': USER_AGENT, referer },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} pre ${url}`);
  return res.text();
}

async function fetchComicsList() {
  const byNumber = new Map();
  for (const pageUrl of LIST_PAGES) {
    const html = await fetchText(pageUrl);
    const re = /href="((?:https?:\/\/comicsdb\.cz)?\/comics\/(\d+)\/[^"]+)"[^>]*>([^<]+)<\/a>/gi;
    for (const m of html.matchAll(re)) {
      const href = m[1].startsWith('http') ? m[1] : `https://comicsdb.cz${m[1]}`;
      const comicId = m[2];
      const rawTitle = decodeHtmlEntities(m[3]);
      const tm = rawTitle.match(/#0*(\d+)\s*:\s*(.+)$/);
      if (!tm) continue;
      const num = Number.parseInt(tm[1], 10);
      const title = tm[2].trim();
      if (!byNumber.has(num)) {
        byNumber.set(num, { num, title, rawTitle, comicId, href });
      }
    }
    await sleep(600);
  }
  return byNumber;
}

async function findCoverUrlOnDetail(item) {
  const html = await fetchText(item.href, LIST_PAGES[0]);
  const re = new RegExp(`(?:src|href)="([^"]*\\/pics\\/${item.comicId}\\/[^"]+)"`, 'gi');
  const urls = [...new Set([...html.matchAll(re)].map((m) => m[1]))]
    .map((u) => (u.startsWith('http') ? u : `https://comicsdb.cz${u.startsWith('/') ? '' : '/'}${u}`));

  const big = urls.find((u) => /\/b_[^/]+\.(?:jpe?g|png|webp)$/i.test(u));
  if (big) return big;
  const anyImg = urls.find((u) => /\.(?:jpe?g|png|webp)$/i.test(u));
  return anyImg || null;
}

async function downloadImage(url, referer) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': USER_AGENT, referer },
  });
  if (!res.ok) return null;
  const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!ct.startsWith('image/')) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength < 200 || buf.byteLength > MAX_BYTES) return null;
  return { buf, ct };
}

function loadSeriesWorks() {
  const sql = `SELECT id, series_order, series_label, title, cover_r2_key, notes
    FROM works
    WHERE series_id = ${SERIES_ID}
    ORDER BY series_order ASC, id ASC`;
  const raw = runD1Sql(sql, { jsonOutput: true });
  const jsonStart = raw.indexOf('[');
  if (jsonStart === -1) throw new Error(`Neočakávaný výstup wrangler d1: ${raw.slice(0, 300)}`);
  const parsed = JSON.parse(raw.slice(jsonStart));
  return parsed?.[0]?.results || [];
}

async function main() {
  const workDir = mkdtempSync(join(tmpdir(), 'kniznica-nhm-'));
  console.log(`Načítavam zoznam NHM z comicsdb.cz${DRY_RUN ? ' [DRY-RUN]' : ''}…`);
  const comicsMap = await fetchComicsList();
  console.log(`Načítaných ${comicsMap.size} položiek z comicsdb.cz.`);

  console.log(`Načítavam diela série #${SERIES_ID} z remote D1 (${DB_NAME})…`);
  let works = loadSeriesWorks();
  console.log(`Nájdených ${works.length} dielov v D1.`);
  if (LIMIT > 0) works = works.slice(0, LIMIT);

  let updated = 0;
  let skipped = 0;
  let errors = 0;

  try {
    for (let i = 0; i < works.length; i++) {
      const w = works[i];
      const num = Number(w.series_order);
      const item = comicsMap.get(num);
      const prefix = `[${i + 1}/${works.length}] #${num} (work ${w.id})`;

      if (!item) {
        console.log(`${prefix} -> nenájdené na comicsdb.cz`);
        errors++;
        continue;
      }

      if (!FORCE && w.cover_r2_key && w.title === item.title) {
        console.log(`${prefix} "${w.title}" -> už hotové, preskakujem`);
        skipped++;
        continue;
      }

      try {
        const coverUrl = await findCoverUrlOnDetail(item);
        if (!coverUrl) {
          console.log(`${prefix} "${item.title}" -> obálka nenájdená na ${item.href}`);
          errors++;
          await sleep(DELAY_MS);
          continue;
        }

        const img = await downloadImage(coverUrl, item.href);
        if (!img) {
          console.log(`${prefix} "${item.title}" -> zlyhalo stiahnutie ${coverUrl}`);
          errors++;
          await sleep(DELAY_MS);
          continue;
        }

        const ext = extFromContentType(img.ct);
        const key = `work-${w.id}-${Date.now()}.${ext}`;
        const normKey = buildNormalizedKey(item.title);
        const newNotes = stripAutoCoverSkipNote(w.notes);

        if (DRY_RUN) {
          console.log(
            `${prefix} -> [DRY-RUN] "${w.title}" => "${item.title}" | ${key} (${img.buf.byteLength} B) z ${coverUrl}`
          );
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

          const updateSql = `UPDATE works
            SET title = ${sqlLiteral(item.title)},
                normalized_key = ${sqlLiteral(normKey)},
                cover_r2_key = ${sqlLiteral(key)},
                notes = ${sqlLiteral(newNotes)}
            WHERE id = ${Number(w.id)};
            UPDATE copies
            SET cover_r2_key = ${sqlLiteral(key)},
                updated_at = datetime('now')
            WHERE work_id = ${Number(w.id)} AND cover_r2_key IS NULL`;
          runD1Sql(updateSql);

          console.log(`${prefix} -> OK "${item.title}" | ${key} (${img.buf.byteLength} B)`);
          updated++;
        }
      } catch (e) {
        console.error(`${prefix} -> CHYBA: ${e?.message || e}`);
        errors++;
      }

      if (i + 1 < works.length) await sleep(DELAY_MS);
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  console.log(`\nHotovo: aktualizované ${updated}, preskočené ${skipped}, chyby ${errors}.`);
  if (errors > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error('Fatálna chyba:', e);
  process.exit(1);
});
