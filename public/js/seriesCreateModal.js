import { api } from './api.js?v=10';
import { popBackLayer, pushBackLayer } from './backStack.js';
import { hideSubModalUi, setSubLayer } from './modals.js?v=11';
import {
  bindOwnerSelectors,
  esc,
  renderOwnerSelector,
  showToast,
} from './utils.js?v=4';

const subBackdrop = () => document.getElementById('submodal-backdrop');
const subBox = () => document.getElementById('submodal-box');

function closeSubModal(layerId) {
  if (!popBackLayer(layerId)) hideSubModalUi();
}

export function openCreateSeriesFromWorkModal(work, onCreated) {
  const layerId = 'series-create-modal';
  const trimmedTitle = String(work?.title || '').trim();
  const defaultSeriesName = trimmedTitle ? `Séria: ${trimmedTitle}` : '';
  const defaultAuthor = String(work?.author || '').trim();

  subBox().innerHTML = `
    <div class="detail-topbar">
      <div class="detail-topbar-left">
        <button id="sub-back-btn" class="icon-btn" type="button" aria-label="Späť">←</button>
        <span class="detail-topbar-title">Nová séria z diela</span>
      </div>
    </div>

    <form id="sub-create-series-form" class="stack">
      <div class="form-grid">
        <div>
          <label>Názov série *</label>
          <input name="name" type="text" required value="${esc(defaultSeriesName)}" placeholder="napr. Séria: Silo">
        </div>
        <div>
          <label>Univerzum / skupina</label>
          <input name="universe" type="text" placeholder="napr. Discworld, DC, Marvel">
        </div>
        <div>
          <label>Predvolený autor</label>
          <input name="default_author" type="text" value="${esc(defaultAuthor)}" placeholder="napr. Hugh Howey">
        </div>
        <div>
          <label>Plánovaný počet dielov</label>
          <input name="total_planned" type="number" min="1" value="" placeholder="napr. 3">
        </div>
        <div>
          <label>Vlastníci</label>
          ${renderOwnerSelector(work?.owner_tags || 'M', 'owner_tags')}
        </div>
      </div>

      <div class="row-between">
        <button type="button" class="btn btn-sm" id="sub-cancel-btn">Zrušiť</button>
        <button type="submit" class="btn btn-primary" id="sub-save-series-btn">Vytvoriť sériu</button>
      </div>
    </form>
  `;

  bindOwnerSelectors(subBox());
  document.getElementById('sub-back-btn').onclick = () => closeSubModal(layerId);
  document.getElementById('sub-cancel-btn').onclick = () => closeSubModal(layerId);

  const form = document.getElementById('sub-create-series-form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const saveBtn = document.getElementById('sub-save-series-btn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Ukladám…';
    try {
      const fd = new FormData(form);
      const { series: created } = await api.createSeries(Object.fromEntries(fd.entries()));
      if (created?.id && work?.id) {
        await api.updateWork(work.id, {
          series_id: created.id,
          series_order: 1,
          series_label: '1',
        });
      }
      showToast('Séria vytvorená a dielo zaradené');
      closeSubModal(layerId);
      onCreated?.(created);
    } catch (err) {
      showToast(err?.message || 'Nepodarilo sa vytvoriť sériu');
      saveBtn.disabled = false;
      saveBtn.textContent = 'Vytvoriť sériu';
    }
  };

  subBackdrop().classList.add('open');
  setSubLayer(layerId);
  pushBackLayer(layerId, hideSubModalUi);
}
