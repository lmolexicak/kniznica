import { err, json, parseJsonBody } from '../utils/normalize.js';
import { APP_REFERER, EXTERNAL_USER_AGENT, cleanIsbn, searchCoverUrlForWork } from './isbn.js';

async function readCandidateIsbns(request) {
  if (!request) return [];
  const body = await parseJsonBody(request);
  if (!Array.isArray(body?.candidate_isbns)) return [];
  const unique = [];
  for (const raw of body.candidate_isbns) {
    const cleaned = cleanIsbn(raw);
    if ((cleaned.length === 10 || cleaned.length === 13) && !unique.includes(cleaned)) {
      unique.push(cleaned);
      if (unique.length >= 5) break;
    }
  }
  return unique;
}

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

function buildWorkCoverKey(workId, ext) {
  return `work-${workId}-${Date.now()}.${ext}`;
}

function buildCopyCoverKey(copyId, ext) {
  return `copy-${copyId}-${Date.now()}.${ext}`;
}

export async function deleteCoverIfUnused(key, env) {
  if (!key) return;
  const [workRef, copyRef] = await Promise.all([
    env.DB.prepare('SELECT 1 AS found FROM works WHERE cover_r2_key = ? LIMIT 1').bind(key).first(),
    env.DB.prepare('SELECT 1 AS found FROM copies WHERE cover_r2_key = ? LIMIT 1').bind(key).first(),
  ]);
  if (!workRef && !copyRef) {
    await env.COVERS.delete(key).catch(() => {});
  }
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

async function fetchCoverImage(coverUrl) {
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
      headers: {
        'User-Agent': EXTERNAL_USER_AGENT,
        Referer: APP_REFERER,
      },
    });
    if (!res.ok) return null;

    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) return null;

    const buf = await res.arrayBuffer();
    if (buf.byteLength < 200 || buf.byteLength > MAX_COVER_BYTES) return null;

    return { buf, contentType, ext: extFromContentType(contentType) };
  } catch (e) {
    console.error('fetchCoverImage error:', e);
    return null;
  }
}

