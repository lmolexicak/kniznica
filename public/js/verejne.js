import { api } from './api.js';
import { esc, initThemeToggle, showToast } from './utils.js';

let activeTab = 'vechsl';
let showcaseData = { vechsl: [], wishlist: [] };

function render() {
  const q = (document.getElementById('pub-search').value || '').trim().toLowerCase();
  const items = (showcaseData[activeTab] || []).filter((item) => {
    if (!q) return true;
    const text = [item.title, item.original_title, item.author, item.series_name, item.edition_label, item.public_note]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return text.includes(q);
  });

  const listEl = document.getElementById('pub-list');
  if (!items.length) {
    listEl.innerHTML = `<div class="empty-state">V tejto sekcii momentálne nie sú žiadne položky.</div>`;
    return;
  }

  listEl.innerHTML = `
    <div class="works-grid">
      ${items.map((item) => `
        <article class="card">
          <div class="work-title">${esc(item.title)}</div>
          ${item.author ? `<div class="work-meta">${esc(item.author)}</div>` : ''}
          ${item.series_name ? `<div class="work-meta">${esc(item.series_name)}${item.series_label ? ` #${esc(item.series_label)}` : ''}</div>` : ''}
          <div class="badges">
            ${item.edition_label ? `<span class="badge">${esc(item.edition_label)}</span>` : ''}
            ${item.language ? `<span class="badge">${esc(item.language)}</span>` : ''}
            ${item.binding ? `<span class="badge">${esc(item.binding)}</span>` : ''}
            ${item.condition ? `<span class="badge">${esc(item.condition)}</span>` : ''}
            ${item.status === 'upgrade' ? `<span class="badge badge-upgrade">Hľadám lepšie vydanie</span>` : ''}
          </div>
          ${item.public_note ? `<div class="muted" style="margin-top:0.5rem;">${esc(item.public_note)}</div>` : ''}
        </article>
      `).join('')}
    </div>
  `;
}

async function init() {
  initThemeToggle();

  document.querySelectorAll('[data-pub-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.pubTab;
      document.querySelectorAll('[data-pub-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      render();
    });
  });

  document.getElementById('pub-search').addEventListener('input', render);
  document.getElementById('copy-link-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Link skopírovaný do schránky');
    } catch {
      showToast(window.location.href);
    }
  });

  try {
    showcaseData = await api.getPublicShowcase();
    render();
  } catch (e) {
    document.getElementById('pub-list').innerHTML = `<div class="empty-state">Chyba načítania: ${esc(e.message)}</div>`;
  }
}

init();
