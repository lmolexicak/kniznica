import { api } from './api.js?v=9';
import { popBackLayer, pushBackLayer } from './backStack.js';
import { isIsbnScannerSupported, openIsbnScanner } from './isbnScanner.js?v=6';
import { findKnihovnyCandidateIsbns } from './knihovnyLookup.js?v=7';
import { hidePrimaryModalUi, hideSubModalUi, setPrimaryLayer, setSubLayer } from './modals.js?v=9';
import {
  STATUS_LABELS,
  bindOwnerSelectors,
  esc,
  renderCover,
  renderOwnerSelector,
  resizeImageForUpload,
  showToast,
} from './utils.js?v=4';

const subBackdrop = () => document.getElementById('submodal-backdrop');
const subBox = () => document.getElementById('submodal-box');
const primaryBackdrop = () => document.getElementById('modal-backdrop');
const primaryBox = () => document.getElementById('modal-box');

export function copyFormFields(c = {}, { withIsbnActions = false } = {}) {
  const status = c.status || 'owned';
  const canScan = withIsbnActions && isIsbnScannerSupported();
  return `
    <div class="form-grid">
      <div>
        <label>Stav</label>
        <select name="status">
          ${Object.entries(STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${k === status ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
      </div>
      <div><label>Edícia / vydanie</label><input name="edition_label" type="text" placeholder="napr. Talpress 1993" value="${esc(c.edition_label || '')}"></div>
      <div>
        <label>Jazyk</label>
        <select name="language">
          ${['SK', 'CZ', 'EN', 'OTHER'].map((l) => `<option value="${l}" ${(c.language || 'SK') === l ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
      </div>
      <div><label>Väzba</label><input name="binding" type="text" placeholder="PB, HB, komiks, box" value="${esc(c.binding || '')}"></div>
      <div>
        <label>ISBN</label>
        ${withIsbnActions ? `
          <div class="isbn-input-row">
            <input name="isbn" type="text" inputmode="numeric" placeholder="978…" value="${esc(c.isbn || '')}">
            <button type="button" id="copy-isbn-search" class="btn btn-sm btn-icon" title="Hľadať podľa ISBN" aria-label="Hľadať podľa ISBN">🔍</button>
            ${canScan ? `<button type="button" id="copy-isbn-scan" class="btn btn-sm btn-icon" title="Skenovať ISBN" aria-label="Skenovať ISBN">📷</button>` : ''}
          </div>
        ` : `<input name="isbn" type="text" inputmode="numeric" placeholder="978…" value="${esc(c.isbn || '')}">`}
      </div>
      <div><label>Stav knihy</label><input name="condition" type="text" placeholder="nová, výborná, dobrá" value="${esc(c.condition || '')}"></div>
      <div><label>Zdroj</label><input name="source" type="text" placeholder="Vinted, Knihobot, Darček" value="${esc(c.source || '')}"></div>
      <div><label>Cena (€)</label><input name="price_eur" type="number" step="0.01" value="${esc(c.price_eur ?? '')}"></div>
      <div><label>Poloha</label><input name="location" type="text" placeholder="Obývačka, Spálňa" value="${esc(c.location || '')}"></div>
      <div><label>Požičané komu</label><input name="lent_to" type="text" value="${esc(c.lent_to || '')}"></div>
    </div>
    <div class="row">
      <label class="toggle-label"><input type="checkbox" name="is_public_vechsl" ${c.is_public_vechsl ? 'checked' : ''}> Verejný Vechsl</label>
      <label class="toggle-label"><input type="checkbox" name="is_public_wishlist" ${c.is_public_wishlist ? 'checked' : ''}> Verejný Wishlist</label>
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

function closeSubModal(layerId) {
  if (!popBackLayer(layerId)) hideSubModalUi();
}

export function openCopyEditModal(work, copy, onSaved) {
  const isEdit = Boolean(copy);
  const layerId = 'copy-edit-modal';
  let pendingCoverUrl = null;
  let langManuallyChanged = false;
  let workMainCoverKey = work?.display_cover_r2_key || work?.cover_r2_key || null;

  function renderCoverSection(currentCopy) {
    const coverContainer = document.getElementById('copy-cover-section');
    if (!coverContainer) return;

    if (!isEdit && !pendingCoverUrl) {
      coverContainer.innerHTML = '';
      return;
    }

    const coverPreviewHtml = pendingCoverUrl
      ? `<div class="book-cover book-cover-md"><img src="${esc(pendingCoverUrl)}" alt=""></div>`
      : renderCover(
          { title: currentCopy.edition_label || work.title, author: work.author, series_name: work.series_name },
          { size: 'md', coverKey: currentCopy.cover_r2_key || null }
        );

    coverContainer.innerHTML = `
      <div class="cover-editor">
        ${coverPreviewHtml}
        <div class="stack" style="flex:1;gap:0.4rem;">
          <div class="section-heading" style="margin:0;">Obálka tohto exemplára</div>
          ${pendingCoverUrl ? `
            <div class="isbn-cover-notice">Nájdená obálka z ISBN – uloží sa po kliknutí na ${isEdit ? 'Uložiť zmeny' : 'Pridať exemplár'}</div>
            <div class="row">
              <button type="button" class="btn btn-sm" id="copy-cover-cancel-pending">Zrušiť túto obálku</button>
            </div>
          ` : `
            <div class="row">
              <button type="button" class="btn btn-sm" id="copy-cover-auto">Nájsť automaticky</button>
              <button type="button" class="btn btn-sm" id="copy-cover-upload-btn">Odfotiť / Nahrať fotku</button>
              <input type="file" id="copy-cover-file" accept="image/*" style="display:none;">
              ${currentCopy.cover_r2_key && workMainCoverKey === currentCopy.cover_r2_key
                ? '<span class="badge badge-main-cover">★ Hlavná obálka</span>'
                : (currentCopy.cover_r2_key
                    ? '<button type="button" class="btn btn-sm" id="copy-cover-set-main">☆ Nastaviť ako hlavnú</button>'
                    : '')}
              ${currentCopy.cover_r2_key ? `<button type="button" class="btn btn-sm btn-danger" id="copy-cover-delete">Odstrániť</button>` : ''}
            </div>
            <div class="muted" style="font-size:0.75rem;">Fotka sa zmenší na max. 400 px šírku.</div>
          `}
        </div>
      </div>
    `;

    if (pendingCoverUrl) {
      document.getElementById('copy-cover-cancel-pending').onclick = () => {
        pendingCoverUrl = null;
        renderCoverSection(currentCopy);
      };
      return;
    }

    if (isEdit) {
      const autoBtn = document.getElementById('copy-cover-auto');
      autoBtn.onclick = async () => {
        autoBtn.disabled = true;
        autoBtn.textContent = 'Hľadám…';
        try {
          const formEl = document.getElementById('sub-copy-form');
          const typedIsbn = formEl?.isbn?.value?.trim() || currentCopy.isbn || '';
          const candidateIsbns = typedIsbn
            ? [typedIsbn]
            : await findKnihovnyCandidateIsbns({
                title: work.title,
                original_title: work.original_title,
                author: work.author,
                language: formEl?.language?.value || currentCopy.language,
                edition_label: formEl?.edition_label?.value || currentCopy.edition_label,
              });
          const res = await api.autoCopyCover(currentCopy.id, candidateIsbns);
          if (res.found) {
            showToast('Obálka exemplára uložená');
            currentCopy = { ...currentCopy, cover_r2_key: res.cover_r2_key };
            renderCoverSection(currentCopy);
            onSaved?.();
          } else {
            showToast(res.message || 'Obálka sa nenašla');
            autoBtn.disabled = false;
            autoBtn.textContent = 'Nájsť automaticky';
          }
        } catch (e) {
          showToast(e?.message || 'Chyba pri hľadaní obálky');
          autoBtn.disabled = false;
          autoBtn.textContent = 'Nájsť automaticky';
        }
      };

      const uploadBtn = document.getElementById('copy-cover-upload-btn');
      const fileInput = document.getElementById('copy-cover-file');
      uploadBtn.onclick = () => fileInput.click();
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        uploadBtn.disabled = true;
        uploadBtn.textContent = 'Nahrávam…';
        try {
          const blob = await resizeImageForUpload(file, 400, 0.82);
          const res = await api.uploadCopyCover(currentCopy.id, blob);
          showToast('Obálka nahratá');
          currentCopy = { ...currentCopy, cover_r2_key: res.cover_r2_key };
          renderCoverSection(currentCopy);
          onSaved?.();
        } catch (e) {
          showToast(e?.message || 'Chyba pri nahrávaní obálky');
          uploadBtn.disabled = false;
          uploadBtn.textContent = 'Odfotiť / Nahrať fotku';
        } finally {
          fileInput.value = '';
        }
      };

      document.getElementById('copy-cover-set-main')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const res = await api.setWorkCoverFromCopy(work.id, currentCopy.id);
          workMainCoverKey = res.cover_r2_key;
          showToast('Hlavná obálka diela nastavená');
          renderCoverSection(currentCopy);
          onSaved?.();
        } catch (err) {
          showToast(err?.message || 'Nepodarilo sa nastaviť hlavnú obálku');
          btn.disabled = false;
        }
      });

      document.getElementById('copy-cover-delete')?.addEventListener('click', async (e) => {
        if (!confirm('Odstrániť obálku tohto exemplára?')) return;
        e.currentTarget.disabled = true;
        try {
          await api.deleteCopyCover(currentCopy.id);
          showToast('Obálka odstránená');
          currentCopy = { ...currentCopy, cover_r2_key: null };
          renderCoverSection(currentCopy);
          onSaved?.();
        } catch (err) {
          showToast(err?.message || 'Chyba pri odstraňovaní');
          e.currentTarget.disabled = false;
        }
      });
    }
  }

  function render(currentCopy) {
    subBox().innerHTML = `
      <div class="detail-topbar">
        <div class="detail-topbar-left">
          <button id="sub-back-btn" class="icon-btn" type="button" aria-label="Späť">←</button>
          <span class="detail-topbar-title">${isEdit ? 'Upraviť exemplár' : 'Nové vydanie / exemplár'}</span>
        </div>
        ${isEdit ? `<button id="sub-del-copy" class="btn btn-sm btn-danger" type="button">Zmazať</button>` : ''}
      </div>

      <div class="stack">
        <div id="copy-cover-section"></div>

        <form id="sub-copy-form" class="stack">
          ${copyFormFields(currentCopy || { status: 'owned', language: 'SK' }, { withIsbnActions: true })}
          <div class="row-between">
            <button type="button" class="btn btn-sm" id="sub-cancel-btn">Zrušiť</button>
            <button type="submit" class="btn btn-primary" id="sub-save-btn">${isEdit ? 'Uložiť zmeny' : 'Pridať exemplár'}</button>
          </div>
        </form>
      </div>
    `;

    renderCoverSection(currentCopy);

    document.getElementById('sub-back-btn').onclick = () => closeSubModal(layerId);
    document.getElementById('sub-cancel-btn').onclick = () => closeSubModal(layerId);

    const form = document.getElementById('sub-copy-form');
    const isbnInput = form.querySelector('[name="isbn"]');
    const editionInput = form.querySelector('[name="edition_label"]');
    const langSelect = form.querySelector('[name="language"]');
    const isbnSearchBtn = document.getElementById('copy-isbn-search');
    const isbnScanBtn = document.getElementById('copy-isbn-scan');

    langSelect?.addEventListener('change', () => {
      langManuallyChanged = true;
    });

    async function doCopyIsbnLookup(raw) {
      const val = String(raw ?? isbnInput?.value ?? '').trim();
      if (!val) {
        showToast('Zadaj ISBN číslo');
        return;
      }
      if (isbnSearchBtn) {
        isbnSearchBtn.disabled = true;
        isbnSearchBtn.textContent = '…';
      }
      if (isbnScanBtn) isbnScanBtn.disabled = true;
      try {
        const data = await api.lookupIsbn(val);
        if (!data.found) {
          showToast('Pre toto ISBN sa nenašli údaje');
          return;
        }
        if (data.edition_label && editionInput && !editionInput.value.trim()) {
          editionInput.value = data.edition_label;
        }
        const hadLanguage = Boolean(String(currentCopy?.language || '').trim());
        if (
          data.language
          && langSelect
          && !hadLanguage
          && !langManuallyChanged
          && ['SK', 'CZ', 'EN', 'OTHER'].includes(data.language)
        ) {
          langSelect.value = data.language;
        }
        if (data.cover_url) {
          pendingCoverUrl = data.cover_url;
          renderCoverSection(currentCopy);
        }
        showToast(data.cover_url ? 'Údaje a obálka z ISBN načítané' : 'Údaje z ISBN načítané');
      } catch (e) {
        showToast(e?.message || 'Pre toto ISBN sa nenašli údaje');
      } finally {
        if (isbnSearchBtn) {
          isbnSearchBtn.disabled = false;
          isbnSearchBtn.textContent = '🔍';
        }
        if (isbnScanBtn) isbnScanBtn.disabled = false;
      }
    }

    if (isbnSearchBtn) {
      isbnSearchBtn.onclick = () => doCopyIsbnLookup();
    }
    if (isbnScanBtn) {
      isbnScanBtn.onclick = () => {
        openIsbnScanner((code) => {
          if (isbnInput) isbnInput.value = code;
          doCopyIsbnLookup(code);
        });
      };
    }

    if (isEdit) {
      document.getElementById('sub-del-copy').onclick = async () => {
        if (!confirm('Zmazať tento exemplár?')) return;
        await api.deleteCopy(currentCopy.id);
        showToast('Exemplár zmazaný');
        closeSubModal(layerId);
        onSaved?.();
      };
    }

    form.onsubmit = async (e) => {
      e.preventDefault();
      const saveBtn = document.getElementById('sub-save-btn');
      const origText = saveBtn.textContent;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Ukladám…';
      try {
        const payload = readCopyForm(e.target);
        if (pendingCoverUrl) {
          payload.cover_url = pendingCoverUrl;
          payload.replace_cover = true;
        }
        if (isEdit) {
          const res = await api.updateCopy(currentCopy.id, payload);
          showToast(res.cover_updated ? 'Exemplár aj obálka uložené' : 'Exemplár aktualizovaný');
        } else {
          const res = await api.createCopy({ work_id: work.id, ...payload });
          showToast(res.cover_updated ? 'Exemplár pridaný aj s obálkou' : 'Exemplár pridaný');
        }
        closeSubModal(layerId);
        onSaved?.();
      } catch (err) {
        showToast(err?.message || 'Chyba pri ukladaní exemplára');
        saveBtn.disabled = false;
        saveBtn.textContent = origText;
      }
    };
  }

  render(copy);
  subBackdrop().classList.add('open');
  setSubLayer(layerId);
  pushBackLayer(layerId, hideSubModalUi);
}

