import { api } from '../api.js?v=11';
import { pushBackLayer } from '../backStack.js';
import { openSeriesReorderModal } from '../seriesReorderModal.js?v=2';
import {
  OWNERS,
  bindOwnerSelectors,
  coverAssetUrl,
  esc,
  getSavedSort,
  renderOwnerDots,
  renderOwnerSelector,
  saveSort,
  showToast,
} from '../utils.js?v=4';
import { renderSeriesDetailView } from './seriesDetail.js?v=14';

const SERIES_SORT_OPTIONS = [
  { value: 'name', label: 'Názov A–Z' },
  { value: 'universe', label: 'Podľa univerza / skupiny' },
  { value: 'completion', label: 'Najbližšie k dokončeniu' },
  { value: 'author', label: 'Podľa autora' },
];
const VALID_SERIES_SORTS = SERIES_SORT_OPTIONS.map((o) => o.value);
const SORT_STORAGE_KEY = 'kniznica_sort_series';

const cmpSk = (a, b) => String(a || '').localeCompare(String(b || ''), 'sk', { sensitivity: 'base' });

function cmpUniverseOrder(a, b) {
  const aNum = a.universe_order === null || a.universe_order === undefined || a.universe_order === ''
    ? null
    : Number(a.universe_order);
  const bNum = b.universe_order === null || b.universe_order === undefined || b.universe_order === ''
    ? null
    : Number(b.universe_order);
  const aHas = Number.isFinite(aNum);
  const bHas = Number.isFinite(bNum);
  if (aHas && bHas && aNum !== bNum) return aNum - bNum;
  if (aHas !== bHas) return aHas ? -1 : 1;
  return cmpSk(a.name, b.name);
}

function normalizeSearch(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function filterSeriesByQuery(series, query) {
  const q = normalizeSearch(query);
  if (!q) return series;
  return series.filter((s) => {
    const haystack = normalizeSearch(
      [s.name, s.default_author, s.universe, s.notes].filter(Boolean).join(' ')
    );
    return haystack.includes(q);
  });
}

function renderSeriesCard(s) {
  const total = s.total_works || 0;
  const pct = total ? Math.round((s.owned_works / total) * 100) : 0;
  const previews = Array.isArray(s.preview_covers) ? s.preview_covers.slice(0, 4) : [];
  const editions = Array.isArray(s.editions_summary) ? s.editions_summary : [];

  return `
    <article class="work-card" data-series-id="${s.id}">
      <div>
        <div class="work-card-head">
          <div class="work-title">${esc(s.name)}</div>
          <div class="row" style="gap:0.2rem;">${renderOwnerDots(s.owner_tags)}</div>
        </div>
        ${s.default_author ? `<div class="work-meta">${esc(s.default_author)}</div>` : ''}
        ${previews.length ? `
          <div class="series-cover-strip">
            ${previews.map((key) => `<img src="${esc(coverAssetUrl(key))}" alt="" loading="lazy">`).join('')}
          </div>
        ` : ''}
        ${editions.length ? `
          <div class="series-edition-chips">
            ${editions.map((item) => {
              const countStr = total ? `${item.owned}/${total}` : `${item.owned}`;
              const label = item.type === 'lang' ? `${item.key} ${countStr}` : `${item.key} · ${countStr}`;
              return `<button type="button" class="series-edition-chip ${item.type === 'lang' ? 'is-lang' : ''}" data-chip-series="${s.id}" data-ed-type="${esc(item.type)}" data-ed-key="${esc(item.key)}">${esc(label)}</button>`;
            }).join('')}
          </div>
        ` : ''}
      </div>
      <div>
        <div class="row-between muted" style="font-size:0.78rem;">
          <span>Doma <strong>${s.owned_works}</strong> / ${total}</span>
          <span>${pct} %</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>
    </article>
  `;
}

function buildSeriesSections(series, sort) {
  if (sort === 'completion') {
    const sorted = [...series].sort((a, b) => {
      const aTotal = a.total_works || 0;
      const bTotal = b.total_works || 0;
      const aDone = aTotal > 0 && a.owned_works >= aTotal;
      const bDone = bTotal > 0 && b.owned_works >= bTotal;
      const aRank = aDone ? 2 : (aTotal > 0 ? 0 : 1);
      const bRank = bDone ? 2 : (bTotal > 0 ? 0 : 1);
      if (aRank !== bRank) return aRank - bRank;
      if (aRank === 0) {
        const aPct = a.owned_works / aTotal;
        const bPct = b.owned_works / bTotal;
        if (bPct !== aPct) return bPct - aPct;
        const aMiss = aTotal - a.owned_works;
        const bMiss = bTotal - b.owned_works;
        if (aMiss !== bMiss) return aMiss - bMiss;
      }
      return cmpSk(a.name, b.name);
    });
    return [{ title: null, items: sorted }];
  }

  if (sort === 'universe') {
    const groups = new Map();
    const displayNames = new Map();
    for (const s of series) {
      const raw = String(s.universe || '').trim();
      const normKey = raw ? raw.toLowerCase() : '__none__';
      if (!groups.has(normKey)) {
        groups.set(normKey, []);
        displayNames.set(normKey, raw || 'Bez skupiny');
      }
      groups.get(normKey).push(s);
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === '__none__') return 1;
      if (b === '__none__') return -1;
      return cmpSk(displayNames.get(a), displayNames.get(b));
    });
    return keys.map((key) => {
      const items = groups.get(key).sort(cmpUniverseOrder);
      return {
        title: displayNames.get(key),
        universeKey: key === '__none__' ? null : key,
        items,
      };
    });
  }

  if (sort === 'author') {
    const groups = new Map();
    for (const s of series) {
      const key = String(s.default_author || '').trim() || 'Bez autora';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === 'Bez autora') return 1;
      if (b === 'Bez autora') return -1;
      return cmpSk(a, b);
    });
    return keys.map((key) => ({
      title: key,
      items: groups.get(key).sort((a, b) => cmpSk(a.name, b.name)),
    }));
  }

  const sorted = [...series].sort((a, b) => cmpSk(a.name, b.name));
  return [{ title: null, items: sorted }];
}

