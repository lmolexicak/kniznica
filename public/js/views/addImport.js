import { api } from '../api.js';
import { copyFormFields, readCopyForm } from '../modals.js';
import { debounce, esc, renderCopyBadge, showToast } from '../utils.js';

export async function renderAddImportView(root) {
  const { series } = await api.listSeries();
  let previewData = null;

  root.innerHTML = `
    <div class="stack">
      <section class="card">
        <h2 style="margin:0 0 0.75rem;font-size:1.05rem;">Rýchle pridanie knihy</h2>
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

  const checkDup = debounce(async () => {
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
          await api.createCopy({ work_id: Number(btn.dataset.attachWork), ...copyData });
          showToast('Exemplár pripojený k existujúcemu dielu');
          form.reset();
          dupBox.innerHTML = '';
        };
      });
    } catch {
      // ignore transient check errors
    }
  }, 350);

  titleEl.addEventListener('input', checkDup);
  origEl.addEventListener('input', checkDup);
  authorEl.addEventListener('input', checkDup);

  form.onsubmit = async (e) => {
    e.preventDefault();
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
      copy: readCopyForm(form),
    };
    await api.createWork(workData);
    showToast('Kniha pridaná do knižnice');
    form.reset();
    dupBox.innerHTML = '';
  };

  // JSON Import
  const fileInput = document.getElementById('import-file');
  const jsonArea = document.getElementById('import-json');
  const previewBox = document.getElementById('import-preview-box');

  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    jsonArea.value = await file.text();
  };

  document.getElementById('btn-import-preview').onclick = async () => {
    let parsed;
    try {
      parsed = JSON.parse(jsonArea.value);
    } catch {
      showToast('Neplatný JSON formát');
      return;
    }
    try {
      previewData = await api.importPreview(parsed);
      renderPreview();
    } catch (e) {
      showToast(e.message);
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
        <div class="row">
          <button id="btn-import-commit" class="btn btn-primary" type="button">Potvrdiť a uložiť import</button>
        </div>
      </div>
    `;

    document.getElementById('btn-import-commit').onclick = async () => {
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
      showToast(`Hotovo! Série: +${res.created_series}, Diela: +${res.created_works}, Exempláre: +${res.added_copies}, Preskočené: ${res.skipped}`);
      previewBox.innerHTML = '';
      previewData = null;
    };
  }
}
