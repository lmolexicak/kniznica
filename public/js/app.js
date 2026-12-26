import { clearBackLayers } from './backStack.js';
import { initModalEvents } from './modals.js';
import { initThemeToggle } from './utils.js';
import { renderLibraryView } from './views/library.js';
import { renderSeriesView } from './views/series.js';
import { renderAntikvariatView } from './views/antikvariat.js';
import { renderVechslView } from './views/vechsl.js';
import { renderAddImportView } from './views/addImport.js';

const state = {
  tab: 'library',
  owner: '',
  viewToken: 0,
};

const views = {
  library: renderLibraryView,
  series: renderSeriesView,
  antikvariat: renderAntikvariatView,
  vechsl: renderVechslView,
  add: renderAddImportView,
};

function navigate(tab) {
  if (!views[tab]) tab = 'library';
  state.tab = tab;
  state.viewToken += 1;
  clearBackLayers();
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  const root = document.getElementById('app');
  views[tab](root, state, navigate);
}

function init() {
  initThemeToggle();
  initModalEvents();

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.tab));
  });

  navigate('library');
}

init();
