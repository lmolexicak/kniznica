import { api } from '../api.js?v=4';
import { popBackLayer, pushBackLayer } from '../backStack.js';
import { openWorkModal } from '../modals.js?v=4';
import {
  OWNERS,
  bindOwnerSelectors,
  coverAssetUrl,
  esc,
  getSavedSort,
  renderCover,
  renderOwnerDots,
  renderOwnerSelector,
  saveSort,
  showToast,
} from '../utils.js?v=4';

const SERIES_SORT_OPTIONS = [
  { value: 'name', label: 'Názov A–Z' },
  { value: 'completion', label: 'Najbližšie k dokončeniu' },
  { value: 'author', label: 'Podľa autora' },
];
const VALID_SERIES_SORTS = SERIES_SORT_OPTIONS.map((o) => o.value);
const SORT_STORAGE_KEY = 'kniznica_sort_series';

const cmpSk = (a, b) => String(a || '').localeCompare(String(b || ''), 'sk', { sensitivity: 'base' });

function renderSeriesCard(s) {
  const total = s.total_works || 0;
  const pct = total ? Math.round((s.owned_works / total) * 100) : 0;
  const previews = Array.isArray(s.preview_covers) ? s.preview_covers.slice(0, 4) : [];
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

  const groups = new Map();
  for (const s of series) {
    const key = String(s.universe || '').trim() || 'Ostatné série';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === 'Ostatné série') return 1;
    if (b === 'Ostatné série') return -1;
    return cmpSk(a, b);
  });
  return keys.map((key) => ({
    title: key,
    items: groups.get(key).sort((a, b) => cmpSk(a.name, b.name)),
  }));
}

