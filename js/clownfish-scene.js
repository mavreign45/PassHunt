const TAU = Math.PI * 2;
const BG_SIZE = 650;
const CHEST_X = 500;
const CHEST_FLOOR = 620;
const CHEST_CELL = 32;
const CHEST_CLOSED = { x: 160, y: 0 };
const CHEST_OPEN = { x: 160, y: 96 };

const PALETTE = [
  ['#1ab4e6', '#0a86b8', '#06597f'],
  ['#0ea3d6', '#0a7bab', '#054f78'],
  ['#0b93c4', '#0870a0', '#04466c'],
  ['#0a80b2', '#06648f', '#033a5e'],
  ['#08699a', '#045580', '#022b47'],
  ['#06527f', '#03406a', '#00121f'],
].map((stops) => stops.map(hexToRgb));

const SHEETS = {
  idle: { file: 'normalidle', cols: 2, rows: 2, fps: 4 },
  wearyIdle: { file: 'wearyidle', cols: 2, rows: 2, fps: 3 },
  swim: { file: 'normalswim', cols: 2, rows: 2, fps: 10 },
  weary: { file: 'wearyswim', cols: 2, rows: 2, fps: 6 },
  diagDown: { file: 'normalswimdiagdown', cols: 2, rows: 2, fps: 8 },
  diagUp: { file: 'normalswimdiagup', cols: 2, rows: 2, fps: 8 },
  chomp: { file: 'normalchomp', cols: 2, rows: 2, fps: 9 },
  turn: { file: 'normalturning', cols: 4, rows: 1, fps: 14 },
  ouch: { file: 'fishieouch', cols: 4, rows: 1, fps: 6 },
  quickDown: { file: 'quickdown', cols: 1, rows: 1, fps: 1 },
  quickUp: { file: 'quickup', cols: 1, rows: 1, fps: 1 },
  wearyTiltDown: { file: 'wearytiltdown', cols: 4, rows: 1, fps: 6 },
  wearyUp: { file: 'wearyswimup', cols: 4, rows: 1, fps: 6 },
};

const MAX_BUBBLES = 90;
const MAX_COINS = 40;
const MAX_SPARKS = 12;
const MAX_FX = 40;

export class ClownfishScene {
  constructor(root) {
    this.root = root;
    this.canvas = root.querySelector('[data-scene-canvas]');
    this.fish = root.querySelector('[data-scene-fish]');
    this.sprite = root.querySelector('[data-scene-sprite]');
    this.marker = root.querySelector('[data-scene-marker]');
    this.ctx = this.canvas?.getContext('2d') ?? null;
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.depth = 0;
    this.targetDepth = 0;
    this.time = 0;
    this.running = false;
    this.raf = null;
    this.last = 0;
    this.ambientTimer = 0;
    this.sparkTimer = 0.5;
    this.bubbles = [];
    this.coins = [];
    this.sparks = [];
    this.fx = [];
    this.winRun = null;
    this.treasurePromise = null;
    this.chest = { open: 0, target: 0, pop: 0 };
    this.anim = null;
    this.animT = 0;
    this.frameIndex = -1;
    this.chestImage = null;

    this.plankton = Array.from({ length: 36 }, () => ({
      x: Math.random(),
      y: Math.random(),
      vx: rand(-0.012, 0.012),
      vy: rand(-0.02, -0.005),
      r: rand(0.6, 1.8),
      phase: rand(0, TAU),
    }));

    this.fishState = {
      x: 0.5,
      y: 0.22,
      targetX: 0.5,
      targetY: 0.22,
      prevY: 0.22,
      vy: 0,
      dir: 1,
      lastDir: 1,
      face: 1,
      pause: 0.6,
      tilt: 0,
      tailPhase: 0,
      boost: 0,
      mood: 'calm',
      moodUntil: 0,
      moving: false,
      emit: 0,
      squash: 0,
      hop: 0,
      spinT: 0,
      turnT: 0,
      chompT: 0,
      ouchT: 0,
      blowIn: rand(3, 6),
      dropIn: 0,
      dropTime: 0,
      ex: 0,
      ey: 0,
      px: 0,
      py: 0,
      w: 100,
    };

    this.glow = makeGlow();
    this.bubbleSprite = makeBubble();

    this.loop = (now) => {
      if (!this.running) {
        return;
      }

      const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      this.frame(dt);
      this.raf = window.requestAnimationFrame(this.loop);
    };

    this.resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.resize());
    this.resizeObserver?.observe(this.root);

