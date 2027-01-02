import { api } from '../api.js?v=11';
import { popBackLayer } from '../backStack.js';
import { openWorkModal } from '../modals.js?v=11';
import { openSeriesAssignModal } from '../seriesAssignModal.js?v=2';
import { openSeriesReorderModal } from '../seriesReorderModal.js?v=2';
import {
  bindOwnerSelectors,
  esc,
  renderCover,
  renderOwnerDots,
  renderOwnerSelector,
  showToast,
} from '../utils.js?v=4';

function buildEditionChips(works) {
  const langWorks = new Map();
  const editionWorks = new Map();
  const editionLangCounts = new Map();

  for (const w of works) {
    const copies = Array.isArray(w.copies) ? w.copies : [];
    for (const c of copies) {
      if (c.status !== 'owned') continue;
      const lang = String(c.language || '').trim().toUpperCase();
      if (lang) {
        if (!langWorks.has(lang)) langWorks.set(lang, new Set());
        langWorks.get(lang).add(w.id);
      }
      const ed = String(c.edition_label || '').trim();
      if (ed) {
        if (!editionWorks.has(ed)) editionWorks.set(ed, new Set());
        editionWorks.get(ed).add(w.id);
        if (lang) {
          if (!editionLangCounts.has(ed)) editionLangCounts.set(ed, new Map());
          const counts = editionLangCounts.get(ed);
          counts.set(lang, (counts.get(lang) || 0) + 1);
        }
      }
    }
  }

  const chips = [];
  if (langWorks.size > 1) {
    const langs = [...langWorks.entries()]
      .map(([key, set]) => ({ type: 'lang', key, owned: set.size }))
      .sort((a, b) => b.owned - a.owned || a.key.localeCompare(b.key, 'sk'));
    chips.push(...langs);
  }

  const editions = [...editionWorks.entries()]
    .filter(([, set]) => set.size >= 2)
    .map(([key, set]) => ({ type: 'edition', key, owned: set.size }))
    .sort((a, b) => b.owned - a.owned || a.key.localeCompare(b.key, 'sk'));
  chips.push(...editions);

  const editionLangMap = new Map();
  for (const [ed, counts] of editionLangCounts.entries()) {
    let bestLang = 'SK';
    let bestCount = -1;
    for (const [lang, count] of counts.entries()) {
      if (count > bestCount) {
        bestLang = lang;
        bestCount = count;
      }
    }
    editionLangMap.set(ed, bestLang);
  }

  return { chips, editionLangMap };
}

function matchesEditionFilter(copy, filter) {
  if (!copy || copy.status !== 'owned') return false;
  if (!filter || filter.type === 'all') return true;
  if (filter.type === 'lang') {
    return String(copy.language || '').trim().toUpperCase() === filter.key;
  }
  if (filter.type === 'edition') {
    return String(copy.edition_label || '').trim() === filter.key;
  }
  return true;
}

