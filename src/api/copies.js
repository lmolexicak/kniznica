import {
  VALID_READERS,
  VALID_READING_STATES,
  VALID_STATUSES,
  err,
  json,
  parseJsonBody,
  toNullableNumber,
  toNullableText,
} from '../utils/normalize.js';
import { applyCopyCoverFromUrl, deleteCoverIfUnused } from './covers.js';

function pickText(incoming, existing, partial) {
  if (incoming === undefined) return existing;
  const cleaned = toNullableText(incoming);
  if (partial && cleaned === null) return existing;
  return cleaned;
}

function pickNumber(incoming, existing, partial) {
  if (incoming === undefined) return existing;
  if (partial && (incoming === null || String(incoming).trim() === '')) return existing;
  const parsed = toNullableNumber(incoming);
  if (partial && parsed === null) return existing;
  return parsed;
}

export async function handleCreateCopy(request, env) {
  const body = await parseJsonBody(request);
  if (!body || !body.work_id) return err('work_id je povinné.');

  const work = await env.DB.prepare('SELECT id FROM works WHERE id = ?').bind(Number(body.work_id)).first();
  if (!work) return err('Cieľové dielo neexistuje.', 404);

  const status = VALID_STATUSES.includes(body.status) ? body.status : 'owned';
  const isPublicVechsl = body.is_public_vechsl !== undefined
    ? (body.is_public_vechsl ? 1 : 0)
    : (status === 'vechsl' ? 1 : 0);
  const isPublicWishlist = body.is_public_wishlist ? 1 : 0;
  const initialCoverKey = toNullableText(body.cover_r2_key);

  const res = await env.DB.prepare(
    `INSERT INTO copies (
      work_id, status, edition_label, language, binding, condition,
      source, price_eur, location, lent_to, isbn, cover_r2_key,
      is_public_vechsl, is_public_wishlist, public_note, private_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    Number(body.work_id),
    status,
    toNullableText(body.edition_label),
    toNullableText(body.language) || 'SK',
    toNullableText(body.binding),
    toNullableText(body.condition),
    toNullableText(body.source),
    toNullableNumber(body.price_eur),
    toNullableText(body.location),
    toNullableText(body.lent_to),
    toNullableText(body.isbn),
    initialCoverKey,
    isPublicVechsl,
    isPublicWishlist,
    toNullableText(body.public_note),
    toNullableText(body.private_note)
  ).run();

  const copyId = res.meta.last_row_id;
  let coverResult = { updated: false, cover_r2_key: initialCoverKey };
  const coverUrl = toNullableText(body.cover_url);
  if (coverUrl) {
    coverResult = await applyCopyCoverFromUrl(
      { id: copyId, cover_r2_key: initialCoverKey },
      coverUrl,
      env,
      { replace: body.replace_cover === true }
    );
  }

  const copy = await env.DB.prepare('SELECT * FROM copies WHERE id = ?').bind(copyId).first();
  return json({
    copy,
    cover_updated: coverResult.updated,
    cover_r2_key: copy?.cover_r2_key || null,
  }, 201);
}

export async function handleUpdateCopy(id, request, env, { partial = false } = {}) {
  const existing = await env.DB.prepare('SELECT * FROM copies WHERE id = ?').bind(id).first();
  if (!existing) return err('Exemplár neexistuje.', 404);

  const body = await parseJsonBody(request);
  if (!body) return err('Neplatný JSON.');

  const hasStatus = body.status !== undefined && (!partial || (body.status !== null && String(body.status).trim() !== ''));
  const status = hasStatus ? body.status : existing.status;
  if (!VALID_STATUSES.includes(status)) {
    return err(`Neplatný status: ${status}`);
  }

  const hasPublicVechsl = body.is_public_vechsl !== undefined && (!partial || (body.is_public_vechsl !== null && body.is_public_vechsl !== ''));
  let isPublicVechsl = existing.is_public_vechsl;
  if (hasPublicVechsl) {
    isPublicVechsl = body.is_public_vechsl ? 1 : 0;
  } else if (hasStatus && status === 'vechsl' && existing.status !== 'vechsl') {
    isPublicVechsl = 1;
  }

  const hasPublicWishlist = body.is_public_wishlist !== undefined && (!partial || (body.is_public_wishlist !== null && body.is_public_wishlist !== ''));
  const isPublicWishlist = hasPublicWishlist
    ? (body.is_public_wishlist ? 1 : 0)
    : existing.is_public_wishlist;

  const language = body.language !== undefined
    ? (toNullableText(body.language) || (partial ? existing.language : 'SK'))
    : existing.language;

  await env.DB.prepare(
    `UPDATE copies SET
      status = ?, edition_label = ?, language = ?, binding = ?, condition = ?,
      source = ?, price_eur = ?, location = ?, lent_to = ?, isbn = ?,
      is_public_vechsl = ?, is_public_wishlist = ?, public_note = ?, private_note = ?,
      updated_at = datetime('now')
     WHERE id = ?`
  ).bind(
    status,
    pickText(body.edition_label, existing.edition_label, partial),
    language,
    pickText(body.binding, existing.binding, partial),
    pickText(body.condition, existing.condition, partial),
    pickText(body.source, existing.source, partial),
    pickNumber(body.price_eur, existing.price_eur, partial),
    pickText(body.location, existing.location, partial),
    pickText(body.lent_to, existing.lent_to, partial),
    pickText(body.isbn, existing.isbn, partial),
    isPublicVechsl,
    isPublicWishlist,
    pickText(body.public_note, existing.public_note, partial),
    pickText(body.private_note, existing.private_note, partial),
    id
  ).run();

  let coverResult = { updated: false, cover_r2_key: existing.cover_r2_key || null };
  const coverUrl = toNullableText(body.cover_url);
  if (coverUrl) {
    coverResult = await applyCopyCoverFromUrl(existing, coverUrl, env, {
      replace: body.replace_cover === true,
    });
  }

  const copy = await env.DB.prepare('SELECT * FROM copies WHERE id = ?').bind(id).first();
  return json({
    copy,
    cover_updated: coverResult.updated,
    cover_r2_key: copy?.cover_r2_key || null,
  });
}

export async function handleDeleteCopy(id, env) {
  const existing = await env.DB.prepare('SELECT id, cover_r2_key FROM copies WHERE id = ?').bind(id).first();
  if (!existing) return err('Exemplár neexistuje.', 404);

  await env.DB.prepare('DELETE FROM copies WHERE id = ?').bind(id).run();
  if (existing.cover_r2_key) {
    await deleteCoverIfUnused(existing.cover_r2_key, env);
  }
  return json({ deleted: true, id });
}

export async function handleUpdateReading(workId, reader, request, env) {
  const r = String(reader || '').toUpperCase();
  if (!VALID_READERS.includes(r)) return err('Neplatný čitateľ (M, L, B, T).');

  const work = await env.DB.prepare('SELECT id FROM works WHERE id = ?').bind(workId).first();
  if (!work) return err('Dielo neexistuje.', 404);

  const body = await parseJsonBody(request);
  if (!body) return err('Neplatný JSON.');

  const existing = await env.DB.prepare(
    'SELECT * FROM reading_progress WHERE work_id = ? AND reader = ?'
  ).bind(workId, r).first();

  const state = body.state !== undefined ? body.state : (existing?.state || 'unread');
  if (!VALID_READING_STATES.includes(state)) return err('Neplatný stav čítania.');

  const isFavorite = body.is_favorite !== undefined
    ? (body.is_favorite ? 1 : 0)
    : (existing?.is_favorite || 0);
  const note = body.note !== undefined ? toNullableText(body.note) : (existing?.note || null);

  await env.DB.prepare(
    `INSERT INTO reading_progress (work_id, reader, state, is_favorite, note, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(work_id, reader) DO UPDATE SET
       state = excluded.state,
       is_favorite = excluded.is_favorite,
       note = excluded.note,
       updated_at = datetime('now')`
  ).bind(workId, r, state, isFavorite, note).run();

  const progress = await env.DB.prepare(
    'SELECT * FROM reading_progress WHERE work_id = ? AND reader = ?'
  ).bind(workId, r).first();

  return json({ reading: progress });
}
