import { sentenceFromWords } from './passphrase.js';

export const CERTIFICATE_WIDTH = 1600;
export const CERTIFICATE_HEIGHT = 1131;

const W = CERTIFICATE_WIDTH;
const H = CERTIFICATE_HEIGHT;
const CX = W / 2;

// Palette: warm laid paper, midnight-navy ink, antique gold, burgundy ribbon.
const PAPER = '#f6f0e0';
const PAPER_EDGE = '#e3d6b6';
const NAVY = '#13203b';
const MUTED = '#6a624f';
const GOLD = '#b08d3c';
const GOLD_DARK = '#85661f';
const GOLD_LIGHT = '#ead595';
const BURGUNDY = '#7a2131';
const SIGNATURE_INK = '#1c2b5a';

const BODY = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, "Times New Roman", serif';
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';

// Optional upgrades. If these web fonts are loaded on the page the certificate
// uses them; otherwise it falls back to system serifs and still looks right.
//   Cinzel       - Roman-capital display face for the title and labels
//   Pinyon Script - copperplate script for the recipient's name
const OPTIONAL_FONTS = ['600 40px "Cinzel"', '700 40px "Cinzel"', '400 40px "Pinyon Script"'];

let F = null;

export async function drawCertificate(canvas, data = {}) {
  if (document.fonts?.load) {
    await Promise.all(OPTIONAL_FONTS.map((font) => document.fonts.load(font).catch(() => {})));
  }

  if (document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }

  canvas.width = CERTIFICATE_WIDTH;
  canvas.height = CERTIFICATE_HEIGHT;

  const context = canvas.getContext('2d');

  if (!context) {
    throw new Error('This browser cannot draw the certificate.');
  }

  F = resolveFonts(context);

  // Seeded so the same serial always produces the same paper grain.
  const rand = seededRandom(hashString(String(data.serial || 'PASS-HUNT')));

  drawPaper(context, rand);
  drawWatermark(context);
  drawFrame(context);
  drawHeader(context, data);
  drawBody(context, data);
  drawMode(context, data);
  drawFooter(context, data);

  return canvas;
}

export function downloadCertificate(canvas, filename = 'Pass-Hunt-Certificate.png') {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('The certificate could not be downloaded.'));
        return;
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve();
    }, 'image/png');
  });
}

export function certificateFileName(serial, mode = 'solo') {
  const suffix = String(serial || '')
    .replace(/[^A-Za-z0-9-]+/g, '')
    .slice(0, 24);
  const kind = mode === 'party' ? 'Party' : 'Solo';
  return `Pass-Hunt-${kind}-Certificate${suffix ? `-${suffix}` : ''}.png`;
}

/* ------------------------------------------------------------------ */
/* Fonts                                                               */
/* ------------------------------------------------------------------ */

function hasFont(context, family, weight) {
  const sample = 'mmmmmmmmmmlliWW';
  context.font = `${weight} 64px monospace`;
  const fallback = context.measureText(sample).width;
  context.font = `${weight} 64px "${family}", monospace`;
  return context.measureText(sample).width !== fallback;
}

function resolveFonts(context) {
  const display = hasFont(context, 'Cinzel', 700);
  const script = hasFont(context, 'Pinyon Script', 400);
  const displayStack = `${display ? '"Cinzel", ' : ''}Georgia, "Times New Roman", serif`;

  return {
    hasScript: script,
    display: (weight, size) => `${weight} ${size}px ${displayStack}`,
    body: (style, size) => `${style} 400 ${size}px ${BODY}`,
    name: (size) => (script ? `400 ${size}px "Pinyon Script", ${BODY}` : `italic 400 ${size}px ${BODY}`),
  };
}

/* ------------------------------------------------------------------ */
/* Paper                                                               */
/* ------------------------------------------------------------------ */