export function renderSeriesDetailView({
  root,
  state,
  viewToken,
  seriesId,
  initialEditionFilter = null,
  onBack,
  onMutated,
  onOpenSeries,
  onAddToSeries,
}) {
  let detailFilter = 'all';
  let editionFilter = initialEditionFilter && initialEditionFilter.type !== 'all'
    ? { type: initialEditionFilter.type, key: initialEditionFilter.key }
    : { type: 'all', key: '' };
  let seriesData = null;
  let showEditSeries = false;
  let showGenSlots = false;
  let showUniverseList = false;
  let loadSeq = 0;

  async function loadAndRender() {
    const seq = ++loadSeq;
    if (!seriesData) {
      root.innerHTML = `<div class="empty-state">Načítavam sériu…</div>`;
    }
    const data = await api.getSeries(seriesId);
    if (state.viewToken !== viewToken || seq !== loadSeq) return;
    seriesData = data;
    renderUi();
  }

  function renderUi() {
    if (state.viewToken !== viewToken || !seriesData) return;
    const { series, works, universe_series: universeSeries = [] } = seriesData;
    const { chips, editionLangMap } = buildEditionChips(works);

    if (
      editionFilter.type !== 'all'
      && !chips.some((c) => c.type === editionFilter.type && c.key === editionFilter.key)
    ) {
      editionFilter = { type: 'all', key: '' };
    }

    const workStates = works.map((w) => {
      const copies = Array.isArray(w.copies) ? w.copies : [];
      const matchingCopy =
        copies.find((c) => matchesEditionFilter(c, editionFilter) && c.cover_r2_key)
        || copies.find((c) => matchesEditionFilter(c, editionFilter))
        || null;
      return { work: w, matchingCopy, isOwned: Boolean(matchingCopy) };
    });

    const ownedCount = workStates.filter((x) => x.isOwned).length;
    const total = series.total_works || works.length;
    const pct = total ? Math.round((ownedCount / total) * 100) : 0;
    const missingCount = works.length - ownedCount;
    const visible = detailFilter === 'missing'
      ? workStates.filter((x) => !x.isOwned)
      : workStates;

    const subtitle = [series.universe, series.default_author].filter(Boolean).join(' · ');
    const currentUniverseIdx = universeSeries.findIndex((u) => u.id === series.id);
    const prevUniverseSeries = currentUniverseIdx > 0 ? universeSeries[currentUniverseIdx - 1] : null;
    const nextUniverseSeries =
      currentUniverseIdx >= 0 && currentUniverseIdx < universeSeries.length - 1
        ? universeSeries[currentUniverseIdx + 1]
        : null;

    root.innerHTML = `
      <div class="series-detail-header">
        <button class="icon-btn" id="back-to-series" type="button" aria-label="Späť na série">←</button>
        <div style="flex:1;min-width:0;">
          <h2 class="series-detail-title">${esc(series.name)}</h2>
          ${subtitle ? `<div class="muted">${esc(subtitle)}</div>` : ''}
        </div>
        <div class="row" style="gap:0.25rem;">${renderOwnerDots(series.owner_tags)}</div>
        <div class="menu-wrap">
          <button id="series-more-btn" class="icon-btn" type="button" aria-label="Ďalšie akcie" aria-haspopup="menu" aria-expanded="false">⋮</button>
          <div id="series-more-menu" class="topbar-menu" role="menu">
            <button id="series-edit-toggle" class="menu-item" type="button" role="menuitem">
              <span class="menu-item-icon">✎</span>
              <span>Upraviť sériu</span>
            </button>
            <button id="series-add-book-btn" class="menu-item" type="button" role="menuitem">
              <span class="menu-item-icon">+</span>
              <span>Pridať novú knihu</span>
            </button>
            <button id="series-assign-works-btn" class="menu-item" type="button" role="menuitem">
              <span class="menu-item-icon">☑</span>
              <span>Zaradiť existujúce diela</span>
            </button>
            <button id="series-gen-slots-toggle" class="menu-item" type="button" role="menuitem">
              <span class="menu-item-icon">▤</span>
              <span>Vygenerovať chýbajúce sloty (1..N)</span>
            </button>
            <button id="delete-series-btn" class="menu-item menu-item-danger" type="button" role="menuitem">
              <span class="menu-item-icon">🗑</span>
              <span>Zmazať</span>
            </button>
          </div>
        </div>
      </div>

      ${showEditSeries ? `
        <form id="edit-series-form" class="card stack" style="margin-bottom:0.85rem;">
          <div class="row-between">
            <strong style="font-size:0.86rem;">Upraviť sériu</strong>
            <button type="button" class="icon-btn" id="close-edit-series" aria-label="Zavrieť" style="width:28px;height:28px;font-size:1rem;">×</button>
          </div>
          <div class="form-grid">
            <div><label>Názov série *</label><input name="name" type="text" required value="${esc(series.name || '')}"></div>
            <div><label>Univerzum / skupina</label><input name="universe" type="text" value="${esc(series.universe || '')}" placeholder="napr. Discworld, DC, Marvel"></div>
            <div><label>Poradie v skupine</label><input name="universe_order" type="number" step="any" value="${esc(series.universe_order ?? '')}" placeholder="napr. 1"></div>
            <div><label>Predvolený autor</label><input name="default_author" type="text" value="${esc(series.default_author || '')}" placeholder="napr. Terry Pratchett"></div>
            <div><label>Plánovaný počet dielov</label><input name="total_planned" type="number" min="1" value="${esc(series.total_planned ?? '')}" placeholder="napr. 41"></div>
            <div>
              <label>Vlastníci</label>
              ${renderOwnerSelector(series.owner_tags || 'M', 'owner_tags')}
            </div>
            <div><label>Poznámka</label><input name="notes" type="text" value="${esc(series.notes || '')}" placeholder="Voliteľná poznámka k sérii"></div>
          </div>
          <div class="row">
            <button class="btn btn-primary btn-sm" type="submit">Uložiť zmeny</button>
            <button class="btn btn-sm" type="button" id="cancel-edit-series">Zrušiť</button>
          </div>
        </form>
      ` : ''}

      ${showGenSlots ? `
        <form id="gen-slots-form" class="card stack" style="margin-bottom:0.85rem;">
          <div class="row-between">
            <strong style="font-size:0.86rem;">Vygenerovať chýbajúce sloty (1..N)</strong>
            <button type="button" class="icon-btn" id="close-gen-slots" aria-label="Zavrieť" style="width:28px;height:28px;font-size:1rem;">×</button>
          </div>
          <div class="row">
            <input name="from" type="number" value="1" min="0" style="width:80px;" placeholder="Od">
            <input name="to" type="number" value="${series.total_planned || 10}" min="1" style="width:80px;" placeholder="Do">
            <input name="prefix" type="text" value="${esc(series.name)}" style="flex:1;min-width:140px;" placeholder="Prefix názvu">
            <button class="btn btn-primary btn-sm" type="submit">Vygenerovať</button>
          </div>
        </form>
      ` : ''}

      ${universeSeries.length >= 2 ? `
        <div class="card universe-nav-card" style="margin-bottom:0.85rem;">
          <div class="universe-nav-head ${showUniverseList ? 'is-open' : ''}">
            <button type="button" class="universe-nav-toggle" id="detail-universe-toggle" aria-expanded="${showUniverseList ? 'true' : 'false'}">
              <span class="universe-nav-label">${esc(series.universe)}</span>
              <span class="universe-nav-pos">${currentUniverseIdx >= 0 ? `${currentUniverseIdx + 1}/${universeSeries.length}` : universeSeries.length}</span>
              <span class="universe-nav-caret" aria-hidden="true">${showUniverseList ? '▴' : '▾'}</span>
            </button>
            <div class="universe-nav-actions">
              <button type="button" class="icon-btn universe-step-btn" id="detail-universe-prev" aria-label="Predchádzajúca séria v univerze" title="${prevUniverseSeries ? esc(prevUniverseSeries.name) : ''}" ${prevUniverseSeries ? '' : 'disabled'}>‹</button>
              <button type="button" class="icon-btn universe-step-btn" id="detail-universe-next" aria-label="Ďalšia séria v univerze" title="${nextUniverseSeries ? esc(nextUniverseSeries.name) : ''}" ${nextUniverseSeries ? '' : 'disabled'}>›</button>
              <button type="button" class="btn btn-sm group-reorder-btn" id="detail-reorder-universe-btn" title="Zmeniť poradie sérií v skupine">⇅</button>
            </div>
          </div>
          ${showUniverseList ? `
            <div class="universe-nav-pills" role="navigation" aria-label="Série v univerze">
              ${universeSeries.map((u, idx) => {
                const isCurrent = u.id === series.id;
                return `<button type="button" class="filter-pill ${isCurrent ? 'active' : ''}" data-universe-series-id="${u.id}" ${isCurrent ? 'aria-current="page"' : ''}>${idx + 1}. ${esc(u.name)}</button>`;
              }).join('')}
            </div>
          ` : ''}
        </div>
      ` : ''}

      <div class="card" style="margin-bottom:0.85rem;">
        <div class="row-between muted" style="font-size:0.82rem;">
          <span>Doma <strong>${ownedCount}</strong> / ${total} · <strong>${pct} %</strong></span>
          <span>Chýba: ${missingCount}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        ${series.notes ? `<div class="muted" style="font-size:0.82rem;margin-top:0.5rem;">${esc(series.notes)}</div>` : ''}

        ${chips.length ? `
          <div class="edition-filter-bar" role="tablist" aria-label="Filter vydaní a jazykov">
            <button type="button" class="filter-pill ${editionFilter.type === 'all' ? 'active' : ''}" data-ed-type="all" data-ed-key="">Všetky vydania</button>
            ${chips.map((c) => {
              const isActive = editionFilter.type === c.type && editionFilter.key === c.key;
              return `<button type="button" class="filter-pill ${isActive ? 'active' : ''}" data-ed-type="${esc(c.type)}" data-ed-key="${esc(c.key)}">${esc(c.key)}</button>`;
            }).join('')}
          </div>
        ` : ''}

        <div class="chip-group" style="margin-top:0.65rem;">
          <button type="button" class="filter-pill ${detailFilter === 'all' ? 'active' : ''}" data-series-filter="all">Všetky diely (${works.length})</button>
          <button type="button" class="filter-pill ${detailFilter === 'missing' ? 'active' : ''}" data-series-filter="missing">Iba chýbajúce (${missingCount})</button>
        </div>
      </div>

      ${visible.length ? `
        <div class="cover-grid">
          ${visible.map(({ work: w, matchingCopy, isOwned }) => {
            const label = w.series_label || (w.series_order !== null ? String(w.series_order) : '—');
            if (isOwned) {
              const coverKey = editionFilter.type !== 'all'
                ? (matchingCopy?.cover_r2_key || w.display_cover_r2_key || w.cover_r2_key || null)
                : (w.display_cover_r2_key || w.cover_r2_key || null);
              return `
                <article class="cover-tile" data-work-id="${w.id}">
                  <div class="cover-tile-media">
                    ${renderCover(w, { size: 'fill', coverKey })}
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
      ` : `
        <div class="empty-state">
          <div>${works.length === 0 ? 'Žiadne diely v tejto sérii.' : 'Žiadne diely pre tento filter.'}</div>
          ${works.length === 0 ? `
            <div style="margin-top:0.7rem;">
              <button type="button" id="series-empty-assign-btn" class="btn btn-primary btn-sm">+ Zaradiť existujúce diela</button>
            </div>
          ` : ''}
        </div>
      `}
    `;

    document.getElementById('back-to-series').onclick = () => {
      if (!popBackLayer('series-detail')) onBack?.();
    };

    const moreBtn = document.getElementById('series-more-btn');
    const moreMenu = document.getElementById('series-more-menu');
    const closeMoreMenu = () => {
      moreMenu.classList.remove('open');
      moreBtn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', handleOutsideMenuClick);
    };
    const handleOutsideMenuClick = (e) => {
      if (!e.target.closest('#series-more-menu') && !e.target.closest('#series-more-btn')) {
        closeMoreMenu();
      }
    };
    moreBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = !moreMenu.classList.contains('open');
      if (willOpen) {
        moreMenu.classList.add('open');
        moreBtn.setAttribute('aria-expanded', 'true');
        document.addEventListener('click', handleOutsideMenuClick);
      } else {
        closeMoreMenu();
      }
    };

    document.getElementById('series-edit-toggle').onclick = () => {
      closeMoreMenu();
      showEditSeries = !showEditSeries;
      if (showEditSeries) showGenSlots = false;
      renderUi();
    };

    if (showEditSeries) {
      bindOwnerSelectors(root);
      const closeEdit = () => {
        showEditSeries = false;
        renderUi();
      };
      document.getElementById('close-edit-series')?.addEventListener('click', closeEdit);
      document.getElementById('cancel-edit-series')?.addEventListener('click', closeEdit);
      document.getElementById('edit-series-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target;
        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const fd = new FormData(form);
          await api.updateSeries(series.id, Object.fromEntries(fd.entries()));
          showToast('Séria upravená');
          showEditSeries = false;
          onMutated?.();
          loadAndRender();
        } catch (err) {
          showToast(err.message || 'Nepodarilo sa uložiť sériu');
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }

    document.getElementById('series-add-book-btn').onclick = () => {
      closeMoreMenu();
      const orders = works
        .map((w) => Number(w.series_order))
        .filter((n) => Number.isFinite(n));
      const nextOrder = orders.length ? Math.max(...orders) + 1 : 1;
      onAddToSeries?.({
        series_id: series.id,
        author: series.default_author || '',
        series_order: nextOrder,
        owner_tags: series.owner_tags || '',
      });
    };

    const handleOpenAssignModal = () => {
      closeMoreMenu();
      openSeriesAssignModal({
        series,
        existingWorks: works,
        onAssigned: () => {
          onMutated?.();
          loadAndRender();
        },
      });
    };

    document.getElementById('series-assign-works-btn').onclick = handleOpenAssignModal;
    document.getElementById('series-empty-assign-btn')?.addEventListener('click', handleOpenAssignModal);

    document.getElementById('series-gen-slots-toggle').onclick = () => {
      closeMoreMenu();
      showGenSlots = !showGenSlots;
      if (showGenSlots) showEditSeries = false;
      renderUi();
    };

    document.getElementById('close-gen-slots')?.addEventListener('click', () => {
      showGenSlots = false;
      renderUi();
    });

    document.getElementById('delete-series-btn').onclick = async () => {
      closeMoreMenu();
      if (!confirm(`Zmazať sériu "${series.name}"? (Samotné knihy zostanú v knižnici.)`)) return;
      await api.deleteSeries(series.id);
      showToast('Séria zmazaná');
      onMutated?.();
      if (!popBackLayer('series-detail')) onBack?.();
    };

    document.getElementById('gen-slots-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await api.generateSlots(series.id, Object.fromEntries(fd.entries()));
      showToast(`Vytvorené sloty: ${res.created}, preskočené: ${res.skipped}`);
      showGenSlots = false;
      onMutated?.();
      loadAndRender();
    });

    document.getElementById('detail-universe-toggle')?.addEventListener('click', () => {
      showUniverseList = !showUniverseList;
      renderUi();
    });

    document.getElementById('detail-universe-prev')?.addEventListener('click', () => {
      if (prevUniverseSeries) onOpenSeries?.(prevUniverseSeries.id);
    });

    document.getElementById('detail-universe-next')?.addEventListener('click', () => {
      if (nextUniverseSeries) onOpenSeries?.(nextUniverseSeries.id);
    });

    document.getElementById('detail-reorder-universe-btn')?.addEventListener('click', () => {
      openSeriesReorderModal({
        universeName: series.universe || 'Skupina',
        seriesList: universeSeries,
        onSaved: () => {
          onMutated?.();
          loadAndRender();
        },
      });
    });

    root.querySelectorAll('[data-universe-series-id]').forEach((btn) => {
      btn.onclick = () => {
        const targetId = Number(btn.dataset.universeSeriesId);
        if (targetId && targetId !== series.id) {
          onOpenSeries?.(targetId);
        }
      };
    });

    root.querySelectorAll('[data-ed-type]').forEach((btn) => {
      btn.onclick = () => {
        editionFilter = { type: btn.dataset.edType, key: btn.dataset.edKey || '' };
        renderUi();
      };
    });

    root.querySelectorAll('[data-series-filter]').forEach((btn) => {
      btn.onclick = () => {
        detailFilter = btn.dataset.seriesFilter;
        renderUi();
      };
    });

    root.querySelectorAll('[data-work-id]').forEach((el) => {
      el.onclick = () => openWorkModal(Number(el.dataset.workId), () => {
        onMutated?.();
        loadAndRender();
      });
    });

    root.querySelectorAll('[data-quick-own]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        const workId = Number(btn.dataset.quickOwn);
        const payload = { work_id: workId, status: 'owned', language: 'SK' };
        if (editionFilter.type === 'lang') {
          payload.language = editionFilter.key;
        } else if (editionFilter.type === 'edition') {
          payload.edition_label = editionFilter.key;
          payload.language = editionLangMap.get(editionFilter.key) || 'SK';
        }
        await api.createCopy(payload);
        showToast(
          editionFilter.type === 'all'
            ? 'Pridané do zbierky (Doma)'
            : `Pridané do zbierky (${editionFilter.key})`
        );
        onMutated?.();
        loadAndRender();
      };
    });
  }

  loadAndRender();
}
