function normalizeText(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanIsbn(raw) {
  return String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

function extractIsbnFromRaw(raw) {
  const str = String(raw || '');
  const m = str.match(/(?:97[89][\d\s-]{10,16}|[\d\s-]{9,13}[\dXx])/);
  const cleaned = cleanIsbn(m ? m[0] : str);
  return cleaned.length === 10 || cleaned.length === 13 ? cleaned : null;
}

function extractYear(dateStr) {
  const m = String(dateStr || '').match(/(1[5-9]\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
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

function mapVuFindLanguage(raw) {
  const norm = normalizeText(raw);
  if (!norm) return null;
  if (norm === 'sk' || norm === 'slo' || norm === 'slk' || norm.startsWith('slovak') || norm.startsWith('slovens')) return 'SK';
  if (norm === 'cs' || norm === 'ces' || norm === 'cze' || norm.startsWith('czech') || norm.startsWith('cesk')) return 'CZ';
  if (norm === 'en' || norm === 'eng' || norm.startsWith('english') || norm.startsWith('anglic')) return 'EN';
  return 'OTHER';
}

function scoreRecord(rec, { authorSurname, language, editionYear, editionTokens }) {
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

async function queryKnihovnyTitle(queryTitle, { author, language, edition_label }) {
  const params = new URLSearchParams({
    lookfor: queryTitle,
    type: 'Title',
    limit: '10',
  });
  for (const f of ['id', 'title', 'isbns', 'authors', 'languages', 'publicationDates', 'publishers']) {
    params.append('field[]', f);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://www.knihovny.cz/api/v1/search?${params}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const records = Array.isArray(data?.records) ? data.records : [];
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
        const score = scoreRecord(rec, { authorSurname, language: normLang, editionYear, editionTokens });
        return { isbns, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);

    if (!scored.length) return [];
    const filtered = scored[0].score >= 0 ? scored.filter((r) => r.score >= 0) : scored;

    const unique = [];
    for (const entry of filtered) {
      for (const isbn of entry.isbns) {
        if (!unique.includes(isbn)) unique.push(isbn);
        if (unique.length >= 5) return unique;
      }
    }
    return unique;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function findKnihovnyCandidateIsbns({
  title = '',
  original_title = '',
  author = '',
  language = '',
  edition_label = '',
} = {}) {
  const t = String(title || '').trim();
  const orig = String(original_title || '').trim();
  const isEn = String(language || '').trim().toUpperCase() === 'EN';

  const titles = [];
  if (isEn && orig && orig !== t) {
    titles.push(orig);
    if (t) titles.push(t);
  } else {
    if (t) titles.push(t);
    if (orig && orig !== t) titles.push(orig);
  }

  for (const queryTitle of titles) {
    const isbns = await queryKnihovnyTitle(queryTitle, { author, language, edition_label });
    if (isbns.length) return isbns;
  }
  return [];
}
