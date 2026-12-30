import { err, json, normalizeText } from '../utils/normalize.js';

export const EXTERNAL_USER_AGENT = 'KniznicaApp/1.0 (+https://kniznica.olexicak.link)';
export const APP_REFERER = 'https://kniznica.olexicak.link/';

export function cleanIsbn(raw) {
  return String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

export function isbn13ToIsbn10(rawIsbn) {
  const isbn = cleanIsbn(rawIsbn);
  if (isbn.length !== 13 || !isbn.startsWith('978') || !/^\d{13}$/.test(isbn)) {
    return null;
  }
  const core = isbn.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(core[i]) * (10 - i);
  }
  const rem = (11 - (sum % 11)) % 11;
  return core + (rem === 10 ? 'X' : String(rem));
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
  const m = String(dateStr || '').match(/(1[5-9]\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

function toHttpsUrl(raw) {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return trimmed.replace(/^http:\/\//i, 'https://');
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();
}

function formatCitationAuthor(raw) {
  const clean = decodeHtmlEntities(raw)
    .replace(/\s+/g, ' ')
    .replace(/[,;:\s]+$/, '')
    .replace(/(?<!\b\p{L})\.$/u, '')
    .trim();
  if (!clean) return null;
  const m = clean.match(/^([^,]+),\s*(.+)$/);
  if (!m) return clean;
  const surnameRaw = m[1].trim();
  const given = m[2].trim();
  const surname =
    surnameRaw === surnameRaw.toUpperCase() && surnameRaw.length > 1
      ? surnameRaw
          .toLowerCase()
          .replace(/(^|[\s-])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase())
      : surnameRaw;
  return `${given} ${surname}`.trim();
}

export function pickGoogleCoverUrl(imageLinks) {
  if (!imageLinks || typeof imageLinks !== 'object') return null;
  const raw = imageLinks.medium || imageLinks.small || imageLinks.thumbnail || imageLinks.smallThumbnail;
  if (!raw) return null;
  return toHttpsUrl(raw).replace(/&edge=curl/gi, '');
}

async function fetchJsonWithMeta(url, extraHeaders = {}) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': EXTERNAL_USER_AGENT,
        Accept: 'application/json',
        ...extraHeaders,
      },
    });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

async function fetchJsonSafe(url, extraHeaders = {}) {
  const { ok, data } = await fetchJsonWithMeta(url, extraHeaders);
  return ok ? data : null;
}

async function fetchObalkyKnihView(isbn, viewUrlOverride = null) {
  const url = toHttpsUrl(viewUrlOverride) || `https://www.obalkyknih.cz/view?isbn=${encodeURIComponent(isbn)}`;
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': EXTERNAL_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        Referer: APP_REFERER,
      },
    });
    if (!res.ok) return { status: res.status, data: null };
    const html = await res.text();
    if (!html.includes('id="col-cover"') && !html.includes('book title row')) {
      return { status: res.status, data: null };
    }

    const coverBlock = html.match(/id="col-cover"[\s\S]{0,1400}/i)?.[0] || '';
    const coverMatch = coverBlock.match(/https?:\/\/[^"'\s]+\/file\/cover\/\d+\/(?:preview510|medium|thumbnail)/i);
    const cover_url = coverMatch ? toHttpsUrl(coverMatch[0]) : null;

    const h1Raw = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
    const h1Clean = h1Raw ? decodeHtmlEntities(h1Raw.replace(/<[^>]+>/g, '')) : '';
    const title = h1Clean && !/^ISBN\s/i.test(h1Clean) ? h1Clean : null;

    let author = null;
    let published_year = null;
    let edition_label = null;
    const citMatch = html.match(/<b>Citace<\/b>[^<]*<br\s*\/?>\s*([\s\S]*?)<br\s*\/?>/i);
    if (citMatch) {
      const citHtml = citMatch[1];
      const beforeItalic = citHtml.split(/<i\b/i)[0] || '';
      if (beforeItalic && !beforeItalic.includes('<')) {
        author = formatCitationAuthor(beforeItalic);
      }
      const citText = decodeHtmlEntities(citHtml.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      published_year = extractYear(citText);
      const pubMatch = citText.match(/:\s*([^,.:]+?),\s*(1[5-9]\d{2}|20\d{2})\b/);
      if (pubMatch) {
        edition_label = `${pubMatch[1].trim()} ${pubMatch[2]}`;
      }
    }

    if (!cover_url && !title && !author) return { status: res.status, data: null };
    return { status: res.status, data: { cover_url, title, author, published_year, edition_label } };
  } catch {
    return { status: 0, data: null };
  }
}

export async function fetchObalkyKnihByIsbn(rawIsbn, debugOut = null) {
  const isbn = cleanIsbn(rawIsbn);
  if (isbn.length !== 10 && isbn.length !== 13) return null;

  let merged = {
    cover_url: null,
    title: null,
    author: null,
    published_year: null,
    edition_label: null,
  };
  let backlinkUrl = null;

  const apiUrl = `https://cache.obalkyknih.cz/api/books?multi=${encodeURIComponent(JSON.stringify([{ isbn }]))}`;
  const apiRes = await fetchJsonWithMeta(apiUrl, { Referer: APP_REFERER });
  const item = Array.isArray(apiRes.data) && apiRes.data.length ? apiRes.data[0] : null;
  if (item && typeof item === 'object') {
    merged.cover_url = toHttpsUrl(
      item.cover_medium_url ||
        item.cover_preview510_url ||
        item.cover_thumbnail_url ||
        item.cover_icon_url ||
        null
    );
    merged.title = item.bib_title ? String(item.bib_title).trim() : null;
    merged.author = item.bib_author ? String(item.bib_author).trim() : null;
    merged.published_year = extractYear(item.bib_year);
    backlinkUrl = item.backlink_url || null;
  }

  let viewStatus = null;
  if (!merged.cover_url || !merged.title) {
    const viewRes = await fetchObalkyKnihView(isbn, backlinkUrl);
    viewStatus = viewRes.status;
    if (viewRes.data) {
      merged.cover_url = merged.cover_url || viewRes.data.cover_url;
      merged.title = merged.title || viewRes.data.title;
      merged.author = merged.author || viewRes.data.author;
      merged.published_year = merged.published_year || viewRes.data.published_year;
      merged.edition_label = merged.edition_label || viewRes.data.edition_label;
    }
  }

  const found = Boolean(merged.cover_url || merged.title || merged.author);
  if (debugOut) {
    debugOut.status = apiRes.status;
    if (viewStatus !== null) debugOut.view_status = viewStatus;
    debugOut.hits = found ? 1 : 0;
  }

  return found ? merged : null;
}

async function openLibraryCoverExists(url) {
  try {
    const checkUrl = url.includes('?') ? `${url}&default=false` : `${url}?default=false`;
    const res = await fetch(checkUrl, {
      method: 'HEAD',
      redirect: 'follow',
      headers: { 'User-Agent': EXTERNAL_USER_AGENT },
    });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    return ct.startsWith('image/');
  } catch {
    return false;
  }
}

export async function lookupByIsbn(rawIsbn, { debug = false } = {}) {
  const isbn = cleanIsbn(rawIsbn);
  if (isbn.length !== 10 && isbn.length !== 13) {
    return { found: false, isbn };
  }

  const isbn10 = isbn13ToIsbn10(isbn);
  const candidates = isbn10 ? [isbn, isbn10] : [isbn];
  const debugInfo = {
    isbn10,
    google: { status: null, hits: 0 },
    openlibrary: { status: null, hits: 0 },
    obalkyknih: { status: null, hits: 0 },
  };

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

  // 1. Google Books (ISBN-13 -> ISBN-10 fallback)
  for (const code of candidates) {
    const gbRes = await fetchJsonWithMeta(
      `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(code)}&maxResults=3`
    );
    debugInfo.google.status = gbRes.status;
    const gbVol = gbRes.data?.items?.[0]?.volumeInfo;
    if (gbVol) {
      debugInfo.google.hits = gbRes.data.items.length;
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
      break;
    }
    if (gbRes.status === 429) break;
  }

  // 2. OpenLibrary (ISBN-13 -> ISBN-10 fallback)
  if (!result.found) {
    for (const code of candidates) {
      const olRes = await fetchJsonWithMeta(`https://openlibrary.org/isbn/${encodeURIComponent(code)}.json`);
      debugInfo.openlibrary.status = olRes.status;
      const olData = olRes.data;
      if (olData && olData.title) {
        debugInfo.openlibrary.hits = 1;
        let author = null;
        if (Array.isArray(olData.authors) && olData.authors[0]?.key) {
          const aData = await fetchJsonSafe(`https://openlibrary.org${olData.authors[0].key}.json`);
          if (aData?.name) author = String(aData.name).trim();
        }
        const year = extractYear(olData.publish_date);
        const publisher =
          Array.isArray(olData.publishers) && olData.publishers[0]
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
        break;
      }
    }
  }

  // OpenLibrary cover fallback (ISBN-13 -> ISBN-10)
  if (!result.cover_url) {
    for (const code of candidates) {
      const olCover = `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(code)}-M.jpg`;
      if (await openLibraryCoverExists(olCover)) {
        result.cover_url = olCover;
        result.found = true;
        break;
      }
    }
  }

  // 3. ObalkyKnih.cz (SK/CZ knihy — metadáta alebo iba obálka)
  if (!result.found || !result.cover_url || !result.title) {
    for (const code of candidates) {
      const ok = await fetchObalkyKnihByIsbn(code, debugInfo.obalkyknih);
      if (ok) {
        if (!result.cover_url && ok.cover_url) result.cover_url = ok.cover_url;
        if (!result.title && ok.title) result.title = ok.title;
        if (!result.author && ok.author) result.author = ok.author;
        if (!result.published_year && ok.published_year) result.published_year = ok.published_year;
        if (!result.edition_label && ok.edition_label) result.edition_label = ok.edition_label;
        if (result.cover_url || result.title || result.author) {
          result.found = true;
        }
        break;
      }
    }
  }

  if (debug) {
    result.debug = debugInfo;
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

function extractIsbnFromRaw(raw) {
  const str = String(raw || '');
  const m = str.match(/(?:97[89][\d\s-]{10,16}|[\d\s-]{9,13}[\dXx])/);
  const cleaned = cleanIsbn(m ? m[0] : str);
  return cleaned.length === 10 || cleaned.length === 13 ? cleaned : null;
}

function mapVuFindLanguage(raw) {
  const norm = normalizeText(raw);
  if (!norm) return null;
  if (norm === 'sk' || norm === 'slo' || norm === 'slk' || norm.startsWith('slovak') || norm.startsWith('slovens')) return 'SK';
  if (norm === 'cs' || norm === 'ces' || norm === 'cze' || norm.startsWith('czech') || norm.startsWith('cesk')) return 'CZ';
  if (norm === 'en' || norm === 'eng' || norm.startsWith('english') || norm.startsWith('anglic')) return 'EN';
  return 'OTHER';
}

function extractAuthorSurname(author) {
  if (!author) return '';
  const firstAuthor = String(author).split(/[;&]/)[0].trim();
  const base = firstAuthor.includes(',') ? firstAuthor.split(',')[0] : firstAuthor;
  const tokens = normalizeText(base).split(' ').filter((t) => t.length >= 2);
  return tokens.length ? tokens[tokens.length - 1] : '';
}

function surnameMatches(haystack, surname) {
  if (!surname || !haystack) return false;
  if (haystack.includes(surname)) return true;
  if (surname.length >= 6 && surname.endsWith('ova')) {
    return haystack.includes(surname.slice(0, -3));
  }
  return false;
}

function scoreKnihovnyRecord(rec, { authorSurname, language, editionYear, editionTokens }) {
  let score = 0;

  if (authorSurname) {
    const primary = normalizeText(Object.keys(rec.authors?.primary || {}).join(' '));
    const secondary = normalizeText(Object.keys(rec.authors?.secondary || {}).join(' '));
    if (surnameMatches(primary, authorSurname)) score += 10;
    else if (surnameMatches(secondary, authorSurname)) score += 4;
    else score -= 8;
  }

  if (language && Array.isArray(rec.languages) && rec.languages.length) {
    const langs = rec.languages.map(mapVuFindLanguage).filter(Boolean);
    if (langs.includes(language)) score += 5;
    else if (langs.length) score -= 3;
  }

  if (editionYear && Array.isArray(rec.publicationDates)) {
    const years = rec.publicationDates.map(extractYear).filter(Boolean);
    if (years.includes(editionYear)) score += 8;
  }

  if (editionTokens.length) {
    const pubText = normalizeText([...(rec.publishers || []), rec.title || ''].join(' '));
    for (const tok of editionTokens) {
      if (pubText.includes(tok)) score += 6;
    }
  }

  return score;
}

async function queryKnihovnyIsbns(queryTitle, { author = null, language = null, edition_label = null, debugOut = null } = {}) {
  if (!queryTitle || !String(queryTitle).trim()) return [];

  const params = new URLSearchParams({
    lookfor: String(queryTitle).trim(),
    type: 'Title',
    limit: '10',
  });
  for (const f of ['id', 'title', 'isbns', 'authors', 'languages', 'publicationDates', 'publishers']) {
    params.append('field[]', f);
  }

  const res = await fetchJsonWithMeta(`https://www.knihovny.cz/api/v1/search?${params}`);
  const records = Array.isArray(res.data?.records) ? res.data.records : [];
  if (debugOut) {
    debugOut.knihovny_status = res.status;
    debugOut.knihovny_records = records.length;
  }
  if (!records.length) return [];

  const authorSurname = extractAuthorSurname(author);
  const normLang = language ? String(language).trim().toUpperCase() : null;
  const editionYear = extractYear(edition_label);
  const editionTokens = normalizeText(edition_label)
    .split(' ')
    .filter((t) => t.length >= 3 && !/^\d{4}$/.test(t));

  const scored = records
    .map((rec) => {
      const isbns = [...new Set((rec.isbns || []).map(extractIsbnFromRaw).filter(Boolean))];
      if (!isbns.length) return null;
      const score = scoreKnihovnyRecord(rec, { authorSurname, language: normLang, editionYear, editionTokens });
      return { isbns, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) return [];
  const hasGoodMatch = scored[0].score >= 0;
  const filtered = hasGoodMatch ? scored.filter((r) => r.score >= 0) : scored;

  const unique = [];
  for (const entry of filtered) {
    for (const isbn of entry.isbns) {
      if (!unique.includes(isbn)) unique.push(isbn);
      if (unique.length >= 5) return unique;
    }
  }
  if (unique.length < 5) {
    for (const isbn of [...unique]) {
      const isbn10 = isbn13ToIsbn10(isbn);
      if (isbn10 && !unique.includes(isbn10)) unique.push(isbn10);
      if (unique.length >= 5) break;
    }
  }
  return unique;
}

async function fetchFirstObalkyKnihCover(isbns, debugOut = null) {
  if (!Array.isArray(isbns) || !isbns.length) return null;
  const batch = isbns.slice(0, 5);
  if (debugOut) debugOut.knihovny_isbns = batch;

  const apiUrl = `https://cache.obalkyknih.cz/api/books?multi=${encodeURIComponent(
    JSON.stringify(batch.map((isbn) => ({ isbn })))
  )}`;
  const apiRes = await fetchJsonWithMeta(apiUrl, { Referer: APP_REFERER });
  if (debugOut) debugOut.obalky_api_status = apiRes.status;
  if (apiRes.ok && Array.isArray(apiRes.data)) {
    for (const item of apiRes.data) {
      const cover = toHttpsUrl(
        item?.cover_medium_url ||
          item?.cover_preview510_url ||
          item?.cover_thumbnail_url ||
          item?.cover_icon_url ||
          null
      );
      if (cover) return cover;
    }
  }

  for (const isbn of batch) {
    const viewRes = await fetchObalkyKnihView(isbn);
    if (debugOut) debugOut.obalky_view_status = viewRes.status;
    if (viewRes.data?.cover_url) return viewRes.data.cover_url;
  }
  return null;
}

async function searchKnihovnyCover(work, context = {}, debugOut = null) {
  const title = work?.title ? String(work.title).trim() : '';
  const orig = work?.original_title ? String(work.original_title).trim() : '';
  const isEn = String(context.language || '').trim().toUpperCase() === 'EN';

  const titles = [];
  if (isEn && orig && orig !== title) {
    titles.push(orig);
    if (title) titles.push(title);
  } else {
    if (title) titles.push(title);
    if (orig && orig !== title) titles.push(orig);
  }

  for (const queryTitle of titles) {
    const isbns = await queryKnihovnyIsbns(queryTitle, {
      author: work?.author || null,
      language: context.language || null,
      edition_label: context.edition_label || null,
      debugOut,
    });
    if (!isbns.length) continue;
    const coverUrl = await fetchFirstObalkyKnihCover(isbns, debugOut);
    if (coverUrl) return coverUrl;
  }
  return null;
}

export async function searchCoverUrlForWork(work, isbns = [], context = {}, debugOut = null) {
  for (const raw of isbns) {
    const cleaned = cleanIsbn(raw);
    if (!cleaned) continue;
    const res = await lookupByIsbn(cleaned);
    if (res.cover_url) return res.cover_url;
  }

  const knihovnyCover = await searchKnihovnyCover(work, context, debugOut);
  if (knihovnyCover) return knihovnyCover;

  const byTitle = await searchGoogleBooksCover(work.title, work.author);
  if (byTitle) return byTitle;

  if (work.original_title && work.original_title.trim() !== work.title.trim()) {
    const byOrig = await searchGoogleBooksCover(work.original_title, work.author);
    if (byOrig) return byOrig;
  }

  const olByTitle = await searchOpenLibraryCover(work.title, work.author);
  if (olByTitle) return olByTitle;

  if (work.original_title && work.original_title.trim() !== work.title.trim()) {
    const olByOrig = await searchOpenLibraryCover(work.original_title, work.author);
    if (olByOrig) return olByOrig;
  }

  return null;
}

export async function handleLookupIsbn(rawIsbn, { debug = false } = {}) {
  const cleaned = cleanIsbn(rawIsbn);
  if (cleaned.length !== 10 && cleaned.length !== 13) {
    return err('Neplatné ISBN (očakávam 10 alebo 13 znakov).', 400);
  }
  const data = await lookupByIsbn(cleaned, { debug });
  return json(data);
}
