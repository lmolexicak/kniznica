import { api } from '../api.js?v=4';
import { popBackLayer, pushBackLayer } from '../backStack.js';
import { readCopyForm } from '../modalsEdit.js?v=4';
import {
  bindOwnerSelectors,
  debounce,
  esc,
  renderCopyBadge,
  renderCover,
  renderOwnerSelector,
  showToast,
} from '../utils.js?v=4';

function cleanIsbnLocal(raw) {
  return String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

export async function renderAddImportView(root, state) {
  const { series } = await api.listSeries();
  let pendingCoverUrl = null;
  let lastDupMatches = [];
  let activeStream = null;
  let scanTimer = null;

  const canScan = typeof window !== 'undefined'
    && 'BarcodeDetector' in window
    && Boolean(navigator.mediaDevices?.getUserMedia);

  root.innerHTML = `
    <div class="stack">
      <section class="card">
        <div class="isbn-bar">
          <input id="qa-isbn-lookup" type="text" inputmode="numeric" placeholder="Načítať cez ISBN (10 alebo 13 znakov)…">
          <button id="btn-isbn-search" class="btn btn-sm btn-primary" type="button">Hľadať</button>
          ${canScan ? `<button id="btn-isbn-scan" class="btn btn-sm" type="button">📷 Skenovať kód</button>` : ''}
        </div>

        <div id="isbn-scanner-box" class="scanner-box" style="display:none;">
          <video id="isbn-scanner-video" autoplay playsinline muted></video>
          <div class="row-between" style="margin-top:0.45rem;">
            <span class="muted">Namier kameru na čiarový kód ISBN…</span>
            <button id="btn-isbn-scan-stop" class="btn btn-sm" type="button">Zrušiť</button>
          </div>
        </div>

        <div id="isbn-cover-preview"></div>
        <div id="dup-warning-box"></div>

        <form id="quick-add-form" class="stack">
          <div class="form-grid">
            <div><label>Názov knihy *</label><input id="qa-title" name="title" type="text" required placeholder="napr. Farba mágie"></div>
            <div><label>Autor</label><input id="qa-author" name="author" type="text" placeholder="napr. Terry Pratchett"></div>
            <div>
              <label>Séria</label>
              <select name="series_id">
                <option value="">— Bez série —</option>
                ${series.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
              </select>
            </div>
            <div><label>Poradie v sérii</label><input name="series_order" type="number" step="0.5" placeholder="1"></div>
            <div>
              <label>Vlastníci</label>
              ${renderOwnerSelector(state.owner || 'M', 'owner_tags')}
            </div>
            <div>
              <label>Stav</label>
              <select name="status">
                <option value="owned" selected>Doma</option>
                <option value="wishlist">Wishlist</option>
                <option value="vechsl">Vechsl</option>
                <option value="ordered">Na ceste</option>
                <option value="upgrade">Na upgrade</option>
                <option value="lent">Požičané</option>
              </select>
            </div>
            <div><label>Edícia / vydanie</label><input name="edition_label" type="text" placeholder="napr. Talpress 1993"></div>
            <div>
              <label>Jazyk</label>
              <select name="language">
                <option value="SK" selected>SK</option>
                <option value="CZ">CZ</option>
                <option value="EN">EN</option>
                <option value="OTHER">OTHER</option>
              </select>
            </div>
          </div>

          <details class="details-block">
            <summary>+ Podrobnosti (voliteľné)</summary>
            <div class="stack">
              <div class="form-grid">
                <div><label>Originálny názov</label><input id="qa-orig" name="original_title" type="text" placeholder="napr. The Colour of Magic"></div>
                <div><label>Označenie dielu</label><input name="series_label" type="text" placeholder="1 alebo Vianočná"></div>
                <div><label>Väzba</label><input name="binding" type="text" placeholder="PB, HB, komiks, box"></div>
                <div><label>Stav knihy</label><input name="condition" type="text" placeholder="nová, výborná, dobrá"></div>
                <div><label>Zdroj</label><input name="source" type="text" placeholder="Vinted, Knihobot, Darček"></div>
                <div><label>Cena (€)</label><input name="price_eur" type="number" step="0.01"></div>
                <div><label>Poloha</label><input name="location" type="text" placeholder="Obývačka, Spálňa"></div>
                <div><label>Požičané komu</label><input name="lent_to" type="text"></div>
                <div><label>ISBN</label><input name="isbn" type="text" inputmode="numeric" placeholder="978…"></div>
                <div><label>Bazárová poznámka</label><input name="bazaar_price_note" type="text" placeholder="KB 4 € | Restorio 3.50 €"></div>
              </div>
              <div class="row">
                <label class="toggle-label"><input type="checkbox" name="is_public_vechsl"> Verejný Vechsl</label>
                <label class="toggle-label"><input type="checkbox" name="is_public_wishlist"> Verejný Wishlist</label>
              </div>
              <div class="form-grid">
                <div><label>Verejná poznámka</label><input name="public_note" type="text"></div>
                <div><label>Súkromná poznámka</label><input name="private_note" type="text"></div>
              </div>
            </div>
          </details>

          <button class="btn btn-primary btn-block" type="submit">Pridať knihu do knižnice</button>
        </form>
      </section>
    </div>
  `;

  bindOwnerSelectors(root);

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
          <div style="font-size:0.85rem;font-weight:600;">Nájdená obálka z ISBN</div>
          <div class="muted" style="font-size:0.76rem;">Pri uložení sa automaticky priradí k tomuto vydaniu.</div>
          <div><button type="button" class="btn btn-sm" id="btn-clear-pending-cover">Nepoužiť obálku</button></div>
        </div>
      </div>
    `;
    document.getElementById('btn-clear-pending-cover').onclick = () => {
      pendingCoverUrl = null;
      renderPendingCover();
      if (lastDupMatches.length) renderDupMatches();
    };
  }

  function resetQuickAdd() {
    form.reset();
    isbnInput.value = '';
    pendingCoverUrl = null;
    lastDupMatches = [];
    renderPendingCover();
    dupBox.innerHTML = '';
  }

  function getCurrentIsbn() {
    const copyIsbnEl = form.querySelector('[name="isbn"]');
    return String(copyIsbnEl?.value || isbnInput.value || '').trim();
  }

  function getUseCoverChoice(workId) {
    const cb = dupBox.querySelector(`[data-use-cover="${workId}"]`);
    return cb ? cb.checked : false;
  }

  function renderDupMatches() {
    if (!lastDupMatches.length) {
      dupBox.innerHTML = '';
      return;
    }

    const currentIsbn = getCurrentIsbn();
    const cleanedCurrentIsbn = cleanIsbnLocal(currentIsbn);

    dupBox.innerHTML = `
      <div class="existing-work-box">
        <div class="existing-work-title">Toto dielo už máš v knižnici</div>
        ${lastDupMatches.map((m) => {
          const copies = Array.isArray(m.copies) ? m.copies : [];
          return `
            <div class="dup-match-card">
              <div class="dup-match-main">
                ${renderCover(m, { size: 'sm' })}
                <div class="dup-match-body">
                  <div>
                    <strong>${esc(m.title)}</strong>
                    ${m.author ? `<span class="muted"> · ${esc(m.author)}</span>` : ''}
                    ${m.series_name ? `<span class="badge badge-series" style="margin-left:0.3rem;">${esc(m.series_name)}${m.series_label ? ` #${esc(m.series_label)}` : ''}</span>` : ''}
                  </div>

                  ${pendingCoverUrl ? `
                    <label class="toggle-label dup-replace-cover">
                      <input type="checkbox" data-use-cover="${m.id}" checked>
                      Použiť túto obálku pre vybrané vydanie
                    </label>
                  ` : ''}

                  <div class="dup-copies-list">
                    ${copies.length ? copies.map((c) => {
                      const extraLang = c.edition_label && c.language ? `<span class="muted">${esc(c.language)}</span>` : '';
                      const cleanedCopyIsbn = cleanIsbnLocal(c.isbn);
                      const hasDiffIsbn = Boolean(cleanedCopyIsbn && cleanedCurrentIsbn && cleanedCopyIsbn !== cleanedCurrentIsbn);
                      const isbnInfo = c.isbn
                        ? (hasDiffIsbn
                          ? `<span class="dup-isbn-diff" title="Toto vydanie už má iné ISBN">⚠ ISBN ${esc(c.isbn)}</span>`
                          : `<span class="muted">ISBN ${esc(c.isbn)}</span>`)
                        : `<span class="muted">bez ISBN</span>`;
                      return `
                        <div class="dup-copy-item">
                          <div class="row" style="gap:0.35rem;">
                            ${renderCopyBadge(c)}
                            ${extraLang}
                            ${isbnInfo}
                          </div>
                          <button class="btn btn-sm" type="button" data-update-copy="${c.id}" data-work-id="${m.id}">
                            Aktualizovať toto vydanie
                          </button>
                        </div>
                      `;
                    }).join('') : '<div class="muted" style="font-size:0.78rem;">Bez exemplára</div>'}
                  </div>

                  <div class="row" style="margin-top:0.25rem;">
                    <button class="btn btn-primary btn-sm" type="button" data-attach-work="${m.id}">
                      + Pridať ako nové vydanie
                    </button>
                  </div>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    dupBox.querySelectorAll('[data-update-copy]').forEach((btn) => {
      btn.onclick = async () => {
        const copyId = Number(btn.dataset.updateCopy);
        const workId = Number(btn.dataset.workId);
        const isbnVal = getCurrentIsbn();
        const useCover = getUseCoverChoice(workId);

        const payload = {};
        if (isbnVal) payload.isbn = isbnVal;
        if (pendingCoverUrl && useCover) {
          payload.cover_url = pendingCoverUrl;
          payload.replace_cover = true;
        }

        if (!payload.isbn && !payload.cover_url) {
          showToast('Zadaj ISBN alebo načítaj obálku na aktualizáciu');
          return;
        }

        btn.disabled = true;
        const origText = btn.textContent;
        btn.textContent = 'Ukladám…';
        try {
          const res = await api.patchCopy(copyId, payload);
          const msg = res.cover_updated && payload.isbn
            ? 'Vydanie a obálka aktualizované'
            : res.cover_updated
              ? 'Obálka vydania aktualizovaná'
              : 'Vydanie aktualizované';
          showToast(msg);
          resetQuickAdd();
        } catch (e) {
          showToast(e?.message || 'Chyba pri aktualizácii vydania');
          btn.disabled = false;
          btn.textContent = origText;
        }
      };
    });

    dupBox.querySelectorAll('[data-attach-work]').forEach((btn) => {
      btn.onclick = async () => {
        const workId = Number(btn.dataset.attachWork);
        const copyData = readCopyForm(form);
        const payload = { work_id: workId, ...copyData };
        if (pendingCoverUrl && getUseCoverChoice(workId)) {
          payload.cover_url = pendingCoverUrl;
          payload.replace_cover = true;
        }
        btn.disabled = true;
        try {
          const res = await api.createCopy(payload);
          showToast(res.cover_updated
            ? 'Nové vydanie pridané aj s obálkou'
            : 'Nové vydanie pridané k dielu');
          resetQuickAdd();
        } catch (e) {
          showToast(e?.message || 'Chyba pri pridávaní vydania');
          btn.disabled = false;
        }
      };
    });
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
    if (!popBackLayer('isbn-scanner')) stopScannerUi();
  }

  async function runDuplicateCheck() {
    const title = titleEl.value.trim();
    const orig = origEl?.value.trim() || '';
    const isbn = getCurrentIsbn();
    if (title.length < 2 && orig.length < 2 && cleanIsbnLocal(isbn).length < 10) {
      lastDupMatches = [];
      dupBox.innerHTML = '';
      return;
    }
    try {
      const { matches } = await api.checkDuplicate(title, authorEl.value.trim(), orig, isbn);
      lastDupMatches = Array.isArray(matches) ? matches : [];
      renderDupMatches();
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
  origEl?.addEventListener('input', checkDup);
  authorEl.addEventListener('input', checkDup);
  form.querySelector('[name="isbn"]')?.addEventListener('input', checkDup);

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
    resetQuickAdd();
  };
}
