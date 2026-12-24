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
  handleCreateSeries,
  handleDeleteSeries,
  handleGenerateSlots,
  handleGetSeries,
  handleListSeries,
  handleUpdateSeries,
} from './api/series.js';
import { handleImportCommit, handleImportPreview } from './api/import.js';
import { handlePublicShowcase } from './api/public.js';
import { handleGetCover, handleUploadCover } from './api/covers.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    try {
      // Verejná stránka /verejne -> public/verejne.html
      if (pathname === '/verejne' || pathname === '/verejne/') {
        const assetUrl = new URL('/verejne.html', url.origin);
        return env.ASSETS.fetch(new Request(assetUrl, request));
      }

      // Verejné API bez autentifikácie
      if (pathname === '/api/public/showcase' && method === 'GET') {
        return handlePublicShowcase(env);
      }

      // Obálky z R2
      if (pathname === '/api/covers' && method === 'POST') {
        return handleUploadCover(request, env);
      }
      if (pathname.startsWith('/api/covers/') && method === 'GET') {
        const key = decodeURIComponent(pathname.slice('/api/covers/'.length));
        return handleGetCover(key, env);
      }

      // Dashboard
      if (pathname === '/api/dashboard' && method === 'GET') {
        return handleDashboard(request, env);
      }

      // Série
      if (pathname === '/api/series' && method === 'GET') {
        return handleListSeries(request, env);
      }
      if (pathname === '/api/series' && method === 'POST') {
        return handleCreateSeries(request, env);
      }
      const seriesSlotsMatch = pathname.match(/^\/api\/series\/(\d+)\/generate-slots$/);
      if (seriesSlotsMatch && method === 'POST') {
        return handleGenerateSlots(Number(seriesSlotsMatch[1]), request, env);
      }
      const seriesIdMatch = pathname.match(/^\/api\/series\/(\d+)$/);
      if (seriesIdMatch) {
        const id = Number(seriesIdMatch[1]);
        if (method === 'GET') return handleGetSeries(id, env);
        if (method === 'PUT') return handleUpdateSeries(id, request, env);
        if (method === 'DELETE') return handleDeleteSeries(id, env);
      }

      // Diela (Works)
      if (pathname === '/api/works/check-duplicate' && method === 'GET') {
        return handleCheckDuplicate(request, env);
      }
      if (pathname === '/api/works' && method === 'GET') {
        return handleListWorks(request, env);
      }
      if (pathname === '/api/works' && method === 'POST') {
        return handleCreateWork(request, env);
      }
      const workIdMatch = pathname.match(/^\/api\/works\/(\d+)$/);
      if (workIdMatch) {
        const id = Number(workIdMatch[1]);
        if (method === 'GET') return handleGetWork(id, env);
        if (method === 'PUT') return handleUpdateWork(id, request, env);
        if (method === 'DELETE') return handleDeleteWork(id, env);
      }

      // Exempláre (Copies)
      if (pathname === '/api/copies' && method === 'POST') {
        return handleCreateCopy(request, env);
      }
      const copyIdMatch = pathname.match(/^\/api\/copies\/(\d+)$/);
      if (copyIdMatch) {
        const id = Number(copyIdMatch[1]);
        if (method === 'PUT') return handleUpdateCopy(id, request, env);
        if (method === 'DELETE') return handleDeleteCopy(id, env);
      }

      // Čitateľský pokrok
      const readingMatch = pathname.match(/^\/api\/reading\/(\d+)\/([MLBTmlbt])$/);
      if (readingMatch && method === 'PUT') {
        return handleUpdateReading(Number(readingMatch[1]), readingMatch[2], request, env);
      }

      // JSON Import
      if (pathname === '/api/import/preview' && method === 'POST') {
        return handleImportPreview(request, env);
      }
      if (pathname === '/api/import/commit' && method === 'POST') {
        return handleImportCommit(request, env);
      }

      if (pathname.startsWith('/api/')) {
        return err('Endpoint neexistuje.', 404);
      }

      return env.ASSETS.fetch(request);
    } catch (e) {
      console.error('Worker error:', e);
      return err(e?.message || 'Interná chyba servera.', 500);
    }
  },
};
