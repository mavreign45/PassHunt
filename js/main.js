import {
  fetchSession,
  loginGoogle,
  loginManual,
  logoutSession,
  recordStageAbandon,
  recordStageFinish,
  recordStageGuess,
  recordStageStart,
  registerManual,
  savePassPhrase,
  setUnauthorizedHandler,
  updateProfilePhoto,
} from './api.js';
import { AvatarCropper } from './avatar-crop.js';
import { pickRandomWordle, pickZipChallenge } from './challenges.js';
import { GAME_STATUS } from './game.js';
import { prepareGoogleAuth, revokeGoogleToken, startGoogleLogin } from './google-auth.js';
import { LoadingScreen } from './loader.js';
import { BUILT_IN_TRACK, Soundtrack } from './music.js';
import { sentenceMatches } from './passphrase.js';
import {
  clearPlayer,
  createPlayerFromAccount,
  ensurePassPhrase,
  loadPlayer,
  updatePlayerPicture,
} from './profile.js';
import {
  clearStageFromLocation,
  createPassPayload,
  makeQrDataUrl,
  parseStageFromLocation,
  parseStageInput,
  passSerial,
} from './qr.js';
import { QrScanner } from './scanner.js';
import { StageGame } from './stage.js';
import { SudokuGame } from './sudoku.js';
import { ZipGame } from './zip.js';
import {
  clearProgress,
  loadAppearance,
  loadMusicTrack,
  loadProgress,
  loadSound,
  loadTheme,
  normalizeAppearance,
  saveAppearance,
  saveMusicTrack,
  saveProgress,
  saveSound,
  saveTheme,
  stageList,
} from './storage.js';
class PassHuntApp {
  constructor() {
    this.currentScreen = 'home';
    this.player = loadPlayer();
    this.pendingStage = null;
    this.authIntent = 'home';
    this.authReady = false;
    this.authBusy = false;
    this.authUnavailable = '';
    this.googleDrag = null;
    this.authenticated = false;
    this.sessionReady = null;
    this.authMode = 'login';
    this.manualFormOpen = false;

    if (this.player) {
      this.player = ensurePassPhrase(this.player);
    }
    this.progress = loadProgress();
    this.activeStage = null;
    this.currentCode = null;
    this.resultWon = false;
    this.passToken = 0;
    this.appearance = loadAppearance();
    this.tracks = [];
    this.selectedTrackId = null;
    this.music = new Soundtrack(loadSound(), BUILT_IN_TRACK, {
      onStateChange: () => this.updateMusicPlayerState(),
    });
    this.scanner = new QrScanner({
      video: document.querySelector('#scanner-video'),
      canvas: document.querySelector('#scanner-canvas'),
      onDetected: (payload) => this.handleScanValue(payload, 'camera'),
      onState: (state) => this.updateScannerState(state),
    });
    this.stageGame = new StageGame({
      onFinish: (outcome) => this.handleStageFinish(outcome),
      onGuess: (outcome) => this.handleStageGuess(outcome),
    });
    this.zipGame = new ZipGame({
      onFinish: (outcome) => this.handleStageFinish(outcome),
    });
    this.sudokuGame = new SudokuGame({
      onFinish: (outcome) => this.handleStageFinish(outcome),
    });
    this.avatarCropper = new AvatarCropper();

    this.cacheElements();
    this.bindEvents();
    this.applyTheme(this.getInitialTheme(), { persist: false });
    this.applySound(loadSound(), { persist: false });
    this.applyAppearance(this.appearance, { persist: false });
    document.body.dataset.screen = 'home';
    this.refreshProgress();
    this.updateProfileButton();
    this.musicReady = this.loadTracks();
    this.buildId = null;
    this.updateTimer = window.setInterval(() => this.checkForUpdates(), 45000);
    this.checkForUpdates();
    setUnauthorizedHandler(() => this.handleUnauthorized());
    this.sessionReady = this.loadAuthSession().then(() => this.resumeFromLink());
  }

  cacheElements() {
    const byId = (id) => document.getElementById(id);

    this.el = {
      screens: [...document.querySelectorAll('.screen')],
      themeButtons: [...document.querySelectorAll('[data-action="toggle-theme"]')],
      soundButtons: [...document.querySelectorAll('[data-action="toggle-sound"]')],
      settingsDialog: byId('settings-dialog'),
      fontColor: byId('font-color'),
      fontBold: byId('font-bold'),
      fontFamily: byId('font-family'),
      fontSize: byId('font-size'),
      fontSizeOutput: byId('font-size-output'),
      colorSwatches: [...document.querySelectorAll('[data-action="set-font-color"]')],
      profileButton: byId('profile-button'),
      profileButtonInitial: byId('profile-button-initial'),
      profileButtonImage: byId('profile-button-image'),
      profileDialog: byId('profile-dialog'),
      profileAvatar: byId('profile-avatar'),
      profileAvatarInitial: byId('profile-avatar-initial'),
      profileAvatarImage: byId('profile-avatar-image'),
      profileSource: byId('profile-source'),
      profileName: byId('profile-name'),
      profileEmail: byId('profile-email'),
      profilePhotoButton: byId('profile-photo-button'),
      profilePhotoInput: byId('profile-photo-input'),
      musicPlayer: byId('music-player'),
      musicTrackSelect: byId('music-track'),
      musicFileName: byId('music-file-name'),
      musicStatus: byId('music-status'),
      musicPreview: byId('music-preview-toggle'),
      homeProgress: byId('home-progress'),
      homeCodeCount: byId('home-code-count'),
      homeCodeChips: byId('home-code-chips'),
      passCta: document.querySelector('[data-pass-cta]'),
      passCtaCount: byId('pass-cta-count'),
      stageBooth: byId('stage-booth'),
      stageTitle: byId('stage-title'),
      stageCode: byId('stage-code'),
      stageCodeCount: byId('stage-code-count'),
      stageState: byId('stage-state'),
      stageAttempts: byId('stage-attempts'),
      stageGame: byId('stage-game'),
      board: byId('board'),
      boardScroll: byId('board-scroll'),
      keyboard: byId('keyboard'),
      zipStage: byId('zip-stage'),
      sudokuStage: byId('sudoku-stage'),
      scanner: byId('scanner'),
      scannerState: byId('scanner-state'),
      scannerPlaceholderText: document.querySelector('#scanner-placeholder p'),
      scannerRetry: byId('scanner-retry'),
      qrFile: byId('qr-file'),
      helpDialog: byId('help-dialog'),
      welcomeDialog: byId('welcome-dialog'),
      welcomeBooth: byId('welcome-booth'),
      welcomeStatus: byId('welcome-status'),
      welcomeStageName: byId('welcome-stage-name'),
      welcomeAttempts: byId('welcome-attempts'),
      welcomeCopy: byId('welcome-copy'),
      welcomeStart: byId('welcome-start'),
      welcomePass: byId('welcome-pass'),
      welcomeLeave: byId('welcome-leave'),
      resultDialog: byId('result-dialog'),
      resultMark: byId('result-mark'),
      resultKicker: byId('result-kicker'),
      resultTitle: byId('result-title'),
      resultText: byId('result-text'),
      resultCodeWrap: byId('result-code-wrap'),
      codeReveal: byId('code-reveal'),
      resultAnswerWrap: byId('result-answer-wrap'),
      resultAnswer: byId('result-answer'),
      resultPrimary: byId('result-primary'),
      resultSecondary: byId('result-secondary'),
      resultHome: byId('result-home'),
      codeDialog: byId('code-dialog'),
      codeForm: byId('code-form'),
      codeInput: byId('booth-code-input'),
      codeError: byId('code-error'),
      codeSubmit: byId('code-submit'),
      authDialog: byId('auth-dialog'),
      googleSwitch: byId('google-switch'),
      googleSwitchThumb: byId('google-switch-thumb'),
      authHint: byId('auth-hint'),
      authStatus: byId('auth-status'),
      authManualToggle: byId('auth-manual-toggle'),
      authManualForm: byId('auth-manual-form'),
      authTabs: [...document.querySelectorAll('[data-auth-mode]')],
      authNameField: byId('auth-name-field'),
      authName: byId('auth-name'),
      authEmail: byId('auth-email'),
      authPassword: byId('auth-password'),
      authConfirmField: byId('auth-confirm-field'),
      authConfirm: byId('auth-confirm'),
      authFormError: byId('auth-form-error'),
      authSubmit: byId('auth-submit'),
      profileLogout: byId('profile-logout'),
      leaveDialog: byId('leave-dialog'),
      leaveConfirm: byId('leave-confirm'),
      leaveCancel: byId('leave-cancel'),
      passTicket: byId('pass-ticket'),
      passCodes: byId('pass-codes'),
      passPlayer: byId('pass-player'),
      passSerial: byId('pass-serial'),
      passCount: byId('pass-count'),
      passQrWrap: byId('pass-qr-wrap'),
      passQr: byId('pass-qr'),
      passSentence: byId('pass-sentence'),
      passSentenceWords: byId('pass-sentence-words'),
      passSentenceForm: byId('pass-sentence-form'),
      passSentenceInput: byId('pass-sentence-input'),
      passSentenceError: byId('pass-sentence-error'),
      passSentenceSubmit: byId('pass-sentence-submit'),
      passSentenceStatus: byId('pass-sentence-status'),
      passEmpty: byId('pass-empty'),
      passActions: byId('pass-actions'),
      passNote: byId('pass-note'),
      toast: byId('toast'),
    };
  }

