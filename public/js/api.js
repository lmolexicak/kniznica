async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  getDashboard: (owner = '') => {
    const q = owner ? `?owner=${encodeURIComponent(owner)}` : '';
    return request(`/api/dashboard${q}`);
  },
  listWorks: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs}` : '';
    return request(`/api/works${suffix}`);
  },
  getWork: (id) => request(`/api/works/${id}`),
  checkDuplicate: (title, author = '', originalTitle = '', isbn = '') => {
    const qs = new URLSearchParams();
    if (title) qs.set('title', title);
    if (author) qs.set('author', author);
    if (originalTitle) qs.set('original_title', originalTitle);
    if (isbn) qs.set('isbn', isbn);
    return request(`/api/works/check-duplicate?${qs}`);
  },
  createWork: (data) => request('/api/works', { method: 'POST', body: JSON.stringify(data) }),
  updateWork: (id, data) => request(`/api/works/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteWork: (id) => request(`/api/works/${id}`, { method: 'DELETE' }),

  createCopy: (data) => request('/api/copies', { method: 'POST', body: JSON.stringify(data) }),
  updateCopy: (id, data) => request(`/api/copies/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  patchCopy: (id, data) => request(`/api/copies/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteCopy: (id) => request(`/api/copies/${id}`, { method: 'DELETE' }),

  updateReading: (workId, reader, data) =>
    request(`/api/reading/${workId}/${reader}`, { method: 'PUT', body: JSON.stringify(data) }),

  listSeries: (owner = '') => {
    const q = owner ? `?owner=${encodeURIComponent(owner)}` : '';
    return request(`/api/series${q}`);
  },
  getSeries: (id) => request(`/api/series/${id}`),
  createSeries: (data) => request('/api/series', { method: 'POST', body: JSON.stringify(data) }),
  updateSeries: (id, data) => request(`/api/series/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteSeries: (id) => request(`/api/series/${id}`, { method: 'DELETE' }),
  reorderSeries: (items) =>
    request('/api/series/reorder', { method: 'PUT', body: JSON.stringify({ items }) }),
  generateSlots: (id, data) =>
    request(`/api/series/${id}/generate-slots`, { method: 'POST', body: JSON.stringify(data) }),
  assignWorksToSeries: (id, items) =>
    request(`/api/series/${id}/assign-works`, { method: 'POST', body: JSON.stringify({ items }) }),

  importPreview: (payload) => request('/api/import/preview', { method: 'POST', body: JSON.stringify(payload) }),
  importCommit: (payload) => request('/api/import/commit', { method: 'POST', body: JSON.stringify(payload) }),

  lookupIsbn: (isbn) => request(`/api/isbn/${encodeURIComponent(isbn)}`),
  autoCover: (workId, candidateIsbns = []) =>
    request(`/api/works/${workId}/cover-auto`, {
      method: 'POST',
      body: JSON.stringify({ candidate_isbns: candidateIsbns }),
    }),
  uploadCover: async (workId, blob) => {
    const res = await fetch(`/api/works/${workId}/cover-upload`, {
      method: 'POST',
      headers: { 'content-type': blob.type || 'image/webp' },
      body: blob,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  },
  deleteCover: (workId) => request(`/api/works/${workId}/cover`, { method: 'DELETE' }),
  setWorkCoverFromCopy: (workId, copyId) =>
    request(`/api/works/${workId}/cover-from-copy/${copyId}`, { method: 'PUT' }),

  autoCopyCover: (copyId, candidateIsbns = []) =>
    request(`/api/copies/${copyId}/cover-auto`, {
      method: 'POST',
      body: JSON.stringify({ candidate_isbns: candidateIsbns }),
    }),
  uploadCopyCover: async (copyId, blob) => {
    const res = await fetch(`/api/copies/${copyId}/cover-upload`, {
      method: 'POST',
      headers: { 'content-type': blob.type || 'image/webp' },
      body: blob,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  },
  deleteCopyCover: (copyId) => request(`/api/copies/${copyId}/cover`, { method: 'DELETE' }),

  getPublicShowcase: () => request('/api/public/showcase'),
};
