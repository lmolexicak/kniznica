import {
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

export async function attachWorkRelations(db, works) {
  if (!works.length) return [];
  const ids = works.map((w) => w.id);
  const placeholders = ids.map(() => '?').join(',');

  const [copiesRes, readingRes] = await Promise.all([
    db.prepare(`SELECT * FROM copies WHERE work_id IN (${placeholders}) ORDER BY id ASC`).bind(...ids).all(),
    db.prepare(`SELECT * FROM reading_progress WHERE work_id IN (${placeholders})`).bind(...ids).all(),
  ]);

  const copiesByWork = new Map();
  for (const c of copiesRes.results || []) {
    if (!copiesByWork.has(c.work_id)) copiesByWork.set(c.work_id, []);
    copiesByWork.get(c.work_id).push(c);
  }

  const readingByWork = new Map();
  for (const r of readingRes.results || []) {
    if (!readingByWork.has(r.work_id)) readingByWork.set(r.work_id, {});
    readingByWork.get(r.work_id)[r.reader] = r;
  }

  return works.map((w) => {
    const copies = copiesByWork.get(w.id) || [];
    return {
      ...w,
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

  const normTitle = normalizeText(title);
  const normOrig = normalizeText(originalTitle);
  const normAuthor = normalizeText(author);

  if (!normTitle && !normOrig) {
    return json({ matches: [] });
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

export async function handleListWorks(request, env) {
  const url = new URL(request.url);
  const q = normalizeText(url.searchParams.get('q') || '');
  const owner = url.searchParams.get('owner');
  const status = url.searchParams.get('status');
  const missingOnly = url.searchParams.get('missing_only') === '1';
  const seriesId = url.searchParams.get('series_id');
  const location = normalizeText(url.searchParams.get('location') || '');

  let sql = `SELECT w.*, s.name AS series_name, s.universe AS series_universe
             FROM works w
             LEFT JOIN series s ON s.id = w.series_id`;
  const binds = [];
  if (seriesId) {
    sql += ' WHERE w.series_id = ?';
    binds.push(Number(seriesId));
  }
  sql += ' ORDER BY w.created_at DESC, w.id DESC';

  const res = await env.DB.prepare(sql).bind(...binds).all();
  const enriched = await attachWorkRelations(env.DB, res.results || []);

  const filtered = enriched.filter((w) => {
    if (owner && !ownerTagMatches(w.owner_tags, owner)) return false;

    if (status && VALID_STATUSES.includes(status)) {
      if (!w.copies.some((c) => c.status === status)) return false;
    }

    if (missingOnly) {
      const hasWishlistOrUpgrade = w.copies.some((c) => c.status === 'wishlist' || c.status === 'upgrade');
      const isMissingInSeries = w.series_id !== null && !w.copies.some((c) => c.status === 'owned' || c.status === 'ordered' || c.status === 'lent');
      if (!hasWishlistOrUpgrade && !isMissingInSeries) return false;
    }

    if (location) {
      if (!w.copies.some((c) => normalizeText(c.location).includes(location))) return false;
    }

    if (q) {
      const haystack = [
        w.normalized_key,
        normalizeText(w.title),
        normalizeText(w.original_title),
        normalizeText(w.author),
        normalizeText(w.series_name),
        ...w.copies.map((c) => normalizeText(c.edition_label)),
      ].join(' ');
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  return json({ works: filtered });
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

  if (body.copy && typeof body.copy === 'object') {
    const c = body.copy;
    const status = VALID_STATUSES.includes(c.status) ? c.status : 'owned';
    await env.DB.prepare(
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
      c.is_public_vechsl ? 1 : 0,
      c.is_public_wishlist ? 1 : 0,
      toNullableText(c.public_note),
      toNullableText(c.private_note)
    ).run();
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
  const res = await env.DB.prepare('DELETE FROM works WHERE id = ?').bind(id).run();
  if (!res.meta.changes) return err('Dielo neexistuje.', 404);
  return json({ deleted: true, id });
}