  bindEvents() {
    document.addEventListener('click', (event) => {
      const closeButton = event.target.closest('[data-close-modal]');
      if (closeButton) {
        closeButton.closest('dialog')?.close();
        return;
      }

      const actionButton = event.target.closest('[data-action]');
      if (actionButton) {
        this.handleAction(actionButton.dataset.action, actionButton);
      }
    });

    const lockedDialogs = [
      this.el.welcomeDialog,
      this.el.resultDialog,
      this.el.authDialog,
    ];

    for (const dialog of document.querySelectorAll('dialog')) {
      if (!lockedDialogs.includes(dialog)) {
        dialog.addEventListener('click', (event) => this.closeOnBackdropClick(dialog, event));
      }

      if (lockedDialogs.includes(dialog)) {
        dialog.addEventListener('cancel', (event) => event.preventDefault());
      }

      dialog.addEventListener('close', () => {
        if (this.currentScreen === 'scan' && this.scanner.running) {
          this.scanner.resumeScanning();
        }

        window.requestAnimationFrame(() => {
          if (!document.querySelector('dialog[open]')) {
            this.focusScreen();
          }
        });
      });
    }

    this.el.codeForm.addEventListener('submit', (event) => this.handleCodeSubmit(event));
    this.el.codeInput.addEventListener('input', () => this.handleCodeInput());
    this.el.authManualToggle.addEventListener('click', () => this.showManualAuth(true));
    this.el.authManualForm.addEventListener('submit', (event) =>
      this.handleManualAuthSubmit(event),
    );
    for (const tab of this.el.authTabs) {
      tab.addEventListener('click', () => this.setAuthMode(tab.dataset.authMode));
    }
    for (const input of [
      this.el.authName,
      this.el.authEmail,
      this.el.authPassword,
      this.el.authConfirm,
    ]) {
      input.addEventListener('input', () => {
        this.el.authFormError.textContent = '';
        input.removeAttribute('aria-invalid');
      });
    }
    this.el.profileLogout.addEventListener('click', () => this.handleLogout());
    this.el.profilePhotoButton.addEventListener('click', () =>
      this.el.profilePhotoInput.click(),
    );
    this.el.profilePhotoInput.addEventListener('change', () =>
      this.handleProfilePhotoChange(),
    );
    this.el.googleSwitch.addEventListener('pointerdown', (event) =>
      this.handleGooglePointerDown(event),
    );
    this.el.googleSwitch.addEventListener('pointermove', (event) =>
      this.handleGooglePointerMove(event),
    );
    this.el.googleSwitch.addEventListener('pointerup', (event) =>
      this.handleGooglePointerUp(event),
    );
    this.el.googleSwitch.addEventListener('pointercancel', () => this.resetGoogleSwitch());
    this.el.googleSwitch.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.activateGoogleLogin();
      }
    });
    this.el.qrFile.addEventListener('change', () => this.handleQrFile());
    this.el.passSentenceForm.addEventListener('submit', (event) =>
      this.handleSentenceSubmit(event),
    );
    this.el.passSentenceInput.addEventListener('input', () => {
      this.el.passSentenceError.textContent = '';
      this.el.passSentenceInput.removeAttribute('aria-invalid');
    });
    this.el.fontColor.addEventListener('input', () => this.applyFontColor(this.el.fontColor.value));
    this.el.fontBold.addEventListener('change', () =>
      this.applyFontBold(this.el.fontBold.checked),
    );
    this.el.fontFamily.addEventListener('change', () =>
      this.applyFontFamily(this.el.fontFamily.value),
    );
    this.el.fontSize.addEventListener('input', () =>
      this.applyFontSize(this.el.fontSize.value),
    );
    this.el.musicTrackSelect.addEventListener('change', () =>
      this.selectTrack(this.el.musicTrackSelect.value),
    );
    this.el.welcomeStart.addEventListener('click', () => this.startFromWelcome());
    this.el.welcomePass.addEventListener('click', () => {
      this.el.welcomeDialog.close();
      this.openPass(true);
    });
    this.el.welcomeLeave.addEventListener('click', () => {
      this.el.welcomeDialog.close();
      this.leaveStageNow();
    });
    this.el.resultPrimary.addEventListener('click', () => this.handleResultPrimary());
    this.el.resultSecondary.addEventListener('click', () => this.openPass(true));
    this.el.resultHome.addEventListener('click', () => this.goHome(true));
    this.el.leaveConfirm.addEventListener('click', () => {
      this.el.leaveDialog.close();
      this.leaveStageNow();
    });
    this.el.leaveCancel.addEventListener('click', () => {
      this.el.leaveDialog.close();
      this.focusScreen();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.currentScreen === 'stage' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        this.requestLeaveStage();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this.checkForUpdates();
      }
    });

    window.addEventListener('resize', () => {
      if (this.el.authDialog?.open) {
        this.updateGoogleSwitchBounds();
      }
    });

    window.addEventListener('pagehide', () => {
      this.scanner.stop();
      window.clearInterval(this.updateTimer);
    });
  }

  getInitialTheme() {
    const value = document.documentElement.dataset.theme;
    if (value === 'light' || value === 'dark') {
      return value;
    }

    return loadTheme() ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }

  async checkForUpdates() {
    if (document.hidden) {
      return;
    }

    try {
      const response = await fetch('/api/build', {
        cache: 'no-store',
        credentials: 'same-origin',
      });

      if (!response.ok) {
        return;
      }

      const payload = await response.json();
      const build = String(payload.build ?? '');

      if (!build) {
        return;
      }

      if (!this.buildId) {
        this.buildId = build;
        return;
      }

      if (build === this.buildId) {
        return;
      }

      if (this.currentScreen === 'stage' || document.querySelector('dialog[open]')) {
        return;
      }

      this.buildId = build;
      window.location.reload();
    } catch {
      // A failed update check should never interrupt the hunt.
    }
  }

  applyTheme(theme, { persist = true } = {}) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;

    if (persist) {
      saveTheme(next);
    }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.content = next === 'dark' ? '#0b0b0b' : '#f5f5f1';
    }

    for (const button of this.el.themeButtons) {
      const isSwitch = button.getAttribute('role') === 'switch';
      button.setAttribute(isSwitch ? 'aria-checked' : 'aria-pressed', String(next === 'dark'));
      button.setAttribute(
        'aria-label',
        isSwitch
          ? 'Dark mode'
          : next === 'dark'
            ? 'Switch to light mode'
            : 'Switch to dark mode',
      );
    }

    if (this.el.fontColor && !this.appearance?.color) {
      this.el.fontColor.value = this.getThemeTextColor();
    }
  }

  applySound(enabled, { persist = true } = {}) {
    document.documentElement.dataset.sound = enabled ? 'on' : 'off';
    this.music.enabled = enabled;

    if (persist) {
      saveSound(enabled);
    }

    for (const button of this.el.soundButtons) {
      button.setAttribute('aria-pressed', String(enabled));
      button.setAttribute('aria-label', enabled ? 'Turn music off' : 'Turn music on');
      button.title = `Music: ${this.music.trackName}`;
    }

    this.updateMusicPlayerState();
  }

  applyAppearance(appearance, { persist = true } = {}) {
    const next = normalizeAppearance(appearance);
    this.appearance = next;
    this.applyFontColor(next.color, { persist: false });
    this.applyFontBold(next.bold, { persist: false });
    this.applyFontFamily(next.family, { persist: false });
    this.applyFontSize(next.size, { persist: false });

    if (persist) {
      saveAppearance(next);
    }
  }

  applyFontColor(color, { persist = true } = {}) {
    const safe = /^#[0-9a-f]{6}$/i.test(String(color ?? ''))
      ? String(color).toLowerCase()
      : '';
    const root = document.documentElement;

    if (safe) {
      root.dataset.fontColor = 'custom';
      root.style.setProperty('--custom-text', safe);
      root.style.setProperty('--vinyl-label-ink', contrastInk(safe));
    } else {
      delete root.dataset.fontColor;
      root.style.removeProperty('--custom-text');
      root.style.removeProperty('--vinyl-label-ink');
    }

    this.appearance.color = safe;

    if (this.el.fontColor) {
      this.el.fontColor.value = safe || this.getThemeTextColor();
    }

    for (const swatch of this.el.colorSwatches) {
      swatch.setAttribute(
        'aria-pressed',
        String(Boolean(safe) && swatch.dataset.color?.toLowerCase() === safe),
      );
    }

    if (persist) {
      this.persistAppearance();
    }
  }

  applyFontBold(enabled, { persist = true } = {}) {
    const next = Boolean(enabled);
    document.documentElement.dataset.fontBold = next ? 'on' : 'off';
    this.appearance.bold = next;

    if (this.el.fontBold) {
      this.el.fontBold.checked = next;
    }

    if (persist) {
      this.persistAppearance();
    }
  }

  applyFontFamily(family, { persist = true } = {}) {
    const allowed = ['default', 'serif', 'mono', 'rounded', 'condensed'];
    const next = allowed.includes(family) ? family : 'default';
    document.documentElement.dataset.fontFamily = next;
    this.appearance.family = next;

    if (this.el.fontFamily) {
      this.el.fontFamily.value = next;
    }

    if (persist) {
      this.persistAppearance();
    }
  }

  applyFontSize(size, { persist = true } = {}) {
    const numeric = Number(size);
    const next = Number.isFinite(numeric)
      ? Math.min(125, Math.max(85, Math.round(numeric / 5) * 5))
      : 100;
    document.documentElement.style.setProperty('--text-scale', String(next / 100));
    document.documentElement.dataset.fontSize = String(next);
    this.appearance.size = next;

    if (this.el.fontSize) {
      this.el.fontSize.value = String(next);
    }

    if (this.el.fontSizeOutput) {
      this.el.fontSizeOutput.textContent = `${next}%`;
    }

    if (persist) {
      this.persistAppearance();
    }
  }

  persistAppearance() {
    saveAppearance(this.appearance);
  }

  getThemeTextColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--fg').trim() || '#0b0b0b';
  }

  syncSettings() {
    if (!this.el.settingsDialog) {
      return;
    }

    this.el.fontColor.value = this.appearance.color || this.getThemeTextColor();
    this.el.fontBold.checked = this.appearance.bold;
    this.el.fontFamily.value = this.appearance.family;
    this.el.fontSize.value = String(this.appearance.size);
    this.el.fontSizeOutput.textContent = `${this.appearance.size}%`;

    for (const swatch of this.el.colorSwatches) {
      swatch.setAttribute(
        'aria-pressed',
        String(
          Boolean(this.appearance.color) &&
            swatch.dataset.color?.toLowerCase() === this.appearance.color,
        ),
      );
    }

    this.updateMusicUI();
    this.updateMusicPlayerState();
  }

  openSettings() {
    this.syncSettings();
    this.openDialog(this.el.settingsDialog);
  }

  updateProfileButton() {
    if (!this.el.profileButton) {
      return;
    }

    this.el.profileButton.hidden = !this.authenticated || !this.player;

    if (!this.player || !this.authenticated) {
      return;
    }

    this.el.profileButton.setAttribute(
      'aria-label',
      `Open profile for ${this.player.name}`,
    );
    this.renderAvatar(
      this.el.profileButtonImage,
      this.el.profileButtonInitial,
      this.player,
    );
  }

  renderAvatar(image, initial, player) {
    if (!image || !initial) {
      return;
    }

    const firstCharacter = Array.from(String(player?.name ?? '').trim())[0];
    initial.textContent = firstCharacter ? firstCharacter.toUpperCase() : 'P';
    image.hidden = true;
    image.removeAttribute('src');

    if (!player?.picture) {
      return;
    }

    const picture = player.picture;
    image.onerror = () => {
      if (image.getAttribute('src') === picture) {
        image.hidden = true;
        image.removeAttribute('src');
      }
    };
    image.src = picture;
    image.hidden = false;
  }

  syncProfileDialog() {
    if (!this.player) {
      return;
    }

    this.el.profileName.textContent = this.player.name;
    this.el.profileEmail.textContent =
      this.player.email ||
      (this.player.source === 'google' ? 'No email available' : 'No email available');
    this.el.profileSource.textContent =
      this.player.source === 'google'
        ? 'Google account'
        : this.player.source === 'manual'
          ? 'Email account'
          : 'Guest profile';
    this.renderAvatar(
      this.el.profileAvatarImage,
      this.el.profileAvatarInitial,
      this.player,
    );
  }

  openProfileDialog() {
    if (!this.authenticated || !this.player) {
      return;
    }

    this.syncProfileDialog();
    this.openDialog(this.el.profileDialog);
  }

  async handleProfilePhotoChange() {
    const file = this.el.profilePhotoInput.files?.[0];
    this.el.profilePhotoInput.value = '';

    if (!file) {
      return;
    }

    if (this.el.profileDialog.open) {
      this.el.profileDialog.close();
    }

    try {
      await this.avatarCropper.open(file, {
        onSave: async (dataUrl) => {
          try {
            const payload = await updateProfilePhoto(dataUrl);
            this.player = updatePlayerPicture(this.player, payload.user.picture);
            this.updateProfileButton();
            this.syncProfileDialog();
            this.showToast('Profile picture updated');
            window.requestAnimationFrame(() => this.openProfileDialog());
          } catch (error) {
            if (error.status === 401) {
              this.handleUnauthorized();
              return;
            }

            this.showToast(error.message || 'The profile picture could not be saved.');
            window.requestAnimationFrame(() => this.openProfileDialog());
          }
        },
        onCancel: () => {
          window.requestAnimationFrame(() => this.openProfileDialog());
        },
      });
    } catch (error) {
      this.showToast(error.message || 'That image could not be opened.');
      this.openProfileDialog();
    }
  }

  async loadTracks() {
    let tracks = [];
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch('/api/music', {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        signal: controller.signal,
      });

      if (response.ok) {
        const payload = await response.json();
        if (Array.isArray(payload.tracks)) {
          tracks = payload.tracks.filter(
            (track) =>
              track &&
              typeof track.id === 'string' &&
              typeof track.name === 'string' &&
              typeof track.url === 'string',
          );
        }
      }
    } catch {
      // The built-in track keeps working if the track list cannot be loaded.
    } finally {
      window.clearTimeout(timer);
    }

    if (!tracks.length) {
      tracks = [{ ...BUILT_IN_TRACK }];
    }

    this.tracks = tracks;
    const saved = loadMusicTrack();
    const selected =
      tracks.find((track) => track.id === saved) ||
      tracks.find((track) => track.default) ||
      tracks.find((track) => track.name === BUILT_IN_TRACK.name) ||
      tracks[0];

    if (!selected) {
      return;
    }

    this.selectedTrackId = selected.id;
    this.music.setTrack(
      { id: selected.id, url: selected.url, name: selected.name },
      { play: false },
    );
    this.renderTrackOptions();
    this.updateMusicUI();
    this.updateMusicPlayerState();
  }

  renderTrackOptions() {
    if (!this.el.musicTrackSelect) {
      return;
    }

    const options = document.createDocumentFragment();

    for (const track of this.tracks) {
      const option = document.createElement('option');
      option.value = track.id;
      option.textContent = track.default ? `${track.name} (default)` : track.name;
      options.append(option);
    }

    this.el.musicTrackSelect.replaceChildren(options);
    this.el.musicTrackSelect.value = this.selectedTrackId || '';
  }

  selectTrack(trackId) {
    const track = this.tracks.find((candidate) => candidate.id === trackId);

    if (!track) {
      return;
    }

    const shouldPlay =
      this.music.isPlaying || document.documentElement.dataset.sound !== 'off';
    this.selectedTrackId = track.id;
    saveMusicTrack(track.id);
    this.music
      .setTrack({ id: track.id, url: track.url, name: track.name }, { play: shouldPlay })
      .catch(() => this.updateMusicPlayerState());
    this.updateMusicUI();
    this.updateMusicPlayerState();
    this.showToast(`Track: ${track.name}`);
  }

  updateMusicUI() {
    const name = this.music.trackName;

    if (this.el.musicFileName) {
      this.el.musicFileName.textContent = name;
    }

    if (this.el.musicTrackSelect && this.selectedTrackId) {
      this.el.musicTrackSelect.value = this.selectedTrackId;
    }

    for (const button of this.el.soundButtons) {
      button.title = `Music: ${name}`;
    }
  }

  updateMusicPlayerState() {
    if (!this.el.musicPlayer) {
      return;
    }

    const enabled = document.documentElement.dataset.sound !== 'off';
    const playing = this.music.isPlaying;
    this.el.musicPlayer.dataset.playing = String(playing);

    if (this.el.musicStatus) {
      this.el.musicStatus.textContent = !enabled ? 'MUSIC OFF' : playing ? 'PLAYING' : 'PAUSED';
    }

    if (this.el.musicPreview) {
      this.el.musicPreview.setAttribute('aria-pressed', String(playing));
      this.el.musicPreview.setAttribute('aria-label', playing ? 'Pause music' : 'Play music');
    }
  }

  toggleMusicPreview() {
    if (document.documentElement.dataset.sound === 'off') {
      this.applySound(true);
      this.startMusic();
      this.showToast('Music on');
      return;
    }

    if (this.music.isPlaying) {
      this.music.stop();
      this.showToast('Music paused');
    } else {
      this.startMusic();
      this.showToast('Music playing');
    }

    this.updateMusicPlayerState();
  }

  handleAction(action, button) {
    switch (action) {
      case 'play':
      case 'scan':
        this.requestScanFlow();
        break;
      case 'go-home':
        this.goHome();
        break;
      case 'open-help':
        if (this.currentScreen === 'stage' && this.stageGame.isRevealing) {
          return;
        }
        this.openDialog(this.el.helpDialog);
        break;
      case 'open-pass':
        this.openPass();
        break;
      case 'toggle-theme':
        this.applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
        break;
      case 'toggle-sound':
        this.toggleSound();
        break;
      case 'open-settings':
        this.openSettings();
        break;
      case 'open-profile':
        this.openProfileDialog();
        break;
      case 'set-font-color':
        this.applyFontColor(button?.dataset.color || '');
        break;
      case 'reset-font-color':
        this.applyFontColor('');
        break;
      case 'toggle-music-preview':
        this.toggleMusicPreview();
        break;
      case 'leave-stage':
        this.requestLeaveStage();
        break;
      case 'scan-image':
        this.el.qrFile.click();
        break;
      case 'enter-code':
        this.openCodeDialog();
        break;
      case 'retry-camera':
        this.startScanner();
        break;
      case 'copy-code':
        this.copyText(this.currentCode, 'Pass Word copied', button);
        break;
      case 'print-pass':
        window.print();
        break;
      default:
        break;
    }

    if (button && action !== 'toggle-sound') {
      button.blur();
    }
  }

  async loadAuthSession() {
    try {
      const payload = await fetchSession();

      if (payload?.authenticated && payload.user) {
        await this.applyAccount(payload.user, payload.progress);
      } else {
        this.authenticated = false;
        if (this.player) {
          this.player = ensurePassPhrase(this.player);
        }
      }
    } catch {
      this.authenticated = false;
      if (this.player) {
        this.player = ensurePassPhrase(this.player);
      }
    }

    this.updateProfileButton();
    this.refreshProgress();
  }

  async applyAccount(user, progress) {
    const localWords =
      Array.isArray(this.player?.passPhrase) && this.player.passPhrase.length === 5
        ? this.player.passPhrase
        : null;
    const serverWords =
      Array.isArray(user?.passPhrase) && user.passPhrase.length === 5
        ? user.passPhrase
        : null;
    this.player = createPlayerFromAccount(user, serverWords || localWords);
    this.authenticated = true;

    if (!serverWords) {
      await savePassPhrase(this.player.passPhrase).catch(() => null);
    }

    if (progress?.stages && typeof progress.stages === 'object') {
      this.progress.stages = {
        ...progress.stages,
        ...this.progress.stages,
      };
      saveProgress(this.progress);
    }

    this.updateProfileButton();
    this.refreshProgress();
  }

  handleUnauthorized() {
    this.authenticated = false;
    this.updateProfileButton();

    if (this.el.authDialog.open) {
      return;
    }

    this.openAuthDialog({
      intent: this.currentScreen === 'stage' ? 'resume' : 'home',
    });
  }

  resumeFromLink() {
    const stage = parseStageFromLocation();
    if (!stage) {
      return;
    }

    clearStageFromLocation();

    if (!this.authenticated) {
      this.pendingStage = stage;
      return;
    }

    this.openStage(stage);
  }

  requestScanFlow() {
    if (!this.authenticated || !this.player) {
      this.openAuthDialog({ intent: 'scan' });
      return;
    }

    this.startScanFlow();
  }

  openAuthDialog({ intent = 'home' } = {}) {
    if (this.el.authDialog.open) {
      if (this.pendingStage) {
        this.authIntent = 'stage';
      }
      return;
    }

    this.authIntent = this.pendingStage ? 'stage' : intent;
    this.authReady = false;
    this.authBusy = false;
    this.authUnavailable = '';
    this.resetGoogleSwitch();
    this.el.googleSwitch.classList.remove('is-busy');
    this.el.googleSwitch.setAttribute('aria-disabled', 'true');
    this.el.authManualToggle.disabled = false;
    this.el.authManualForm.hidden = true;
    this.el.authManualToggle.hidden = false;
    this.manualFormOpen = false;
    this.setAuthMode('login');
    this.clearAuthForm();
    this.setAuthHint('Checking Google sign-in…');
    this.setAuthStatus('');
    this.openDialog(this.el.authDialog);

    window.requestAnimationFrame(() => {
      this.updateGoogleSwitchBounds();
      this.el.googleSwitch.focus({ preventScroll: true });
    });

    prepareGoogleAuth().then((result) => {
      if (!this.el.authDialog.open) {
        return;
      }

      this.authReady = Boolean(result.ready);
      this.authUnavailable = result.message || '';
      this.el.googleSwitch.setAttribute('aria-disabled', String(!this.authReady));

      if (this.authReady) {
        this.setAuthHint('Drag the Google button to sign in.');
        this.setAuthStatus('');
        this.updateGoogleSwitchBounds();
        return;
      }

      this.setAuthHint(
        result.reason === 'not-configured'
          ? 'Google sign-in is not configured yet.'
          : result.message || 'Google sign-in is unavailable.',
      );
      this.setAuthStatus(
        result.reason === 'not-configured'
          ? 'Use email & password to continue.'
          : 'Use email & password, or try Google again later.',
        result.reason === 'not-configured' ? '' : 'error',
      );
      this.showManualAuth(true);
    });
  }

  setAuthHint(text) {
    if (this.el.authHint) {
      this.el.authHint.textContent = text;
    }
  }

  setAuthStatus(text, state = '') {
    if (!this.el.authStatus) {
      return;
    }

    this.el.authStatus.textContent = text;
    this.el.authStatus.classList.toggle('is-error', state === 'error');
    this.el.authStatus.classList.toggle('is-success', state === 'success');
  }

  clearAuthForm() {
    this.el.authName.value = '';
    this.el.authEmail.value = '';
    this.el.authPassword.value = '';
    this.el.authConfirm.value = '';
    this.el.authFormError.textContent = '';

    for (const input of [
      this.el.authName,
      this.el.authEmail,
      this.el.authPassword,
      this.el.authConfirm,
    ]) {
      input.removeAttribute('aria-invalid');
    }

    this.setAuthFormBusy(false);
  }

  setAuthMode(mode) {
    this.authMode = mode === 'register' ? 'register' : 'login';

    for (const tab of this.el.authTabs) {
      const active = tab.dataset.authMode === this.authMode;
      tab.setAttribute('aria-selected', String(active));
      tab.classList.toggle('is-active', active);
    }

    this.el.authNameField.hidden = this.authMode !== 'register';
    this.el.authConfirmField.hidden = this.authMode !== 'register';
    this.el.authPassword.autocomplete =
      this.authMode === 'register' ? 'new-password' : 'current-password';
    this.el.authFormError.textContent = '';
    this.setAuthFormBusy(false);
  }

  showManualAuth(show) {
    this.manualFormOpen = Boolean(show);
    this.el.authManualForm.hidden = !show;
    this.el.authManualToggle.hidden = Boolean(show);

    if (show) {
      if (!this.authBusy) {
        this.setAuthMode(this.authMode);
      }

      window.requestAnimationFrame(() => {
        this.el.authEmail.focus({ preventScroll: true });
        this.el.authManualForm.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  setAuthFormBusy(busy) {
    this.el.authSubmit.disabled = busy;
    this.el.authManualToggle.disabled = busy;

    for (const tab of this.el.authTabs) {
      tab.disabled = busy;
    }

    this.el.authSubmit.textContent = busy
      ? 'Please wait…'
      : this.authMode === 'register'
        ? 'Create account'
        : 'Log in';
  }

  async handleManualAuthSubmit(event) {
    event.preventDefault();

    if (this.authBusy) {
      return;
    }

    const name = this.el.authName.value.trim();
    const email = this.el.authEmail.value.trim();
    const password = this.el.authPassword.value;
    const confirm = this.el.authConfirm.value;
    let error = '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      error = 'Enter a valid email address.';
    } else if (this.authMode === 'register' && (name.length < 2 || name.length > 24)) {
      error = 'Use a display name between 2 and 24 characters.';
    } else if (
      this.authMode === 'register' &&
      (password.length < 10 || !/[a-z]/i.test(password) || !/[0-9]/.test(password))
    ) {
      error = 'Use at least 10 characters with one letter and one number.';
    } else if (this.authMode === 'register' && password !== confirm) {
      error = 'The passwords do not match.';
    } else if (this.authMode === 'login' && !password) {
      error = 'Enter your password.';
    }

    if (error) {
      this.el.authFormError.textContent = error;
      this.el.authEmail.focus({ preventScroll: true });
      return;
    }

    this.authBusy = true;
    this.setAuthFormBusy(true);
    this.el.authFormError.textContent = '';

    try {
      const payload =
        this.authMode === 'register'
          ? await registerManual({ name, email, password })
          : await loginManual({ email, password });
      await this.completeAuthentication(payload);
    } catch (requestError) {
      this.authBusy = false;
      this.setAuthFormBusy(false);
      this.el.authFormError.textContent =
        requestError.message || 'Sign-in could not be completed.';
    }
  }

  async completeAuthentication(payload) {
    if (!payload?.user) {
      throw new Error('The account response was incomplete.');
    }

    await this.applyAccount(payload.user, payload.progress);
    this.authBusy = false;
    this.setAuthFormBusy(false);
    this.el.googleSwitch.classList.remove('is-busy');

    if (this.el.authDialog.open) {
      this.el.authDialog.close();
    }

    const intent = this.authIntent;
    this.authIntent = 'home';
    this.showToast(`Signed in as ${this.player.name}`);

    if (this.pendingStage) {
      const stage = this.pendingStage;
      this.pendingStage = null;
      this.openStage(stage);
      return;
    }

    if (intent === 'resume' && this.currentScreen === 'stage' && this.activeStage) {
      this.focusScreen();
      return;
    }

    if (intent === 'scan') {
      this.startScanFlow();
    }
  }

  async handleLogout() {
    if (this.authBusy) {
      return;
    }

    try {
      await logoutSession();
    } catch {
      // Clear the local session even if the server is temporarily unreachable.
    }

    this.authenticated = false;
    this.player = null;
    this.progress = { stages: {}, verified: false };
    clearPlayer();
    clearProgress();
    this.updateProfileButton();
    this.refreshProgress();

    if (this.el.profileDialog.open) {
      this.el.profileDialog.close();
    }

    this.authIntent = 'home';
    this.pendingStage = null;
    this.openAuthDialog({ intent: 'home' });
    this.showToast('Signed out');
  }

  updateGoogleSwitchBounds() {
    if (!this.el.googleSwitch || !this.el.googleSwitchThumb) {
      return 0;
    }

    const max = Math.max(
      0,
      this.el.googleSwitch.clientWidth - this.el.googleSwitchThumb.offsetWidth - 10,
    );
    this.el.googleSwitch.style.setProperty('--switch-max', `${max}px`);
    return max;
  }

  resetGoogleSwitch() {
    this.googleDrag = null;

    if (!this.el.googleSwitch) {
      return;
    }

    delete this.el.googleSwitch.dataset.dragging;
    this.el.googleSwitch.style.setProperty('--switch-x', '0px');
    this.el.googleSwitch.setAttribute('aria-checked', 'false');
  }

  handleGooglePointerDown(event) {
    if (this.authBusy || !this.authReady || event.button > 0) {
      return;
    }

    event.preventDefault();
    this.updateGoogleSwitchBounds();
    const max = Number.parseFloat(
      getComputedStyle(this.el.googleSwitch).getPropertyValue('--switch-max'),
    );
    this.googleDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      currentX: 0,
      max: Number.isFinite(max) ? max : 0,
      moved: false,
    };
    this.el.googleSwitch.dataset.dragging = 'true';
    this.el.googleSwitch.focus({ preventScroll: true });

    try {
      this.el.googleSwitch.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a convenience; dragging still works without it.
    }
  }

  handleGooglePointerMove(event) {
    const drag = this.googleDrag;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    const delta = Math.max(0, Math.min(drag.max, event.clientX - drag.startX));
    drag.currentX = delta;
    drag.moved = drag.moved || Math.abs(event.clientX - drag.startX) > 4;
    this.el.googleSwitch.style.setProperty('--switch-x', `${delta}px`);
  }

  handleGooglePointerUp(event) {
    const drag = this.googleDrag;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    this.googleDrag = null;
    delete this.el.googleSwitch.dataset.dragging;

    try {
      this.el.googleSwitch.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already be released.
    }

    const activated = !drag.moved || (drag.max > 0 && drag.currentX / drag.max >= 0.55);

    if (activated) {
      this.activateGoogleLogin();
    } else {
      this.resetGoogleSwitch();
    }
  }

  async activateGoogleLogin() {
    if (this.authBusy) {
      return;
    }

    if (!this.authReady) {
      this.setAuthStatus(
        this.authUnavailable || 'Google sign-in is not ready yet. Try again.',
        'error',
      );
      this.resetGoogleSwitch();
      return;
    }

    this.authBusy = true;
    this.el.authManualToggle.disabled = true;
    this.el.googleSwitch.setAttribute('aria-checked', 'true');
    this.el.googleSwitch.setAttribute('aria-disabled', 'true');
    this.el.googleSwitch.classList.add('is-busy');
    this.setAuthHint('Waiting for Google…');
    this.setAuthStatus('Opening Google sign-in…');

    let accessToken = '';

    try {
      accessToken = await startGoogleLogin();
      const payload = await loginGoogle(accessToken);
      await this.completeAuthentication(payload);
    } catch (error) {
      this.authBusy = false;
      this.el.authManualToggle.disabled = false;
      this.el.googleSwitch.classList.remove('is-busy');
      this.el.googleSwitch.setAttribute('aria-disabled', String(!this.authReady));
      this.setAuthHint('Drag the Google button to try again.');
      this.setAuthStatus(error.message || 'Google sign-in failed. Try again.', 'error');
      this.resetGoogleSwitch();
    } finally {
      if (accessToken) {
        revokeGoogleToken(accessToken);
      }
    }
  }

  ensurePlayer() {
    if (!this.authenticated || !this.player) {
      this.openAuthDialog({
        intent: this.currentScreen === 'stage' ? 'resume' : 'home',
      });
      return null;
    }

    this.player = ensurePassPhrase(this.player);
    return this.player;
  }

  startScanFlow() {
    if (!this.ensurePlayer()) {
      return;
    }

    this.startMusic();
    this.navigate('scan');
  }

  startMusic() {
    if (document.documentElement.dataset.sound === 'off') {
      return;
    }

    this.music
      .start()
      .then(() => this.updateMusicPlayerState())
      .catch(() => {
        // Browsers can refuse audio until a later gesture. The toggle remains available.
        this.updateMusicPlayerState();
      });
  }

  toggleSound() {
    const enabled = document.documentElement.dataset.sound === 'off';
    this.applySound(enabled);

    if (enabled) {
      this.startMusic();
      this.showToast('Music on');
    } else {
      this.music.stop();
      this.showToast('Music off');
    }
  }

  navigate(screenName, { focus = true } = {}) {
    if (this.currentScreen === 'scan' && screenName !== 'scan') {
      this.stopScanner();
    }

    if (this.currentScreen === 'stage' && screenName !== 'stage') {
      this.deactivateStageGames();
    }

    for (const screen of this.el.screens) {
      screen.hidden = screen.dataset.screen !== screenName;
    }

    this.currentScreen = screenName;
    document.body.dataset.screen = screenName;

    if (screenName === 'home' || screenName === 'scan') {
      this.checkForUpdates();
    }

    if (screenName === 'scan') {
      window.requestAnimationFrame(() => this.startScanner());
    } else if (screenName === 'pass') {
      this.renderPass();
    }

    if (focus) {
      window.requestAnimationFrame(() => this.focusScreen());
    }
  }

  focusScreen() {
    if (this.currentScreen === 'stage') {
      if (this.activeStage?.game === 'zip') {
        this.zipGame.focus();
      } else if (this.activeStage?.game === 'sudoku') {
        this.sudokuGame.focus();
      } else {
        this.stageGame.focus();
      }
      return;
    }

    const screen = this.el.screens.find(
      (candidate) => candidate.dataset.screen === this.currentScreen,
    );
    screen?.focus({ preventScroll: true });
  }

  goHome(force = false) {
    if (!force && this.currentScreen === 'stage' && this.isStagePlaying()) {
      this.openDialog(this.el.leaveDialog);
      return;
    }

    this.leaveStageNow();
  }

  leaveStageNow() {
    this.abandonActiveAttempt();
    this.closeAllDialogs();
    this.deactivateStageGames();
    this.activeStage = null;
    this.navigate('home');
    this.refreshProgress();
  }

  isStagePlaying() {
    if (!this.activeStage) {
      return false;
    }

    if (this.activeStage.game === 'zip') {
      return this.zipGame.isPlaying;
    }

    if (this.activeStage.game === 'sudoku') {
      return this.sudokuGame.isPlaying;
    }

    return this.stageGame.game?.status === GAME_STATUS.PLAYING;
  }

  isStageRevealing() {
    if (this.activeStage?.game === 'zip' || this.activeStage?.game === 'sudoku') {
      return false;
    }

    return this.stageGame.isRevealing;
  }

  deactivateStageGames() {
    this.stageGame.deactivate();
    this.zipGame.deactivate();
    this.sudokuGame.deactivate();
  }

  abandonActiveAttempt() {
    if (this.activeStage && this.player && this.isStagePlaying()) {
      recordStageAbandon(this.player, this.activeStage);
    }
  }

  requestLeaveStage() {
    if (this.isStageRevealing()) {
      this.showToast('Wait for the guess to finish');
      return;
    }

    if (this.isStagePlaying()) {
      this.openDialog(this.el.leaveDialog);
      return;
    }

    this.leaveStageNow();
  }

  openStage(stage) {
    if (stage.id === 'DEMO' || stage.booth === 'DEMO') {
      this.showToast('Demo mode is disabled.');
      return;
    }

    this.closeAllDialogs();
    this.stopScanner();

    if (!this.ensurePlayer()) {
      return;
    }

    const game = normalizeStageGame(stage.game);
    stage.game = game;

    if (stage.random) {
      if (game === 'zip') {
        const challenge = pickZipChallenge(stage.letters, stage.booth);
        stage.word = challenge.word;
        stage.category = challenge.category;
      } else if (game === 'wordle') {
        stage.word = pickRandomWordle(stage.booth);
      }
    }

    this.activeStage = stage;
    this.stageGame.deactivate();
    this.zipGame.deactivate();
    this.sudokuGame.deactivate();
    this.setChallengeView(game);

    if (game === 'zip') {
      this.zipGame.start(stage);
    } else if (game === 'sudoku') {
      this.sudokuGame.start();
    } else {
      this.stageGame.start(stage.word);
    }

    this.el.stageBooth.textContent = `BOOTH ${stage.booth}`;
    this.el.stageTitle.textContent = stage.title;
    this.refreshStageMeta();
    this.navigate('stage', { focus: false });
    this.showWelcome(stage);
  }

  setChallengeView(game) {
    const isZip = game === 'zip';
    const isSudoku = game === 'sudoku';
    this.el.boardScroll.hidden = isZip || isSudoku;
    this.el.keyboard.hidden = isZip || isSudoku;
    this.el.zipStage.hidden = !isZip;
    this.el.sudokuStage.hidden = !isSudoku;
    this.el.stageAttempts.textContent = isSudoku ? 'EASY' : isZip ? 'ONE PATH' : 'ENDLESS';
  }

  showWelcome(stage) {
    const record = this.progress.stages[stage.id];
    const cleared = typeof record?.code === 'string' && record.code.length > 0;
    const isZip = stage.game === 'zip';
    const isSudoku = stage.game === 'sudoku';
    const fresh = stage.random !== false;

    this.el.welcomeBooth.textContent = `BOOTH ${stage.booth}`;
    this.el.welcomeStatus.textContent = cleared ? 'ALREADY CLEARED' : 'CHECKED IN';
    this.el.welcomeStatus.classList.toggle('chip--ghost', !cleared);
    this.el.welcomeStageName.textContent = stage.title;
    this.el.welcomeAttempts.textContent = isSudoku
      ? 'Easy · 3×3 grid'
      : isZip
        ? 'One path'
        : 'Endless tries';
    this.el.welcomeCopy.textContent = cleared
      ? 'You have already cleared this booth. Replay it for fun, or take your Pass Word to the final gate.'
      : isSudoku
        ? `You’re checked in. ${fresh ? 'A fresh grid every run. ' : ''}Fill every row, column, and 3×3 box with 1–9. Wrong placements turn red, so you can correct them without losing the run.`
        : isZip
          ? `You’re checked in. ${fresh ? 'A fresh word every run. ' : ''}Start at the green letter, fill every cell, and make the checkpoint letters spell an English word. Use Hint if you get stuck.`
          : `You’re checked in. ${fresh ? 'A fresh word every run. ' : ''}Keep guessing until you find the five-letter word. There is no guess limit.`;
    this.el.welcomeStart.textContent = cleared
      ? 'Replay booth'
      : isSudoku
        ? 'Start the grid'
        : isZip
          ? 'Start the zip'
          : 'Start the word';
    this.el.welcomePass.hidden = !cleared;
    this.openDialog(this.el.welcomeDialog);
  }

  startFromWelcome() {
    this.el.welcomeDialog.close();
    this.startMusic();

    if (this.activeStage && this.player) {
      recordStageStart(this.player, this.activeStage);
    }

    if (this.activeStage?.game === 'zip') {
      this.zipGame.focus();
    } else if (this.activeStage?.game === 'sudoku') {
      this.sudokuGame.focus();
    } else {
      this.stageGame.focus();
    }
  }

  startScanner() {
    if (this.currentScreen !== 'scan') {
      return;
    }

    this.updateScannerState({ status: 'starting', message: 'Starting camera…' });
    this.scanner.start();
  }

  stopScanner() {
    this.scanner.stop();
    this.updateScannerState({ status: 'idle', message: 'Camera off' });
  }

  updateScannerState({ status, message }) {
    this.el.scanner.dataset.scannerState = status;
    this.el.scannerState.textContent = message;
    this.el.scannerRetry.hidden = status !== 'error';

    if (status === 'error') {
      this.el.scannerPlaceholderText.textContent = 'Camera unavailable';
    } else if (status === 'idle' || status === 'starting') {
      this.el.scannerPlaceholderText.textContent = 'Camera preview';
    }
  }

  handleScanValue(raw, source) {
    if (document.querySelector('dialog[open]')) {
      return false;
    }

    if (source === 'file' && this.currentScreen !== 'scan') {
      return false;
    }

    const stage = parseStageInput(raw);

    if (!stage) {
      if (source === 'camera') {
        this.scanner.resumeScanning();
        this.setScannerStatus('Not a Pass Hunt booth. Keep scanning.');
      }
      this.showToast('That QR is not a Pass Hunt booth');
      return false;
    }

    this.scanner.stop();
    this.startMusic();
    this.openStage(stage);
    return true;
  }

  setScannerStatus(message) {
    this.el.scanner.dataset.scannerState = 'scanning';
    this.el.scannerState.textContent = message;
    this.el.scannerRetry.hidden = true;
  }

  async handleQrFile() {
    const file = this.el.qrFile.files?.[0];
    this.el.qrFile.value = '';

    if (!file) {
      return;
    }

    this.setScannerStatus('Reading QR image…');

    try {
      const payload = await this.scanner.scanFile(file);
      const accepted = this.handleScanValue(payload, 'file');

      if (accepted || this.currentScreen !== 'scan') {
        return;
      }

      if (this.scanner.running) {
        this.scanner.resumeScanning();
      } else {
        this.updateScannerState({
          status: 'error',
          message: 'That image did not contain a Pass Hunt booth.',
        });
      }
    } catch (error) {
      const message = error.message || 'That image could not be read';
      this.showToast(message);

      if (this.scanner.running) {
        this.scanner.resumeScanning();
      } else if (this.currentScreen === 'scan') {
        this.updateScannerState({ status: 'error', message });
      }
    }
  }

  openCodeDialog() {
    this.el.codeError.textContent = '';
    this.el.codeInput.removeAttribute('aria-invalid');
    this.el.codeInput.value = '';
    this.el.codeSubmit.disabled = true;
    this.openDialog(this.el.codeDialog);
    window.requestAnimationFrame(() => this.el.codeInput.focus());
  }

  handleCodeInput() {
    const sanitized = this.el.codeInput.value
      .replace(/[^a-z0-9:_-]/gi, '')
      .slice(0, 32)
      .toUpperCase();

    if (this.el.codeInput.value !== sanitized) {
      this.el.codeInput.value = sanitized;
    }

    this.el.codeSubmit.disabled = sanitized.length < 3;

    if (this.el.codeError.textContent) {
      this.el.codeError.textContent = '';
      this.el.codeInput.removeAttribute('aria-invalid');
    }
  }

  handleCodeSubmit(event) {
    event.preventDefault();
    const stage = parseStageInput(this.el.codeInput.value);

    if (!stage) {
      this.el.codeError.textContent =
        'Check the code. It should look like W1-W, W2-Z6, or W3-S.';
      this.el.codeInput.setAttribute('aria-invalid', 'true');
      this.el.codeInput.focus();
      return;
    }

    this.el.codeDialog.close();
    this.startMusic();
    this.openStage(stage);
  }

  handleStageFinish(outcome) {
    if (!this.activeStage) {
      return;
    }

    if (!outcome.won) {
      this.currentCode = null;
      this.resultWon = false;

      if (this.player) {
        recordStageFinish(this.player, this.activeStage, {
          won: false,
          tries: outcome.tries,
        });
      }

      this.showLossResult(outcome);
      return;
    }

    const record = this.recordCompletion(this.activeStage);
    this.currentCode = record.code;
    this.resultWon = true;
    this.refreshProgress();
    this.refreshStageMeta();

    if (this.player) {
      recordStageFinish(this.player, this.activeStage, {
        won: true,
        code: record.code,
        tries: outcome.tries,
        foundWord: outcome.foundWord ?? null,
      });
    }

    this.showWinResult(outcome, record);
  }

  handleStageGuess(outcome) {
    if (!this.activeStage || !this.player) {
      return;
    }

    recordStageGuess(this.player, this.activeStage, outcome.word);
  }

  recordCompletion(stage) {
    const existing = this.progress.stages[stage.id];

    if (typeof existing?.code === 'string' && existing.code.length > 0) {
      return { code: existing.code, isNew: false };
    }

    this.player = ensurePassPhrase(this.player);
    const count = stageList(this.progress).length;
    const words = this.player.passPhrase;
    const code = words[count] ?? words[count % words.length];
    this.progress.stages[stage.id] = {
      id: stage.id,
      title: stage.title,
      code,
      completedAt: new Date().toISOString(),
    };
    saveProgress(this.progress);
    return { code, isNew: true };
  }

  showWinResult(outcome, record) {
    const isZip = this.activeStage?.game === 'zip';
    const isSudoku = this.activeStage?.game === 'sudoku';
    const tries = outcome.tries;
    const mistakes = outcome.mistakes ?? 0;
    this.el.resultMark.dataset.state = 'won';
    this.el.resultMark.innerHTML =
      '<svg class="icon"><use href="#icon-check"></use></svg>';
    this.el.resultKicker.textContent = isSudoku
      ? 'SUDOKU COMPLETE'
      : isZip
        ? 'WORD ZIP COMPLETE'
        : 'BOOTH CLEARED';
    this.el.resultTitle.textContent = record.isNew ? 'Stage cleared' : 'Already cleared';

    if (record.isNew && isSudoku) {
      const mistakeText =
        mistakes === 0
          ? 'with no mistakes'
          : `with ${mistakes} ${mistakes === 1 ? 'mistake' : 'mistakes'}`;
      this.el.resultText.textContent = `Grid complete ${mistakeText}. This Pass Word is now on your pass.`;
    } else if (record.isNew && isZip) {
      this.el.resultText.textContent = `You traced ${outcome.foundWord || outcome.answer}. This Pass Word is now on your pass.`;
    } else if (record.isNew) {
      this.el.resultText.textContent = `You got it in ${tries} ${tries === 1 ? 'try' : 'tries'}. This Pass Word is now on your pass.`;
    } else {
      this.el.resultText.textContent = 'This booth is already on your pass. Your Pass Word is still safe.';
    }

    this.el.resultCodeWrap.hidden = false;
    this.el.resultAnswerWrap.hidden = true;
    this.renderCode(record.code);
    this.el.resultPrimary.textContent = 'Scan next booth';
    this.el.resultSecondary.hidden = false;
    this.el.resultSecondary.textContent = 'View pass';
    this.el.resultHome.hidden = false;
    this.openDialog(this.el.resultDialog);
  }

  showLossResult(outcome) {
    this.el.resultMark.dataset.state = 'lost';
    this.el.resultMark.innerHTML = '<svg class="icon"><use href="#icon-x"></use></svg>';
    this.el.resultKicker.textContent = 'BOOTH NOT CLEARED';
    this.el.resultTitle.textContent = 'Stage not cleared';
    this.el.resultText.textContent = 'Take another run at it, or move on to the next booth.';
    this.el.resultCodeWrap.hidden = true;
    this.el.resultAnswerWrap.hidden = false;
    this.el.resultAnswer.textContent = outcome.answer.toUpperCase();
    this.el.resultPrimary.textContent = 'Try again';
    this.el.resultSecondary.hidden = true;
    this.el.resultHome.hidden = false;
    this.refreshStageMeta();
    this.openDialog(this.el.resultDialog);
  }

  renderCode(code) {
    this.el.codeReveal.replaceChildren();
    const word = document.createElement('span');
    word.className = 'code-reveal__word';
    word.textContent = code.toUpperCase();
    this.el.codeReveal.append(word);
    this.el.codeReveal.setAttribute('aria-label', `Your Pass Word: ${code}`);
  }

  handleResultPrimary() {
    if (this.resultWon) {
      this.el.resultDialog.close();
      this.deactivateStageGames();
      this.activeStage = null;
      this.startScanFlow();
      return;
    }

    this.retryStage();
  }

  retryStage() {
    this.el.resultDialog.close();

    if (!this.activeStage) {
      this.goHome(true);
      return;
    }

    this.stageGame.start(this.activeStage.word);
    this.refreshStageMeta();
    this.startMusic();
    this.stageGame.focus();
  }

  openPass(force = false) {
    if (!force && this.isStageRevealing()) {
      this.showToast('Wait for the guess to finish');
      return;
    }

    if (!force && this.currentScreen === 'stage' && this.isStagePlaying()) {
      this.showToast('Finish this booth to view your pass');
      return;
    }

    this.abandonActiveAttempt();
    this.closeAllDialogs();
    this.deactivateStageGames();
    this.activeStage = null;
    this.navigate('pass');
  }

  renderPass() {
    this.passToken += 1;
    const stages = stageList(this.progress);
    const hasCodes = stages.length > 0;

    this.el.passTicket.hidden = !hasCodes;
    this.el.passEmpty.hidden = hasCodes;
    this.el.passActions.hidden = !hasCodes;
    this.el.passNote.hidden = !hasCodes;
    this.el.passSentence.hidden = !hasCodes;
    this.el.passCodes.replaceChildren();

    if (!hasCodes) {
      this.el.passQrWrap.hidden = true;
      this.el.passQr.removeAttribute('src');
      return;
    }

    this.renderPassSentence(stages);

    for (const stage of stages) {
      const row = document.createElement('div');
      row.className = 'pass-code';

      const booth = document.createElement('span');
      booth.className = 'pass-code__booth';
      booth.textContent = stage.id;

      const title = document.createElement('span');
      title.className = 'pass-code__title';
      title.textContent = stage.title || `World Stage ${stage.id}`;

      const code = document.createElement('strong');
      code.className = 'pass-code__code';
      code.textContent = stage.code;

      row.append(booth, title, code);
      this.el.passCodes.append(row);
    }

    this.el.passPlayer.textContent = this.player?.name || 'Guest';
    this.el.passSerial.textContent = passSerial(stages);
    this.el.passCount.textContent = `${stages.length} ${stages.length === 1 ? 'WORD' : 'WORDS'}`;
    this.loadPassQr(stages);
  }

  renderPassSentence(stages) {
    const words = stages.slice(0, 5).map((stage) => stage.code);
    const enough = words.length === 5;
    const verified = Boolean(this.progress.verified) && enough;

    this.el.passSentenceWords.replaceChildren();

    for (const word of words) {
      const chip = document.createElement('span');
      chip.className = 'pass-word-chip';
      chip.textContent = word;
      this.el.passSentenceWords.append(chip);
    }

    this.el.passSentenceError.textContent = '';
    this.el.passSentenceInput.removeAttribute('aria-invalid');
    this.el.passSentenceInput.value = '';
    this.el.passSentenceSubmit.disabled = !enough;
    this.el.passSentenceForm.hidden = !enough || verified;
    this.el.passSentenceStatus.classList.toggle('is-success', verified);
    this.el.passSentenceStatus.classList.remove('is-error');

    if (verified) {
      this.el.passSentenceStatus.textContent = 'Sentence verified. Keep this pass for the final gate.';
    } else if (!enough) {
      const remaining = 5 - words.length;
      this.el.passSentenceStatus.textContent = `Collect ${remaining} more Pass ${
        remaining === 1 ? 'Word' : 'Words'
      } to unlock the sentence.`;
    } else {
      this.el.passSentenceStatus.textContent =
        'Five Pass Words collected. Write them in any order; punctuation is optional.';
    }
  }

  handleSentenceSubmit(event) {
    event.preventDefault();
    const stages = stageList(this.progress);
    const words = stages.slice(0, 5).map((stage) => stage.code);

    if (words.length !== 5) {
      return;
    }

    if (sentenceMatches(words, this.el.passSentenceInput.value)) {
      this.progress.verified = true;
      saveProgress(this.progress);
      this.renderPassSentence(stages);
      return;
    }

    this.el.passSentenceError.textContent =
      'Those words do not match your five Pass Words. Check the words and try again.';
    this.el.passSentenceInput.setAttribute('aria-invalid', 'true');
    this.el.passSentenceStatus.classList.add('is-error');
    this.el.passSentenceInput.focus();
  }

  async loadPassQr(stages) {
    const token = this.passToken;
    this.el.passQrWrap.hidden = false;
    this.el.passQrWrap.classList.add('is-loading');
    this.el.passQr.removeAttribute('src');

    try {
      const url = await makeQrDataUrl(createPassPayload(stages), {
        cellSize: 5,
        margin: 4,
      });

      if (token !== this.passToken) {
        return;
      }

      this.el.passQr.src = url;
      this.el.passQrWrap.classList.remove('is-loading');
    } catch {
      if (token !== this.passToken) {
        return;
      }

      this.el.passQrWrap.classList.remove('is-loading');
      this.el.passQrWrap.hidden = true;
    }
  }

  refreshProgress() {
    const stages = stageList(this.progress);
    const count = stages.length;

    this.el.homeProgress.hidden = count === 0;
    this.el.passCta.hidden = count === 0;
    this.el.homeCodeCount.textContent = String(count);
    this.el.passCtaCount.textContent = String(count);
    this.el.stageCodeCount.textContent = String(count);
    this.el.stageCode.setAttribute(
      'aria-label',
      count === 0
        ? 'View your Pass Words'
        : `View your ${count} saved Pass ${count === 1 ? 'Word' : 'Words'}`,
    );
    this.el.homeCodeChips.replaceChildren();

    for (const stage of stages.slice(-5)) {
      const chip = document.createElement('span');
      chip.className = 'code-chip';

      const booth = document.createElement('span');
      booth.textContent = stage.id;

      chip.append(booth, document.createTextNode(stage.code));
      this.el.homeCodeChips.append(chip);
    }

    if (count > 5) {
      const extra = document.createElement('span');
      extra.className = 'code-chip';
      extra.textContent = `+${count - 5} more`;
      this.el.homeCodeChips.append(extra);
    }

    this.refreshStageMeta();
  }

  refreshStageMeta() {
    const record = this.activeStage ? this.progress.stages[this.activeStage.id] : null;
    const cleared = typeof record?.code === 'string' && record.code.length > 0;

    this.el.stageState.classList.toggle('is-cleared', cleared);

    if (cleared) {
      this.el.stageState.innerHTML = '<span class="live-dot"></span> BOOTH CLEARED';
    } else if (this.activeStage?.game === 'zip') {
      this.el.stageState.innerHTML = '<span class="live-dot"></span> TRACE THE WORD';
    } else if (this.activeStage?.game === 'sudoku') {
      this.el.stageState.innerHTML = '<span class="live-dot"></span> FILL THE GRID';
    } else if (this.stageGame.game?.status === GAME_STATUS.LOST) {
      this.el.stageState.innerHTML = '<span class="live-dot"></span> TRY AGAIN';
    } else {
      this.el.stageState.innerHTML = '<span class="live-dot"></span> FIND THE WORD';
    }
  }

  copyText(value, successMessage, button = null) {
    if (!value) {
      return;
    }

    const notify = (copied) => {
      if (button) {
        this.flashCopyButton(button, copied ? 'Copied' : 'Copy failed', !copied);
      }

      if (!button || !document.querySelector('dialog[open]')) {
        this.showToast(copied ? successMessage : 'Could not copy');
      }
    };

    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(value)
        .then(() => notify(true))
        .catch(() => this.copyFallback(value, notify));
      return;
    }

    this.copyFallback(value, notify);
  }

  copyFallback(value, notify) {
    const input = document.createElement('input');
    input.value = value;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.append(input);
    input.select();

    try {
      notify(document.execCommand('copy'));
    } catch {
      notify(false);
    }

    input.remove();
  }

  flashCopyButton(button, message, isError = false) {
    const label = button.querySelector('.copy-button__label');
    if (!label) {
      return;
    }

    const original = button.dataset.copyLabel || label.textContent;
    button.dataset.copyLabel = original;
    label.textContent = message;
    button.classList.toggle('is-copied', !isError);
    button.classList.toggle('is-copy-error', isError);

    clearTimeout(button.copyTimer);
    button.copyTimer = window.setTimeout(() => {
      label.textContent = button.dataset.copyLabel || original;
      button.classList.remove('is-copied', 'is-copy-error');
    }, 1600);
  }

  showToast(message) {
    this.stageGame.toast(message);
  }

  openDialog(dialog) {
    if (!dialog || dialog.open) {
      return;
    }

    dialog.showModal();
    dialog.focus({ preventScroll: true });
  }

  closeAllDialogs() {
    for (const dialog of document.querySelectorAll('dialog[open]')) {
      dialog.close();
    }
  }

  closeOnBackdropClick(dialog, event) {
    if (event.target !== dialog) {
      return;
    }

    const rect = dialog.getBoundingClientRect();
    const clickedOutside =
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom;

    if (clickedOutside) {
      dialog.close();
    }
  }
}

function normalizeStageGame(value) {
  const game = String(value ?? '').toLowerCase();
  return game === 'zip' || game === 'sudoku' ? game : 'wordle';
}

function contrastInk(hex) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((index) => {
    const channel = Number.parseInt(value.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return blackContrast >= whiteContrast ? '#0b0b0b' : '#f5f5f1';
}

function windowLoaded() {
  if (document.readyState === 'complete') {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    window.addEventListener('load', resolve, { once: true });
  });
}

const app = new PassHuntApp();
const loadingScreen = new LoadingScreen({
  appReady: Promise.allSettled([
    app.sessionReady ?? Promise.resolve(),
    app.musicReady ?? Promise.resolve(),
    document.fonts?.ready ?? Promise.resolve(),
    windowLoaded(),
  ]),
});
loadingScreen.finish().then(() => {
  if (!app.authenticated && !app.el.authDialog.open) {
    app.openAuthDialog({ intent: app.pendingStage ? 'stage' : 'home' });
  }
});