export function renderSeriesView(root, state, navigate) {
  const viewToken = state.viewToken;
  let selectedSeriesId = state.openSeriesId || null;
  state.openSeriesId = null;
  let sort = getSavedSort(SORT_STORAGE_KEY, 'name', VALID_SERIES_SORTS);
  let searchQuery = '';
  let savedListScrollY = 0;
  let cachedSeries = null;
  let cachedOwner = null;
  let listDirty = false;

  function closeDetailUi() {
    selectedSeriesId = null;
    if (state.viewToken === viewToken) {
      renderList({ restoreScroll: true });
    }
  }

  function openDetail(seriesId, editionFilter = null, { pushLayer = true } = {}) {
    if (pushLayer) {
      savedListScrollY = window.scrollY;
    }
    selectedSeriesId = seriesId;
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderSeriesDetailView({
      root,
      state,
      viewToken,
      seriesId: selectedSeriesId,
      initialEditionFilter: editionFilter,
      onBack: closeDetailUi,
      onMutated: () => {
        listDirty = true;
      },
      onOpenSeries: (nextSeriesId) => {
        openDetail(nextSeriesId, null, { pushLayer: false });
      },
      onAddToSeries: (prefill) => {
        state.addPrefill = prefill;
        navigate?.('add');
      },
    });
    if (pushLayer) {
      pushBackLayer('series-detail', closeDetailUi);
    }
  }

  function renderSeriesContent() {
    const contentEl = document.getElementById('series-list-content');
    const countEl = document.getElementById('series-count');
    if (!contentEl || !cachedSeries) return;

    const filtered = filterSeriesByQuery(cachedSeries, searchQuery);
    const sections = buildSeriesSections(filtered, sort);

    if (countEl) {
      countEl.textContent = searchQuery.trim()
        ? `${filtered.length} / ${cachedSeries.length} sérií`
        : `${cachedSeries.length} sérií`;
    }

    if (!cachedSeries.length) {
      contentEl.innerHTML = '<div class="empty-state">Zatiaľ nemáš žiadnu sériu.</div>';
      return;
    }

    if (!filtered.length) {
      contentEl.innerHTML = '<div class="empty-state">Žiadna séria nezodpovedá hľadaniu.</div>';
      return;
    }

    const isSearching = Boolean(searchQuery.trim());
    const reorderSections = new Map();

    contentEl.innerHTML = sections.map((sec, secIdx) => {
      const canReorder = sort === 'universe' && Boolean(sec.universeKey) && sec.items.length >= 2 && !isSearching;
      if (canReorder) reorderSections.set(String(secIdx), sec);
      return `
        <section style="margin-bottom:1.15rem;">
          ${sec.title ? `
            <div class="list-group-header list-group-header-actions" style="margin-bottom:0.55rem;">
              <span class="group-header-label">${esc(sec.title)}</span>
              ${canReorder ? `<button type="button" class="btn btn-sm group-reorder-btn" data-reorder-sec="${secIdx}">⇅ Poradie</button>` : ''}
            </div>
          ` : ''}
          <div class="series-grid">
            ${sec.items.map(renderSeriesCard).join('')}
          </div>
        </section>
      `;
    }).join('');

    contentEl.querySelectorAll('[data-reorder-sec]').forEach((btn) => {
      btn.onclick = () => {
        const sec = reorderSections.get(btn.dataset.reorderSec);
        if (!sec) return;
        openSeriesReorderModal({
          universeName: sec.title,
          seriesList: sec.items,
          onSaved: (orderedPayload) => {
            const orderMap = new Map(orderedPayload.map((item) => [item.id, item.universe_order]));
            if (cachedSeries) {
              cachedSeries = cachedSeries.map((s) => (
                orderMap.has(s.id) ? { ...s, universe_order: orderMap.get(s.id) } : s
              ));
            }
            renderSeriesContent();
          },
        });
      };
    });

    contentEl.querySelectorAll('[data-chip-series]').forEach((chip) => {
      chip.onclick = (e) => {
        e.stopPropagation();
        openDetail(Number(chip.dataset.chipSeries), {
          type: chip.dataset.edType,
          key: chip.dataset.edKey || '',
        });
      };
    });

    contentEl.querySelectorAll('[data-series-id]').forEach((card) => {
      card.onclick = () => {
        openDetail(Number(card.dataset.seriesId), null);
      };
    });
  }

  async function renderList({ restoreScroll = false, forceFetch = false } = {}) {
    const needsFetch = forceFetch || listDirty || !cachedSeries || cachedOwner !== state.owner;
    if (needsFetch) {
      root.innerHTML = `<div class="empty-state">Načítavam série…</div>`;
      const { series } = await api.listSeries(state.owner);
      if (state.viewToken !== viewToken) return;
      cachedSeries = series;
      cachedOwner = state.owner;
      listDirty = false;
    }

    root.innerHTML = `
      <div class="shelf-controls">
        <div class="search-input-wrap">
          <input id="series-search" type="search" value="${esc(searchQuery)}" placeholder="Hľadať sériu alebo autora…" autocomplete="off">
          <button type="button" id="series-search-clear" class="search-clear-btn ${searchQuery ? 'visible' : ''}" aria-label="Vymazať hľadanie">×</button>
        </div>
        <div class="controls-row">
          <div class="chip-group">
            <button type="button" class="owner-chip owner-chip-all ${!state.owner ? 'active' : ''}" data-owner="">Všetci</button>
            ${OWNERS.map((o) => `<button type="button" class="owner-chip ${state.owner === o ? 'active' : ''}" data-owner="${o}">${o}</button>`).join('')}
          </div>
          <button class="btn btn-primary btn-sm" id="toggle-new-series" type="button">+ Nová séria</button>
        </div>
        <div class="controls-row">
          <select id="series-sort" class="toolbar-select" aria-label="Zoradenie sérií">
            ${SERIES_SORT_OPTIONS.map((o) => `<option value="${o.value}" ${o.value === sort ? 'selected' : ''}>${o.label}</option>`).join('')}
          </select>
          <span id="series-count" class="result-count"></span>
        </div>
      </div>

      <form id="new-series-form" class="card stack" style="display:none;margin-bottom:0.9rem;">
        <div class="form-grid">
          <div><label>Názov série *</label><input name="name" type="text" required placeholder="napr. Úžasná Plochozem"></div>
          <div><label>Univerzum / skupina</label><input name="universe" type="text" placeholder="napr. Discworld, DC, Marvel"></div>
          <div><label>Poradie v skupine</label><input name="universe_order" type="number" step="any" placeholder="napr. 1"></div>
          <div><label>Predvolený autor</label><input name="default_author" type="text" placeholder="napr. Terry Pratchett"></div>
          <div><label>Plánovaný počet dielov</label><input name="total_planned" type="number" min="1" placeholder="napr. 41"></div>
          <div>
            <label>Vlastníci</label>
            ${renderOwnerSelector(state.owner || 'M', 'owner_tags')}
          </div>
        </div>
        <div class="row">
          <button class="btn btn-primary btn-sm" type="submit">Vytvoriť sériu</button>
          <button class="btn btn-sm" type="button" id="cancel-new-series">Zrušiť</button>
        </div>
      </form>

      <div id="series-list-content"></div>
    `;

    bindOwnerSelectors(root);
    renderSeriesContent();

    const searchInput = document.getElementById('series-search');
    const clearBtn = document.getElementById('series-search-clear');
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      clearBtn.classList.toggle('visible', Boolean(searchQuery));
      renderSeriesContent();
    });
    clearBtn.onclick = () => {
      searchQuery = '';
      searchInput.value = '';
      clearBtn.classList.remove('visible');
      renderSeriesContent();
      searchInput.focus();
    };

    root.querySelectorAll('.shelf-controls .owner-chip').forEach((btn) => {
      btn.onclick = () => {
        const clicked = btn.dataset.owner || '';
        state.owner = clicked === '' ? '' : (state.owner === clicked ? '' : clicked);
        renderList({ forceFetch: true });
      };
    });

    document.getElementById('series-sort').addEventListener('change', (e) => {
      sort = e.target.value;
      saveSort(SORT_STORAGE_KEY, sort);
      renderSeriesContent();
    });

    const form = document.getElementById('new-series-form');
    document.getElementById('toggle-new-series').onclick = () => {
      form.style.display = form.style.display === 'none' ? 'flex' : 'none';
    };
    document.getElementById('cancel-new-series').onclick = () => {
      form.style.display = 'none';
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      await api.createSeries(Object.fromEntries(fd.entries()));
      showToast('Séria vytvorená');
      renderList({ forceFetch: true });
    };

    if (restoreScroll) {
      requestAnimationFrame(() => {
        window.scrollTo({ top: savedListScrollY, behavior: 'instant' });
      });
    }
  }

  if (selectedSeriesId) {
    openDetail(selectedSeriesId, null);
  } else {
    renderList();
  }
}
