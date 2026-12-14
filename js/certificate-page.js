import {
  certificateFileName,
  drawCertificate,
  formatCertificateName,
} from './certificate.js';

const title = document.getElementById('certificate-page-title');
const status = document.getElementById('certificate-page-status');
const frame = document.getElementById('certificate-page-frame');
const canvas = document.getElementById('certificate-page-canvas');
const download = document.getElementById('certificate-page-download');
const error = document.getElementById('certificate-page-error');

async function loadCertificate() {
  const token = window.location.hash.replace(/^#/, '');

  if (!token) {
    return null;
  }

  const response = await fetch('/api/certificate/verify', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ token }),
  });

  if (!response.ok) {
    throw new Error('That certificate link is not valid.');
  }

  const payload = await response.json();
  return payload?.certificate || null;
}

function validPayload(data) {
  return Boolean(
    data &&
      typeof data.name === 'string' &&
      data.name.trim() &&
      Array.isArray(data.words) &&
      data.words.length === 5 &&
      data.words.every((word) => typeof word === 'string' && word.trim()) &&
      (data.mode === 'solo' || data.mode === 'party'),
  );
}

async function render() {
  let data;

  try {
    data = await loadCertificate();
  } catch {
    data = null;
  }

  if (!validPayload(data)) {
    title.textContent = 'Certificate not found';
    status.textContent = 'This link is missing or has an invalid certificate signature.';
    error.textContent = 'Ask the event host to generate a new download QR.';
    return;
  }

  const date = new Date(data.date);

  title.textContent = `${formatCertificateName(data.name)} · ${
    data.mode === 'party' ? 'Party' : 'Solo'
  } certificate`;
  status.textContent =
    data.mode === 'party' && data.partyName
      ? `${data.partyName} · ${data.partyCode || 'party pass'}`
      : 'Solo pass certificate';

  try {
    await drawCertificate(canvas, {
      name: data.name,
      date: Number.isNaN(date.getTime()) ? new Date() : date,
      serial: String(data.serial || ''),
      words: data.words,
      mode: data.mode,
      partyName: data.partyName || '',
      partyCode: data.partyCode || '',
    });

    frame.hidden = false;
    download.hidden = false;
    download.download = certificateFileName(data.serial, data.mode);
    download.href = canvas.toDataURL('image/png');
    status.textContent = 'Your download should start automatically. If it does not, use the button below.';

    window.setTimeout(() => {
      try {
        download.click();
      } catch {
        // The visible download button remains available.
      }
    }, 600);
  } catch {
    title.textContent = 'Certificate could not be prepared';
    status.textContent = 'Try opening the link again or ask the host for a new QR.';
    error.textContent = 'The certificate canvas could not be drawn on this device.';
  }
}

render();
