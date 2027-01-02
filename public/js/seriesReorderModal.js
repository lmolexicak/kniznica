import { api } from './api.js?v=11';
import { popBackLayer, pushBackLayer } from './backStack.js';
import { hidePrimaryModalUi, setPrimaryLayer } from './modals.js?v=11';
import { esc, showToast } from './utils.js?v=4';

const backdrop = () => document.getElementById('modal-backdrop');
const box = () => document.getElementById('modal-box');
const cmpSk = (a, b) => String(a || '').localeCompare(String(b || ''), 'sk', { sensitivity: 'base' });

export function openSeriesReorderModal({ universeName, seriesList = [], onSaved }) {
  const layerId = 'series-reorder-modal';
  const modalBox = box();
  const modalBackdrop = backdrop();
  if (!modalBox || !modalBackdrop) return;

  let items = seriesList.map((s) => ({ ...s }));
  let isSaving = false;
  let dragState = null;

  function cleanupModalUi() {
    dragState = null;
    modalBox.classList.remove('modal-box-assign');
    hidePrimaryModalUi();
  }

  function closeModal() {
    if (!popBackLayer(layerId)) cleanupModalUi();
  }

  function moveItem(fromIdx, toIdx) {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= items.length || toIdx >= items.length) {
      return;
    }
    const [moved] = items.splice(fromIdx, 1);
    items.splice(toIdx, 0, moved);
    renderRows();
  }

  function updateRowMeta(listEl) {
    const rows = [...listEl.querySelectorAll('.reorder-row')];
    rows.forEach((row, idx) => {
      row.dataset.index = String(idx);
      const rankEl = row.querySelector('.reorder-rank');
      if (rankEl) rankEl.textContent = String(idx + 1);
      const upBtn = row.querySelector('[data-move="up"]');
      const downBtn = row.querySelector('[data-move="down"]');
      if (upBtn) upBtn.disabled = idx === 0;
      if (downBtn) downBtn.disabled = idx === rows.length - 1;
    });
  }

  function renderRows() {
    const listEl = document.getElementById('reorder-series-list');
    if (!listEl) return;

    listEl.innerHTML = items.map((s, idx) => {
      const total = s.total_works || s.works_count || 0;
      const owned = s.owned_works ?? null;
      const metaParts = [];
      if (s.default_author) metaParts.push(s.default_author);
      if (owned !== null && total > 0) metaParts.push(`Doma ${owned}/${total}`);
      const meta = metaParts.join(' · ');

      return `
        <div class="reorder-row" data-series-id="${s.id}" data-index="${idx}">
          <button type="button" class="reorder-handle" aria-label="Presunúť sériu" title="Potiahni pre zmenu poradia">⠿</button>
          <span class="reorder-rank">${idx + 1}</span>
          <div class="reorder-info">
            <div class="reorder-title">${esc(s.name)}</div>
            ${meta ? `<div class="reorder-meta">${esc(meta)}</div>` : ''}
          </div>
          <div class="reorder-arrows">
            <button type="button" class="icon-btn reorder-arrow-btn" data-move="up" aria-label="Posunúť hore" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="icon-btn reorder-arrow-btn" data-move="down" aria-label="Posunúť dole" ${idx === items.length - 1 ? 'disabled' : ''}>↓</button>
          </div>
        </div>
      `;
    }).join('');
  }

  function bindListInteractions(listEl) {
    listEl.addEventListener('click', (e) => {
      const arrowBtn = e.target.closest('[data-move]');
      if (!arrowBtn) return;
      const row = arrowBtn.closest('.reorder-row');
      if (!row) return;
      const idx = Number(row.dataset.index);
      if (arrowBtn.dataset.move === 'up') moveItem(idx, idx - 1);
      if (arrowBtn.dataset.move === 'down') moveItem(idx, idx + 1);
    });

    // Pointer capture na listEl (nie na handle/row), lebo insertBefore pri posune hore
    // dočasne odpojí row z DOM a zrušilo by pointer capture na row/handle.
    listEl.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.reorder-handle');
      if (!handle) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const row = handle.closest('.reorder-row');
      if (!row) return;

      e.preventDefault();
      try {
        listEl.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore
      }
      row.classList.add('is-dragging');
      listEl.classList.add('is-reordering');
      dragState = {
        pointerId: e.pointerId,
        row,
      };
    });

    listEl.addEventListener('pointermove', (e) => {
      if (!dragState || dragState.pointerId !== e.pointerId) return;
      e.preventDefault();

      const { row } = dragState;
      const listRect = listEl.getBoundingClientRect();
      const edge = 40;
      if (e.clientY < listRect.top + edge) {
        listEl.scrollTop -= 12;
      } else if (e.clientY > listRect.bottom - edge) {
        listEl.scrollTop += 12;
      }

      // Opakovaný posun, aby rýchly pohyb myšou/prstom plynulo preskočil aj viac riadkov
      let movedAny = false;
      for (let guard = 0; guard < items.length; guard++) {
        const rows = [...listEl.querySelectorAll('.reorder-row')];
        const currentIdx = rows.indexOf(row);
        if (currentIdx === -1) break;

        if (currentIdx > 0) {
          const prevRow = rows[currentIdx - 1];
          const prevRect = prevRow.getBoundingClientRect();
          if (e.clientY < prevRect.top + prevRect.height / 2) {
            listEl.insertBefore(row, prevRow);
            const [moved] = items.splice(currentIdx, 1);
            items.splice(currentIdx - 1, 0, moved);
            movedAny = true;
            continue;
          }
        }

        if (currentIdx < rows.length - 1) {
          const nextRow = rows[currentIdx + 1];
          const nextRect = nextRow.getBoundingClientRect();
          if (e.clientY > nextRect.top + nextRect.height / 2) {
            listEl.insertBefore(nextRow, row);
            const [moved] = items.splice(currentIdx, 1);
            items.splice(currentIdx + 1, 0, moved);
            movedAny = true;
            continue;
          }
        }

        break;
      }

      if (movedAny) {
        updateRowMeta(listEl);
      }
    });

    const endDrag = (e) => {
      if (!dragState || dragState.pointerId !== e.pointerId) return;
      dragState.row.classList.remove('is-dragging');
      listEl.classList.remove('is-reordering');
      try {
        if (listEl.hasPointerCapture?.(e.pointerId)) {
          listEl.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      dragState = null;
    };

    listEl.addEventListener('pointerup', endDrag);
    listEl.addEventListener('pointercancel', endDrag);
  }

  modalBox.classList.add('modal-box-assign');
  modalBox.innerHTML = `
    <div class="detail-topbar assign-modal-header">
      <div class="detail-topbar-left">
        <button id="reorder-close-btn" class="icon-btn" type="button" aria-label="Zavrieť">←</button>
        <span class="detail-topbar-title">Poradie · ${esc(universeName)}</span>
      </div>
      <button id="reorder-az-btn" class="btn btn-sm" type="button" title="Zoradiť podľa abecedy">A–Z</button>
    </div>

    <div class="muted" style="font-size:0.78rem;margin-bottom:0.45rem;">
      Potiahni za <strong>⠿</strong> alebo použi šípky <strong>↑ ↓</strong> a ulož poradie.
    </div>

    <div id="reorder-series-list" class="assign-modal-body"></div>

    <div class="assign-modal-footer">
      <button id="reorder-cancel-btn" class="btn btn-sm" type="button">Zrušiť</button>
      <button id="reorder-save-btn" class="btn btn-primary btn-sm" type="button">Uložiť poradie</button>
    </div>
  `;

  const listEl = document.getElementById('reorder-series-list');
  bindListInteractions(listEl);
  renderRows();

  document.getElementById('reorder-close-btn').onclick = closeModal;
  document.getElementById('reorder-cancel-btn').onclick = closeModal;
  document.getElementById('reorder-az-btn').onclick = () => {
    items.sort((a, b) => cmpSk(a.name, b.name));
    renderRows();
  };

  document.getElementById('reorder-save-btn').onclick = async () => {
    if (isSaving) return;
    isSaving = true;
    const saveBtn = document.getElementById('reorder-save-btn');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Ukladám…';
    }
    try {
      const payload = items.map((s, idx) => ({
        id: s.id,
        universe_order: idx + 1,
      }));
      await api.reorderSeries(payload);
      showToast('Poradie sérií uložené');
      closeModal();
      onSaved?.(payload);
    } catch (err) {
      showToast(err?.message || 'Nepodarilo sa uložiť poradie');
      isSaving = false;
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Uložiť poradie';
      }
    }
  };

  modalBackdrop.classList.add('open');
  setPrimaryLayer(layerId);
  pushBackLayer(layerId, cleanupModalUi);
}
