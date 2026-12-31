import {
  VALID_READERS,
  VALID_READING_STATES,
  VALID_STATUSES,
  buildNormalizedKey,
  err,
  json,
  normalizeOwnerTags,
  normalizeText,
  ownerTagMatches,
  parseJsonBody,
  toNullableNumber,
  toNullableText,
} from '../utils/normalize.js';
import { deleteCoverIfUnused, saveCopyCoverFromUrl, saveCoverFromUrl } from './covers.js';
import { cleanIsbn } from './isbn.js';

export function computeDisplayCoverKey(work, copies = []) {
  if (work?.cover_r2_key) return work.cover_r2_key;
  const ownedWithCover = copies.find((c) => c.status === 'owned' && c.cover_r2_key);
  if (ownedWithCover) return ownedWithCover.cover_r2_key;
  const anyWithCover = copies.find((c) => c.cover_r2_key);
  if (anyWithCover) return anyWithCover.cover_r2_key;
  return null;
}

export async function attachWorkRelations(db, works) {
  if (!works.length) return [];
  const ids = works.map((w) => w.id);
  const CHUNK_SIZE = 50;

  const copiesByWork = new Map();
  const readingByWork = new Map();

  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');

    const [copiesRes, readingRes] = await Promise.all([
      db.prepare(`SELECT * FROM copies WHERE work_id IN (${placeholders}) ORDER BY id ASC`).bind(...chunk).all(),
      db.prepare(`SELECT * FROM reading_progress WHERE work_id IN (${placeholders})`).bind(...chunk).all(),
    ]);

    for (const c of copiesRes.results || []) {
      if (!copiesByWork.has(c.work_id)) copiesByWork.set(c.work_id, []);
      copiesByWork.get(c.work_id).push(c);
    }

    for (const r of readingRes.results || []) {
      if (!readingByWork.has(r.work_id)) readingByWork.set(r.work_id, {});
      readingByWork.get(r.work_id)[r.reader] = r;
    }
  }

  return works.map((w) => {
    const copies = copiesByWork.get(w.id) || [];
    return {
      ...w,
      display_cover_r2_key: computeDisplayCoverKey(w, copies),
      copies,
      reading_progress: readingByWork.get(w.id) || {},
      has_owned: copies.some((c) => c.status === 'owned'),
    };
  });
}

export async function handleDashboard(request, env) {
  const url = new URL(request.url);
  const owner = url.searchParams.get('owner');

  const [worksRes, copiesRes, seriesRes] = await Promise.all([
    env.DB.prepare('SELECT id, series_id, owner_tags FROM works').all(),
    env.DB.prepare('SELECT id, work_id, status FROM copies').all(),
    env.DB.prepare('SELECT id, owner_tags FROM series').all(),
  ]);

  const works = (worksRes.results || []).filter((w) => ownerTagMatches(w.owner_tags, owner));
  const workIds = new Set(works.map((w) => w.id));
  const copies = (copiesRes.results || []).filter((c) => workIds.has(c.work_id));
  const series = (seriesRes.results || []).filter((s) => ownerTagMatches(s.owner_tags, owner));

  const ownedWorkIds = new Set(copies.filter((c) => c.status === 'owned').map((c) => c.work_id));

  let ownedCopies = 0;
  let wishlistCount = 0;
  let orderedCount = 0;
  let vechslCount = 0;
  let upgradeCount = 0;
  let lentCount = 0;

  for (const c of copies) {
    if (c.status === 'owned') ownedCopies++;
    else if (c.status === 'wishlist') wishlistCount++;
    else if (c.status === 'ordered') orderedCount++;
    else if (c.status === 'vechsl') vechslCount++;
    else if (c.status === 'upgrade') upgradeCount++;
    else if (c.status === 'lent') lentCount++;
  }

  const missingInSeries = works.filter((w) => w.series_id !== null && !ownedWorkIds.has(w.id)).length;

  return json({
    owner: owner || null,
    total_works: works.length,
    series_count: series.length,
    owned_copies: ownedCopies,
    missing_in_series: missingInSeries,
    wishlist_count: wishlistCount,
    ordered_count: orderedCount,
    vechsl_count: vechslCount,
    upgrade_count: upgradeCount,
    lent_count: lentCount,
  });
}

