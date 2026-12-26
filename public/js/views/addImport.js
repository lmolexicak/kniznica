import { api } from '../api.js';
import { popBackLayer, pushBackLayer } from '../backStack.js';
import { copyFormFields, readCopyForm } from '../modals.js';
import { debounce, esc, renderCopyBadge, showToast } from '../utils.js';

export async function renderAddImportView(root) {
  const { series } = await api.listSeries();
  let previewData = null;
  let isAnalyzing = false;
  let isImporting = false;
  let pendingCoverUrl = null;
  let activeStream = null;
  let scanTimer = null;

  const canScan = typeof window !== 'undefined'
    && 'BarcodeDetector' in window
    && Boolean(navigator.mediaDevices?.getUserMedia);

  root.innerHTML = `
    <div class="stack">
      <section class="card">
        <h2 style="margin:0 0 0.75rem;font-size:1.05rem;">Rýchle pridanie knihy</h2>

        <div class="isbn-bar">
          <label for="qa-isbn-lookup" style="margin:0;white-space:nowrap;">Načítať cez ISBN</label>
          <input id="qa-isbn-lookup" type="text" inputmode="numeric" placeholder="Zadaj ISBN (10 alebo 13 znakov)">
          <button id="btn-isbn-search" class="btn btn-sm btn-primary" type="button">Hľadať</button>
          ${canScan ? `<button id="btn-isbn-scan" class="btn btn-sm" type="button">📷 Skenovať kód</button>` : ''}
        </div>
        <div id="isbn-scanner-box" class="scanner-box" style="display:none;">
          <video id="isbn-scanner-video" autoplay playsinline muted></video>
          <div class="row-between" style="margin-top:0.45rem;">
            <span class="muted">Namier kameru na čiarový kód ISBN (EAN-13 / EAN-8)…</span>
            <button id="btn-isbn-scan-stop" class="btn btn-sm" type="button">Zrušiť skenovanie</button>
          </div>
        </div>
        <div id="isbn-cover-preview"></div>

        <form id="quick-add-form" class="stack">
          <div class="form-grid">
            <div><label>Názov knihy *</label><input id="qa-title" name="title" type="text" required placeholder="napr. Farba mágie"></div>
            <div><label>Originálny názov</label><input id="qa-orig" name="original_title" type="text" placeholder="napr. The Colour of Magic"></div>
            <div><label>Autor</label><input id="qa-author" name="author" type="text" placeholder="napr. Terry Pratchett"></div>
            <div>
              <label>Séria</label>
              <select name="series_id">
                <option value="">— Bez série —</option>
                ${series.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
              </select>
            </div>
            <div><label>Poradie v sérii</label><input name="series_order" type="number" step="0.5" placeholder="1"></div>
            <div><label>Označenie dielu</label><input name="series_label" type="text" placeholder="1 alebo Vianočná"></div>
            <div><label>Vlastníci (CSV: M,L,B,T)</label><input name="owner_tags" type="text" value="M"></div>
            <div><label>Bazárová poznámka</label><input name="bazaar_price_note" type="text" placeholder="KB 4 € | Restorio 3.50 €"></div>
          </div>

          <div id="dup-warning-box"></div>

          <div class="form-section-title">Údaje prvého exemplára</div>
          <div id="qa-copy-fields">${copyFormFields({ status: 'owned', language: 'SK' })}</div>

          <div class="row">
            <button class="btn btn-primary" type="submit">Vytvoriť nové dielo + exemplár</button>
          </div>
        </form>
      </section>

      <section class="card stack">
        <h2 style="margin:0;font-size:1.05rem;">JSON Import (s kontrolou duplicít)</h2>
        <div class="muted">Vlož JSON alebo nahraj <code>.json</code> súbor (napr. <code>sample-import.json</code>). Najprv prebehne dry-run náhľad bez zápisu.</div>
        <div class="row">
          <input id="import-file" type="file" accept=".json,application/json" style="width:auto;">
        </div>
        <textarea id="import-json" rows="7" placeholder='{ "series": [...], "works": [ { "title": "...", "author": "...", "copies": [{ "status": "owned" }] } ] }'></textarea>
        <div class="row">
          <button id="btn-import-preview" class="btn btn-primary" type="button">Analyzovať duplicity (Náhľad)</button>
        </div>
        <div id="import-preview-box"></div>
      </section>
    </div>
  `;

  const form = document.getElementById('quick-add-form');
  const dupBox = document.getElementById('dup-warning-box');
  const titleEl = document.getElementById('qa-title');
  const origEl = document.getElementById('qa-orig');
  const authorEl = document.getElementById('qa-author');
  const isbnInput = document.getElementById('qa-isbn-lookup');
  const isbnSearchBtn = document.getElementById('btn-isbn-search');
  const isbnCoverBox = document.getElementById('isbn-cover-preview');
  const scannerBox = document.getElementById('isbn-scanner-box');
  const scannerVideo = document.getElementById('isbn-scanner-video');

  function renderPendingCover() {
    if (!pendingCoverUrl) {
      isbnCoverBox.innerHTML = '';
      return;
    }
    isbnCoverBox.innerHTML = `
      <div class="isbn-preview">
        <div class="book-cover book-cover-sm"><img src="${esc(pendingCoverUrl)}" alt=""></div>
        <div class="stack" style="gap:0.25rem;">
          <div style="font-size:0.85rem;font-weight:500;">Nájdená obálka z ISBN</div>
          <div class="muted" style="font-size:0.78rem;">Pri uložení knihy sa automaticky uloží do knižnice.</div>
          <div><button type="button" class="btn btn-sm" id="btn-clear-pending-cover">Nepoužiť obálku</button></div>
        </div>
      </div>
    `;
    document.getElementById('btn-clear-pending-cover').onclick = () => {
      pendingCoverUrl = null;
      renderPendingCover();
    };
  }

  function stopScannerUi() {
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    if (activeStream) {
      activeStream.getTracks().forEach((t) => t.stop());
      activeStream = null;
    }
    if (scannerVideo) scannerVideo.srcObject = null;
    if (scannerBox) scannerBox.style.display = 'none';
  }

  function closeScanner() {
    popBackLayer('isbn-scanner');
  }

  async function runDuplicateCheck() {
    const title = titleEl.value.trim();
    const orig = origEl.value.trim();
    if (title.length < 2 && orig.length < 2) {
      dupBox.innerHTML = '';
      return;
    }
    try {
      const { matches } = await api.checkDuplicate(title, authorEl.value.trim(), orig);
      if (!matches.length) {
        dupBox.innerHTML = '';
        return;
      }
      dupBox.innerHTML = `
        <div class="warning-banner">
          <div class="warning-title">⚠️ Podobné dielo už existuje v knižnici (Soft Duplicate Guard)</div>
          <div class="muted">Pridanie nie je blokované — môžeš pripojiť nový exemplár k existujúcemu dielu alebo dole vytvoriť samostatné dielo.</div>
          ${matches.map((m) => `
            <div class="dup-match-row">
              <div>
                <strong>${esc(m.title)}</strong> ${m.author ? `<span class="muted">(${esc(m.author)})</span>` : ''}
                <div class="badges">${m.copies.map(renderCopyBadge).join('') || '<span class="badge">Bez exemplára</span>'}</div>
              </div>
              <button class="btn btn-primary btn-sm" type="button" data-attach-work="${m.id}">
                + Pridať ako exemplár k tomuto dielu
              </button>
            </div>
          `).join('')}
        </div>
      `;
      dupBox.querySelectorAll('[data-attach-work]').forEach((btn) => {
        btn.onclick = async () => {
          const copyData = readCopyForm(form);
          const payload = { work_id: Number(btn.dataset.attachWork), ...copyData };
          if (pendingCoverUrl) payload.cover_url = pendingCoverUrl;
          await api.createCopy(payload);
          showToast('Exemplár pripojený k existujúcemu dielu');
          form.reset();
          isbnInput.value = '';
          pendingCoverUrl = null;
          renderPendingCover();
          dupBox.innerHTML = '';
        };
      });
    } catch {
      // ignore transient check errors
    }
  }

  const checkDup = debounce(runDuplicateCheck, 350);

  async function doIsbnLookup(raw) {
    const val = String(raw || isbnInput.value || '').trim();
    if (!val) {
      showToast('Zadaj ISBN číslo');
      return;
    }
    isbnSearchBtn.disabled = true;
    isbnSearchBtn.textContent = 'Hľadám…';
    try {
      const data = await api.lookupIsbn(val);
      if (!data.found) {
        showToast('Kniha s týmto ISBN sa nenašla');
        return;
      }
      if (data.title) titleEl.value = data.title;
      if (data.author) authorEl.value = data.author;
      const editionEl = form.querySelector('[name="edition_label"]');
      const langEl = form.querySelector('[name="language"]');
      const copyIsbnEl = form.querySelector('[name="isbn"]');
      if (data.edition_label && editionEl) editionEl.value = data.edition_label;
      if (data.language && langEl) langEl.value = data.language;
      if (data.isbn && copyIsbnEl) copyIsbnEl.value = data.isbn;
      pendingCoverUrl = data.cover_url || null;
      renderPendingCover();
      showToast('Údaje z ISBN načítané');
      runDuplicateCheck();
    } catch (e) {
      showToast(e?.message || 'Chyba pri hľadaní ISBN');
    } finally {
      isbnSearchBtn.disabled = false;
      isbnSearchBtn.textContent = 'Hľadať';
    }
  }

  isbnSearchBtn.onclick = () => doIsbnLookup();
  isbnInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doIsbnLookup();
    }
  });

  const scanBtn = document.getElementById('btn-isbn-scan');
  if (scanBtn) {
    document.getElementById('btn-isbn-scan-stop').onclick = closeScanner;
    scanBtn.onclick = async () => {
      if (activeStream) {
        closeScanner();
        return;
      }
      try {
        const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8'] });
        activeStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        scannerVideo.srcObject = activeStream;
        scannerBox.style.display = 'block';
        await scannerVideo.play();
        pushBackLayer('isbn-scanner', stopScannerUi);

        scanTimer = setInterval(async () => {
          if (!activeStream || scannerVideo.readyState < 2) return;
          try {
            const codes = await detector.detect(scannerVideo);
            const match = codes.find((c) => c.rawValue && /^\d{8,13}$/.test(c.rawValue));
            if (match) {
              closeScanner();
              isbnInput.value = match.rawValue;
              doIsbnLookup(match.rawValue);
            }
          } catch {
            // ignore frame decode errors
          }
        }, 250);
      } catch (e) {
        stopScannerUi();
        showToast(e?.message || 'Nepodarilo sa spustiť kameru');
      }
    };
  }

  titleEl.addEventListener('input', checkDup);
  origEl.addEventListener('input', checkDup);
  authorEl.addEventListener('input', checkDup);

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (activeStream) closeScanner();
    const fd = new FormData(form);
    const workData = {
      title: fd.get('title'),
      original_title: fd.get('original_title'),
      author: fd.get('author'),
      series_id: fd.get('series_id') || null,
      series_order: fd.get('series_order') || null,
      series_label: fd.get('series_label'),
      owner_tags: fd.get('owner_tags') || 'M',
      bazaar_price_note: fd.get('bazaar_price_note'),
      cover_url: pendingCoverUrl,
      copy: readCopyForm(form),
    };
    await api.createWork(workData);
    showToast('Kniha pridaná do knižnice');
    form.reset();
    isbnInput.value = '';
    pendingCoverUrl = null;
    renderPendingCover();
    dupBox.innerHTML = '';
  };

  // JSON Import
  const fileInput = document.getElementById('import-file');
  const jsonArea = document.getElementById('import-json');
  const previewBtn = document.getElementById('btn-import-preview');
  const previewBox = document.getElementById('import-preview-box');

  fileInput.onchange = async () => {
    if (isImporting || isAnalyzing) return;
    const file = fileInput.files?.[0];
    if (!file) return;
    jsonArea.value = await file.text();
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
    previewBtn.textContent = 'Analyzujem... prosím čakaj';
    fileInput.disabled = true;

    try {
      previewBox.innerHTML = '';
      previewData = await api.importPreview(parsed);
      renderPreview();
    } catch (e) {
      const errMsg = e?.message || 'Chyba pri analýze importu';
      previewBox.innerHTML = `<div class="error-banner">Chyba pri analýze: ${esc(errMsg)}</div>`;
      showToast(errMsg);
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
      <div class="stack" style="margin-top:0.5rem;">
        <div class="muted">
          Položiek: <strong>${summary.total}</strong> · Zhody v DB: <strong>${summary.db_duplicates}</strong> · Duplicity v dávke: <strong>${summary.batch_duplicates}</strong>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Kniha / Edícia</th>
                <th>Kontrola duplicít</th>
                <th>Akcia</th>
              </tr>
            </thead>
            <tbody>
              ${items.map((item, idx) => {
                const d = item.data;
                const copySummary = Array.isArray(d.copies)
                  ? d.copies.map((c) => [c.edition_label, c.status].filter(Boolean).join(' ')).join(', ') || `${d.copies.length} ks`
                  : [d.edition_label, d.status].filter(Boolean).join(' · ');
                const matchText = item.db_matches.length
                  ? `⚠️ Zhoda v DB: <strong>${esc(item.db_matches[0].title)}</strong> (${item.db_matches[0].copies.length} ks)`
                  : item.batch_match_index !== null
                    ? `⚠️ Duplicita s riadkom #${item.batch_match_index + 1} v tomto importe`
                    : '✓ Nové dielo';
                return `
                  <tr>
                    <td>${idx + 1}</td>
                    <td>
                      <strong>${esc(d.title || '—')}</strong>
                      <div class="muted">${esc([d.author, d.series_name ? `${d.series_name}${d.series_label ? ` #${d.series_label}` : ''}` : '', copySummary].filter(Boolean).join(' · '))}</div>
                    </td>
                    <td>${matchText}</td>
                    <td>
                      <select data-import-action="${idx}">
                        <option value="create_work" ${item.recommended_action === 'create_work' ? 'selected' : ''}>Vytvoriť nové dielo</option>
                        ${item.db_matches.length ? `<option value="add_copy" ${item.recommended_action === 'add_copy' ? 'selected' : ''}>Pripojiť ako exemplár (DB #${item.db_matches[0].id})</option>` : ''}
                        ${item.batch_match_index !== null ? `<option value="add_copy_batch" ${item.recommended_action === 'add_copy_batch' ? 'selected' : ''}>Pripojiť k riadku #${item.batch_match_index + 1}</option>` : ''}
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
        <div class="row">
          <button id="btn-import-commit" class="btn btn-primary" type="button">Potvrdiť a uložiť import</button>
        </div>
      </div>
    `;

    const commitBtn = document.getElementById('btn-import-commit');
    commitBtn.onclick = async () => {
      if (isImporting || isAnalyzing || !previewData) return;
      isImporting = true;

      commitBtn.disabled = true;
      commitBtn.textContent = 'Importujem... prosím čakaj';
      previewBtn.disabled = true;
      fileInput.disabled = true;

      const errorBox = document.getElementById('import-error-box');
      if (errorBox) errorBox.innerHTML = '';

      let succeeded = false;
      try {
        const commitItems = previewData.items.map((item, idx) => {
          const action = previewBox.querySelector(`[data-import-action="${idx}"]`).value;
          return {
            index: item.index,
            action,
            target_work_id: item.db_matches[0]?.id || null,
            batch_match_index: item.batch_match_index,
            data: item.data,
          };
        });
        const res = await api.importCommit({ series: previewData.series, items: commitItems });
        succeeded = true;
        previewData = null;

        const skippedPart = res.skipped ? `, preskočených ${res.skipped}` : '';
        const summaryMsg = `Import dokončený: vytvorených ${res.created_series} sérií, ${res.created_works} diel, ${res.added_copies} exemplárov${skippedPart}.`;
        previewBox.innerHTML = `<div class="success-banner">✓ ${esc(summaryMsg)}</div>`;
        showToast('Import úspešne dokončený');
      } catch (e) {
        const errMsg = e?.message || 'Chyba pri ukladaní importu';
        if (errorBox) {
          errorBox.innerHTML = `<div class="error-banner">Chyba pri importe: ${esc(errMsg)}</div>`;
        }
        showToast(errMsg);
      } finally {
        isImporting = false;
        previewBtn.disabled = false;
        fileInput.disabled = false;
        if (!succeeded && commitBtn) {
          commitBtn.disabled = false;
          commitBtn.textContent = 'Potvrdiť a uložiť import';
        }
      }
    };
  }
}
