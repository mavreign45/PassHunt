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
  default: true,
});

export class Soundtrack {
  constructor(enabled = true, track = BUILT_IN_TRACK, { onStateChange = null } = {}) {
    this.enabled = enabled;
    this.track = { ...track };
    this.audio = null;
    this.onStateChange = onStateChange;
  }

  get isPlaying() {
    return Boolean(this.audio && !this.audio.paused && !this.audio.ended);
  }

  get trackName() {
    return this.track.name;
  }

  start() {
    if (!this.enabled) {
      return Promise.resolve();
    }

    const audio = this.ensureAudio();

    if (!audio.paused) {
      return Promise.resolve();
    }

    try {
      return audio.play();
    } catch (error) {
      return Promise.reject(error);
    }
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

    this.audio?.pause();
    this.audio = null;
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
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = VOLUME;
    audio.addEventListener('play', () => this.onStateChange?.());
    audio.addEventListener('pause', () => this.onStateChange?.());
    this.audio = audio;
    return audio;
  }
}
