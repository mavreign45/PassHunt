import {
  closeParty as closePartyRequest,
  createParty,
  fetchCurrentLobby,
  fetchParty,
  finishPartyTurn,
  joinParty,
  leaveParty as leavePartyRequest,
  movePartyGame,
  passPartyTurn,
  selectPartyBooth,
  startPartyTurn,
} from './api.js';
import {
  certificateFileName,
  downloadCertificate,
  drawCertificate,
  formatCertificateName,
} from './certificate.js';
import { createPassSentence } from './passphrase.js';
import { passSerial } from './qr.js';

const LOBBY_CODE_PATTERN = /^[A-Z0-9]{6}$/;
const BOOTH_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,15}$/;
const PENDING_BOOTH_KEY = 'passhunt.pendingBooth.v1';
const POLL_INTERVAL = 2500;
const GAME_POLL_INTERVAL = 1200;
const GAME_LABELS = {
  wordle: 'Wordle',
  zip: 'Word Zip',
  sudoku: 'Sudoku',
  clownfish: 'Clownfish Run',
  lingo: 'Lingo Run',
  crossword: 'Crossword',
};

export class LobbyManager {
  constructor(callbacks = {}) {
    this.callbacks = {
      getPlayer: () => null,
      isAuthenticated: () => false,
      requestAuth: () => {},
      playStage: () => {},
      requestScan: () => {},
      requestCode: () => {},
      copyText: () => {},
      toast: () => {},
      onUpdate: () => {},
      onComplete: () => {},
      ...callbacks,
    };
    this.state = null;
    this.active = false;
    this.busy = false;
    this.refreshing = false;
    this.pollTimer = null;
    this.pollFailures = 0;
    this.pollPaused = false;
    this.requestToken = 0;
    this.certificateToken = 0;
    this.renderedCertificate = '';
    this.lastTurnPlayerId = null;
    this.gameWatching = false;
    this.pendingBooth = readStoredBooth();
    this.claimingBooth = false;

    this.cacheElements();
    this.bindEvents();
    this.renderPendingBooth();
  }

  cacheElements() {
    const byId = (id) => document.getElementById(id);

    this.el = {
      intro: byId('lobby-intro'),
      pending: byId('lobby-pending'),
      room: byId('lobby-room'),
      createForm: byId('lobby-create-form'),
      nameInput: byId('lobby-name-input'),
      createSubmit: byId('lobby-create-submit'),
      joinForm: byId('lobby-join-form'),
      joinCode: byId('lobby-join-code'),
      joinSubmit: byId('lobby-join-submit'),
      error: byId('lobby-error'),
      roomName: byId('lobby-room-name'),
      codeValue: byId('lobby-code-value'),
      status: byId('lobby-status'),
      turn: byId('lobby-turn'),
      members: byId('lobby-members'),
      stageEmpty: byId('lobby-stage-empty'),
      stageInfo: byId('lobby-stage-info'),
      stageBooth: byId('lobby-stage-booth'),
      stageName: byId('lobby-stage-name'),
      stageGame: byId('lobby-stage-game'),
      stageNote: byId('lobby-stage-note'),
      play: byId('lobby-play'),
      scan: byId('lobby-scan'),
      codeEntry: byId('lobby-code-entry'),
      pass: byId('lobby-pass'),
      wordCount: byId('lobby-word-count'),
      passMeter: byId('lobby-pass-meter'),
      passMeterSegments: [...document.querySelectorAll('#lobby-pass-meter span')],
      words: byId('lobby-words'),
      wordsNote: byId('lobby-words-note'),
      complete: byId('lobby-complete'),
      completeCopy: byId('lobby-complete-copy'),
      certificateCanvas: byId('lobby-certificate-canvas'),
      downloadCertificate: byId('lobby-download-certificate'),
      refresh: byId('lobby-refresh'),
      leave: byId('lobby-leave'),
      close: byId('lobby-close'),
      roomError: byId('lobby-room-error'),
    };
  }

