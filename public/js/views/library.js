import { api } from '../api.js';
import { openWorkModal } from '../modals.js';
import { OWNERS, STATUS_LABELS, debounce, esc, renderCopyBadge, renderCover, renderOwnerDots } from '../utils.js';

const PAGE_SIZE = 50;

export function renderLibraryView(root, state) {
  let search = '';
  let status = 'owned';
  let location = '';
  let loadedWorks = [];
  let totalWorks = 0;
  let loadToken = 0;
  let isLoadingMore = false;

  root.innerHTML = `
    <div id="lib-kpis" class="kpi-grid kpi-compact"></div>
    <div class="toolbar">
      <input id="lib-search" class="toolbar-search" type="search" placeholder="Hľadať názov, originál, autora, sériu, edíciu…">
      <div class="chip-group" aria-label="Filter rodiny">
        <button type="button" class="owner-chip owner-chip-all ${!state.owner ? 'active' : ''}" data-owner="" title="Všetci čitatelia">Všetci</button>
        ${OWNERS.map((o) => `<button type="button" class="owner-chip ${state.owner === o ? 'active' : ''}" data-owner="${o}" title="Filter ${o}">${o}</button>`).join('')}
      </div>
      <select id="lib-status" class="toolbar-select">
        <option value="">Všetky stavy</option>
        ${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${k === status ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
      <input id="lib-location" class="toolbar-select" type="text" placeholder="Poloha (napr. Obývačka)">
    </div>
    <div id="lib-results"></div>
  `;

  const kpisEl = document.getElementById('lib-kpis');
  const resultsEl = document.getElementById('lib-results');

  function renderKpis(dash) {
    if (!dash) {
      kpisEl.innerHTML = '';
      return;
    }
    kpisEl.innerHTML = `
      <div class="kpi-card"><div class="kpi-value">${dash.owned_copies ?? 0}</div><div class="kpi-label">Doma</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.missing_in_series ?? 0}</div><div class="kpi-label">Chýba v sériách</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.wishlist_count ?? 0}</div><div class="kpi-label">Wishlist</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.ordered_count ?? 0}</div><div class="kpi-label">Na ceste</div></div>
      <div class="kpi-card"><div class="kpi-value">${dash.vechsl_count ?? 0}</div><div class="kpi-label">Vechsl</div></div>
    `;
  }

  function renderWorkCard(w) {
    const copies = Array.isArray(w.copies) ? w.copies : [];
    const locations = [...new Set(copies.map((c) => (c?.location ? String(c.location).trim() : '')).filter(Boolean))];
    const seriesBadge = w.series_name
      ? `<span class="badge badge-series">${esc(w.series_name)}${w.series_label ? ` #${esc(w.series_label)}` : ''}</span>`
      : '';

    return `
      <article class="work-card work-card-with-cover" data-work-id="${w.id}">
        ${renderCover(w, { size: 'md' })}
        <div class="work-card-body">
          <div>
            <div class="work-card-head">
              <div class="work-title">${esc(w.title || '(Bez názvu)')}</div>
              <div class="row" style="gap:0.2rem;">${renderOwnerDots(w.owner_tags)}</div>
            </div>
            ${w.author ? `<div class="work-meta">${esc(w.author)}</div>` : ''}
            ${seriesBadge ? `<div class="badges" style="margin-top:0.35rem;">${seriesBadge}</div>` : ''}
          </div>
          <div>
            <div class="badges">
              ${copies.length
                ? copies.map(renderCopyBadge).join('')
                : '<span class="badge">Chýba (bez exemplára)</span>'}
            </div>
            ${locations.length ? `<div class="work-location">Poloha: ${esc(locations.join(', '))}</div>` : ''}
          </div>
        </div>
      </article>
    `;
  }

  function renderResults(extraError = '') {
    if (!loadedWorks.length) {
      resultsEl.innerHTML = extraError
        ? `<div class="error-banner">${esc(extraError)} <button id="lib-retry" type="button" class="btn btn-sm" style="margin-left:0.5rem;">Skúsiť znova</button></div>`
        : `<div class="empty-state">Žiadne knihy pre zadaný filter. Skús zmeniť filter alebo pridaj knihu v záložke <strong>Pridať / Import</strong>.</div>`;
      const retryBtn = document.getElementById('lib-retry');
      if (retryBtn) retryBtn.addEventListener('click', () => load(true));
      return;
    }

    const remaining = Math.max(0, totalWorks - loadedWorks.length);

    resultsEl.innerHTML = `
      ${extraError ? `<div class="error-banner">${esc(extraError)}</div>` : ''}
      <div class="muted" style="margin-bottom:0.55rem;">Zobrazených ${loadedWorks.length} z ${totalWorks} kníh</div>
      <div class="works-grid">
        ${loadedWorks.map(renderWorkCard).join('')}
      </div>
      ${remaining > 0 ? `
        <div class="load-more-wrap">
          <button id="lib-load-more" type="button" class="btn" ${isLoadingMore ? 'disabled' : ''}>
            ${isLoadingMore ? 'Načítavam…' : `Načítať ďalšie (${Math.min(PAGE_SIZE, remaining)})`}
          </button>
        </div>
      ` : ''}
    `;

    resultsEl.querySelectorAll('[data-work-id]').forEach((card) => {
      card.addEventListener('click', () => openWorkModal(Number(card.dataset.workId), () => load(true)));
    });

    const loadMoreBtn = document.getElementById('lib-load-more');
    if (loadMoreBtn) {
      loadMoreBtn.addEventListener('click', loadMore);
    }
  }

  async function load(refreshDashboard = true) {
    const token = ++loadToken;
    resultsEl.innerHTML = `<div class="empty-state">Načítavam knihy…</div>`;

    const tasks = [
      api.listWorks({ q: search, owner: state.owner, status, location, limit: PAGE_SIZE, offset: 0 }),
    ];
    if (refreshDashboard) {
      tasks.push(api.getDashboard(state.owner));
    }

    const [worksRes, dashRes] = await Promise.allSettled(tasks);
    if (token !== loadToken) return;

    if (refreshDashboard && dashRes) {
      if (dashRes.status === 'fulfilled') {
        renderKpis(dashRes.value);
      } else {
        kpisEl.innerHTML = `<div class="error-banner" style="grid-column:1/-1;">Nepodarilo sa načítať štatistiky: ${esc(dashRes.reason?.message || 'Neznáma chyba')}</div>`;
      }
    }

    if (worksRes.status === 'rejected') {
      loadedWorks = [];
      totalWorks = 0;
      renderResults(`Nepodarilo sa načítať zoznam kníh: ${worksRes.reason?.message || 'Neznáma chyba'}`);
      return;
    }

    const data = worksRes.value || {};
    loadedWorks = Array.isArray(data.works) ? data.works : [];
    totalWorks = Number.isFinite(Number(data.total)) ? Number(data.total) : loadedWorks.length;
    renderResults();
  }

  async function loadMore() {
    if (isLoadingMore) return;
    const token = loadToken;
    isLoadingMore = true;
    renderResults();

    try {
      const data = await api.listWorks({
        q: search,
        owner: state.owner,
        status,
        location,
        limit: PAGE_SIZE,
        offset: loadedWorks.length,
      });
      if (token !== loadToken) return;

      const nextWorks = Array.isArray(data.works) ? data.works : [];
      loadedWorks = loadedWorks.concat(nextWorks);
      if (Number.isFinite(Number(data.total))) {
        totalWorks = Number(data.total);
      }
      isLoadingMore = false;
      renderResults();
    } catch (e) {
      if (token !== loadToken) return;
      isLoadingMore = false;
      renderResults(`Nepodarilo sa načítať ďalšie knihy: ${e?.message || 'Neznáma chyba'}`);
    }
  }

  root.querySelectorAll('.owner-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const clicked = btn.dataset.owner || '';
      state.owner = clicked === '' ? '' : (state.owner === clicked ? '' : clicked);
      root.querySelectorAll('.owner-chip').forEach((b) => {
        b.classList.toggle('active', (b.dataset.owner || '') === state.owner);
      });
      load(true);
    });
  });

  document.getElementById('lib-search').addEventListener('input', debounce((e) => {
    search = e.target.value.trim();
    load(false);
  }, 250));

  document.getElementById('lib-status').addEventListener('change', (e) => {
    status = e.target.value;
    load(false);
  });

  document.getElementById('lib-location').addEventListener('input', debounce((e) => {
    location = e.target.value.trim();
    load(false);
  }, 250));

  load(true);
}
