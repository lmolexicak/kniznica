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

const BATCH_SIZE = 40;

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

function addToIndex(map, key, value) {
  if (!key) return;
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(value);
}

function findDbMatches(item, worksByKey, worksByOrigKey, copiesByWorkId) {
  const normTitle = normalizeText(item.title);
  const normOrig = normalizeText(item.original_title);
  const normAuthor = normalizeText(item.author);
  if (!normTitle && !normOrig) return [];

  const candidateMap = new Map();
  const collect = (list) => {
    if (!list) return;
    for (const w of list) candidateMap.set(w.id, w);
  };

  if (normTitle) {
    collect(worksByKey.get(normTitle));
    collect(worksByOrigKey.get(normTitle));
  }
  if (normOrig) {
    collect(worksByKey.get(normOrig));
    collect(worksByOrigKey.get(normOrig));
  }

  if (!candidateMap.size) return [];

  const matches = [];
  for (const w of candidateMap.values()) {
    const wKey = w.normalized_key || normalizeText(w.title);
    const wOrig = normalizeText(w.original_title);
    const wAuthor = normalizeText(w.author);

    let score = 0;
    if (normTitle && wKey === normTitle) score += 100;
    else if (normTitle && wOrig && wOrig === normTitle) score += 90;
    else if (normOrig && (wKey === normOrig || (wOrig && wOrig === normOrig))) score += 90;

    if (score > 0 && normAuthor && wAuthor && (wAuthor === normAuthor || wAuthor.includes(normAuthor))) {
      score += 20;
    }

    if (score > 0) {
      matches.push({
        work: { ...w, copies: copiesByWorkId.get(w.id) || [] },
        score,
      });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, 5).map((m) => m.work);
}

export async function handleImportPreview(request, env) {
  try {
    const body = await parseJsonBody(request);
    const payload = extractPayload(body);
    if (!payload) return err('Očakáva sa JSON s poľom "works" alebo "books" (prípadne pole objektov).');

    const [worksRes, copiesRes] = await Promise.all([
      env.DB.prepare(
        'SELECT id, title, original_title, author, normalized_key, series_id FROM works'
      ).all(),
      env.DB.prepare(
        'SELECT id, work_id, status, edition_label, language, location FROM copies'
      ).all(),
    ]);

    const copiesByWorkId = new Map();
    for (const c of copiesRes.results || []) {
      addToIndex(copiesByWorkId, c.work_id, c);
    }

    const worksByKey = new Map();
    const worksByOrigKey = new Map();
    for (const w of worksRes.results || []) {
      const wKey = w.normalized_key || normalizeText(w.title);
      addToIndex(worksByKey, wKey, w);
      const wOrig = normalizeText(w.original_title);
      if (wOrig) addToIndex(worksByOrigKey, wOrig, w);
    }

    const seriesByKey = new Map();
    for (const s of payload.series) {
      if (s?.key && s?.name) seriesByKey.set(String(s.key).trim(), s.name);
    }

    const seenInBatch = new Map();
    const previewItems = payload.books.map((raw, index) => {
      const title = String(raw?.title || '').trim();
      const normKey = buildNormalizedKey(title, raw?.author || '');
      const dbMatches = title
        ? findDbMatches(raw, worksByKey, worksByOrigKey, copiesByWorkId)
        : [];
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

      const resolvedSeriesName =
        raw?.series_name ||
        raw?.series ||
        (raw?.series_key ? seriesByKey.get(String(raw.series_key).trim()) : null) ||
        null;

      return {
        index,
        data: resolvedSeriesName && !raw?.series_name ? { ...raw, series_name: resolvedSeriesName } : raw,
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
  } catch (error) {
    console.error('Import preview error:', error);
    return err(error?.message || String(error), 500);
  }
}

function extractCopiesForWork(workId, raw) {
  if (!raw || typeof raw !== 'object') return [];
  const sourceList = Array.isArray(raw.copies)
    ? raw.copies
    : [raw.copy && typeof raw.copy === 'object' ? raw.copy : raw];

  const copies = [];
  for (const c of sourceList) {
    if (!c || typeof c !== 'object') continue;
    const hasCopyData =
      c.status ||
      c.edition_label ||
      c.language ||
      c.binding ||
      c.condition ||
      c.source ||
      c.location ||
      (c.price_eur !== undefined && c.price_eur !== null && c.price_eur !== '');
    if (!hasCopyData) continue;

    const status = VALID_STATUSES.includes(c.status) ? c.status : 'owned';
    const isPublicVechsl =
      c.is_public_vechsl !== undefined
        ? (c.is_public_vechsl ? 1 : 0)
        : (status === 'vechsl' ? 1 : 0);

    copies.push({
      work_id: Number(workId),
      status,
      edition_label: toNullableText(c.edition_label) ?? null,
      language: toNullableText(c.language) || 'SK',
      binding: toNullableText(c.binding) ?? null,
      condition: toNullableText(c.condition) ?? null,
      source: toNullableText(c.source) ?? null,
      price_eur: toNullableNumber(c.price_eur) ?? null,
      location: toNullableText(c.location) ?? null,
      lent_to: toNullableText(c.lent_to) ?? null,
      is_public_vechsl: isPublicVechsl ?? 0,
      is_public_wishlist: c.is_public_wishlist ? 1 : 0,
      public_note: toNullableText(c.public_note) ?? null,
      private_note: toNullableText(c.private_note) ?? null,
    });
  }
  return copies;
}

async function runInBatches(db, items, buildStmt, onResult) {
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const chunk = items.slice(i, i + BATCH_SIZE);
    const stmts = chunk.map(buildStmt);
    const results = await db.batch(stmts);
    if (onResult) {
      for (let j = 0; j < chunk.length; j++) {
        onResult(chunk[j], results[j]);
      }
    }
  }
}

export async function handleImportCommit(request, env) {
  try {
    const body = await parseJsonBody(request);
    if (!body || !Array.isArray(body.items)) {
      return err('Očakáva sa JSON s poľom "items".');
    }

    const existingSeriesRes = await env.DB.prepare('SELECT id, name FROM series').all();
    const seriesCache = new Map();
    for (const s of existingSeriesRes.results || []) {
      seriesCache.set(normalizeText(s.name), s.id);
    }

    const seriesKeyToNameKey = new Map();
    const pendingSeriesMap = new Map();

    const queueSeriesIfMissing = (name, meta = {}) => {
      const cleanName = toNullableText(name);
      if (!cleanName) return null;
      const nameKey = normalizeText(cleanName);
      if (!nameKey) return null;
      if (!seriesCache.has(nameKey) && !pendingSeriesMap.has(nameKey)) {
        pendingSeriesMap.set(nameKey, {
          nameKey,
          name: cleanName,
          universe: toNullableText(meta.universe) ?? null,
          default_author: toNullableText(meta.default_author) ?? null,
          total_planned: toNullableNumber(meta.total_planned) ?? null,
          owner_tags: normalizeOwnerTags(meta.owner_tags, 'M') ?? 'M',
          notes: toNullableText(meta.notes) ?? null,
        });
      }
      return nameKey;
    };

    if (Array.isArray(body.series)) {
      for (const s of body.series) {
        if (!s || typeof s !== 'object') continue;
        const nameKey = queueSeriesIfMissing(s.name, s);
        if (s.key && nameKey) {
          seriesKeyToNameKey.set(String(s.key).trim(), nameKey);
        }
      }
    }

    // 1. Priprav zoznam nových diel, sérií a exemplárov v pamäti
    let skipped = 0;
    const worksToCreate = [];
    const plannedWorkKeys = new Set();
    const copiesToInsert = [];
    const batchCopyEntries = [];

    for (let idx = 0; idx < body.items.length; idx++) {
      const entry = body.items[idx] || {};
      const action = entry.action || 'create_work';
      const raw = entry.data || entry;

      if (action === 'skip') {
        skipped++;
        continue;
      }

      if (action === 'add_copy' && entry.target_work_id) {
        const extracted = extractCopiesForWork(Number(entry.target_work_id), raw);
        if (extracted.length > 0) copiesToInsert.push(...extracted);
        else skipped++;
        continue;
      }

      if (
        action === 'add_copy_batch' &&
        entry.batch_match_index !== undefined &&
        entry.batch_match_index !== null &&
        plannedWorkKeys.has(entry.batch_match_index)
      ) {
        batchCopyEntries.push({ batchMatchIndex: entry.batch_match_index, raw });
        continue;
      }

      const title = String(raw?.title || '').trim();
      if (!title) {
        skipped++;
        continue;
      }

      const explicitSeriesId = toNullableNumber(raw.series_id);
      let resolvedSeriesNameKey = null;
      if (!explicitSeriesId) {
        if (raw.series_key) {
          resolvedSeriesNameKey = seriesKeyToNameKey.get(String(raw.series_key).trim()) || null;
        }
        const seriesName = raw.series_name || raw.series;
        if (!resolvedSeriesNameKey && seriesName) {
          resolvedSeriesNameKey = queueSeriesIfMissing(seriesName, {
            default_author: raw.author,
            owner_tags: raw.owner_tags,
          });
        }
      }

      const itemKey = entry.index ?? idx;
      plannedWorkKeys.add(itemKey);
      worksToCreate.push({
        itemKey,
        explicitSeriesId,
        resolvedSeriesNameKey,
        series_order: toNullableNumber(raw.series_order) ?? null,
        series_label: toNullableText(raw.series_label) ?? null,
        title,
        original_title: toNullableText(raw.original_title) ?? null,
        author: toNullableText(raw.author) ?? null,
        owner_tags: normalizeOwnerTags(raw.owner_tags, 'M') ?? 'M',
        bazaar_price_note: toNullableText(raw.bazaar_price_note) ?? null,
        normalized_key: buildNormalizedKey(title, raw.author || '') || title.toLowerCase(),
        notes: toNullableText(raw.notes) ?? null,
        raw,
      });
    }

    // 2. Dávkovo vlož chýbajúce série (RETURNING id)
    const pendingSeries = [...pendingSeriesMap.values()];
    let createdSeries = 0;
    const insertSeriesSql = `INSERT INTO series (name, universe, default_author, total_planned, owner_tags, notes)
      VALUES (?, ?, ?, ?, ?, ?) RETURNING id`;

    await runInBatches(
      env.DB,
      pendingSeries,
      (s) =>
        env.DB.prepare(insertSeriesSql).bind(
          s.name ?? null,
          s.universe ?? null,
          s.default_author ?? null,
          s.total_planned ?? null,
          s.owner_tags ?? 'M',
          s.notes ?? null
        ),
      (s, res) => {
        const id = res?.results?.[0]?.id ?? res?.meta?.last_row_id ?? null;
        if (id) {
          seriesCache.set(s.nameKey, id);
          createdSeries++;
        }
      }
    );

    // 3. Dávkovo vlož nové diela (RETURNING id)
    const createdByIndex = new Map();
    let createdWorks = 0;
    const insertWorkSql = `INSERT INTO works (
      series_id, series_order, series_label, title, original_title,
      author, owner_tags, bazaar_price_note, normalized_key, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`;

    await runInBatches(
      env.DB,
      worksToCreate,
      (w) => {
        const seriesId =
          w.explicitSeriesId ??
          (w.resolvedSeriesNameKey ? seriesCache.get(w.resolvedSeriesNameKey) ?? null : null);
        return env.DB.prepare(insertWorkSql).bind(
          seriesId ?? null,
          w.series_order ?? null,
          w.series_label ?? null,
          w.title ?? null,
          w.original_title ?? null,
          w.author ?? null,
          w.owner_tags ?? 'M',
          w.bazaar_price_note ?? null,
          w.normalized_key ?? '',
          w.notes ?? null
        );
      },
      (w, res) => {
        const newWorkId = res?.results?.[0]?.id ?? res?.meta?.last_row_id ?? null;
        if (newWorkId) {
          createdByIndex.set(w.itemKey, newWorkId);
          createdWorks++;
          copiesToInsert.push(...extractCopiesForWork(newWorkId, w.raw));
        }
      }
    );

    // 4. Priraď exempláre z batch duplicít k novovytvoreným work_id
    for (const b of batchCopyEntries) {
      const targetId = createdByIndex.get(b.batchMatchIndex);
      if (!targetId) {
        skipped++;
        continue;
      }
      const extracted = extractCopiesForWork(targetId, b.raw);
      if (extracted.length > 0) copiesToInsert.push(...extracted);
      else skipped++;
    }

    // 5. Dávkovo vlož všetky exempláre
    const insertCopySql = `INSERT INTO copies (
      work_id, status, edition_label, language, binding, condition,
      source, price_eur, location, lent_to,
      is_public_vechsl, is_public_wishlist, public_note, private_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    await runInBatches(env.DB, copiesToInsert, (c) =>
      env.DB.prepare(insertCopySql).bind(
        c.work_id ?? null,
        c.status ?? 'owned',
        c.edition_label ?? null,
        c.language ?? 'SK',
        c.binding ?? null,
        c.condition ?? null,
        c.source ?? null,
        c.price_eur ?? null,
        c.location ?? null,
        c.lent_to ?? null,
        c.is_public_vechsl ?? 0,
        c.is_public_wishlist ?? 0,
        c.public_note ?? null,
        c.private_note ?? null
      )
    );

    return json({
      created_series: createdSeries,
      created_works: createdWorks,
      added_copies: copiesToInsert.length,
      skipped,
    });
  } catch (error) {
    console.error('Import commit error:', error);
    return err(error?.message || String(error), 500);
  }
}