  bindEvents() {
    this.el.createForm.addEventListener('submit', (event) => this.handleCreate(event));
    this.el.joinForm.addEventListener('submit', (event) => this.handleJoin(event));
    this.el.joinCode.addEventListener('input', () => this.sanitizeJoinCode());
    this.el.codeValue.addEventListener('click', () => this.copyCode());
    this.el.play.addEventListener('click', () => this.playTurn());
    this.el.scan.addEventListener('click', () => this.callbacks.requestScan());
    this.el.codeEntry.addEventListener('click', () => this.callbacks.requestCode());
    this.el.pass.addEventListener('click', () => this.passTurn());
    this.el.refresh.addEventListener('click', () => this.refresh());
    this.el.leave.addEventListener('click', () => this.leave());
    this.el.close.addEventListener('click', () => this.close());
    this.el.downloadCertificate.addEventListener('click', () => this.download());
  }

  async activate() {
    this.active = true;
    this.pollPaused = false;

    if (!this.callbacks.isAuthenticated()) {
      return;
    }

    if (this.state) {
      this.render();
      this.refresh(true);
      this.startPolling();
      this.claimPendingBooth();
      return;
    }

    await this.loadCurrent();
  }

  deactivate() {
    this.active = false;
    this.stopPolling();
  }

  async loadCurrent() {
    if (this.busy) {
      return;
    }

    this.busy = true;
    const token = this.requestToken;

    try {
      const payload = await fetchCurrentLobby();

      if (token !== this.requestToken) {
        return;
      }

      if (payload?.lobby) {
        this.applyLobby(payload.lobby);
        this.claimPendingBooth();
      } else {
        this.showIntro();
      }
    } catch (error) {
      if (error.status !== 401 && token === this.requestToken) {
        this.showIntro(error.message || 'Could not load your party.');
      }
    } finally {
      this.busy = false;
    }
  }

  async refresh(silent = false) {
    if (!this.state || this.refreshing || this.busy) {
      return;
    }

    this.refreshing = true;
    const code = this.state.code;
    const since = this.state.version ?? 0;

    try {
      const payload = await fetchParty(code, since);

      if (!this.state || this.state.code !== code) {
        return;
      }

      this.pollFailures = 0;
      this.pollPaused = false;

      if (payload?.lobby) {
        this.applyLobby(payload.lobby, { quiet: silent });
      }
    } catch (error) {
      if (error.status === 401) {
        this.pollPaused = true;
        this.stopPolling();
      } else if ([403, 404, 410].includes(error.status)) {
        this.showIntro('That party is no longer available.');
        this.callbacks.toast('That party has ended');
      } else {
        this.pollFailures = Math.min(6, this.pollFailures + 1);

        if (!silent) {
          this.setRoomError(error.message || 'Could not refresh the party.');
        }
      }
    } finally {
      this.refreshing = false;
    }
  }

  applyLobby(lobby, { quiet = false } = {}) {
    if (!lobby) {
      this.showIntro();
      return;
    }

    if (lobby.status === 'closed') {
      this.showIntro('That party has ended.');
      if (!quiet) {
        this.callbacks.toast('That party has ended');
      }
      return;
    }

    if (
      this.state?.code === lobby.code &&
      Number(lobby.version || 0) < Number(this.state.version || 0)
    ) {
      return;
    }

    const previousStatus = this.state?.status;
    const previousTurn = this.state?.turnPlayerId;
    const previousCollected = Array.isArray(this.state?.collected)
      ? this.state.collected.length
      : 0;
    const collected = Array.isArray(lobby.collected) ? lobby.collected : [];
    const earnedEntry =
      this.state?.code === lobby.code && collected.length > previousCollected
        ? collected[collected.length - 1]
        : null;
    const becameComplete = previousStatus !== 'complete' && lobby.status === 'complete';
    this.state = lobby;
    this.lastTurnPlayerId = lobby.turnPlayerId;
    this.render();

    if (becameComplete) {
      this.callbacks.toast('Party pass complete — certificate ready');
    } else if (
      lobby.status === 'active' &&
      lobby.stage &&
      previousTurn &&
      previousTurn !== lobby.turnPlayerId &&
      lobby.turnPlayerId
    ) {
      this.callbacks.toast(
        lobby.viewer.isTurn
          ? 'It is your turn'
          : `${lobby.turnPlayerName || 'The next player'} is up`,
      );
    }

    this.callbacks.onUpdate?.(lobby);

    if (becameComplete || earnedEntry) {
      this.callbacks.onComplete?.(lobby, { earnedEntry });
    }

    this.startPolling();
  }

