import { api } from './api.js?v=10';
import { popBackLayer, pushBackLayer } from './backStack.js';
import { openCopyEditModal, openWorkEditModal } from './modalsEdit.js?v=11';
import { openCreateSeriesFromWorkModal } from './seriesCreateModal.js?v=1';
import {
  OWNERS,
  READING_LABELS,
  STATUS_LABELS,
  esc,
  renderCover,
  renderOwnerDots,
  showToast,
} from './utils.js?v=4';

const backdrop = () => document.getElementById('modal-backdrop');
const box = () => document.getElementById('modal-box');
const subBackdrop = () => document.getElementById('submodal-backdrop');

let activePrimaryLayerId = null;
let activeSubLayerId = null;
let navHandlers = {};

export function setModalNavigator(handlers = {}) {
  navHandlers = handlers;
}

export function hidePrimaryModalUi() {
  backdrop()?.classList.remove('open');
  activePrimaryLayerId = null;
}

export function hideSubModalUi() {
  subBackdrop()?.classList.remove('open');
  activeSubLayerId = null;
}

export function setPrimaryLayer(id) {
  activePrimaryLayerId = id;
}

export function setSubLayer(id) {
  activeSubLayerId = id;
}

export function closeModal() {
  if (activeSubLayerId) {
    if (!popBackLayer(activeSubLayerId)) hideSubModalUi();
    return;
  }
  if (activePrimaryLayerId) {
    if (!popBackLayer(activePrimaryLayerId)) hidePrimaryModalUi();
  }
}

