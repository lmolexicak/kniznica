export const VALID_STATUSES = ['wishlist', 'ordered', 'owned', 'upgrade', 'vechsl', 'lent'];
export const VALID_READERS = ['M', 'L', 'B', 'T'];
export const VALID_READING_STATES = ['unread', 'reading', 'read'];

/**
 * Odstráni diakritiku (NFD), zmení na malé písmená, nahradí interpunkciu
 * medzerou a zredukuje viacnásobné medzery.
 */
export function normalizeText(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildNormalizedKey(title, _author = '') {
  return normalizeText(title);
}

export function normalizeOwnerTags(tags, fallback = 'M') {
  if (!tags) return fallback;
  const list = Array.isArray(tags) ? tags : String(tags).split(',');
  const cleaned = [...new Set(
    list.map((t) => String(t).trim().toUpperCase()).filter((t) => VALID_READERS.includes(t))
  )];
  return cleaned.length ? cleaned.join(',') : fallback;
}

export function ownerTagMatches(ownerTags, owner) {
  if (!owner) return true;
  const target = String(owner).trim().toUpperCase();
  if (!VALID_READERS.includes(target)) return true;
  const list = String(ownerTags || '').split(',').map((t) => t.trim().toUpperCase());
  return list.includes(target);
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

export function err(message, status = 400) {
  return json({ error: message }, status);
}

export async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function toNullableText(val) {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s === '' ? null : s;
}

export function toNullableNumber(val) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}
