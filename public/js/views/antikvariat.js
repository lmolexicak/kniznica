import { api } from '../api.js?v=10';
import { openWorkModal } from '../modals.js?v=10';
import {
  OWNERS,
  VALID_WORK_SORTS,
  WORK_SORT_OPTIONS,
  buildBazaarLinks,
  debounce,
  esc,
  getSavedSort,
  renderActiveAuthorChip,
  renderCopyBadge,
  renderGroupedItems,
  renderOwnerDots,
  saveSort,
  showToast,
} from '../utils.js?v=4';

const PAGE_SIZE = 50;
const SORT_STORAGE_KEY = 'kniznica_sort_antikvariat';

export function renderAntikvariatView(root, state) {
  let search = '';
  let authorFilter = '';
  let sort = getSavedSort(SORT_STORAGE_KEY, 'author', VALID_WORK_SORTS);
  let loadedWorks = [];
  let totalWorks = 0;
  let loadToken = 0;
  let isLoadingMore = false;

  root.innerHTML = `
    <div class="toolbar">
      <input id="hunt-search" class="toolbar-search" type="search" placeholder="Rýchle hľadanie v chýbajúcich knihách…">
      <div class="chip-group">
        <button type="button" class="owner-chip owner-chip-all ${!state.owner ? 'active' : ''}" data-owner="">Všetci</button>
        ${OWNERS.map((o) => `<button type="button" class="owner-chip ${state.owner === o ? 'active' : ''}" data-owner="${o}">${o}</button>`).join('')}
      </div>
      <select id="hunt-sort" class="toolbar-select" aria-label="Zoradenie">
        ${WORK_SORT_OPTIONS.map((o) => `<option value="${o.value}" ${o.value === sort ? 'selected' : ''}>${o.label}</option>`).join('')}
      </select>
    </div>
    <div id="hunt-active-filters"></div>
    <div id="hunt-results"></div>
  `;

  const activeFiltersEl = document.getElementById('hunt-active-filters');
  const resultsEl = document.getElementById('hunt-results');

  function renderActiveFilters() {
    activeFiltersEl.innerHTML = renderActiveAuthorChip(authorFilter);
  }

  function setAuthorFilter(nextAuthor) {
    authorFilter = nextAuthor || '';
    renderActiveFilters();
    load();
  }

  function renderHuntItem(w) {
    const links = buildBazaarLinks(w);
    const copies = Array.isArray(w.copies) ? w.copies : [];
    const targetCopy = copies.find((c) => c.status === 'wishlist' || c.status === 'upgrade');
    const trimmedAuthor = String(w.author || '').trim();
    const seriesText = w.series_name ? `${w.series_name}${w.series_label ? ` #${w.series_label}` : ''}` : '';
    const metaParts = [];
    if (trimmedAuthor) {
      metaParts.push(`<button type="button" class="author-link" data-filter-author="${esc(trimmedAuthor)}" title="Všetko od autora">${esc(trimmedAuthor)}</button>`);
    }
    if (seriesText) {
      metaParts.push(`<span>${esc(seriesText)}</span>`);
    }

    return `
      <article class="hunt-item">
        <div class="hunt-top">
          <div style="cursor:pointer;" data-open-work="${w.id}">
            <div class="row" style="gap:0.4rem;">
              <span class="work-title">${esc(w.title)}</span>
              ${renderOwnerDots(w.owner_tags)}
            </div>
            ${metaParts.length ? `<div class="work-meta">${metaParts.join(' · ')}</div>` : ''}
            ${copies.length ? `<div class="badges">${copies.map(renderCopyBadge).join('')}</div>` : '<div class="badges"><span class="badge">Chýbajúci diel série</span></div>'}
            ${w.bazaar_price_note ? `<div class="price-note">${esc(w.bazaar_price_note)}</div>` : ''}
          </div>
          <button class="btn btn-primary btn-sm" data-caught-work="${w.id}" data-caught-copy="${targetCopy ? targetCopy.id : ''}" type="button">
            Ulovené (Na ceste)
          </button>
        </div>
        <div class="bazaar-links">
          ${links.map((l) => `<a class="bazaar-link" href="${esc(l.url)}" target="_blank" rel="noopener"${l.copyQuery !== undefined ? ` data-copy-query="${esc(l.copyQuery)}"` : ''}>${esc(l.name)} ↗</a>`).join('')}
        </div>
      </article>
    `;
  }

  function updateFooter() {
    const countEl = document.getElementById('hunt-count');
    if (countEl) {
      countEl.textContent = `Zobrazených ${loadedWorks.length} z ${totalWorks} chýbajúcich kníh`;
    }
    const moreWrap = document.getElementById('hunt-load-more-wrap');
    if (moreWrap) {
      const remaining = Math.max(0, totalWorks - loadedWorks.length);
      moreWrap.innerHTML = remaining > 0
        ? `<button id="hunt-load-more" type="button" class="btn" ${isLoadingMore ? 'disabled' : ''}>
             ${isLoadingMore ? 'Načítavam…' : `Načítať ďalšie (${Math.min(PAGE_SIZE, remaining)})`}
           </button>`
        : '';
    }
  }

  function renderResults() {
    if (!loadedWorks.length) {
      resultsEl.innerHTML = `<div class="empty-state">Nič nechýba! Žiadne položky vo wishliste, na upgrade ani chýbajúce diely sérií.</div>`;
      return;
    }

    const { html } = renderGroupedItems(loadedWorks, sort, renderHuntItem, null);
    resultsEl.innerHTML = `
      <div id="hunt-count" class="muted" style="margin-bottom:0.55rem;">Zobrazených ${loadedWorks.length} z ${totalWorks} chýbajúcich kníh</div>
      <div id="hunt-list" class="hunt-list">${html}</div>
      <div id="hunt-load-more-wrap" class="load-more-wrap"></div>
    `;
    updateFooter();
  }

  function appendWorks(nextWorks) {
    const listEl = document.getElementById('hunt-list');
    if (!listEl) {
      renderResults();
      return;
    }
    const headers = listEl.querySelectorAll('.list-group-header');
    const lastKey = headers.length ? headers[headers.length - 1].dataset.groupKey : null;
    const { html } = renderGroupedItems(nextWorks, sort, renderHuntItem, lastKey);
    listEl.insertAdjacentHTML('beforeend', html);
    updateFooter();
  }

  async function load() {
    const token = ++loadToken;
    resultsEl.innerHTML = `<div class="empty-state">Načítavam…</div>`;
    try {
      const data = await api.listWorks({
        missing_only: 1,
        q: search,
        owner: state.owner,
        author: authorFilter,
        sort,
        limit: PAGE_SIZE,
        offset: 0,
      });
      if (token !== loadToken) return;
      loadedWorks = Array.isArray(data.works) ? data.works : [];
      totalWorks = Number.isFinite(Number(data.total)) ? Number(data.total) : loadedWorks.length;
      renderResults();
    } catch (e) {
      if (token !== loadToken) return;
      resultsEl.innerHTML = `<div class="error-banner">Nepodarilo sa načítať zoznam: ${esc(e?.message || 'Neznáma chyba')}</div>`;
    }
  }

  async function loadMore() {
    if (isLoadingMore) return;
    const token = loadToken;
    isLoadingMore = true;
    updateFooter();
    try {
      const data = await api.listWorks({
        missing_only: 1,
        q: search,
        owner: state.owner,
        author: authorFilter,
        sort,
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
      appendWorks(nextWorks);
    } catch (e) {
      if (token !== loadToken) return;
      isLoadingMore = false;
      updateFooter();
      showToast(`Chyba načítania: ${e?.message || 'Neznáma chyba'}`);
    }
  }

  activeFiltersEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-clear-author]')) {
      setAuthorFilter('');
    }
  });

  resultsEl.addEventListener('click', async (e) => {
    const authorBtn = e.target.closest('[data-filter-author]');
    if (authorBtn) {
      e.stopPropagation();
      setAuthorFilter(authorBtn.dataset.filterAuthor || '');
      return;
    }

    const copyLink = e.target.closest('[data-copy-query]');
    if (copyLink) {
      const query = copyLink.dataset.copyQuery || '';
      navigator.clipboard?.writeText(query).catch(() => {});
      showToast('Názov skopírovaný — vlož do vyhľadávania na Restoriu');
      return;
    }

    const caughtBtn = e.target.closest('[data-caught-work]');
    if (caughtBtn) {
      const copyId = caughtBtn.dataset.caughtCopy;
      const workId = Number(caughtBtn.dataset.caughtWork);
      if (copyId) {
        await api.updateCopy(Number(copyId), { status: 'ordered' });
      } else {
        await api.createCopy({ work_id: workId, status: 'ordered', language: 'SK' });
      }
      showToast('Označené ako Na ceste');
      load();
      return;
    }

    if (e.target.closest('#hunt-load-more')) {
      loadMore();
      return;
    }

    const openEl = e.target.closest('[data-open-work]');
    if (openEl) {
      openWorkModal(Number(openEl.dataset.openWork), load);
    }
  });

  root.querySelectorAll('.owner-chip').forEach((btn) => {
    btn.onclick = () => {
      const clicked = btn.dataset.owner || '';
      state.owner = clicked === '' ? '' : (state.owner === clicked ? '' : clicked);
      root.querySelectorAll('.owner-chip').forEach((b) => b.classList.toggle('active', (b.dataset.owner || '') === state.owner));
      load();
    };
  });

  document.getElementById('hunt-search').addEventListener('input', debounce((e) => {
    search = e.target.value.trim();
    load();
  }, 200));

  document.getElementById('hunt-sort').addEventListener('change', (e) => {
    sort = e.target.value;
    saveSort(SORT_STORAGE_KEY, sort);
    load();
  });

  renderActiveFilters();
  load();
}
