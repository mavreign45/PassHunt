let decoderPromise = null;

export class QrScanner {
  constructor({ video, canvas, onDetected, onState }) {
    this.video = video;
    this.canvas = canvas;
    this.context = canvas.getContext('2d', {
      alpha: false,
      willReadFrequently: true,
    });
    this.onDetected = onDetected;
    this.onState = onState;
    this.stream = null;
    this.frameRequest = null;
    this.running = false;
    this.handled = false;
    this.startToken = 0;
    this.lastScanAt = 0;
    this.resumeAfterVisibility = false;

    this.onVisibilityChange = () => this.handleVisibilityChange();
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  async start() {
    if (this.running) {
      return;
    }

    const token = ++this.startToken;
    this.running = true;
    this.handled = false;
    this.onState?.({ status: 'starting', message: 'Starting camera…' });

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      this.running = false;
      this.onState?.({
        status: 'error',
        message: 'Camera access needs HTTPS. Use the booth code or upload a QR image.',
      });
      return;
    }

    try {
      const [decoder, stream] = await Promise.all([
        loadDecoder(),
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        }),
      ]);

      if (token !== this.startToken) {
        stopStream(stream);
        return;
      }

      this.decoder = decoder;
      this.stream = stream;
      this.video.srcObject = stream;
      this.video.muted = true;
      this.video.playsInline = true;
      await this.video.play();

      if (token !== this.startToken) {
        stopStream(stream);

        if (this.video.srcObject === stream) {
          this.video.srcObject = null;
        }

        if (this.stream === stream) {
          this.stream = null;
        }

        return;
      }

      this.onState?.({
        status: 'scanning',
        message: 'Move the booth QR inside the frame.',
      });

      if (this.frameRequest === null) {
        this.scanFrame(0);
      }
    } catch (error) {
      if (token !== this.startToken) {
        return;
      }

      this.running = false;
      this.stopStream();

      if (this.video.srcObject) {
        this.video.srcObject = null;
      }

      this.onState?.({ status: 'error', message: describeCameraError(error) });
    }
  }

  resumeScanning() {
    if (!this.running) {
      return;
    }

    this.handled = false;
    this.lastScanAt = 0;
    this.onState?.({
      status: 'scanning',
      message: 'Move the booth QR inside the frame.',
    });

    if (this.frameRequest === null) {
      this.scanFrame(0);
    }
  }

  stop() {
    this.startToken += 1;
    this.running = false;
    this.handled = false;
    this.resumeAfterVisibility = false;

    if (this.frameRequest !== null) {
      window.cancelAnimationFrame(this.frameRequest);
      this.frameRequest = null;
    }

    this.stopStream();

    if (this.video.srcObject) {
      this.video.srcObject = null;
    }

    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  async scanFile(file) {
    const decoder = await loadDecoder();
    const image = await loadImage(file);

    try {
      const width = image.width;
      const height = image.height;

      if (!width || !height) {
        throw new Error('That file could not be read as an image.');
      }

      const scale = Math.min(1, 1600 / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });

      if (!context) {
        throw new Error('That image could not be processed.');
      }

      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const result = decoder(pixels.data, pixels.width, pixels.height, {
        inversionAttempts: 'attemptBoth',
      });

      if (!result?.data) {
        throw new Error('No QR code was found in that image.');
      }

      return result.data;
    } finally {
      if (image.close) {
        image.close();
      }
    }
  }

  scanFrame(timestamp) {
    this.frameRequest = null;

    if (!this.running || this.handled) {
      return;
    }

    this.frameRequest = window.requestAnimationFrame((nextTimestamp) =>
      this.scanFrame(nextTimestamp),
    );

    if (timestamp - this.lastScanAt < 140) {
      return;
    }

    this.lastScanAt = timestamp;

    if (this.video.readyState < this.video.HAVE_CURRENT_DATA) {
      return;
    }

    const sourceWidth = this.video.videoWidth;
    const sourceHeight = this.video.videoHeight;
    if (!sourceWidth || !sourceHeight) {
      return;
    }

    const scale = Math.min(1, 800 / sourceWidth);
    const width = Math.round(sourceWidth * scale);
    const height = Math.round(sourceHeight * scale);

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    this.context.drawImage(this.video, 0, 0, width, height);
    const pixels = this.context.getImageData(0, 0, width, height);
    let result = null;

    try {
      result = this.decoder(pixels.data, width, height, {
        inversionAttempts: 'dontInvert',
      });
    } catch {
      return;
    }

    if (result?.data) {
      this.handled = true;
      this.onState?.({
        status: 'found',
        message: 'Booth found. Opening the stage…',
      });
      this.onDetected?.(result.data);
    }
  }

  handleVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      if (this.running) {
        this.resumeAfterVisibility = true;
        this.startToken += 1;
        this.running = false;

        if (this.frameRequest !== null) {
          window.cancelAnimationFrame(this.frameRequest);
          this.frameRequest = null;
        }

        this.stopStream();
      }
      return;
    }

    if (this.resumeAfterVisibility) {
      this.resumeAfterVisibility = false;
      this.start();
    }
  }

  stopStream() {
    if (!this.stream) {
      return;
    }

    for (const track of this.stream.getTracks()) {
      track.stop();
    }

    this.stream = null;
  }
}

function loadImage(file) {
  if ('createImageBitmap' in window) {
    return createImageBitmap(file);
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file could not be read as an image.'));
    };
    image.src = url;
  });
}

function stopStream(stream) {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

function describeCameraError(error) {
  const name = error?.name ?? '';

  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera permission was blocked. Allow access or use a booth code below.';
  }

  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera was found. Use a booth code or upload a QR image.';
  }

  if (name === 'NotReadableError') {
    return 'The camera is busy in another app. Close it or use a booth code below.';
  }

  return 'The camera could not start. Use a booth code or upload a QR image.';
}

function loadDecoder() {
  if (window.jsQR) {
    return Promise.resolve(window.jsQR);
  }

  if (!decoderPromise) {
    decoderPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('./vendor/jsQR.js', import.meta.url).href;
      script.async = true;
      script.addEventListener(
        'load',
        () => {
          if (typeof window.jsQR === 'function') {
            resolve(window.jsQR);
          } else {
            reject(new Error('The QR scanner could not be loaded.'));
          }
        },
        { once: true },
      );
      script.addEventListener(
        'error',
        () => reject(new Error('The QR scanner could not be loaded.')),
        { once: true },
      );
      document.head.append(script);
    }).catch((error) => {
      decoderPromise = null;
      throw error;
    });
  }

  return decoderPromise;
}