    this.chestImage = new Image();
    this.chestImage.onload = () => {
      this.buildSprites();

      if (!this.running) {
        this.frame(0);
      }
    };
    this.chestImage.src = 'assets/chests/chests.png';

    for (const sheet of Object.values(SHEETS)) {
      const preload = new Image();
      preload.src = `assets/fishie/${sheet.file}.png`;
    }

    this.resize();
  }

  start() {
    if (this.running || !this.ctx) {
      return;
    }

    if (this.reduced) {
      this.frame(0);
      return;
    }

    this.running = true;
    this.last = performance.now();
    this.raf = window.requestAnimationFrame(this.loop);
  }

  stop() {
    this.running = false;

    if (this.raf) {
      window.cancelAnimationFrame(this.raf);
      this.raf = null;
    }
  }

  reset() {
    this.chest.target = 0;
    this.chest.open = 0;
    this.chest.pop = 0;
    this.coins = [];
    this.sparks = [];
    this.fx = [];
    this.fishState.spinT = 0;
    this.fishState.dropTime = 0;
    this.winRun = null;
    this.treasurePromise = null;
  }

  swimToTreasure() {
    if (this.treasurePromise) {
      return this.treasurePromise;
    }

    if (!this.running || !this.chestW) {
      this.chest.target = 1;
      this.chest.open = 1;
      this.chest.pop = 1;
      this.spawnCoins(30);
      this.treasurePromise = Promise.resolve();
      this.frame(0);
      return this.treasurePromise;
    }

    this.treasurePromise = new Promise((resolve) => {
      this.winRun = { phase: 'swim', t: 0, resolve };
    });
    return this.treasurePromise;
  }

  setDepth(ratio, { instant = false } = {}) {
    this.targetDepth = Math.max(0, Math.min(1, ratio));

    if (instant) {
      this.depth = this.targetDepth;
      this.fishState.y = 0.2 + this.depth * 0.6;
      this.fishState.prevY = this.fishState.y;
    }

    if (!this.running) {
      this.frame(0);
    }
  }

  react(kind) {
    const state = this.fishState;

    if (kind === 'correct') {
      state.boost = 1;
      state.hop = 0.5;
      state.chompT = 0.6;
      this.setMood('happy', 1.2);
      this.emit(12);
      this.spawnFx('heart', 6);
    } else if (kind === 'wrong') {
      state.boost = 0;
      state.ouchT = 0.8;
      this.setMood('sad', 1.6);
      state.dropTime = 1.4;
    } else if (kind === 'win') {
      state.boost = 1.4;
      state.spinT = 1.2;
      this.setMood('happy', Infinity);
      this.emit(20);
      this.spawnFx('star', 14);
      this.spawnFx('heart', 8);
    }

    if (!this.running) {
      this.frame(0);
    }
  }

  setMood(mood, seconds) {
    this.fishState.mood = mood;
    this.fishState.moodUntil = this.time + seconds;

    if (this.fish) {
      this.fish.dataset.mood = mood;
    }
  }

  resize() {
    if (!this.canvas || !this.ctx) {
      return;
    }

    const rect = this.canvas.getBoundingClientRect();

    if (!rect.width || !rect.height) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = dpr;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.buildSprites();

    if (!this.running) {
      this.frame(0);
    }
  }


  buildSprites() {
    if (!this.chestImage?.complete || !this.width) {
      return;
    }

    const { width, height } = this;
    const scale = Math.max(width / BG_SIZE, height / BG_SIZE);
    this.bgScale = scale;
    this.bgX = (width - BG_SIZE * scale) / 2;
    this.bgY = height - BG_SIZE * scale;
    this.chestW = Math.max(44, Math.min(72, width * 0.16));
    this.chestX = this.mapX(CHEST_X);
    this.chestBottom = this.mapY(CHEST_FLOOR);
  }

  mapX(x) {
    return this.bgX + x * this.bgScale;
  }

  mapY(y) {
    return this.bgY + y * this.bgScale;
  }

  frame(dt) {
    if (!this.width || !this.height) {
      return;
    }

    this.time += dt;
    this.update(dt);
    this.draw();
    this.syncFish(dt);
    this.syncMarker();
  }

  update(dt) {
    const state = this.fishState;
    const { width, height } = this;

    this.depth += (this.targetDepth - this.depth) * (1 - Math.exp(-dt * 2.4));
    if (!this.winRun) {
      state.targetY = 0.2 + this.depth * 0.6;
    }

    state.prevY = state.y;
    state.y += (state.targetY - state.y) * (1 - Math.exp(-dt * 2.2));
    const verticalSpeed = dt > 0 ? (state.y - state.prevY) / dt : 0;
    state.vy += (verticalSpeed - state.vy) * (1 - Math.exp(-dt * 8));
    state.boost *= Math.exp(-dt * 1.8);

    if (state.moodUntil && this.time > state.moodUntil) {
      this.setMood('calm', 0);
      state.moodUntil = 0;
    }

    const sad = state.mood === 'sad';
    const dx = state.targetX - state.x;
    state.moving = false;

    if (this.winRun) {
      this.updateWinRun(dt);
    } else if (state.pause > 0) {
      state.pause -= dt;
    } else if (Math.abs(dx) > 0.008) {
      const speed = (0.1 + state.boost * 0.28) * (sad ? 0.35 : 1);
      state.x += Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
      state.dir = Math.sign(dx);
      state.moving = true;
    } else {
      state.pause = rand(0.5, 1.8);
      state.targetX = rand(0.18, 0.78);
    }

    if (state.dir !== state.lastDir) {
      state.lastDir = state.dir;
      state.squash = 1;
      state.turnT = 0.35;
    }

    state.face += (state.dir - state.face) * (1 - Math.exp(-dt * 12));
    state.squash = Math.max(0, state.squash - dt * 3);
    state.hop = Math.max(0, state.hop - dt);
    state.spinT = Math.max(0, state.spinT - dt);
    state.chompT = Math.max(0, state.chompT - dt);
    state.ouchT = Math.max(0, state.ouchT - dt);
    state.turnT = Math.max(0, state.turnT - dt);

    const tiltGoal =
      Math.max(-14, Math.min(14, (state.targetY - state.y) * 240)) +
      (sad ? 24 : 0) -
      (state.mood === 'happy' ? 6 : 0);
    state.tilt += (tiltGoal - state.tilt) * (1 - Math.exp(-dt * 5));
    state.tailPhase += dt * (state.moving ? 11 + state.boost * 8 : 5);

    state.emit -= dt;

    if (state.moving && state.emit <= 0) {
      this.emit(1);
      state.emit = rand(0.45, 0.85) / (1 + state.boost);
    }

    state.blowIn -= dt;

    if (state.blowIn <= 0) {
      state.blowIn = rand(3, 6);

      if (!state.moving && !sad) {
        this.emit(1);
      }
    }

    if (state.dropTime > 0) {
      state.dropTime -= dt;
      state.dropIn -= dt;

      if (state.dropIn <= 0) {
        state.dropIn = 0.3;
        this.spawnFx('drop', 1);
      }
    }

    this.chooseAnim(sad);

    this.chest.open += (this.chest.target - this.chest.open) * (1 - Math.exp(-dt * 3));
    this.chest.pop = Math.max(0, this.chest.pop - dt * 2.6);

    this.sparkTimer -= dt;

    if (this.sparkTimer <= 0 && this.chestW) {
      this.sparkTimer = rand(0.5, 1.2);
      this.sparks.push({
        x: this.chestX + rand(-0.4, 0.4) * this.chestW,
        y: this.chestBottom - this.chestW * (0.5 + rand(0, 0.4)),
        life: 0.8,
        max: 0.8,
      });
    }

    this.ambientTimer -= dt;

    if (this.ambientTimer <= 0) {
      this.ambientTimer = rand(0.45, 0.95);
      this.bubbles.push(makeRise(rand(0.04, 0.96) * width, height + 8, height, rand(0.07, 0.14), this.depth));
    }

    let count = 0;

    for (const bubble of this.bubbles) {
      bubble.y -= bubble.vy * dt;
      bubble.x += Math.sin(this.time * 3 + bubble.phase) * 8 * dt;

      if (bubble.y > -12) {
        this.bubbles[count] = bubble;
        count += 1;
      }
    }

    if (count > MAX_BUBBLES) {
      this.bubbles.length = count;
      this.bubbles.splice(0, count - MAX_BUBBLES);
    } else {
      this.bubbles.length = count;
    }

    count = 0;

    for (const coin of this.coins) {
      coin.vy += height * 2.2 * dt;
      coin.x += coin.vx * dt;
      coin.y += coin.vy * dt;
      coin.rot += coin.spin * dt;
      coin.life -= dt;

      if (coin.y > this.chestBottom) {
        coin.y = this.chestBottom;
        coin.vy *= -0.35;
        coin.vx *= 0.8;
      }

      if (coin.life > 0) {
        this.coins[count] = coin;
        count += 1;
      }
    }

    this.coins.length = count;

    count = 0;

    for (const spark of this.sparks) {
      spark.life -= dt;

      if (spark.life > 0) {
        this.sparks[count] = spark;
        count += 1;
      }
    }

    this.sparks.length = Math.min(count, MAX_SPARKS);

    for (const p of this.plankton) {
      p.x = (p.x + (p.vx + Math.sin(this.time * 0.7 + p.phase) * 0.004) * dt + 1) % 1;
      p.y = (p.y + p.vy * dt + 1) % 1;
    }

    count = 0;

    for (const fx of this.fx) {
      fx.life -= dt;
      fx.age += dt;

      if (fx.kind === 'drop') {
        fx.vy += height * 1.6 * dt;
      } else if (fx.kind === 'star') {
        fx.vy += height * 0.3 * dt;
      } else {
        fx.x += Math.sin(fx.age * 5 + fx.phase) * 14 * dt;
      }

      fx.x += fx.vx * dt;
      fx.y += fx.vy * dt;

      if (fx.life > 0 && fx.y < this.chestBottom + 10) {
        this.fx[count] = fx;
        count += 1;
      }
    }

    this.fx.length = count;
  }

  updateWinRun(dt) {
    const run = this.winRun;
    const state = this.fishState;
    const chestX = this.chestX / this.width;
    const chestY = (this.chestBottom - this.chestW * 0.6) / this.height;
    run.t += dt;
    state.targetY = chestY;

    if (run.phase === 'swim') {
      const dx = chestX - state.x;
      state.x += Math.sign(dx) * Math.min(Math.abs(dx), 0.4 * dt);
      state.dir = Math.sign(dx) || state.dir;
      state.moving = Math.abs(dx) > 0.01;
      const arrived = Math.abs(dx) < 0.03 && Math.abs(chestY - state.y) < 0.04;

      if (arrived || run.t > 4) {
        run.phase = 'open';
        run.t = 0;
        state.moving = false;
        state.hop = 0.5;
        state.chompT = 0.8;
        this.chest.target = 1;
        this.chest.pop = 1;
        this.spawnCoins(30);
        this.emit(10);
        this.spawnChestFx(14);
      }
    } else {
      state.moving = false;
      state.targetX = state.x;

      if (run.t > 1.6) {
        const { resolve } = run;
        this.winRun = null;
        resolve();
      }
    }
  }

  chooseAnim(sad) {
    const state = this.fishState;
    const steep = state.vy;
    let name;

    if (state.ouchT > 0) {
      name = 'ouch';
    } else if (state.chompT > 0) {
      name = 'chomp';
    } else if (state.turnT > 0) {
      name = 'turn';
    } else if (sad) {
      if (steep > 0.12) {
        name = 'wearyTiltDown';
      } else if (steep < -0.12) {
        name = 'wearyUp';
      } else {
        name = state.moving ? 'weary' : 'wearyIdle';
      }
    } else if (steep > 0.22) {
      name = 'quickDown';
    } else if (steep < -0.22) {
      name = 'quickUp';
    } else if (state.moving) {
      if (steep > 0.05) {
        name = 'diagDown';
      } else if (steep < -0.05) {
        name = 'diagUp';
      } else {
        name = 'swim';
      }
    } else {
      name = 'idle';
    }

    this.setAnim(name);
  }

  setAnim(name) {
    if (!this.sprite || this.anim === name) {
      return;
    }

    const sheet = SHEETS[name];
    this.anim = name;
    this.animT = 0;
    this.frameIndex = -1;
    this.sprite.style.backgroundImage = `url("assets/fishie/${sheet.file}.png")`;
    this.sprite.style.backgroundSize = `${sheet.cols * 100}% ${sheet.rows * 100}%`;
  }

  advanceAnim(dt) {
    const sheet = SHEETS[this.anim];

    if (!sheet || !this.sprite) {
      return;
    }

    const speed = sheet.fps * (this.fishState.spinT > 0 ? 1.4 : 1 + this.fishState.boost * 0.4);
    this.animT += dt * speed;
    const count = sheet.cols * sheet.rows;
    const index = Math.floor(this.animT) % count;

    if (index === this.frameIndex) {
      return;
    }

    this.frameIndex = index;
    const col = index % sheet.cols;
    const row = Math.floor(index / sheet.cols);
    const x = sheet.cols > 1 ? (col / (sheet.cols - 1)) * 100 : 0;
    const y = sheet.rows > 1 ? (row / (sheet.rows - 1)) * 100 : 0;
    this.sprite.style.backgroundPosition = `${x}% ${y}%`;
  }

  emit(count) {
    const state = this.fishState;

    for (let index = 0; index < count; index += 1) {
      const bubble = makeRise(state.ex + rand(-5, 5), state.ey, this.height, rand(0.16, 0.26), 1);
      bubble.r = rand(1.5, 4);
      this.bubbles.push(bubble);
    }
  }

  spawnCoins(count) {
    const { width, height } = this;
    const originX = this.chestX;
    const originY = this.chestBottom - this.chestW * 0.7;

    for (let index = 0; index < count && this.coins.length < MAX_COINS; index += 1) {
      this.coins.push({
        x: originX + rand(-0.2, 0.2) * this.chestW,
        y: originY,
        vx: width * rand(-0.32, 0.32),
        vy: -height * rand(0.4, 0.8),
        rot: rand(0, TAU),
        spin: rand(4, 9) * (Math.random() < 0.5 ? -1 : 1),
        life: rand(2.2, 3.6),
      });
    }
  }

  spawnChestFx(amount) {
    const { width, height } = this;

    for (let index = 0; index < amount && this.fx.length < MAX_FX; index += 1) {
      const life = rand(0.8, 1.3);
      this.fx.push({
        kind: 'star',
        x: this.chestX + rand(-0.5, 0.5) * this.chestW,
        y: this.chestBottom - this.chestW * rand(0.2, 0.9),
        vx: width * rand(-0.16, 0.16),
        vy: -height * rand(0.2, 0.45),
        life,
        max: life,
        age: 0,
        size: rand(8, 14),
        phase: rand(0, TAU),
      });
    }
  }

  spawnFx(kind, amount) {
    const { width, height } = this;
    const state = this.fishState;

    if (kind === 'drop') {
      if (this.fx.length < MAX_FX) {
        this.fx.push({ kind, x: state.ex, y: state.ey + 4, vx: 0, vy: height * 0.03, life: 1.3, max: 1.3, age: 0, size: 4, phase: 0 });
      }

      return;
    }

    for (let index = 0; index < amount && this.fx.length < MAX_FX; index += 1) {
      const star = kind === 'star';
      const life = star ? rand(0.7, 1.1) : rand(1.4, 2);
      this.fx.push({
        kind,
        x: state.ex + rand(-8, 8),
        y: state.ey + rand(-6, 6),
        vx: width * rand(-0.14, 0.14),
        vy: star ? -height * rand(0.2, 0.45) : -height * rand(0.12, 0.2),
        life,
        max: life,
        age: 0,
        size: star ? rand(7, 12) : rand(6, 10),
        phase: rand(0, TAU),
      });
    }
  }








  draw() {
    const { ctx, width, height } = this;

    if (!ctx) {
      return;
    }

    ctx.clearRect(0, 0, width, height);

    const [, mid] = paletteAt(this.depth);
    ctx.fillStyle = css(mid, 0.1 + this.depth * 0.4);
    ctx.fillRect(0, 0, width, height);

    if (this.chestW) {
      this.drawChest();
    }

    this.drawCoins();
    this.drawPlankton();
    this.drawBubbles();
    this.drawFx();
    this.drawVignette();
  }

  drawChest() {
    const { ctx, chestW, chestX, chestBottom, chestImage } = this;
    const open = this.chest.open;
    const scale = chestW * (1 + this.chest.pop * 0.12);
    const left = chestX - scale / 2;
    const top = chestBottom - scale;
    const glowPulse = 0.5 + 0.5 * Math.sin(this.time * 1.8);
    const glowAlpha =
      0.14 + this.depth * 0.3 + open * 0.5 + this.chest.pop * 0.25 + glowPulse * 0.06;

    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = glowAlpha;
    ctx.drawImage(this.glow, chestX - scale * 1.1, chestBottom - scale * 1.1, scale * 2.2, scale * 1.6);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1 - open;
    ctx.drawImage(chestImage, CHEST_CLOSED.x, CHEST_CLOSED.y, CHEST_CELL, CHEST_CELL, left, top, scale, scale);

    if (open > 0.01) {
      ctx.globalAlpha = open;
      ctx.drawImage(chestImage, CHEST_OPEN.x, CHEST_OPEN.y, CHEST_CELL, CHEST_CELL, left, top, scale, scale);
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'lighter';

    for (const spark of this.sparks) {
      const life = spark.life / spark.max;
      const size = 10 * Math.sin(life * Math.PI);
      ctx.globalAlpha = life;
      ctx.drawImage(this.glow, spark.x - size / 2, spark.y - size / 2, size, size);
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  drawCoins() {
    const { ctx } = this;

    for (const coin of this.coins) {
      const radius = Math.max(2.2, this.chestW * 0.07);
      ctx.beginPath();
      ctx.ellipse(coin.x, coin.y, Math.abs(Math.cos(coin.rot)) * radius + 0.6, radius, 0, 0, TAU);
      ctx.fillStyle = '#ffd166';
      ctx.fill();
      ctx.strokeStyle = '#7a5314';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }


  drawPlankton() {
    const { ctx, width, height, time, glow } = this;

    for (const p of this.plankton) {
      const size = p.r * 6;
      ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(time * 2 + p.phase));
      ctx.drawImage(glow, p.x * width - size / 2, p.y * height - size / 2, size, size);
    }

    ctx.globalAlpha = 1;
  }

  drawBubbles() {
    const { ctx, bubbleSprite } = this;

    for (const bubble of this.bubbles) {
      const size = bubble.r * 2;
      ctx.drawImage(bubbleSprite, bubble.x - bubble.r, bubble.y - bubble.r, size, size);
    }
  }

  drawFx() {
    const { ctx } = this;

    for (const fx of this.fx) {
      ctx.globalAlpha = Math.max(0, Math.min(1, fx.life / fx.max));

      if (fx.kind === 'heart') {
        drawHeart(ctx, fx.x, fx.y, fx.size);
      } else if (fx.kind === 'drop') {
        drawDrop(ctx, fx.x, fx.y, fx.size);
      } else {
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(this.glow, fx.x - fx.size / 2, fx.y - fx.size / 2, fx.size, fx.size);
        ctx.globalCompositeOperation = 'source-over';
      }
    }

    ctx.globalAlpha = 1;
  }

  drawVignette() {
    const { ctx, width, height } = this;
    const gradient = ctx.createRadialGradient(
      width / 2,
      height * 0.42,
      Math.min(width, height) * 0.2,
      width / 2,
      height * 0.5,
      Math.max(width, height) * 0.75,
    );
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
    gradient.addColorStop(1, 'rgba(0, 6, 14, 0.5)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  syncFish(dt) {
    const state = this.fishState;

    if (!this.fish) {
      return;
    }

    this.advanceAnim(dt);

    state.w = this.fish.offsetWidth || state.w;
    state.px = Math.max(state.w / 2, Math.min(this.width - state.w / 2, state.x * this.width));

    const hopOffset = state.hop > 0 ? -Math.sin((state.hop / 0.5) * Math.PI) * state.w * 0.12 : 0;
    state.py = Math.max(
      0,
      Math.min(this.height, state.y * this.height + Math.sin(this.time * 1.7) * this.height * 0.012 + hopOffset),
    );
    state.ex = state.px + state.face * 0.28 * state.w;
    state.ey = state.py - 0.05 * state.w;

    const spin = state.spinT > 0 ? (1 - state.spinT / 1.2) * 360 : 0;
    this.fish.style.transform = `translate3d(${state.px}px, ${state.py}px, 0) translate(-50%, -50%) scaleX(${(-state.face).toFixed(3)}) rotate(${(state.tilt + spin).toFixed(2)}deg)`;

    const breathe = Math.sin(this.time * 2.6) * 0.02;
    this.sprite?.style.setProperty(
      'transform',
      `scale(${(1 - state.squash * 0.08 + breathe).toFixed(3)}, ${(1 + state.squash * 0.05 - breathe).toFixed(3)})`,
    );
  }

  syncMarker() {
    if (this.marker) {
      this.marker.style.top = `${this.depth * 100}%`;
    }
  }
}



function drawHeart(ctx, x, y, size) {
  ctx.beginPath();
  ctx.moveTo(x, y + size * 0.35);
  ctx.bezierCurveTo(x - size * 0.9, y - size * 0.1, x - size * 0.5, y - size * 0.8, x, y - size * 0.35);
  ctx.bezierCurveTo(x + size * 0.5, y - size * 0.8, x + size * 0.9, y - size * 0.1, x, y + size * 0.35);
  ctx.fillStyle = '#ff6f91';
  ctx.fill();
}

function drawDrop(ctx, x, y, size) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * 0.8, y + size * 0.2, x, y + size * 0.6);
  ctx.quadraticCurveTo(x - size * 0.8, y + size * 0.2, x, y - size);
  ctx.fillStyle = '#9fe6ff';
  ctx.fill();
}


function makeCanvas(width, height, dpr = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * dpr));
  canvas.height = Math.max(1, Math.ceil(height * dpr));
  return canvas;
}

function makeGlow() {
  const canvas = makeCanvas(64, 64);
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
  gradient.addColorStop(0.35, 'rgba(255, 255, 255, 0.35)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return canvas;
}

function makeBubble() {
  const canvas = makeCanvas(48, 48);
  const ctx = canvas.getContext('2d');
  ctx.beginPath();
  ctx.arc(24, 24, 20, 0, TAU);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(16, 15, 4, 0, TAU);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
  ctx.fill();
  return canvas;
}

function makeRise(x, y, height, speed, depth) {
  return {
    x,
    y,
    r: rand(1.5, 4.5),
    vy: height * speed * (1 - depth * 0.3),
    phase: rand(0, TAU),
  };
}

function paletteAt(depth) {
  const f = Math.max(0, Math.min(1, depth)) * (PALETTE.length - 1);
  const index = Math.min(PALETTE.length - 2, Math.floor(f));
  const t = f - index;

  return PALETTE[index].map((color, stop) =>
    color.map((value, channel) => lerp(value, PALETTE[index + 1][stop][channel], t)),
  );
}

function css([r, g, b], alpha = 1) {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
}

function hexToRgb(hex) {
  return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}
