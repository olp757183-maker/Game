/**
 * Dead Zone: Realistic 2D Co-op Zombie Survival — Multiplayer Client Controller
 * Renders the gritty asphalt urban arena, cover vehicles/barricades, persistent blood/scorch/brass decals,
 * articulated top-down soldiers with flashlights & auto-aim laser sight, 12 monster species, 4 bosses,
 * dynamic night lighting, realistic filtered-noise SFX, and Non-Stop Live Upgrade Dock (1/2/3 keys or click).
 */

import socket from '../../js/socket.js';
import i18n from '../../js/language.js';
import { showToast, escapeHtml } from '../../js/utils.js';
import { SOCKET_EVENTS } from '../../shared/constants.js';
import {
  WORLD_W, WORLD_H,
  MAX_WEAPONS, MAX_WEAPON_UPGRADES,
  MAX_SKILLS, MAX_SKILL_UPGRADES,
  WEAPONS, SKILL_DEFS, MONSTER_SPECS,
  URBAN_OBSTACLES, URBAN_LAMPS
} from '../../shared/zombie-data.js';

function resolveClientObstacles(ent, radius) {
  for (const ob of URBAN_OBSTACLES) {
    const cx = Math.max(ob.x, Math.min(ent.x, ob.x + ob.w));
    const cy = Math.max(ob.y, Math.min(ent.y, ob.y + ob.h));
    const dx = ent.x - cx, dy = ent.y - cy;
    const dSq = dx * dx + dy * dy;
    if (dSq < radius * radius) {
      const d = Math.sqrt(dSq) || 0.001;
      ent.x += (dx / d) * (radius - d);
      ent.y += (dy / d) * (radius - d);
    }
  }
}

