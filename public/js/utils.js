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

export const WORK_SORT_OPTIONS = [
  { value: 'author', label: 'Podľa autora' },
  { value: 'series', label: 'Podľa série' },
  { value: 'title', label: 'Názov A–Z' },
  { value: 'newest', label: 'Najnovšie' },
];

export const VALID_WORK_SORTS = WORK_SORT_OPTIONS.map((o) => o.value);

export function formatBookCount(n) {
  const num = Number(n) || 0;
  if (num === 1) return '1 kniha';
  if (num >= 2 && num <= 4) return `${num} knihy`;
  return `${num} kníh`;
}

export function getSavedSort(storageKey, defaultValue, validValues) {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && validValues.includes(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return defaultValue;
}

export function saveSort(storageKey, value) {
  try {
    localStorage.setItem(storageKey, value);
  } catch {
    // ignore storage errors
  }
}

export function getWorkGroupInfo(work, sort) {
  if (sort === 'author') {
    const trimmed = String(work?.author || '').trim();
    return {
      key: trimmed ? trimmed.toLowerCase() : '__none__',
      label: trimmed || 'Bez autora',
      authorFilter: trimmed || '__none__',
    };
  }
  if (sort === 'series') {
    const name = String(work?.series_name || '').trim();
    return {
      key: work?.series_id != null ? String(work.series_id) : '__standalone__',
      label: name || 'Samostatné knihy',
      authorFilter: null,
    };
  }
  return null;
}

export function renderGroupHeader(group) {
  const inner = group.authorFilter
    ? `<button type="button" class="group-header-btn" data-filter-author="${esc(group.authorFilter)}" title="Zobraziť všetky knihy autora">${esc(group.label)}</button>`
    : `<span class="group-header-label">${esc(group.label)}</span>`;
  return `<div class="list-group-header" data-group-key="${esc(group.key)}">${inner}</div>`;
}

export function renderGroupedItems(works, sort, renderItemFn, initialGroupKey = null) {
  let lastKey = initialGroupKey;
  const chunks = [];
  for (const w of works) {
    const group = getWorkGroupInfo(w, sort);
    if (group && group.key !== lastKey) {
      chunks.push(renderGroupHeader(group));
      lastKey = group.key;
    }
    chunks.push(renderItemFn(w));
  }
  return { html: chunks.join(''), lastGroupKey: lastKey };
}

export function renderActiveAuthorChip(authorFilter) {
  if (!authorFilter) return '';
  const label = authorFilter === '__none__' ? 'Bez autora' : authorFilter;
  return `
    <div class="active-filters">
      <span class="active-filter-chip">
        <span>Autor: <strong>${esc(label)}</strong></span>
        <button type="button" class="active-filter-clear" data-clear-author aria-label="Zrušiť filter autora">×</button>
      </span>
    </div>
  `;
}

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

export function renderOwnerSelector(ownerTags = 'M', name = 'owner_tags') {
  const selected = new Set(
    String(ownerTags || 'M')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((o) => OWNERS.includes(o))
  );
  if (!selected.size) selected.add('M');
  return `
    <div class="owner-selector" data-owner-selector="${esc(name)}">
      <input type="hidden" name="${esc(name)}" value="${esc([...selected].join(','))}">
      <div class="chip-group">
        ${OWNERS.map((o) => `
          <button type="button" class="owner-chip ${selected.has(o) ? 'active' : ''}" data-owner="${o}" data-owner-toggle="${o}" aria-pressed="${selected.has(o) ? 'true' : 'false'}">${o}</button>
        `).join('')}
      </div>
    </div>
  `;
}

export function bindOwnerSelectors(container) {
  if (!container) return;
  container.querySelectorAll('[data-owner-selector]').forEach((wrap) => {
    const hidden = wrap.querySelector('input[type="hidden"]');
    const buttons = [...wrap.querySelectorAll('[data-owner-toggle]')];
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const isActive = btn.classList.contains('active');
        const activeCount = buttons.filter((b) => b.classList.contains('active')).length;
        if (isActive && activeCount <= 1) return;
        btn.classList.toggle('active', !isActive);
        btn.setAttribute('aria-pressed', String(!isActive));
        const next = buttons
          .filter((b) => b.classList.contains('active'))
          .map((b) => b.dataset.ownerToggle);
        if (hidden) hidden.value = next.join(',');
      });
    });
  });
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

export function buildSearchQuery(work) {
  const title = String(work?.title || '').trim();
  const author = String(work?.author || '').trim();
  if (!author || author.toLowerCase() === 'viac autorov') {
    return title;
  }
  const surname = author.split(/\s+/).pop() || '';
  return [title, surname].filter(Boolean).join(' ').trim();
}

export function toBazosSlug(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildBazaarLinks(work) {
  const query = buildSearchQuery(work);
  const q = encodeURIComponent(query);
  return [
    { name: 'Gorila', url: `https://www.gorila.sk/vyhladavanie?q=${q}` },
    { name: 'Bookbot', url: `https://bookbot.sk/p/q/${q}/language/1_2_3` },
    { name: 'Bazoš', url: `https://knihy.bazos.sk/inzeraty/${toBazosSlug(query)}/` },
    { name: 'Vinted', url: `https://www.vinted.sk/catalog?search_text=${q}` },
    { name: 'Databazeknih', url: `https://www.databazeknih.cz/vyhledavani/knihy?q=${q}` },
    { name: 'Restorio', url: 'https://www.restorio.sk/', copyQuery: query },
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

  const toggle = () => {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    localStorage.setItem('kniznica_theme', next);
  };

  document.getElementById('theme-toggle')?.addEventListener('click', toggle);
  document.getElementById('menu-theme-toggle')?.addEventListener('click', toggle);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
  const menuBtn = document.getElementById('menu-theme-toggle');
  if (menuBtn) {
    menuBtn.innerHTML = theme === 'dark'
      ? '<span class="menu-item-icon">☀️</span><span>Svetlý režim</span>'
      : '<span class="menu-item-icon">🌙</span><span>Tmavý režim</span>';
  }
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

export function renderCover(work, { size = 'md', ghost = false, coverKey } = {}) {
  const classes = ['book-cover', `book-cover-${size}`];
  if (ghost) classes.push('is-ghost');

  const key = coverKey !== undefined ? coverKey : (work?.display_cover_r2_key || work?.cover_r2_key);
  if (key) {
    return `
      <div class="${classes.join(' ')}">
        <img src="${esc(coverAssetUrl(key))}" alt="" loading="lazy">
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
