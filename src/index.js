import { err } from './utils/normalize.js';
import {
  handleCheckDuplicate,
  handleCreateWork,
  handleDashboard,
  handleDeleteWork,
  handleGetWork,
  handleListWorks,
  handleUpdateWork,
} from './api/works.js';
import {
  handleCreateCopy,
  handleDeleteCopy,
  handleUpdateCopy,
  handleUpdateReading,
} from './api/copies.js';
import {
  handleAssignWorks,
  handleCreateSeries,
  handleDeleteSeries,
  handleGenerateSlots,
  handleGetSeries,
  handleListSeries,
  handleReorderSeries,
  handleUpdateSeries,
} from './api/series.js';
import { handleImportCommit, handleImportPreview } from './api/import.js';
import { handlePublicShowcase } from './api/public.js';
import {
  handleAutoCopyCover,
  handleAutoCover,
  handleDeleteCopyCover,
  handleDeleteWorkCover,
  handleGetCover,
  handleSetWorkCoverFromCopy,
  handleUploadCopyCover,
  handleUploadWorkCover,
} from './api/covers.js';
import { handleLookupIsbn } from './api/isbn.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    try {
      // Verejné API bez autentifikácie
      if (pathname === '/api/public/showcase' && method === 'GET') {
        return await handlePublicShowcase(env);
      }

      // Obálky z R2 (verejné servovanie s immutable cache)
      if (pathname.startsWith('/assets/covers/') && method === 'GET') {
        const key = decodeURIComponent(pathname.slice('/assets/covers/'.length));
        return await handleGetCover(key, env);
      }
      if (pathname.startsWith('/api/covers/') && method === 'GET') {
        const key = decodeURIComponent(pathname.slice('/api/covers/'.length));
        return await handleGetCover(key, env);
      }

      // ISBN lookup
      if (pathname.startsWith('/api/isbn/') && method === 'GET') {
        const isbn = decodeURIComponent(pathname.slice('/api/isbn/'.length));
        const debug = url.searchParams.get('debug') === '1';
        return await handleLookupIsbn(isbn, { debug });
      }

      // Dashboard
      if (pathname === '/api/dashboard' && method === 'GET') {
        return await handleDashboard(request, env);
      }

      // Série
      if (pathname === '/api/series' && method === 'GET') {
        return await handleListSeries(request, env);
      }
      if (pathname === '/api/series' && method === 'POST') {
        return await handleCreateSeries(request, env);
      }
      if (pathname === '/api/series/reorder' && method === 'PUT') {
        return await handleReorderSeries(request, env);
      }
      const seriesSlotsMatch = pathname.match(/^\/api\/series\/(\d+)\/generate-slots$/);
      if (seriesSlotsMatch && method === 'POST') {
        return await handleGenerateSlots(Number(seriesSlotsMatch[1]), request, env);
      }
      const seriesAssignMatch = pathname.match(/^\/api\/series\/(\d+)\/assign-works$/);
      if (seriesAssignMatch && method === 'POST') {
        return await handleAssignWorks(Number(seriesAssignMatch[1]), request, env);
      }
      const seriesIdMatch = pathname.match(/^\/api\/series\/(\d+)$/);
      if (seriesIdMatch) {
        const id = Number(seriesIdMatch[1]);
        if (method === 'GET') return await handleGetSeries(id, env);
        if (method === 'PUT') return await handleUpdateSeries(id, request, env);
        if (method === 'DELETE') return await handleDeleteSeries(id, env);
      }

      // Diela (Works)
      if (pathname === '/api/works/check-duplicate' && method === 'GET') {
        return await handleCheckDuplicate(request, env);
      }
      if (pathname === '/api/works' && method === 'GET') {
        return await handleListWorks(request, env);
      }
      if (pathname === '/api/works' && method === 'POST') {
        return await handleCreateWork(request, env);
      }
      const workCoverAutoMatch = pathname.match(/^\/api\/works\/(\d+)\/cover-auto$/);
      if (workCoverAutoMatch && method === 'POST') {
        return await handleAutoCover(Number(workCoverAutoMatch[1]), env, request);
      }
      const workCoverUploadMatch = pathname.match(/^\/api\/works\/(\d+)\/cover-upload$/);
      if (workCoverUploadMatch && method === 'POST') {
        return await handleUploadWorkCover(Number(workCoverUploadMatch[1]), request, env);
      }
      const workCoverFromCopyMatch = pathname.match(/^\/api\/works\/(\d+)\/cover-from-copy\/(\d+)$/);
      if (workCoverFromCopyMatch && method === 'PUT') {
        return await handleSetWorkCoverFromCopy(Number(workCoverFromCopyMatch[1]), Number(workCoverFromCopyMatch[2]), env);
      }
      const workCoverDeleteMatch = pathname.match(/^\/api\/works\/(\d+)\/cover$/);
      if (workCoverDeleteMatch && method === 'DELETE') {
        return await handleDeleteWorkCover(Number(workCoverDeleteMatch[1]), env);
      }
      const workIdMatch = pathname.match(/^\/api\/works\/(\d+)$/);
      if (workIdMatch) {
        const id = Number(workIdMatch[1]);
        if (method === 'GET') return await handleGetWork(id, env);
        if (method === 'PUT') return await handleUpdateWork(id, request, env);
        if (method === 'DELETE') return await handleDeleteWork(id, env);
      }

      // Exempláre (Copies)
      if (pathname === '/api/copies' && method === 'POST') {
        return await handleCreateCopy(request, env);
      }
      const copyCoverAutoMatch = pathname.match(/^\/api\/copies\/(\d+)\/cover-auto$/);
      if (copyCoverAutoMatch && method === 'POST') {
        return await handleAutoCopyCover(Number(copyCoverAutoMatch[1]), env, request);
      }
      const copyCoverUploadMatch = pathname.match(/^\/api\/copies\/(\d+)\/cover-upload$/);
      if (copyCoverUploadMatch && method === 'POST') {
        return await handleUploadCopyCover(Number(copyCoverUploadMatch[1]), request, env);
      }
      const copyCoverDeleteMatch = pathname.match(/^\/api\/copies\/(\d+)\/cover$/);
      if (copyCoverDeleteMatch && method === 'DELETE') {
        return await handleDeleteCopyCover(Number(copyCoverDeleteMatch[1]), env);
      }
      const copyIdMatch = pathname.match(/^\/api\/copies\/(\d+)$/);
      if (copyIdMatch) {
        const id = Number(copyIdMatch[1]);
        if (method === 'PUT') return await handleUpdateCopy(id, request, env, { partial: false });
        if (method === 'PATCH') return await handleUpdateCopy(id, request, env, { partial: true });
        if (method === 'DELETE') return await handleDeleteCopy(id, env);
      }

      // Čitateľský pokrok
      const readingMatch = pathname.match(/^\/api\/reading\/(\d+)\/([MLBTmlbt])$/);
      if (readingMatch && method === 'PUT') {
        return await handleUpdateReading(Number(readingMatch[1]), readingMatch[2], request, env);
      }

      // JSON Import
      if (pathname === '/api/import/preview' && method === 'POST') {
        return await handleImportPreview(request, env);
      }
      if (pathname === '/api/import/commit' && method === 'POST') {
        return await handleImportCommit(request, env);
      }

      if (pathname.startsWith('/api/')) {
        return err('Endpoint neexistuje.', 404);
      }

      return await env.ASSETS.fetch(request);
    } catch (e) {
      console.error('Worker error:', e);
      return err(e?.message || 'Interná chyba servera.', 500);
    }
  },
};