export function renderSeriesView(root, state) {
  const viewToken = state.viewToken;
  let selectedSeriesId = state.openSeriesId || null;
  state.openSeriesId = null;
  let sort = getSavedSort(SORT_STORAGE_KEY, 'name', VALID_SERIES_SORTS);
  let detailFilter = 'all';

  function closeDetailUi() {
    selectedSeriesId = null;
    detailFilter = 'all';
    if (state.viewToken === viewToken) {
      renderList();
    }
  }

  async function renderList() {
    root.innerHTML = `<div class="empty-state">Načítavam série…</div>`;
    const { series } = await api.listSeries(state.owner);
    if (state.viewToken !== viewToken) return;
    const sections = buildSeriesSections(series, sort);

    root.innerHTML = `
      <div class="shelf-controls">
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
          <span class="result-count">${series.length} sérií</span>
        </div>
      </div>

      <form id="new-series-form" class="card stack" style="display:none;margin-bottom:0.9rem;">
        <div class="form-grid">
          <div><label>Názov série *</label><input name="name" type="text" required placeholder="napr. Úžasná Plochozem"></div>
          <div><label>Univerzum / skupina</label><input name="universe" type="text" placeholder="napr. Discworld, DC, Marvel"></div>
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

      ${series.length ? sections.map((sec) => `
        <section style="margin-bottom:1.15rem;">
          ${sec.title ? `<div class="list-group-header" style="margin-bottom:0.55rem;"><span class="group-header-label">${esc(sec.title)}</span></div>` : ''}
          <div class="series-grid">
            ${sec.items.map(renderSeriesCard).join('')}
          </div>
        </section>
      `).join('') : '<div class="empty-state">Zatiaľ nemáš žiadnu sériu.</div>'}
    `;

    bindOwnerSelectors(root);

    root.querySelectorAll('.shelf-controls .owner-chip').forEach((btn) => {
      btn.onclick = () => {
        const clicked = btn.dataset.owner || '';
        state.owner = clicked === '' ? '' : (state.owner === clicked ? '' : clicked);
        renderList();
      };
    });

    document.getElementById('series-sort').addEventListener('change', (e) => {
      sort = e.target.value;
      saveSort(SORT_STORAGE_KEY, sort);
      renderList();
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
      renderList();
    };

    root.querySelectorAll('[data-series-id]').forEach((card) => {
      card.onclick = () => {
        selectedSeriesId = Number(card.dataset.seriesId);
        detailFilter = 'all';
        renderDetail();
      };
    });
  }

  async function renderDetail() {
    root.innerHTML = `<div class="empty-state">Načítavam sériu…</div>`;
    const { series, works } = await api.getSeries(selectedSeriesId);
    if (state.viewToken !== viewToken) return;
    const total = series.total_works || works.length;
    const pct = total ? Math.round((series.owned_works / total) * 100) : 0;
    const visibleWorks = detailFilter === 'missing' ? works.filter((w) => !w.has_owned) : works;

    root.innerHTML = `
      <div class="series-detail-header">
        <button class="icon-btn" id="back-to-series" type="button" aria-label="Späť na série">←</button>
        <div style="flex:1;min-width:0;">
          <h2 class="series-detail-title">${esc(series.name)}</h2>
          ${series.default_author ? `<div class="muted">${esc(series.default_author)}</div>` : ''}
        </div>
        <div class="row" style="gap:0.25rem;">${renderOwnerDots(series.owner_tags)}</div>
      </div>

      <div class="card" style="margin-bottom:0.85rem;">
        <div class="row-between muted" style="font-size:0.82rem;">
          <span>Doma <strong>${series.owned_works}</strong> / ${total} · <strong>${pct} %</strong></span>
          <span>Chýba: ${series.missing_works}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>

        <div class="row-between" style="margin-top:0.75rem;">
          <div class="chip-group">
            <button type="button" class="filter-pill ${detailFilter === 'all' ? 'active' : ''}" data-series-filter="all">Všetky diely (${works.length})</button>
            <button type="button" class="filter-pill ${detailFilter === 'missing' ? 'active' : ''}" data-series-filter="missing">Iba chýbajúce (${series.missing_works})</button>
          </div>
          <button class="btn btn-sm btn-danger" id="delete-series-btn" type="button">Zmazať</button>
        </div>

        <details class="details-block" style="margin-top:0.75rem;">
          <summary>+ Vygenerovať chýbajúce sloty (1..N)</summary>
          <form id="gen-slots-form" class="row">
            <input name="from" type="number" value="1" min="0" style="width:80px;" placeholder="Od">
            <input name="to" type="number" value="${series.total_planned || 10}" min="1" style="width:80px;" placeholder="Do">
            <input name="prefix" type="text" value="${esc(series.name)}" style="flex:1;min-width:140px;" placeholder="Prefix názvu">
            <button class="btn btn-primary btn-sm" type="submit">Vygenerovať</button>
          </form>
        </details>
      </div>

      ${visibleWorks.length ? `
        <div class="cover-grid">
          ${visibleWorks.map((w) => {
            const label = w.series_label || (w.series_order !== null ? String(w.series_order) : '—');
            if (w.has_owned) {
              return `
                <article class="cover-tile" data-work-id="${w.id}">
                  <div class="cover-tile-media">
                    ${renderCover(w, { size: 'fill' })}
                    <span class="cover-tile-badge cover-tile-badge-emerald">#${esc(label)}</span>
                  </div>
                  <div class="cover-tile-title">${esc(w.title)}</div>
                </article>
              `;
            }
            return `
              <article class="cover-tile cover-tile-ghost">
                <div class="cover-tile-media" data-work-id="${w.id}">
                  ${renderCover(w, { size: 'fill', ghost: true })}
                  <span class="cover-tile-badge cover-tile-badge-muted">#${esc(label)}</span>
                </div>
                <div class="cover-tile-title" data-work-id="${w.id}">${esc(w.title)}</div>
                <button class="btn btn-primary btn-sm tile-quick-own" data-quick-own="${w.id}" type="button">+ Mám</button>
              </article>
            `;
          }).join('')}
        </div>
      ` : '<div class="empty-state">Žiadne diely pre tento filter.</div>'}
    `;

    document.getElementById('back-to-series').onclick = () => {
      if (!popBackLayer('series-detail')) closeDetailUi();
    };

    root.querySelectorAll('[data-series-filter]').forEach((btn) => {
      btn.onclick = () => {
        detailFilter = btn.dataset.seriesFilter;
        renderDetail();
      };
    });

    document.getElementById('delete-series-btn').onclick = async () => {
      if (!confirm(`Zmazať sériu "${series.name}"? (Samotné knihy zostanú v knižnici.)`)) return;
      await api.deleteSeries(series.id);
      showToast('Séria zmazaná');
      if (!popBackLayer('series-detail')) closeDetailUi();
    };

    document.getElementById('gen-slots-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await api.generateSlots(series.id, Object.fromEntries(fd.entries()));
      showToast(`Vytvorené sloty: ${res.created}, preskočené: ${res.skipped}`);
      renderDetail();
    };

    root.querySelectorAll('[data-work-id]').forEach((el) => {
      el.onclick = () => openWorkModal(Number(el.dataset.workId), renderDetail);
    });

    root.querySelectorAll('[data-quick-own]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        const workId = Number(btn.dataset.quickOwn);
        await api.createCopy({ work_id: workId, status: 'owned', language: 'SK' });
        showToast('Pridané do zbierky (Doma)');
        renderDetail();
      };
    });

    pushBackLayer('series-detail', closeDetailUi);
  }

  if (selectedSeriesId) {
    renderDetail();
  } else {
    renderList();
  }
}
