import { esc } from './utils.js?v=4';

const cmpSk = (a, b) =>
  String(a || '').localeCompare(String(b || ''), 'sk', { sensitivity: 'base' });

function normalizeSearch(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function sortSeriesAZ(seriesList) {
  return [...(Array.isArray(seriesList) ? seriesList : [])].sort((a, b) => cmpSk(a.name, b.name));
}

export function renderSeriesPicker({
  name = 'series_id',
  placeholder = 'Vybrať alebo hľadať sériu...',
} = {}) {
  return `
    <div class="series-picker" data-series-picker="${esc(name)}">
      <input type="hidden" name="${esc(name)}" value="">
      <div class="series-picker-input-wrap">
        <input
          type="text"
          class="series-picker-input"
          placeholder="${esc(placeholder)}"
          autocomplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="false"
        >
        <button
          type="button"
          class="series-picker-clear"
          aria-label="Odpojiť sériu"
          title="Bez série"
        >×</button>
      </div>
      <div class="series-picker-dropdown" role="listbox" aria-hidden="true"></div>
    </div>
  `;
}

export function bindSeriesPicker(container, seriesList, {
  name = 'series_id',
  initialSeriesId = null,
  onChange = null,
} = {}) {
  const wrap = container?.querySelector(`[data-series-picker="${name}"]`);
  if (!wrap) return null;

  const hiddenInput = wrap.querySelector('input[type="hidden"]');
  const textInput = wrap.querySelector('.series-picker-input');
  const clearBtn = wrap.querySelector('.series-picker-clear');
  const dropdown = wrap.querySelector('.series-picker-dropdown');

  const sorted = sortSeriesAZ(seriesList).map((s) => ({
    ...s,
    _search: normalizeSearch([s.name, s.default_author].filter(Boolean).join(' ')),
  }));
  const byId = new Map(sorted.map((s) => [Number(s.id), s]));

  let selectedId = null;
  let isOpen = false;
  let isTyping = false;
  let activeIndex = -1;
  let currentItems = [];

  function syncClearBtn() {
    clearBtn.classList.toggle('visible', selectedId !== null || Boolean(textInput.value));
  }

  function applySelection(id, { silent = false } = {}) {
    const numId = id === null || id === undefined || id === '' ? null : Number(id);
    const found = numId !== null ? byId.get(numId) || null : null;
    selectedId = found ? Number(found.id) : null;
    hiddenInput.value = selectedId !== null ? String(selectedId) : '';
    textInput.value = found ? found.name : '';
    isTyping = false;
    syncClearBtn();
    if (!silent) onChange?.(found);
  }

  function renderDropdown() {
    const q = isTyping ? normalizeSearch(textInput.value) : '';
    currentItems = q
      ? sorted.filter((s) => s._search.includes(q))
      : sorted;

    if (!currentItems.length) {
      activeIndex = -1;
      dropdown.innerHTML = '<div class="series-picker-empty">Žiadna séria nezodpovedá hľadaniu.</div>';
      return;
    }

    if (activeIndex >= currentItems.length) activeIndex = currentItems.length - 1;

    dropdown.innerHTML = currentItems.map((s, idx) => {
      const meta = [s.default_author, s.universe].filter(Boolean).join(' · ');
      const isSelected = selectedId === Number(s.id);
      const isActive = idx === activeIndex;
      return `
        <button
          type="button"
          class="series-picker-option ${isSelected ? 'selected' : ''} ${isActive ? 'active' : ''}"
          role="option"
          aria-selected="${isSelected ? 'true' : 'false'}"
          data-series-option="${s.id}"
          data-option-index="${idx}"
        >
          <span class="series-picker-option-name">${esc(s.name)}</span>
          ${meta ? `<span class="series-picker-option-meta">${esc(meta)}</span>` : ''}
        </button>
      `;
    }).join('');
  }

  function openDropdown() {
    if (!isOpen) {
      isOpen = true;
      dropdown.classList.add('open');
      dropdown.setAttribute('aria-hidden', 'false');
      textInput.setAttribute('aria-expanded', 'true');
    }
    renderDropdown();
  }

  function closeDropdown({ restoreText = true } = {}) {
    if (!isOpen) return;
    isOpen = false;
    activeIndex = -1;
    dropdown.classList.remove('open');
    dropdown.setAttribute('aria-hidden', 'true');
    textInput.setAttribute('aria-expanded', 'false');
    if (restoreText) {
      if (!textInput.value.trim()) {
        applySelection(null);
      } else {
        const found = selectedId !== null ? byId.get(selectedId) : null;
        textInput.value = found ? found.name : '';
        isTyping = false;
        syncClearBtn();
      }
    }
  }

  function scrollActiveIntoView() {
    const activeEl = dropdown.querySelector(`[data-option-index="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }

  textInput.addEventListener('focus', () => {
    isTyping = false;
    activeIndex = -1;
    openDropdown();
  });

  textInput.addEventListener('click', () => {
    if (!isOpen) {
      isTyping = false;
      activeIndex = -1;
      openDropdown();
    }
  });

  textInput.addEventListener('input', () => {
    isTyping = true;
    activeIndex = -1;
    if (!textInput.value.trim() && selectedId !== null) {
      selectedId = null;
      hiddenInput.value = '';
      onChange?.(null);
    }
    syncClearBtn();
    openDropdown();
  });

  textInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) openDropdown();
      if (currentItems.length) {
        activeIndex = (activeIndex + 1) % currentItems.length;
        renderDropdown();
        scrollActiveIntoView();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) openDropdown();
      if (currentItems.length) {
        activeIndex = activeIndex <= 0 ? currentItems.length - 1 : activeIndex - 1;
        renderDropdown();
        scrollActiveIntoView();
      }
    } else if (e.key === 'Enter' && isOpen) {
      e.preventDefault();
      const target = activeIndex >= 0 ? currentItems[activeIndex] : currentItems[0];
      if (target) {
        applySelection(target.id);
        closeDropdown({ restoreText: false });
      }
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeDropdown({ restoreText: true });
    }
  });

  dropdown.addEventListener('mousedown', (e) => {
    // Zabráni bluru inputu pred kliknutím na položku
    e.preventDefault();
  });

  dropdown.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-series-option]');
    if (!btn) return;
    applySelection(Number(btn.dataset.seriesOption));
    closeDropdown({ restoreText: false });
  });

  clearBtn.addEventListener('click', () => {
    applySelection(null);
    closeDropdown({ restoreText: false });
    textInput.focus();
  });

  const handleOutsideClick = (e) => {
    if (!wrap.isConnected) {
      document.removeEventListener('click', handleOutsideClick);
      return;
    }
    if (isOpen && !wrap.contains(e.target)) {
      closeDropdown({ restoreText: true });
    }
  };
  document.addEventListener('click', handleOutsideClick);

  applySelection(initialSeriesId, { silent: true });

  return {
    getValue: () => selectedId,
    setValue: (id) => applySelection(id, { silent: true }),
    reset: () => applySelection(null, { silent: true }),
  };
}