function drawPaper(context, rand) {
  const base = context.createRadialGradient(CX, H * 0.46, 120, CX, H * 0.5, W * 0.72);
  base.addColorStop(0, '#f9f4e6');
  base.addColorStop(0.65, PAPER);
  base.addColorStop(1, PAPER_EDGE);
  context.fillStyle = base;
  context.fillRect(0, 0, W, H);

  // Fine grain.
  const image = context.getImageData(0, 0, W, H);
  const pixels = image.data;

  for (let i = 0; i < pixels.length; i += 4) {
    const grain = (rand() - 0.5) * 13;
    pixels[i] += grain;
    pixels[i + 1] += grain;
    pixels[i + 2] += grain * 0.85;
  }

  context.putImageData(image, 0, 0);

  // Paper fibres.
  context.lineWidth = 0.6;
  context.lineCap = 'round';

  for (let i = 0; i < 380; i += 1) {
    const x = rand() * W;
    const y = rand() * H;
    const length = 6 + rand() * 16;
    const angle = rand() * Math.PI * 2;
    const bend = (rand() - 0.5) * 8;
    context.strokeStyle = `rgba(${110 + rand() * 40}, ${90 + rand() * 30}, 55, ${0.04 + rand() * 0.08})`;
    context.beginPath();
    context.moveTo(x, y);
    context.quadraticCurveTo(
      x + Math.cos(angle) * length * 0.5 - Math.sin(angle) * bend,
      y + Math.sin(angle) * length * 0.5 + Math.cos(angle) * bend,
      x + Math.cos(angle) * length,
      y + Math.sin(angle) * length,
    );
    context.stroke();
  }
}

/* ------------------------------------------------------------------ */
/* Guilloche watermark                                                 */
/* ------------------------------------------------------------------ */

function drawWatermark(context) {
  const cy = 565;
  context.save();
  context.lineWidth = 0.8;

  context.globalAlpha = 0.12;
  drawRosette(context, CX, cy, 330, 72, GOLD);

  context.globalAlpha = 0.07;
  drawRosette(context, CX, cy, 232, 54, NAVY);

  // Lathe-work ring.
  context.globalAlpha = 0.13;
  context.strokeStyle = GOLD;

  for (let k = 0; k < 6; k += 1) {
    const phase = (k / 6) * Math.PI * 2;
    context.beginPath();

    for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.01) {
      const r = 352 + 7 * Math.sin(48 * a + phase);
      const x = CX + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (a === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }

    context.stroke();
  }

  context.restore();
}

// A guilloche rosette: overlapping circles whose centres sit on a ring, leaving
// a small open hole in the middle so the strokes never pile up into a dark dot.
function drawRosette(context, cx, cy, radius, count, color, hole = 0.16) {
  const circle = (radius * (1 - hole)) / 2;
  const reach = (radius * (1 + hole)) / 2;
  context.strokeStyle = color;

  for (let k = 0; k < count; k += 1) {
    const angle = (k / count) * Math.PI * 2;
    context.beginPath();
    context.arc(cx + Math.cos(angle) * reach, cy + Math.sin(angle) * reach, circle, 0, Math.PI * 2);
    context.stroke();
  }
}

/* ------------------------------------------------------------------ */
/* Frame                                                               */
/* ------------------------------------------------------------------ */

