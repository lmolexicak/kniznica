export const OWNERS = ['M', 'L', 'B', 'T'];

export const STATUS_LABELS = {
  owned: 'Doma',
  wishlist: 'Wishlist',
  ordered: 'Na ceste',
  upgrade: 'Na upgrade',
  vechsl: 'Vechsl',
  lent: 'Požičané',
};

export const READING_LABELS = {
  unread: 'Neprečítané',
  reading: 'Čítam',
  read: 'Prečítané',
};

export function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOwnerDots(ownerTags) {
  const list = String(ownerTags || 'M').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  return list
    .map((o) => `<span class="owner-dot" data-owner="${esc(o)}" title="Vlastník ${esc(o)}">${esc(o)}</span>`)
    .join('');
}

export function renderCopyBadge(c) {
  if (!c) return '';
  const statusKey = c.status || 'owned';
  const statusText = STATUS_LABELS[statusKey] || statusKey;
  const parts = [];
  if (c.edition_label) parts.push(c.edition_label);
  else if (c.language) parts.push(c.language);
  if (statusKey !== 'owned' || !parts.length) parts.push(statusText);
  return `<span class="badge badge-${esc(statusKey)}">${esc(parts.join(' · '))}</span>`;
}

export function buildBazaarLinks(title, author = '') {
  const query = [title, author].filter(Boolean).join(' ').trim();
  const q = encodeURIComponent(query);
  return [
    { name: 'Vinted', url: `https://www.vinted.sk/catalog?search_text=${q}` },
    { name: 'Knihobot', url: `https://knihobot.sk/vyhledavani?q=${q}` },
    { name: 'Restorio', url: `https://www.restorio.sk/vyhladavanie?q=${q}` },
    { name: 'Antikvariátik', url: `https://www.antikvariatik.sk/vyhladavanie?q=${q}` },
    { name: 'Bazoš', url: `https://knihy.bazos.sk/?hledat=${q}` },
    { name: 'Databazeknih', url: `https://www.databazeknih.cz/search?q=${q}` },
  ];
}

let toastTimer = null;
export function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

export function initThemeToggle() {
  const saved = localStorage.getItem('kniznica_theme');
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const initial = saved || (prefersDark ? 'dark' : 'light');
  applyTheme(initial);

  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      const next = current === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      localStorage.setItem('kniznica_theme', next);
    });
  }
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
}

export function debounce(fn, ms = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

const COVER_PALETTE = [
  '#355348', // lesná zelená
  '#6b3a42', // bordová
  '#2f485e', // námornícka
  '#7a5b32', // teplá okrová
  '#464f59', // bridlicová
  '#57415c', // tlmená slivková
  '#54593c', // olivová
  '#78493a', // terakota
];

function hashString(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function coverAssetUrl(key) {
  if (!key) return '';
  return `/assets/covers/${String(key).split('/').map(encodeURIComponent).join('/')}`;
}

export function renderCover(work, { size = 'md', ghost = false } = {}) {
  const classes = ['book-cover', `book-cover-${size}`];
  if (ghost) classes.push('is-ghost');

  if (work?.cover_r2_key) {
    return `
      <div class="${classes.join(' ')}">
        <img src="${esc(coverAssetUrl(work.cover_r2_key))}" alt="" loading="lazy">
      </div>
    `;
  }

  const seed = work?.series_name || work?.author || work?.title || 'kniznica';
  const bg = COVER_PALETTE[hashString(seed) % COVER_PALETTE.length];
  classes.push('book-cover-fallback');

  return `
    <div class="${classes.join(' ')}" style="--cover-bg:${bg};">
      <span class="book-cover-spine" aria-hidden="true"></span>
      <span class="book-cover-title">${esc(work?.title || '')}</span>
      ${work?.author ? `<span class="book-cover-author">${esc(work.author)}</span>` : ''}
    </div>
  `;
}

export async function resizeImageForUpload(file, maxWidth = 400, quality = 0.82) {
  const bitmap = await new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Nepodarilo sa načítať obrázok.'));
    };
    img.src = url;
  });

  const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, width, height);

  const toBlob = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  let blob = await toBlob('image/webp');
  if (!blob || blob.type !== 'image/webp') {
    blob = await toBlob('image/jpeg');
  }
  if (!blob) throw new Error('Nepodarilo sa spracovať obrázok.');
  return blob;
}
