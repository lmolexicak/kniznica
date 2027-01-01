import { api } from '../api.js?v=10';
import { openWorkModal } from '../modals.js?v=11';
import {
  OWNERS,
  STATUS_LABELS,
  VALID_WORK_SORTS,
  WORK_SORT_OPTIONS,
  debounce,
  esc,
  formatBookCount,
  getSavedSort,
  getWorkGroupInfo,
  renderActiveAuthorChip,
  renderCover,
  renderOwnerDots,
  saveSort,
  showToast,
} from '../utils.js?v=4';

const PAGE_SIZE = 50;
const SORT_STORAGE_KEY = 'kniznica_sort_library';
const VIEW_STORAGE_KEY = 'kniznica_view_library';

function getSavedViewMode() {
  try {
    const saved = localStorage.getItem(VIEW_STORAGE_KEY);
    if (saved === 'grid' || saved === 'list') return saved;
  } catch {
    // ignore storage errors
  }
  return 'grid';
}

function saveViewMode(mode) {
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

function getCoverCornerBadge(work) {
  const copies = Array.isArray(work.copies) ? work.copies : [];
  if (!copies.length) return '';
  const owned = copies.filter((c) => c.status === 'owned');
  const pool = owned.length ? owned : copies;
  const langs = [...new Set(pool.map((c) => c.language).filter(Boolean))];
  const langStr = langs.slice(0, 2).join('/');
  if (pool.length > 1) {
    return langStr ? `${pool.length} ks · ${langStr}` : `${pool.length} ks`;
  }
  return langStr || STATUS_LABELS[pool[0].status] || '';
}

function renderListEditionPills(work) {
  const copies = Array.isArray(work.copies) ? work.copies : [];
  if (!copies.length) {
    return '<span class="badge">Chýba</span>';
  }
  const first = copies[0];
  const primaryText = [first.language, first.edition_label].filter(Boolean).join(' · ')
    || STATUS_LABELS[first.status]
    || 'Doma';
  const ownerFirst = String(work.owner_tags || 'M').split(',')[0].trim();
  const statusText = STATUS_LABELS[first.status] || 'Doma';
  const secondPill = copies.length > 1
    ? `<span class="badge badge-${esc(first.status || 'owned')}">${copies.length} ks · ${esc(statusText)}</span>`
    : `<span class="badge badge-${esc(first.status || 'owned')}">${esc(ownerFirst)} · ${esc(statusText)}</span>`;

  return `
    <span class="badge">${esc(primaryText)}</span>
    ${secondPill}
  `;
}

export function renderLibraryView(root, state) {
  let search = '';
  let status = 'owned';
  let authorFilter = state.authorFilter || '';
  state.authorFilter = '';
  let sort = getSavedSort(SORT_STORAGE_KEY, 'author', VALID_WORK_SORTS);
  let viewMode = getSavedViewMode();
  let loadedWorks = [];
  let totalWorks = 0;
  let loadToken = 0;
  let isLoadingMore = false;

  root.innerHTML = `
    <div class="shelf-controls">
      <input id="lib-search" type="search" placeholder="Hľadať knihu, autora, sériu…">

      <div class="chip-group" aria-label="Filter rodiny">
        <button type="button" class="owner-chip owner-chip-all ${!state.owner ? 'active' : ''}" data-owner="">Všetci</button>
        ${OWNERS.map((o) => `<button type="button" class="owner-chip ${state.owner === o ? 'active' : ''}" data-owner="${o}">${o}</button>`).join('')}
      </div>

      <div class="controls-row">
        <div class="controls-left">
          <select id="lib-status" class="toolbar-select" aria-label="Stav">
            <option value="owned" ${status === 'owned' ? 'selected' : ''}>Doma</option>
            <option value="" ${status === '' ? 'selected' : ''}>Všetky</option>
            <option value="ordered" ${status === 'ordered' ? 'selected' : ''}>Na ceste</option>
          </select>
          <select id="lib-sort" class="toolbar-select" aria-label="Zoradenie">
            ${WORK_SORT_OPTIONS.map((o) => `<option value="${o.value}" ${o.value === sort ? 'selected' : ''}>${o.label}</option>`).join('')}
          </select>
        </div>

        <div class="controls-right">
          <span id="lib-count" class="result-count"></span>
          <div class="view-toggle" role="group" aria-label="Zobrazenie">
            <button type="button" class="view-toggle-btn ${viewMode === 'grid' ? 'active' : ''}" data-view="grid" title="Mriežka" aria-label="Mriežka">⊞</button>
            <button type="button" class="view-toggle-btn ${viewMode === 'list' ? 'active' : ''}" data-view="list" title="Zoznam" aria-label="Zoznam">☰</button>
          </div>
        </div>
      </div>
    </div>

    <div id="lib-active-filters"></div>
    <div id="lib-reading"></div>
    <div id="lib-results"></div>
  `;

  const activeFiltersEl = document.getElementById('lib-active-filters');
  const readingEl = document.getElementById('lib-reading');
  const resultsEl = document.getElementById('lib-results');
  const countEl = document.getElementById('lib-count');

  function renderActiveFilters() {
    activeFiltersEl.innerHTML = renderActiveAuthorChip(authorFilter);
  }

  function setAuthorFilter(nextAuthor) {
    authorFilter = nextAuthor || '';
    renderActiveFilters();
    load(false);
  }

  function renderReadingStrip(readingWorks) {
    const entries = [];
    for (const w of readingWorks || []) {
      const progress = w.reading_progress || {};
      const readers = state.owner
        ? (progress[state.owner]?.state === 'reading' ? [state.owner] : [])
        : OWNERS.filter((r) => progress[r]?.state === 'reading');
      for (const reader of readers) {
        entries.push({ work: w, reader });
      }
    }

    if (!entries.length) {
      readingEl.innerHTML = '';
      return;
    }

    readingEl.innerHTML = `
      <section class="reading-strip">
        <div class="reading-strip-label">Práve čítam</div>
        <div class="reading-cards">
          ${entries.map(({ work, reader }) => {
            const seriesText = work.series_name
              ? `${work.series_name}${work.series_label ? ` #${work.series_label}` : ''}`
              : (work.author || '');
            return `
              <div class="reading-card">
                <div style="cursor:pointer;" data-work-id="${work.id}">
                  ${renderCover(work, { size: 'xs' })}
                </div>
                <div class="reading-card-info" data-work-id="${work.id}">
                  <div class="reading-card-title">${esc(work.title)}</div>
                  <div class="reading-card-meta">
                    ${!state.owner ? renderOwnerDots(reader) : ''}
                    <span>${esc(seriesText)}</span>
                  </div>
                </div>
                <button type="button" class="btn btn-sm btn-primary" data-finish-work="${work.id}" data-finish-reader="${esc(reader)}">
                  Dočítané ✓
                </button>
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `;
  }

  function renderGridTile(w) {
    const cornerBadge = getCoverCornerBadge(w);
    return `
      <article class="cover-tile" data-work-id="${w.id}">
        <div class="cover-tile-media">
          ${renderCover(w, { size: 'fill' })}
          ${cornerBadge ? `<span class="cover-tile-badge">${esc(cornerBadge)}</span>` : ''}
        </div>
        <div class="cover-tile-title">${esc(w.title || '(Bez názvu)')}</div>
        ${w.author ? `<div class="cover-tile-author">${esc(w.author)}</div>` : ''}
      </article>
    `;
  }

  function renderListRow(w) {
    const trimmedAuthor = String(w.author || '').trim();
    const seriesText = w.series_name
      ? `${w.series_name}${w.series_label ? ` #${w.series_label}` : ''}`
      : '';
    return `
      <article class="work-row" data-work-id="${w.id}">
        ${renderCover(w, { size: 'xs' })}
        <div class="work-row-main">
          <div class="work-row-title">${esc(w.title || '(Bez názvu)')}</div>
          <div class="work-row-sub">
            ${trimmedAuthor && sort !== 'author'
              ? `<button type="button" class="author-link" data-filter-author="${esc(trimmedAuthor)}">${esc(trimmedAuthor)}</button>`
              : ''}
            ${seriesText ? `<span>${esc(seriesText)}</span>` : ''}
          </div>
        </div>
        <div class="work-row-pills">
          ${renderListEditionPills(w)}
        </div>
      </article>
    `;
  }

  function buildGroupedListHtml(works, initialGroupKey = null) {
    let lastKey = initialGroupKey;
    const chunks = [];
    for (const w of works) {
      const group = getWorkGroupInfo(w, sort);
      if (group && group.key !== lastKey) {
        const inner = group.authorFilter
          ? `<button type="button" class="group-header-btn" data-filter-author="${esc(group.authorFilter)}">${esc(group.label)}</button>`
          : `<span class="group-header-label">${esc(group.label)}</span>`;
        chunks.push(
          `<div class="list-group-header" data-group-key="${esc(group.key)}">${inner}<span class="group-header-count" data-group-count="${esc(group.key)}"></span></div>`
        );
        lastKey = group.key;
      }
      chunks.push(renderListRow(w));
    }
    return chunks.join('');
  }

  function updateGroupCounts() {
    if (viewMode !== 'list' || (sort !== 'author' && sort !== 'series')) return;
    const counts = new Map();
    for (const w of loadedWorks) {
      const g = getWorkGroupInfo(w, sort);
      if (g) counts.set(g.key, (counts.get(g.key) || 0) + 1);
    }
    resultsEl.querySelectorAll('[data-group-count]').forEach((el) => {
      const n = counts.get(el.dataset.groupCount) || 0;
      el.textContent = n ? formatBookCount(n) : '';
    });
  }

  function updateFooter(extraError = '') {
    countEl.textContent = formatBookCount(totalWorks);
    const errEl = document.getElementById('lib-extra-error');
    if (errEl) {
      errEl.innerHTML = extraError ? `<div class="error-banner">${esc(extraError)}</div>` : '';
    }
    const moreWrap = document.getElementById('lib-load-more-wrap');
    if (moreWrap) {
      const remaining = Math.max(0, totalWorks - loadedWorks.length);
      moreWrap.innerHTML = remaining > 0
        ? `<button id="lib-load-more" type="button" class="btn" ${isLoadingMore ? 'disabled' : ''}>
             ${isLoadingMore ? 'Načítavam…' : `Načítať ďalšie (${Math.min(PAGE_SIZE, remaining)})`}
           </button>`
        : '';
    }
  }

  function renderResults(extraError = '') {
    countEl.textContent = formatBookCount(totalWorks);
    if (!loadedWorks.length) {
      resultsEl.innerHTML = extraError
        ? `<div class="error-banner">${esc(extraError)} <button id="lib-retry" type="button" class="btn btn-sm" style="margin-left:0.5rem;">Skúsiť znova</button></div>`
        : `<div class="empty-state">Žiadne knihy pre zadaný filter.</div>`;
      return;
    }

    const bodyHtml = viewMode === 'grid'
      ? `<div id="lib-items" class="cover-grid">${loadedWorks.map(renderGridTile).join('')}</div>`
      : `<div id="lib-items" class="work-list">${buildGroupedListHtml(loadedWorks, null)}</div>`;

    resultsEl.innerHTML = `
      <div id="lib-extra-error">${extraError ? `<div class="error-banner">${esc(extraError)}</div>` : ''}</div>
      ${bodyHtml}
      <div id="lib-load-more-wrap" class="load-more-wrap"></div>
    `;
    updateGroupCounts();
    updateFooter(extraError);
  }

  function appendWorks(nextWorks) {
    const itemsEl = document.getElementById('lib-items');
    if (!itemsEl) {
      renderResults();
      return;
    }
    if (viewMode === 'grid') {
      itemsEl.insertAdjacentHTML('beforeend', nextWorks.map(renderGridTile).join(''));
    } else {
      const headers = itemsEl.querySelectorAll('.list-group-header');
      const lastKey = headers.length ? headers[headers.length - 1].dataset.groupKey : null;
      itemsEl.insertAdjacentHTML('beforeend', buildGroupedListHtml(nextWorks, lastKey));
      updateGroupCounts();
    }
    updateFooter();
  }

  async function load(refreshReading = true) {
    const token = ++loadToken;
    resultsEl.innerHTML = `<div class="empty-state">Načítavam knihy…</div>`;

    const tasks = [
      api.listWorks({
        q: search,
        owner: state.owner,
        status,
        author: authorFilter,
        sort,
        limit: PAGE_SIZE,
        offset: 0,
      }),
    ];
    if (refreshReading) {
      tasks.push(api.listWorks({
        reading_state: 'reading',
        reader: state.owner || '',
        limit: 12,
        offset: 0,
      }));
    }

    const [worksRes, readingRes] = await Promise.allSettled(tasks);
    if (token !== loadToken) return;

    if (refreshReading && readingRes) {
      if (readingRes.status === 'fulfilled') {
        renderReadingStrip(readingRes.value?.works || []);
      } else {
        readingEl.innerHTML = '';
      }
    }

    if (worksRes.status === 'rejected') {
      loadedWorks = [];
      totalWorks = 0;
      renderResults(`Nepodarilo sa načítať knihy: ${worksRes.reason?.message || 'Neznáma chyba'}`);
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
    updateFooter();
    try {
      const data = await api.listWorks({
        q: search,
        owner: state.owner,
        status,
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
      updateFooter(`Chyba načítania: ${e?.message || 'Neznáma chyba'}`);
    }
  }

  activeFiltersEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-clear-author]')) setAuthorFilter('');
  });

  readingEl.addEventListener('click', async (e) => {
    const finishBtn = e.target.closest('[data-finish-work]');
    if (finishBtn) {
      const workId = Number(finishBtn.dataset.finishWork);
      const reader = finishBtn.dataset.finishReader;
      finishBtn.disabled = true;
      await api.updateReading(workId, reader, { state: 'read' });
      showToast(`${reader}: Dočítané ✓`);
      load(true);
      return;
    }
    const card = e.target.closest('[data-work-id]');
    if (card) openWorkModal(Number(card.dataset.workId), () => load(true));
  });

  resultsEl.addEventListener('click', (e) => {
    const authorBtn = e.target.closest('[data-filter-author]');
    if (authorBtn) {
      e.stopPropagation();
      setAuthorFilter(authorBtn.dataset.filterAuthor || '');
      return;
    }
    if (e.target.closest('#lib-load-more')) {
      loadMore();
      return;
    }
    if (e.target.closest('#lib-retry')) {
      load(true);
      return;
    }
    const card = e.target.closest('[data-work-id]');
    if (card) openWorkModal(Number(card.dataset.workId), () => load(true));
  });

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

  root.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.view;
      if (next === viewMode) return;
      viewMode = next;
      saveViewMode(viewMode);
      root.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === viewMode));
      renderResults();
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

  document.getElementById('lib-sort').addEventListener('change', (e) => {
    sort = e.target.value;
    saveSort(SORT_STORAGE_KEY, sort);
    load(false);
  });

  renderActiveFilters();
  load(true);
}