function drawFrame(context) {
  const gold = goldGradient(context, 0, 0, W, H);

  context.strokeStyle = NAVY;
  context.lineWidth = 2.5;
  context.strokeRect(18, 18, W - 36, H - 36);

  // Navy guilloche band.
  context.fillStyle = NAVY;
  context.beginPath();
  context.rect(28, 28, W - 56, H - 56);
  context.rect(76, 76, W - 152, H - 152);
  context.fill('evenodd');

  const sides = [
    [76, 52, W - 76, 52],
    [W - 52, 76, W - 52, H - 76],
    [W - 76, H - 52, 76, H - 52],
    [52, H - 76, 52, 76],
  ];

  for (const [x0, y0, x1, y1] of sides) {
    drawWaveStrip(context, x0, y0, x1, y1, { amp: 14, period: 56, strands: 4, color: GOLD_LIGHT, alpha: 0.92, width: 1.1 });
    drawWaveStrip(context, x0, y0, x1, y1, { amp: 7, period: 28, strands: 3, color: GOLD, alpha: 0.85, width: 0.9 });
  }

  // Hairlines on the band.
  context.strokeStyle = gold;
  context.lineWidth = 1.6;
  context.strokeRect(28, 28, W - 56, H - 56);
  context.strokeRect(76, 76, W - 152, H - 152);
  context.globalAlpha = 0.65;
  context.lineWidth = 0.8;
  context.strokeRect(34, 34, W - 68, H - 68);
  context.strokeRect(70, 70, W - 140, H - 140);
  context.globalAlpha = 1;

  // Corner blocks.
  for (const [x, y] of [
    [28, 28],
    [W - 76, 28],
    [28, H - 76],
    [W - 76, H - 76],
  ]) {
    context.fillStyle = NAVY;
    context.fillRect(x, y, 48, 48);
    context.strokeStyle = gold;
    context.lineWidth = 1.4;
    context.strokeRect(x + 4, y + 4, 40, 40);
    context.save();
    context.lineWidth = 0.7;
    context.globalAlpha = 0.95;
    drawRosette(context, x + 24, y + 24, 18, 24, GOLD_LIGHT);
    context.restore();
  }

  // Inner rules.
  context.strokeStyle = gold;
  context.lineWidth = 2.2;
  context.strokeRect(84, 84, W - 168, H - 168);
  context.strokeStyle = NAVY;
  context.lineWidth = 0.9;
  context.strokeRect(90, 90, W - 180, H - 180);
  context.strokeRect(102, 102, W - 204, H - 204);

  // Micro-print channel between the two navy rules.
  const micro = 'PASS HUNT  ·  FINAL GATE  ·  FIVE PASS WORDS  ·  ONE TRUE PASS  ·  ';
  drawMicroprint(context, 150, 96, W - 150, 96, micro);
  drawMicroprint(context, W - 150, H - 96, 150, H - 96, micro);
  drawMicroprint(context, 96, H - 150, 96, 150, micro);
  drawMicroprint(context, W - 96, 150, W - 96, H - 150, micro);

  // Inner corner fans.
  for (const [x, y, sx, sy] of [
    [102, 102, 1, 1],
    [W - 102, 102, -1, 1],
    [102, H - 102, 1, -1],
    [W - 102, H - 102, -1, -1],
  ]) {
    context.save();
    context.translate(x, y);
    context.scale(sx, sy);
    context.strokeStyle = gold;

    [16, 26, 36, 46].forEach((radius, index) => {
      context.lineWidth = index === 3 ? 1.6 : 0.9;
      context.beginPath();
      context.arc(0, 0, radius, 0, Math.PI / 2);
      context.stroke();
    });

    context.fillStyle = gold;
    drawDiamond(context, 11, 11, 4.5);
    context.restore();
  }
}

