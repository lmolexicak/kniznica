import { api } from '../api.js';
import { openWorkModal } from '../modals.js';
import { OWNERS, buildBazaarLinks, debounce, esc, renderCopyBadge, renderOwnerDots, showToast } from '../utils.js';

export function renderAntikvariatView(root, state) {
  let search = '';

  root.innerHTML = `
    <div class="toolbar">
      <input id="hunt-search" class="toolbar-search" type="search" placeholder="Rýchle hľadanie v chýbajúcich knihách…">
      <div class="chip-group">
        ${OWNERS.map((o) => `<button type="button" class="owner-chip ${state.owner === o ? 'active' : ''}" data-owner="${o}">${o}</button>`).join('')}
      </div>
    </div>
    <div id="hunt-list" class="hunt-list"></div>
  `;

  async function load() {
    const { works } = await api.listWorks({ missing_only: 1, q: search, owner: state.owner });
    const listEl = document.getElementById('hunt-list');

    if (!works.length) {
      listEl.innerHTML = `<div class="empty-state">Nič nechýba! Žiadne položky vo wishliste, na upgrade ani chýbajúce diely sérií.</div>`;
      return;
    }

    listEl.innerHTML = works.map((w) => {
      const links = buildBazaarLinks(w.title, w.author);
      const targetCopy = w.copies.find((c) => c.status === 'wishlist' || c.status === 'upgrade');
      return `
        <article class="hunt-item">
          <div class="hunt-top">
            <div style="cursor:pointer;" data-open-work="${w.id}">
              <div class="row" style="gap:0.4rem;">
                <span class="work-title">${esc(w.title)}</span>
                ${renderOwnerDots(w.owner_tags)}
              </div>
              <div class="work-meta">
                ${esc([w.author, w.series_name ? `${w.series_name}${w.series_label ? ` #${w.series_label}` : ''}` : ''].filter(Boolean).join(' · '))}
              </div>
              ${w.copies.length ? `<div class="badges">${w.copies.map(renderCopyBadge).join('')}</div>` : '<div class="badges"><span class="badge">Chýbajúci diel série</span></div>'}
              ${w.bazaar_price_note ? `<div class="price-note">${esc(w.bazaar_price_note)}</div>` : ''}
            </div>
            <button class="btn btn-primary btn-sm" data-caught-work="${w.id}" data-caught-copy="${targetCopy ? targetCopy.id : ''}" type="button">
              Ulovené (Na ceste)
            </button>
          </div>
          <div class="bazaar-links">
            ${links.map((l) => `<a class="bazaar-link" href="${l.url}" target="_blank" rel="noopener">${l.name} ↗</a>`).join('')}
          </div>
        </article>
      `;
    }).join('');

    listEl.querySelectorAll('[data-open-work]').forEach((el) => {
      el.onclick = () => openWorkModal(Number(el.dataset.openWork), load);
    });

    listEl.querySelectorAll('[data-caught-work]').forEach((btn) => {
      btn.onclick = async () => {
        const copyId = btn.dataset.caughtCopy;
        const workId = Number(btn.dataset.caughtWork);
        if (copyId) {
          await api.updateCopy(Number(copyId), { status: 'ordered' });
        } else {
          await api.createCopy({ work_id: workId, status: 'ordered', language: 'SK' });
        }
        showToast('Označené ako Na ceste');
        load();
      };
    });
  }

  root.querySelectorAll('.owner-chip').forEach((btn) => {
    btn.onclick = () => {
      state.owner = state.owner === btn.dataset.owner ? '' : btn.dataset.owner;
      root.querySelectorAll('.owner-chip').forEach((b) => b.classList.toggle('active', b.dataset.owner === state.owner));
      load();
    };
  });

  document.getElementById('hunt-search').addEventListener('input', debounce((e) => {
    search = e.target.value.trim();
    load();
  }, 200));

  load();
}
