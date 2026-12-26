import { api } from '../api.js';
import { popBackLayer, pushBackLayer } from '../backStack.js';
import { openWorkModal } from '../modals.js';
import { OWNERS, coverAssetUrl, esc, renderCopyBadge, renderCover, renderOwnerDots, showToast } from '../utils.js';

export function renderSeriesView(root, state) {
  const viewToken = state.viewToken;
  let selectedSeriesId = null;

  function closeDetailUi() {
    selectedSeriesId = null;
    if (state.viewToken === viewToken) {
      renderList();
    }
  }

  async function renderList() {
    const { series } = await api.listSeries(state.owner);
    const groups = new Map();
    for (const s of series) {
      const key = s.universe || 'Ostatné série';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    }

    root.innerHTML = `
      <div class="row-between" style="margin-bottom:0.9rem;">
        <div class="chip-group">
          ${OWNERS.map((o) => `<button type="button" class="owner-chip ${state.owner === o ? 'active' : ''}" data-owner="${o}">${o}</button>`).join('')}
        </div>
        <button class="btn btn-primary btn-sm" id="toggle-new-series" type="button">+ Nová séria</button>
      </div>

      <form id="new-series-form" class="card stack" style="display:none;margin-bottom:1rem;">
        <div class="form-grid">
          <div><label>Názov série *</label><input name="name" type="text" required placeholder="napr. Úžasná Plochozem"></div>
          <div><label>Univerzum / skupina</label><input name="universe" type="text" placeholder="napr. Discworld, DC, Marvel"></div>
          <div><label>Predvolený autor</label><input name="default_author" type="text" placeholder="napr. Terry Pratchett"></div>
          <div><label>Plánovaný počet dielov</label><input name="total_planned" type="number" min="1" placeholder="napr. 41"></div>
          <div><label>Vlastníci (CSV: M,L,B,T)</label><input name="owner_tags" type="text" value="${esc(state.owner || 'M')}"></div>
        </div>
        <div class="row">
          <button class="btn btn-primary btn-sm" type="submit">Vytvoriť sériu</button>
          <button class="btn btn-sm" type="button" id="cancel-new-series">Zrušiť</button>
        </div>
      </form>

      ${series.length ? [...groups.entries()].map(([universe, items]) => `
        <section style="margin-bottom:1.25rem;">
          <h3 style="margin:0 0 0.6rem;font-size:0.95rem;color:var(--text-muted);">${esc(universe)}</h3>
          <div class="series-grid">
            ${items.map((s) => {
              const total = s.total_works || 0;
              const pct = total ? Math.round((s.owned_works / total) * 100) : 0;
              const previews = Array.isArray(s.preview_covers) ? s.preview_covers.slice(0, 4) : [];
              return `
                <article class="work-card" data-series-id="${s.id}">
                  <div>
                    <div class="work-card-head">
                      <div class="work-title">${esc(s.name)}</div>
                      <div class="row" style="gap:0.2rem;">${renderOwnerDots(s.owner_tags)}</div>
                    </div>
                    ${s.default_author ? `<div class="work-meta">${esc(s.default_author)}</div>` : ''}
                    ${previews.length ? `
                      <div class="series-cover-strip">
                        ${previews.map((key) => `<img src="${esc(coverAssetUrl(key))}" alt="" loading="lazy">`).join('')}
                      </div>
                    ` : ''}
                  </div>
                  <div>
                    <div class="row-between muted" style="font-size:0.8rem;">
                      <span>Doma: <strong>${s.owned_works}</strong> / ${total}</span>
                      <span>${pct} %</span>
                    </div>
                    <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        </section>
      `).join('') : '<div class="empty-state">Zatiaľ nemáš žiadnu sériu. Vytvor prvú tlačidlom <strong>+ Nová séria</strong>.</div>'}
    `;

    root.querySelectorAll('.owner-chip').forEach((btn) => {
      btn.onclick = () => {
        state.owner = state.owner === btn.dataset.owner ? '' : btn.dataset.owner;
        renderList();
      };
    });

    const form = document.getElementById('new-series-form');
    document.getElementById('toggle-new-series').onclick = () => {
      form.style.display = form.style.display === 'none' ? 'flex' : 'none';
    };
    document.getElementById('cancel-new-series').onclick = () => {
      form.style.display = 'none';
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      await api.createSeries(Object.fromEntries(fd.entries()));
      showToast('Séria vytvorená');
      renderList();
    };

    root.querySelectorAll('[data-series-id]').forEach((card) => {
      card.onclick = () => {
        selectedSeriesId = Number(card.dataset.seriesId);
        renderDetail();
      };
    });
  }

  async function renderDetail() {
    const { series, works } = await api.getSeries(selectedSeriesId);
    const total = series.total_works || works.length;
    const pct = total ? Math.round((series.owned_works / total) * 100) : 0;

    root.innerHTML = `
      <div class="row-between" style="margin-bottom:0.85rem;">
        <button class="btn btn-sm" id="back-to-series" type="button">← Späť na série</button>
        <button class="btn btn-danger btn-sm" id="delete-series-btn" type="button">Zmazať sériu</button>
      </div>

      <div class="card" style="margin-bottom:1rem;">
        <div class="row-between">
          <div>
            <h2 style="margin:0;font-size:1.15rem;">${esc(series.name)}</h2>
            <div class="muted">${esc([series.universe, series.default_author].filter(Boolean).join(' · '))}</div>
          </div>
          <div class="row">${renderOwnerDots(series.owner_tags)}</div>
        </div>
        <div class="row-between muted" style="margin-top:0.65rem;">
          <span>Vlastnené diely: <strong>${series.owned_works}</strong> / ${total} (${pct} %) · Chýba v mriežke: ${series.missing_works}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>

        <details style="margin-top:0.85rem;">
          <summary class="btn btn-sm" style="display:inline-flex;list-style:none;">Vygenerovať chýbajúce sloty (1..N)</summary>
          <form id="gen-slots-form" class="row" style="margin-top:0.65rem;">
            <input name="from" type="number" value="1" min="0" style="width:90px;" placeholder="Od">
            <input name="to" type="number" value="${series.total_planned || 10}" min="1" style="width:90px;" placeholder="Do">
            <input name="prefix" type="text" value="${esc(series.name)}" style="flex:1;min-width:160px;" placeholder="Prefix názvu">
            <button class="btn btn-primary btn-sm" type="submit">Vygenerovať</button>
          </form>
        </details>
      </div>

      ${works.length ? `
        <div class="slots-grid">
          ${works.map((w) => {
            const label = w.series_label || (w.series_order !== null ? String(w.series_order) : '—');
            if (w.has_owned) {
              return `
                <article class="work-card work-card-with-cover" data-work-id="${w.id}">
                  ${renderCover(w, { size: 'sm' })}
                  <div class="work-card-body">
                    <div>
                      <div class="slot-num">Diel #${esc(label)}</div>
                      <div class="work-title">${esc(w.title)}</div>
                    </div>
                    <div class="badges">${w.copies.map(renderCopyBadge).join('')}</div>
                  </div>
                </article>
              `;
            }
            return `
              <article class="ghost-card">
                <div class="work-card-with-cover" style="cursor:pointer;" data-work-id="${w.id}">
                  ${renderCover(w, { size: 'sm', ghost: true })}
                  <div class="work-card-body">
                    <div>
                      <div class="slot-num">Chýba · #${esc(label)}</div>
                      <div class="work-title">${esc(w.title)}</div>
                      ${w.copies.length ? `<div class="badges">${w.copies.map(renderCopyBadge).join('')}</div>` : ''}
                    </div>
                  </div>
                </div>
                <button class="btn btn-primary btn-sm" data-quick-own="${w.id}" type="button">+ Mám / Kúpil som</button>
              </article>
            `;
          }).join('')}
        </div>
      ` : '<div class="empty-state">Séria zatiaľ nemá žiadne diely. Použi generátor slotov vyššie alebo pridaj knihu do tejto série.</div>'}
    `;

    document.getElementById('back-to-series').onclick = () => {
      popBackLayer('series-detail');
    };

    document.getElementById('delete-series-btn').onclick = async () => {
      if (!confirm(`Zmazať sériu "${series.name}"? (Samotné knihy zostanú v knižnici.)`)) return;
      await api.deleteSeries(series.id);
      showToast('Séria zmazaná');
      popBackLayer('series-detail');
    };

    document.getElementById('gen-slots-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await api.generateSlots(series.id, Object.fromEntries(fd.entries()));
      showToast(`Vytvorené sloty: ${res.created}, preskočené: ${res.skipped}`);
      renderDetail();
    };

    root.querySelectorAll('[data-work-id]').forEach((el) => {
      el.onclick = () => openWorkModal(Number(el.dataset.workId), renderDetail);
    });

    root.querySelectorAll('[data-quick-own]').forEach((btn) => {
      btn.onclick = async () => {
        const workId = Number(btn.dataset.quickOwn);
        await api.createCopy({ work_id: workId, status: 'owned', language: 'SK' });
        showToast('Pridané do zbierky (Doma)');
        renderDetail();
      };
    });

    pushBackLayer('series-detail', closeDetailUi);
  }

  renderList();
}
