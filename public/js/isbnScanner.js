import { popBackLayer, pushBackLayer } from './backStack.js';
import { showToast } from './utils.js?v=4';

const LAYER_ID = 'isbn-scanner';

let activeStream = null;
let scanTimer = null;
let overlayEl = null;
let keydownHandler = null;

export function isIsbnScannerSupported() {
  return (
    typeof window !== 'undefined'
    && 'BarcodeDetector' in window
    && Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

function stopScannerUi() {
  if (scanTimer) {
    clearInterval(scanTimer);
    scanTimer = null;
  }
  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
  if (keydownHandler) {
    document.removeEventListener('keydown', keydownHandler, true);
    keydownHandler = null;
  }
  if (overlayEl) {
    const video = overlayEl.querySelector('video');
    if (video) video.srcObject = null;
    overlayEl.remove();
    overlayEl = null;
  }
}

export function closeIsbnScanner() {
  stopScannerUi();
  popBackLayer(LAYER_ID);
}

export async function openIsbnScanner(onDetected) {
  if (!isIsbnScannerSupported()) {
    showToast('Tento prehliadač nepodporuje skenovanie čiarových kódov');
    return;
  }

  if (activeStream || overlayEl) {
    closeIsbnScanner();
    return;
  }

  try {
    const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8'] });
    activeStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });

    overlayEl = document.createElement('div');
    overlayEl.className = 'modal-backdrop modal-backdrop-scanner open';
    overlayEl.setAttribute('role', 'dialog');
    overlayEl.setAttribute('aria-modal', 'true');
    overlayEl.setAttribute('aria-label', 'Skenovanie čiarového kódu ISBN');
    overlayEl.innerHTML = `
      <div class="modal-box scanner-modal-box">
        <div class="scanner-box" style="margin-bottom:0;">
          <video autoplay playsinline muted></video>
          <div class="row-between" style="margin-top:0.55rem;">
            <span class="muted">Namier kameru na čiarový kód ISBN…</span>
            <button type="button" class="btn btn-sm" data-scanner-cancel>Zrušiť</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlayEl);

    const video = overlayEl.querySelector('video');
    video.srcObject = activeStream;
    await video.play();

    overlayEl.addEventListener('click', (e) => {
      if (e.target === overlayEl) closeIsbnScanner();
    });
    overlayEl.querySelector('[data-scanner-cancel]').onclick = closeIsbnScanner;

    keydownHandler = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeIsbnScanner();
      }
    };
    document.addEventListener('keydown', keydownHandler, true);

    pushBackLayer(LAYER_ID, stopScannerUi);

    scanTimer = setInterval(async () => {
      if (!activeStream || !video || video.readyState < 2) return;
      try {
        const codes = await detector.detect(video);
        const match = codes.find((c) => c.rawValue && /^\d{8,13}$/.test(c.rawValue));
        if (match) {
          const code = match.rawValue;
          closeIsbnScanner();
          onDetected?.(code);
        }
      } catch {
        // ignore frame decode errors
      }
    }, 250);
  } catch (e) {
    stopScannerUi();
    showToast(e?.message || 'Nepodarilo sa spustiť kameru');
  }
}
