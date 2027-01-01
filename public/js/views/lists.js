import { renderAntikvariatView } from './antikvariat.js?v=11';
import { renderVechslView } from './vechsl.js?v=11';

export function renderListsView(root, state) {
  let sub = state.listsSubTab === 'vechsl' ? 'vechsl' : 'antikvariat';

  root.innerHTML = `
    <div class="segmented-control" role="tablist" aria-label="Zoznamy">
      <button type="button" class="segmented-btn ${sub === 'antikvariat' ? 'active' : ''}" data-lists-sub="antikvariat" role="tab" aria-selected="${sub === 'antikvariat'}">Antikvariát</button>
      <button type="button" class="segmented-btn ${sub === 'vechsl' ? 'active' : ''}" data-lists-sub="vechsl" role="tab" aria-selected="${sub === 'vechsl'}">Vechsl &amp; Požičané</button>
    </div>
    <div id="lists-sub-root"></div>
  `;

  const subRoot = document.getElementById('lists-sub-root');

  function renderSub() {
    state.listsSubTab = sub;
    root.querySelectorAll('[data-lists-sub]').forEach((btn) => {
      const isActive = btn.dataset.listsSub === sub;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });
    if (sub === 'vechsl') {
      renderVechslView(subRoot, state);
    } else {
      renderAntikvariatView(subRoot, state);
    }
  }

  root.querySelectorAll('[data-lists-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.listsSub === sub) return;
      sub = btn.dataset.listsSub;
      renderSub();
    });
  });

  renderSub();
}
