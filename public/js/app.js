import { clearBackLayers, popBackLayer, pushBackLayer } from './backStack.js';
import { initModalEvents, setModalNavigator } from './modals.js?v=10';
import { openImportModal } from './modalsEdit.js?v=10';
import { initThemeToggle } from './utils.js?v=4';
import { renderLibraryView } from './views/library.js?v=10';
import { renderSeriesView } from './views/series.js?v=11';
import { renderListsView } from './views/lists.js?v=10';
import { renderAddImportView } from './views/addImport.js?v=10';

const state = {
  tab: 'library',
  owner: '',
  listsSubTab: 'antikvariat',
  authorFilter: '',
  openSeriesId: null,
  viewToken: 0,
};

const views = {
  library: renderLibraryView,
  series: renderSeriesView,
  lists: renderListsView,
  add: renderAddImportView,
};

function renderTab(tab) {
  if (!views[tab]) tab = 'library';
  state.tab = tab;
  state.viewToken += 1;
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  const root = document.getElementById('app');
  views[tab](root, state, navigate);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function navigate(tab) {
  if (!views[tab]) tab = 'library';

  if (tab === 'library') {
    clearBackLayers();
  } else {
    clearBackLayers('sub-tab');
    pushBackLayer('sub-tab', () => {
      if (state.tab !== 'library') renderTab('library');
    });
  }

  renderTab(tab);
}

function initTopbarMenu() {
  const toggleBtn = document.getElementById('menu-toggle');
  const menu = document.getElementById('topbar-menu');
  if (!toggleBtn || !menu) return;

  function closeMenuUi() {
    menu.classList.remove('open');
    menu.setAttribute('aria-hidden', 'true');
    toggleBtn.setAttribute('aria-expanded', 'false');
  }

  function closeMenu() {
    if (!menu.classList.contains('open')) return;
    if (!popBackLayer('topbar-menu')) closeMenuUi();
  }

  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu.classList.contains('open')) {
      closeMenu();
    } else {
      menu.classList.add('open');
      menu.setAttribute('aria-hidden', 'false');
      toggleBtn.setAttribute('aria-expanded', 'true');
      pushBackLayer('topbar-menu', closeMenuUi);
    }
  });

  document.addEventListener('click', (e) => {
    if (menu.classList.contains('open') && !e.target.closest('.menu-wrap')) {
      closeMenu();
    }
  });

  document.getElementById('menu-json-import')?.addEventListener('click', () => {
    closeMenu();
    setTimeout(() => {
      openImportModal(() => renderTab(state.tab));
    }, 30);
  });

  document.getElementById('menu-theme-toggle')?.addEventListener('click', () => {
    closeMenu();
  });
}

function init() {
  initThemeToggle();
  initModalEvents();
  initTopbarMenu();

  setModalNavigator({
    openSeries: (seriesId) => {
      state.openSeriesId = seriesId;
      setTimeout(() => navigate('series'), 30);
    },
    filterByAuthor: (author) => {
      state.authorFilter = author;
      setTimeout(() => navigate('library'), 30);
    },
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.tab));
  });

  renderTab('library');
}

init();
