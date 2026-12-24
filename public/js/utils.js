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
  const statusText = STATUS_LABELS[c.status] || c.status;
  const parts = [];
  if (c.edition_label) parts.push(c.edition_label);
  else if (c.language) parts.push(c.language);
  if (c.status !== 'owned' || !parts.length) parts.push(statusText);
  return `<span class="badge badge-${esc(c.status)}">${esc(parts.join(' · '))}</span>`;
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