function lerpAngle(a, b, t) {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class ZombieClient {
  constructor(containerElement, roomId) {
    this.container = containerElement;
    this.roomId = roomId;
    this.state = null;
    this.activeGameId = null;
    this.frame = null;
    this.frameReceivedAt = performance.now();

    // Local VFX & Input State
    this.isMobileDevice = window.innerWidth <= 768 || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
    this.keys = new Set();
    this.joy = { active: false, pointerId: null, x: 0, y: 0 };
    this.forceJoystick = false;
    this.mouseScreen = { x: 400, y: 300 };
    this.mouseDown = false;
    this.autoAim = true;
    // Default night lighting off on mobile phones for silky 60FPS (user can still toggle ON with 1 tap)
    this.nightLighting = !this.isMobileDevice;
    this.soundOn = true;
    this.destroyed = false;

    this.camX = WORLD_W / 2;
    this.camY = WORLD_H / 2;
    this.shakeMag = 0;
    this.elapsed = 0;
    this.lastNow = performance.now();
    this.rafId = null;
    this.inputTimer = null;
    this.bannerTimer = null;

    // 60FPS Smooth Interpolation & Client Prediction state
    this.renderPlayers = new Map();
    this.renderZombies = new Map();
    this.lastSentInputSig = '';
    this.lastInputSentAt = 0;

    this.particles = [];
    this.shockwaves = [];
    this.lightningBolts = [];
    this.railBeams = [];
    this.floatTexts = [];
    this.dynamicFlashes = [];

    this.lastOfferSig = '';
    this.lastBuildSig = '';
    this.lastSquadSig = '';
    this.upgradeDockVisible = false;
    this.audioCtx = null;
    this.noiseBuf = null;

    this.mountDOM();
    this.initCanvases();
    this.bindEvents();
    this.startLoop();
  }

  isAr() {
    return i18n.getLanguage() === 'ar';
  }

  // --- Filtered-Noise Realistic SFX ---
  getAudio() {
    if (!this.soundOn) return null;
    if (!this.audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const len = this.audioCtx.sampleRate * 1.2;
      this.noiseBuf = this.audioCtx.createBuffer(1, len, this.audioCtx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') this.audioCtx.resume();
    return this.audioCtx;
  }

  playNoise({ dur = 0.08, type = 'bandpass', freq = 1200, q = 1, vol = 0.1, decay = 0.07 }) {
    try {
      const ac = this.getAudio(); if (!ac || !this.noiseBuf) return;
      const src = ac.createBufferSource(); src.buffer = this.noiseBuf;
      const f = ac.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, ac.currentTime); f.Q.setValueAtTime(q, ac.currentTime);
      const g = ac.createGain(); g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + decay);
      src.connect(f); f.connect(g); g.connect(ac.destination);
      src.start(ac.currentTime, Math.random() * 0.4, dur);
    } catch {}
  }

  playTone(freq, dur, type = 'sine', vol = 0.07, slide = null) {
    try {
      const ac = this.getAudio(); if (!ac) return;
      const o = ac.createOscillator(); const g = ac.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, ac.currentTime);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), ac.currentTime + dur);
      g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
      o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
    } catch {}
  }

  playSfx(kind, wepId = null) {
    if (!this.soundOn) return;
    if (kind === 'shoot') {
      if (wepId === 'shotgun') { this.playNoise({ dur: 0.13, type: 'lowpass', freq: 950, vol: 0.15, decay: 0.12 }); this.playTone(95, 0.09, 'triangle', 0.1, 30); }
      else if (wepId === 'sniper' || wepId === 'railgun') { this.playNoise({ dur: 0.14, type: 'bandpass', freq: 1800, vol: 0.14, decay: 0.13 }); this.playTone(wepId === 'railgun' ? 880 : 110, 0.12, 'sawtooth', 0.08, 45); }
      else if (wepId === 'flamethrower') { this.playNoise({ dur: 0.05, type: 'lowpass', freq: 520, vol: 0.05, decay: 0.045 }); }
      else { this.playNoise({ dur: 0.065, type: 'bandpass', freq: 1450 + Math.random() * 300, vol: 0.085, decay: 0.055 }); }
    } else if (kind === 'boom') {
      this.playNoise({ dur: 0.45, type: 'lowpass', freq: 240, q: 0.7, vol: 0.2, decay: 0.4 });
      this.playTone(72, 0.3, 'sine', 0.14, 22);
    } else if (kind === 'gem') {
      this.playTone(940 + Math.random() * 180, 0.045, 'triangle', 0.04, 1320);
    } else if (kind === 'levelUp') {
      [440, 554, 659, 880].forEach((f, i) => setTimeout(() => this.playTone(f, 0.12, 'triangle', 0.07), i * 55));
    } else if (kind === 'pickUpg') {
      this.playTone(600, 0.1, 'triangle', 0.07, 960);
    } else if (kind === 'zap') {
      this.playNoise({ dur: 0.09, type: 'highpass', freq: 2500, q: 2, vol: 0.07, decay: 0.08 });
    } else if (kind === 'freeze') {
      this.playTone(1380, 0.16, 'sine', 0.07, 420);
    } else if (kind === 'boss') {
      this.playNoise({ dur: 0.55, type: 'lowpass', freq: 185, q: 1.5, vol: 0.18, decay: 0.5 });
      this.playTone(90, 0.45, 'sawtooth', 0.11, 34);
    } else if (kind === 'revive') {
      [392, 523, 659, 784].forEach((f, i) => setTimeout(() => this.playTone(f, 0.14, 'sine', 0.08), i * 60));
    }
  }

  // --- Mount Persistent Stage & Tactical HUD ---
  mountDOM() {
    const ar = this.isAr();
    this.container.innerHTML = `
      <div class="zombie-stage-wrap" id="zs-stage-wrap" dir="${ar ? 'rtl' : 'ltr'}">
        <div class="zs-xp-wrap"><div class="zs-xp-fill" id="zs-xp-fill"></div></div>
        <canvas class="zs-canvas" id="zs-canvas"></canvas>

        <div class="zs-hud-top" id="zs-hud-top">
          <strong style="color:#f59e0b;">☣️ ${ar ? 'المنطقة الميتة' : 'Dead Zone'}</strong>
          <span class="zs-pill" id="zs-wave-pill">🌊 ${ar ? 'موجة 1' : 'Wave 1'}</span>
          <span class="zs-pill" id="zs-time-pill" dir="ltr">⏱ 00:00</span>
          <span class="zs-pill" id="zs-lvl-pill" style="color:#facc15;" dir="ltr">★ Lv.1</span>
          <span class="zs-pill" id="zs-kills-pill" style="color:#f87171;">💀 0</span>
          <span class="zs-pill" id="zs-wep-pill" style="color:#38bdf8;" dir="ltr">🔫 1/4 | ⚡ 0/7</span>
          <button type="button" class="zs-btn active" id="zs-autoaim-btn">🎯 ${ar ? 'تصويب تلقائي: ON' : 'Auto-Aim: ON'}</button>
          <button type="button" class="zs-btn" id="zs-light-btn">🔦 ${ar ? `إضاءة ليلية: ${this.nightLighting ? 'ON' : 'OFF'}` : `Night: ${this.nightLighting ? 'ON' : 'OFF'}`}</button>
          <button type="button" class="zs-btn" id="zs-joy-btn" title="${ar ? 'عجلة التحرك' : 'Virtual Joystick'}">🕹️</button>
          <button type="button" class="zs-btn" id="zs-sound-btn">🔊</button>
        </div>

        <div class="zs-boss-bar" id="zs-boss-bar">
          <div class="zs-boss-row">
            <span id="zs-boss-name" style="color:#fca5a5;">👹 Boss</span>
            <span id="zs-boss-hp-text" dir="ltr">1000 / 1000</span>
          </div>
          <div class="zs-boss-track"><div class="zs-boss-fill" id="zs-boss-fill"></div></div>
        </div>

        <div class="zs-squad-panel" id="zs-squad-panel"></div>

        <div class="zs-build-strip" id="zs-build-strip">
          <div class="zs-build-title">🎖️ ${ar ? 'ترسانتك ومهاراتك' : 'Arsenal & Skills'}</div>
          <div id="zs-build-list">${ar ? 'اجمع البيس (XP) للترقية!' : 'Collect XP to upgrade!'}</div>
        </div>

        <div class="zs-banner" id="zs-banner"></div>

        <!-- NON-STOP LIVE UPGRADE DOCK -->
        <div class="zs-upgrade-dock" id="zs-upgrade-dock">
          <div class="zs-upg-header">
            <strong style="color:#f59e0b;">⚡ ${ar ? 'ترقية حية بدون توقف — اضغط [1] [2] [3] أو انقر:' : 'Live Upgrade (No Pause!) — Press [1] [2] [3] or Click:'}</strong>
            <span id="zs-upg-queue-badge" style="color:#38bdf8;font-weight:800;"></span>
            <div class="zs-upg-timer-track"><div class="zs-upg-timer-fill" id="zs-upg-timer-fill"></div></div>
          </div>
          <div class="zs-upg-cards" id="zs-upg-cards"></div>
        </div>

        <!-- 360° Virtual Movement Joystick Wheel (Mobile / Touch / Toggleable) -->
        <div class="zs-joystick-zone" id="zs-joystick-zone" dir="ltr" aria-label="Movement Joystick">
          <div class="zs-joystick-base" id="zs-joystick-base">
            <span class="zs-joy-arrow up">▲</span>
            <span class="zs-joy-arrow down">▼</span>
            <span class="zs-joy-arrow left">◀</span>
            <span class="zs-joy-arrow right">▶</span>
            <div class="zs-joystick-knob" id="zs-joystick-knob"></div>
          </div>
        </div>
      </div>
    `;

    this.wrapEl = this.container.querySelector('#zs-stage-wrap');
    this.canvas = this.container.querySelector('#zs-canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.lightCanvas = document.createElement('canvas');
    this.lightCtx = this.lightCanvas.getContext('2d');

    // Cache HUD element references once (ZERO querySelector inside 60FPS loop or 20Hz HUD updates!)
    this.hudRefs = {
      waveEl: this.container.querySelector('#zs-wave-pill'),
      timeEl: this.container.querySelector('#zs-time-pill'),
      lvlEl: this.container.querySelector('#zs-lvl-pill'),
      killsEl: this.container.querySelector('#zs-kills-pill'),
      wepEl: this.container.querySelector('#zs-wep-pill'),
      xpFill: this.container.querySelector('#zs-xp-fill'),
      buildList: this.container.querySelector('#zs-build-list'),
      bossBar: this.container.querySelector('#zs-boss-bar'),
      bossName: this.container.querySelector('#zs-boss-name'),
      bossHpText: this.container.querySelector('#zs-boss-hp-text'),
      bossFill: this.container.querySelector('#zs-boss-fill'),
      squadPanel: this.container.querySelector('#zs-squad-panel'),
      upgradeDock: this.container.querySelector('#zs-upgrade-dock'),
      upgTimerFill: this.container.querySelector('#zs-upg-timer-fill'),
      upgQueueBadge: this.container.querySelector('#zs-upg-queue-badge'),
      upgCards: this.container.querySelector('#zs-upg-cards'),
      bannerEl: this.container.querySelector('#zs-banner'),
      lightBtn: this.container.querySelector('#zs-light-btn')
    };
  }

  initCanvases() {
    // Pre-baked soft radial glow sprite (eliminates 20+ createRadialGradient calls per frame!)
    this.glowSprite = document.createElement('canvas');
    this.glowSprite.width = 128;
    this.glowSprite.height = 128;
    const gCtx = this.glowSprite.getContext('2d');
    const gg = gCtx.createRadialGradient(64, 64, 4, 64, 64, 64);
    gg.addColorStop(0, 'rgba(0,0,0,1)');
    gg.addColorStop(0.55, 'rgba(0,0,0,0.55)');
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    gCtx.fillStyle = gg;
    gCtx.fillRect(0, 0, 128, 128);

    // Procedural Gritty Asphalt Texture
    const tile = document.createElement('canvas');
    tile.width = 256; tile.height = 256;
    const atx = tile.getContext('2d');
    atx.fillStyle = '#252930'; atx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3200; i++) {
      const v = 28 + Math.floor(Math.random() * 24);
      atx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
      atx.fillRect(Math.random() * 256, Math.random() * 256, Math.random() * 2.2, Math.random() * 2.2);
    }
    atx.strokeStyle = 'rgba(12,14,18,0.45)'; atx.lineWidth = 1;
    for (let c = 0; c < 6; c++) {
      let cx = Math.random() * 256, cy = Math.random() * 256;
      atx.beginPath(); atx.moveTo(cx, cy);
      for (let s = 0; s < 5; s++) { cx += (Math.random() - 0.5) * 30; cy += (Math.random() - 0.5) * 30; atx.lineTo(cx, cy); }
      atx.stroke();
    }
    this.asphaltPattern = this.ctx.createPattern(tile, 'repeat');

    // Persistent Battlefield Decal Canvas (Roads + Blood + Scorch + Brass)
    this.decalCanvas = document.createElement('canvas');
    this.decalCanvas.width = WORLD_W;
    this.decalCanvas.height = WORLD_H;
    this.dCtx = this.decalCanvas.getContext('2d');
    this.resetDecalMap();
    this.resizeCanvas();
  }

  resetDecalMap() {
    const dCtx = this.dCtx;
    dCtx.clearRect(0, 0, WORLD_W, WORLD_H);
    for (const [qx, qy, qw, qh] of [[0, 0, 880, 620], [1520, 0, 880, 620], [0, 1180, 880, 620], [1520, 1180, 880, 620]]) {
      dCtx.fillStyle = '#353a44'; dCtx.fillRect(qx, qy, qw, qh);
      dCtx.strokeStyle = '#525866'; dCtx.lineWidth = 6; dCtx.strokeRect(qx + 3, qy + 3, qw - 6, qh - 6);
      dCtx.strokeStyle = 'rgba(20,24,30,0.35)'; dCtx.lineWidth = 1.5;
      for (let sx = qx; sx < qx + qw; sx += 80) { dCtx.beginPath(); dCtx.moveTo(sx, qy); dCtx.lineTo(sx, qy + qh); dCtx.stroke(); }
      for (let sy = qy; sy < qy + qh; sy += 80) { dCtx.beginPath(); dCtx.moveTo(qx, sy); dCtx.lineTo(qx + qw, sy); dCtx.stroke(); }
    }
    dCtx.strokeStyle = 'rgba(202, 158, 52, 0.52)'; dCtx.lineWidth = 5; dCtx.setLineDash([36, 26]);
    dCtx.beginPath();
    dCtx.moveTo(0, WORLD_H / 2); dCtx.lineTo(900, WORLD_H / 2);
    dCtx.moveTo(1500, WORLD_H / 2); dCtx.lineTo(WORLD_W, WORLD_H / 2);
    dCtx.moveTo(WORLD_W / 2, 0); dCtx.lineTo(WORLD_W / 2, 640);
    dCtx.moveTo(WORLD_W / 2, 1160); dCtx.lineTo(WORLD_W / 2, WORLD_H);
    dCtx.stroke(); dCtx.setLineDash([]);

    dCtx.fillStyle = 'rgba(215, 220, 228, 0.34)';
    for (let i = 0; i < 7; i++) {
      dCtx.fillRect(920, 680 + i * 66, 56, 32); dCtx.fillRect(1424, 680 + i * 66, 56, 32);
      dCtx.fillRect(980 + i * 68, 610, 34, 52); dCtx.fillRect(980 + i * 68, 1138, 34, 52);
    }
  }

  stampBlood(x, y, amt = 1) {
    const dCtx = this.dCtx;
    for (let i = 0; i < amt * 3; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.random() * (10 + amt * 7);
      const r = 2 + Math.random() * (3 + amt * 1.8);
      dCtx.fillStyle = Math.random() > 0.4 ? 'rgba(95, 14, 18, 0.72)' : 'rgba(62, 8, 12, 0.8)';
      dCtx.beginPath(); dCtx.ellipse(x + Math.cos(a) * d, y + Math.sin(a) * d, r, r * 0.75, Math.random() * Math.PI, 0, Math.PI * 2); dCtx.fill();
    }
  }

  stampScorch(x, y, radius) {
    const g = this.dCtx.createRadialGradient(x, y, 4, x, y, radius);
    g.addColorStop(0, 'rgba(8,8,10,0.82)'); g.addColorStop(0.55, 'rgba(22,18,16,0.5)'); g.addColorStop(1, 'rgba(22,18,16,0)');
    this.dCtx.fillStyle = g; this.dCtx.beginPath(); this.dCtx.arc(x, y, radius, 0, Math.PI * 2); this.dCtx.fill();
  }

  stampCasing(x, y, angle) {
    this.dCtx.save(); this.dCtx.translate(x, y); this.dCtx.rotate(angle);
    this.dCtx.fillStyle = '#d4a137'; this.dCtx.fillRect(-2.3, -0.9, 4.6, 1.8);
    this.dCtx.restore();
  }

  resizeCanvas() {
    if (!this.canvas || !this.wrapEl) return;
    const rect = this.wrapEl.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width));
    const h = Math.max(300, Math.floor(rect.height));
    const maxDpr = w <= 768 ? 1.2 : 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.viewW = w;
    this.viewH = h;
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 1/3 resolution offscreen lighting mask looks identically soft with ~60% less fillrate cost
    this.lightCanvas.width = Math.max(160, Math.floor(w * 0.34));
    this.lightCanvas.height = Math.max(120, Math.floor(h * 0.34));
  }

  showBanner(msg, color = '#dc2626', dur = 2600) {
    const el = this.hudRefs?.bannerEl;
    if (!el) return;
    el.textContent = msg;
    el.style.borderColor = color;
    el.style.opacity = '1';
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => { if (el) el.style.opacity = '0'; }, dur);
  }

  spawnBurst(x, y, color, count = 8, spd = 140) {
    const cap = this.isMobileDevice ? 110 : 200;
    const actualCount = this.isMobileDevice ? Math.max(3, Math.ceil(count * 0.6)) : count;
    for (let i = 0; i < actualCount; i++) {
      if (this.particles.length >= cap) break;
      const a = Math.random() * Math.PI * 2, s = (0.25 + Math.random() * 0.85) * spd;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: 1.8 + Math.random() * 2.8, color, life: 0.25 + Math.random() * 0.3, maxLife: 0.55 });
    }
  }

  chooseLiveUpgrade(index) {
    if (!this.state || this.state.isSpectator) return;
    socket.sendGameAction({ type: 'CHOOSE_UPGRADE', index }, this.roomId);
  }

  // --- Event Binding & 20Hz Input Streaming ---
  bindEvents() {
    this._onResize = () => this.resizeCanvas();
    window.addEventListener('resize', this._onResize);
    if (typeof ResizeObserver !== 'undefined' && this.wrapEl) {
      this._resizeObserver = new ResizeObserver(() => this.resizeCanvas());
      this._resizeObserver.observe(this.wrapEl);
    }

    this._onFrame = (frame) => {
      if (!frame || frame.roomId !== this.roomId) return;
      this.frame = frame;
      this.frameReceivedAt = performance.now();
      this.processFrameEvents(frame);
      this.syncHUD(frame);
    };
    socket.on(SOCKET_EVENTS.ZOMBIE_FRAME, this._onFrame);

    this._onKeyDown = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      this.keys.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (this.frame?.offers?.[this.state?.myPlayerId]) {
        if (e.key === '1' || e.code === 'Digit1' || e.code === 'Numpad1') this.chooseLiveUpgrade(0);
        else if (e.key === '2' || e.code === 'Digit2' || e.code === 'Numpad2') this.chooseLiveUpgrade(1);
        else if (e.key === '3' || e.code === 'Digit3' || e.code === 'Numpad3') this.chooseLiveUpgrade(2);
      }
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);

    this._onPointerMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseScreen.x = e.clientX - rect.left;
      this.mouseScreen.y = e.clientY - rect.top;
    };
    this._onPointerDown = (e) => {
      this.mouseDown = true;
      this._onPointerMove(e);
    };
    this._onPointerUp = () => { this.mouseDown = false; };
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);

    // 360° Virtual Movement Joystick Wheel (Multi-touch safe via pointer capture)
    const joyZone = this.container.querySelector('#zs-joystick-zone');
    const joyBase = this.container.querySelector('#zs-joystick-base');
    const joyKnob = this.container.querySelector('#zs-joystick-knob');
    const updateJoyFromPoint = (clientX, clientY) => {
      if (!joyBase || !joyKnob) return;
      const rect = joyBase.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxR = Math.max(24, rect.width * 0.36);
      const dx = clientX - cx;
      const dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, maxR);
      const ang = Math.atan2(dy, dx);
      const kx = Math.cos(ang) * clamped;
      const ky = Math.sin(ang) * clamped;
      joyKnob.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0)`;

      const norm = clamped / maxR;
      if (norm < 0.12) {
        this.joy.x = 0;
        this.joy.y = 0;
      } else {
        this.joy.x = Number((Math.cos(ang) * norm).toFixed(3));
        this.joy.y = Number((Math.sin(ang) * norm).toFixed(3));
      }
    };
    const resetJoy = () => {
      this.joy.active = false;
      this.joy.pointerId = null;
      this.joy.x = 0;
      this.joy.y = 0;
      if (joyKnob) joyKnob.style.transform = 'translate3d(0, 0, 0)';
      if (joyBase) joyBase.classList.remove('active');
    };
    if (joyZone && joyBase) {
      joyZone.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.joy.active = true;
        this.joy.pointerId = e.pointerId;
        joyBase.classList.add('active');
        try { joyZone.setPointerCapture(e.pointerId); } catch {}
        updateJoyFromPoint(e.clientX, e.clientY);
      });
      joyZone.addEventListener('pointermove', (e) => {
        if (!this.joy.active || e.pointerId !== this.joy.pointerId) return;
        e.preventDefault();
        updateJoyFromPoint(e.clientX, e.clientY);
      });
      const endJoy = (e) => {
        if (!this.joy.active || e.pointerId !== this.joy.pointerId) return;
        resetJoy();
      };
      joyZone.addEventListener('pointerup', endJoy);
      joyZone.addEventListener('pointercancel', endJoy);
      joyZone.addEventListener('lostpointercapture', () => { if (this.joy.active) resetJoy(); });
    }

    // Top HUD buttons
    this.container.querySelector('#zs-joy-btn')?.addEventListener('click', (e) => {
      this.forceJoystick = !this.forceJoystick;
      e.currentTarget.classList.toggle('active', this.forceJoystick);
      if (joyZone) joyZone.classList.toggle('force-visible', this.forceJoystick);
    });
    this.container.querySelector('#zs-autoaim-btn')?.addEventListener('click', (e) => {
      this.autoAim = !this.autoAim;
      e.target.classList.toggle('active', this.autoAim);
      e.target.textContent = this.isAr()
        ? `🎯 تصويب تلقائي: ${this.autoAim ? 'ON' : 'OFF'}`
        : `🎯 Auto-Aim: ${this.autoAim ? 'ON' : 'OFF'}`;
    });
    this.container.querySelector('#zs-light-btn')?.addEventListener('click', (e) => {
      this.nightLighting = !this.nightLighting;
      e.target.textContent = this.isAr()
        ? `🔦 إضاءة ليلية: ${this.nightLighting ? 'ON' : 'OFF'}`
        : `🔦 Night: ${this.nightLighting ? 'ON' : 'OFF'}`;
    });
    this.container.querySelector('#zs-sound-btn')?.addEventListener('click', (e) => {
      this.soundOn = !this.soundOn;
      e.target.textContent = this.soundOn ? '🔊' : '🔇';
    });

    this._onVisibility = () => {
      if (document.hidden) {
        if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
      } else if (!this.destroyed && !this.rafId) {
        this.lastNow = performance.now();
        this.startLoop();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibility);

    // Smart Delta Input Pump (only emits when input changes or at 5Hz heartbeat while moving — ~80% less upstream traffic!)
    this.inputTimer = setInterval(() => {
      if (this.destroyed || !this.state || this.state.isSpectator || this.state.status !== 'PLAYING') return;
      const { mx, my } = this.getLocalMoveVector();

      const me = this.renderPlayers.get(this.state.myPlayerId) || this.frame?.players?.find(p => p.id === this.state.myPlayerId);
      let aimAngle = 0;
      if (me && !this.autoAim) {
        const wx = this.camX - (this.viewW || 800) / 2 + this.mouseScreen.x;
        const wy = this.camY - (this.viewH || 600) / 2 + this.mouseScreen.y;
        aimAngle = Number(Math.atan2(wy - me.y, wx - me.x).toFixed(2));
      }

      const qMx = Number(mx.toFixed(2));
      const qMy = Number(my.toFixed(2));
      const firing = this.autoAim || this.mouseDown;
      const sig = `${qMx}|${qMy}|${this.autoAim ? 1 : 0}|${firing ? 1 : 0}|${this.autoAim ? 0 : aimAngle}`;
      const now = performance.now();
      const isMoving = qMx !== 0 || qMy !== 0;

      if (sig !== this.lastSentInputSig || (isMoving && now - this.lastInputSentAt > 250)) {
        this.lastSentInputSig = sig;
        this.lastInputSentAt = now;
        socket.emit(SOCKET_EVENTS.ZOMBIE_INPUT, {
          roomId: this.roomId,
          mx: qMx, my: qMy, aimAngle,
          autoAim: this.autoAim,
          firing
        });
      }
    }, 50);
  }

  getLocalMoveVector() {
    let mx = 0, my = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.joy.active && (this.joy.x !== 0 || this.joy.y !== 0)) {
      mx = this.joy.x;
      my = this.joy.y;
    }
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    return { mx, my };
  }

  handleActionError(err) {
    const msg = this.isAr() ? (err?.messageAr || err?.messageEn) : (err?.messageEn || err?.messageAr);
    if (msg) showToast(msg, 'warning');
  }

  update(gameState) {
    if (!gameState) return;
    if (gameState.gameId && gameState.gameId !== this.activeGameId) {
      this.activeGameId = gameState.gameId;
      this.resetDecalMap();
      this.particles = []; this.shockwaves = []; this.lightningBolts = [];
      this.railBeams = []; this.floatTexts = []; this.dynamicFlashes = [];
      this.renderPlayers.clear(); this.renderZombies.clear();
      this.lastOfferSig = ''; this.lastBuildSig = ''; this.lastSquadSig = ''; this.lastSentInputSig = '';
      if (typeof gameState.rules?.nightLighting === 'boolean') {
        this.nightLighting = this.isMobileDevice ? false : gameState.rules.nightLighting;
        const lb = this.hudRefs?.lightBtn;
        if (lb) lb.textContent = this.isAr() ? `🔦 إضاءة ليلية: ${this.nightLighting ? 'ON' : 'OFF'}` : `🔦 Night: ${this.nightLighting ? 'ON' : 'OFF'}`;
      }
    }
    this.state = gameState;
    if (gameState.initialFrame && !this.frame) {
      this.frame = gameState.initialFrame;
      this.frameReceivedAt = performance.now();
      this.syncHUD(this.frame);
    }
  }

  processFrameEvents(frame) {
    const myId = this.state?.myPlayerId;
    const ar = this.isAr();
    for (const ev of (frame.events || [])) {
      if (ev.type === 'shoot') {
        this.dynamicFlashes.push({ x: ev.x, y: ev.y, r: 120, color: ev.freeze ? 'rgba(125,211,252,0.8)' : 'rgba(255,210,120,0.85)', life: 0.055, maxLife: 0.055 });
        if (ev.playerId === myId) {
          this.playSfx('shoot', ev.wepId);
          if (ev.wepId === 'shotgun' || ev.wepId === 'sniper' || ev.wepId === 'rpg') this.shakeMag = Math.max(this.shakeMag, 3);
        }
        if (ev.wepId !== 'flamethrower' && ev.wepId !== 'railgun' && Math.random() < 0.65) {
          const ea = ev.angle + Math.PI / 2 + (Math.random() - 0.5) * 0.4;
          this.stampCasing(ev.x + Math.cos(ea) * 12, ev.y + Math.sin(ea) * 12, Math.random() * Math.PI);
        }
      } else if (ev.type === 'blood') {
        this.stampBlood(ev.x, ev.y, ev.amt || 1);
        this.spawnBurst(ev.x, ev.y, ev.boom ? '#f97316' : '#7f1d1d', ev.amt >= 3 ? 22 : 9, 150);
      } else if (ev.type === 'boom') {
        this.shockwaves.push({ x: ev.x, y: ev.y, r: 10, maxR: ev.r, color: ev.color || '#f97316', life: 0.34, maxLife: 0.34 });
        this.stampScorch(ev.x, ev.y, ev.r * 0.65);
        this.dynamicFlashes.push({ x: ev.x, y: ev.y, r: ev.r * 1.9, color: 'rgba(255,155,45,0.95)', life: 0.2, maxLife: 0.2 });
        this.spawnBurst(ev.x, ev.y, ev.color || '#fb923c', 18, 240);
        this.playSfx('boom');
        this.shakeMag = Math.max(this.shakeMag, ev.r > 100 ? 7.5 : 4.5);
      } else if (ev.type === 'zap' && Array.isArray(ev.pts)) {
        for (let i = 0; i < ev.pts.length - 1; i++) {
          this.lightningBolts.push({ x1: ev.pts[i].x, y1: ev.pts[i].y, x2: ev.pts[i + 1].x, y2: ev.pts[i + 1].y, life: 0.18 });
        }
        this.playSfx('zap');
      } else if (ev.type === 'rail') {
        this.railBeams.push({ x1: ev.x1, y1: ev.y1, x2: ev.x2, y2: ev.y2, life: 0.16, maxLife: 0.16 });
      } else if (ev.type === 'freeze') {
        this.shockwaves.push({ x: ev.x, y: ev.y, r: 12, maxR: ev.r, color: '#38bdf8', life: 0.38, maxLife: 0.38 });
        this.playSfx('freeze');
      } else if (ev.type === 'emp') {
        this.shockwaves.push({ x: ev.x, y: ev.y, r: 10, maxR: ev.r, color: '#a855f7', life: 0.34, maxLife: 0.34 });
        this.playSfx('zap');
      } else if (ev.type === 'float') {
        this.floatTexts.push({ x: ev.x, y: ev.y, text: ev.text, color: ev.color || '#fff', size: ev.size || 12, vy: -36, life: 0.78, maxLife: 0.78 });
      } else if (ev.type === 'banner') {
        this.showBanner(ar ? (ev.msgAr || ev.msgEn) : (ev.msgEn || ev.msgAr), ev.color || '#f59e0b', 2800);
      } else if (ev.type === 'sfx') {
        if (!ev.playerId || ev.playerId === myId) this.playSfx(ev.kind);
      }
    }
  }

  syncHUD(frame) {
    const ar = this.isAr();
    const myId = this.state?.myPlayerId;
    const isSpec = Boolean(this.state?.isSpectator);
    const me = (!isSpec && frame.players?.find(p => p.id === myId)) || frame.players?.[0];
    const h = this.hudRefs;
    if (!h) return;

    if (h.waveEl) h.waveEl.textContent = ar ? `🌊 موجة ${frame.wave}` : `🌊 Wave ${frame.wave}`;
    if (h.timeEl) {
      const m = Math.floor(frame.elapsed / 60), s = Math.floor(frame.elapsed % 60);
      h.timeEl.textContent = `⏱ ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    if (h.killsEl) h.killsEl.textContent = `💀 ${frame.totalKills}`;

    if (me) {
      if (h.xpFill) h.xpFill.style.width = `${Math.min(100, (me.xp / Math.max(1, me.xpn)) * 100)}%`;
      if (h.lvlEl) h.lvlEl.textContent = `★ Lv.${me.lvl} (${me.xp}/${me.xpn})`;
      const skCount = Object.keys(me.sks || {}).length;
      if (h.wepEl) h.wepEl.textContent = `🔫 ${me.weps.length}/${MAX_WEAPONS} | ⚡ ${skCount}/${MAX_SKILLS}`;

      const buildSig = JSON.stringify([me.weps, me.sks, ar]);
      if (buildSig !== this.lastBuildSig) {
        this.lastBuildSig = buildSig;
        if (h.buildList) {
          const wHtml = me.weps.map(w => {
            const sp = WEAPONS[w.id];
            const tag = w.u >= MAX_WEAPON_UPGRADES ? '<span style="color:#facc15;">MAX★</span>' : `${w.u}/${MAX_WEAPON_UPGRADES}`;
            return `<div class="zs-b-row"><span>${sp.icon} ${escapeHtml(ar ? sp.nameAr : sp.nameEn)}</span><strong style="color:#38bdf8;">${tag}</strong></div>`;
          }).join('');
          const sHtml = Object.entries(me.sks || {}).map(([id, lvl]) => {
            const sk = SKILL_DEFS.find(x => x.id === id);
            if (!sk) return '';
            const tag = lvl >= MAX_SKILL_UPGRADES ? '<span style="color:#facc15;">MAX★</span>' : `${lvl}/${MAX_SKILL_UPGRADES}`;
            return `<div class="zs-b-row"><span>${sk.icon} ${escapeHtml(ar ? sk.nameAr : sk.nameEn)}</span><strong style="color:#f59e0b;">${tag}</strong></div>`;
          }).join('');
          h.buildList.innerHTML = `
            <div class="zs-b-head">🔫 ${ar ? `الأسلحة (${me.weps.length}/${MAX_WEAPONS})` : `Weapons (${me.weps.length}/${MAX_WEAPONS})`}</div>
            <div style="margin-bottom:5px;">${wHtml}</div>
            <div class="zs-b-head" style="border-top:1px solid rgba(255,255,255,0.1);padding-top:4px;">⚡ ${ar ? `المهارات (${skCount}/${MAX_SKILLS})` : `Skills (${skCount}/${MAX_SKILLS})`}</div>
            <div>${sHtml || `<span style="color:#64748b;">${ar ? 'اجمع البيس للترقية!' : 'Grab XP!'}</span>`}</div>
          `;
        }
      }
    }

    // Boss Bar
    if (h.bossBar) {
      if (frame.boss && frame.boss.hp > 0) {
        h.bossBar.style.display = 'block';
        if (h.bossName) h.bossName.textContent = ar ? frame.boss.nameAr : frame.boss.nameEn;
        if (h.bossHpText) h.bossHpText.textContent = `${frame.boss.hp} / ${frame.boss.maxHp}`;
        if (h.bossFill) h.bossFill.style.width = `${Math.max(0, (frame.boss.hp / frame.boss.maxHp) * 100)}%`;
      } else {
        h.bossBar.style.display = 'none';
      }
    }

    // Squad Panel — ONLY update DOM when stats actually change (eliminates 20Hz innerHTML thrashing!)
    if (h.squadPanel && frame.players) {
      const sqSig = frame.players.map(p => `${p.id}:${p.hp}/${p.maxHp}:${p.dn}:${Math.round((p.rv || 0) * 20)}:${p.lvl}:${p.k}:${p.gm}`).join('|');
      if (sqSig !== this.lastSquadSig) {
        this.lastSquadSig = sqSig;
        h.squadPanel.innerHTML = frame.players.map(p => {
          const pct = Math.max(0, Math.round((p.hp / Math.max(1, p.maxHp)) * 100));
          return `<div class="zs-mate-card ${p.dn ? 'downed' : ''}">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="color:${p.aCol};">${escapeHtml(p.username)}</strong>
              <span style="color:#f59e0b;font-weight:800;">Lv.${p.lvl}</span>
            </div>
            <div class="zs-hp-track"><div class="zs-hp-fill" style="width:${pct}%;background:${p.dn ? '#dc2626' : (pct < 35 ? '#d97706' : '#16a34a')};"></div></div>
            <div style="font-size:10px;color:#94a3b8;margin-top:2px;display:flex;justify-content:space-between;">
              <span>${p.dn ? `🩸 ${Math.round(p.rv * 100)}%` : `❤️ ${p.hp}/${p.maxHp}`}</span>
              <span>💀${p.k} 💎${p.gm}</span>
            </div>
          </div>`;
        }).join('');
      }
    }

    // Non-Stop Live Upgrade Dock (ONLY rebuild DOM when cards change!)
    const offer = (!isSpec && myId) ? frame.offers?.[myId] : null;
    if (h.upgradeDock) {
      if (!offer) {
        if (this.upgradeDockVisible) {
          h.upgradeDock.style.display = 'none';
          this.upgradeDockVisible = false;
        }
        this.lastOfferSig = '';
      } else {
        if (!this.upgradeDockVisible) {
          h.upgradeDock.style.display = 'block';
          this.upgradeDockVisible = true;
        }
        if (h.upgTimerFill) h.upgTimerFill.style.width = `${Math.max(0, (offer.timeLeft / offer.maxTime) * 100)}%`;
        if (h.upgQueueBadge) h.upgQueueBadge.textContent = offer.queueLen > 0 ? (ar ? `📦 الطابور: +${offer.queueLen}` : `📦 Queue: +${offer.queueLen}`) : '';

        const sig = offer.cards.map(c => c.id).join('|') + '|' + ar;
        if (sig !== this.lastOfferSig) {
          this.lastOfferSig = sig;
          if (h.upgCards) {
            h.upgCards.innerHTML = offer.cards.map((c, idx) => `
              <button type="button" class="zs-upg-card ${c.rarity}" data-idx="${idx}">
                <span class="zs-key-badge">${idx + 1}</span>
                <div class="zs-upg-title">${c.icon} ${escapeHtml(ar ? c.nameAr : c.nameEn)}</div>
                <div class="zs-upg-desc">${escapeHtml(ar ? c.descAr : c.descEn)}</div>
                <div class="zs-upg-cat">${escapeHtml(ar ? c.catAr : c.catEn)}</div>
              </button>
            `).join('');
            h.upgCards.querySelectorAll('.zs-upg-card').forEach(btn => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.chooseLiveUpgrade(parseInt(btn.getAttribute('data-idx'), 10));
              });
            });
          }
        }
      }
    }
  }

  // --- 60FPS Render Loop ---
  startLoop() {
    const tick = (now) => {
      if (this.destroyed) return;
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - this.lastNow) / 1000);
      this.lastNow = now;
      this.elapsed += dt;
      this.shakeMag = Math.max(0, this.shakeMag - dt * 28);

      // Decay local VFX
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i]; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 0.91; pt.vy *= 0.91; pt.life -= dt;
        if (pt.life <= 0) this.particles.splice(i, 1);
      }
      for (let i = this.shockwaves.length - 1; i >= 0; i--) { const sw = this.shockwaves[i]; sw.life -= dt; sw.r = sw.maxR * (1 - sw.life / sw.maxLife); if (sw.life <= 0) this.shockwaves.splice(i, 1); }
      for (let i = this.lightningBolts.length - 1; i >= 0; i--) { this.lightningBolts[i].life -= dt; if (this.lightningBolts[i].life <= 0) this.lightningBolts.splice(i, 1); }
      for (let i = this.railBeams.length - 1; i >= 0; i--) { this.railBeams[i].life -= dt; if (this.railBeams[i].life <= 0) this.railBeams.splice(i, 1); }
      for (let i = this.floatTexts.length - 1; i >= 0; i--) { const ft = this.floatTexts[i]; ft.y += ft.vy * dt; ft.life -= dt; if (ft.life <= 0) this.floatTexts.splice(i, 1); }
      for (let i = this.dynamicFlashes.length - 1; i >= 0; i--) { this.dynamicFlashes[i].life -= dt; if (this.dynamicFlashes[i].life <= 0) this.dynamicFlashes.splice(i, 1); }

      this.drawFrame(dt);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  drawObstacle(ctx, ob) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(ob.x + 6, ob.y + 8, ob.w, ob.h);
    if (ob.type === 'car') {
      const horiz = ob.w > ob.h;
      ctx.fillStyle = ob.burned ? '#272424' : ob.color; ctx.fillRect(ob.x, ob.y, ob.w, ob.h);
      ctx.strokeStyle = '#111827'; ctx.lineWidth = 2; ctx.strokeRect(ob.x, ob.y, ob.w, ob.h);
      ctx.fillStyle = ob.burned ? '#18181b' : '#1e293b';
      if (horiz) {
        ctx.fillRect(ob.x + 24, ob.y + 6, 20, ob.h - 12); ctx.fillRect(ob.x + ob.w - 36, ob.y + 6, 16, ob.h - 12);
        ctx.fillStyle = ob.burned ? '#332c2a' : 'rgba(255,255,255,0.08)'; ctx.fillRect(ob.x + 44, ob.y + 8, ob.w - 82, ob.h - 16);
        ctx.fillStyle = '#fef08a'; ctx.fillRect(ob.x + 1, ob.y + 5, 4, 10); ctx.fillRect(ob.x + 1, ob.y + ob.h - 15, 4, 10);
        ctx.fillStyle = '#991b1b'; ctx.fillRect(ob.x + ob.w - 5, ob.y + 5, 4, 10); ctx.fillRect(ob.x + ob.w - 5, ob.y + ob.h - 15, 4, 10);
      } else {
        ctx.fillRect(ob.x + 6, ob.y + 24, ob.w - 12, 20); ctx.fillRect(ob.x + 6, ob.y + ob.h - 36, ob.w - 12, 16);
        ctx.fillStyle = ob.burned ? '#332c2a' : 'rgba(255,255,255,0.08)'; ctx.fillRect(ob.x + 8, ob.y + 44, ob.w - 16, ob.h - 82);
      }
      if (ob.burned) {
        const flick = 6 + Math.sin(this.elapsed * 18 + ob.x) * 3;
        ctx.fillStyle = 'rgba(249,115,22,0.85)'; ctx.beginPath(); ctx.arc(ob.x + ob.w * 0.25, ob.y + ob.h * 0.5, flick, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(253,224,71,0.9)'; ctx.beginPath(); ctx.arc(ob.x + ob.w * 0.25, ob.y + ob.h * 0.5, flick * 0.5, 0, Math.PI * 2); ctx.fill();
      }
    } else if (ob.type === 'barrier') {
      ctx.fillStyle = '#64748b'; ctx.fillRect(ob.x, ob.y, ob.w, ob.h);
      ctx.strokeStyle = '#334155'; ctx.lineWidth = 2; ctx.strokeRect(ob.x, ob.y, ob.w, ob.h);
      ctx.fillStyle = '#eab308';
      if (ob.w > ob.h) { for (let x = ob.x + 6; x < ob.x + ob.w - 10; x += 22) ctx.fillRect(x, ob.y + 3, 10, 5); }
      else { for (let y = ob.y + 6; y < ob.y + ob.h - 10; y += 22) ctx.fillRect(ob.x + 3, y, 5, 10); }
    } else {
      ctx.fillStyle = ob.color; ctx.fillRect(ob.x, ob.y, ob.w, ob.h);
      ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 2;
      for (let rx = ob.x + 12; rx < ob.x + ob.w; rx += 14) { ctx.beginPath(); ctx.moveTo(rx, ob.y + 3); ctx.lineTo(rx, ob.y + ob.h - 3); ctx.stroke(); }
      ctx.strokeStyle = '#0f172a'; ctx.strokeRect(ob.x, ob.y, ob.w, ob.h);
    }
  }

  drawFrame(dt) {
    const ctx = this.ctx;
    const vw = this.viewW || 800, vh = this.viewH || 600;
    const f = this.frame;
    if (!f) {
      ctx.fillStyle = '#0c1018'; ctx.fillRect(0, 0, vw, vh);
      return;
    }

    const myId = this.state?.myPlayerId;
    const isSpec = Boolean(this.state?.isSpectator);
    const smoothT = Math.min(1, dt * 16);
    const frameAge = Math.min(0.08, Math.max(0, (performance.now() - this.frameReceivedAt) / 1000));

    // 1. Update smoothed / predicted player render coordinates (zero-lag local movement + 60FPS remote smoothing!)
    const activePlayerIds = new Set();
    const { mx: localMx, my: localMy } = this.getLocalMoveVector();
    for (const p of (f.players || [])) {
      activePlayerIds.add(p.id);
      let rp = this.renderPlayers.get(p.id);
      if (!rp) {
        rp = { x: p.x, y: p.y, a: p.a, wp: p.wp };
        this.renderPlayers.set(p.id, rp);
      } else if (p.id === myId && !isSpec && !p.dn && this.state?.status === 'PLAYING') {
        // Client-side instant prediction + smooth reconciliation to server truth
        const spd = p.spd || 225;
        if (localMx !== 0 || localMy !== 0) {
          rp.x = Math.max(24, Math.min(WORLD_W - 24, rp.x + localMx * spd * dt));
          rp.y = Math.max(24, Math.min(WORLD_H - 24, rp.y + localMy * spd * dt));
          resolveClientObstacles(rp, 16);
          rp.wp += dt * 11;
        }
        const errX = p.x - rp.x, errY = p.y - rp.y;
        const errSq = errX * errX + errY * errY;
        if (errSq > 160 * 160) {
          rp.x = p.x; rp.y = p.y;
        } else {
          const pull = (localMx !== 0 || localMy !== 0) ? Math.min(1, dt * 7) : Math.min(1, dt * 15);
          rp.x += errX * pull;
          rp.y += errY * pull;
        }
        rp.a = lerpAngle(rp.a, p.a, Math.min(1, dt * 22));
      } else {
        const dx = p.x - rp.x, dy = p.y - rp.y;
        if (dx * dx + dy * dy > 220 * 220) { rp.x = p.x; rp.y = p.y; }
        else { rp.x += dx * smoothT; rp.y += dy * smoothT; }
        rp.a = lerpAngle(rp.a, p.a, smoothT);
        rp.wp = p.wp;
      }
    }
    for (const id of this.renderPlayers.keys()) { if (!activePlayerIds.has(id)) this.renderPlayers.delete(id); }

    // 2. Smoothly interpolate all zombies at 60FPS
    const activeZombieIds = new Set();
    for (const z of (f.zombies || [])) {
      activeZombieIds.add(z.id);
      let rz = this.renderZombies.get(z.id);
      if (!rz) {
        rz = { x: z.x, y: z.y, a: z.a };
        this.renderZombies.set(z.id, rz);
      } else {
        const dx = z.x - rz.x, dy = z.y - rz.y;
        if (dx * dx + dy * dy > 240 * 240) { rz.x = z.x; rz.y = z.y; }
        else { rz.x += dx * smoothT; rz.y += dy * smoothT; }
        rz.a = lerpAngle(rz.a, z.a, smoothT);
      }
    }
    for (const id of this.renderZombies.keys()) { if (!activeZombieIds.has(id)) this.renderZombies.delete(id); }

    const followPlayer = f.players?.find(p => p.id === myId) || f.players?.find(p => !p.dn) || f.players?.[0];
    const followPos = followPlayer ? (this.renderPlayers.get(followPlayer.id) || followPlayer) : null;
    if (followPos) {
      this.camX += (followPos.x - this.camX) * Math.min(1, dt * 12);
      this.camY += (followPos.y - this.camY) * Math.min(1, dt * 12);
    }

    const offsetX = vw / 2 - this.camX + (this.shakeMag > 0 ? (Math.random() - 0.5) * this.shakeMag : 0);
    const offsetY = vh / 2 - this.camY + (this.shakeMag > 0 ? (Math.random() - 0.5) * this.shakeMag : 0);

    // Compute visible world rectangle for strict viewport culling
    const viewMinX = -offsetX - 80, viewMaxX = -offsetX + vw + 80;
    const viewMinY = -offsetY - 80, viewMaxY = -offsetY + vh + 80;

    ctx.fillStyle = '#181b20'; ctx.fillRect(0, 0, vw, vh);
    ctx.save(); ctx.translate(offsetX, offsetY);

    // Draw asphalt & ONLY the visible camera slice of decalCanvas (~6x faster!)
    const clipX = Math.max(0, Math.floor(-offsetX));
    const clipY = Math.max(0, Math.floor(-offsetY));
    const clipX2 = Math.min(WORLD_W, Math.ceil(-offsetX + vw));
    const clipY2 = Math.min(WORLD_H, Math.ceil(-offsetY + vh));
    const clipW = clipX2 - clipX;
    const clipH = clipY2 - clipY;
    if (clipW > 0 && clipH > 0) {
      ctx.fillStyle = this.asphaltPattern;
      ctx.fillRect(clipX, clipY, clipW, clipH);
      ctx.drawImage(this.decalCanvas, clipX, clipY, clipW, clipH, clipX, clipY, clipW, clipH);
    }
    ctx.strokeStyle = 'rgba(220,38,38,0.65)'; ctx.lineWidth = 6; ctx.strokeRect(0, 0, WORLD_W, WORLD_H);

    for (const ap of (f.acidPools || [])) {
      if (ap.x + ap.r < viewMinX || ap.x - ap.r > viewMaxX || ap.y + ap.r < viewMinY || ap.y - ap.r > viewMaxY) continue;
      ctx.save(); ctx.globalAlpha = Math.min(0.65, ap.lf);
      ctx.fillStyle = '#65a30d'; ctx.beginPath(); ctx.arc(ap.x, ap.y, ap.r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    for (const fz of (f.fireZones || [])) {
      if (fz.x + fz.r < viewMinX || fz.x - fz.r > viewMaxX || fz.y + fz.r < viewMinY || fz.y - fz.r > viewMaxY) continue;
      ctx.save(); ctx.globalAlpha = Math.min(0.75, fz.lf);
      ctx.fillStyle = 'rgba(234,88,12,0.55)'; ctx.beginPath(); ctx.arc(fz.x, fz.y, fz.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(250,204,21,0.65)'; ctx.beginPath(); ctx.arc(fz.x + Math.sin(this.elapsed * 20) * 7, fz.y, fz.r * 0.45, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    for (const as of (f.airstrikes || [])) {
      if (as.x + as.r < viewMinX || as.x - as.r > viewMaxX || as.y + as.r < viewMinY || as.y - as.r > viewMaxY) continue;
      ctx.strokeStyle = 'rgba(239,68,68,0.9)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(as.x, as.y, as.r * Math.max(0.15, as.f), 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(239,68,68,0.18)'; ctx.beginPath(); ctx.arc(as.x, as.y, as.r, 0, Math.PI * 2); ctx.fill();
    }
    for (const m of (f.mines || [])) {
      if (m.x < viewMinX || m.x > viewMaxX || m.y < viewMinY || m.y > viewMaxY) continue;
      ctx.fillStyle = '#334155'; ctx.beginPath(); ctx.arc(m.x, m.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = Math.sin(this.elapsed * 12) > 0 ? '#ef4444' : '#7f1d1d'; ctx.beginPath(); ctx.arc(m.x, m.y, 3, 0, Math.PI * 2); ctx.fill();
    }
    for (const sw of this.shockwaves) {
      ctx.save(); ctx.globalAlpha = Math.max(0, sw.life / sw.maxLife);
      ctx.strokeStyle = sw.color; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    for (const g of (f.gems || [])) {
      if (g.x < viewMinX || g.x > viewMaxX || g.y < viewMinY || g.y > viewMaxY) continue;
      ctx.fillStyle = g.c; ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(g.x - 1.5, g.y - 1.5, g.r * 0.35, 0, Math.PI * 2); ctx.fill();
    }

    for (const ob of URBAN_OBSTACLES) {
      if (ob.x + ob.w < viewMinX || ob.x > viewMaxX || ob.y + ob.h < viewMinY || ob.y > viewMaxY) continue;
      this.drawObstacle(ctx, ob);
    }

    for (const t of (f.turrets || [])) {
      if (t.x < viewMinX || t.x > viewMaxX || t.y < viewMinY || t.y > viewMaxY) continue;
      ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.arc(t.x, t.y, 12, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = t.c; ctx.lineWidth = 2; ctx.stroke();
      ctx.save(); ctx.translate(t.x, t.y); ctx.rotate(t.a);
      ctx.fillStyle = '#64748b'; ctx.fillRect(0, -3.5, 16, 7);
      if (t.mf) { ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.arc(19, 0, 5, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
    for (const dr of (f.drones || [])) {
      if (dr.x < viewMinX || dr.x > viewMaxX || dr.y < viewMinY || dr.y > viewMaxY) continue;
      ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(dr.x, dr.y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = dr.c; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(dr.x, dr.y, 3, 0, Math.PI * 2); ctx.fill();
    }

    // Monsters (culled + 60FPS interpolated + static spec lookup)
    for (const z of (f.zombies || [])) {
      const sp = MONSTER_SPECS[z.k] || {};
      const rz = this.renderZombies.get(z.id) || z;
      const zx = rz.x, zy = rz.y, za = rz.a;
      const zr = z.r || sp.r || 14;
      if (z.lx !== undefined && z.lx !== null && z.ly !== undefined && z.ly !== null) {
        ctx.strokeStyle = 'rgba(220,38,38,0.85)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(z.lx, z.ly, 138, 0, Math.PI * 2); ctx.stroke();
      }
      if (zx + zr < viewMinX || zx - zr > viewMaxX || zy + zr < viewMinY || zy - zr > viewMaxY) continue;

      const zSkin = z.sk || sp.skin || '#78866b';
      const zShirt = z.sh || sp.shirt || '#3b3a36';
      const zEye = z.ey || sp.eye || '#ef4444';

      ctx.save();
      if (sp.stealth && followPos) {
        const dF = Math.hypot(followPos.x - zx, followPos.y - zy);
        ctx.globalAlpha = dF < 140 ? 0.9 : 0.25 + Math.sin(this.elapsed * 8 + zx) * 0.1;
      }
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.beginPath(); ctx.ellipse(zx + 3, zy + (sp.flying ? 14 : 4), zr, zr * 0.75, 0, 0, Math.PI * 2); ctx.fill();
      ctx.translate(zx, zy); ctx.rotate(za);
      const sway = Math.sin(z.wp) * (zr * 0.25), s = zr / 14;
      const fillSkin = z.hf ? '#ffffff' : (z.sl ? '#7dd3fc' : zSkin);
      const fillShirt = z.hf ? '#ffffff' : (z.sl ? '#0369a1' : zShirt);

      if (sp.flying) {
        const flap = Math.sin(this.elapsed * 22 + z.wp) * 10 * s;
        ctx.fillStyle = fillShirt; ctx.beginPath();
        ctx.moveTo(4 * s, 0); ctx.lineTo(-8 * s, -18 * s + flap); ctx.lineTo(-10 * s, 0); ctx.lineTo(-8 * s, 18 * s - flap); ctx.closePath(); ctx.fill();
        ctx.fillStyle = fillSkin; ctx.beginPath(); ctx.arc(2 * s, 0, 6 * s, 0, Math.PI * 2); ctx.fill();
      } else if (sp.quad) {
        ctx.fillStyle = fillSkin; ctx.beginPath(); ctx.ellipse(0, 0, 14 * s, 7 * s, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = fillShirt; ctx.fillRect(-10 * s, -5 * s, 12 * s, 10 * s);
        ctx.fillStyle = zEye; ctx.fillRect(10 * s, -3 * s, 3 * s, 2 * s); ctx.fillRect(10 * s, 1 * s, 3 * s, 2 * s);
      } else {
        ctx.fillStyle = fillSkin;
        ctx.fillRect(2 * s, -11 * s + sway * 0.4, 14 * s, 4.5 * s);
        ctx.fillRect(2 * s, 6.5 * s - sway * 0.4, 14 * s, 4.5 * s);
        ctx.fillStyle = fillShirt;
        ctx.beginPath(); ctx.ellipse(-2 * s, 0, sp.explodes ? 13 * s : 9.5 * s, sp.explodes ? 15 * s : 13 * s, 0, 0, Math.PI * 2); ctx.fill();
        if (sp.explodes) { ctx.fillStyle = 'rgba(250,204,21,0.85)'; ctx.beginPath(); ctx.arc(-2 * s, 0, 7.5 * s, 0, Math.PI * 2); ctx.fill(); }
        else if (sp.ranged) { ctx.fillStyle = '#a3e635'; ctx.beginPath(); ctx.arc(-4 * s, -5 * s, 4 * s, 0, Math.PI * 2); ctx.fill(); }
        else if (sp.summoner) { ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, 14 * s, 0, Math.PI * 2); ctx.stroke(); }
        else if (sp.armored || z.bs) { ctx.strokeStyle = z.bs ? '#dc2626' : '#94a3b8'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(-2 * s, 0, 11 * s, 0, Math.PI * 2); ctx.stroke(); }
        ctx.fillStyle = fillSkin; ctx.beginPath(); ctx.arc(2 * s, 0, 7.5 * s, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = zEye; ctx.fillRect(6 * s, -3 * s, 2.6 * s, 2 * s); ctx.fillRect(6 * s, 1 * s, 2.6 * s, 2 * s);
      }
      ctx.restore();

      if (!z.bs && z.hp < z.mhp) {
        ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(zx - zr, zy - zr - 9, zr * 2, 3.5);
        ctx.fillStyle = '#dc2626'; ctx.fillRect(zx - zr, zy - zr - 9, zr * 2 * Math.max(0, z.hp / z.mhp), 3.5);
      }
    }

    // Soldiers (Players — smoothed & locally predicted)
    for (const p of (f.players || [])) {
      const rp = this.renderPlayers.get(p.id) || p;
      const px = rp.x, py = rp.y, pa = rp.a, pwp = rp.wp;
      ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(px + 3, py + 5, 16, 12, 0, 0, Math.PI * 2); ctx.fill();

      // Auto-Aim Laser Sight for local player
      if (p.id === myId && !p.dn && this.autoAim && p.lt) {
        const lt = f.zombies?.find(z => z.id === p.lt);
        if (lt) {
          const rlt = this.renderZombies.get(lt.id) || lt;
          const ltR = lt.r || MONSTER_SPECS[lt.k]?.r || 14;
          ctx.save();
          ctx.strokeStyle = 'rgba(239,68,68,0.35)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(rlt.x, rlt.y); ctx.stroke(); ctx.setLineDash([]);
          ctx.strokeStyle = 'rgba(239,68,68,0.85)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(rlt.x, rlt.y, ltR + 7 + Math.sin(this.elapsed * 12) * 2, 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }
      }

      if (p.dn) {
        ctx.strokeStyle = 'rgba(220,38,38,0.85)'; ctx.lineWidth = 3; ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.arc(px, py, 66, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        if (p.rv > 0) {
          ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 5;
          ctx.beginPath(); ctx.arc(px, py, 66, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.rv); ctx.stroke();
        }
      } else {
        if (p.sh) { ctx.strokeStyle = 'rgba(56,189,248,0.8)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(px, py, 23, 0, Math.PI * 2); ctx.stroke(); }
        if (p.bl > 0) {
          for (let bi = 0; bi < p.bl; bi++) {
            const ba = p.ba + (bi / p.bl) * Math.PI * 2;
            const bx = px + Math.cos(ba) * 56, by = py + Math.sin(ba) * 56;
            ctx.save(); ctx.translate(bx, by); ctx.rotate(this.elapsed * 16);
            ctx.fillStyle = '#cbd5e1'; ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = '#475569'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
          }
        }
      }

      ctx.save(); ctx.translate(px, py); ctx.rotate(pa);
      if (p.dn) {
        ctx.fillStyle = p.uCol; ctx.fillRect(-16, -9, 30, 18);
        ctx.fillStyle = p.hCol; ctx.beginPath(); ctx.arc(10, 0, 8, 0, Math.PI * 2); ctx.fill();
      } else {
        const stride = Math.sin(pwp) * 4;
        ctx.fillStyle = '#18181b'; ctx.fillRect(-5 + stride, -11, 8, 5); ctx.fillRect(-5 - stride, 6, 8, 5);
        ctx.fillStyle = p.uCol; ctx.beginPath(); ctx.ellipse(-2, 0, 10, 14, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#1f2421'; ctx.fillRect(-8, -9, 11, 18);
        ctx.fillStyle = p.aCol; ctx.fillRect(-9, -4, 3, 8);
        const rec = -p.rec;
        ctx.fillStyle = p.uCol; ctx.fillRect(0 + rec, 5, 14, 5); ctx.fillRect(3 + rec, -9, 12, 4.5);
        ctx.fillStyle = '#111317'; ctx.fillRect(4 + rec, -2.5, 22, 5);
        ctx.fillStyle = '#334155'; ctx.fillRect(8 + rec, -1.8, 10, 3.6);
        ctx.fillStyle = '#09090b'; ctx.fillRect(24 + rec, -1.3, 6, 2.6);
        if (p.mf) {
          ctx.fillStyle = 'rgba(254,240,138,0.95)';
          ctx.beginPath(); ctx.moveTo(29 + rec, 0); ctx.lineTo(44 + rec, -6); ctx.lineTo(39 + rec, 0); ctx.lineTo(46 + rec, 5); ctx.closePath(); ctx.fill();
        }
        ctx.fillStyle = p.hCol; ctx.beginPath(); ctx.arc(0, 0, 8.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#0f172a'; ctx.fillRect(4, -5, 4, 10);
      }
      ctx.restore();

      ctx.fillStyle = '#f8fafc'; ctx.font = 'bold 11px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(p.dn ? `🩸 ${p.username}` : p.username, px, py - 24);
    }

    for (const rb of this.railBeams) {
      ctx.save(); ctx.globalAlpha = rb.life / rb.maxLife;
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(rb.x1, rb.y1); ctx.lineTo(rb.x2, rb.y2); ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(rb.x1, rb.y1); ctx.lineTo(rb.x2, rb.y2); ctx.stroke();
      ctx.restore();
    }
    for (const b of (f.bullets || [])) {
      const bx = b.x + (b.vx || 0) * frameAge;
      const by = b.y + (b.vy || 0) * frameAge;
      if (bx < viewMinX || bx > viewMaxX || by < viewMinY || by > viewMaxY) continue;
      if (b.bn) { ctx.fillStyle = 'rgba(251,146,60,0.85)'; ctx.beginPath(); ctx.arc(bx, by, 7, 0, Math.PI * 2); ctx.fill(); }
      else {
        ctx.strokeStyle = b.c; ctx.lineWidth = b.ex ? 4 : (b.cr ? 3 : 2);
        ctx.beginPath(); ctx.moveTo(bx - Math.cos(b.a) * 20, by - Math.sin(b.a) * 20); ctx.lineTo(bx, by); ctx.stroke();
      }
    }
    for (const eb of (f.eBullets || [])) {
      const ex = eb.x + (eb.vx || 0) * frameAge;
      const ey = eb.y + (eb.vy || 0) * frameAge;
      if (ex < viewMinX || ex > viewMaxX || ey < viewMinY || ey > viewMaxY) continue;
      ctx.fillStyle = eb.c; ctx.beginPath(); ctx.arc(ex, ey, eb.r, 0, Math.PI * 2); ctx.fill();
    }
    for (const lb of this.lightningBolts) {
      ctx.strokeStyle = '#bae6fd'; ctx.lineWidth = 3; ctx.beginPath();
      ctx.moveTo(lb.x1, lb.y1); ctx.lineTo((lb.x1 + lb.x2) / 2 + (Math.random() - 0.5) * 16, (lb.y1 + lb.y2) / 2 + (Math.random() - 0.5) * 16); ctx.lineTo(lb.x2, lb.y2); ctx.stroke();
    }
    for (const pt of this.particles) {
      if (pt.x < viewMinX || pt.x > viewMaxX || pt.y < viewMinY || pt.y > viewMaxY) continue;
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife); ctx.fillStyle = pt.color; ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1; ctx.restore();

    // Fast Dynamic Night Flashlights (pre-baked glowSprite — zero per-frame gradient allocations!)
    if (this.nightLighting) {
      const lw = this.lightCanvas.width, lh = this.lightCanvas.height;
      const sx = lw / vw, sy = lh / vh;
      const lCtx = this.lightCtx;
      lCtx.globalCompositeOperation = 'source-over';
      lCtx.globalAlpha = 1;
      lCtx.clearRect(0, 0, lw, lh);
      lCtx.fillStyle = 'rgba(4,7,13,0.68)';
      lCtx.fillRect(0, 0, lw, lh);
      lCtx.globalCompositeOperation = 'destination-out';

      const punch = (wx, wy, r, a = 1) => {
        const px = (wx + offsetX) * sx, py = (wy + offsetY) * sy, pr = r * sx;
        if (px + pr < 0 || px - pr > lw || py + pr < 0 || py - pr > lh) return;
        lCtx.globalAlpha = a;
        lCtx.drawImage(this.glowSprite, px - pr, py - pr, pr * 2, pr * 2);
      };
      for (const lamp of URBAN_LAMPS) punch(lamp.x, lamp.y, lamp.r * (lamp.fire ? 0.88 + Math.sin(this.elapsed * 16 + lamp.x) * 0.12 : 0.85), 0.85);
      for (const fz of (f.fireZones || [])) punch(fz.x, fz.y, fz.r * 2.2, 0.85);
      for (const p of (f.players || [])) {
        const rp = this.renderPlayers.get(p.id) || p;
        punch(rp.x, rp.y, p.dn ? 95 : 150, 0.92);
        if (!p.dn) {
          const px = (rp.x + offsetX) * sx, py = (rp.y + offsetY) * sy, beam = 360 * sx;
          lCtx.save(); lCtx.globalAlpha = 0.85; lCtx.translate(px, py); lCtx.rotate(rp.a);
          lCtx.fillStyle = 'rgba(0,0,0,0.85)';
          lCtx.beginPath(); lCtx.moveTo(0, 0); lCtx.arc(0, 0, beam, -0.35, 0.35); lCtx.closePath(); lCtx.fill();
          lCtx.restore();
        }
      }
      for (const fl of this.dynamicFlashes) punch(fl.x, fl.y, fl.r, Math.max(0, fl.life / fl.maxLife));
      lCtx.globalAlpha = 1;
      ctx.drawImage(this.lightCanvas, 0, 0, vw, vh);
    }

    // Floating Damage Texts
    ctx.save(); ctx.translate(offsetX, offsetY);
    for (const ft of this.floatTexts) {
      if (ft.x < viewMinX || ft.x > viewMaxX || ft.y < viewMinY || ft.y > viewMaxY) continue;
      ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife); ctx.fillStyle = ft.color; ctx.font = `900 ${ft.size}px system-ui`; ctx.textAlign = 'center'; ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.restore(); ctx.globalAlpha = 1;

    // Low HP Vignette
    if (followPlayer && (followPlayer.dn || followPlayer.hp < followPlayer.maxHp * 0.35)) {
      const pulse = 0.25 + Math.sin(this.elapsed * 8) * 0.1;
      const vg = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.28, vw / 2, vh / 2, Math.max(vw, vh) * 0.72);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(185,28,28,${followPlayer.dn ? 0.65 : pulse})`);
      ctx.fillStyle = vg; ctx.fillRect(0, 0, vw, vh);
    }

    // Tactical Minimap (uses cached upgradeDockVisible — ZERO querySelector in 60FPS loop!)
    const isMobileHud = vw <= 900 || vh <= 500 || this.forceJoystick;
    const mw = vw <= 600 ? 92 : 124;
    const mh = vw <= 600 ? 68 : 92;
    const mx = isMobileHud ? (vw - mw - 10) : 10;
    const my = isMobileHud ? (vh - mh - 10) : (vh - mh - (this.upgradeDockVisible ? 142 : 10));
    ctx.fillStyle = 'rgba(8,12,18,0.82)'; ctx.fillRect(mx, my, mw, mh);
    ctx.strokeStyle = 'rgba(217,119,6,0.55)'; ctx.lineWidth = 1.5; ctx.strokeRect(mx, my, mw, mh);
    ctx.fillStyle = 'rgba(100,116,139,0.55)';
    for (const ob of URBAN_OBSTACLES) ctx.fillRect(mx + (ob.x / WORLD_W) * mw, my + (ob.y / WORLD_H) * mh, Math.max(2, (ob.w / WORLD_W) * mw), Math.max(2, (ob.h / WORLD_H) * mh));
    for (const z of (f.zombies || [])) {
      const rz = this.renderZombies.get(z.id) || z;
      ctx.fillStyle = z.bs ? '#facc15' : 'rgba(220,38,38,0.8)';
      ctx.fillRect(mx + (rz.x / WORLD_W) * mw, my + (rz.y / WORLD_H) * mh, z.bs ? 5 : 2, z.bs ? 5 : 2);
    }
    for (const p of (f.players || [])) {
      const rp = this.renderPlayers.get(p.id) || p;
      ctx.fillStyle = p.dn ? '#dc2626' : p.aCol;
      ctx.beginPath(); ctx.arc(mx + (rp.x / WORLD_W) * mw, my + (rp.y / WORLD_H) * mh, p.id === myId ? 3.5 : 2.5, 0, Math.PI * 2); ctx.fill();
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.inputTimer) clearInterval(this.inputTimer);
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    if (this._resizeObserver) this._resizeObserver.disconnect();
    socket.off(SOCKET_EVENTS.ZOMBIE_FRAME, this._onFrame);
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('pointerup', this._onPointerUp);
    document.removeEventListener('visibilitychange', this._onVisibility);
    if (this.canvas) {
      this.canvas.removeEventListener('pointermove', this._onPointerMove);
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    }
  }
}

export default ZombieClient;