async function parseCoverUpload(request) {
  const reqCt = (request.headers.get('content-type') || '').toLowerCase();
  let contentType = 'image/jpeg';
  let buf;

  if (reqCt.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('file') || form.get('cover');
    if (!file || typeof file === 'string') {
      return { error: err('Chýba súbor obrázka.', 400) };
    }
    contentType = (file.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
    buf = await file.arrayBuffer();
  } else {
    contentType = reqCt.split(';')[0].trim().toLowerCase() || 'image/jpeg';
    buf = await request.arrayBuffer();
  }

  if (!contentType.startsWith('image/')) {
    return { error: err('Podporované sú iba obrázky (JPEG, PNG, WebP).', 400) };
  }
  if (!buf || buf.byteLength === 0) {
    return { error: err('Prázdny súbor.', 400) };
  }
  if (buf.byteLength > MAX_COVER_BYTES) {
    return { error: err('Obrázok je príliš veľký (max 2 MB).', 413) };
  }

  return { buf, contentType, ext: extFromContentType(contentType) };
}

export async function saveCoverFromUrl(workId, coverUrl, env) {
  const img = await fetchCoverImage(coverUrl);
  if (!img) return null;

  const key = buildWorkCoverKey(workId, img.ext);
  await env.COVERS.put(key, img.buf, {
    httpMetadata: { contentType: img.contentType },
  });
  return key;
}

export async function saveCopyCoverFromUrl(copyId, coverUrl, env) {
  const img = await fetchCoverImage(coverUrl);
  if (!img) return null;

  const key = buildCopyCoverKey(copyId, img.ext);
  await env.COVERS.put(key, img.buf, {
    httpMetadata: { contentType: img.contentType },
  });
  return key;
}

export async function applyCoverFromUrl(work, coverUrl, env, { replace = false } = {}) {
  if (!work || !coverUrl) {
    return { updated: false, cover_r2_key: work?.cover_r2_key || null };
  }
  if (!replace && work.cover_r2_key) {
    return { updated: false, cover_r2_key: work.cover_r2_key };
  }

  const newKey = await saveCoverFromUrl(work.id, coverUrl, env);
  if (!newKey) {
    return { updated: false, cover_r2_key: work.cover_r2_key || null };
  }

  await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?').bind(newKey, work.id).run();

  if (work.cover_r2_key && work.cover_r2_key !== newKey) {
    await deleteCoverIfUnused(work.cover_r2_key, env);
  }

  return { updated: true, cover_r2_key: newKey };
}

export async function applyCopyCoverFromUrl(copy, coverUrl, env, { replace = false } = {}) {
  if (!copy || !coverUrl) {
    return { updated: false, cover_r2_key: copy?.cover_r2_key || null };
  }
  if (!replace && copy.cover_r2_key) {
    return { updated: false, cover_r2_key: copy.cover_r2_key };
  }

  const newKey = await saveCopyCoverFromUrl(copy.id, coverUrl, env);
  if (!newKey) {
    return { updated: false, cover_r2_key: copy.cover_r2_key || null };
  }

  await env.DB.prepare(
    "UPDATE copies SET cover_r2_key = ?, updated_at = datetime('now') WHERE id = ?"
  ).bind(newKey, copy.id).run();

  if (copy.cover_r2_key && copy.cover_r2_key !== newKey) {
    await deleteCoverIfUnused(copy.cover_r2_key, env);
  }

  return { updated: true, cover_r2_key: newKey };
}

export async function handleAutoCover(workId, env, request = null) {
  const work = await env.DB.prepare('SELECT * FROM works WHERE id = ?').bind(workId).first();
  if (!work) return err('Dielo neexistuje.', 404);

  const debug = request ? new URL(request.url).searchParams.get('debug') === '1' : false;
  const candidateIsbns = await readCandidateIsbns(request);

  const copiesRes = await env.DB.prepare(
    'SELECT isbn, language, edition_label FROM copies WHERE work_id = ? ORDER BY id ASC'
  ).bind(workId).all();
  const copyRows = copiesRes.results || [];
  const dbIsbns = copyRows.map((r) => cleanIsbn(r.isbn)).filter((v) => v.length === 10 || v.length === 13);
  const isbns = [...new Set([...dbIsbns, ...candidateIsbns])];
  const firstCopy = copyRows[0] || {};
  const debugOut = debug ? { candidateIsbns } : null;

  const coverUrl = await searchCoverUrlForWork(
    work,
    isbns,
    {
      language: firstCopy.language || null,
      edition_label: firstCopy.edition_label || null,
    },
    debugOut
  );
  if (!coverUrl) {
    const body = { found: false, cover_r2_key: work.cover_r2_key, message: 'Obálka sa nenašla.' };
    if (debug) body.debug = debugOut;
    return json(body);
  }

  const applied = await applyCoverFromUrl(work, coverUrl, env, { replace: true });
  if (!applied.updated) {
    const body = { found: false, cover_r2_key: work.cover_r2_key, message: 'Obálku sa nepodarilo stiahnuť.' };
    if (debug) body.debug = { ...debugOut, coverUrl };
    return json(body);
  }

  const body = { found: true, cover_r2_key: applied.cover_r2_key, url: `/assets/covers/${applied.cover_r2_key}` };
  if (debug) body.debug = { ...debugOut, coverUrl };
  return json(body);
}

export async function handleUploadWorkCover(workId, request, env) {
  const work = await env.DB.prepare('SELECT id, cover_r2_key FROM works WHERE id = ?').bind(workId).first();
  if (!work) return err('Dielo neexistuje.', 404);

  const parsed = await parseCoverUpload(request);
  if (parsed.error) return parsed.error;

  const newKey = buildWorkCoverKey(workId, parsed.ext);
  await env.COVERS.put(newKey, parsed.buf, {
    httpMetadata: { contentType: parsed.contentType },
  });

  await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?').bind(newKey, workId).run();

  if (work.cover_r2_key && work.cover_r2_key !== newKey) {
    await deleteCoverIfUnused(work.cover_r2_key, env);
  }

  return json({ cover_r2_key: newKey, url: `/assets/covers/${newKey}` }, 201);
}

export async function handleDeleteWorkCover(workId, env) {
  const work = await env.DB.prepare('SELECT id, cover_r2_key FROM works WHERE id = ?').bind(workId).first();
  if (!work) return err('Dielo neexistuje.', 404);

  await env.DB.prepare('UPDATE works SET cover_r2_key = NULL WHERE id = ?').bind(workId).run();
  if (work.cover_r2_key) {
    await deleteCoverIfUnused(work.cover_r2_key, env);
  }

  return json({ deleted: true, work_id: workId });
}

export async function handleSetWorkCoverFromCopy(workId, copyId, env) {
  const [work, copy] = await Promise.all([
    env.DB.prepare('SELECT id, cover_r2_key FROM works WHERE id = ?').bind(workId).first(),
    env.DB.prepare('SELECT id, work_id, cover_r2_key FROM copies WHERE id = ? AND work_id = ?').bind(copyId, workId).first(),
  ]);
  if (!work) return err('Dielo neexistuje.', 404);
  if (!copy) return err('Exemplár neexistuje.', 404);
  if (!copy.cover_r2_key) return err('Exemplár nemá priradenú obálku.', 400);

  await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?')
    .bind(copy.cover_r2_key, workId)
    .run();

  if (work.cover_r2_key && work.cover_r2_key !== copy.cover_r2_key) {
    await deleteCoverIfUnused(work.cover_r2_key, env);
  }

  return json({
    work_id: workId,
    copy_id: copyId,
    cover_r2_key: copy.cover_r2_key,
    url: `/assets/covers/${copy.cover_r2_key}`,
  });
}

export async function handleAutoCopyCover(copyId, env, request = null) {
  const row = await env.DB.prepare(
    `SELECT c.id, c.work_id, c.isbn, c.language, c.edition_label, c.cover_r2_key,
            w.title, w.original_title, w.author, w.cover_r2_key AS work_cover_r2_key
     FROM copies c
     JOIN works w ON w.id = c.work_id
     WHERE c.id = ?`
  ).bind(copyId).first();
  if (!row) return err('Exemplár neexistuje.', 404);

  const candidateIsbns = await readCandidateIsbns(request);
  const dbIsbns = row.isbn && String(row.isbn).trim() ? [cleanIsbn(row.isbn)] : [];
  const isbns = [...new Set([...dbIsbns, ...candidateIsbns])].filter((v) => v.length === 10 || v.length === 13);
  const coverUrl = await searchCoverUrlForWork(
    { title: row.title, original_title: row.original_title, author: row.author },
    isbns,
    { language: row.language || null, edition_label: row.edition_label || null }
  );
  if (!coverUrl) {
    return json({
      found: false,
      copy_id: copyId,
      cover_r2_key: row.cover_r2_key,
      message: 'Obálka sa nenašla.',
    });
  }

  const applied = await applyCopyCoverFromUrl(
    { id: row.id, cover_r2_key: row.cover_r2_key },
    coverUrl,
    env,
    { replace: true }
  );
  if (!applied.updated) {
    return json({
      found: false,
      copy_id: copyId,
      cover_r2_key: row.cover_r2_key,
      message: 'Obálku sa nepodarilo stiahnuť.',
    });
  }

  if (!row.work_cover_r2_key) {
    await env.DB.prepare('UPDATE works SET cover_r2_key = ? WHERE id = ?')
      .bind(applied.cover_r2_key, row.work_id)
      .run();
  }

  return json({
    found: true,
    copy_id: copyId,
    cover_r2_key: applied.cover_r2_key,
    url: `/assets/covers/${applied.cover_r2_key}`,
  });
}

export async function handleUploadCopyCover(copyId, request, env) {
  const copy = await env.DB.prepare('SELECT id, cover_r2_key FROM copies WHERE id = ?').bind(copyId).first();
  if (!copy) return err('Exemplár neexistuje.', 404);

  const parsed = await parseCoverUpload(request);
  if (parsed.error) return parsed.error;

  const newKey = buildCopyCoverKey(copyId, parsed.ext);
  await env.COVERS.put(newKey, parsed.buf, {
    httpMetadata: { contentType: parsed.contentType },
  });

  await env.DB.prepare(
    "UPDATE copies SET cover_r2_key = ?, updated_at = datetime('now') WHERE id = ?"
  ).bind(newKey, copyId).run();

  if (copy.cover_r2_key && copy.cover_r2_key !== newKey) {
    await deleteCoverIfUnused(copy.cover_r2_key, env);
  }

  return json({ copy_id: copyId, cover_r2_key: newKey, url: `/assets/covers/${newKey}` }, 201);
}

export async function handleDeleteCopyCover(copyId, env) {
  const copy = await env.DB.prepare('SELECT id, cover_r2_key FROM copies WHERE id = ?').bind(copyId).first();
  if (!copy) return err('Exemplár neexistuje.', 404);

  await env.DB.prepare(
    "UPDATE copies SET cover_r2_key = NULL, updated_at = datetime('now') WHERE id = ?"
  ).bind(copyId).run();

  if (copy.cover_r2_key) {
    await deleteCoverIfUnused(copy.cover_r2_key, env);
  }

  return json({ deleted: true, copy_id: copyId });
}
