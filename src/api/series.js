import {
  buildNormalizedKey,
  err,
  json,
  normalizeOwnerTags,
  ownerTagMatches,
  parseJsonBody,
  toNullableNumber,
  toNullableText,
} from '../utils/normalize.js';
import { attachWorkRelations, computeDisplayCoverKey } from './works.js';

function buildEditionsSummary(wIds, copiesByWork) {
  const langWorks = new Map();
  const editionWorks = new Map();

  for (const wId of wIds) {
    const copies = copiesByWork.get(wId) || [];
    for (const c of copies) {
      if (c.status !== 'owned') continue;
      const lang = String(c.language || '').trim().toUpperCase();
      if (lang) {
        if (!langWorks.has(lang)) langWorks.set(lang, new Set());
        langWorks.get(lang).add(wId);
      }
      const ed = String(c.edition_label || '').trim();
      if (ed) {
        if (!editionWorks.has(ed)) editionWorks.set(ed, new Set());
        editionWorks.get(ed).add(wId);
      }
    }
  }

  const summary = [];
  if (langWorks.size > 1) {
    const langs = [...langWorks.entries()]
      .map(([key, set]) => ({ type: 'lang', key, owned: set.size }))
      .sort((a, b) => b.owned - a.owned || a.key.localeCompare(b.key, 'sk'));
    summary.push(...langs);
  }

  const editions = [...editionWorks.entries()]
    .filter(([, set]) => set.size >= 2)
    .map(([key, set]) => ({ type: 'edition', key, owned: set.size }))
    .sort((a, b) => b.owned - a.owned || a.key.localeCompare(b.key, 'sk'));
  summary.push(...editions);

  return summary;
}

export async function handleListSeries(request, env) {
  const url = new URL(request.url);
  const owner = url.searchParams.get('owner');

  const [seriesRes, worksRes, copiesRes] = await Promise.all([
    env.DB.prepare(
      'SELECT * FROM series ORDER BY (universe_order IS NULL), universe_order ASC, LOWER(name) ASC, id ASC'
    ).all(),
    env.DB.prepare(
      `SELECT id, series_id, cover_r2_key
       FROM works
       WHERE series_id IS NOT NULL
       ORDER BY (series_order IS NULL), series_order ASC, id ASC`
    ).all(),
    env.DB.prepare(
      'SELECT work_id, status, language, edition_label, cover_r2_key FROM copies ORDER BY id ASC'
    ).all(),
  ]);

  const ownedWorks = new Set();
  const orderedWorks = new Set();
  const copiesByWork = new Map();
  for (const c of copiesRes.results || []) {
    if (c.status === 'owned') ownedWorks.add(c.work_id);
    if (c.status === 'ordered') orderedWorks.add(c.work_id);
    if (!copiesByWork.has(c.work_id)) copiesByWork.set(c.work_id, []);
    copiesByWork.get(c.work_id).push(c);
  }

  const worksBySeries = new Map();
  const coversBySeries = new Map();
  for (const w of worksRes.results || []) {
    if (!worksBySeries.has(w.series_id)) worksBySeries.set(w.series_id, []);
    worksBySeries.get(w.series_id).push(w.id);

    const displayCover = computeDisplayCoverKey(w, copiesByWork.get(w.id) || []);
    if (displayCover) {
      if (!coversBySeries.has(w.series_id)) coversBySeries.set(w.series_id, []);
      const list = coversBySeries.get(w.series_id);
      if (list.length < 4) list.push(displayCover);
    }
  }

  const series = (seriesRes.results || [])
    .filter((s) => ownerTagMatches(s.owner_tags, owner))
    .map((s) => {
      const wIds = worksBySeries.get(s.id) || [];
      const ownedCount = wIds.filter((id) => ownedWorks.has(id)).length;
      const orderedCount = wIds.filter((id) => !ownedWorks.has(id) && orderedWorks.has(id)).length;
      const totalWorks = Math.max(wIds.length, s.total_planned || 0);
      return {
        ...s,
        works_count: wIds.length,
        total_works: totalWorks,
        owned_works: ownedCount,
        ordered_works: orderedCount,
        missing_works: Math.max(0, wIds.length - ownedCount),
        preview_covers: coversBySeries.get(s.id) || [],
        editions_summary: buildEditionsSummary(wIds, copiesByWork),
      };
    });

  return json({ series });
}

