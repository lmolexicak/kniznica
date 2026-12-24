import { api } from '../api.js';
import { openWorkModal } from '../modals.js';
import { OWNERS, STATUS_LABELS, debounce, esc, renderCopyBadge, renderOwnerDots } from '../utils.js';

export function renderLibraryView(root, state) {
  let search = '';
  let status = '';
  let location = '';

  root.innerHTML = `
    <div id="lib-kpis" class="kpi-grid"></div>
    <div class="toolbar">
      <input id="lib-search" class="toolbar-search" type="search" placeholder="Hľadať názov, originál, autora, sériu, edíciu…">
      <div class="chip-group" aria-label="Filter rodiny">
        ${OWNERS.map((o) => `<button type="button" class="owner-chip ${state.owner === o ? 'active' : ''}" data-owner="${o}" title="Filter ${o}">${o}</button>`).join('')}
      </div>
      <select id="lib-status" class="toolbar-select">
        <option value="">Všetky stavy</option>
        ${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
      </select>
      <input id="lib-location" class="toolbar-select" type="text" placeholder="Poloha (napr. Obývačka)">
    </div>
    <div id="lib-results"></div>
  `;

  async function load() {
    const [dash, worksData] = await Promise.all([
      api.getDashboard(state.owner),
      api.listWorks({ q: search, owner: state.owner, status, location }),
    ]);

    document.getElementById('lib-kpis').innerHTML = `
      <div class="kpi-card"><div class="kpi-value">${dash.owned_copies}</div><div class="kpi-label">Doma kusov</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.missing_in_series}</div><div class="kpi-label">Chýba v sériách</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.wishlist_count}</div><div class="kpi-label">Wishlist</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.ordered_count}</div><div class="kpi-label">Na ceste</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.vechsl_count}</div><div class="kpi-label">Na vechsl</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.upgrade_count}</div><div class="kpi-label">Na upgrade</div></div>
    `;

    const works = worksData.works || [];
    const resultsEl = document.getElementById('lib-results');
    if (!works.length) {
      resultsEl.innerHTML = `<div class="empty-state">Žiadne knihy pre zadaný filter. Pridaj prvú v záložke <strong>Pridať / Import</strong>.</div>`;
      return;
    }

    resultsEl.innerHTML = `
      <div class="works-grid">
        ${works.map((w) => `
          <article class="work-card" data-work-id="${w.id}">
            <div>
              <div class="work-card-head">
                <div class="work-title">${esc(w.title)}</div>
                <div class="row" style="gap:0.2rem;">${renderOwnerDots(w.owner_tags)}</div>
              </div>
              ${w.author ? `<div class="work-meta">${esc(w.author)}</div>` : ''}
              ${w.series_name ? `<div class="work-meta">${esc(w.series_name)}${w.series_label ? ` #${esc(w.series_label)}` : ''}</div>` : ''}
            </div>
            <div class="badges">
              ${w.copies.length
                ? w.copies.map(renderCopyBadge).join('')
                : '<span class="badge">Chýba (bez exemplára)</span>'}
            </div>
          </article>
        `).join('')}
      </div>
    `;

    resultsEl.querySelectorAll('[data-work-id]').forEach((card) => {
      card.addEventListener('click', () => openWorkModal(Number(card.dataset.workId), load));
    });
  }

  root.querySelectorAll('.owner-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.owner = state.owner === btn.dataset.owner ? '' : btn.dataset.owner;
      root.querySelectorAll('.owner-chip').forEach((b) => b.classList.toggle('active', b.dataset.owner === state.owner));
      load();
    });
  });

  document.getElementById('lib-search').addEventListener('input', debounce((e) => {
    search = e.target.value.trim();
    load();
  }, 250));

  document.getElementById('lib-status').addEventListener('change', (e) => {
    status = e.target.value;
    load();
  });

  document.getElementById('lib-location').addEventListener('input', debounce((e) => {
    location = e.target.value.trim();
    load();
  }, 250));

  load();
}
