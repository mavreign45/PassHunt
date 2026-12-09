import {
  fetchSession,
  recordStageAbandon,
  recordStageFinish,
  recordStageGuess,
  recordStageStart,
  resetPlayerProgress,
  resolveBoothCode,
  saveCheckin,
  savePassPhrase,
  setUnauthorizedHandler,
  updateProfilePhoto,
} from './api.js';
import { AvatarCropper } from './avatar-crop.js';
import {
  pickCrosswordPuzzle,
  pickRandomWordle,
  pickZipChallenge,
} from './challenges.js';
import { GAME_STATUS } from './game.js';
import {
  getSession,
  initializeSupabase,
  signInManual,
  signInWithGoogle,
  signOutSupabase,
  signUpManual,
} from './supabase-client.js';
import { LoadingScreen } from './loader.js';
import { BUILT_IN_TRACK, Soundtrack } from './music.js';
import { normalizePassPhrase, sentenceMatches } from './passphrase.js';
import {
  certificateFileName,
  downloadCertificate,
  drawCertificate,
} from './certificate.js';
import {
  clearPlayer,
  createPlayerFromAccount,
  ensurePassPhrase,
  loadPlayer,
  updatePlayerCheckin,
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
import { LobbyManager } from './lobby.js';
import { SudokuGame } from './sudoku.js';
import { ZipGame } from './zip.js';
import { ClownfishGame } from './clownfish.js';
import { LingoGame } from './lingo.js';
import { CrosswordGame } from './crossword.js';
import {
  clearProgress,
  loadAppearance,
  loadMusicLoop,
  loadProgress,
  loadSound,
  loadTheme,
  normalizeAppearance,
  saveAppearance,
  saveMusicLoop,
  saveProgress,
  saveSound,
  saveTheme,
  stageList,
} from './storage.js';
const WIN_CELEBRATION_MS = 1000;

class PassHuntApp {
  constructor() {
    this.currentScreen = 'home';
    this.navToken = 0;
    this.player = loadPlayer();
    this.pendingStage = null;
    this.authIntent = 'home';
    this.authReady = false;
    this.authBusy = false;
    this.authUnavailable = '';
    this.oauthError = '';
    this.googleDrag = null;
    this.authenticated = false;
    this.resetBusy = false;
    this.sessionReady = null;
    this.authMode = 'login';
    this.manualFormOpen = false;

    if (this.player) {
      this.player = ensurePassPhrase(this.player);
    }
    this.progress = loadProgress();
    this.activeStage = null;
    this.activeAttemptId = null;
    this.currentCode = null;
    this.resultWon = false;
    this.passToken = 0;
    this.certificateToken = 0;
    this.appearance = loadAppearance();
    this.tracks = [];
    this.selectedTrackId = null;
    this.music = new Soundtrack(loadSound(), BUILT_IN_TRACK, {
      onStateChange: () => this.updateMusicPlayerState(),
      onEnded: () => {
        if (!document.hidden) {
          this.nextTrack({ auto: true });
        }
      },
      loop: loadMusicLoop(),
    });
    this.musicQueue = [];
    this.musicQueueIndex = 0;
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
    this.clownfishGame = new ClownfishGame({
      onFinish: (outcome) => this.handleStageFinish(outcome),
    });
    this.lingoGame = new LingoGame({
      onFinish: (outcome) => this.handleStageFinish(outcome),
    });
    this.crosswordGame = new CrosswordGame({
      onFinish: (outcome) => this.handleStageFinish(outcome),
    });
    this.avatarCropper = new AvatarCropper();
    this.scanIntent = 'solo';
    this.codeIntent = 'solo';
    this.lobbyResult = false;
    this.winCelebrationAt = 0;
    this.winPopupPending = false;
    this.partyGameVersion = null;
    this.partyGameStartedAt = null;
    this.autoOpenedGameAt = null;
    this.partyLaunchTimer = null;
    this.partyLaunchToken = 0;
    this.partyLaunching = false;
    this.checkinLocation = null;
    this.checkinBusy = false;
    this.checkinPromptTimer = null;
    this.scanCheckinAttempted = false;
    this.scanCheckinStream = null;

    this.cacheElements();
    this.lobby = new LobbyManager({
      getPlayer: () => this.player,
      isAuthenticated: () => this.authenticated,
      requestAuth: () => this.openAuthDialog({ intent: 'lobby' }),
      playStage: (stage) => this.openStage(stage),
      requestScan: () => this.startLobbyScan(),
      requestCode: () => this.openLobbyCodeDialog(),
      copyText: (value, message) => this.copyText(value, message),
      toast: (message) => this.showToast(message),
      onUpdate: (lobby) => this.handleLobbyUpdate(lobby),
    });
    this.bindEvents();
    this.applyTheme(this.getInitialTheme(), { persist: false });
    this.applySound(loadSound(), { persist: false });
    this.applyAppearance(this.appearance, { persist: false });
    document.body.dataset.screen = 'home';
    this.refreshProgress();
    this.updateProfileButton();
    this.musicReady = this.loadTracks();
    this.buildId = null;
    this.updateTimer = null;
    this.startUpdateTimer();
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
      profileCheckin: byId('profile-checkin'),
      profilePhotoButton: byId('profile-photo-button'),
      profilePhotoInput: byId('profile-photo-input'),
      checkinDialog: byId('checkin-dialog'),
      checkinFullName: byId('checkin-full-name'),
      checkinGmail: byId('checkin-gmail'),
      checkinGmailName: byId('checkin-gmail-name'),
      checkinPhone: byId('checkin-phone'),
      checkinLocation: byId('checkin-location'),
      checkinLocationStatus: byId('checkin-location-status'),
      checkinStatus: byId('checkin-status'),
      checkinSave: byId('checkin-save'),
      checkinSkip: byId('checkin-skip'),
      musicPlayer: byId('music-player'),
      musicTrackSelect: byId('music-track'),
      musicFileName: byId('music-file-name'),
      musicStatus: byId('music-status'),
      musicPreview: byId('music-preview-toggle'),
      musicLoop: byId('music-loop'),
      musicNext: byId('music-next'),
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
      partyTurnBar: byId('party-turn-bar'),
      partyTurnLabel: byId('party-turn-label'),
      partyTurnNote: byId('party-turn-note'),
      partyLaunch: byId('party-launch'),
      partyLaunchCopy: byId('party-launch-copy'),
      partyLaunchBooth: byId('party-launch-booth'),
      partyLaunchGame: byId('party-launch-game'),
      partyLaunchCount: byId('party-launch-count'),
      partyLaunchHint: byId('party-launch-hint'),
      board: byId('board'),
      boardScroll: byId('board-scroll'),
      keyboard: byId('keyboard'),
      zipStage: byId('zip-stage'),
      sudokuStage: byId('sudoku-stage'),
      clownfishStage: byId('clownfish-stage'),
      lingoStage: byId('lingo-stage'),
      crosswordStage: byId('crossword-stage'),
      scanner: byId('scanner'),
      scannerState: byId('scanner-state'),
      scannerCheckin: byId('scanner-checkin'),
      scannerCheckinCount: byId('scanner-checkin-count'),
      scanPhotoNotice: byId('scan-photo-notice'),
      scannerPlaceholderText: document.querySelector('#scanner-placeholder p'),
      scannerRetry: byId('scanner-retry'),
      qrFile: byId('qr-file'),
      helpDialog: byId('help-dialog'),
      helpKicker: byId('help-kicker'),
      helpTitle: byId('help-title'),
      helpLead: byId('help-lead'),
      helpPanels: [...document.querySelectorAll('[data-help-panel]')],
      helpSudokuGrid: document.querySelector('[data-help-sudoku-grid]'),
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
      googleRetry: byId('google-retry'),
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
      profileReset: byId('profile-reset'),
      resetDialog: byId('reset-dialog'),
      resetConfirm: byId('reset-confirm'),
      resetCancel: byId('reset-cancel'),
      resetStatus: byId('reset-status'),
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
      passSentenceCount: byId('pass-sentence-count'),
      passCertificate: byId('pass-certificate'),
      passCertificateCopy: byId('pass-certificate-copy'),
      passCertificateCanvas: byId('pass-certificate-canvas'),
      passEmpty: byId('pass-empty'),
      passActions: byId('pass-actions'),
      passPrint: document.querySelector('[data-action="print-pass"]'),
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
    this.el.profileReset.addEventListener('click', () => this.openResetDialog());
    this.el.profileCheckin.addEventListener('click', () => this.openCheckinDialog());
    this.el.checkinLocation.addEventListener('click', () => this.captureCheckinLocation());
    this.el.checkinSave.addEventListener('click', () => this.handleCheckinSave());
    this.el.checkinSkip.addEventListener('click', () => this.el.checkinDialog.close());
    this.el.resetCancel.addEventListener('click', () => this.el.resetDialog.close());
    this.el.resetConfirm.addEventListener('click', () => this.handleResetProgress());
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
    this.el.googleRetry.addEventListener('click', () => this.activateGoogleLogin());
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
      this.updateSentenceCount();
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
    this.el.musicLoop.addEventListener('click', () => this.toggleMusicLoop());
    this.el.musicNext.addEventListener('click', () => this.nextTrack());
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
      if (document.hidden) {
        this.pauseForBackground();
        return;
      }

      this.resumeFromBackground();
      this.checkForUpdates();
    });

    window.addEventListener('resize', () => {
      if (this.el.authDialog?.open) {
        this.updateGoogleSwitchBounds();
      }
    });

    window.addEventListener('pagehide', () => {
      this.pauseForBackground();
      this.scanner.stop();
      window.clearInterval(this.updateTimer);
    });

    window.addEventListener('pageshow', () => {
      this.startUpdateTimer();

      if (!document.hidden) {
        this.resumeFromBackground();
      }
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
      root.style.setProperty('--on-custom-text', contrastInk(safe));
      root.style.setProperty('--vinyl-label-ink', contrastInk(safe));
    } else {
      delete root.dataset.fontColor;
      root.style.removeProperty('--custom-text');
      root.style.removeProperty('--on-custom-text');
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
    this.el.profileEmail.textContent = this.player.email || 'No email available';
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

  openCheckinDialog() {
    if (!this.authenticated || !this.player) {
      return;
    }

    this.checkinLocation = this.player.checkin || null;
    this.el.checkinFullName.value = this.player.fullName || this.player.name || '';
    this.el.checkinGmail.value =
      this.player.gmail || (this.player.source === 'google' ? this.player.email || '' : '');
    this.el.checkinGmailName.value =
      this.player.gmailName || (this.player.source === 'google' ? this.player.name || '' : '');
    this.el.checkinPhone.value = this.player.phone || '';
    this.el.checkinStatus.textContent = '';
    this.el.checkinSave.disabled = false;
    this.el.checkinSave.textContent = 'Save check-in';
    this.updateCheckinLocationStatus();
    this.openDialog(this.el.checkinDialog);
  }

  updateCheckinLocationStatus() {
    const location = this.checkinLocation;

    if (!location) {
      this.el.checkinLocationStatus.textContent = 'Location not shared yet.';
      return;
    }

    const accuracy = Number(location.accuracy);
    this.el.checkinLocationStatus.textContent = Number.isFinite(accuracy)
      ? `Location captured (about ${Math.round(accuracy)} m accuracy).`
      : 'Location captured.';
  }

  scheduleCheckinPrompt() {
    window.clearTimeout(this.checkinPromptTimer);
    this.checkinPromptTimer = null;

    if (
      !this.authenticated ||
      !this.player ||
      (this.player.phone && this.player.fullName) ||
      this.checkinPromptTimer
    ) {
      return;
    }

    this.checkinPromptTimer = window.setTimeout(() => {
      this.checkinPromptTimer = null;

      if (
        this.authenticated &&
        this.currentScreen === 'home' &&
        !document.querySelector('dialog[open]')
      ) {
        this.openCheckinDialog();
      }
    }, 1600);
  }

  captureCheckinLocation() {
    if (!navigator.geolocation) {
      this.el.checkinLocationStatus.textContent =
        'This browser does not support location sharing.';
      return;
    }

    this.el.checkinLocation.disabled = true;
    this.el.checkinLocation.textContent = 'Getting location…';
    this.el.checkinLocationStatus.textContent = 'Waiting for location permission…';

    navigator.geolocation.getCurrentPosition(
      (position) => {
        this.checkinLocation = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
          accuracy: Number.isFinite(position.coords.accuracy)
            ? Math.round(position.coords.accuracy)
            : null,
        };
        this.el.checkinLocation.disabled = false;
        this.el.checkinLocation.textContent = 'Update my location';
        this.updateCheckinLocationStatus();
      },
      (error) => {
        this.el.checkinLocation.disabled = false;
        this.el.checkinLocation.textContent = 'Use my current location';
        this.el.checkinLocationStatus.textContent =
          error.code === error.PERMISSION_DENIED
            ? 'Location permission was denied. You can continue without it.'
            : 'Location could not be read. You can continue without it.';
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }

  async handleCheckinSave() {
    if (this.checkinBusy || !this.authenticated || !this.player) {
      return;
    }

    this.checkinBusy = true;
    this.el.checkinSave.disabled = true;
    this.el.checkinSave.textContent = 'Saving…';
    this.el.checkinStatus.textContent = '';

    try {
      const payload = await saveCheckin({
        phone: this.el.checkinPhone.value.trim(),
        fullName: this.el.checkinFullName.value.trim(),
        gmail: this.el.checkinGmail.value.trim(),
        gmailName: this.el.checkinGmailName.value.trim(),
        location: this.checkinLocation,
      });

      if (!payload?.profile) {
        throw new Error('The check-in could not be saved.');
      }

      this.player = updatePlayerCheckin(this.player, {
        phone: payload.profile.phone,
        fullName: payload.profile.fullName,
        gmail: payload.profile.gmail,
        gmailName: payload.profile.gmailName,
        checkin: payload.profile.checkin,
        checkinPhoto: payload.profile.photo,
      });
      this.syncProfileDialog();
      this.el.checkinDialog.close();
      this.showToast('Check-in saved');
    } catch (error) {
      this.el.checkinStatus.textContent =
        error.message || 'The check-in could not be saved.';
    } finally {
      this.checkinBusy = false;
      this.el.checkinSave.disabled = false;
      this.el.checkinSave.textContent = 'Save check-in';
    }
  }

  openResetDialog() {
    if (!this.authenticated || !this.player) {
      return;
    }

    this.el.resetStatus.textContent = '';
    this.el.resetConfirm.disabled = false;
    this.el.resetConfirm.textContent = 'Delete my progress';
    this.openDialog(this.el.resetDialog);
  }

  async handleResetProgress() {
    if (this.resetBusy || !this.authenticated || !this.player) {
      return;
    }

    this.resetBusy = true;
    this.el.resetConfirm.disabled = true;
    this.el.resetConfirm.textContent = 'Resetting…';
    this.el.resetStatus.textContent = '';

    try {
      await resetPlayerProgress();
      this.progress = { stages: {}, verified: false, verifiedAt: null };
      clearProgress();
      this.player = ensurePassPhrase({ ...this.player, passPhrase: [] });
      await savePassPhrase(this.player.passPhrase).catch(() => null);
      this.refreshProgress();
      this.updateProfileButton();
      this.syncProfileDialog();
      this.el.resetDialog.close();
      this.el.profileDialog.close();
      this.showToast('Progress reset. A fresh Pass sentence is ready.');
    } catch (error) {
      this.el.resetStatus.textContent =
        error.message || 'Could not reset your progress. Try again.';
    } finally {
      this.resetBusy = false;
      this.el.resetConfirm.disabled = false;
      this.el.resetConfirm.textContent = 'Delete my progress';
    }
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
    this.musicQueue = shuffleTracks(tracks);
    this.musicQueueIndex = 0;

    const selected = this.musicQueue[0] || tracks[0];

    if (!selected) {
      return;
    }

    this.selectedTrackId = selected.id;
    this.music.setTrack(
      {
        id: selected.id,
        url: selected.url,
        name: selected.name,
        title: trackTitle(selected),
      },
      { play: false },
    );
    this.renderTrackOptions();
    this.updateMusicUI();
    this.updateMusicControls();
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
      option.textContent = trackTitle(track);
      options.append(option);
    }

    this.el.musicTrackSelect.replaceChildren(options);
    this.el.musicTrackSelect.value = this.selectedTrackId || '';
  }

  playTrack(track, { play = true, toast = true } = {}) {
    if (!track) {
      return;
    }

    this.selectedTrackId = track.id;
    const shouldPlay =
      Boolean(play) && document.documentElement.dataset.sound !== 'off';

    this.music
      .setTrack(
        {
          id: track.id,
          url: track.url,
          name: track.name,
          title: trackTitle(track),
        },
        { play: shouldPlay },
      )
      .catch(() => this.updateMusicPlayerState());

    this.updateMusicUI();
    this.updateMusicControls();
    this.updateMusicPlayerState();

    if (toast) {
      this.showToast(`Track: ${this.music.trackName}`);
    }
  }

  selectTrack(trackId) {
    const track = this.tracks.find((candidate) => candidate.id === trackId);

    if (!track) {
      return;
    }

    const queueIndex = this.musicQueue.findIndex((candidate) => candidate.id === trackId);

    if (queueIndex >= 0) {
      this.musicQueueIndex = queueIndex;
    }

    this.playTrack(track);
  }

  nextTrack({ auto = false } = {}) {
    if (!this.tracks.length) {
      return;
    }

    if (this.tracks.length === 1) {
      this.playTrack(this.tracks[0], { toast: !auto });
      return;
    }

    this.musicQueueIndex += 1;

    if (this.musicQueueIndex >= this.musicQueue.length) {
      this.musicQueue = shuffleTracks(this.tracks);
      this.musicQueueIndex = 0;
    }

    const track = this.musicQueue[this.musicQueueIndex];
    this.playTrack(track, { toast: !auto });
  }

  toggleMusicLoop() {
    const loop = this.music.setLoop(!this.music.loop);
    saveMusicLoop(loop);
    this.updateMusicControls();
    this.showToast(
      loop ? 'Looping the current track' : 'Loop off — the next track will play',
    );
  }

  updateMusicControls() {
    if (this.el.musicLoop) {
      const loop = this.music.loop;
      this.el.musicLoop.setAttribute('aria-pressed', String(loop));
      this.el.musicLoop.title = loop
        ? 'Loop on — click to play one track at a time'
        : 'Loop off — next track plays automatically';
    }

    if (this.el.musicNext) {
      this.el.musicNext.disabled = this.tracks.length < 2;
    }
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
      case 'open-lobby':
        this.openLobby();
        break;
      case 'go-home':
        this.goHome();
        break;
      case 'open-help':
        if (this.currentScreen === 'stage' && this.isStageRevealing()) {
          return;
        }
        this.openHelp(
          button?.dataset.helpGame ||
            (this.currentScreen === 'stage' ? this.activeStage?.game : 'general'),
        );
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
      case 'download-certificate':
        this.handleCertificateDownload();
        break;
      default:
        break;
    }

    if (button && action !== 'toggle-sound') {
      button.blur();
    }
  }

  async loadAuthSession() {
    this.oauthError = takeOAuthError();
    const init = await initializeSupabase();
    this.authReady = Boolean(init.ready);
    this.authUnavailable = init.ready ? '' : init.error || 'Sign-in is unavailable.';

    try {
      const session = init.ready ? await getSession() : null;

      if (session) {
        const payload = await fetchSession();

        if (payload?.authenticated && payload.user) {
          await this.applyAccount(payload.user, payload.progress, payload.profile);
        } else {
          this.authenticated = false;

          if (payload?.blocked) {
            this.player = null;
            this.progress = { stages: {}, verified: false, verifiedAt: null };
            clearPlayer();
            clearProgress();
          }
        }
      } else {
        this.authenticated = false;
      }
    } catch (error) {
      this.authenticated = false;
      this.oauthError = error?.message || '';
    }

    if (!this.authenticated && this.player) {
      this.player = ensurePassPhrase(this.player);
    }

    this.updateProfileButton();
    this.refreshProgress();
  }

  async applyAccount(user, progress, profile = null) {
    const previous = this.player;
    const sameAccount = Boolean(previous && previous.id === user.id);
    const legacyGuest = previous?.source === 'guest';
    const sameEmail = Boolean(
      previous?.email &&
        user?.email &&
        previous.email.toLowerCase() === user.email.toLowerCase(),
    );
    const canMergeLocal = sameAccount || legacyGuest || sameEmail;
    const account = {
      ...user,
      fullName: String(
        profile?.fullName || user.fullName || (canMergeLocal ? previous?.fullName : '') || '',
      ).slice(0, 80),
      gmail: String(
        profile?.gmail || user.gmail || (canMergeLocal ? previous?.gmail : '') || '',
      ).slice(0, 120),
      gmailName: String(
        profile?.gmailName || user.gmailName || (canMergeLocal ? previous?.gmailName : '') || '',
      ).slice(0, 80),
      phone:
        String(profile?.phone || user.phone || (canMergeLocal ? previous?.phone : '') || '').slice(
          0,
          24,
        ),
      checkin:
        profile?.checkin ||
        user.checkin ||
        (canMergeLocal ? previous?.checkin : null) ||
        null,
      photo: Boolean(profile?.photo),
    };
    const localWords =
      canMergeLocal &&
      Array.isArray(previous?.passPhrase) &&
      previous.passPhrase.length === 5
        ? previous.passPhrase
        : null;
    const serverWords =
      Array.isArray(user?.passPhrase) && user.passPhrase.length === 5
        ? user.passPhrase
        : null;
    const localStages = canMergeLocal ? { ...this.progress.stages } : {};

    if (!canMergeLocal) {
      // Never carry another account's local progress into this account.
      this.progress = { stages: {}, verified: false, verifiedAt: null };
      clearProgress();
    }

    this.player = createPlayerFromAccount(account, serverWords || localWords);
    this.authenticated = true;

    if (!serverWords) {
      await savePassPhrase(this.player.passPhrase).catch(() => null);
    }

    if (progress?.stages && typeof progress.stages === 'object') {
      this.progress.stages = {
        ...localStages,
        ...progress.stages,
      };
      saveProgress(this.progress);
    } else if (!canMergeLocal) {
      saveProgress(this.progress);
    }

    this.updateProfileButton();
    this.refreshProgress();
    this.scheduleCheckinPrompt();
  }

  handleUnauthorized() {
    this.authenticated = false;
    this.updateProfileButton();
    this.refreshProgress();

    if (this.el.authDialog.open) {
      return;
    }

    this.openAuthDialog({
      intent:
        this.currentScreen === 'stage'
          ? 'resume'
          : this.currentScreen === 'lobby'
            ? 'lobby'
            : 'home',
    });
  }

  resumeFromLink() {
    const stage = parseStageFromLocation();

    if (!stage) {
      const saved = takePendingStage();

      if (saved) {
        if (this.authenticated) {
          this.openStage(saved);
        } else {
          this.pendingStage = saved;
          savePendingStage(saved);
        }
      }

      return;
    }

    if (!this.authenticated) {
      // Keep the URL so a reload during sign-in still knows which booth to open.
      this.pendingStage = stage;
      savePendingStage(stage);
      return;
    }

    clearStageFromLocation();
    this.openStage(stage);
  }

  requestScanFlow() {
    if (!this.authenticated || !this.player) {
      this.openAuthDialog({ intent: 'lobby' });
      return;
    }

    if (!this.lobby?.state) {
      this.startScanFlow('solo');
      return;
    }

    this.startLobbyScan();
  }

  openLobby() {
    if (!this.authenticated || !this.player) {
      this.openAuthDialog({ intent: 'lobby' });
      return;
    }

    this.navigate('lobby');
  }

  startLobbyScan() {
    if (!this.activeLobbyReady()) {
      return;
    }

    this.startScanFlow('lobby');
  }

  openLobbyCodeDialog() {
    if (!this.activeLobbyReady()) {
      return;
    }

    this.openCodeDialog('lobby');
  }

  activeLobbyReady() {
    if (!this.lobby?.state) {
      this.showToast('Join a party first');
      return false;
    }

    if (!this.lobby.state.viewer.isLeader && !this.lobby.state.viewer.isTurn) {
      this.showToast('Wait for the leader or the turn player to choose the booth');
      return false;
    }

    if (this.lobby.state.game) {
      this.showToast('A shared game is already in progress');
      return false;
    }

    return true;
  }

  handleLobbyUpdate(lobby) {
    if (!lobby) {
      this.cancelPartyLaunch();

      if (this.activeStage?.lobbyCode && this.partyGameVersion !== null) {
        this.closeAllDialogs();
        this.deactivateStageGames();
        this.activeStage = null;
        this.activeAttemptId = null;
        this.partyGameVersion = null;
        this.partyGameStartedAt = null;
        this.lobby.setGameWatching(false);
        this.navigate('lobby');
        this.showToast('The party ended');
      }

      return;
    }

    if (this.activeStage?.lobbyCode === lobby.code) {
      if (lobby.game && lobby.stage) {
        this.updatePartyTurnBar(lobby);
        this.applyPartyGameState(
          lobby.game,
          Boolean(lobby.viewer.isTurn) && !this.partyLaunching,
        );
      } else if (
        this.partyGameVersion !== null &&
        !this.winPopupPending &&
        !this.lobbyResult
      ) {
        this.exitPartyStage(lobby);
      }

      return;
    }

    if (!lobby.game || !lobby.stage) {
      this.cancelPartyLaunch();
      return;
    }

    if (this.currentScreen !== 'lobby') {
      return;
    }

    if (lobby.game.startedAt !== this.autoOpenedGameAt) {
      this.autoOpenedGameAt = lobby.game.startedAt;
      this.launchPartyGame(lobby);
    } else if (this.partyLaunching) {
      this.updatePartyLaunchCopy(lobby);
    }
  }

  launchPartyGame(lobby) {
    if (!lobby?.game || !lobby?.stage) {
      return;
    }

    this.cancelPartyLaunch();
    this.autoOpenedGameAt = lobby.game.startedAt;
    this.partyLaunching = true;

    if (
      this.currentScreen === 'stage' &&
      this.activeStage?.lobbyCode === lobby.code
    ) {
      this.applyPartyGameState(lobby.game, false, { force: true });
      this.updatePartyTurnBar(lobby);
    }

    this.updatePartyLaunchCopy(lobby);
    this.el.partyLaunch.hidden = false;

    const token = ++this.partyLaunchToken;
    let remaining = 3;

    const tick = () => {
      if (token !== this.partyLaunchToken) {
        return;
      }

      if (remaining <= 0) {
        this.el.partyLaunchCount.textContent = 'GO';
        this.partyLaunchTimer = window.setTimeout(() => {
          if (token === this.partyLaunchToken) {
            this.finishPartyLaunch();
          }
        }, 450);
        return;
      }

      this.el.partyLaunchCount.textContent = String(remaining);
      this.el.partyLaunchCount.classList.remove('is-tick');
      void this.el.partyLaunchCount.offsetWidth;
      this.el.partyLaunchCount.classList.add('is-tick');
      remaining -= 1;
      this.partyLaunchTimer = window.setTimeout(tick, 850);
    };

    tick();
  }

  updatePartyLaunchCopy(lobby) {
    const stage = lobby?.stage;
    const game = lobby?.game;

    if (!stage || !game) {
      return;
    }

    const starter = lobby.members?.find((member) => member.id === game.startedBy);
    const starterName = starter?.name || lobby.turnPlayerName || 'Your party';
    const gameTitle = stage.title || 'shared game';

    this.el.partyLaunchCopy.textContent =
      starterName === this.player?.name
        ? `You started the shared ${gameTitle} game for your party.`
        : `${starterName} started the shared ${gameTitle} game for your party.`;
    this.el.partyLaunchBooth.textContent = boothLabel(stage.booth);
    this.el.partyLaunchGame.textContent = gameTitle;
    this.el.partyLaunchHint.textContent = lobby.viewer?.isTurn
      ? 'You have the first move. The board opens in a moment.'
      : `${lobby.turnPlayerName || 'The first player'} has the first move. The board opens in a moment.`;
  }

  finishPartyLaunch() {
    this.partyLaunchToken += 1;
    this.partyLaunchTimer = null;
    this.partyLaunching = false;
    this.el.partyLaunch.hidden = true;

    const lobby = this.lobby?.state;

    if (!lobby?.game || !lobby?.stage) {
      return;
    }

    if (this.currentScreen === 'lobby') {
      this.openPartyGame(lobby);
      return;
    }

    if (
      this.currentScreen === 'stage' &&
      this.activeStage?.lobbyCode === lobby.code
    ) {
      this.applyPartyGameState(lobby.game, Boolean(lobby.viewer.isTurn), {
        force: true,
      });
      this.updatePartyTurnBar(lobby);
      this.focusCurrentPartyGame();
    }
  }

  cancelPartyLaunch() {
    this.partyLaunchToken += 1;

    if (this.partyLaunchTimer) {
      window.clearTimeout(this.partyLaunchTimer);
      this.partyLaunchTimer = null;
    }

    this.partyLaunching = false;

    if (this.el.partyLaunch) {
      this.el.partyLaunch.hidden = true;
    }
  }

  openPartyGame(lobby) {
    if (!lobby?.stage || !lobby?.game) {
      return;
    }

    this.cancelPartyLaunch();
    const stage = lobby.stage;
    this.autoOpenedGameAt = lobby.game.startedAt;
    this.openStage({
      id: `LOBBY:${lobby.code}:${stage.booth}:${lobby.game.startedAt}`,
      booth: stage.booth,
      game: stage.game,
      letters: stage.letters,
      title: stage.title,
      random: false,
      partyGame: lobby.game,
      lobbyCode: lobby.code,
      lobbyName: lobby.name,
    });
  }

  startPartyGame(stage, partyGame) {
    const onMove = (move) => this.handlePartyMove(move);
    const canPlay = partyGame
      ? Boolean(this.lobby.state?.viewer.isTurn) && !this.partyLaunching
      : true;

    if (partyGame) {
      const state = partyGame.state;

      if (partyGame.kind === 'wordle') {
        this.stageGame.startParty(state, { canPlay, onMove });
      } else if (partyGame.kind === 'zip') {
        this.zipGame.startParty(state, { canPlay, onMove });
      } else if (partyGame.kind === 'lingo') {
        this.lingoGame.startParty(state, { canPlay, onMove });
      } else if (partyGame.kind === 'clownfish') {
        this.clownfishGame.startParty(state, { canPlay, onMove });
      } else if (partyGame.kind === 'crossword') {
        this.crosswordGame.startParty(state, { canPlay, onMove });
      } else {
        return false;
      }

      this.partyGameVersion = partyGame.version;
      this.partyGameStartedAt = partyGame.startedAt;
      this.activeStage.partyGame = partyGame;
      return true;
    }

    if (stage.game === 'wordle') {
      this.stageGame.startParty(
        {
          answer: String(stage.word || '').toLowerCase(),
          guesses: [],
          status: 'playing',
        },
        { canPlay: true, onMove },
      );
    } else if (stage.game === 'zip') {
      this.zipGame.startParty(
        {
          word: String(stage.word || '').toUpperCase(),
          booth: stage.booth,
          path: null,
          status: 'playing',
        },
        { canPlay: true, onMove },
      );
    } else if (stage.game === 'lingo') {
      this.lingoGame.startParty(null, { canPlay: true, onMove });
    } else if (stage.game === 'clownfish') {
      this.clownfishGame.startParty(null, { canPlay: true, onMove });
    } else if (stage.game === 'crossword') {
      this.crosswordGame.startParty(null, { canPlay: true, onMove });
    } else {
      return false;
    }

    return true;
  }

  captureActivePartyState() {
    if (!this.activeStage) {
      return null;
    }

    if (this.activeStage.game === 'wordle') {
      return this.stageGame.capturePartyState();
    }

    if (this.activeStage.game === 'zip') {
      return this.zipGame.capturePartyState();
    }

    if (this.activeStage.game === 'lingo') {
      return this.lingoGame.capturePartyState();
    }

    if (this.activeStage.game === 'clownfish') {
      return this.clownfishGame.capturePartyState();
    }

    if (this.activeStage.game === 'crossword') {
      return this.crosswordGame.capturePartyState();
    }

    return null;
  }

  handlePartyMove(move) {
    if (!this.activeStage?.lobbyCode || this.partyGameVersion === null) {
      return;
    }

    const version = this.partyGameVersion;
    const stage = this.activeStage;
    const won = move.status === 'won';

    if (won) {
      this.beginWinCelebration();
    }

    this.lobby
      .moveGame({
        state: move.state,
        version,
        status: move.status || 'playing',
        tries: move.tries || 1,
        foundWord: move.foundWord || null,
      })
      .then((payload) => {
        if (won) {
          if (!payload?.lobby) {
            this.winPopupPending = false;
          } else {
            this.currentCode = null;
            this.resultWon = true;
            this.showWinPopup(stage, () => {
              this.lobbyResult = true;
              this.showLobbyWinResult(
                { answer: String(stage.game).toUpperCase(), tries: move.tries || 1 },
                payload,
                stage.game,
              );
            });
            return;
          }
        }

        if (
          !payload &&
          this.activeStage?.lobbyCode &&
          this.partyGameVersion === version
        ) {
          const lobby = this.lobby.state;

          if (lobby?.game) {
            this.applyPartyGameState(
              lobby.game,
              Boolean(lobby.viewer.isTurn),
              { force: true },
            );
            this.updatePartyTurnBar(lobby);
          }
        }
      });
  }

  applyPartyGameState(game, canPlay, { force = false } = {}) {
    if (!game || !this.activeStage?.lobbyCode) {
      return;
    }

    if (!force && this.partyGameVersion === game.version) {
      return;
    }

    const allowed = Boolean(canPlay) && !this.partyLaunching;
    this.partyGameVersion = game.version;
    this.partyGameStartedAt = game.startedAt;
    this.activeStage.partyGame = game;
    const state = game.state;

    if (game.kind === 'wordle') {
      this.stageGame.applyPartyState(state, { canPlay: allowed, force });
    } else if (game.kind === 'zip') {
      this.zipGame.applyPartyState(state, { canPlay: allowed });
    } else if (game.kind === 'lingo') {
      this.lingoGame.applyPartyState(state, { canPlay: allowed });
    } else if (game.kind === 'clownfish') {
      this.clownfishGame.applyPartyState(state, { canPlay: allowed });
    } else if (game.kind === 'crossword') {
      this.crosswordGame.applyPartyState(state, { canPlay: allowed });
    }

    if (allowed) {
      this.focusCurrentPartyGame();
    }
  }

  focusCurrentPartyGame() {
    if (!this.activeStage) {
      return;
    }

    if (this.activeStage.game === 'zip') {
      this.zipGame.focus();
    } else if (this.activeStage.game === 'lingo') {
      this.lingoGame.focus();
    } else if (this.activeStage.game === 'clownfish') {
      this.clownfishGame.focus();
    } else if (this.activeStage.game === 'crossword') {
      this.crosswordGame.focus();
    } else {
      this.stageGame.focus();
    }
  }

  updatePartyTurnBar(lobby) {
    const game = lobby?.game;
    const bar = this.el.partyTurnBar;

    if (!bar) {
      return;
    }

    if (!this.activeStage?.lobbyCode || !game) {
      bar.hidden = true;
      bar.classList.remove('is-my-turn', 'is-handoff');
      this.partyTurnKey = null;
      return;
    }

    if (this.partyLaunching) {
      bar.hidden = false;
      bar.classList.remove('is-my-turn');
      this.el.partyTurnLabel.textContent = 'GET READY';
      this.el.partyTurnNote.textContent = 'The shared game is starting.';
      return;
    }

    const notes = {
      wordle: 'Make one shared guess.',
      zip: 'Trace from the path end to the next checkpoint letter.',
      lingo: 'Answer one shared question.',
      clownfish: 'Answer one shared question.',
      crossword: 'Fill in one whole word. Your turn ends when it is complete.',
    };

    bar.hidden = false;
    const turnKey = `${game.version}:${lobby.turnPlayerName}:${Boolean(lobby.viewer.isTurn)}`;
    const handedOff = this.partyTurnKey && this.partyTurnKey !== turnKey;
    this.partyTurnKey = turnKey;
    bar.classList.toggle('is-my-turn', Boolean(lobby.viewer.isTurn));
    this.el.partyTurnLabel.textContent = lobby.viewer.isTurn
      ? 'YOUR MOVE'
      : `${lobby.turnPlayerName || 'Party member'} IS MOVING`;
    this.el.partyTurnNote.textContent =
      notes[game.kind] || 'Take your move.';

    if (handedOff) {
      bar.classList.remove('is-handoff');
      void bar.offsetWidth;
      bar.classList.add('is-handoff');
    }
  }

  exitPartyStage(lobby) {
    if (this.partyGameVersion === null || !this.activeStage?.lobbyCode) {
      return;
    }

    this.cancelPartyLaunch();
    const lost = Boolean(lobby?.stage);
    this.partyGameVersion = null;
    this.partyGameStartedAt = null;
    this.closeAllDialogs();
    this.deactivateStageGames();
    this.activeStage = null;
    this.activeAttemptId = null;
    this.lobby.setGameWatching(false);
    this.navigate('lobby');
    this.showToast(
      lost
        ? 'Shared game over — the next player can restart'
        : 'Shared game cleared — the party earned a word',
    );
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
    this.hideGoogleRetry();
    this.el.googleSwitch.classList.remove('is-busy');
    this.el.googleSwitch.setAttribute('aria-disabled', 'true');
    this.el.authManualToggle.disabled = true;
    this.el.authManualForm.hidden = true;
    this.el.authManualToggle.hidden = false;
    this.manualFormOpen = false;
    this.setAuthMode('login');
    this.clearAuthForm();
    this.setAuthHint('Checking sign-in…');
    this.setAuthStatus('');
    this.openDialog(this.el.authDialog);

    window.requestAnimationFrame(() => {
      this.updateGoogleSwitchBounds();
      this.el.googleSwitch.focus({ preventScroll: true });
    });

    initializeSupabase().then((init) => {
      if (!this.el.authDialog.open) {
        return;
      }

      this.authReady = Boolean(init.ready);
      this.authUnavailable = init.ready ? '' : init.error || 'Sign-in is unavailable.';
      this.el.googleSwitch.setAttribute('aria-disabled', String(!this.authReady));
      this.el.authManualToggle.disabled = !this.authReady;

      if (this.authReady) {
        this.setAuthHint('Slide or tap Google, or use email & password.');
        this.setAuthStatus(this.oauthError || '');
        this.oauthError = '';
        this.updateGoogleSwitchBounds();
        return;
      }

      this.setAuthHint('Sign-in is not configured.');
      this.setAuthStatus(
        this.authUnavailable || 'Supabase sign-in is unavailable. Try again later.',
        'error',
      );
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
      this.hideGoogleRetry();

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

    if (!this.authReady) {
      error = this.authUnavailable || 'Sign-in is not ready yet. Try again.';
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
      if (this.authMode === 'register') {
        const data = await signUpManual({ name, email, password });

        if (!data?.session) {
          this.authBusy = false;
          this.setAuthFormBusy(false);
          this.setAuthMode('login');
          this.el.authFormError.textContent =
            'Account created. Check your email to confirm it, then log in.';
          return;
        }
      } else {
        await signInManual({ email, password });
      }

      const payload = await fetchSession();

      if (!payload?.authenticated || !payload.user) {
        throw new Error('Signed in, but your Pass Hunt profile could not be loaded.');
      }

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

    const previousPlayerId = this.player?.id || '';
    await this.applyAccount(payload.user, payload.progress, payload.profile);
    const switchedAccount = Boolean(
      previousPlayerId && previousPlayerId !== this.player?.id,
    );

    if (switchedAccount) {
      this.closeAllDialogs();
      this.deactivateStageGames();
      this.lobby?.showIntro();
      this.activeStage = null;
      this.navigate('home', { focus: false });
    }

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
      clearStageFromLocation();
      clearPendingStage();
      this.openStage(stage);
      return;
    }

    if (
      !switchedAccount &&
      intent === 'resume' &&
      this.currentScreen === 'stage' &&
      this.activeStage
    ) {
      this.focusScreen();
      return;
    }

    if (intent === 'scan') {
      this.requestScanFlow();
    } else if (intent === 'lobby') {
      this.openLobby();
    }
  }

  async handleLogout() {
    if (this.authBusy) {
      return;
    }

    // Abandon any live attempt while the old session still authenticates it.
    if (this.activeStage) {
      this.leaveStageNow();
    }

    try {
      await signOutSupabase();
    } catch {
      // Clear the local session even if Supabase is temporarily unreachable.
    }

    this.authenticated = false;
    this.player = null;
    this.progress = { stages: {}, verified: false, verifiedAt: null };
    this.lobby?.deactivate();
    this.lobby?.showIntro();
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

  hideGoogleRetry() {
    if (this.el.googleRetry) {
      this.el.googleRetry.hidden = true;
    }
  }

  showGoogleRetry(message) {
    this.authBusy = false;
    this.el.authManualToggle.disabled = false;
    this.el.googleSwitch.classList.remove('is-busy');
    this.el.googleSwitch.setAttribute('aria-disabled', String(!this.authReady));
    this.el.googleRetry.hidden = false;
    this.setAuthHint('Tap Continue with Google.');
    this.setAuthStatus(
      message || 'Google sign-in could not start. Tap Continue with Google to retry.',
      'error',
    );
    this.resetGoogleSwitch();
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
      startedAt: performance.now(),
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

    if (!activated) {
      this.resetGoogleSwitch();
      return;
    }

    this.activateGoogleLogin();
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

    this.hideGoogleRetry();
    this.authBusy = true;
    this.el.authManualToggle.disabled = true;
    this.el.googleSwitch.setAttribute('aria-checked', 'true');
    this.el.googleSwitch.setAttribute('aria-disabled', 'true');
    this.el.googleSwitch.classList.add('is-busy');
    if (this.pendingStage) {
      savePendingStage(this.pendingStage);
    }

    this.setAuthHint('Redirecting to Google…');
    this.setAuthStatus('Opening Google sign-in…');

    try {
      await signInWithGoogle();
      this.setAuthStatus('Redirecting to Google…');
    } catch (error) {
      this.authBusy = false;
      this.el.authManualToggle.disabled = !this.authReady;
      this.el.googleSwitch.classList.remove('is-busy');
      this.el.googleSwitch.setAttribute('aria-disabled', String(!this.authReady));
      this.showGoogleRetry(
        error.message || 'Google sign-in could not start. Tap Continue with Google to retry.',
      );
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

  startScanFlow(intent = 'solo') {
    if (!this.ensurePlayer()) {
      return;
    }

    this.scanIntent = intent;
    this.updateScanPhotoNotice();
    this.startMusic();
    this.navigate('scan');
  }

  updateScanPhotoNotice() {
    if (!this.el.scanPhotoNotice) {
      return;
    }

    this.el.scanPhotoNotice.textContent = this.player?.checkinPhoto
      ? 'Camera access is only used to scan booth QR codes. Your check-in photo is already saved.'
      : 'Starting the camera also takes a check-in photo for event security. Event staff can see it with your name, phone, and approximate location.';
  }

  startUpdateTimer() {
    window.clearInterval(this.updateTimer);
    this.updateTimer = window.setInterval(() => this.checkForUpdates(), 45000);
    this.checkForUpdates();
  }

  pauseForBackground() {
    this.music.pause();
    document.documentElement.dataset.pageHidden = 'true';
    this.updateMusicPlayerState();
  }

  resumeFromBackground() {
    if (document.hidden) {
      return;
    }

    const wasHidden = document.documentElement.dataset.pageHidden === 'true';
    delete document.documentElement.dataset.pageHidden;

    if (!wasHidden || document.documentElement.dataset.sound === 'off') {
      return;
    }

    this.startMusic();
  }

  startMusic() {
    if (
      document.hidden ||
      document.documentElement.dataset.sound === 'off'
    ) {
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

  navigate(screenName, { focus = true, after = null } = {}) {
    const changed = this.currentScreen !== screenName;
    const navToken = changed ? ++this.navToken : this.navToken;
    const transition = changed ? loadingScreen.playTransition() : null;

    if (screenName !== 'lobby' && screenName !== 'stage') {
      this.cancelPartyLaunch();
    }

    if (this.currentScreen === 'scan' && screenName !== 'scan') {
      this.stopScanner();
    }

    if (this.currentScreen === 'stage' && screenName !== 'stage') {
      this.deactivateStageGames();
    }

    const keepLobbyActive =
      screenName === 'stage' && Boolean(this.activeStage?.lobbyCode);

    if (
      this.currentScreen === 'lobby' &&
      screenName !== 'lobby' &&
      !keepLobbyActive
    ) {
      this.lobby?.deactivate();
    }

    if (screenName === 'lobby' && this.currentScreen === 'stage') {
      this.lobby?.setGameWatching(false);
    }

    for (const screen of this.el.screens) {
      screen.hidden = screen.dataset.screen !== screenName;
    }

    this.currentScreen = screenName;
    document.body.dataset.screen = screenName;

    if (screenName !== 'stage' && this.el.partyTurnBar) {
      this.el.partyTurnBar.hidden = true;
    }

    if (screenName === 'home' || screenName === 'scan') {
      this.checkForUpdates();
    }

    if (screenName === 'scan') {
      window.requestAnimationFrame(() => this.startScanner());
    } else if (screenName === 'pass') {
      this.renderPass();
    } else if (screenName === 'lobby') {
      window.requestAnimationFrame(() => this.lobby?.activate());
    }

    if (focus) {
      window.requestAnimationFrame(() => this.focusScreen());
    }

    if (typeof after === 'function') {
      if (!transition) {
        after();
      } else {
        transition.then(() => {
          if (this.navToken === navToken && this.currentScreen === screenName) {
            after();
          }
        });
      }
    }
  }

  focusScreen() {
    if (this.partyLaunching) {
      return;
    }

    if (this.currentScreen === 'stage') {
      if (this.activeStage?.game === 'zip') {
        this.zipGame.focus();
      } else if (this.activeStage?.game === 'sudoku') {
        this.sudokuGame.focus();
      } else if (this.activeStage?.game === 'clownfish') {
        this.clownfishGame.focus();
      } else if (this.activeStage?.game === 'lingo') {
        this.lingoGame.focus();
      } else if (this.activeStage?.game === 'crossword') {
        this.crosswordGame.focus();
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
    const returnScreen = this.activeStage?.lobbyCode ? 'lobby' : 'home';
    this.abandonActiveAttempt();
    this.closeAllDialogs();
    this.deactivateStageGames();
    this.activeStage = null;
    this.activeAttemptId = null;
    this.partyGameVersion = null;
    this.partyGameStartedAt = null;
    this.lobby.setGameWatching(false);
    this.navigate(returnScreen);
    this.refreshProgress();
  }

  isStagePlaying() {
    if (!this.activeStage) {
      return false;
    }

    if (this.activeStage.lobbyCode) {
      return this.partyGameVersion !== null;
    }

    if (this.activeStage.game === 'zip') {
      return this.zipGame.isPlaying;
    }

    if (this.activeStage.game === 'sudoku') {
      return this.sudokuGame.isPlaying || this.sudokuGame.isFinishing;
    }

    if (this.activeStage.game === 'clownfish') {
      return this.clownfishGame.isPlaying || this.clownfishGame.isFinishing;
    }

    if (this.activeStage.game === 'lingo') {
      return this.lingoGame.isPlaying || this.lingoGame.isFinishing;
    }

    if (this.activeStage.game === 'crossword') {
      return this.crosswordGame.isPlaying;
    }

    return this.stageGame.game?.status === GAME_STATUS.PLAYING;
  }

  isStageRevealing() {
    if (this.activeStage?.lobbyCode) {
      return false;
    }

    if (this.activeStage?.game === 'zip') {
      return false;
    }

    if (this.activeStage?.game === 'sudoku') {
      return this.sudokuGame.isFinishing;
    }

    if (this.activeStage?.game === 'clownfish') {
      return this.clownfishGame.isFinishing;
    }

    if (this.activeStage?.game === 'lingo') {
      return this.lingoGame.isFinishing;
    }

    if (this.activeStage?.game === 'crossword') {
      return false;
    }

    return this.stageGame.isRevealing;
  }

  deactivateStageGames() {
    this.stageGame.deactivate();
    this.zipGame.deactivate();
    this.sudokuGame.deactivate();
    this.clownfishGame.deactivate();
    this.lingoGame.deactivate();
    this.crosswordGame.deactivate();
  }

  abandonActiveAttempt() {
    if (
      this.activeStage &&
      this.player &&
      !this.activeStage.lobbyCode &&
      this.isStagePlaying()
    ) {
      recordStageAbandon(
        this.player,
        this.activeStage,
        this.activeAttemptId,
      );
    }
  }

  requestLeaveStage() {
    if (this.isStageRevealing()) {
      this.showToast('Wait for the result to finish');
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

    if (!this.authenticated || !this.player) {
      this.pendingStage = stage;
      savePendingStage(stage);
      this.openAuthDialog({ intent: 'stage' });
      return;
    }

    clearPendingStage();
    const game = normalizeStageGame(stage.game);
    const partyGame = stage.partyGame || null;
    const partyMode = Boolean(partyGame || stage.partyInit);
    stage.game = game;

    if (stage.random && !partyGame) {
      if (game === 'zip') {
        const challenge = pickZipChallenge(stage.letters, stage.booth);
        stage.word = challenge.word;
        stage.category = challenge.category;
      } else if (game === 'wordle') {
        stage.word = pickRandomWordle(stage.booth);
      }
    }

    this.activeStage = stage;
    this.activeAttemptId = null;
    this.lobbyResult = false;
    this.partyGameVersion = partyGame?.version ?? null;
    this.partyGameStartedAt = partyGame?.startedAt ?? null;
    this.stageGame.deactivate();
    this.zipGame.deactivate();
    this.sudokuGame.deactivate();
    this.clownfishGame.deactivate();
    this.lingoGame.deactivate();
    this.crosswordGame.deactivate();
    this.setChallengeView(game);
    this.el.partyTurnBar.hidden = true;

    if (partyMode) {
      if (game === 'sudoku') {
        this.showToast('Sudoku is solo only for now');
        this.activeStage = null;
        this.navigate('lobby');
        return;
      }

      if (!this.startPartyGame(stage, partyGame)) {
        this.showToast('That party game is not ready on this device');
        this.activeStage = null;
        this.navigate('lobby');
        return;
      }

      this.el.stageBooth.textContent = boothLabel(stage.booth);
      this.el.stageTitle.textContent = stage.title;
      this.refreshStageMeta();
      this.lobby.setGameWatching(true);

      if (partyGame) {
        this.autoOpenedGameAt = partyGame.startedAt;
        this.updatePartyTurnBar(this.lobby.state);
      }

      this.navigate('stage', {
        focus: false,
        after: () => {
          if (this.currentScreen !== 'stage' || this.activeStage !== stage) {
            return;
          }

          if (partyGame) {
            this.updatePartyTurnBar(this.lobby.state);
            this.focusCurrentPartyGame();
          } else {
            this.showWelcome(stage);
          }
        },
      });
      return;
    }

    if (game === 'zip') {
      this.zipGame.start(stage);
    } else if (game === 'sudoku') {
      this.sudokuGame.start();
    } else if (game === 'clownfish') {
      this.clownfishGame.start();
    } else if (game === 'lingo') {
      this.lingoGame.start();
    } else if (game === 'crossword') {
      this.crosswordGame.start(pickCrosswordPuzzle(stage.booth));
    } else {
      this.stageGame.start(stage.word);
    }

    this.el.stageBooth.textContent = boothLabel(stage.booth);
    this.el.stageTitle.textContent = stage.title;
    this.refreshStageMeta();
    this.navigate('stage', {
      focus: false,
      after: () => {
        if (this.currentScreen === 'stage' && this.activeStage === stage) {
          this.showWelcome(stage);
        }
      },
    });
  }

  setChallengeView(game) {
    const isZip = game === 'zip';
    const isSudoku = game === 'sudoku';
    const isClownfish = game === 'clownfish';
    const isLingo = game === 'lingo';
    const isCrossword = game === 'crossword';
    this.el.boardScroll.hidden =
      isZip || isSudoku || isClownfish || isLingo || isCrossword;
    this.el.keyboard.hidden =
      isZip || isSudoku || isClownfish || isLingo || isCrossword;
    this.el.zipStage.hidden = !isZip;
    this.el.sudokuStage.hidden = !isSudoku;
    this.el.clownfishStage.hidden = !isClownfish;
    this.el.lingoStage.hidden = !isLingo;
    this.el.crosswordStage.hidden = !isCrossword;
    this.el.stageAttempts.textContent = isSudoku
      ? 'EASY'
      : isZip
        ? 'ONE PATH'
        : isClownfish
          ? '5 TO WIN'
          : isLingo
            ? '10 IN A ROW'
            : isCrossword
              ? 'FRESH GRID'
              : 'ENDLESS';
  }

  showWelcome(stage) {
    const record = this.progress.stages[stage.id];
    const cleared = typeof record?.code === 'string' && record.code.length > 0;
    const isZip = stage.game === 'zip';
    const isSudoku = stage.game === 'sudoku';
    const isClownfish = stage.game === 'clownfish';
    const isLingo = stage.game === 'lingo';
    const isCrossword = stage.game === 'crossword';
    const isLobby = Boolean(stage.lobbyCode);
    const isPartyInit = Boolean(stage.partyInit);
    const fresh = stage.random !== false;

    this.el.welcomeBooth.textContent = boothLabel(stage.booth);
    this.el.welcomeStatus.textContent = isPartyInit
      ? 'SHARED GAME'
      : isLobby
        ? 'YOUR TURN'
        : cleared
          ? 'ALREADY CLEARED'
          : 'CHECKED IN';
    this.el.welcomeStatus.classList.toggle('chip--ghost', !cleared && !isLobby);
    this.el.welcomeStageName.textContent = stage.title;
    this.el.welcomeAttempts.textContent = isPartyInit
      ? '3 hunters · turns rotate'
      : isSudoku
        ? 'Easy · 9×9 grid'
        : isZip
          ? 'One path'
          : isClownfish
            ? '5 points to win'
            : isLingo
              ? '10 correct to clear'
              : isCrossword
                ? '5 clues · fresh grid'
                : 'Endless tries';
    this.el.welcomeCopy.textContent = isPartyInit
      ? `You’re starting the shared ${stage.game} game for ${stage.lobbyName || 'your party'}. Every member will see the same board, and the turn passes after your move.`
      : isLobby
        ? `You’re playing this booth for ${stage.lobbyName || 'your party'}. Clear it to earn the next shared Pass Word. Your party is collecting one pass together.`
        : cleared
      ? 'You have already cleared this booth. Replay it for fun, or take your Pass Word to the final gate.'
      : isSudoku
        ? `You’re checked in. ${fresh ? 'A fresh 9×9 grid every run. ' : ''}Fill every row, column, and 3×3 box with 1–9. Conflicting numbers turn red, so you can correct them without losing the run.`
        : isZip
          ? `You’re checked in. ${fresh ? 'A fresh word every run. ' : ''}Start at the green letter, fill every cell, and make the checkpoint letters spell an English word. Use Hint if you get stuck.`
          : isClownfish
            ? `You’re checked in. ${fresh ? 'A fresh run every time. ' : ''}Answer one-word questions: correct answers dive deeper, misses and timeouts float you up. Reach 5 points to clear the run.`
            : isLingo
              ? `You’re checked in. ${fresh ? 'Fresh questions every run. ' : ''}Answer all 10 language questions correctly. One wrong answer ends the run — there is no timer, so take your time.`
              : isCrossword
                ? `You’re checked in. ${fresh ? 'A fresh interlocking grid every run. ' : ''}Read each clue, tap a square or clue, and type the answer. Shared letters must match where answers cross. Wrong letters are marked when the grid is full, and you can keep fixing them until it is complete.`
                : `You’re checked in. ${fresh ? 'A fresh word every run. ' : ''}Keep guessing until you find the five-letter word. There is no guess limit.`;
    this.el.welcomeStart.textContent = isPartyInit
      ? 'Start shared game'
      : isLobby
        ? 'Take your turn'
        : cleared
          ? 'Replay booth'
      : isSudoku
        ? 'Start the grid'
        : isZip
          ? 'Start the zip'
          : isClownfish
            ? 'Start the dive'
            : isLingo
              ? 'Start the streak'
              : isCrossword
                ? 'Start the crossword'
                : 'Start the word';
    this.el.welcomeStart.dataset.label = this.el.welcomeStart.textContent;
    this.el.welcomeStart.disabled = false;
    this.el.welcomePass.hidden = !cleared || isLobby;
    this.openDialog(this.el.welcomeDialog);
  }

  async startFromWelcome() {
    if (!this.activeStage || !this.player || this.el.welcomeStart.disabled) {
      return;
    }

    const label = this.el.welcomeStart.dataset.label || this.el.welcomeStart.textContent;
    this.el.welcomeStart.disabled = true;
    this.el.welcomeStart.textContent = this.activeStage.lobbyCode
      ? 'Starting your turn…'
      : 'Checking in…';

    let payload;

    if (this.activeStage.lobbyCode) {
      const gameState = this.captureActivePartyState();

      if (!gameState) {
        this.el.welcomeStart.disabled = false;
        this.el.welcomeStart.textContent = label;
        this.showToast('The shared game could not be prepared.');
        return;
      }

      payload = await this.lobby.startStage({
        word: this.activeStage.word || null,
        category: this.activeStage.category || null,
        gameState,
      });
    } else {
      payload = await recordStageStart(this.player, this.activeStage);
    }

    if (!payload) {
      this.el.welcomeStart.disabled = false;
      this.el.welcomeStart.textContent = label;

      if (this.activeStage?.lobbyCode) {
        this.el.welcomeDialog.close();
        this.deactivateStageGames();
        this.activeStage = null;
        this.activeAttemptId = null;
        this.navigate('lobby');
        return;
      }

      this.showToast(
        'This booth could not be registered on the server. Ask the host — this run may not count.',
      );
      return;
    }

    if (this.activeStage?.lobbyCode) {
      const game = payload.lobby?.game;

      if (!game) {
        this.el.welcomeDialog.close();
        this.deactivateStageGames();
        this.activeStage = null;
        this.activeAttemptId = null;
        this.partyGameVersion = null;
        this.navigate('lobby');
        this.showToast('The shared game could not be started.');
        return;
      }

      this.activeAttemptId = null;
      this.el.welcomeDialog.close();
      this.partyGameVersion = game.version;
      this.partyGameStartedAt = game.startedAt;
      this.activeStage.partyGame = game;
      this.autoOpenedGameAt = game.startedAt;
      this.startMusic();
      this.launchPartyGame(payload.lobby);
      return;
    }

    this.activeAttemptId = payload.attemptId || null;
    this.el.welcomeDialog.close();
    this.startMusic();

    if (this.activeStage?.game === 'zip') {
      this.zipGame.focus();
    } else if (this.activeStage?.game === 'sudoku') {
      this.sudokuGame.focus();
    } else if (this.activeStage?.game === 'clownfish') {
      this.clownfishGame.begin();
    } else if (this.activeStage?.game === 'lingo') {
      this.lingoGame.begin();
    } else if (this.activeStage?.game === 'crossword') {
      this.crosswordGame.begin();
    } else {
      this.stageGame.focus();
    }
  }

  startScanner() {
    if (this.currentScreen !== 'scan') {
      return;
    }

    if (this.shouldCaptureScanCheckin()) {
      this.captureScanCheckin().finally(() => {
        if (this.currentScreen === 'scan') {
          this.beginScanner();
        }
      });
      return;
    }

    this.beginScanner();
  }

  beginScanner() {
    this.updateScannerState({ status: 'starting', message: 'Starting camera…' });
    this.scanner.start();
  }

  shouldCaptureScanCheckin() {
    return Boolean(
      this.authenticated &&
        this.player &&
        !this.player.checkinPhoto &&
        !this.scanCheckinAttempted &&
        window.isSecureContext &&
        navigator.mediaDevices?.getUserMedia,
    );
  }

  async captureScanCheckin() {
    this.scanCheckinAttempted = true;
    this.el.scannerCheckin.hidden = false;
    this.el.scannerCheckinCount.textContent = '2';
    this.updateScannerState({
      status: 'starting',
      message: 'Taking your check-in photo…',
    });

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 720 },
          height: { ideal: 720 },
        },
      });

      if (this.currentScreen !== 'scan') {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      this.scanCheckinStream = stream;
      this.el.scannerVideo.srcObject = stream;
      this.el.scannerVideo.muted = true;
      this.el.scannerVideo.playsInline = true;
      await this.el.scannerVideo.play();

      for (const count of [2, 1]) {
        if (this.currentScreen !== 'scan') {
          return;
        }
        this.el.scannerCheckinCount.textContent = String(count);
        await new Promise((resolve) => window.setTimeout(resolve, 700));
      }

      this.el.scannerCheckinCount.textContent = '✓';
      const photo = this.captureScanCheckinFrame();

      if (!photo) {
        return;
      }

      const payload = await saveCheckin({ photo });
      this.player = updatePlayerCheckin(this.player, {
        phone: payload?.profile?.phone || this.player.phone,
        fullName: payload?.profile?.fullName || this.player.fullName,
        gmail: payload?.profile?.gmail || this.player.gmail,
        gmailName: payload?.profile?.gmailName || this.player.gmailName,
        checkin: payload?.profile?.checkin || this.player.checkin,
        checkinPhoto: Boolean(payload?.profile?.photo),
      });
      this.updateScanPhotoNotice();
      this.showToast('Check-in photo saved');
    } catch {
      // Camera denial or failure should never block QR scanning.
    } finally {
      this.stopScanCheckinStream();
      this.el.scannerCheckin.hidden = true;
      if (this.el.scannerVideo.srcObject) {
        this.el.scannerVideo.srcObject = null;
      }
    }
  }

  captureScanCheckinFrame() {
    const video = this.el.scannerVideo;
    const width = video.videoWidth;
    const height = video.videoHeight;

    if (!width || !height) {
      return '';
    }

    const size = Math.min(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 480;
    const context = canvas.getContext('2d');

    if (!context) {
      return '';
    }

    context.drawImage(
      video,
      (width - size) / 2,
      (height - size) / 2,
      size,
      size,
      0,
      0,
      480,
      480,
    );
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  stopScanCheckinStream() {
    if (!this.scanCheckinStream) {
      return;
    }

    this.scanCheckinStream.getTracks().forEach((track) => track.stop());
    this.scanCheckinStream = null;
  }

  stopScanner() {
    this.stopScanCheckinStream();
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

    if (this.scanIntent === 'lobby') {
      this.scanIntent = 'solo';
      this.navigate('lobby');
      this.lobby
        ?.selectStage(stage.booth)
        .then((selected) => {
          if (!selected) {
            this.navigate('lobby');
          }
        });
      return true;
    }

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

    if (!file.type.startsWith('image/')) {
      this.updateScannerState({
        status: 'error',
        message: 'Choose an image file that contains a booth QR.',
      });
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      this.updateScannerState({
        status: 'error',
        message: 'Choose a QR image under 20 MB.',
      });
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

  openCodeDialog(intent = 'solo') {
    this.codeIntent = intent;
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

  async handleCodeSubmit(event) {
    event.preventDefault();
    const value = this.el.codeInput.value;
    this.el.codeSubmit.disabled = true;

    let stage = null;
    const booth = await resolveBoothCode(value);

    if (booth) {
      const game = normalizeStageGame(booth.game);
      stage = {
        id: booth.id,
        booth: booth.id,
        game,
        letters: game === 'zip' ? Number(booth.letters) || 5 : 5,
        random: !booth.word,
        title: booth.title,
        ...(booth.word ? { word: String(booth.word).toUpperCase() } : {}),
      };
    } else {
      stage = parseStageInput(value);
    }

    if (!stage) {
      this.el.codeError.textContent =
        'Check the code. Enter the booth code printed under the QR, the booth ID, or use a code like W1-W, W2-Z6, W3-S, W4-C, W5-L, or W6-X.';
      this.el.codeInput.setAttribute('aria-invalid', 'true');
      this.el.codeInput.focus();
      this.el.codeSubmit.disabled = this.el.codeInput.value.trim().length < 3;
      return;
    }

    this.el.codeDialog.close();
    this.startMusic();

    if (this.codeIntent === 'lobby') {
      this.codeIntent = 'solo';
      this.navigate('lobby');
      const selected = await this.lobby?.selectStage(stage.booth);

      if (!selected) {
        this.navigate('lobby');
      }

      return;
    }

    this.openStage(stage);
  }

  handleStageFinish(outcome) {
    if (!this.activeStage) {
      return;
    }

    if (this.activeStage.lobbyCode) {
      this.handleLobbyStageFinish(outcome);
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

    this.beginWinCelebration();
    const record = this.recordCompletion(this.activeStage);
    this.currentCode = record.code;
    this.resultWon = true;
    this.refreshProgress();
    this.refreshStageMeta();

    if (this.player) {
      recordStageFinish(
        this.player,
        this.activeStage,
        {
          won: true,
          code: record.code,
          tries: outcome.tries,
          foundWord: outcome.foundWord ?? null,
        },
        this.activeAttemptId,
      ).then((payload) => {
        if (!payload && this.authenticated) {
          this.showToast(
            'This clear was saved on this device but not on the server. Show it to the host.',
          );
        }
      });
    }

    const stage = this.activeStage;
    this.showWinPopup(stage, () => this.showWinResult(outcome, record));
  }

  beginWinCelebration() {
    this.winCelebrationAt = Date.now();
    this.winPopupPending = true;
  }

  showWinPopup(stage, show) {
    const wait = Math.max(0, WIN_CELEBRATION_MS - (Date.now() - this.winCelebrationAt));

    window.setTimeout(() => {
      this.winPopupPending = false;

      if (this.activeStage === stage) {
        show();
      }
    }, wait);
  }

  handleStageGuess(outcome) {
    if (!this.activeStage || !this.player || this.activeStage.lobbyCode) {
      return;
    }

    recordStageGuess(
      this.player,
      this.activeStage,
      outcome.word,
      this.activeAttemptId,
    );
  }

  handleLobbyStageFinish(outcome) {
    const stage = this.activeStage;

    if (!stage?.lobbyCode) {
      return;
    }

    if (!outcome.won) {
      this.currentCode = null;
      this.resultWon = false;
      this.lobbyResult = false;
      this.showLossResult(outcome);
      return;
    }

    this.beginWinCelebration();
    this.lobby.finishStage({
      won: true,
      tries: outcome.tries,
      foundWord: outcome.foundWord ?? null,
    }).then((payload) => {
      if (this.activeStage !== stage) {
        this.winPopupPending = false;
        return;
      }

      if (!payload?.lobby) {
        this.winPopupPending = false;
        this.showToast('The party result could not be saved. Try the booth again.');
        this.lobbyResult = true;
        this.el.resultMark.dataset.state = 'lost';
        this.el.resultMark.innerHTML =
          '<svg class="icon"><use href="#icon-x"></use></svg>';
        this.el.resultKicker.textContent = 'PARTY RESULT NOT SAVED';
        this.el.resultTitle.textContent = 'Could not save this turn';
        this.el.resultText.textContent =
          'The booth was cleared on this device, but the party did not record it. Go back and take the booth again.';
        this.el.resultCodeWrap.hidden = true;
        this.el.resultAnswerWrap.hidden = true;
        this.el.resultPrimary.textContent = 'Back to the party';
        this.el.resultSecondary.hidden = true;
        this.el.resultHome.hidden = true;
        this.openDialog(this.el.resultDialog);
        return;
      }

      this.currentCode = null;
      this.resultWon = true;
      this.showWinPopup(stage, () => {
        this.lobbyResult = true;
        this.showLobbyWinResult(outcome, payload, stage.game);
      });
    });
  }

  showLobbyWinResult(outcome, payload, game = this.activeStage?.game) {
    const lobby = payload.lobby;
    const isZip = game === 'zip';
    const isSudoku = game === 'sudoku';
    const isClownfish = game === 'clownfish';
    const isLingo = game === 'lingo';
    const isCrossword = game === 'crossword';
    const earned = payload.earnedWord ? String(payload.earnedWord).toUpperCase() : null;
    const complete = lobby.status === 'complete';

    this.el.resultMark.dataset.state = 'won';
    this.el.resultMark.innerHTML =
      '<svg class="icon"><use href="#icon-check"></use></svg>';
    this.el.resultKicker.textContent = 'PARTY BOOTH CLEARED';
    this.el.resultTitle.textContent = 'Great job!';
    this.el.resultText.textContent = earned
      ? `“${earned}” is now on the party pass. ${lobby.collected.length} of ${
          lobby.wordsRequired || 5
        } words collected.${complete ? ' The party pass is complete — your certificates are ready in the lobby.' : ''}`
      : `This booth was already on the party pass. ${
          isSudoku
            ? 'The grid is complete.'
            : isZip
              ? `You traced ${outcome.foundWord || outcome.answer}.`
              : isClownfish
                ? 'You reached five points.'
                : isLingo
                  ? 'You completed the streak.'
                  : isCrossword
                    ? 'The grid is complete.'
                    : 'Your turn is done.'
        }`;
    this.el.resultCodeWrap.hidden = true;
    this.el.resultAnswerWrap.hidden = true;
    this.el.resultPrimary.textContent = 'Back to the party';
    this.el.resultSecondary.hidden = true;
    this.el.resultHome.hidden = true;
    this.openDialog(this.el.resultDialog);
  }

  recordCompletion(stage) {
    const existing = this.progress.stages[stage.id];

    if (typeof existing?.code === 'string' && existing.code.length > 0) {
      return { code: existing.code, isNew: false };
    }

    this.player = ensurePassPhrase(this.player);
    const words = this.player.passPhrase;
    const collected = stageList(this.progress);

    if (collected.length >= 5) {
      return { code: null, isNew: false, full: true };
    }

    const used = new Map();

    for (const entry of collected) {
      const word = String(entry.code ?? '').toLowerCase();
      used.set(word, (used.get(word) ?? 0) + 1);
    }

    const code = words.find(
      (word) =>
        (used.get(word) ?? 0) < words.filter((candidate) => candidate === word).length,
    );

    if (!code) {
      return { code: null, isNew: false, full: true };
    }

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
    const isClownfish = this.activeStage?.game === 'clownfish';
    const isLingo = this.activeStage?.game === 'lingo';
    const isCrossword = this.activeStage?.game === 'crossword';
    const tries = outcome.tries;
    const mistakes = outcome.mistakes ?? 0;
    this.el.resultMark.dataset.state = 'won';
    this.el.resultMark.innerHTML =
      '<svg class="icon"><use href="#icon-check"></use></svg>';
    this.el.resultKicker.textContent = isSudoku
      ? 'SUDOKU COMPLETE'
      : isZip
        ? 'WORD ZIP COMPLETE'
        : isClownfish
          ? 'CLOWNFISH RUN COMPLETE'
          : isLingo
            ? 'LINGO RUN COMPLETE'
            : isCrossword
              ? 'CROSSWORD COMPLETE'
              : 'BOOTH CLEARED';
    this.el.resultTitle.textContent = record.full
      ? 'Pass already complete'
      : record.isNew
        ? 'Great job!'
        : 'Already cleared';

    if (record.full) {
      this.el.resultText.textContent =
        'Your five Pass Words are already collected. This booth still counts on the leaderboard.';
    } else if (record.isNew && isSudoku) {
      const mistakeText =
        mistakes === 0
          ? 'with no mistakes'
          : `with ${mistakes} ${mistakes === 1 ? 'mistake' : 'mistakes'}`;
      this.el.resultText.textContent = `Grid complete ${mistakeText}. This Pass Word is now on your pass.`;
    } else if (record.isNew && isZip) {
      this.el.resultText.textContent = `You traced ${outcome.foundWord || outcome.answer}. This Pass Word is now on your pass.`;
    } else if (record.isNew && isClownfish) {
      const questionText = tries === 1 ? '1 question' : `${tries} questions`;
      this.el.resultText.textContent = `You dived to five points in ${questionText}. This Pass Word is now on your pass.`;
    } else if (record.isNew && isLingo) {
      this.el.resultText.textContent =
        'Ten correct answers in a row. This Pass Word is now on your pass.';
    } else if (record.isNew && isCrossword) {
      const mistakeText =
        mistakes === 0
          ? 'with no mistakes'
          : `with ${mistakes} ${mistakes === 1 ? 'mistake' : 'mistakes'}`;
      this.el.resultText.textContent = `Crossword complete ${mistakeText}. This Pass Word is now on your pass.`;
    } else if (record.isNew) {
      this.el.resultText.textContent = `You got it in ${tries} ${tries === 1 ? 'try' : 'tries'}. This Pass Word is now on your pass.`;
    } else {
      this.el.resultText.textContent = 'This booth is already on your pass. Your Pass Word is still safe.';
    }

    this.el.resultCodeWrap.hidden = Boolean(record.full);
    this.el.resultAnswerWrap.hidden = true;

    if (!record.full) {
      this.renderCode(record.code);
    }
    this.el.resultPrimary.textContent = 'Scan next booth';
    this.el.resultSecondary.hidden = false;
    this.el.resultSecondary.textContent = 'View pass';
    this.el.resultHome.hidden = false;
    this.openDialog(this.el.resultDialog);
  }

  showLossResult(outcome) {
    const isLingo = this.activeStage?.game === 'lingo';
    this.el.resultMark.dataset.state = 'lost';
    this.el.resultMark.innerHTML = '<svg class="icon"><use href="#icon-x"></use></svg>';

    if (isLingo) {
      const round = Math.min(
        10,
        Math.max(1, Number(outcome.round) || Number(outcome.tries) || 1),
      );
      this.el.resultKicker.textContent = 'GAME OVER';
      this.el.resultTitle.textContent = 'One wrong answer';
      this.el.resultText.textContent = `You fell at question ${round} of 10. The correct answer was “${
        outcome.answer || 'unknown'
      }”. Answer all ten correctly to claim the Pass Word.`;
      this.el.resultCodeWrap.hidden = true;
      this.el.resultAnswerWrap.hidden = true;
      this.el.resultPrimary.textContent = 'Retry from question 1';
      this.el.resultSecondary.hidden = true;
      this.el.resultHome.hidden = false;
      this.refreshStageMeta();
      this.openDialog(this.el.resultDialog);
      return;
    }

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
    if (this.lobbyResult) {
      this.el.resultDialog.close();
      this.deactivateStageGames();
      this.activeStage = null;
      this.activeAttemptId = null;
      this.lobbyResult = false;
      this.navigate('lobby');
      this.startMusic();
      return;
    }

    if (this.resultWon) {
      this.el.resultDialog.close();
      this.deactivateStageGames();
      this.activeStage = null;
      this.startScanFlow();
      return;
    }

    this.retryStage();
  }

  async retryStage() {
    if (!this.activeStage || !this.player) {
      this.el.resultDialog.close();
      this.goHome(true);
      return;
    }

    if (this.el.resultPrimary.disabled) {
      return;
    }

    if (this.activeStage.lobbyCode) {
      this.lobbyResult = false;
      this.el.resultDialog.close();
      this.restartActiveGame();
      return;
    }

    this.el.resultPrimary.disabled = true;
    this.el.resultPrimary.textContent = 'Checking in…';

    const payload = await recordStageStart(this.player, this.activeStage);

    this.el.resultPrimary.disabled = false;
    this.el.resultPrimary.textContent = 'Try again';

    if (!payload) {
      this.showToast('Another try could not be started on the server. Try again.');
      return;
    }

    this.activeAttemptId = payload.attemptId || null;
    this.el.resultDialog.close();
    this.restartActiveGame();
  }

  restartActiveGame() {
    if (!this.activeStage) {
      return;
    }

    if (this.activeStage.game === 'zip') {
      this.zipGame.start(this.activeStage);
      this.zipGame.focus();
    } else if (this.activeStage.game === 'sudoku') {
      this.sudokuGame.start();
      this.sudokuGame.focus();
    } else if (this.activeStage.game === 'clownfish') {
      this.clownfishGame.start();
      this.clownfishGame.begin();
    } else if (this.activeStage.game === 'lingo') {
      this.lingoGame.start();
      this.lingoGame.begin();
    } else if (this.activeStage.game === 'crossword') {
      this.crosswordGame.start(pickCrosswordPuzzle(this.activeStage.booth));
      this.crosswordGame.begin();
    } else {
      this.stageGame.start(this.activeStage.word);
      this.stageGame.focus();
    }

    this.refreshStageMeta();
    this.startMusic();
    this.focusScreen();
  }

  openPass(force = false) {
    if (!this.authenticated || !this.player) {
      this.openAuthDialog({ intent: 'home' });
      return;
    }

    if (this.activeStage?.lobbyCode) {
      this.leaveStageNow();
      return;
    }

    if (!force && this.isStageRevealing()) {
      this.showToast('Wait for the result to finish');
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
    const allStages = stageList(this.progress);
    const stages = allStages.slice(0, 5);
    const hasCodes = allStages.length > 0;

    this.el.passTicket.hidden = !hasCodes;
    this.el.passEmpty.hidden = hasCodes;
    this.el.passActions.hidden = !hasCodes;
    this.el.passNote.hidden = !hasCodes;
    this.el.passSentence.hidden = true;
    this.el.passCertificate.hidden = true;
    this.el.passCodes.replaceChildren();

    if (this.el.passPrint) {
      this.el.passPrint.disabled = true;
    }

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
      title.textContent = stage.title || `Pass Hunt ${stage.id}`;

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

  getPassWords(stages = stageList(this.progress)) {
    const collected = stages
      .slice(0, 5)
      .map((stage) => String(stage?.code ?? '').trim().toLowerCase())
      .filter(Boolean);

    if (collected.length < 5) {
      return collected;
    }

    return normalizePassPhrase(this.player?.passPhrase) ?? collected;
  }

  renderPassSentence(stages) {
    const words = this.getPassWords(stages);
    const enough = words.length === 5;
    const verified = Boolean(this.progress.verified) && enough;

    this.el.passSentence.hidden = !enough;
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
    this.el.passCertificate.hidden = !verified;
    this.el.passSentenceStatus.classList.toggle('is-success', verified);
    this.el.passSentenceStatus.classList.remove('is-error');
    this.updateSentenceCount();

    if (verified) {
      if (!this.progress.verifiedAt) {
        this.progress.verifiedAt = new Date().toISOString();
        saveProgress(this.progress);
      }

      this.el.passSentenceStatus.textContent = 'Sentence verified. Your certificate is ready.';
      this.renderCertificate(words);
    } else if (enough) {
      this.el.passSentenceStatus.textContent =
        'Five Pass Words collected. Build the sentence in any order; punctuation is optional.';
    }
  }

  updateSentenceCount() {
    const count = (this.el.passSentenceInput.value.match(/[a-z]+/gi) ?? []).length;

    this.el.passSentenceCount.textContent = `${count} of 5 words`;
    this.el.passSentenceCount.classList.toggle('is-complete', count === 5);
    this.el.passSentenceCount.classList.toggle('is-over', count > 5);
  }

  handleSentenceSubmit(event) {
    event.preventDefault();
    const stages = stageList(this.progress).slice(0, 5);
    const words = this.getPassWords(stages);

    if (words.length !== 5) {
      return;
    }

    if (sentenceMatches(words, this.el.passSentenceInput.value)) {
      this.progress.verified = true;
      this.progress.verifiedAt = this.progress.verifiedAt || new Date().toISOString();
      saveProgress(this.progress);
      this.renderPassSentence(stages);
      this.showToast('Certificate ready');
      const reduceMotion =
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      window.requestAnimationFrame(() => {
        this.el.passCertificate.scrollIntoView({
          behavior: reduceMotion ? 'auto' : 'smooth',
          block: 'center',
        });
      });
      return;
    }

    const typed = (this.el.passSentenceInput.value.match(/[a-z]+/gi) ?? []).length;
    this.el.passSentenceError.textContent =
      typed === 5
        ? 'Those words do not match your five Pass Words. Check the words and try again.'
        : `Add exactly five words. You wrote ${typed}.`;
    this.el.passSentenceInput.setAttribute('aria-invalid', 'true');
    this.el.passSentenceStatus.classList.add('is-error');
    this.el.passSentenceInput.focus();
  }

  async renderCertificate(words = this.getPassWords()) {
    if (!this.progress.verified || words.length !== 5) {
      return false;
    }

    const token = ++this.certificateToken;
    const stages = stageList(this.progress).slice(0, 5);
    const serial = passSerial(stages);
    const name = this.player?.name || 'Hunter';
    const issuedAt = new Date(this.progress.verifiedAt || Date.now());
    const date = Number.isNaN(issuedAt.getTime()) ? new Date() : issuedAt;
    const dateLabel = new Intl.DateTimeFormat('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(date);

    this.el.passCertificateCopy.textContent = `Solo certificate issued to ${name} by Pass Hunt on ${dateLabel}.`;
    this.el.passCertificateCanvas.setAttribute(
      'aria-label',
      `Pass Hunt solo completion certificate for ${name}, issued ${dateLabel}`,
    );

    try {
      await drawCertificate(this.el.passCertificateCanvas, {
        name,
        date,
        serial,
        words,
        mode: 'solo',
      });
    } catch {
      if (token === this.certificateToken) {
        this.el.passCertificate.hidden = true;
        this.showToast('The certificate could not be drawn on this device.');
      }

      return false;
    }

    return token === this.certificateToken;
  }

  async handleCertificateDownload() {
    const stages = stageList(this.progress).slice(0, 5);
    const words = this.getPassWords(stages);

    if (!this.progress.verified || words.length !== 5) {
      return;
    }

    try {
      if (!(await this.renderCertificate(words))) {
        throw new Error('The certificate is not ready.');
      }

      await downloadCertificate(
        this.el.passCertificateCanvas,
        certificateFileName(passSerial(stages, 'solo'), 'solo'),
      );
      this.showToast('Certificate downloaded');
    } catch {
      this.showToast('The certificate could not be downloaded.');
    }
  }

  async loadPassQr(stages) {
    const token = this.passToken;
    this.el.passQrWrap.hidden = false;
    this.el.passQrWrap.classList.add('is-loading');
    this.el.passQr.removeAttribute('src');

    if (this.el.passPrint) {
      this.el.passPrint.disabled = true;
    }

    try {
      const url = await makeQrDataUrl(createPassPayload(stages), {
        cellSize: 5,
        margin: 4,
      });

      if (token !== this.passToken) {
        return;
      }

      this.el.passQr.src = url;

      try {
        await this.el.passQr.decode();
      } catch {
        // Some browsers cannot decode data URLs; print still works once the image loads.
      }

      if (token !== this.passToken) {
        return;
      }

      this.el.passQrWrap.classList.remove('is-loading');

      if (this.el.passPrint) {
        this.el.passPrint.disabled = false;
      }
    } catch {
      if (token !== this.passToken) {
        return;
      }

      this.el.passQrWrap.classList.remove('is-loading');
      this.el.passQrWrap.hidden = true;
    }
  }

  refreshProgress() {
    const stages = this.authenticated ? stageList(this.progress) : [];
    const count = Math.min(stages.length, 5);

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

    for (const stage of stages.slice(0, 5)) {
      const chip = document.createElement('span');
      chip.className = 'code-chip';

      const booth = document.createElement('span');
      booth.textContent = stage.id;

      chip.append(booth, document.createTextNode(stage.code));
      this.el.homeCodeChips.append(chip);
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
    } else if (this.activeStage?.game === 'clownfish') {
      this.el.stageState.innerHTML = '<span class="live-dot"></span> DIVE TO FIVE';
    } else if (this.activeStage?.game === 'lingo') {
      this.el.stageState.innerHTML = '<span class="live-dot"></span> TEN IN A ROW';
    } else if (this.activeStage?.game === 'crossword') {
      this.el.stageState.innerHTML = '<span class="live-dot"></span> READ THE CLUES';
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

  buildHelpSudoku() {
    const grid = this.el.helpSudokuGrid;

    if (!grid || grid.childElementCount) {
      return;
    }

    for (let boxRow = 0; boxRow < 3; boxRow += 1) {
      for (let boxCol = 0; boxCol < 3; boxCol += 1) {
        const box = document.createElement('div');
        box.className = 'help-sudoku-box';

        if (boxRow === 0 && boxCol === 0) {
          box.classList.add('is-focus');
        }

        for (let row = 0; row < 3; row += 1) {
          for (let col = 0; col < 3; col += 1) {
            const gridRow = boxRow * 3 + row;
            const gridCol = boxCol * 3 + col;
            const cell = document.createElement('span');
            cell.className = 'help-sudoku-cell';
            cell.textContent = String(
              ((gridRow * 3 + Math.floor(gridRow / 3) + gridCol) % 9) + 1,
            );
            box.append(cell);
          }
        }

        grid.append(box);
      }
    }
  }

  openHelp(mode = 'general') {
    const game = ['wordle', 'zip', 'sudoku', 'clownfish', 'lingo', 'crossword'].includes(mode)
      ? mode
      : 'general';
    const content = HELP_CONTENT[game];
    this.buildHelpSudoku();

    if (this.el.helpKicker) {
      this.el.helpKicker.textContent = content.kicker;
    }

    if (this.el.helpTitle) {
      this.el.helpTitle.textContent = content.title;
    }

    if (this.el.helpLead) {
      this.el.helpLead.textContent = content.lead;
    }

    for (const panel of this.el.helpPanels) {
      panel.hidden = panel.dataset.helpPanel !== game;
    }

    if (this.el.helpDialog) {
      this.el.helpDialog.dataset.mode = game;
    }

    this.openDialog(this.el.helpDialog);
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



const PENDING_STAGE_KEY = 'passhunt.pendingStage.v1';

function savePendingStage(stage) {
  try {
    window.sessionStorage.setItem(PENDING_STAGE_KEY, JSON.stringify(stage));
  } catch {
    // The URL still carries the stage if session storage is unavailable.
  }
}

function takePendingStage() {
  try {
    const raw = window.sessionStorage.getItem(PENDING_STAGE_KEY);
    window.sessionStorage.removeItem(PENDING_STAGE_KEY);

    if (!raw) {
      return null;
    }

    const stage = JSON.parse(raw);
    const booth = String(stage?.booth || '').trim().toUpperCase();

    if (!/^[A-Z0-9][A-Z0-9_-]{0,15}$/.test(booth)) {
      return null;
    }

    const game = ['wordle', 'zip', 'sudoku', 'clownfish', 'lingo', 'crossword'].includes(
      stage.game,
    )
      ? stage.game
      : 'wordle';

    if (!stage.random && !/^[A-Z]{5}$/.test(String(stage.word || '').toUpperCase())) {
      return null;
    }

    return {
      ...stage,
      id: booth,
      booth,
      game,
      title: String(stage.title || `Pass Hunt ${booth}`).slice(0, 48),
    };
  } catch {
    return null;
  }
}

function clearPendingStage() {
  try {
    window.sessionStorage.removeItem(PENDING_STAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}

function takeOAuthError() {
  try {
    const search = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const error =
      search.get('error_description') ||
      hash.get('error_description') ||
      search.get('error') ||
      hash.get('error');

    if (!error) {
      return '';
    }

    const url = new URL(window.location.href);
    for (const key of ['error', 'error_description', 'error_code', 'error_uri']) {
      url.searchParams.delete(key);
    }
    url.hash = '';
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    return String(error).replace(/\+/g, ' ');
  } catch {
    return '';
  }
}



const HELP_CONTENT = Object.freeze({
  general: {
    kicker: 'THE RULES',
    title: 'Find the words. Lets play.',
    lead: 'Scan in and solve the challenge solo, or open Party mode to find one shared pass with your group.',
  },
  wordle: {
    kicker: 'WORDLE BOOTH',
    title: 'Find the five-letter word.',
    lead: 'Green, yellow, and grey tiles show how close each guess is.',
  },
  zip: {
    kicker: 'WORD ZIP BOOTH',
    title: 'Trace one path.',
    lead: 'Fill every cell once and make the checkpoint letters spell a word.',
  },
  sudoku: {
    kicker: 'SUDOKU BOOTH',
    title: 'Complete the grid.',
    lead: 'Fill every row, column, and 3×3 box with the digits 1–9.',
  },
  clownfish: {
    kicker: 'CLOWNFISH RUN',
    title: 'Dive to five.',
    lead: 'One-word answers. Correct answers dive deeper, misses float up, and five points wins.',
  },
  lingo: {
    kicker: 'LINGO RUN',
    title: 'Ten in a row.',
    lead: 'Ten multiple-choice language questions. One wrong answer ends the run. There is no timer.',
  },
  crossword: {
    kicker: 'CROSSWORD BOOTH',
    title: 'Read the clues. Fill the grid.',
    lead: 'Four or five interlocking answers, a fresh grid every run, and no way to lose.',
  },
});

function shuffleTracks(tracks) {
  const shuffled = [...tracks];

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }

  return shuffled;
}

function trackTitle(track) {
  if (track?.title) {
    return String(track.title);
  }

  return String(track?.name || 'Music').replace(/\.[^.]+$/, '') || 'Music';
}

function boothLabel(booth) {
  const value = String(booth ?? '').trim().toUpperCase();
  return /^BOOTH(?:[_-]|\d|$)/.test(value) ? value : `BOOTH ${value}`;
}

function normalizeStageGame(value) {
  const game = String(value ?? '').toLowerCase();
  return game === 'zip' ||
    game === 'sudoku' ||
    game === 'clownfish' ||
    game === 'lingo' ||
    game === 'crossword'
    ? game
    : 'wordle';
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
