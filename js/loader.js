// The branded loader and screen transitions each stay up for about 2 seconds.
const MINIMUM_VISIBLE = 2000;
const TRANSITION_VISIBLE = 2000;
const EXIT_LEAD = 80;
const EXIT_FADE = 420;
const BURST_BASE = MINIMUM_VISIBLE - EXIT_LEAD - EXIT_FADE;
const BURST_STEPS = [
  { at: 0, progress: 0 },
  { at: 130, progress: 15 },
  { at: 280, progress: 30 },
  { at: 430, progress: 43 },
  { at: 580, progress: 55 },
  { at: 730, progress: 67 },
  { at: 880, progress: 77 },
  { at: 1030, progress: 86 },
  { at: 1180, progress: 93 },
  { at: 1330, progress: 97 },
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
    this.mode = 'boot';
    this.hold = Math.max(300, this.minimumVisible - EXIT_LEAD - EXIT_FADE);
    this.bootComplete = false;
    this.transitionToken = 0;
    this.bootDone = new Promise((resolve) => {
      this.resolveBootDone = resolve;
    });

    if (!this.el) {
      this.bootComplete = true;
      this.resolveBootDone();
      return;
    }

    this.el.hidden = false;
    this.scheduleBursts(this.hold);
    window.requestAnimationFrame(() => this.restartHamsterAnimations());
  }

  scheduleBursts(duration = this.hold) {
    const scale = duration / BURST_BASE;

    for (const step of BURST_STEPS) {
      if (step.at === 0) {
        this.setProgress(step.progress);
        continue;
      }

      const timer = window.setTimeout(() => {
        if (!this.finished || this.mode === 'transition') {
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

    if (this.mode === 'transition') {
      if (next >= 90) {
        this.status.textContent = 'ALMOST THERE';
      } else if (next >= 55) {
        this.status.textContent = 'TURNING THE PAGE';
      } else {
        this.status.textContent = 'LOADING THE NEXT STOP';
      }
      return;
    }

    if (next >= 90) {
      this.status.textContent = 'ALMOST READY';
    } else if (next >= 62) {
      this.status.textContent = 'HIDING THE CHECKPOINTS';
    } else if (next >= 28) {
      this.status.textContent = 'FINISHING ASSIGNMENTS';
    } else {
      this.status.textContent = 'SLEEPING THROUGH CLASS';
    }
  }

  async finish() {
    if (this.finished || this.finishing || !this.el) {
      return;
    }

    this.finishing = true;
    this.mode = 'boot';

    const minimum = wait(Math.max(0, this.hold - (performance.now() - this.startedAt)));
    await Promise.allSettled([this.appReady, minimum]);

    this.finished = true;
    this.clearBursts();
    this.setProgress(100);
    if (this.status) {
      this.status.textContent = 'READY';
    }

    await wait(EXIT_LEAD);
    document.documentElement.dataset.loading = 'false';
    this.el.classList.add('is-done');
    await wait(EXIT_FADE);
    this.el.hidden = true;
    this.bootComplete = true;
    this.resolveBootDone?.();
  }

  restartHamsterAnimations() {
    if (!this.el?.querySelector) {
      return;
    }

    for (const node of this.el.querySelectorAll('.loader-hamster, .loader-hamster *')) {
      const animations = node.getAnimations?.() ?? [];

      for (const animation of animations) {
        if (String(animation.animationName || '').startsWith('loader-hamster')) {
          animation.cancel();
          animation.play();
        }
      }
    }
  }

  async playTransition(duration = TRANSITION_VISIBLE) {
    if (!this.el) {
      return;
    }

    if (!this.bootComplete) {
      return this.bootDone;
    }

    const token = ++this.transitionToken;
    const hold = Math.max(300, duration - EXIT_LEAD - EXIT_FADE);
    this.mode = 'transition';
    this.el.hidden = false;
    this.el.classList.remove('is-done');
    // Force a style flush and restart the hamster if a browser left the
    // animation in a finished state while the loader was display:none.
    void this.el.offsetWidth;
    this.restartHamsterAnimations();
    this.clearBursts();
    this.setProgress(0);
    this.scheduleBursts(hold);

    await wait(hold);
    if (token !== this.transitionToken) {
      return;
    }

    this.clearBursts();
    this.setProgress(100);
    if (this.status) {
      this.status.textContent = 'READY';
    }

    await wait(EXIT_LEAD);
    if (token !== this.transitionToken) {
      return;
    }

    this.el.classList.add('is-done');
    await wait(EXIT_FADE);

    if (token !== this.transitionToken) {
      return;
    }

    this.el.hidden = true;
  }
}
