import { err, json } from '../utils/normalize.js';

export async function handleGetCover(key, env) {
  if (!key || key.includes('..')) return err('Neplatný kľúč.', 400);
  const obj = await env.COVERS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'public, max-age=86400');
  return new Response(obj.body, { headers });
}

export async function handleUploadCover(request, env) {
  const contentType = request.headers.get('content-type') || 'image/jpeg';
  if (!contentType.startsWith('image/')) {
    return err('Podporované sú iba obrázky.');
  }
  const ext = contentType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'jpg';
  const key = `covers/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;

  await env.COVERS.put(key, request.body, {
    httpMetadata: { contentType },
  });

  return json({ key, url: `/api/covers/${key}` }, 201);
}