  showIntro(message = '') {
    const hadState = Boolean(this.state);
    this.state = null;
    this.renderedCertificate = '';
    this.pollFailures = 0;
    this.pollPaused = false;
    this.requestToken += 1;
    this.stopPolling();

    if (hadState) {
      this.callbacks.onUpdate?.(null);
    }
    this.el.intro.hidden = false;
    this.el.room.hidden = true;
    this.el.error.textContent = message;
    this.el.roomError.textContent = '';
    this.el.joinCode.value = '';
    this.el.joinSubmit.disabled = false;
    this.el.createSubmit.disabled = false;
    this.el.createSubmit.textContent = 'Create a party';

    const player = this.callbacks.getPlayer();

    if (player?.name) {
      this.el.nameInput.placeholder = `${player.name}'s party`;
    }
  }

  setGameWatching(enabled) {
    const next = Boolean(enabled);

    if (this.gameWatching === next) {
      return;
    }

    this.gameWatching = next;

    if (this.pollTimer) {
      this.stopPolling();
    }

    this.startPolling();
  }

  startPolling() {
    if (
      this.pollPaused ||
      !this.state ||
      this.state.status !== 'active' ||
      !this.active
    ) {
      this.stopPolling();
      return;
    }

    if (this.pollTimer) {
      return;
    }

    this.schedulePoll();
  }

  schedulePoll() {
    const base = this.gameWatching ? GAME_POLL_INTERVAL : POLL_INTERVAL;
    const backoff =
      this.pollFailures > 0
        ? Math.min(15000, base * 2 ** this.pollFailures)
        : base;
    const jitter = backoff * (0.85 + Math.random() * 0.3);

    this.pollTimer = window.setTimeout(async () => {
      this.pollTimer = null;

      if (!this.active) {
        return;
      }

      if (!document.hidden && !this.busy && !this.refreshing) {
        await this.refresh(true);
      }

      this.startPolling();
    }, jitter);
  }