export async function handleCheckDuplicate(request, env) {
  const url = new URL(request.url);
  const title = url.searchParams.get('title') || '';
  const author = url.searchParams.get('author') || '';
  const originalTitle = url.searchParams.get('original_title') || '';
  const rawIsbn = url.searchParams.get('isbn') || '';

  const normTitle = normalizeText(title);
  const normOrig = normalizeText(originalTitle);
  const normAuthor = normalizeText(author);
  const cleanedIsbn = cleanIsbn(rawIsbn);

  if (!normTitle && !normOrig && !cleanedIsbn) {
    return json({ matches: [] });
  }

  const isbnWorkIds = new Set();
  if (cleanedIsbn) {
    const isbnCopies = await env.DB.prepare(
      'SELECT work_id, isbn FROM copies WHERE isbn IS NOT NULL AND TRIM(isbn) != ""'
    ).all();
    for (const c of isbnCopies.results || []) {
      if (cleanIsbn(c.isbn) === cleanedIsbn) {
        isbnWorkIds.add(c.work_id);
      }
    }
  }

  const rows = await env.DB.prepare(
    `SELECT w.*, s.name AS series_name
     FROM works w
     LEFT JOIN series s ON s.id = w.series_id`
  ).all();

  const matched = [];
  for (const w of rows.results || []) {
    const wTitle = w.normalized_key || normalizeText(w.title);
    const wOrig = normalizeText(w.original_title);
    const wAuthor = normalizeText(w.author);

    let score = 0;
    if (isbnWorkIds.has(w.id)) score += 110;
    if (normTitle && wTitle === normTitle) score += 100;
    else if (normTitle && wOrig && wOrig === normTitle) score += 90;
    else if (normOrig && (wTitle === normOrig || (wOrig && wOrig === normOrig))) score += 90;
    else if (normTitle && normTitle.length >= 4 && (wTitle.includes(normTitle) || normTitle.includes(wTitle))) score += 60;
    else if (normTitle && normTitle.length >= 4 && wOrig && (wOrig.includes(normTitle) || normTitle.includes(wOrig))) score += 55;

    if (score > 0 && normAuthor && wAuthor) {
      if (wAuthor === normAuthor || wAuthor.includes(normAuthor) || normAuthor.includes(wAuthor)) {
        score += 20;
      }
    }

    if (score >= 55) {
      matched.push({ work: w, score });
    }
  }

  matched.sort((a, b) => b.score - a.score);
  const topWorks = matched.slice(0, 8).map((m) => m.work);
  const enriched = await attachWorkRelations(env.DB, topWorks);
  return json({ matches: enriched });
}

const SORT_CLAUSES = {
  newest: 'ORDER BY w.id DESC',
  author:
    "ORDER BY CASE WHEN w.author IS NULL OR TRIM(w.author) = '' THEN 1 ELSE 0 END, LOWER(w.author) ASC, COALESCE(s.name, 'zzz') ASC, w.series_order ASC, w.normalized_key ASC",
  series:
    "ORDER BY CASE WHEN w.series_id IS NULL THEN 1 ELSE 0 END, LOWER(COALESCE(s.name, '')) ASC, w.series_order ASC, w.normalized_key ASC",
  title: 'ORDER BY w.normalized_key ASC, w.id ASC',
};

