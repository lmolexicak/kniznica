import { api } from '../api.js?v=10';
import { openWorkModal } from '../modals.js?v=11';
import { esc, renderCopyBadge, showToast } from '../utils.js?v=4';

export function renderVechslView(root) {
  root.innerHTML = `
    <div class="stack">
      <section>
        <div class="row-between" style="margin-bottom:0.55rem;">
          <h2 style="margin:0;font-size:1.05rem;">Na výmenu / predaj (Vechsl)</h2>
          <a href="/verejne" target="_blank" rel="noopener" class="btn btn-sm">Otvoriť verejný zoznam ↗</a>
        </div>
        <div id="vechsl-list" class="stack"></div>
      </section>

      <section style="margin-top:0.75rem;">
        <h2 style="margin:0 0 0.55rem;font-size:1.05rem;">Požičané knihy</h2>
        <div id="lent-list" class="stack"></div>
      </section>
    </div>
  `;

  async function load() {
    const [vechslData, lentData] = await Promise.all([
      api.listWorks({ status: 'vechsl' }),
      api.listWorks({ status: 'lent' }),
    ]);

    const vechslCopies = [];
    for (const w of vechslData.works || []) {
      for (const c of w.copies) {
        if (c.status === 'vechsl') vechslCopies.push({ work: w, copy: c });
      }
    }

    const lentCopies = [];
    for (const w of lentData.works || []) {
      for (const c of w.copies) {
        if (c.status === 'lent') lentCopies.push({ work: w, copy: c });
      }
    }

    const vechslEl = document.getElementById('vechsl-list');
    vechslEl.innerHTML = vechslCopies.length
      ? vechslCopies.map(({ work, copy }) => `
        <article class="card">
          <div class="row-between">
            <div style="cursor:pointer;" data-open-work="${work.id}">
              <div class="work-title">${esc(work.title)}</div>
              <div class="work-meta">${esc([work.author, copy.edition_label, copy.condition].filter(Boolean).join(' · '))}</div>
              ${copy.public_note ? `<div class="muted" style="margin-top:0.25rem;">Verejná pozn.: ${esc(copy.public_note)}</div>` : ''}
            </div>
            <div class="row">
              <label class="toggle-label">
                <input type="checkbox" data-toggle-public="${copy.id}" ${copy.is_public_vechsl ? 'checked' : ''}>
                Zobraziť verejne
              </label>
              <button class="btn btn-sm" data-mark-owned="${copy.id}" type="button">Späť domov</button>
            </div>
          </div>
        </article>
      `).join('')
      : '<div class="empty-state">Žiadne kusy označené na Vechsl.</div>';

    const lentEl = document.getElementById('lent-list');
    lentEl.innerHTML = lentCopies.length
      ? lentCopies.map(({ work, copy }) => `
        <article class="card">
          <div class="row-between">
            <div style="cursor:pointer;" data-open-work="${work.id}">
              <div class="work-title">${esc(work.title)}</div>
              <div class="badges">
                ${renderCopyBadge(copy)}
                ${copy.lent_to ? `<span class="badge">U koho: ${esc(copy.lent_to)}</span>` : ''}
              </div>
            </div>
            <button class="btn btn-primary btn-sm" data-return-copy="${copy.id}" type="button">Vrátené domov</button>
          </div>
        </article>
      `).join('')
      : '<div class="empty-state">Momentálne nie sú žiadne knihy požičané.</div>';

    root.querySelectorAll('[data-open-work]').forEach((el) => {
      el.onclick = () => openWorkModal(Number(el.dataset.openWork), load);
    });

    root.querySelectorAll('[data-toggle-public]').forEach((chk) => {
      chk.onchange = async () => {
        await api.updateCopy(Number(chk.dataset.togglePublic), { is_public_vechsl: chk.checked ? 1 : 0 });
        showToast(chk.checked ? 'Zobrazené na verejnej stránke' : 'Skryté z verejnej stránky');
      };
    });

    root.querySelectorAll('[data-mark-owned]').forEach((btn) => {
      btn.onclick = async () => {
        await api.updateCopy(Number(btn.dataset.markOwned), { status: 'owned', is_public_vechsl: 0 });
        showToast('Presunuté späť do zbierky (Doma)');
        load();
      };
    });

    root.querySelectorAll('[data-return-copy]').forEach((btn) => {
      btn.onclick = async () => {
        await api.updateCopy(Number(btn.dataset.returnCopy), { status: 'owned', lent_to: '' });
        showToast('Označené ako vrátené domov');
        load();
      };
    });
  }

  load();
}
