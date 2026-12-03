const MINIMUM_VISIBLE = 1200;
const wait = (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

export class LoadingScreen {
  constructor({ appReady = Promise.resolve(), minimumVisible = MINIMUM_VISIBLE } = {}) {
    this.el = document.getElementById('loading-screen');
    this.bar = document.getElementById('loader-progress');
    this.percent = document.getElementById('loader-percent');
    this.status = document.getElementById('loader-status');
    this.appReady = appReady;
    this.minimumVisible = minimumVisible;
    this.startedAt = performance.now();
    this.finished = false;
    this.finishing = false;
    this.frame = null;

    if (!this.el) {
      return;
    }

    this.el.hidden = false;
    this.tick(this.startedAt);
    this.animate();
  }

  animate() {
    if (this.finished) {
      return;
    }

    this.tick(performance.now());
    this.frame = window.requestAnimationFrame(() => this.animate());
  }

  tick(now) {
    if (!this.bar) {
      return;
    }

    const elapsed = Math.max(0, now - this.startedAt);
    const progress = Math.min(92, Math.round((elapsed / this.minimumVisible) * 92));
    this.setProgress(progress);
  }

  setProgress(progress) {
    const next = Math.max(0, Math.min(100, progress));

    if (this.bar) {
      this.bar.style.width = `${next}%`;
    }

    if (this.percent) {
      this.percent.textContent = `${next}%`;
    }

    if (!this.status) {
      return;
    }

    if (next >= 92) {
      this.status.textContent = 'ALMOST READY';
    } else if (next >= 62) {
      this.status.textContent = 'TUNING THE STAGE';
    } else if (next >= 28) {
      this.status.textContent = 'LOADING THE WORD LISTS';
    } else {
      this.status.textContent = 'PREPARING THE WORLD STAGE';
    }
  }

  async finish() {
    if (this.finished || this.finishing || !this.el) {
      return;
    }

    this.finishing = true;

    const minimum = wait(Math.max(0, this.minimumVisible - (performance.now() - this.startedAt)));
    await Promise.allSettled([this.appReady, minimum]);

    this.finished = true;
    window.cancelAnimationFrame(this.frame);
    this.setProgress(100);
    if (this.status) {
      this.status.textContent = 'READY';
    }

    await wait(160);
    document.documentElement.dataset.loading = 'false';
    this.el.classList.add('is-done');
    await wait(430);
    this.el.hidden = true;
  }
}