export async function handleListWorks(request, env) {
  try {
    const url = new URL(request.url);
    const q = normalizeText(url.searchParams.get('q') || '');
    const rawOwner = (url.searchParams.get('owner') || '').trim().toUpperCase();
    const status = (url.searchParams.get('status') || '').trim();
    const missingOnly = url.searchParams.get('missing_only') === '1';
    const seriesId = url.searchParams.get('series_id');
    const location = normalizeText(url.searchParams.get('location') || '');
    const authorParam = (url.searchParams.get('author') || '').trim();
    const readingState = (url.searchParams.get('reading_state') || '').trim().toLowerCase();
    const readerParam = (url.searchParams.get('reader') || '').trim().toUpperCase();
    const sortParam = (url.searchParams.get('sort') || 'newest').trim().toLowerCase();
    const orderBySql = SORT_CLAUSES[sortParam] || SORT_CLAUSES.newest;

    const parsedLimit = Number.parseInt(url.searchParams.get('limit') || '50', 10);
    const parsedOffset = Number.parseInt(url.searchParams.get('offset') || '0', 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 80) : 50;
    const offset = Number.isFinite(parsedOffset) ? Math.max(parsedOffset, 0) : 0;

    const where = [];
    const binds = [];

    if (seriesId) {
      where.push('w.series_id = ?');
      binds.push(Number(seriesId));
    }

    if (authorParam) {
      if (authorParam === '__none__') {
        where.push("(w.author IS NULL OR TRIM(w.author) = '')");
      } else {
        where.push('LOWER(TRIM(w.author)) = LOWER(TRIM(?))');
        binds.push(authorParam);
      }
    }

    if (rawOwner && ['M', 'L', 'B', 'T'].includes(rawOwner)) {
      where.push("(',' || REPLACE(COALESCE(w.owner_tags, ''), ' ', '') || ',') LIKE '%,' || ? || ',%'");
      binds.push(rawOwner);
    }

    if (status && VALID_STATUSES.includes(status)) {
      where.push('EXISTS (SELECT 1 FROM copies c WHERE c.work_id = w.id AND c.status = ?)');
      binds.push(status);
    }

    if (missingOnly) {
      where.push(
        "(EXISTS (SELECT 1 FROM copies c WHERE c.work_id = w.id AND c.status IN ('wishlist', 'upgrade')) " +
        "OR (w.series_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM copies c WHERE c.work_id = w.id AND c.status IN ('owned', 'ordered', 'lent'))))"
      );
    }

    if (readingState && VALID_READING_STATES.includes(readingState)) {
      if (readerParam && VALID_READERS.includes(readerParam)) {
        where.push('EXISTS (SELECT 1 FROM reading_progress rp WHERE rp.work_id = w.id AND rp.reader = ? AND rp.state = ?)');
        binds.push(readerParam, readingState);
      } else {
        where.push('EXISTS (SELECT 1 FROM reading_progress rp WHERE rp.work_id = w.id AND rp.state = ?)');
        binds.push(readingState);
      }
    }

    const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';

    // Ak nie je textové vyhľadávanie ani filter polohy, stránkujeme priamo v SQL
    if (!q && !location) {
      const countSql = `SELECT COUNT(*) AS total FROM works w${whereSql}`;
      const listSql = `SELECT w.*, s.name AS series_name, s.universe AS series_universe
                       FROM works w
                       LEFT JOIN series s ON s.id = w.series_id${whereSql}
                       ${orderBySql}
                       LIMIT ? OFFSET ?`;

      const [countRes, listRes] = await Promise.all([
        env.DB.prepare(countSql).bind(...binds).first(),
        env.DB.prepare(listSql).bind(...binds, limit, offset).all(),
      ]);

      const total = Number(countRes?.total || 0);
      const enriched = await attachWorkRelations(env.DB, listRes.results || []);
      return json({ works: enriched, total });
    }

    // Pri textovom vyhľadávaní (bez diakritiky) alebo polohe filtrujeme na ľahkom dotaze a vzťahy dotiahneme len pre aktuálnu stranu
    const searchSql = `SELECT w.*, s.name AS series_name, s.universe AS series_universe,
                         (SELECT GROUP_CONCAT(COALESCE(c.edition_label, ''), ' ') FROM copies c WHERE c.work_id = w.id) AS _editions,
                         (SELECT GROUP_CONCAT(COALESCE(c.location, ''), ' ') FROM copies c WHERE c.work_id = w.id) AS _locations
                       FROM works w
                       LEFT JOIN series s ON s.id = w.series_id${whereSql}
                       ${orderBySql}`;

    const res = await env.DB.prepare(searchSql).bind(...binds).all();
    const matched = (res.results || []).filter((w) => {
      if (location && !normalizeText(w._locations).includes(location)) {
        return false;
      }
      if (q) {
        const haystack = [
          w.normalized_key || '',
          normalizeText(w.title),
          normalizeText(w.original_title),
          normalizeText(w.author),
          normalizeText(w.series_name),
          normalizeText(w._editions),
        ].join(' ');
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const total = matched.length;
    const page = matched.slice(offset, offset + limit).map(({ _editions, _locations, ...rest }) => rest);
    const enriched = await attachWorkRelations(env.DB, page);
    return json({ works: enriched, total });
  } catch (e) {
    console.error('handleListWorks error:', e);
    return json({ error: e?.message || 'Chyba pri načítaní kníh.' }, 500);
  }
}

export async function handleGetWork(id, env) {
  const work = await env.DB.prepare(
    `SELECT w.*, s.name AS series_name
     FROM works w LEFT JOIN series s ON s.id = w.series_id
     WHERE w.id = ?`
  ).bind(id).first();
  if (!work) return err('Dielo neexistuje.', 404);
  const [enriched] = await attachWorkRelations(env.DB, [work]);
  return json({ work: enriched });
}

export async function handleCreateWork(request, env) {
  const body = await parseJsonBody(request);
  if (!body || !body.title || !String(body.title).trim()) {
    return err('Názov diela je povinný.');
  }

  const title = String(body.title).trim();
  const author = toNullableText(body.author);
  const normalizedKey = buildNormalizedKey(title, author || '');
  const ownerTags = normalizeOwnerTags(body.owner_tags, 'M');

  const insert = await env.DB.prepare(
    `INSERT INTO works (
      series_id, series_order, series_label, title, original_title,
      author, owner_tags, cover_r2_key, bazaar_price_note, watchdog_item_id,
      normalized_key, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    toNullableNumber(body.series_id),
    toNullableNumber(body.series_order),
    toNullableText(body.series_label),
    title,
    toNullableText(body.original_title),
    author,
    ownerTags,
    toNullableText(body.cover_r2_key),
    toNullableText(body.bazaar_price_note),
    toNullableText(body.watchdog_item_id),
    normalizedKey,
    toNullableText(body.notes)
  ).run();

  const workId = insert.meta.last_row_id;
  const workCoverKey = toNullableText(body.cover_r2_key);
  const workCoverUrl = toNullableText(body.cover_url);

  if (body.copy && typeof body.copy === 'object') {
    const c = body.copy;
    const status = VALID_STATUSES.includes(c.status) ? c.status : 'owned';
    const initialCopyCoverKey = toNullableText(c.cover_r2_key);
    const copyInsert = await env.DB.prepare(
      `INSERT INTO copies (
        work_id, status, edition_label, language, binding, condition,
        source, price_eur, location, lent_to, isbn, cover_r2_key,
        is_public_vechsl, is_public_wishlist, public_note, private_note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      toNullableText(c.isbn),
      initialCopyCoverKey,
      c.is_public_vechsl ? 1 : 0,
      c.is_public_wishlist ? 1 : 0,
      toNullableText(c.public_note),
      toNullableText(c.private_note)
    ).run();

    const copyId = copyInsert.meta.last_row_id;
    const copyCoverUrl = toNullableText(c.cover_url) || workCoverUrl;
    if (!initialCopyCoverKey && copyCoverUrl) {
      const savedKey = await saveCopyCoverFromUrl(copyId, copyCoverUrl, env);
      if (savedKey) {
        await env.DB.prepare('UPDATE copies SET cover_r2_key = ? WHERE id = ?').bind(savedKey, copyId).run();
        if (!workCoverKey) {
          await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?').bind(savedKey, workId).run();
        }
      }
    }
  } else if (!workCoverKey && workCoverUrl) {
    const savedKey = await saveCoverFromUrl(workId, workCoverUrl, env);
    if (savedKey) {
      await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?').bind(savedKey, workId).run();
    }
  }

  return handleGetWork(workId, env);
}

export async function handleUpdateWork(id, request, env) {
  const existing = await env.DB.prepare('SELECT * FROM works WHERE id = ?').bind(id).first();
  if (!existing) return err('Dielo neexistuje.', 404);

  const body = await parseJsonBody(request);
  if (!body) return err('Neplatný JSON.');

  const title = body.title !== undefined ? String(body.title).trim() : existing.title;
  if (!title) return err('Názov diela nemôže byť prázdny.');

  const author = body.author !== undefined ? toNullableText(body.author) : existing.author;
  const normalizedKey = buildNormalizedKey(title, author || '');

  await env.DB.prepare(
    `UPDATE works SET
      series_id = ?, series_order = ?, series_label = ?, title = ?,
      original_title = ?, author = ?, owner_tags = ?, cover_r2_key = ?,
      bazaar_price_note = ?, watchdog_item_id = ?, normalized_key = ?, notes = ?
     WHERE id = ?`
  ).bind(
    body.series_id !== undefined ? toNullableNumber(body.series_id) : existing.series_id,
    body.series_order !== undefined ? toNullableNumber(body.series_order) : existing.series_order,
    body.series_label !== undefined ? toNullableText(body.series_label) : existing.series_label,
    title,
    body.original_title !== undefined ? toNullableText(body.original_title) : existing.original_title,
    author,
    body.owner_tags !== undefined ? normalizeOwnerTags(body.owner_tags, existing.owner_tags) : existing.owner_tags,
    body.cover_r2_key !== undefined ? toNullableText(body.cover_r2_key) : existing.cover_r2_key,
    body.bazaar_price_note !== undefined ? toNullableText(body.bazaar_price_note) : existing.bazaar_price_note,
    body.watchdog_item_id !== undefined ? toNullableText(body.watchdog_item_id) : existing.watchdog_item_id,
    normalizedKey,
    body.notes !== undefined ? toNullableText(body.notes) : existing.notes,
    id
  ).run();

  return handleGetWork(id, env);
}

export async function handleDeleteWork(id, env) {
  const existing = await env.DB.prepare('SELECT id, cover_r2_key FROM works WHERE id = ?').bind(id).first();
  if (!existing) return err('Dielo neexistuje.', 404);

  const copyCoversRes = await env.DB.prepare(
    'SELECT cover_r2_key FROM copies WHERE work_id = ? AND cover_r2_key IS NOT NULL'
  ).bind(id).all();
  const keysToCheck = new Set();
  if (existing.cover_r2_key) keysToCheck.add(existing.cover_r2_key);
  for (const row of copyCoversRes.results || []) {
    if (row.cover_r2_key) keysToCheck.add(row.cover_r2_key);
  }

  await env.DB.prepare('DELETE FROM works WHERE id = ?').bind(id).run();
  for (const key of keysToCheck) {
    await deleteCoverIfUnused(key, env);
  }
  return json({ deleted: true, id });
}