export function initModalEvents() {
  backdrop()?.addEventListener('click', (e) => {
    if (e.target === backdrop() && activePrimaryLayerId) {
      if (!popBackLayer(activePrimaryLayerId)) hidePrimaryModalUi();
    }
  });
  subBackdrop()?.addEventListener('click', (e) => {
    if (e.target === subBackdrop() && activeSubLayerId) {
      if (!popBackLayer(activeSubLayerId)) hideSubModalUi();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
}

export async function openWorkModal(workId, onChanged) {
  const [{ work }, { series }] = await Promise.all([
    api.getWork(workId),
    api.listSeries(),
  ]);
  renderWorkDetail(work, series, onChanged);
  backdrop().classList.add('open');
  setPrimaryLayer('work-modal');
  pushBackLayer('work-modal', hidePrimaryModalUi);
}

function renderCopyCard(work, c) {
  const statusKey = c.status || 'owned';
  const statusText = STATUS_LABELS[statusKey] || statusKey;
  const editionTitle = c.edition_label || statusText;
  const langBinding = [c.language, c.binding].filter(Boolean).join(' · ');
  const metaBits = [
    langBinding,
    c.isbn ? `ISBN ${c.isbn}` : '',
    c.condition,
    c.location,
    c.price_eur !== null && c.price_eur !== undefined ? `${c.price_eur} €` : '',
  ].filter(Boolean);

  const isMainCover = Boolean(c.cover_r2_key && work.display_cover_r2_key === c.cover_r2_key);

  return `
    <article class="copy-card" data-copy-card="${c.id}" role="button" tabindex="0">
      ${renderCover(
        { title: c.edition_label || work.title, author: work.author, series_name: work.series_name },
        { size: 'sm', coverKey: c.cover_r2_key || null }
      )}
      <div class="copy-card-body">
        <div class="copy-card-head">
          <span class="copy-card-edition">${esc(editionTitle)}</span>
          <span class="badge badge-${esc(statusKey)}">${esc(statusText)}</span>
        </div>
        ${metaBits.length ? `<div class="copy-card-meta">${esc(metaBits.join(' · '))}</div>` : ''}
        ${c.lent_to ? `<div class="copy-card-meta">Požičané: <strong>${esc(c.lent_to)}</strong></div>` : ''}
        ${c.public_note ? `<div class="copy-card-meta">Verejná pozn.: ${esc(c.public_note)}</div>` : ''}
        ${c.private_note ? `<div class="copy-card-meta">Pozn.: ${esc(c.private_note)}</div>` : ''}
        ${c.cover_r2_key ? `
          <div class="copy-card-actions">
            ${isMainCover
              ? '<span class="badge badge-main-cover">★ Hlavná obálka</span>'
              : `<button type="button" class="btn-inline-link" data-set-main-cover="${c.id}">☆ Nastaviť ako hlavnú</button>`}
          </div>
        ` : ''}
      </div>
    </article>
  `;
}

function renderWorkDetail(work, seriesList, onChanged) {
  const nextReadingState = { unread: 'reading', reading: 'read', read: 'unread' };
  const copies = Array.isArray(work.copies) ? work.copies : [];
  const trimmedAuthor = String(work.author || '').trim();
  const seriesLabel = work.series_name
    ? `${work.series_name}${work.series_label ? ` #${work.series_label}` : ''}`
    : '';

  box().innerHTML = `
    <div class="detail-topbar">
      <div class="detail-topbar-left">
        <button id="detail-back-btn" class="icon-btn" type="button" aria-label="Späť">←</button>
        <span class="detail-topbar-title">Detail diela</span>
      </div>
      <div class="detail-topbar-actions">
        <button id="detail-edit-btn" class="icon-btn" type="button" title="Upraviť údaje diela" aria-label="Upraviť dielo">✎</button>
        <div class="menu-wrap">
          <button id="detail-more-btn" class="icon-btn" type="button" aria-label="Ďalšie akcie">⋮</button>
          <div id="detail-more-menu" class="topbar-menu" role="menu">
            <button id="detail-create-series-btn" class="menu-item" type="button" role="menuitem">
              <span class="menu-item-icon">📚</span>
              <span>Vytvoriť sériu z diela</span>
            </button>
            <button id="detail-delete-btn" class="menu-item menu-item-danger" type="button" role="menuitem">
              <span class="menu-item-icon">🗑</span>
              <span>Zmazať dielo</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="stack">
      <div class="detail-hero">
        ${renderCover(work, { size: 'lg' })}
        <div class="detail-hero-info">
          ${work.series_id && seriesLabel ? `
            <div>
              <button type="button" class="badge badge-series badge-clickable" id="detail-series-btn" title="Otvoriť celú sériu">
                ${esc(seriesLabel)} &raquo;
              </button>
            </div>
          ` : ''}
          <h2 class="detail-title">${esc(work.title)}</h2>
          ${work.original_title ? `<div class="detail-orig">${esc(work.original_title)}</div>` : ''}
          ${trimmedAuthor ? `<button type="button" class="detail-author-btn" id="detail-author-btn">${esc(trimmedAuthor)}</button>` : ''}
          <div class="row" style="margin-top:0.25rem;gap:0.25rem;">
            ${renderOwnerDots(work.owner_tags)}
          </div>
        </div>
      </div>

      ${work.bazaar_price_note ? `<div class="price-note">${esc(work.bazaar_price_note)}</div>` : ''}
      ${work.notes ? `<div class="muted">${esc(work.notes)}</div>` : ''}

      <div>
        <div class="section-heading" style="margin-bottom:0.4rem;">Čitateľský pokrok</div>
        <div class="reading-pills">
          ${OWNERS.map((r) => {
            const p = work.reading_progress?.[r] || { state: 'unread' };
            return `<button type="button" class="reading-pill state-${esc(p.state)}" data-reader="${r}" data-state="${esc(p.state)}">
              ${r} · ${esc(READING_LABELS[p.state])}
            </button>`;
          }).join('')}
        </div>
      </div>

      <div class="section-heading">Exempláre (${copies.length})</div>
      <div class="stack" id="detail-copies-list">
        ${copies.length
          ? copies.map((c) => renderCopyCard(work, c)).join('')
          : '<div class="empty-state" style="padding:1.25rem;">Zatiaľ žiadny exemplár (chýbajúci diel).</div>'}
      </div>

      <button type="button" class="btn btn-sm btn-block" id="detail-add-copy-btn">
        + Pridať ďalšie vydanie
      </button>
    </div>
  `;

  const refresh = async () => {
    await openWorkModal(work.id, onChanged);
    onChanged?.();
  };

  document.getElementById('detail-back-btn').onclick = closeModal;

  document.getElementById('detail-edit-btn').onclick = () => {
    openWorkEditModal(work, seriesList, refresh);
  };

  const moreBtn = document.getElementById('detail-more-btn');
  const moreMenu = document.getElementById('detail-more-menu');
  moreBtn.onclick = (e) => {
    e.stopPropagation();
    moreMenu.classList.toggle('open');
  };
  box().addEventListener('click', (e) => {
    if (!e.target.closest('.menu-wrap')) moreMenu.classList.remove('open');
  });

  document.getElementById('detail-create-series-btn').onclick = () => {
    moreMenu.classList.remove('open');
    openCreateSeriesFromWorkModal(work, refresh);
  };

  document.getElementById('detail-delete-btn').onclick = async () => {
    moreMenu.classList.remove('open');
    if (!confirm(`Naozaj zmazať dielo "${work.title}" aj so všetkými exemplármi?`)) return;
    await api.deleteWork(work.id);
    showToast('Dielo zmazané');
    closeModal();
    onChanged?.();
  };

  document.getElementById('detail-series-btn')?.addEventListener('click', () => {
    closeModal();
    navHandlers.openSeries?.(work.series_id);
  });

  document.getElementById('detail-author-btn')?.addEventListener('click', () => {
    closeModal();
    navHandlers.filterByAuthor?.(trimmedAuthor);
  });

  box().querySelectorAll('.reading-pill').forEach((btn) => {
    btn.onclick = async () => {
      const reader = btn.dataset.reader;
      const next = nextReadingState[btn.dataset.state] || 'unread';
      await api.updateReading(work.id, reader, { state: next });
      showToast(`${reader}: ${READING_LABELS[next]}`);
      refresh();
    };
  });

  box().querySelectorAll('[data-set-main-cover]').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const copyId = Number(btn.dataset.setMainCover);
      btn.disabled = true;
      try {
        await api.setWorkCoverFromCopy(work.id, copyId);
        showToast('Hlavná obálka diela nastavená');
        await refresh();
      } catch (err) {
        showToast(err?.message || 'Nepodarilo sa nastaviť hlavnú obálku');
        btn.disabled = false;
      }
    };
  });

  box().querySelectorAll('[data-copy-card]').forEach((card) => {
    const openEdit = () => {
      const copy = copies.find((c) => c.id === Number(card.dataset.copyCard));
      if (copy) openCopyEditModal(work, copy, refresh);
    };
    card.onclick = openEdit;
    card.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openEdit();
      }
    };
  });

  document.getElementById('detail-add-copy-btn').onclick = () => {
    openCopyEditModal(work, null, refresh);
  };
}
