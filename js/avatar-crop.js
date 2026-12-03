const CANVAS_SIZE = 320;
const OUTPUT_SIZE = 256;
const MAX_FILE_SIZE = 15 * 1024 * 1024;

export class AvatarCropper {
  constructor() {
    this.dialog = document.querySelector('#crop-dialog');
    this.stage = document.querySelector('#crop-stage');
    this.canvas = document.querySelector('#crop-canvas');
    this.zoomInput = document.querySelector('#crop-zoom');
    this.rotateLeft = document.querySelector('#crop-rotate-left');
    this.rotateRight = document.querySelector('#crop-rotate-right');
    this.resetButton = document.querySelector('#crop-reset');
    this.cancelButton = document.querySelector('#crop-cancel');
    this.saveButton = document.querySelector('#crop-save');

    if (!this.dialog || !this.canvas) {
      return;
    }

    this.context = this.canvas.getContext('2d');
    this.canvas.width = CANVAS_SIZE;
    this.canvas.height = CANVAS_SIZE;
    this.image = null;
    this.rotation = 0;
    this.zoom = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.baseScale = 1;
    this.drag = null;
    this.saved = false;
    this.onSave = null;
    this.onCancel = null;

    this.stage.addEventListener('pointerdown', (event) => this.handlePointerDown(event));
    this.stage.addEventListener('pointermove', (event) => this.handlePointerMove(event));
    this.stage.addEventListener('pointerup', (event) => this.handlePointerUp(event));
    this.stage.addEventListener('pointercancel', (event) => this.handlePointerUp(event));
    this.stage.addEventListener('wheel', (event) => this.handleWheel(event), { passive: false });
    this.stage.addEventListener('keydown', (event) => this.handleKeyDown(event));
    this.zoomInput.addEventListener('input', () => this.setZoom(Number(this.zoomInput.value)));
    this.rotateLeft.addEventListener('click', () => this.rotate(-Math.PI / 2));
    this.rotateRight.addEventListener('click', () => this.rotate(Math.PI / 2));
    this.resetButton.addEventListener('click', () => this.resetTransform());
    this.cancelButton.addEventListener('click', () => this.dialog.close());
    this.saveButton.addEventListener('click', () => this.save());
    this.dialog.addEventListener('close', () => this.handleClose());
  }

  async open(file, { onSave, onCancel } = {}) {
    if (!file) {
      return false;
    }

    if (!file.type.startsWith('image/')) {
      throw new Error('Choose an image file.');
    }

    if (file.size > MAX_FILE_SIZE) {
      throw new Error('Choose an image under 15 MB.');
    }

    const image = await loadImage(file);
    this.releaseImage();
    this.image = image;
    this.onSave = onSave;
    this.onCancel = onCancel;
    this.saved = false;
    this.rotation = 0;
    this.zoom = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.drag = null;
    this.zoomInput.value = '1';
    this.updateScale();
    this.draw();
    this.dialog.showModal();
    this.stage.focus({ preventScroll: true });
    return true;
  }

  updateScale() {
    if (!this.image) {
      return;
    }

    const rotated = this.isQuarterTurn();
    const width = rotated ? this.image.height : this.image.width;
    const height = rotated ? this.image.width : this.image.height;
    this.baseScale = Math.max(CANVAS_SIZE / width, CANVAS_SIZE / height);
    this.clampOffsets();
  }