export async function handleGetSeries(id, env) {
  const series = await env.DB.prepare('SELECT * FROM series WHERE id = ?').bind(id).first();
  if (!series) return err('Séria neexistuje.', 404);

  const [worksRes, universeSeriesRes] = await Promise.all([
    env.DB.prepare(
      `SELECT w.*, ? AS series_name
       FROM works w
       WHERE w.series_id = ?
       ORDER BY (w.series_order IS NULL), w.series_order ASC, w.id ASC`
    ).bind(series.name, id).all(),
    series.universe && String(series.universe).trim()
      ? env.DB.prepare(
          `SELECT id, name, universe, universe_order
           FROM series
           WHERE universe IS NOT NULL AND LOWER(TRIM(universe)) = LOWER(TRIM(?))
           ORDER BY (universe_order IS NULL), universe_order ASC, LOWER(name) ASC, id ASC`
        ).bind(String(series.universe).trim()).all()
      : Promise.resolve({ results: [] }),
  ]);

  const works = await attachWorkRelations(env.DB, worksRes.results || []);
  const ownedWorks = works.filter((w) => w.has_owned).length;
  const universeSeries = universeSeriesRes.results || [];

  return json({
    series: {
      ...series,
      works_count: works.length,
      total_works: Math.max(works.length, series.total_planned || 0),
      owned_works: ownedWorks,
      missing_works: works.length - ownedWorks,
    },
    works,
    universe_series: universeSeries,
  });
}

export async function handleCreateSeries(request, env) {
  const body = await parseJsonBody(request);
  if (!body || !body.name || !String(body.name).trim()) {
    return err('Názov série je povinný.');
  }

  const res = await env.DB.prepare(
    `INSERT INTO series (name, universe, universe_order, default_author, total_planned, owner_tags, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    String(body.name).trim(),
    toNullableText(body.universe),
    toNullableNumber(body.universe_order),
    toNullableText(body.default_author),
    toNullableNumber(body.total_planned),
    normalizeOwnerTags(body.owner_tags, 'M'),
    toNullableText(body.notes)
  ).run();

  const created = await env.DB.prepare('SELECT * FROM series WHERE id = ?').bind(res.meta.last_row_id).first();
  return json({ series: created }, 201);
}

export async function handleUpdateSeries(id, request, env) {
  const existing = await env.DB.prepare('SELECT * FROM series WHERE id = ?').bind(id).first();
  if (!existing) return err('Séria neexistuje.', 404);

  const body = await parseJsonBody(request);
  if (!body) return err('Neplatný JSON.');

  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  if (!name) return err('Názov série nemôže byť prázdny.');

  await env.DB.prepare(
    `UPDATE series SET
      name = ?, universe = ?, universe_order = ?, default_author = ?, total_planned = ?, owner_tags = ?, notes = ?
     WHERE id = ?`
  ).bind(
    name,
    body.universe !== undefined ? toNullableText(body.universe) : existing.universe,
    body.universe_order !== undefined ? toNullableNumber(body.universe_order) : existing.universe_order,
    body.default_author !== undefined ? toNullableText(body.default_author) : existing.default_author,
    body.total_planned !== undefined ? toNullableNumber(body.total_planned) : existing.total_planned,
    body.owner_tags !== undefined ? normalizeOwnerTags(body.owner_tags, existing.owner_tags) : existing.owner_tags,
    body.notes !== undefined ? toNullableText(body.notes) : existing.notes,
    id
  ).run();

  const updated = await env.DB.prepare('SELECT * FROM series WHERE id = ?').bind(id).first();
  return json({ series: updated });
}

export async function handleDeleteSeries(id, env) {
  const res = await env.DB.prepare('DELETE FROM series WHERE id = ?').bind(id).run();
  if (!res.meta.changes) return err('Séria neexistuje.', 404);
  return json({ deleted: true, id });
}

export async function handleGenerateSlots(id, request, env) {
  const series = await env.DB.prepare('SELECT * FROM series WHERE id = ?').bind(id).first();
  if (!series) return err('Séria neexistuje.', 404);

  const body = await parseJsonBody(request);
  const from = Math.floor(Number(body?.from ?? 1));
  const to = Math.floor(Number(body?.to ?? 0));
  const prefix = toNullableText(body?.prefix) || series.name;

  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    return err('Zadaj platný rozsah od..do.');
  }
  if (to - from > 300) {
    return err('Maximálne 300 slotov naraz.');
  }

  const existingRes = await env.DB.prepare(
    'SELECT series_order FROM works WHERE series_id = ? AND series_order IS NOT NULL'
  ).bind(id).all();
  const existingOrders = new Set((existingRes.results || []).map((r) => Number(r.series_order)));

  const stmts = [];
  let createdCount = 0;

  for (let n = from; n <= to; n++) {
    if (existingOrders.has(n)) continue;
    const title = `${prefix} #${n}`;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO works (
          series_id, series_order, series_label, title, author, owner_tags, normalized_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id,
        n,
        String(n),
        title,
        series.default_author || null,
        series.owner_tags || 'M',
        buildNormalizedKey(title, series.default_author || '')
      )
    );
    createdCount++;
  }

  if (stmts.length) {
    await env.DB.batch(stmts);
  }

  if (!series.total_planned || to > series.total_planned) {
    await env.DB.prepare('UPDATE series SET total_planned = ? WHERE id = ?').bind(to, id).run();
  }

  return json({ created: createdCount, skipped: (to - from + 1) - createdCount });
}

