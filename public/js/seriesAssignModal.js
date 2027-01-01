import { api } from './api.js?v=10';
import { popBackLayer, pushBackLayer } from './backStack.js';
import { hidePrimaryModalUi, setPrimaryLayer } from './modals.js?v=11';
import { esc, formatBookCount, renderCover, showToast } from './utils.js?v=4';

const backdrop = () => document.getElementById('modal-backdrop');
const box = () => document.getElementById('modal-box');

function normalizeSearch(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

async function fetchAllWorks() {
  const pageSize = 80;
  const first = await api.listWorks({ limit: pageSize, offset: 0, sort: 'title' });
  const total = Number(first.total || 0);
  const works = Array.isArray(first.works) ? [...first.works] : [];

  if (total > works.length) {
    const requests = [];
    for (let offset = pageSize; offset < total; offset += pageSize) {
      requests.push(api.listWorks({ limit: pageSize, offset, sort: 'title' }));
    }
    const pages = await Promise.all(requests);
    for (const p of pages) {
      if (Array.isArray(p.works)) works.push(...p.works);
    }
  }
  return works;
}

export function openSeriesAssignModal({ series, existingWorks = [], onAssigned }) {
  const layerId = 'series-assign-modal';
  const modalBox = box();
  const modalBackdrop = backdrop();
  if (!modalBox || !modalBackdrop) return;

  let isClosed = false;
  let isSaving = false;
  let allCandidates = [];
  let searchQuery = '';
  let onlyWithoutSeries = true;
  let onlyDefaultAuthor = false;
  let autoNumber = true;

  const defaultAuthor = String(series?.default_author || '').trim();
  const normDefaultAuthor = normalizeSearch(defaultAuthor);

  const existingOrders = (existingWorks || [])
    .map((w) => (w.series_order === null || w.series_order === undefined || w.series_order === '' ? NaN : Number(w.series_order)))
    .filter((n) => Number.isFinite(n));
  const baseMaxOrder = existingOrders.length ? Math.floor(Math.max(...existingOrders)) : 0;

  // Zachováva poradie výberu: workId -> { order: number | null, manual: boolean }
  const selectedMap = new Map();

  function cleanupModalUi() {
    isClosed = true;
    modalBox.classList.remove('modal-box-assign');
    hidePrimaryModalUi();
  }

  function closeModal() {
    if (!popBackLayer(layerId)) cleanupModalUi();
  }

  function recomputeAutoOrders() {
    let nextNum = baseMaxOrder + 1;
    for (const entry of selectedMap.values()) {
      if (entry.manual) {
        if (entry.order !== null && Number.isFinite(entry.order)) {
          nextNum = Math.max(nextNum, Math.floor(entry.order) + 1);
        }
      } else {
        entry.order = nextNum;
        nextNum += 1;
      }
    }
  }

  function updateFooter() {
    const saveBtn = document.getElementById('assign-save-btn');
    const count = selectedMap.size;
    if (saveBtn) {
      saveBtn.disabled = isSaving || count === 0;
      saveBtn.textContent = isSaving ? 'Ukladám…' : `Zaradiť vybrané (${count})`;
    }
  }

  function getFilteredCandidates() {
    const q = normalizeSearch(searchQuery);
    return allCandidates.filter((w) => {
      if (onlyWithoutSeries && w.series_id !== null && w.series_id !== undefined) {
        return false;
      }
      if (onlyDefaultAuthor && normDefaultAuthor) {
        if (!w._normAuthor.includes(normDefaultAuthor)) return false;
      }
      if (q && !w._search.includes(q)) {
        return false;
      }
      return true;
    });
  }

  function renderList() {
    const listEl = document.getElementById('assign-works-list');
    const countEl = document.getElementById('assign-result-count');
    if (!listEl) return;

    const visible = getFilteredCandidates();
    if (countEl) {
      countEl.textContent = `${visible.length} z ${allCandidates.length}`;
    }

    if (!visible.length) {
      listEl.innerHTML = '<div class="empty-state" style="padding:1.5rem 1rem;">Žiadne diela nezodpovedajú filtrom.</div>';
      return;
    }

    listEl.innerHTML = visible.map((w) => {
      const entry = selectedMap.get(w.id);
      const isSelected = Boolean(entry);
      const orderVal = entry && entry.order !== null && entry.order !== undefined ? entry.order : '';
      return `
        <div class="assign-work-row ${isSelected ? 'selected' : ''}" data-assign-row="${w.id}">
          <input
            type="checkbox"
            class="assign-work-check"
            data-assign-check="${w.id}"
            ${isSelected ? 'checked' : ''}
            aria-label="Vybrať ${esc(w.title)}"
          >
          ${renderCover(w, { size: 'xs' })}
          <div class="assign-work-info">
            <div class="assign-work-title">${esc(w.title)}</div>
            <div class="assign-work-meta">
              ${w.author ? `<span>${esc(w.author)}</span>` : '<span class="muted">Bez autora</span>'}
              ${w.series_name ? `<span class="badge badge-series assign-series-tag">${esc(w.series_name)}</span>` : ''}
            </div>
          </div>
          ${isSelected && autoNumber ? `
            <div class="assign-order-wrap">
              <input
                type="number"
                step="0.5"
                class="assign-order-input"
                data-order-input="${w.id}"
                value="${esc(orderVal)}"
                placeholder="#"
                aria-label="Poradie v sérii"
                title="Poradie v sérii"
              >
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  }

  function renderShell({ loading = false, error = '' } = {}) {
    modalBox.innerHTML = `
      <div class="detail-topbar assign-modal-header">
        <div class="detail-topbar-left">
          <button id="assign-back-btn" class="icon-btn" type="button" aria-label="Späť">←</button>
          <span class="detail-topbar-title">Zaradiť existujúce diela · ${esc(series.name)}</span>
        </div>
      </div>

      ${loading ? `
        <div class="assign-modal-body">
          <div class="empty-state">Načítavam diela z knižnice…</div>
        </div>
      ` : error ? `
        <div class="assign-modal-body">
          <div class="error-banner">${esc(error)}</div>
        </div>
      ` : `
        <div class="assign-modal-controls">
          <div class="search-input-wrap">
            <input id="assign-search" type="search" value="${esc(searchQuery)}" placeholder="Hľadať podľa názvu alebo autora…" autocomplete="off">
            <button type="button" id="assign-search-clear" class="search-clear-btn ${searchQuery ? 'visible' : ''}" aria-label="Vymazať hľadanie">×</button>
          </div>
          <div class="assign-chips-row">
            <div class="chip-group">
              <button type="button" id="chip-without-series" class="filter-pill ${onlyWithoutSeries ? 'active' : ''}" aria-pressed="${onlyWithoutSeries ? 'true' : 'false'}">Iba bez série</button>
              ${defaultAuthor ? `
                <button type="button" id="chip-default-author" class="filter-pill ${onlyDefaultAuthor ? 'active' : ''}" aria-pressed="${onlyDefaultAuthor ? 'true' : 'false'}">Iba od: ${esc(defaultAuthor)}</button>
              ` : ''}
            </div>
            <span id="assign-result-count" class="result-count"></span>
          </div>
          <label class="toggle-label assign-autonumber-toggle">
            <input type="checkbox" id="assign-autonumber" ${autoNumber ? 'checked' : ''}>
            <span>Automaticky číslovať poradie</span>
          </label>
        </div>

        <div id="assign-works-list" class="assign-modal-body"></div>

        <div class="assign-modal-footer">
          <button type="button" class="btn btn-sm" id="assign-cancel-btn">Zrušiť</button>
          <button type="button" class="btn btn-primary" id="assign-save-btn" disabled>Zaradiť vybrané (0)</button>
        </div>
      `}
    `;

    document.getElementById('assign-back-btn')?.addEventListener('click', closeModal);
    document.getElementById('assign-cancel-btn')?.addEventListener('click', closeModal);

    if (loading || error) return;

    const searchInput = document.getElementById('assign-search');
    const clearBtn = document.getElementById('assign-search-clear');
    const chipNoSeries = document.getElementById('chip-without-series');
    const chipAuthor = document.getElementById('chip-default-author');
    const autoNumCheck = document.getElementById('assign-autonumber');
    const listEl = document.getElementById('assign-works-list');
    const saveBtn = document.getElementById('assign-save-btn');

    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      clearBtn.classList.toggle('visible', Boolean(searchQuery));
      renderList();
    });

    clearBtn.addEventListener('click', () => {
      searchQuery = '';
      searchInput.value = '';
      clearBtn.classList.remove('visible');
      renderList();
      searchInput.focus();
    });

    chipNoSeries.addEventListener('click', () => {
      onlyWithoutSeries = !onlyWithoutSeries;
      chipNoSeries.classList.toggle('active', onlyWithoutSeries);
      chipNoSeries.setAttribute('aria-pressed', String(onlyWithoutSeries));
      renderList();
    });

    chipAuthor?.addEventListener('click', () => {
      onlyDefaultAuthor = !onlyDefaultAuthor;
      chipAuthor.classList.toggle('active', onlyDefaultAuthor);
      chipAuthor.setAttribute('aria-pressed', String(onlyDefaultAuthor));
      renderList();
    });

    autoNumCheck.addEventListener('change', () => {
      autoNumber = autoNumCheck.checked;
      if (autoNumber) recomputeAutoOrders();
      renderList();
    });

    listEl.addEventListener('click', (e) => {
      if (e.target.closest('.assign-order-input')) return;
      const row = e.target.closest('[data-assign-row]');
      if (!row) return;
      const workId = Number(row.dataset.assignRow);
      if (selectedMap.has(workId)) {
        selectedMap.delete(workId);
      } else {
        selectedMap.set(workId, { order: null, manual: false });
      }
      if (autoNumber) recomputeAutoOrders();
      renderList();
      updateFooter();
    });

    listEl.addEventListener('input', (e) => {
      const input = e.target.closest('[data-order-input]');
      if (!input) return;
      const workId = Number(input.dataset.orderInput);
      const entry = selectedMap.get(workId);
      if (!entry) return;
      const raw = input.value.trim();
      entry.manual = true;
      if (raw === '') {
        entry.order = null;
      } else {
        const parsed = Number(raw);
        entry.order = Number.isFinite(parsed) ? parsed : null;
      }
    });

    saveBtn.addEventListener('click', async () => {
      if (isSaving || selectedMap.size === 0) return;
      isSaving = true;
      updateFooter();
      try {
        const items = [...selectedMap.entries()].map(([workId, entry]) => ({
          work_id: workId,
          series_order: autoNumber && entry.order !== null && Number.isFinite(entry.order)
            ? entry.order
            : null,
        }));
        await api.assignWorksToSeries(series.id, items);
        showToast(`Zaradené do série: ${formatBookCount(items.length)}`);
        closeModal();
        onAssigned?.();
      } catch (err) {
        isSaving = false;
        updateFooter();
        showToast(err?.message || 'Nepodarilo sa zaradiť diela');
      }
    });

    renderList();
    updateFooter();
  }

  modalBox.classList.add('modal-box-assign');
  modalBackdrop.classList.add('open');
  setPrimaryLayer(layerId);
  pushBackLayer(layerId, cleanupModalUi);
  renderShell({ loading: true });

  fetchAllWorks()
    .then((works) => {
      if (isClosed) return;
      allCandidates = works
        .filter((w) => Number(w.series_id) !== Number(series.id))
        .map((w) => ({
          ...w,
          _normAuthor: normalizeSearch(w.author),
          _search: normalizeSearch([w.title, w.original_title, w.author].filter(Boolean).join(' ')),
        }));

      if (normDefaultAuthor) {
        onlyDefaultAuthor = allCandidates.some(
          (w) => (w.series_id === null || w.series_id === undefined) && w._normAuthor.includes(normDefaultAuthor)
        );
      }

      renderShell({ loading: false });
    })
    .catch((err) => {
      if (isClosed) return;
      renderShell({ error: err?.message || 'Nepodarilo sa načítať diela z knižnice.' });
    });
}
