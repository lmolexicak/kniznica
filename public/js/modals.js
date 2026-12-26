import { api } from './api.js';
import { popBackLayer, pushBackLayer } from './backStack.js';
import {
  OWNERS,
  READING_LABELS,
  STATUS_LABELS,
  esc,
  renderCopyBadge,
  renderCover,
  resizeImageForUpload,
  showToast,
} from './utils.js';

const backdrop = () => document.getElementById('modal-backdrop');
const box = () => document.getElementById('modal-box');

function hideModalUi() {
  backdrop()?.classList.remove('open');
}

export function closeModal() {
  popBackLayer('work-modal');
}

export function initModalEvents() {
  backdrop()?.addEventListener('click', (e) => {
    if (e.target === backdrop()) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
}

export async function openWorkModal(workId, onChanged) {
  const { work } = await api.getWork(workId);
  const { series } = await api.listSeries();
  renderWorkModal(work, series, onChanged);
  backdrop().classList.add('open');
  pushBackLayer('work-modal', hideModalUi);
}

function renderWorkModal(work, seriesList, onChanged) {
  const nextReadingState = { unread: 'reading', reading: 'read', read: 'unread' };

  box().innerHTML = `
    <div class="modal-header">
      <h2>${esc(work.title)}</h2>
      <button class="btn btn-sm" id="modal-close-btn" type="button">✕</button>
    </div>

    <div class="stack">
      <div class="modal-cover-section">
        ${renderCover(work, { size: 'lg' })}
        <div class="stack" style="flex:1;gap:0.45rem;">
          <div class="form-section-title" style="margin:0;">Obálka</div>
          <div class="row">
            <button type="button" class="btn btn-sm" id="modal-cover-auto">Nájsť automaticky</button>
            <button type="button" class="btn btn-sm" id="modal-cover-upload-btn">Odfotiť / Nahrať fotku</button>
            <input type="file" id="modal-cover-file" accept="image/*" style="display:none;">
            ${work.cover_r2_key ? `<button type="button" class="btn btn-sm btn-danger" id="modal-cover-delete">Odstrániť</button>` : ''}
          </div>
          <div class="muted" style="font-size:0.78rem;">Fotka sa automaticky zmenší na max. 400 px šírku pred nahratím.</div>
        </div>
      </div>

      <div>
        <div class="muted" style="margin-bottom:0.35rem;">Čitateľský pokrok (klikni pre prepnutie):</div>
        <div class="reading-pills">
          ${OWNERS.map((r) => {
            const p = work.reading_progress?.[r] || { state: 'unread', is_favorite: 0 };
            return `<button type="button" class="reading-pill state-${esc(p.state)}" data-reader="${r}" data-state="${esc(p.state)}">
              ${r}: ${esc(READING_LABELS[p.state])}
            </button>`;
          }).join('')}
        </div>
      </div>

      <div class="form-section-title">Exempláre (${work.copies.length})</div>
      <div class="stack" id="modal-copies-list">
        ${work.copies.length ? work.copies.map((c) => `
          <div class="card" style="padding:0.65rem 0.8rem;">
            <div class="row-between">
              <div class="row">
                ${renderCopyBadge(c)}
                <span class="muted">${esc([c.language, c.binding, c.condition, c.location, c.isbn ? `ISBN ${c.isbn}` : ''].filter(Boolean).join(' · '))}</span>
              </div>
              <div class="row">
                ${c.price_eur !== null && c.price_eur !== undefined ? `<span class="muted">${c.price_eur} €</span>` : ''}
                <button class="btn btn-sm" data-edit-copy="${c.id}" type="button">Upraviť</button>
                <button class="btn btn-sm btn-danger" data-del-copy="${c.id}" type="button">Zmazať</button>
              </div>
            </div>
            ${c.lent_to ? `<div class="muted" style="margin-top:0.25rem;">Požičané: <strong>${esc(c.lent_to)}</strong></div>` : ''}
            ${c.public_note ? `<div class="muted" style="margin-top:0.25rem;">Verejná pozn.: ${esc(c.public_note)}</div>` : ''}
            ${c.private_note ? `<div class="muted" style="margin-top:0.25rem;">Súkromná pozn.: ${esc(c.private_note)}</div>` : ''}
          </div>
        `).join('') : '<div class="muted">Zatiaľ žiadny exemplár (Ghost Card).</div>'}
      </div>

      <details id="add-copy-details">
        <summary class="btn btn-sm" style="display:inline-flex;list-style:none;">+ Pridať ďalší exemplár</summary>
        <form id="modal-add-copy-form" class="card stack" style="margin-top:0.5rem;">
          ${copyFormFields({})}
          <button class="btn btn-primary btn-sm" type="submit">Uložiť exemplár</button>
        </form>
      </details>

      <details>
        <summary class="btn btn-sm" style="display:inline-flex;list-style:none;">Upraviť údaje diela</summary>
        <form id="modal-edit-work-form" class="card stack" style="margin-top:0.5rem;">
          <div class="form-grid">
            <div><label>Názov *</label><input name="title" type="text" required value="${esc(work.title)}"></div>
            <div><label>Originálny názov</label><input name="original_title" type="text" value="${esc(work.original_title || '')}"></div>
            <div><label>Autor</label><input name="author" type="text" value="${esc(work.author || '')}"></div>
            <div>
              <label>Séria</label>
              <select name="series_id">
                <option value="">— Bez série —</option>
                ${seriesList.map((s) => `<option value="${s.id}" ${s.id === work.series_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
              </select>
            </div>
            <div><label>Poradie v sérii (číslo)</label><input name="series_order" type="number" step="0.5" value="${esc(work.series_order ?? '')}"></div>
            <div><label>Označenie dielu</label><input name="series_label" type="text" value="${esc(work.series_label || '')}"></div>
            <div><label>Vlastníci (CSV: M,L,B,T)</label><input name="owner_tags" type="text" value="${esc(work.owner_tags || 'M')}"></div>
            <div><label>Poznámka k cenám v bazároch</label><input name="bazaar_price_note" type="text" value="${esc(work.bazaar_price_note || '')}"></div>
          </div>
          <div><label>Poznámky k dielu</label><textarea name="notes">${esc(work.notes || '')}</textarea></div>
          <div class="row-between">
            <button class="btn btn-primary btn-sm" type="submit">Uložiť zmeny diela</button>
            <button class="btn btn-danger btn-sm" id="modal-delete-work" type="button">Zmazať celé dielo</button>
          </div>
        </form>
      </details>
    </div>
  `;

  document.getElementById('modal-close-btn').onclick = closeModal;

  const autoCoverBtn = document.getElementById('modal-cover-auto');
  autoCoverBtn.onclick = async () => {
    autoCoverBtn.disabled = true;
    autoCoverBtn.textContent = 'Hľadám…';
    try {
      const res = await api.autoCover(work.id);
      if (res.found) {
        showToast('Obálka nájdená a uložená');
        openWorkModal(work.id, onChanged);
        onChanged?.();
      } else {
        showToast(res.message || 'Obálka sa nenašla');
        autoCoverBtn.disabled = false;
        autoCoverBtn.textContent = 'Nájsť automaticky';
      }
    } catch (e) {
      showToast(e?.message || 'Chyba pri hľadaní obálky');
      autoCoverBtn.disabled = false;
      autoCoverBtn.textContent = 'Nájsť automaticky';
    }
  };

  const uploadCoverBtn = document.getElementById('modal-cover-upload-btn');
  const uploadCoverFile = document.getElementById('modal-cover-file');
  uploadCoverBtn.onclick = () => uploadCoverFile.click();
  uploadCoverFile.onchange = async () => {
    const file = uploadCoverFile.files?.[0];
    if (!file) return;
    uploadCoverBtn.disabled = true;
    uploadCoverBtn.textContent = 'Nahrávam…';
    try {
      const blob = await resizeImageForUpload(file, 400, 0.82);
      await api.uploadCover(work.id, blob);
      showToast('Obálka nahratá');
      openWorkModal(work.id, onChanged);
      onChanged?.();
    } catch (e) {
      showToast(e?.message || 'Chyba pri nahrávaní obálky');
      uploadCoverBtn.disabled = false;
      uploadCoverBtn.textContent = 'Odfotiť / Nahrať fotku';
    } finally {
      uploadCoverFile.value = '';
    }
  };

  const deleteCoverBtn = document.getElementById('modal-cover-delete');
  if (deleteCoverBtn) {
    deleteCoverBtn.onclick = async () => {
      if (!confirm('Odstrániť obálku tejto knihy?')) return;
      deleteCoverBtn.disabled = true;
      try {
        await api.deleteCover(work.id);
        showToast('Obálka odstránená');
        openWorkModal(work.id, onChanged);
        onChanged?.();
      } catch (e) {
        showToast(e?.message || 'Chyba pri odstraňovaní obálky');
        deleteCoverBtn.disabled = false;
      }
    };
  }

  box().querySelectorAll('.reading-pill').forEach((btn) => {
    btn.onclick = async () => {
      const reader = btn.dataset.reader;
      const next = nextReadingState[btn.dataset.state] || 'unread';
      await api.updateReading(work.id, reader, { state: next });
      showToast(`${reader}: ${READING_LABELS[next]}`);
      openWorkModal(work.id, onChanged);
      onChanged?.();
    };
  });

  box().querySelectorAll('[data-del-copy]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Zmazať tento exemplár?')) return;
      await api.deleteCopy(Number(btn.dataset.delCopy));
      showToast('Exemplár zmazaný');
      openWorkModal(work.id, onChanged);
      onChanged?.();
    };
  });

  box().querySelectorAll('[data-edit-copy]').forEach((btn) => {
    btn.onclick = () => {
      const copy = work.copies.find((c) => c.id === Number(btn.dataset.editCopy));
      if (!copy) return;
      const container = btn.closest('.card');
      container.innerHTML = `
        <form class="stack" id="edit-copy-inline">
          ${copyFormFields(copy)}
          <div class="row">
            <button class="btn btn-primary btn-sm" type="submit">Uložiť</button>
            <button class="btn btn-sm" type="button" id="cancel-copy-edit">Zrušiť</button>
          </div>
        </form>
      `;
      container.querySelector('#cancel-copy-edit').onclick = () => openWorkModal(work.id, onChanged);
      container.querySelector('#edit-copy-inline').onsubmit = async (e) => {
        e.preventDefault();
        await api.updateCopy(copy.id, readCopyForm(e.target));
        showToast('Exemplár aktualizovaný');
        openWorkModal(work.id, onChanged);
        onChanged?.();
      };
    };
  });

  document.getElementById('modal-add-copy-form').onsubmit = async (e) => {
    e.preventDefault();
    await api.createCopy({ work_id: work.id, ...readCopyForm(e.target) });
    showToast('Exemplár pridaný');
    openWorkModal(work.id, onChanged);
    onChanged?.();
  };

  document.getElementById('modal-edit-work-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api.updateWork(work.id, Object.fromEntries(fd.entries()));
    showToast('Dielo uložené');
    openWorkModal(work.id, onChanged);
    onChanged?.();
  };

  document.getElementById('modal-delete-work').onclick = async () => {
    if (!confirm(`Naozaj zmazať dielo "${work.title}" aj so všetkými exemplármi?`)) return;
    await api.deleteWork(work.id);
    showToast('Dielo zmazané');
    closeModal();
    onChanged?.();
  };
}

export function copyFormFields(c = {}) {
  const status = c.status || 'owned';
  return `
    <div class="form-grid">
      <div>
        <label>Stav</label>
        <select name="status">
          ${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${k === status ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
      </div>
      <div><label>Edícia / vydanie</label><input name="edition_label" type="text" placeholder="napr. EN 1980, CZ 2022" value="${esc(c.edition_label || '')}"></div>
      <div>
        <label>Jazyk</label>
        <select name="language">
          ${['SK', 'CZ', 'EN', 'OTHER'].map((l) => `<option value="${l}" ${(c.language || 'SK') === l ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>
      <div><label>Väzba</label><input name="binding" type="text" placeholder="PB, HB, komiks, box" value="${esc(c.binding || '')}"></div>
      <div><label>Stav knihy</label><input name="condition" type="text" placeholder="nová, výborná, dobrá" value="${esc(c.condition || '')}"></div>
      <div><label>Zdroj</label><input name="source" type="text" placeholder="Vinted, Knihobot, Darček" value="${esc(c.source || '')}"></div>
      <div><label>Cena (€)</label><input name="price_eur" type="number" step="0.01" value="${esc(c.price_eur ?? '')}"></div>
      <div><label>Poloha</label><input name="location" type="text" placeholder="Obývačka, Spálňa, Brian, Tia" value="${esc(c.location || '')}"></div>
      <div><label>Požičané komu</label><input name="lent_to" type="text" value="${esc(c.lent_to || '')}"></div>
      <div><label>ISBN</label><input name="isbn" type="text" inputmode="numeric" placeholder="978…" value="${esc(c.isbn || '')}"></div>
    </div>
    <div class="row">
      <label class="toggle-label"><input type="checkbox" name="is_public_vechsl" ${c.is_public_vechsl ? 'checked' : ''}> Zobraziť verejne (Vechsl)</label>
      <label class="toggle-label"><input type="checkbox" name="is_public_wishlist" ${c.is_public_wishlist ? 'checked' : ''}> Zobraziť verejne (Wishlist)</label>
    </div>
    <div class="form-grid">
      <div><label>Verejná poznámka</label><input name="public_note" type="text" value="${esc(c.public_note || '')}"></div>
      <div><label>Súkromná poznámka</label><input name="private_note" type="text" value="${esc(c.private_note || '')}"></div>
    </div>
  `;
}

export function readCopyForm(form) {
  const fd = new FormData(form);
  const data = Object.fromEntries(fd.entries());
  data.is_public_vechsl = form.querySelector('[name="is_public_vechsl"]')?.checked ? 1 : 0;
  data.is_public_wishlist = form.querySelector('[name="is_public_wishlist"]')?.checked ? 1 : 0;
  return data;
}