  isQuarterTurn() {
    const normalized = ((this.rotation % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return Math.abs(normalized - Math.PI / 2) < 0.01 || Math.abs(normalized - (Math.PI * 3) / 2) < 0.01;
  }

  displaySize() {
    if (!this.image) {
      return { width: 0, height: 0 };
    }

    const scale = this.baseScale * this.zoom;
    const width = this.image.width * scale;
    const height = this.image.height * scale;
    const rotated = this.isQuarterTurn();

    return {
      width: rotated ? height : width,
      height: rotated ? width : height,
    };
  }

  clampOffsets() {
    const size = this.displaySize();
    const maxX = Math.max(0, (size.width - CANVAS_SIZE) / 2);
    const maxY = Math.max(0, (size.height - CANVAS_SIZE) / 2);
    this.offsetX = Math.min(maxX, Math.max(-maxX, this.offsetX));
    this.offsetY = Math.min(maxY, Math.max(-maxY, this.offsetY));
  }

  setZoom(value) {
    this.zoom = Math.min(3, Math.max(1, Number(value) || 1));
    this.zoomInput.value = String(this.zoom);
    this.clampOffsets();
    this.draw();
  }

  rotate(delta) {
    this.rotation += delta;
    this.offsetX = 0;
    this.offsetY = 0;
    this.updateScale();
    this.draw();
  }

  resetTransform() {
    this.rotation = 0;
    this.zoom = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.zoomInput.value = '1';
    this.updateScale();
    this.draw();
  }

  draw() {
    if (!this.image || !this.context) {
      return;
    }

    const context = this.context;
    const scale = this.baseScale * this.zoom;
    const width = this.image.width * scale;
    const height = this.image.height * scale;

    context.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    context.save();
    context.translate(CANVAS_SIZE / 2 + this.offsetX, CANVAS_SIZE / 2 + this.offsetY);
    context.rotate(this.rotation);
    context.drawImage(this.image, -width / 2, -height / 2, width, height);
    context.restore();
  }

  handlePointerDown(event) {
    if (!this.image || event.button > 0) {
      return;
    }

    event.preventDefault();
    const rect = this.stage.getBoundingClientRect();
    this.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: this.offsetX,
      offsetY: this.offsetY,
      ratio: CANVAS_SIZE / rect.width,
    };
    this.stage.dataset.dragging = 'true';
    this.stage.focus({ preventScroll: true });

    try {
      this.stage.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is optional.
    }
  }

  handlePointerMove(event) {
    const drag = this.drag;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    this.offsetX = drag.offsetX + (event.clientX - drag.startX) * drag.ratio;
    this.offsetY = drag.offsetY + (event.clientY - drag.startY) * drag.ratio;
    this.clampOffsets();
    this.draw();
  }

  handlePointerUp(event) {
    if (!this.drag || this.drag.pointerId !== event.pointerId) {
      return;
    }

    this.drag = null;
    delete this.stage.dataset.dragging;

    try {
      this.stage.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already be released.
    }
  }

  handleWheel(event) {
    if (!this.image) {
      return;
    }

    event.preventDefault();
    this.setZoom(this.zoom - event.deltaY * 0.0015);
  }

  handleKeyDown(event) {
    if (!this.image) {
      return;
    }

    const step = 12;
    const moves = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };

    if (moves[event.key]) {
      event.preventDefault();
      this.offsetX += moves[event.key][0];
      this.offsetY += moves[event.key][1];
      this.clampOffsets();
      this.draw();
      return;
    }

    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      this.setZoom(this.zoom + 0.05);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      this.setZoom(this.zoom - 0.05);
    }
  }

  save() {
    if (!this.image || !this.context) {
      return;
    }

    const output = document.createElement('canvas');
    output.width = OUTPUT_SIZE;
    output.height = OUTPUT_SIZE;
    const context = output.getContext('2d');
    context.fillStyle = '#f5f5f1';
    context.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    context.drawImage(this.canvas, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

    const callback = this.onSave;
    this.saved = true;
    this.dialog.close();
    callback?.(output.toDataURL('image/jpeg', 0.88));
  }

  handleClose() {
    const callback = this.saved ? null : this.onCancel;
    this.onSave = null;
    this.onCancel = null;
    this.saved = false;
    this.drag = null;
    delete this.stage.dataset.dragging;
    this.releaseImage();
    callback?.();
  }

  releaseImage() {
    if (this.image && typeof this.image.close === 'function') {
      this.image.close();
    }

    this.image = null;
  }
}

async function loadImage(file) {
  if (window.createImageBitmap) {
    try {
      return await window.createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // Fall back to a regular image element for formats the browser can decode.
    }
  }

  const url = URL.createObjectURL(file);

  try {
    const image = new Image();
    image.decoding = 'async';
    await new Promise((resolve, reject) => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener(
        'error',
        () => reject(new Error('That image could not be opened.')),
        { once: true },
      );
      image.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
