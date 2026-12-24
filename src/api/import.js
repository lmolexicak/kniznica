import {
  VALID_STATUSES,
  buildNormalizedKey,
  err,
  json,
  normalizeOwnerTags,
  normalizeText,
  parseJsonBody,
  toNullableNumber,
  toNullableText,
} from '../utils/normalize.js';
import { attachWorkRelations } from './works.js';

function extractPayload(body) {
  if (Array.isArray(body)) {
    return { series: [], books: body };
  }
  if (!body || typeof body !== 'object') return null;
  const series = Array.isArray(body.series) ? body.series : [];
  const books = Array.isArray(body.works)
    ? body.works
    : Array.isArray(body.books)
      ? body.books
      : Array.isArray(body.items)
        ? body.items
        : null;
  if (!books) return null;
  return { series, books };
}

function findDbMatches(item, existingWorks) {
  const normTitle = normalizeText(item.title);
  const normOrig = normalizeText(item.original_title);
  const normAuthor = normalizeText(item.author);
  if (!normTitle && !normOrig) return [];

  const matches = [];
  for (const w of existingWorks) {
    const wTitle = w.normalized_key || normalizeText(w.title);
    const wOrig = normalizeText(w.original_title);
    const wAuthor = normalizeText(w.author);

    let score = 0;
    if (normTitle && wTitle === normTitle) score += 100;
    else if (normTitle && wOrig && wOrig === normTitle) score += 90;
    else if (normOrig && (wTitle === normOrig || (wOrig && wOrig === normOrig))) score += 90;

    if (score > 0 && normAuthor && wAuthor && (wAuthor === normAuthor || wAuthor.includes(normAuthor))) {
      score += 20;
    }

    if (score > 0) matches.push({ work: w, score });
  }
  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, 5).map((m) => m.work);
}

export async function handleImportPreview(request, env) {
  const body = await parseJsonBody(request);
  const payload = extractPayload(body);
  if (!payload) return err('Očakáva sa JSON s poľom "works" alebo "books" (prípadne pole objektov).');

  const worksRes = await env.DB.prepare(
    `SELECT w.*, s.name AS series_name
     FROM works w LEFT JOIN series s ON s.id = w.series_id`
  ).all();
  const existingWorks = await attachWorkRelations(env.DB, worksRes.results || []);

  const seriesByKey = new Map();
  for (const s of payload.series) {
    if (s.key && s.name) seriesByKey.set(String(s.key).trim(), s.name);
  }

  const seenInBatch = new Map();
  const previewItems = payload.books.map((raw, index) => {
    const title = String(raw.title || '').trim();
    const normKey = buildNormalizedKey(title, raw.author || '');
    const dbMatches = title ? findDbMatches(raw, existingWorks) : [];
    const batchMatchIndex = normKey && seenInBatch.has(normKey) ? seenInBatch.get(normKey) : null;
    if (normKey && !seenInBatch.has(normKey)) {
      seenInBatch.set(normKey, index);
    }

    let recommendedAction = 'create_work';
    let targetWorkId = null;
    if (!title) {
      recommendedAction = 'skip';
    } else if (dbMatches.length > 0) {
      recommendedAction = 'add_copy';
      targetWorkId = dbMatches[0].id;
    } else if (batchMatchIndex !== null) {
      recommendedAction = 'add_copy_batch';
    }

    const resolvedSeriesName = raw.series_name || raw.series || (raw.series_key ? seriesByKey.get(String(raw.series_key).trim()) : null) || null;

    return {
      index,
      data: resolvedSeriesName && !raw.series_name ? { ...raw, series_name: resolvedSeriesName } : raw,
      valid: Boolean(title),
      db_matches: dbMatches,
      batch_match_index: batchMatchIndex,
      recommended_action: recommendedAction,
      target_work_id: targetWorkId,
    };
  });

  return json({
    series: payload.series,
    items: previewItems,
    summary: {
      total: previewItems.length,
      db_duplicates: previewItems.filter((i) => i.db_matches.length > 0).length,
      batch_duplicates: previewItems.filter((i) => i.batch_match_index !== null).length,
    },
  });
}

