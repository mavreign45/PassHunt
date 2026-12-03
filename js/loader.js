const MINIMUM_VISIBLE = 5000;
const BURST_STEPS = [
  { at: 0, progress: 0 },
  { at: 420, progress: 14 },
  { at: 880, progress: 27 },
  { at: 1400, progress: 39 },
  { at: 1950, progress: 52 },
  { at: 2550, progress: 64 },
  { at: 3180, progress: 76 },
  { at: 3860, progress: 87 },
  { at: 4520, progress: 93 },
];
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
    this.burstTimers = [];

    if (!this.el) {
      return;
    }

    this.el.hidden = false;
    this.scheduleBursts();
  }

  scheduleBursts() {
    const scale = this.minimumVisible / MINIMUM_VISIBLE;

    for (const step of BURST_STEPS) {
      if (step.at === 0) {
        this.setProgress(step.progress);
        continue;
      }

      const timer = window.setTimeout(() => {
        if (!this.finished) {
          this.setProgress(step.progress);
        }
      }, step.at * scale);
      this.burstTimers.push(timer);
    }
  }

  clearBursts() {
    for (const timer of this.burstTimers) {
      window.clearTimeout(timer);
    }

    this.burstTimers = [];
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

    if (next >= 90) {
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
    this.clearBursts();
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