export async function handleAssignWorks(id, request, env) {
  const series = await env.DB.prepare('SELECT id FROM series WHERE id = ?').bind(id).first();
  if (!series) return err('Séria neexistuje.', 404);

  const body = await parseJsonBody(request);
  const items = body?.items;
  if (!Array.isArray(items) || !items.length) {
    return err('Zoznam diel na zaradenie nemôže byť prázdny.');
  }
  if (items.length > 200) {
    return err('Maximálne 200 diel naraz.');
  }

  const stmts = [];
  for (const item of items) {
    const workId = Number(item?.work_id);
    if (!Number.isInteger(workId) || workId <= 0) {
      return err('Neplatné ID diela v zozname.');
    }
    const seriesOrder =
      item?.series_order === null || item?.series_order === undefined || item?.series_order === ''
        ? null
        : toNullableNumber(item.series_order);
    stmts.push(
      env.DB.prepare('UPDATE works SET series_id = ?, series_order = ? WHERE id = ?')
        .bind(id, seriesOrder, workId)
    );
  }

  await env.DB.batch(stmts);
  return json({ ok: true, updated: items.length });
}

export async function handleReorderSeries(request, env) {
  const body = await parseJsonBody(request);
  const items = body?.items;
  if (!Array.isArray(items) || !items.length) {
    return err('Zoznam sérií na zoradenie nemôže byť prázdny.');
  }
  if (items.length > 300) {
    return err('Maximálne 300 sérií naraz.');
  }

  const stmts = [];
  for (const item of items) {
    const seriesId = Number(item?.id);
    if (!Number.isInteger(seriesId) || seriesId <= 0) {
      return err('Neplatné ID série v zozname.');
    }
    const order =
      item?.universe_order === null || item?.universe_order === undefined || item?.universe_order === ''
        ? null
        : toNullableNumber(item.universe_order);
    stmts.push(
      env.DB.prepare('UPDATE series SET universe_order = ? WHERE id = ?')
        .bind(order, seriesId)
    );
  }

  await env.DB.batch(stmts);
  return json({ ok: true, updated: items.length });
}
