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
import { saveCoverFromUrl } from './covers.js';

export async function handleCreateCopy(request, env) {
  const body = await parseJsonBody(request);
  if (!body || !body.work_id) return err('work_id je povinné.');

  const work = await env.DB.prepare('SELECT id, cover_r2_key FROM works WHERE id = ?').bind(Number(body.work_id)).first();
  if (!work) return err('Cieľové dielo neexistuje.', 404);

  const status = VALID_STATUSES.includes(body.status) ? body.status : 'owned';
  const isPublicVechsl = body.is_public_vechsl !== undefined
    ? (body.is_public_vechsl ? 1 : 0)
    : (status === 'vechsl' ? 1 : 0);
  const isPublicWishlist = body.is_public_wishlist ? 1 : 0;

  const res = await env.DB.prepare(
    `INSERT INTO copies (
      work_id, status, edition_label, language, binding, condition,
      source, price_eur, location, lent_to, isbn,
      is_public_vechsl, is_public_wishlist, public_note, private_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
    isPublicVechsl,
    isPublicWishlist,
    toNullableText(body.public_note),
    toNullableText(body.private_note)
  ).run();

  if (!work.cover_r2_key && toNullableText(body.cover_url)) {
    const savedKey = await saveCoverFromUrl(work.id, body.cover_url, env);
    if (savedKey) {
      await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?').bind(savedKey, work.id).run();
    }
  }

  const copy = await env.DB.prepare('SELECT * FROM copies WHERE id = ?').bind(res.meta.last_row_id).first();
  return json({ copy }, 201);
}

export async function handleUpdateCopy(id, request, env) {
  const existing = await env.DB.prepare('SELECT * FROM copies WHERE id = ?').bind(id).first();
  if (!existing) return err('Exemplár neexistuje.', 404);

  const body = await parseJsonBody(request);
  if (!body) return err('Neplatný JSON.');

  const status = body.status !== undefined ? body.status : existing.status;
  if (!VALID_STATUSES.includes(status)) {
    return err(`Neplatný status: ${status}`);
  }

  let isPublicVechsl = existing.is_public_vechsl;
  if (body.is_public_vechsl !== undefined) {
    isPublicVechsl = body.is_public_vechsl ? 1 : 0;
  } else if (body.status === 'vechsl' && existing.status !== 'vechsl') {
    isPublicVechsl = 1;
  }

  const isPublicWishlist = body.is_public_wishlist !== undefined
    ? (body.is_public_wishlist ? 1 : 0)
    : existing.is_public_wishlist;

  await env.DB.prepare(
    `UPDATE copies SET
      status = ?, edition_label = ?, language = ?, binding = ?, condition = ?,
      source = ?, price_eur = ?, location = ?, lent_to = ?, isbn = ?,
      is_public_vechsl = ?, is_public_wishlist = ?, public_note = ?, private_note = ?,
      updated_at = datetime('now')
     WHERE id = ?`
  ).bind(
    status,
    body.edition_label !== undefined ? toNullableText(body.edition_label) : existing.edition_label,
    body.language !== undefined ? (toNullableText(body.language) || 'SK') : existing.language,
    body.binding !== undefined ? toNullableText(body.binding) : existing.binding,
    body.condition !== undefined ? toNullableText(body.condition) : existing.condition,
    body.source !== undefined ? toNullableText(body.source) : existing.source,
    body.price_eur !== undefined ? toNullableNumber(body.price_eur) : existing.price_eur,
    body.location !== undefined ? toNullableText(body.location) : existing.location,
    body.lent_to !== undefined ? toNullableText(body.lent_to) : existing.lent_to,
    body.isbn !== undefined ? toNullableText(body.isbn) : existing.isbn,
    isPublicVechsl,
    isPublicWishlist,
    body.public_note !== undefined ? toNullableText(body.public_note) : existing.public_note,
    body.private_note !== undefined ? toNullableText(body.private_note) : existing.private_note,
    id
  ).run();

  const copy = await env.DB.prepare('SELECT * FROM copies WHERE id = ?').bind(id).first();
  return json({ copy });
}

export async function handleDeleteCopy(id, env) {
  const res = await env.DB.prepare('DELETE FROM copies WHERE id = ?').bind(id).run();
  if (!res.meta.changes) return err('Exemplár neexistuje.', 404);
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