export function openWorkEditModal(work, seriesList, onSaved) {
  const layerId = 'work-edit-modal';

  function render(currentWork) {
    subBox().innerHTML = `
      <div class="detail-topbar">
        <div class="detail-topbar-left">
          <button id="sub-back-btn" class="icon-btn" type="button" aria-label="Späť">←</button>
          <span class="detail-topbar-title">Upraviť dielo</span>
        </div>
      </div>

      <div class="stack">
        <div class="cover-editor">
          ${renderCover(currentWork, { size: 'sm', coverKey: currentWork.cover_r2_key || null })}
          <div class="stack" style="flex:1;gap:0.35rem;">
            <div class="section-heading" style="margin:0;">Hlavná obálka diela</div>
            <div class="row">
              <button type="button" class="btn btn-sm" id="work-cover-auto">Nájsť automaticky</button>
              <button type="button" class="btn btn-sm" id="work-cover-upload-btn">Odfotiť / Nahrať</button>
              <input type="file" id="work-cover-file" accept="image/*" style="display:none;">
              ${currentWork.cover_r2_key ? `<button type="button" class="btn btn-sm btn-danger" id="work-cover-delete">Odstrániť</button>` : ''}
            </div>
            ${!currentWork.cover_r2_key ? '<div class="muted" style="font-size:0.75rem;">Ak nie je nastavená, použije sa obálka prvého exemplára.</div>' : ''}
          </div>
        </div>

        <form id="sub-work-form" class="stack">
          <div class="form-grid">
            <div><label>Názov *</label><input name="title" type="text" required value="${esc(currentWork.title)}"></div>
            <div><label>Originálny názov</label><input name="original_title" type="text" value="${esc(currentWork.original_title || '')}"></div>
            <div><label>Autor</label><input name="author" type="text" value="${esc(currentWork.author || '')}"></div>
            <div>
              <label>Séria</label>
              <select name="series_id">
                <option value="">— Bez série —</option>
                ${seriesList.map((s) => `<option value="${s.id}" ${s.id === currentWork.series_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
              </select>
            </div>
            <div><label>Poradie v sérii</label><input name="series_order" type="number" step="0.5" value="${esc(currentWork.series_order ?? '')}"></div>
            <div><label>Označenie dielu</label><input name="series_label" type="text" value="${esc(currentWork.series_label || '')}"></div>
            <div>
              <label>Vlastníci</label>
              ${renderOwnerSelector(currentWork.owner_tags || 'M', 'owner_tags')}
            </div>
            <div><label>Bazárová poznámka</label><input name="bazaar_price_note" type="text" value="${esc(currentWork.bazaar_price_note || '')}"></div>
          </div>
          <div><label>Poznámky k dielu</label><textarea name="notes">${esc(currentWork.notes || '')}</textarea></div>
          <div class="row-between">
            <button type="button" class="btn btn-sm" id="sub-cancel-btn">Zrušiť</button>
            <button type="submit" class="btn btn-primary">Uložiť zmeny</button>
          </div>
        </form>
      </div>
    `;

    bindOwnerSelectors(subBox());
    document.getElementById('sub-back-btn').onclick = () => closeSubModal(layerId);
    document.getElementById('sub-cancel-btn').onclick = () => closeSubModal(layerId);

    const autoBtn = document.getElementById('work-cover-auto');
    autoBtn.onclick = async () => {
      autoBtn.disabled = true;
      autoBtn.textContent = 'Hľadám…';
      try {
        const formEl = document.getElementById('sub-work-form');
        const firstCopy = currentWork.copies?.[0] || {};
        const candidateIsbns = await findKnihovnyCandidateIsbns({
          title: formEl?.title?.value || currentWork.title,
          original_title: formEl?.original_title?.value || currentWork.original_title,
          author: formEl?.author?.value || currentWork.author,
          language: firstCopy.language || '',
          edition_label: firstCopy.edition_label || '',
        });
        const res = await api.autoCover(currentWork.id, candidateIsbns);
        if (res.found) {
          showToast('Hlavná obálka uložená');
          render({ ...currentWork, cover_r2_key: res.cover_r2_key });
          onSaved?.();
        } else {
          showToast(res.message || 'Obálka sa nenašla');
          autoBtn.disabled = false;
          autoBtn.textContent = 'Nájsť automaticky';
        }
      } catch (e) {
        showToast(e?.message || 'Chyba pri hľadaní obálky');
        autoBtn.disabled = false;
        autoBtn.textContent = 'Nájsť automaticky';
      }
    };

    const uploadBtn = document.getElementById('work-cover-upload-btn');
    const fileInput = document.getElementById('work-cover-file');
    uploadBtn.onclick = () => fileInput.click();
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      uploadBtn.disabled = true;
      uploadBtn.textContent = 'Nahrávam…';
      try {
        const blob = await resizeImageForUpload(file, 400, 0.82);
        const res = await api.uploadCover(currentWork.id, blob);
        showToast('Hlavná obálka nahratá');
        render({ ...currentWork, cover_r2_key: res.cover_r2_key });
        onSaved?.();
      } catch (e) {
        showToast(e?.message || 'Chyba pri nahrávaní');
        uploadBtn.disabled = false;
        uploadBtn.textContent = 'Odfotiť / Nahrať';
      } finally {
        fileInput.value = '';
      }
    };

    document.getElementById('work-cover-delete')?.addEventListener('click', async (e) => {
      if (!confirm('Odstrániť hlavnú obálku diela?')) return;
      e.currentTarget.disabled = true;
      try {
        await api.deleteCover(currentWork.id);
        showToast('Obálka odstránená');
        render({ ...currentWork, cover_r2_key: null });
        onSaved?.();
      } catch (err) {
        showToast(err?.message || 'Chyba pri odstraňovaní');
        e.currentTarget.disabled = false;
      }
    });

    document.getElementById('sub-work-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api.updateWork(currentWork.id, Object.fromEntries(fd.entries()));
      showToast('Dielo uložené');
      closeSubModal(layerId);
      onSaved?.();
    };
  }

  render(work);
  subBackdrop().classList.add('open');
  setSubLayer(layerId);
  pushBackLayer(layerId, hideSubModalUi);
}

export function openImportModal(onImported) {
  let previewData = null;
  let isAnalyzing = false;
  let isImporting = false;
  const layerId = 'import-modal';

  primaryBox().innerHTML = `
    <div class="detail-topbar">
      <div class="detail-topbar-left">
        <button id="imp-back-btn" class="icon-btn" type="button" aria-label="Späť">←</button>
        <span class="detail-topbar-title">JSON Import</span>
      </div>
    </div>

    <div class="stack">
      <div class="muted">Vlož JSON alebo nahraj <code>.json</code> súbor. Najprv prebehne dry-run kontrola duplicít bez zápisu.</div>
      <div><input id="import-file" type="file" accept=".json,application/json" style="width:auto;"></div>
      <textarea id="import-json" rows="7" placeholder='{ "series": [...], "works": [ { "title": "...", "author": "...", "copies": [{ "status": "owned" }] } ] }'></textarea>
      <div class="row">
        <button id="btn-import-preview" class="btn btn-primary" type="button">Analyzovať duplicity (Náhľad)</button>
      </div>
      <div id="import-preview-box"></div>
    </div>
  `;

  primaryBackdrop().classList.add('open');
  setPrimaryLayer(layerId);
  pushBackLayer(layerId, hidePrimaryModalUi);

  document.getElementById('imp-back-btn').onclick = () => {
    if (!popBackLayer(layerId)) hidePrimaryModalUi();
  };

  const fileInput = document.getElementById('import-file');
  const jsonArea = document.getElementById('import-json');
  const previewBtn = document.getElementById('btn-import-preview');
  const previewBox = document.getElementById('import-preview-box');

  fileInput.onchange = async () => {
    if (isImporting || isAnalyzing) return;
    const file = fileInput.files?.[0];
    if (file) jsonArea.value = await file.text();
  };

  previewBtn.onclick = async () => {
    if (isAnalyzing || isImporting) return;
    let parsed;
    try {
      parsed = JSON.parse(jsonArea.value);
    } catch {
      showToast('Neplatný JSON formát');
      return;
    }

    isAnalyzing = true;
    previewBtn.disabled = true;
    previewBtn.textContent = 'Analyzujem…';
    fileInput.disabled = true;

    try {
      previewBox.innerHTML = '';
      previewData = await api.importPreview(parsed);
      renderPreview();
    } catch (e) {
      const msg = e?.message || 'Chyba pri analýze importu';
      previewBox.innerHTML = `<div class="error-banner">${esc(msg)}</div>`;
      showToast(msg);
    } finally {
      isAnalyzing = false;
      previewBtn.disabled = false;
      previewBtn.textContent = 'Analyzovať duplicity (Náhľad)';
      fileInput.disabled = false;
    }
  };

  function renderPreview() {
    if (!previewData) return;
    const { items, summary } = previewData;
    previewBox.innerHTML = `
      <div class="stack" style="margin-top:0.4rem;">
        <div class="muted">
          Položiek: <strong>${summary.total}</strong> · Zhody v DB: <strong>${summary.db_duplicates}</strong> · Duplicity v dávke: <strong>${summary.batch_duplicates}</strong>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>#</th><th>Kniha</th><th>Duplicity</th><th>Akcia</th></tr>
            </thead>
            <tbody>
              ${items.map((item, idx) => {
                const d = item.data;
                const matchText = item.db_matches.length
                  ? `⚠ Zhoda: <strong>${esc(item.db_matches[0].title)}</strong>`
                  : item.batch_match_index !== null
                    ? `⚠ Duplicita s #${item.batch_match_index + 1}`
                    : '✓ Nové dielo';
                return `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><strong>${esc(d.title || '—')}</strong><div class="muted">${esc(d.author || '')}</div></td>
                    <td>${matchText}</td>
                    <td>
                      <select data-import-action="${idx}">
                        <option value="create_work" ${item.recommended_action === 'create_work' ? 'selected' : ''}>Vytvoriť nové</option>
                        ${item.db_matches.length ? `<option value="add_copy" ${item.recommended_action === 'add_copy' ? 'selected' : ''}>Pripojiť (DB #${item.db_matches[0].id})</option>` : ''}
                        ${item.batch_match_index !== null ? `<option value="add_copy_batch" ${item.recommended_action === 'add_copy_batch' ? 'selected' : ''}>Pripojiť k #${item.batch_match_index + 1}</option>` : ''}
                        <option value="skip" ${item.recommended_action === 'skip' ? 'selected' : ''}>Preskočiť</option>
                      </select>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
        <div id="import-error-box"></div>
        <button id="btn-import-commit" class="btn btn-primary" type="button">Potvrdiť a uložiť import</button>
      </div>
    `;

    const commitBtn = document.getElementById('btn-import-commit');
    commitBtn.onclick = async () => {
      if (isImporting || isAnalyzing || !previewData) return;
      isImporting = true;
      commitBtn.disabled = true;
      commitBtn.textContent = 'Importujem…';
      previewBtn.disabled = true;
      fileInput.disabled = true;
      try {
        const commitItems = previewData.items.map((item, idx) => ({
          index: item.index,
          action: previewBox.querySelector(`[data-import-action="${idx}"]`).value,
          target_work_id: item.db_matches[0]?.id || null,
          batch_match_index: item.batch_match_index,
          data: item.data,
        }));
        const res = await api.importCommit({ series: previewData.series, items: commitItems });
        previewData = null;
        const skipped = res.skipped ? `, preskočených ${res.skipped}` : '';
        previewBox.innerHTML = `<div class="success-banner">✓ Hotovo: ${res.created_series} sérií, ${res.created_works} diel, ${res.added_copies} exemplárov${skipped}.</div>`;
        showToast('Import úspešne dokončený');
        onImported?.();
      } catch (e) {
        const msg = e?.message || 'Chyba pri ukladaní importu';
        const errBox = document.getElementById('import-error-box');
        if (errBox) errBox.innerHTML = `<div class="error-banner">${esc(msg)}</div>`;
        showToast(msg);
        commitBtn.disabled = false;
        commitBtn.textContent = 'Potvrdiť a uložiť import';
      } finally {
        isImporting = false;
        previewBtn.disabled = false;
        fileInput.disabled = false;
      }
    };
  }
}