function drawWaveStrip(context, x0, y0, x1, y1, { amp, period, strands, color, alpha, width }) {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const angle = Math.atan2(y1 - y0, x1 - x0);

  context.save();
  context.translate(x0, y0);
  context.rotate(angle);
  context.beginPath();
  context.rect(0, -amp - 2, length, amp * 2 + 4);
  context.clip();
  context.strokeStyle = color;
  context.globalAlpha = alpha;
  context.lineWidth = width;

  for (let s = 0; s < strands; s += 1) {
    const phase = (s / strands) * Math.PI * 2;
    context.beginPath();

    for (let x = 0; x <= length; x += 1.5) {
      const y = Math.sin((x / period) * Math.PI * 2 + phase) * amp;
      if (x === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }

    context.stroke();
  }

  context.restore();
}

function drawMicroprint(context, x0, y0, x1, y1, text) {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const angle = Math.atan2(y1 - y0, x1 - x0);

  context.save();
  context.translate(x0, y0);
  context.rotate(angle);
  context.beginPath();
  context.rect(0, -8, length, 16);
  context.clip();
  context.fillStyle = NAVY;
  context.globalAlpha = 0.6;
  context.font = `700 6.5px ${BODY}`;
  context.textAlign = 'left';
  context.textBaseline = 'middle';

  const unit = context.measureText(text).width || 1;

  for (let x = 0; x < length; x += unit) {
    context.fillText(text, x, 0);
  }

  context.restore();
}

/* ------------------------------------------------------------------ */
/* Header                                                              */
/* ------------------------------------------------------------------ */

function drawHeader(context, data) {
  drawCrest(context, CX, 176, 30);

  context.fillStyle = MUTED;
  context.font = F.display(600, 15);
  drawTracked(context, 'PASS HUNT', 190, 182, 5);

  context.fillStyle = BURGUNDY;
  context.font = F.display(600, 15);
  drawTracked(context, `No. ${String(data.serial || 'PH-S-000000')}`, W - 190, 182, 3, 'right');

  context.textAlign = 'center';
  let size = 100;
  context.font = F.display(700, size);

  while (trackedWidth(context, 'CERTIFICATE', 14) > 1040 && size > 60) {
    size -= 2;
    context.font = F.display(700, size);
  }

  drawEngraved(context, 'CERTIFICATE', CX, 312, 14, 'center', NAVY);

  context.font = F.display(600, 23);
  const sub = 'OF COMPLETION';
  const subWidth = trackedWidth(context, sub, 11);
  context.fillStyle = GOLD_DARK;
  drawTracked(context, sub, CX, 362, 11, 'center');

  const lineY = 354;
  const gap = 34;
  drawRule(context, CX - subWidth / 2 - gap - 190, CX - subWidth / 2 - gap, lineY, 0, 1);
  drawRule(context, CX + subWidth / 2 + gap, CX + subWidth / 2 + gap + 190, lineY, 1, 0);
  context.fillStyle = GOLD;
  drawDiamond(context, CX - subWidth / 2 - gap + 8, lineY, 4);
  drawDiamond(context, CX + subWidth / 2 + gap - 8, lineY, 4);
}

function drawCrest(context, x, y, radius) {
  context.save();
  context.strokeStyle = goldGradient(context, x - radius, y - radius, x + radius, y + radius);
  context.lineWidth = 2.2;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.stroke();
  context.lineWidth = 0.9;
  context.beginPath();
  context.arc(x, y, radius - 5, 0, Math.PI * 2);
  context.stroke();

  context.lineWidth = 0.7;
  context.globalAlpha = 0.85;
  drawRosette(context, x, y, radius - 9, 20, GOLD_DARK);
  context.globalAlpha = 1;

  context.fillStyle = NAVY;
  drawDiamond(context, x, y, 7);
  context.fillStyle = GOLD_LIGHT;
  drawDiamond(context, x, y, 2.6);
  context.restore();
}

/* ------------------------------------------------------------------ */
/* Body                                                                */
/* ------------------------------------------------------------------ */

function drawBody(context, data) {
  context.textAlign = 'center';

  context.fillStyle = MUTED;
  context.font = F.body('italic', 30);
  context.fillText('This certifies that', CX, 446);

  const name = String(data.name || 'Hunter').trim() || 'Hunter';
  let size = F.hasScript ? 124 : 92;
  context.font = F.name(size);

  while (context.measureText(name).width > 1100 && size > 40) {
    size -= 2;
    context.font = F.name(size);
  }

  context.fillStyle = 'rgba(255,255,255,0.55)';
  context.fillText(name, CX + 1, 561);
  context.fillStyle = NAVY;
  context.fillText(name, CX, 560);

  drawOrnamentRule(context, CX, 596, 380);

  const isParty =
    data.mode === 'party' || Boolean(String(data.partyName || '').trim());
  const summary = isParty
    ? 'completed the shared hunt and assembled the party\'s five-word Pass sentence'
    : 'completed the solo hunt and assembled the five-word Pass sentence';

  context.fillStyle = MUTED;
  let summarySize = 27;
  context.font = F.body('italic', summarySize);

  while (context.measureText(summary).width > 1080 && summarySize > 20) {
    summarySize -= 1;
    context.font = F.body('italic', summarySize);
  }

  context.fillText(summary, CX, 652);

  drawSentence(context, data.words);
}

function drawSentence(context, words) {
  const sentence = sentenceFromWords(words);
  const maxWidth = 1120;
  const lineHeight = 62;

  context.fillStyle = NAVY;
  context.font = F.body('italic', 52);

  const lines = wrapText(context, sentence, maxWidth);
  const startY = lines.length > 1 ? 722 : 746;

  lines.forEach((line, index) => {
    context.fillText(line, CX, startY + index * lineHeight);
  });

  drawOrnamentRule(context, CX, startY + (lines.length - 1) * lineHeight + 46, 130);
}

function drawMode(context, data) {
  const partyName = String(data.partyName || '').trim();
  const partyCode = String(data.partyCode || '').trim().toUpperCase();
  const isParty = data.mode === 'party' || Boolean(partyName);
  const label = isParty
    ? `PARTY PASS${partyName ? ` · ${partyName}` : ''}${partyCode ? ` · ${partyCode}` : ''}`
    : 'SOLO PASS';
  let size = 15;

  context.textAlign = 'center';
  context.fillStyle = isParty ? BURGUNDY : GOLD_DARK;
  context.font = F.display(600, size);

  while (context.measureText(label).width > 860 && size > 10) {
    size -= 1;
    context.font = F.display(600, size);
  }

  drawTracked(context, label, CX, 404, 3, 'center');
}

/* ------------------------------------------------------------------ */
/* Footer                                                              */
/* ------------------------------------------------------------------ */

function drawFooter(context, data) {
  const ruleY = 926;

  // Date.
  context.textAlign = 'center';
  context.fillStyle = NAVY;
  context.font = F.body('italic', 32);
  context.fillText(formatDate(data.date), 340, ruleY - 14);
  drawRule(context, 190, 490, ruleY, 1, 1, 1.2, NAVY);
  context.fillStyle = MUTED;
  context.font = F.display(600, 13);
  drawTracked(context, 'DATE ISSUED', 340, ruleY + 28, 4, 'center');

  // Signature.
  drawSignature(context, 650, ruleY - 6, 0.9);
  drawRule(context, 630, 970, ruleY, 1, 1, 1.2, NAVY);
  context.fillStyle = MUTED;
  context.font = F.display(600, 13);
  drawTracked(context, 'PASS HUNT CONTROL', CX, ruleY + 28, 4, 'center');

  drawSeal(context, 1262, 874);

  context.fillStyle = GOLD_DARK;
  context.font = F.display(600, 12);
  drawTracked(context, 'FIVE PASS WORDS  ·  ONE TRUE PASS', CX, 1004, 5, 'center');
}

// A hand-drawn looking signature: a spline through hand-placed points, drawn
// with pen pressure (heavier on downstrokes, lighter on upstrokes and exits).
const SIGNATURE_STROKE = [
  [0, 12], [8, -14], [20, -48], [32, -70], [48, -76], [60, -62], [52, -38], [32, -26], [16, -30],
  [20, -10], [36, 4], [54, -14], [64, -32], [70, -12], [78, 4], [90, -20], [98, -34], [104, -14],
  [112, 3], [126, -26], [140, -62], [154, -74], [162, -56], [150, -30], [140, -12], [150, 2],
  [168, -12], [180, -28], [186, -8], [196, 2], [210, -22], [222, -28], [232, -10], [252, -16],
  [286, -24], [326, -38],
];

const SIGNATURE_FLOURISH = [[318, -30], [270, -2], [190, 12], [96, 18], [24, 14]];

function drawSignature(context, x, baseline, scale) {
  context.save();
  context.translate(x, baseline);
  context.scale(scale, scale);
  context.strokeStyle = SIGNATURE_INK;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.globalAlpha = 0.94;

  penStroke(context, splinePoints(SIGNATURE_STROKE, 16), 1.0, 3.0);
  penStroke(context, splinePoints(SIGNATURE_FLOURISH, 16), 0.7, 1.6, true);

  context.restore();
}

function penStroke(context, points, thin, thick, taper = false) {
  let width = thin + 0.3;

  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const dy = y1 - y0;
    const speed = Math.hypot(x1 - x0, dy) || 1;
    let target = thin + (thick - thin) * Math.max(0, dy / speed) ** 1.3;

    if (taper) {
      target *= 0.35 + 0.65 * Math.sin((i / points.length) * Math.PI);
    } else if (i > points.length - 40) {
      target *= 0.4 + 0.6 * ((points.length - i) / 40);
    }

    width += (target - width) * 0.2;
    context.lineWidth = Math.max(0.5, width);
    context.beginPath();
    context.moveTo(x0, y0);
    context.lineTo(x1, y1);
    context.stroke();
  }
}

