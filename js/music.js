// Looping soundtrack player. The built-in track ships with the project, but a
// player can choose a local audio file from Settings.

// The version query busts older cached copies of the track. The server also
// serves audio with no-cache and an ETag, so future file replacements are picked up.
const TRACK_URL = new URL('../assets/Megalovania.mp3?v=2', import.meta.url).href;
const VOLUME = 0.45;

export const BUILT_IN_TRACK = Object.freeze({
  id: 'assets/Megalovania.mp3',
  url: TRACK_URL,
  name: 'Megalovania.mp3',
  title: 'Megalovania',
  default: true,
});

function displayName(track) {
  if (track?.title) {
    return String(track.title);
  }

  return String(track?.name || 'Music').replace(/\.[^.]+$/, '') || 'Music';
}

export class Soundtrack {
  constructor(
    enabled = true,
    track = BUILT_IN_TRACK,
    { onStateChange = null, onEnded = null, loop = true } = {},
  ) {
    this.enabled = enabled;
    this.track = { ...track };
    this.audio = null;
    this.onStateChange = onStateChange;
    this.onEnded = onEnded;
    this.loop = Boolean(loop);
  }

  get isPlaying() {
    return Boolean(this.audio && !this.audio.paused && !this.audio.ended);
  }

  get trackName() {
    return displayName(this.track);
  }

  setLoop(enabled) {
    this.loop = Boolean(enabled);

    if (this.audio) {
      this.audio.loop = this.loop;
    }

    return this.loop;
  }

  start() {
    if (!this.enabled || document.hidden) {
      return Promise.resolve();
    }

    const audio = this.ensureAudio();

    if (!audio.paused) {
      return Promise.resolve();
    }

    if (audio.ended) {
      audio.currentTime = 0;
    }

    try {
      return audio.play();
    } catch (error) {
      return Promise.reject(error);
    }
  }

  pause() {
    if (!this.audio || this.audio.paused) {
      return false;
    }

    this.audio.pause();
    return true;
  }

  stop() {
    if (!this.audio) {
      return;
    }

    this.audio.pause();

    try {
      this.audio.currentTime = 0;
    } catch {
      // Some browsers reject seeking before metadata has loaded.
    }
  }

  setEnabled(enabled) {
    this.enabled = enabled;

    if (enabled) {
      return this.start();
    }

    this.stop();
    return Promise.resolve();
  }

  setTrack(track, { play = false } = {}) {
    const shouldPlay = Boolean(play) && this.enabled;

    if (this.audio) {
      this.audio.pause();

      try {
        this.audio.removeAttribute('src');
        this.audio.load();
      } catch {
        // Releasing the previous stream is best-effort.
      }

      this.audio = null;
    }

    this.track = { ...track };

    if (shouldPlay) {
      return this.start();
    }

    return Promise.resolve();
  }

  ensureAudio() {
    if (this.audio) {
      return this.audio;
    }

    const audio = new Audio(this.track.url);
    audio.loop = this.loop;
    audio.preload = 'metadata';
    audio.volume = VOLUME;
    audio.addEventListener('play', () => this.onStateChange?.());
    audio.addEventListener('pause', () => this.onStateChange?.());
    audio.addEventListener('ended', () => {
      this.onStateChange?.();

      if (!this.loop) {
        this.onEnded?.();
      }
    });
    this.audio = audio;
    return audio;
  }
}