  stopPolling() {
    if (this.pollTimer) {
      window.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async handleCreate(event) {
    event.preventDefault();

    if (this.busy) {
      return;
    }

    if (!this.callbacks.isAuthenticated()) {
      this.callbacks.requestAuth();
      return;
    }

    const passPhrase = createPassSentence().words;

    this.setError('');
    this.busy = true;
    this.el.createSubmit.disabled = true;
    this.el.createSubmit.textContent = 'Creating…';

    try {
      const payload = await createParty({
        name: this.el.nameInput.value.trim(),
        passPhrase,
      });

      if (payload?.lobby) {
        this.el.nameInput.value = '';
        this.applyLobby(payload.lobby);
        this.claimPendingBooth();
        this.callbacks.toast(
          payload.existing
            ? 'You are already in a party'
            : 'Party created — share the code',
        );
      }
    } catch (error) {
      this.el.error.textContent = error.message || 'Could not create the party.';
    } finally {
      this.busy = false;
      this.el.createSubmit.disabled = false;
      this.el.createSubmit.textContent = 'Create a party';
    }
  }

  async handleJoin(event) {
    event.preventDefault();

    if (this.busy) {
      return;
    }

    if (!this.callbacks.isAuthenticated()) {
      this.callbacks.requestAuth();
      return;
    }

    const code = this.el.joinCode.value.trim().toUpperCase();

    if (!LOBBY_CODE_PATTERN.test(code)) {
      this.el.error.textContent = 'Enter the six-character party code.';
      this.el.joinCode.focus();
      return;
    }

    this.setError('');
    this.busy = true;
    this.el.joinSubmit.disabled = true;
    this.el.joinSubmit.textContent = 'Joining…';

    try {
      const payload = await joinParty(code);

      if (payload?.lobby) {
        this.el.joinCode.value = '';
        this.applyLobby(payload.lobby);
        this.claimPendingBooth();
        this.callbacks.toast(`Joined ${payload.lobby.name}`);
      }
    } catch (error) {
      this.el.error.textContent = error.message || 'Could not join that party.';
    } finally {
      this.busy = false;
      this.el.joinSubmit.disabled = false;
      this.el.joinSubmit.textContent = 'Join a party';
    }
  }

  setPendingBooth(booth) {
    const value = String(booth ?? '').trim().toUpperCase();
    this.pendingBooth = BOOTH_PATTERN.test(value) ? value : null;
    storeBooth(this.pendingBooth);
    this.renderPendingBooth();
  }

  clearPendingBooth() {
    this.pendingBooth = null;
    storeBooth(null);
    this.renderPendingBooth();
  }

  renderPendingBooth() {
    if (!this.el.pending) {
      return;
    }

    this.el.pending.hidden = !this.pendingBooth;
    this.el.pending.textContent = this.pendingBooth
      ? `Booth ${this.pendingBooth} scanned. Create or join a party to play it.`
      : '';
  }

  async claimPendingBooth() {
    if (!this.pendingBooth || !this.state || this.claimingBooth) {
      return false;
    }

    const lobby = this.state;
    const booth = this.pendingBooth;

    if (lobby.status !== 'active') {
      this.clearPendingBooth();
      this.callbacks.toast('Your party is no longer accepting booths');
      return false;
    }

    if (lobby.stage || lobby.game) {
      this.clearPendingBooth();
      this.callbacks.toast('Your party already has a booth in play');
      return false;
    }

    if (!lobby.viewer.isLeader && !lobby.viewer.isTurn) {
      this.clearPendingBooth();
      this.callbacks.toast(
        'Only the party leader or the turn player can choose the next booth',
      );
      return false;
    }

    this.clearPendingBooth();
    this.claimingBooth = true;

    try {
      const payload = await selectPartyBooth(lobby.code, booth);

      if (payload?.lobby) {
        this.applyLobby(payload.lobby);
        this.callbacks.toast('Booth selected for the party');
        return true;
      }
    } catch (error) {
      // A failed selection keeps the booth so the player can retry.
      this.setPendingBooth(booth);
      this.setRoomError(error.message || 'Could not select that booth.');
      this.callbacks.toast(error.message || 'Could not select that booth');
    } finally {
      this.claimingBooth = false;
    }

    return false;
  }

  async startStage({ word = null, category = null, gameState = null } = {}) {
    if (!this.state || this.busy) {
      return null;
    }

    this.busy = true;

    try {
      const payload = await startPartyTurn(this.state.code, {
        word,
        category,
        gameState,
      });

      if (payload?.lobby) {
        this.applyLobby(payload.lobby, { quiet: true });
      }

      return payload;
    } catch (error) {
      this.callbacks.toast(error.message || 'Could not start your party turn.');
      return null;
    } finally {
      this.busy = false;
    }
  }

  async moveGame({
    state = null,
    move = null,
    version,
    status = 'playing',
    tries = 1,
    foundWord = null,
  }) {
    if (!this.state || this.busy) {
      return null;
    }

    this.busy = true;

    try {
      const payload = await movePartyGame(this.state.code, {
        state,
        move,
        version,
        status,
        tries,
        foundWord,
      });

      if (payload?.lobby) {
        this.applyLobby(payload.lobby, { quiet: true });
      }

      return payload;
    } catch (error) {
      if (error.status === 409) {
        this.busy = false;
        await this.refresh(true);
      } else {
        this.callbacks.toast(error.message || 'Could not sync the party move.');
      }

      return null;
    } finally {
      this.busy = false;
    }
  }

  async finishStage({ won, tries, foundWord = null }) {
    if (!this.state || this.busy) {
      return null;
    }

    this.busy = true;

    try {
      const payload = await finishPartyTurn(this.state.code, { won, tries, foundWord });

      if (payload?.lobby) {
        this.applyLobby(payload.lobby, { quiet: true });
      }

      return payload;
    } catch (error) {
      this.callbacks.toast(error.message || 'Could not record your party result.');
      return null;
    } finally {
      this.busy = false;
    }
  }

  async passTurn() {
    if (
      !this.state ||
      this.busy ||
      (!this.state.viewer.isLeader && !this.state.viewer.isTurn)
    ) {
      return;
    }

    this.busy = true;

    try {
      const payload = await passPartyTurn(this.state.code);

      if (payload?.lobby) {
        this.applyLobby(payload.lobby);
        this.callbacks.toast(
          payload.lobby.turnPlayerName
            ? `Turn passed to ${payload.lobby.turnPlayerName}`
            : 'Turn passed',
        );
      }
    } catch (error) {
      this.setRoomError(error.message || 'Could not pass the turn.');
    } finally {
      this.busy = false;
    }
  }

  async leave() {
    if (!this.state || this.busy) {
      return;
    }

    this.busy = true;

    try {
      await leavePartyRequest(this.state.code);
      this.showIntro('You left the party.');
      this.callbacks.toast('Left the party');
    } catch (error) {
      if ([403, 404, 410].includes(error.status)) {
        this.showIntro('That party is already closed.');
      } else {
        this.setRoomError(error.message || 'Could not leave the party.');
      }
    } finally {
      this.busy = false;
    }
  }

  async close() {
    if (!this.state?.viewer.isLeader || this.busy) {
      return;
    }

    this.busy = true;

    try {
      await closePartyRequest(this.state.code);
      this.showIntro('Party closed.');
      this.callbacks.toast('Party closed');
    } catch (error) {
      this.setRoomError(error.message || 'Could not close the party.');
    } finally {
      this.busy = false;
    }
  }

  playTurn() {
    const lobby = this.state;
    const stage = lobby?.stage;

    if (!stage) {
      return;
    }

    if (!lobby.game && !lobby.viewer.isLeader) {
      this.callbacks.toast('Only the party leader can start the shared game.');
      return;
    }

    const sharedGame = lobby.game || null;
    this.callbacks.playStage({
      id: `LOBBY:${lobby.code}:${stage.booth}:${
        sharedGame?.startedAt || stage.selectedAt
      }`,
      booth: stage.booth,
      game: stage.game,
      letters: stage.letters,
      title: stage.title,
      random: !sharedGame,
      partyInit: !sharedGame,
      partyGame: sharedGame,
      lobbyCode: lobby.code,
      lobbyName: lobby.name,
    });
  }

  copyCode() {
    if (!this.state) {
      return;
    }

    this.callbacks.copyText(this.state.code, 'Party code copied');
  }

  async download() {
    if (!this.state || this.state.status !== 'complete') {
      return;
    }

    const ready = await this.renderCertificate();

    if (!ready) {
      return;
    }

    const serial = this.certificateSerial();

    try {
      await downloadCertificate(
        this.el.certificateCanvas,
        certificateFileName(serial, 'party'),
      );
      this.callbacks.toast('Certificate downloaded');
    } catch {
      this.callbacks.toast('The certificate could not be downloaded.');
    }
  }

  render() {
    const lobby = this.state;

    if (!lobby) {
      this.showIntro();
      return;
    }

    const player = this.callbacks.getPlayer();
    const complete = lobby.status === 'complete';
    const stage = lobby.stage;
    const count = lobby.collected.length;
    const wordsRequired = lobby.wordsRequired || 5;

    this.el.intro.hidden = true;
    this.el.room.hidden = false;
    this.el.roomName.textContent = lobby.name;
    this.el.codeValue.textContent = lobby.code;
    this.el.codeValue.setAttribute('aria-label', `Copy party code ${lobby.code}`);
    this.el.status.textContent = complete ? 'PASS COMPLETE' : `${count}/${wordsRequired} WORDS`;
    this.el.status.classList.toggle('is-complete', complete);
    this.el.turn.classList.toggle(
      'is-mine',
      Boolean(stage && lobby.viewer.isTurn && !complete),
    );

    if (complete) {
      this.el.turn.textContent =
        'The party pass is complete. Every member can download their own certificate below.';
    } else if (stage && lobby.game) {
      this.el.turn.textContent = lobby.viewer.isTurn
        ? `Your move in the shared ${stage.title} game.`
        : `Waiting for ${lobby.turnPlayerName || 'the next player'} to move in the shared ${stage.title} game.`;
    } else if (stage) {
      this.el.turn.textContent = lobby.viewer.isLeader
        ? `Start the shared game at ${stage.title} (booth ${stage.booth}) to earn word ${count + 1} of ${wordsRequired}.`
        : `Waiting for ${lobby.leaderName} to start the shared ${stage.title} game.`;
    } else if (lobby.viewer.isTurn || lobby.viewer.isLeader) {
      this.el.turn.textContent =
        lobby.viewer.isTurn && lobby.turnPlayerName
          ? `Your turn: scan or enter the next booth to begin your turn.`
          : `Choose the next booth for ${lobby.turnPlayerName || 'the next player'}.`;
    } else {
      this.el.turn.textContent = `Waiting for ${lobby.turnPlayerName || lobby.leaderName} to choose the next booth.`;
    }

    this.renderMembers(lobby, player);
    this.renderStage(lobby);
    this.renderWords(lobby);
    this.renderCompletion(lobby, player);
  }

  renderMembers(lobby, player) {
    this.el.members.replaceChildren();

    for (const member of lobby.members) {
      const row = document.createElement('li');
      row.className = 'lobby-member';
      row.classList.toggle('is-turn', member.isTurn && lobby.status === 'active');

      const avatar = this.memberAvatar(member);

      const name = document.createElement('span');
      name.className = 'lobby-member__name';
      name.textContent = member.name;

      const badges = document.createElement('span');
      badges.className = 'lobby-member__badges';

      if (member.isLeader) {
        badges.append(this.badge('LEADER', 'leader'));
      }

      if (member.isTurn && lobby.status === 'active') {
        badges.append(this.badge('TURN', 'turn'));
      }

      if (member.id === player?.id) {
        badges.append(this.badge('YOU', 'you'));
      }

      row.append(avatar, name, badges);
      this.el.members.append(row);
    }
  }

  memberAvatar(member) {
    const avatar = document.createElement('span');
    avatar.className = 'lobby-member__avatar';
    const initial = String(member.name || '?').trim().charAt(0).toUpperCase() || '?';
    avatar.textContent = initial;

    if (!member.picture) {
      return avatar;
    }

    const image = document.createElement('img');
    image.className = 'lobby-member__photo';
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('load', () => avatar.classList.add('has-photo'), { once: true });
    image.addEventListener('error', () => image.remove(), { once: true });
    image.src = member.picture;
    avatar.append(image);
    return avatar;
  }

  badge(label, tone) {
    const badge = document.createElement('span');
    badge.className = `lobby-badge lobby-badge--${tone}`;
    badge.textContent = label;
    return badge;
  }

  renderStage(lobby) {
    const stage = lobby.stage;
    const complete = lobby.status === 'complete';

    this.el.stageEmpty.hidden = Boolean(stage);
    this.el.stageInfo.hidden = !stage;

    if (!stage) {
      this.el.stageEmpty.textContent = complete
        ? 'All five Pass Words are collected.'
        : lobby.viewer.isLeader || lobby.viewer.isTurn
          ? 'Scan or enter the next booth to start a shared game.'
          : 'The turn player is choosing the next booth.';
    } else {
      this.el.stageBooth.textContent = `BOOTH ${stage.booth}`;
      this.el.stageName.textContent = stage.title;
      this.el.stageGame.textContent = `${GAME_LABELS[stage.game] || stage.game}${
        stage.game === 'zip' ? ` · ${stage.letters} letters` : ''
      }`;
      this.el.stageNote.textContent = lobby.game
        ? `Shared game · move ${lobby.game.version} · ${
            lobby.game.status === 'playing' ? 'in progress' : lobby.game.status
          }`
        : stage.startedAt
          ? 'Waiting for the shared game to sync.'
          : 'Ready for the leader to start.';
    }

    const canChooseBooth = lobby.viewer.isLeader || lobby.viewer.isTurn;
    const canOpenGame = Boolean(stage && lobby.game && lobby.status === 'active');
    const canStartGame = Boolean(
      stage && !lobby.game && lobby.viewer.isLeader && lobby.status === 'active',
    );

    this.el.play.hidden = !(canOpenGame || canStartGame);
    this.el.play.textContent = canOpenGame ? 'Open shared game' : 'Start the game';
    this.el.scan.hidden = !(!stage && lobby.status === 'active' && canChooseBooth);
    this.el.codeEntry.hidden = !(!stage && lobby.status === 'active' && canChooseBooth);
    const canPass = Boolean(
      stage &&
        lobby.status === 'active' &&
        (lobby.game
          ? lobby.viewer.isLeader
          : lobby.viewer.isLeader || lobby.viewer.isTurn),
    );
    this.el.pass.hidden = !canPass;
    this.el.pass.textContent = lobby.game ? 'Reset shared game' : 'Pass turn';
  }

  renderWords(lobby) {
    const required = lobby.wordsRequired || 5;
    const entries = Array.isArray(lobby.collected) ? lobby.collected : [];
    const collected = entries.length;
    this.el.words.replaceChildren();
    this.el.wordCount.textContent = `${collected} / ${required} words`;

    if (this.el.passMeter) {
      this.el.passMeter.setAttribute('aria-valuemax', String(required));
      this.el.passMeter.setAttribute('aria-valuenow', String(collected));

      for (let index = 0; index < this.el.passMeterSegments.length; index += 1) {
        this.el.passMeterSegments[index].classList.toggle('is-filled', index < collected);
      }
    }

    for (let index = 0; index < required; index += 1) {
      const entry = entries[index];
      const item = document.createElement('li');
      item.className = 'lobby-word';
      item.classList.toggle('is-filled', Boolean(entry));

      const label = document.createElement('span');
      label.className = 'lobby-word__label';
      label.textContent = `WORD ${index + 1}`;

      const value = document.createElement('strong');
      value.className = 'lobby-word__value';
      value.textContent = entry?.code || '—';

      const meta = document.createElement('small');
      meta.className = 'lobby-word__meta';
      meta.textContent = entry
        ? `${entry.completedByName || 'Hunter'} · ${entry.booth}`
        : 'Locked';

      item.append(label, value, meta);
      this.el.words.append(item);
    }

    this.el.wordsNote.textContent =
      lobby.status === 'complete'
        ? 'The party pass is complete. Each member gets the same words with their own name on the certificate.'
        : 'One word per cleared booth. The whole party shares this pass.';
  }

  renderCompletion(lobby, player) {
    const complete = lobby.status === 'complete';
    this.el.complete.hidden = !complete;
    this.el.close.hidden = !lobby.viewer.isLeader;

    if (!complete) {
      return;
    }

    const date = new Date(lobby.completedAt || Date.now());
    const dateLabel = Number.isNaN(date.getTime())
      ? 'today'
      : new Intl.DateTimeFormat('en-US', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }).format(date);

    this.el.completeCopy.textContent = `Party certificate issued to ${formatCertificateName(
      player?.name || 'Hunter',
    )} after ${lobby.name} collected all five words on ${dateLabel}.`;

    const serial = this.certificateSerial();
    const key = `${lobby.code}:${player?.id || 'guest'}:${player?.name || ''}:${serial}`;

    if (this.renderedCertificate !== key) {
      this.renderCertificate();
    }
  }

  certificateSerial() {
    if (!this.state) {
      return 'PH-P-000000';
    }

    return passSerial(
      this.state.collected.map((entry) => ({ id: entry.booth, code: entry.code })),
      'party',
    );
  }

  async renderCertificate() {
    const lobby = this.state;
    const player = this.callbacks.getPlayer();
    const words = lobby?.collected.map((entry) => entry.code) || [];

    if (!lobby || lobby.status !== 'complete' || words.length !== 5 || !player) {
      return false;
    }

    const token = ++this.certificateToken;
    const serial = this.certificateSerial();
    const date = new Date(lobby.completedAt || Date.now());
    const label = new Intl.DateTimeFormat('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(Number.isNaN(date.getTime()) ? new Date() : date);

    this.el.certificateCanvas.setAttribute(
      'aria-label',
      `Pass Hunt party completion certificate for ${formatCertificateName(
        player.name,
      )}, issued ${label}`,
    );

    try {
      await drawCertificate(this.el.certificateCanvas, {
        name: player.name,
        date,
        serial,
        words,
        mode: 'party',
        partyName: lobby.name,
        partyCode: lobby.code,
      });
    } catch {
      if (token === this.certificateToken) {
        this.renderedCertificate = '';
        this.callbacks.toast('The certificate could not be drawn on this device.');
      }

      return false;
    }

    if (token !== this.certificateToken) {
      return false;
    }

    this.renderedCertificate = `${lobby.code}:${player.id}:${player.name || ''}:${serial}`;
    return true;
  }

  sanitizeJoinCode() {
    const code = this.el.joinCode.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);

    if (this.el.joinCode.value !== code) {
      this.el.joinCode.value = code;
    }

    if (this.el.error.textContent) {
      this.el.error.textContent = '';
    }
  }

  setError(message) {
    this.el.error.textContent = message;
    this.el.roomError.textContent = '';
  }

  setRoomError(message) {
    this.el.roomError.textContent = message;
  }
}

function readStoredBooth() {
  try {
    const value = String(window.sessionStorage.getItem(PENDING_BOOTH_KEY) || '')
      .trim()
      .toUpperCase();
    return BOOTH_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

function storeBooth(value) {
  try {
    if (value) {
      window.sessionStorage.setItem(PENDING_BOOTH_KEY, value);
    } else {
      window.sessionStorage.removeItem(PENDING_BOOTH_KEY);
    }
  } catch {
    // Scanning still works for this page load without session storage.
  }
}