async function ensureSeriesByName(db, seriesCache, name, meta = {}) {
  const cleanName = toNullableText(name);
  if (!cleanName) return null;
  const key = normalizeText(cleanName);
  if (seriesCache.has(key)) return seriesCache.get(key);

  const res = await db.prepare(
    `INSERT INTO series (name, universe, default_author, total_planned, owner_tags, notes)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(
    cleanName,
    toNullableText(meta.universe),
    toNullableText(meta.default_author),
    toNullableNumber(meta.total_planned),
    normalizeOwnerTags(meta.owner_tags, 'M'),
    toNullableText(meta.notes)
  ).run();

  const id = res.meta.last_row_id;
  seriesCache.set(key, id);
  return id;
}

async function insertSingleCopy(db, workId, c) {
  if (!c || typeof c !== 'object') return false;
  const hasCopyData = c.status || c.edition_label || c.language || c.binding || c.condition || c.source || c.location || c.price_eur !== undefined;
  if (!hasCopyData) return false;

  const status = VALID_STATUSES.includes(c.status) ? c.status : 'owned';
  const isPublicVechsl = c.is_public_vechsl !== undefined
    ? (c.is_public_vechsl ? 1 : 0)
    : (status === 'vechsl' ? 1 : 0);

  await db.prepare(
    `INSERT INTO copies (
      work_id, status, edition_label, language, binding, condition,
      source, price_eur, location, lent_to,
      is_public_vechsl, is_public_wishlist, public_note, private_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    workId,
    status,
    toNullableText(c.edition_label),
    toNullableText(c.language) || 'SK',
    toNullableText(c.binding),
    toNullableText(c.condition),
    toNullableText(c.source),
    toNullableNumber(c.price_eur),
    toNullableText(c.location),
    toNullableText(c.lent_to),
    isPublicVechsl,
    c.is_public_wishlist ? 1 : 0,
    toNullableText(c.public_note),
    toNullableText(c.private_note)
  ).run();
  return true;
}

async function insertCopiesForWork(db, workId, raw) {
  let count = 0;
  if (Array.isArray(raw.copies)) {
    for (const c of raw.copies) {
      if (await insertSingleCopy(db, workId, c)) count++;
    }
    return count;
  }
  const single = raw.copy && typeof raw.copy === 'object' ? raw.copy : raw;
  if (await insertSingleCopy(db, workId, single)) count++;
  return count;
}

export async function handleImportCommit(request, env) {
  const body = await parseJsonBody(request);
  if (!body || !Array.isArray(body.items)) {
    return err('Očakáva sa JSON s poľom "items".');
  }

  const existingSeriesRes = await env.DB.prepare('SELECT id, name FROM series').all();
  const seriesCache = new Map();
  for (const s of existingSeriesRes.results || []) {
    seriesCache.set(normalizeText(s.name), s.id);
  }

  const seriesKeyToId = new Map();
  let createdSeries = 0;
  if (Array.isArray(body.series)) {
    for (const s of body.series) {
      const nameKey = normalizeText(s.name);
      if (!nameKey) continue;
      const existed = seriesCache.has(nameKey);
      const id = await ensureSeriesByName(env.DB, seriesCache, s.name, s);
      if (!existed && id) createdSeries++;
      if (s.key && id) seriesKeyToId.set(String(s.key).trim(), id);
    }
  }

  let createdWorks = 0;
  let addedCopies = 0;
  let skipped = 0;
  const createdByIndex = new Map();

  for (let idx = 0; idx < body.items.length; idx++) {
    const entry = body.items[idx];
    const action = entry.action || 'create_work';
    const raw = entry.data || entry;

    if (action === 'skip') {
      skipped++;
      continue;
    }

    if (action === 'add_copy' && entry.target_work_id) {
      const added = await insertCopiesForWork(env.DB, Number(entry.target_work_id), raw);
      if (added > 0) addedCopies += added;
      else skipped++;
      continue;
    }

    if (action === 'add_copy_batch' && entry.batch_match_index !== undefined && createdByIndex.has(entry.batch_match_index)) {
      const targetId = createdByIndex.get(entry.batch_match_index);
      const added = await insertCopiesForWork(env.DB, targetId, raw);
      if (added > 0) addedCopies += added;
      else skipped++;
      continue;
    }

    const title = String(raw.title || '').trim();
    if (!title) {
      skipped++;
      continue;
    }

    let seriesId = toNullableNumber(raw.series_id);
    if (!seriesId && raw.series_key) {
      seriesId = seriesKeyToId.get(String(raw.series_key).trim()) || null;
    }
    const seriesName = raw.series_name || raw.series;
    if (!seriesId && seriesName) {
      const existed = seriesCache.has(normalizeText(seriesName));
      seriesId = await ensureSeriesByName(env.DB, seriesCache, seriesName, {
        default_author: raw.author,
        owner_tags: raw.owner_tags,
      });
      if (!existed && seriesId) createdSeries++;
    }

    const insert = await env.DB.prepare(
      `INSERT INTO works (
        series_id, series_order, series_label, title, original_title,
        author, owner_tags, bazaar_price_note, normalized_key, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      seriesId,
      toNullableNumber(raw.series_order),
      toNullableText(raw.series_label),
      title,
      toNullableText(raw.original_title),
      toNullableText(raw.author),
      normalizeOwnerTags(raw.owner_tags, 'M'),
      toNullableText(raw.bazaar_price_note),
      buildNormalizedKey(title, raw.author || ''),
      toNullableText(raw.notes)
    ).run();

    const newWorkId = insert.meta.last_row_id;
    createdByIndex.set(entry.index ?? idx, newWorkId);
    createdWorks++;

    addedCopies += await insertCopiesForWork(env.DB, newWorkId, raw);
  }

  return json({
    created_series: createdSeries,
    created_works: createdWorks,
    added_copies: addedCopies,
    skipped,
  });
}
