import { err, json } from '../utils/normalize.js';
import { searchCoverUrlForWork } from './isbn.js';

const MAX_COVER_BYTES = 2 * 1024 * 1024; // 2 MB

function extFromContentType(ct) {
  const clean = String(ct || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/webp') return 'webp';
  if (clean === 'image/png') return 'png';
  if (clean === 'image/gif') return 'gif';
  if (clean === 'image/avif') return 'avif';
  return 'jpg';
}

function contentTypeFromKey(key) {
  const lower = String(key || '').toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/jpeg';
}

function buildCoverKey(workId, ext, replace = false) {
  if (replace) {
    return `work-${workId}-${Date.now().toString(36)}.${ext}`;
  }
  return `work-${workId}.${ext}`;
}

export async function handleGetCover(key, env) {
  if (!key || key.includes('..') || key.startsWith('/')) {
    return err('Neplatný kľúč.', 400);
  }
  const obj = await env.COVERS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  if (!headers.get('content-type')) {
    headers.set('content-type', contentTypeFromKey(key));
  }
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  return new Response(obj.body, { headers });
}

export async function saveCoverFromUrl(workId, coverUrl, env, { replace = false } = {}) {
  if (!coverUrl) return null;
  let parsed;
  try {
    parsed = new URL(String(coverUrl).trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  try {
    const res = await fetch(parsed.toString(), {
      redirect: 'follow',
      headers: { 'user-agent': 'Kniznica/1.0 (kniznica.olexicak.link)' },
    });
    if (!res.ok) return null;

    const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('image/')) return null;

    const buf = await res.arrayBuffer();
    if (buf.byteLength < 200 || buf.byteLength > MAX_COVER_BYTES) return null;

    const ext = extFromContentType(ct);
    const key = buildCoverKey(workId, ext, replace);

    await env.COVERS.put(key, buf, {
      httpMetadata: { contentType: ct },
    });

    return key;
  } catch (e) {
    console.error('saveCoverFromUrl error:', e);
    return null;
  }
}

export async function handleAutoCover(workId, env) {
  const work = await env.DB.prepare('SELECT * FROM works WHERE id = ?').bind(workId).first();
  if (!work) return err('Dielo neexistuje.', 404);

  const copiesRes = await env.DB.prepare(
    'SELECT isbn FROM copies WHERE work_id = ? AND isbn IS NOT NULL AND TRIM(isbn) != ""'
  ).bind(workId).all();
  const isbns = (copiesRes.results || []).map((r) => r.isbn);

  const coverUrl = await searchCoverUrlForWork(work, isbns);
  if (!coverUrl) {
    return json({ found: false, cover_r2_key: work.cover_r2_key, message: 'Obálka sa nenašla.' });
  }

  const newKey = await saveCoverFromUrl(workId, coverUrl, env, { replace: Boolean(work.cover_r2_key) });
  if (!newKey) {
    return json({ found: false, cover_r2_key: work.cover_r2_key, message: 'Obálku sa nepodarilo stiahnuť.' });
  }

  if (work.cover_r2_key && work.cover_r2_key !== newKey) {
    await env.COVERS.delete(work.cover_r2_key).catch(() => {});
  }

  await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?').bind(newKey, workId).run();
  return json({ found: true, cover_r2_key: newKey, url: `/assets/covers/${newKey}` });
}

export async function handleUploadWorkCover(workId, request, env) {
  const work = await env.DB.prepare('SELECT id, cover_r2_key FROM works WHERE id = ?').bind(workId).first();
  if (!work) return err('Dielo neexistuje.', 404);

  const reqCt = (request.headers.get('content-type') || '').toLowerCase();
  let contentType = 'image/jpeg';
  let buf;

  if (reqCt.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('file') || form.get('cover');
    if (!file || typeof file === 'string') {
      return err('Chýba súbor obrázka.', 400);
    }
    contentType = (file.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
    buf = await file.arrayBuffer();
  } else {
    contentType = reqCt.split(';')[0].trim().toLowerCase() || 'image/jpeg';
    buf = await request.arrayBuffer();
  }

  if (!contentType.startsWith('image/')) {
    return err('Podporované sú iba obrázky (JPEG, PNG, WebP).', 400);
  }
  if (!buf || buf.byteLength === 0) {
    return err('Prázdny súbor.', 400);
  }
  if (buf.byteLength > MAX_COVER_BYTES) {
    return err('Obrázok je príliš veľký (max 2 MB).', 413);
  }

  const ext = extFromContentType(contentType);
  const newKey = buildCoverKey(workId, ext, Boolean(work.cover_r2_key));

  await env.COVERS.put(newKey, buf, {
    httpMetadata: { contentType },
  });

  if (work.cover_r2_key && work.cover_r2_key !== newKey) {
    await env.COVERS.delete(work.cover_r2_key).catch(() => {});
  }

  await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?').bind(newKey, workId).run();
  return json({ cover_r2_key: newKey, url: `/assets/covers/${newKey}` }, 201);
}

export async function handleDeleteWorkCover(workId, env) {
  const work = await env.DB.prepare('SELECT id, cover_r2_key FROM works WHERE id = ?').bind(workId).first();
  if (!work) return err('Dielo neexistuje.', 404);

  if (work.cover_r2_key) {
    await env.COVERS.delete(work.cover_r2_key).catch(() => {});
  }

  await env.DB.prepare('UPDATE works SET cover_r2_key = NULL WHERE id = ?').bind(workId).run();
  return json({ deleted: true, work_id: workId });
}
