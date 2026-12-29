import { err, json } from '../utils/normalize.js';

export function cleanIsbn(raw) {
  return String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

export function mapLanguageCode(raw) {
  if (!raw) return null;
  const code = String(raw).toLowerCase().replace(/^\/languages\//, '').slice(0, 3);
  if (code === 'sk' || code === 'slo' || code === 'slk') return 'SK';
  if (code === 'cs' || code === 'ces' || code === 'cze') return 'CZ';
  if (code === 'en' || code === 'eng') return 'EN';
  return 'OTHER';
}

function extractYear(dateStr) {
  const m = String(dateStr || '').match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

export function pickGoogleCoverUrl(imageLinks) {
  if (!imageLinks || typeof imageLinks !== 'object') return null;
  const raw = imageLinks.medium || imageLinks.small || imageLinks.thumbnail || imageLinks.smallThumbnail;
  if (!raw) return null;
  return String(raw)
    .replace(/^http:\/\//i, 'https://')
    .replace(/&edge=curl/gi, '');
}

async function fetchJsonSafe(url, extraHeaders = {}) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        'user-agent': 'Kniznica/1.0 (kniznica.olexicak.link)',
        ...extraHeaders,
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function toHttpsUrl(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return trimmed.replace(/^http:\/\//i, 'https://');
}

export async function fetchObalkyKnihByIsbn(rawIsbn) {
  const isbn = cleanIsbn(rawIsbn);
  if (isbn.length !== 10 && isbn.length !== 13) return null;

  const url = `https://cache.obalkyknih.cz/api/books?multi=${encodeURIComponent(JSON.stringify([{ isbn }]))}`;
  const data = await fetchJsonSafe(url, {
    referer: 'https://kniznica.olexicak.link/',
  });
  if (!Array.isArray(data) || !data.length) return null;

  const item = data[0];
  if (!item || typeof item !== 'object') return null;

  const cover_url = toHttpsUrl(
    item.cover_medium_url ||
      item.cover_preview510_url ||
      item.cover_thumbnail_url ||
      item.cover_icon_url ||
      null
  );
  const title = item.bib_title ? String(item.bib_title).trim() : null;
  const author = item.bib_author ? String(item.bib_author).trim() : null;

  if (!cover_url && !title && !author) return null;
  return { cover_url, title, author };
}

async function openLibraryCoverExists(url) {
  try {
    const checkUrl = url.includes('?') ? `${url}&default=false` : `${url}?default=false`;
    const res = await fetch(checkUrl, { method: 'HEAD', redirect: 'follow' });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    return ct.startsWith('image/');
  } catch {
    return false;
  }
}

export async function lookupByIsbn(rawIsbn) {
  const isbn = cleanIsbn(rawIsbn);
  if (isbn.length !== 10 && isbn.length !== 13) {
    return { found: false, isbn };
  }

  let result = {
    found: false,
    isbn,
    title: null,
    author: null,
    language: null,
    published_year: null,
    edition_label: null,
    cover_url: null,
  };

  // 1. Google Books
  const gbData = await fetchJsonSafe(
    `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(isbn)}&maxResults=3`
  );
  const gbVol = gbData?.items?.[0]?.volumeInfo;
  if (gbVol) {
    const year = extractYear(gbVol.publishedDate);
    const publisher = gbVol.publisher ? String(gbVol.publisher).trim() : null;
    result = {
      found: true,
      isbn,
      title: gbVol.title ? String(gbVol.title).trim() : null,
      author: Array.isArray(gbVol.authors) && gbVol.authors.length ? gbVol.authors.join(', ') : null,
      language: mapLanguageCode(gbVol.language),
      published_year: year,
      edition_label: [publisher, year].filter(Boolean).join(' ') || null,
      cover_url: pickGoogleCoverUrl(gbVol.imageLinks),
    };
  }

  // 2. Fallback OpenLibrary (ak nenašiel knihu alebo chýba obálka)
  if (!result.found) {
    const olData = await fetchJsonSafe(`https://openlibrary.org/isbn/${encodeURIComponent(isbn)}.json`);
    if (olData && olData.title) {
      let author = null;
      if (Array.isArray(olData.authors) && olData.authors[0]?.key) {
        const aData = await fetchJsonSafe(`https://openlibrary.org${olData.authors[0].key}.json`);
        if (aData?.name) author = String(aData.name).trim();
      }
      const year = extractYear(olData.publish_date);
      const publisher = Array.isArray(olData.publishers) && olData.publishers[0]
        ? String(olData.publishers[0]).trim()
        : null;
      result = {
        found: true,
        isbn,
        title: String(olData.title).trim(),
        author,
        language: mapLanguageCode(olData.languages?.[0]?.key),
        published_year: year,
        edition_label: [publisher, year].filter(Boolean).join(' ') || null,
        cover_url: null,
      };
    }
  }

  // OpenLibrary cover fallback
  if (!result.cover_url) {
    const olCover = `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-M.jpg`;
    if (await openLibraryCoverExists(olCover)) {
      result.cover_url = olCover;
      result.found = true;
    }
  }

  // 3. Fallback ObalkyKnih.cz (SK/CZ knihy — metadáta alebo iba obálka)
  if (!result.found || !result.cover_url) {
    const ok = await fetchObalkyKnihByIsbn(isbn);
    if (ok) {
      if (!result.found) {
        result.found = true;
        result.title = ok.title;
        result.author = ok.author;
        result.cover_url = ok.cover_url;
      } else if (!result.cover_url && ok.cover_url) {
        result.cover_url = ok.cover_url;
      }
    }
  }

  return result;
}

async function searchGoogleBooksCover(title, author) {
  if (!title) return null;
  const parts = [`intitle:${title}`];
  if (author) parts.push(`inauthor:${author}`);
  const q = encodeURIComponent(parts.join(' '));
  const data = await fetchJsonSafe(`https://www.googleapis.com/books/v1/volumes?q=${q}&maxResults=5`);
  for (const item of data?.items || []) {
    const url = pickGoogleCoverUrl(item?.volumeInfo?.imageLinks);
    if (url) return url;
  }

  // Voľnejšie vyhľadávanie bez operátorov ak presné nenašlo obálku
  const looseQ = encodeURIComponent([title, author].filter(Boolean).join(' '));
  const looseData = await fetchJsonSafe(`https://www.googleapis.com/books/v1/volumes?q=${looseQ}&maxResults=5`);
  for (const item of looseData?.items || []) {
    const url = pickGoogleCoverUrl(item?.volumeInfo?.imageLinks);
    if (url) return url;
  }
  return null;
}

async function searchOpenLibraryCover(title, author) {
  if (!title) return null;
  const qs = new URLSearchParams({ title, limit: '5' });
  if (author) qs.set('author', author);
  const data = await fetchJsonSafe(`https://openlibrary.org/search.json?${qs}`);
  for (const doc of data?.docs || []) {
    if (doc?.cover_i) {
      return `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`;
    }
  }
  return null;
}

export async function searchCoverUrlForWork(work, isbns = []) {
  // 1. Najprv ISBN z exemplárov
  for (const raw of isbns) {
    const cleaned = cleanIsbn(raw);
    if (!cleaned) continue;
    const res = await lookupByIsbn(cleaned);
    if (res.cover_url) return res.cover_url;
  }

  // 2. Google Books podľa title + author
  const byTitle = await searchGoogleBooksCover(work.title, work.author);
  if (byTitle) return byTitle;

  // 3. Google Books podľa original_title + author
  if (work.original_title && work.original_title.trim() !== work.title.trim()) {
    const byOrig = await searchGoogleBooksCover(work.original_title, work.author);
    if (byOrig) return byOrig;
  }

  // 4. Fallback OpenLibrary
  const olByTitle = await searchOpenLibraryCover(work.title, work.author);
  if (olByTitle) return olByTitle;

  if (work.original_title && work.original_title.trim() !== work.title.trim()) {
    const olByOrig = await searchOpenLibraryCover(work.original_title, work.author);
    if (olByOrig) return olByOrig;
  }

  return null;
}

export async function handleLookupIsbn(rawIsbn) {
  const cleaned = cleanIsbn(rawIsbn);
  if (cleaned.length !== 10 && cleaned.length !== 13) {
    return err('Neplatné ISBN (očakávam 10 alebo 13 znakov).', 400);
  }
  const data = await lookupByIsbn(cleaned);
  return json(data);
}