// Catmull-Rom spline through the given points.
function splinePoints(points, steps) {
  const out = [];

  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const at = (k) =>
        0.5 *
        (2 * p1[k] +
          (-p0[k] + p2[k]) * t +
          (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
          (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
      out.push([at(0), at(1)]);
    }
  }

  out.push(points[points.length - 1]);
  return out;
}

/* ------------------------------------------------------------------ */
/* Seal                                                                */
/* ------------------------------------------------------------------ */

function drawSeal(context, x, y) {
  const R = 82;

  drawRibbon(context, x - 24, y + 36, 0.2);
  drawRibbon(context, x + 24, y + 36, -0.2);

  // Scalloped foil edge with a soft drop shadow.
  const foil = context.createLinearGradient(x - R, y - R, x + R, y + R);
  foil.addColorStop(0, '#f3e3a3');
  foil.addColorStop(0.3, '#cfaa4e');
  foil.addColorStop(0.55, '#9e7a28');
  foil.addColorStop(0.8, '#d9bb62');
  foil.addColorStop(1, '#a98430');

  context.save();
  context.shadowColor = 'rgba(40, 28, 8, 0.4)';
  context.shadowBlur = 16;
  context.shadowOffsetY = 6;
  scallopPath(context, x, y, R, 44, 3.6);
  context.fillStyle = foil;
  context.fill();
  context.restore();

  scallopPath(context, x, y, R, 44, 3.6);
  context.strokeStyle = 'rgba(95, 70, 18, 0.55)';
  context.lineWidth = 1;
  context.stroke();

  // Raised rim.
  context.lineWidth = 1.4;
  context.strokeStyle = 'rgba(95, 70, 18, 0.6)';
  context.beginPath();
  context.arc(x, y, R - 9, 0, Math.PI * 2);
  context.stroke();
  context.strokeStyle = 'rgba(255, 244, 200, 0.8)';
  context.beginPath();
  context.arc(x + 0.8, y + 0.8, R - 10, 0, Math.PI * 2);
  context.stroke();

  // Text band.
  const face = context.createRadialGradient(x - 20, y - 24, 8, x, y, R);
  face.addColorStop(0, '#ecd88f');
  face.addColorStop(1, '#bd9a3e');
  context.fillStyle = face;
  context.beginPath();
  context.arc(x, y, R - 12, 0, Math.PI * 2);
  context.fill();

  context.strokeStyle = 'rgba(95, 70, 18, 0.55)';
  context.lineWidth = 1.2;
  context.beginPath();
  context.arc(x, y, 46, 0, Math.PI * 2);
  context.stroke();
  context.beginPath();
  context.arc(x, y, 68, 0, Math.PI * 2);
  context.stroke();

  context.font = F.display(700, 13);
  context.textBaseline = 'alphabetic';
  embossArcText(context, 'PASS HUNT', x, y, 53, -Math.PI / 2, 2.6, false);
  embossArcText(context, 'FINAL GATE', x, y, 62, Math.PI / 2, 2.6, true);

  context.fillStyle = '#6f5217';
  drawDiamond(context, x - 57, y, 3);
  drawDiamond(context, x + 57, y, 3);

  // Centre star: five words.
  context.save();
  context.translate(x, y + 1);
  starPath(context, 5, 29, 12);
  context.fillStyle = 'rgba(255, 244, 200, 0.85)';
  context.save();
  context.translate(1, 1.2);
  starPath(context, 5, 29, 12);
  context.fill();
  context.restore();
  starPath(context, 5, 29, 12);
  context.fillStyle = '#7a5a19';
  context.fill();
  context.restore();

  context.textAlign = 'center';
}

function scallopPath(context, x, y, radius, lobes, depth) {
  context.beginPath();

  for (let a = 0; a <= Math.PI * 2 + 0.001; a += Math.PI / 180) {
    const r = radius + depth * Math.cos(lobes * a);
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (a === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  }

  context.closePath();
}

function starPath(context, points, outer, inner) {
  context.beginPath();

  for (let i = 0; i < points * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius;
    if (i === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  }

  context.closePath();
}

function drawRibbon(context, x, y, angle) {
  context.save();
  context.translate(x, y);
  context.rotate(angle);

  const fill = context.createLinearGradient(-18, 0, 18, 0);
  fill.addColorStop(0, '#5c1422');
  fill.addColorStop(0.45, '#9a2c40');
  fill.addColorStop(1, '#5c1422');

  context.shadowColor = 'rgba(30, 10, 10, 0.35)';
  context.shadowBlur = 8;
  context.shadowOffsetY = 3;
  context.fillStyle = fill;
  context.beginPath();
  context.moveTo(-18, 0);
  context.lineTo(18, 0);
  context.lineTo(18, 112);
  context.lineTo(0, 94);
  context.lineTo(-18, 112);
  context.closePath();
  context.fill();

  context.shadowColor = 'transparent';
  context.strokeStyle = 'rgba(214, 178, 88, 0.85)';
  context.lineWidth = 1.2;
  context.beginPath();
  context.moveTo(-14, 0);
  context.lineTo(-14, 104);
  context.moveTo(14, 0);
  context.lineTo(14, 104);
  context.stroke();
  context.restore();
}

function embossArcText(context, text, cx, cy, radius, centerAngle, tracking, bottom) {
  context.fillStyle = 'rgba(255, 244, 200, 0.85)';
  drawArcText(context, text, cx + 0.8, cy + 0.8, radius, centerAngle, tracking, bottom);
  context.fillStyle = '#6f5217';
  drawArcText(context, text, cx, cy, radius, centerAngle, tracking, bottom);
}

function drawArcText(context, text, cx, cy, radius, centerAngle, tracking, bottom) {
  const characters = [...text];
  const widths = characters.map((character) => context.measureText(character).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + tracking * (characters.length - 1);
  const span = total / radius;
  let angle = bottom ? centerAngle + span / 2 : centerAngle - span / 2;

  context.textAlign = 'center';

  characters.forEach((character, index) => {
    const half = widths[index] / 2 / radius;
    const mid = bottom ? angle - half : angle + half;

    context.save();
    context.translate(cx + Math.cos(mid) * radius, cy + Math.sin(mid) * radius);
    context.rotate(bottom ? mid - Math.PI / 2 : mid + Math.PI / 2);
    context.fillText(character, 0, 0);
    context.restore();

    const step = (widths[index] + tracking) / radius;
    angle += bottom ? -step : step;
  });
}

/* ------------------------------------------------------------------ */
/* Ornaments and helpers                                               */
/* ------------------------------------------------------------------ */

function drawOrnamentRule(context, cx, y, halfWidth) {
  drawRule(context, cx - halfWidth, cx - 18, y, 0, 1);
  drawRule(context, cx + 18, cx + halfWidth, y, 1, 0);

  context.fillStyle = GOLD;
  drawDiamond(context, cx, y, 5.5);
  drawDiamond(context, cx - 12, y, 2.4);
  drawDiamond(context, cx + 12, y, 2.4);
}

function drawRule(context, x0, x1, y, alphaStart, alphaEnd, width = 1.2, color = GOLD) {
  const [r, g, b] = hexToRgb(color);
  const gradient = context.createLinearGradient(x0, 0, x1, 0);
  gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alphaStart})`);
  gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${alphaEnd})`);
  context.strokeStyle = gradient;
  context.lineWidth = width;
  context.beginPath();
  context.moveTo(x0, y);
  context.lineTo(x1, y);
  context.stroke();
}

function goldGradient(context, x0, y0, x1, y1) {
  const gradient = context.createLinearGradient(x0, y0, x1, y1);
  gradient.addColorStop(0, '#8a6a22');
  gradient.addColorStop(0.25, '#d8b95e');
  gradient.addColorStop(0.5, '#f1dfa0');
  gradient.addColorStop(0.75, '#b8943f');
  gradient.addColorStop(1, '#8a6a22');
  return gradient;
}

function hexToRgb(hex) {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
}

function wrapText(context, text, maxWidth) {
  const words = text.split(' ');

  if (!words.length) {
    return [''];
  }

  const lines = [];
  let line = words[0];

  for (const word of words.slice(1)) {
    const candidate = `${line} ${word}`;

    if (context.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }

  lines.push(line);
  return lines;
}

function trackedWidth(context, text, spacing) {
  const characters = [...text];
  return characters.reduce((sum, character) => sum + context.measureText(character).width, 0) + spacing * (characters.length - 1);
}

function drawTracked(context, text, x, y, spacing, align = 'left') {
  const characters = [...text];
  const widths = characters.map((character) => context.measureText(character).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * (characters.length - 1);
  let cursor = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const previousAlign = context.textAlign;
  context.textAlign = 'left';

  characters.forEach((character, index) => {
    context.fillText(character, cursor, y);
    cursor += widths[index] + spacing;
  });

  context.textAlign = previousAlign;
}

// Letterpress effect: a pale highlight just below and right of the ink.
function drawEngraved(context, text, x, y, spacing, align, fill) {
  context.fillStyle = 'rgba(255, 255, 255, 0.7)';
  drawTracked(context, text, x + 1.6, y + 1.6, spacing, align);
  context.fillStyle = fill;
  drawTracked(context, text, x, y, spacing, align);
}

function drawDiamond(context, x, y, radius) {
  context.beginPath();
  context.moveTo(x, y - radius);
  context.lineTo(x + radius, y);
  context.lineTo(x, y + radius);
  context.lineTo(x - radius, y);
  context.closePath();
  context.fill();
}

function formatDate(value) {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return formatDate(new Date());
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function hashString(text) {
  let hash = 2166136261;

  for (const character of text) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

function seededRandom(seed) {
  let a = seed >>> 0;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
