const assetRoot = '/saitosign/pdfjs/';
const documents = new Map();
const jobs = new WeakMap();
const shapes = new Map();

function bytesFromBase64(value) {
  const clean = String(value || '').replace(/\s/g, '');
  if (typeof atob !== 'function') {
    return Uint8Array.from(Buffer.from(clean, 'base64'));
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function documentKey(entry) {
  return entry?.url || `${entry?.name || 'document.pdf'}:${entry?.pdf?.length || 0}`;
}

function openDocument(entry) {
  const key = documentKey(entry);
  if (!documents.has(key)) {
    const session = { task: null, pending: null };
    session.pending = import(/* webpackIgnore: true */ assetRoot + 'build/pdf.min.mjs')
      .then((pdfjs) => {
        if (documents.get(key) !== session) return null;
        const base = new URL(assetRoot, window.location.href).href;
        pdfjs.GlobalWorkerOptions.workerSrc = base + 'build/pdf.worker.min.mjs';
        session.task = pdfjs.getDocument({
          data: bytesFromBase64(entry.pdf),
          cMapUrl: base + 'cmaps/',
          cMapPacked: true,
          standardFontDataUrl: base + 'standard_fonts/',
          wasmUrl: base + 'wasm/',
          iccUrl: base + 'iccs/',
          isEvalSupported: false
        });
        return session.task.promise;
      })
      .catch((err) => {
        if (documents.get(key) !== session) return null;
        documents.delete(key);
        throw err;
      });
    documents.set(key, session);
  }
  return documents.get(key).pending;
}

function releaseDocuments() {
  documents.forEach((session) => {
    session.task?.destroy();
  });
  documents.clear();
  shapes.clear();
}

function releasePage(pageEl) {
  const job = jobs.get(pageEl);
  if (job) {
    job.cancelled = true;
    if (job.task) {
      job.task.cancel();
    }
    jobs.delete(pageEl);
  }
  const canvas = pageEl.querySelector('canvas.page');
  if (!canvas) {
    return;
  }
  if (canvas.width || canvas.height) {
    canvas.width = 0;
    canvas.height = 0;
  }
  delete canvas.dataset.drawn;
}

function pageShape(entry, localPage) {
  return shapes.get(`${documentKey(entry)}|${localPage}`) || 0;
}

async function paintPage(pageEl, entry, localPage) {
  const canvas = pageEl.querySelector('canvas.page');
  if (!canvas || !entry?.pdf) {
    return;
  }
  const cssWidth = Math.floor(pageEl.clientWidth);
  if (cssWidth < 40) {
    return;
  }
  const ratio = window.devicePixelRatio || 1;
  const mark = `${documentKey(entry)}|${localPage}|${cssWidth}|${ratio}`;
  if (canvas.dataset.drawn === mark && canvas.width > 0) {
    return;
  }

  const previous = jobs.get(pageEl);
  if (previous) {
    previous.cancelled = true;
    previous.task?.cancel();
  }
  const job = { cancelled: false, task: null };
  jobs.set(pageEl, job);

  const pdf = await openDocument(entry);
  if (!pdf || job.cancelled || jobs.get(pageEl) !== job) {
    return;
  }
  const page = await pdf.getPage(localPage);
  if (job.cancelled || jobs.get(pageEl) !== job) {
    return;
  }
  const unscaled = page.getViewport({ scale: 1 });
  // The page's real shape: scans are often stored sideways, and pages in one
  // file can differ. Guessing it from the file text stretched them.
  const ratio_key = `${documentKey(entry)}|${localPage}`;
  const shape = unscaled.width / unscaled.height;
  if (shapes.get(ratio_key) !== shape) {
    shapes.set(ratio_key, shape);
    pageEl.style.height = `${Math.floor(cssWidth / shape)}px`;
  }
  const viewport = page.getViewport({ scale: (cssWidth / unscaled.width) * ratio });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const task = page.render({
    canvas,
    canvasContext: canvas.getContext('2d', { alpha: false }),
    viewport
  });
  job.task = task;
  try {
    await task.promise;
  } catch (err) {
    if (job.cancelled || err?.name === 'RenderingCancelledException') {
      return;
    }
    throw err;
  }
  if (job.cancelled || jobs.get(pageEl) !== job) {
    return;
  }
  canvas.dataset.drawn = mark;
}

module.exports = {
  paintPage,
  pageShape,
  releasePage,
  releaseDocuments
};
