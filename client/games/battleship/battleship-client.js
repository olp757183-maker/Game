/**
 * Battleship 3D (معركة السفن) — Client 3D WebGL Controller
 * Renders the stylized-balanced 3D naval ocean, dual 10x10 tactical grids,
 * 5 procedural 3D warships per fleet, parabolic artillery shells, explosions/splashes,
 * and integrates directly with the server-authoritative Socket.IO room lifecycle.
 */

import socket from '../../js/socket.js';
import i18n from '../../js/language.js';
import { showToast, escapeHtml } from '../../js/utils.js';
import GameTimer from '../../js/timer.js';

const SHIP_DEFS = [
  { id: 'carrier',    nameAr: 'حاملة طائرات', nameEn: 'Carrier',    size: 5 },
  { id: 'battleship', nameAr: 'بارجة حربية',  nameEn: 'Battleship', size: 4 },
  { id: 'cruiser',    nameAr: 'طراد بحري',    nameEn: 'Cruiser',    size: 3 },
  { id: 'submarine',  nameAr: 'غواصة',        nameEn: 'Submarine',  size: 3 },
  { id: 'destroyer',  nameAr: 'مدمرة',        nameEn: 'Destroyer',  size: 2 }
];

const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const PLAYER_BOARD_X = -12.0;
const ENEMY_BOARD_X = 12.0;
const CELL_SIZE = 2.0;

// 4x4 Matrix Math + Inverse for 3D Raycasting
const M4 = {
  ident() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  },
  perspective(fov, asp, near, far) {
    const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far), m = new Float32Array(16);
    m[0] = f / asp; m[5] = f; m[10] = (far + near) * nf; m[11] = -1; m[14] = 2 * far * near * nf;
    return m;
  },
  lookAt(eye, tgt, up) {
    let zx = eye[0] - tgt[0], zy = eye[1] - tgt[1], zz = eye[2] - tgt[2];
    const zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    const xl = Math.hypot(xx, xy, xz) || 1; xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    const m = new Float32Array(16);
    m[0] = xx; m[1] = yx; m[2] = zx; m[4] = xy; m[5] = yy; m[6] = zy; m[8] = xz; m[9] = yz; m[10] = zz;
    m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    m[15] = 1;
    return m;
  },
  invert(m) {
    const inv = new Float32Array(16);
    inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
    inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
    inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
    inv[12] = -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
    inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
    inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
    inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
    inv[13] = m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
    inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
    inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
    inv[10] = m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
    inv[14] = -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
    inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
    inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
    inv[11] = -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
    inv[15] = m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];
    let det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
    if (!det) return M4.ident();
    det = 1 / det;
    for (let i = 0; i < 16; i++) inv[i] *= det;
    return inv;
  },
  transformVec4(m, v) {
    return [
      m[0]*v[0] + m[4]*v[1] + m[8]*v[2] + m[12]*v[3],
      m[1]*v[0] + m[5]*v[1] + m[9]*v[2] + m[13]*v[3],
      m[2]*v[0] + m[6]*v[1] + m[10]*v[2] + m[14]*v[3],
      m[3]*v[0] + m[7]*v[1] + m[11]*v[2] + m[15]*v[3]
    ];
  },
  // Zero-allocation in-place matrix helpers for 60FPS WebGL loop
  mulInto(o, a, b) {
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      o[c * 4]     = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return o;
  },
  translateInto(m, x, y, z) {
    m.fill(0); m[0] = m[5] = m[10] = m[15] = 1; m[12] = x; m[13] = y; m[14] = z; return m;
  },
  translateScaleInto(m, x, y, z, sx, sy, sz) {
    m.fill(0); m[0] = sx; m[5] = sy; m[10] = sz; m[15] = 1; m[12] = x; m[13] = y; m[14] = z; return m;
  },
  rotYInto(m, a) {
    const c = Math.cos(a), s = Math.sin(a);
    m.fill(0); m[0] = c; m[2] = -s; m[5] = 1; m[8] = s; m[10] = c; m[15] = 1; return m;
  },
  rotZInto(m, a) {
    const c = Math.cos(a), s = Math.sin(a);
    m.fill(0); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; m[10] = 1; m[15] = 1; return m;
  },
  translate(x, y, z) { const m = M4.ident(); m[12] = x; m[13] = y; m[14] = z; return m; },
  scale(x, y, z) { const m = M4.ident(); m[0] = x; m[5] = y; m[10] = z; return m; },
  rotY(a) { const c = Math.cos(a), s = Math.sin(a), m = M4.ident(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
  rotZ(a) { const c = Math.cos(a), s = Math.sin(a), m = M4.ident(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; }
};

function cellToWorld(boardCenterX, row, col) {
  return {
    x: boardCenterX - 9 + col * CELL_SIZE,
    z: -9 + row * CELL_SIZE
  };
}

function worldToCell(wx, wz) {
  for (const [boardName, cx] of [['player', PLAYER_BOARD_X], ['enemy', ENEMY_BOARD_X]]) {
    const localX = wx - (cx - 10);
    const localZ = wz - (-10);
    if (localX >= 0 && localX < 20 && localZ >= 0 && localZ < 20) {
      return { board: boardName, row: Math.floor(localZ / 2), col: Math.floor(localX / 2) };
    }
  }
  return null;
}

function getWaveY(x, z, t) {
  return (
    Math.sin((x * 0.78 + z * 0.62) * 0.15 + t * 1.35) * 0.14 +
    Math.sin((x * -0.52 + z * 0.85) * 0.22 + t * 1.85) * 0.08 +
    Math.sin((x * 0.35 + z * -0.93) * 0.31 + t * 2.20) * 0.04
  );
}

function emptyGrid() {
  return Array.from({ length: 10 }, () => Array(10).fill(null));
}

function canPlaceShip(board, row, col, size, horizontal) {
  for (let i = 0; i < size; i++) {
    const r = horizontal ? row : row + i;
    const c = horizontal ? col + i : col;
    if (r < 0 || r >= 10 || c < 0 || c >= 10) return false;
    if (board[r][c] !== null) return false;
  }
  return true;
}

export class BattleshipClient {
  constructor(containerElement, roomId) {
    this.container = containerElement;
    this.roomId = roomId;
    this.state = null;
    this.activeGameId = null;

    // Local draft fleet during SETUP
    this.draftBoard = emptyGrid();
    this.draftShips = [];
    this.placingIndex = 0;
    this.placingHorizontal = true;
    this.hoveredCell = null;
    this.pendingAction = false;

    // Animation state
    this.lastAnimatedShotId = 0;
    this.projectiles = [];
    this.particles = [];
    this.elapsed = 0;
    this.lastNow = performance.now();
    this.rafId = null;
    this.destroyed = false;

    // Camera state (supports smooth mobile focus presets, touch orbit, & pinch zoom)
    this.camYaw = 0.0;
    this.camPitch = 0.72;
    this.camDist = 38;
    this.desiredCamDist = 38;
    this.camTargetX = 0.0;
    this.desiredTargetX = 0.0;
    this.camFocus = 'all';
    this.lastPhaseAutoFramed = null;
    this.isOrbiting = false;
    this.lastMX = 0;
    this.lastMY = 0;
    this.activePointers = new Map();
    this.touchStartPt = null;
    this.touchDidDrag = false;
    this.pinchStartDist = null;
    this.pinchStartCamDist = 38;
    this.currentViewProj = M4.ident();
    this.currentEye = [0, 26, 30];
    this.isMobileDevice = window.innerWidth <= 768 || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
    // Reusable scratch matrices for zero-GC 60FPS rendering
    this._m0 = new Float32Array(16);
    this._m1 = new Float32Array(16);
    this._m2 = new Float32Array(16);
    this._mGridP = M4.translate(PLAYER_BOARD_X, 0.14, 0);
    this._mGridE = M4.translate(ENEMY_BOARD_X, 0.14, 0);

    // Audio
    this.audioCtx = null;
    this.soundOn = true;
    this.bannerTimer = null;

    this.gameTimer = new GameTimer({
      onTick: ({ remainingSec }) => {
        this.updateTimerBadge(remainingSec);
      }
    });

    this.mountDOM();
    this.initWebGL();
    this.bindEvents();
    this.startLoop();
  }

  isAr() {
    return i18n.getLanguage() === 'ar';
  }

  getShipLabel(defOrShip) {
    return this.isAr()
      ? (defOrShip.nameAr || defOrShip.name || defOrShip.id)
      : (defOrShip.nameEn || defOrShip.name || defOrShip.id);
  }

  // --- Synthesized Naval SFX ---
  playTone(freq, dur, type = 'sine', vol = 0.12, slideTo = null) {
    if (!this.soundOn) return;
    try {
      if (!this.audioCtx && (window.AudioContext || window.webkitAudioContext)) {
        this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (!this.audioCtx) return;
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
      const ctx = this.audioCtx;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
      g.gain.setValueAtTime(vol, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch {}
  }

  playSfx(kind) {
    if (kind === 'fire') {
      this.playTone(150, 0.2, 'sawtooth', 0.16, 44);
    } else if (kind === 'hit') {
      this.playTone(120, 0.32, 'square', 0.18, 32);
      setTimeout(() => this.playTone(260, 0.16, 'sawtooth', 0.12, 65), 55);
    } else if (kind === 'miss') {
      this.playTone(520, 0.15, 'sine', 0.1, 220);
    } else if (kind === 'sunk') {
      [220, 180, 140, 440, 580].forEach((f, i) => setTimeout(() => this.playTone(f, 0.2, 'triangle', 0.16), i * 80));
    } else if (kind === 'place') {
      this.playTone(460, 0.08, 'triangle', 0.1, 620);
    }
  }

  // --- Mount Persistent 3D Stage & HUD ---
  mountDOM() {
    const ar = this.isAr();
    this.container.innerHTML = `
      <div class="battleship-stage-wrap" id="bs-stage-wrap">
        <canvas class="bs-3d-canvas" id="bs-3d-canvas"></canvas>

        <!-- Top Tactical Bar -->
        <div class="bs-top-hud" id="bs-top-hud" dir="${ar ? 'rtl' : 'ltr'}">
          <strong class="bs-brand" id="bs-brand-label">⚓ ${ar ? 'معركة السفن 3D' : 'Battleship 3D'}</strong>
          <span id="bs-phase-badge" class="bs-phase-badge">${ar ? 'جاري التحميل...' : 'Loading...'}</span>
          <span id="bs-timer-pill" class="bs-timer-pill" dir="ltr" style="display:none;">⏱ <span id="bs-timer-val">45</span>s</span>
          <span id="bs-coord-badge" class="bs-coord-badge" dir="ltr">--</span>
          <span id="bs-fleet-status" class="bs-fleet-status">${ar ? 'أسطولك: 0/5 | العدو: 5/5' : 'Yours: 0/5 | Enemy: 5/5'}</span>
          <div class="bs-cam-presets" id="bs-cam-presets">
            <button type="button" id="bs-cam-my" class="bs-cam-pill" data-focus="my">${ar ? '🔵 أسطولي' : '🔵 Mine'}</button>
            <button type="button" id="bs-cam-all" class="bs-cam-pill active" data-focus="all">${ar ? '🌐 الكل' : '🌐 Both'}</button>
            <button type="button" id="bs-cam-enemy" class="bs-cam-pill" data-focus="enemy">${ar ? '🔴 العدو' : '🔴 Enemy'}</button>
          </div>
          <div class="bs-top-actions">
            <button type="button" id="bs-cam-reset-btn" class="bs-icon-btn" title="${ar ? 'ضبط الكاميرا' : 'Reset Camera'}">🎥</button>
            <button type="button" id="bs-sound-btn" class="bs-icon-btn" title="${ar ? 'الصوت' : 'Sound'}">🔊</button>
          </div>
        </div>

        <!-- Bottom Docked Tactical HUD (Unobstructed Dual 10x10 3D Grids!) -->
        <div class="bs-side-hud" id="bs-side-hud" dir="${ar ? 'rtl' : 'ltr'}">
          <div id="bs-setup-panel" class="bs-dock-row">
            <div class="bs-dock-header">
              <span class="bs-panel-title" id="bs-setup-title">🚢 ${ar ? 'وزّع أسطولك على الشبكة الزرقاء (10×10)' : 'Deploy Fleet on Blue Grid (10×10)'}</span>
              <div class="bs-btn-row bs-btn-row-inline">
                <button type="button" id="bs-rotate-btn" class="bs-btn bs-btn-sky">🔄 ${ar ? 'تدوير (R): أفقي' : 'Rotate (R): H'}</button>
                <button type="button" id="bs-random-btn" class="bs-btn bs-btn-ghost">🎲 ${ar ? 'عشوائي' : 'Random'}</button>
                <button type="button" id="bs-clear-btn" class="bs-btn bs-btn-ghost">🧹 ${ar ? 'مسح' : 'Clear'}</button>
                <button type="button" id="bs-ready-btn" class="bs-btn bs-btn-emerald" disabled>⚔️ ${ar ? 'جاهز للمعركة' : 'Ready!'}</button>
              </div>
            </div>
            <div id="bs-ship-list" class="bs-ship-list"></div>
          </div>

          <div id="bs-waiting-panel" style="display:none;">
            <div class="bs-panel-title" style="color:#34d399;margin:0;" id="bs-waiting-title">✅ ${ar ? 'تم تثبيت أسطولك! ⏳ في انتظار الخصم لإنهاء توزيع سفنه...' : 'Fleet Deployed! ⏳ Waiting for opponent...'}</div>
          </div>

          <div id="bs-battle-panel" style="display:none;">
            <div class="bs-dock-header">
              <span class="bs-panel-title" id="bs-battle-title" style="color:#fbbf24;margin:0;">🎯 ${ar ? 'سجل القذائف' : 'Battle Log'}</span>
              <span class="bs-controls-hint-inline" id="bs-controls-hint">${ar ? 'نقرة يسار: إطلاق | سحب يمين: تدوير الكاميرا | العجلة: تقريب' : 'Left Click: Fire | Right Drag: Orbit | Wheel: Zoom'}</span>
              <div class="bs-btn-row bs-btn-row-inline" id="bs-battle-controls">
                <button type="button" id="bs-resign-btn" class="bs-btn bs-btn-danger">🏳️ ${ar ? 'استسلام' : 'Resign'}</button>
              </div>
            </div>
            <div id="bs-log" class="bs-log"></div>
          </div>
        </div>

        <!-- Floating Tactical Event Banner -->
        <div id="bs-event-banner" class="bs-event-banner" dir="${ar ? 'rtl' : 'ltr'}"></div>
      </div>
    `;

    this.wrapEl = this.container.querySelector('#bs-stage-wrap');
    this.canvas = this.container.querySelector('#bs-3d-canvas');
    this.topHud = this.container.querySelector('#bs-top-hud');
    this.sideHud = this.container.querySelector('#bs-side-hud');
    this.brandLabel = this.container.querySelector('#bs-brand-label');
    this.setupTitle = this.container.querySelector('#bs-setup-title');
    this.waitingTitle = this.container.querySelector('#bs-waiting-title');
    this.battleTitle = this.container.querySelector('#bs-battle-title');
    this.controlsHint = this.container.querySelector('#bs-controls-hint');
    this.phaseBadge = this.container.querySelector('#bs-phase-badge');
    this.timerPill = this.container.querySelector('#bs-timer-pill');
    this.timerVal = this.container.querySelector('#bs-timer-val');
    this.coordBadge = this.container.querySelector('#bs-coord-badge');
    this.fleetStatus = this.container.querySelector('#bs-fleet-status');
    this.setupPanel = this.container.querySelector('#bs-setup-panel');
    this.waitingPanel = this.container.querySelector('#bs-waiting-panel');
    this.battlePanel = this.container.querySelector('#bs-battle-panel');
    this.battleControls = this.container.querySelector('#bs-battle-controls');
    this.shipListEl = this.container.querySelector('#bs-ship-list');
    this.logEl = this.container.querySelector('#bs-log');
    this.rotateBtn = this.container.querySelector('#bs-rotate-btn');
    this.randomBtn = this.container.querySelector('#bs-random-btn');
    this.clearBtn = this.container.querySelector('#bs-clear-btn');
    this.readyBtn = this.container.querySelector('#bs-ready-btn');
    this.resignBtn = this.container.querySelector('#bs-resign-btn');
    this.camResetBtn = this.container.querySelector('#bs-cam-reset-btn');
    this.soundBtn = this.container.querySelector('#bs-sound-btn');
    this.camMyBtn = this.container.querySelector('#bs-cam-my');
    this.camAllBtn = this.container.querySelector('#bs-cam-all');
    this.camEnemyBtn = this.container.querySelector('#bs-cam-enemy');
    this.bannerEl = this.container.querySelector('#bs-event-banner');
  }

  isPortraitViewport() {
    const w = this.wrapEl?.clientWidth || window.innerWidth;
    const h = this.wrapEl?.clientHeight || window.innerHeight;
    return w < h * 0.92 || window.innerWidth <= 640;
  }

  setCameraFocus(mode = 'all') {
    this.camFocus = mode;
    const isPortrait = this.isPortraitViewport();
    if (mode === 'my') {
      this.desiredTargetX = PLAYER_BOARD_X;
      this.desiredCamDist = isPortrait ? 37 : 25;
      this.camYaw = 0;
      this.camPitch = isPortrait ? 0.94 : 0.78;
    } else if (mode === 'enemy') {
      this.desiredTargetX = ENEMY_BOARD_X;
      this.desiredCamDist = isPortrait ? 37 : 25;
      this.camYaw = 0;
      this.camPitch = isPortrait ? 0.94 : 0.78;
    } else {
      this.desiredTargetX = 0;
      this.desiredCamDist = isPortrait ? 82 : 38;
      this.camYaw = 0;
      this.camPitch = isPortrait ? 0.88 : 0.72;
    }
    this.container.querySelectorAll('.bs-cam-pill').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-focus') === mode);
    });
  }

  showBanner(msg, color = '#38bdf8', duration = 2400) {
    if (!this.bannerEl) return;
    this.bannerEl.textContent = msg;
    this.bannerEl.style.borderColor = color;
    this.bannerEl.style.opacity = '1';
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      if (this.bannerEl) this.bannerEl.style.opacity = '0';
    }, duration);
  }

  updateTimerBadge(remainingSec) {
    if (!this.timerPill || !this.timerVal) return;
    if (this.state && this.state.phase === 'PLAYING' && this.state.turnDeadline) {
      this.timerPill.style.display = 'inline-flex';
      this.timerVal.textContent = remainingSec;
      this.timerPill.classList.toggle('urgent', remainingSec <= 10 && remainingSec > 0);
    } else {
      this.timerPill.style.display = 'none';
    }
  }

  // --- WebGL Initialization (Optimized Stylized-Balanced Ocean + 3D Warships) ---
  initWebGL() {
    const gl = this.canvas?.getContext('webgl', {
      antialias: !this.isMobileDevice,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.gl = gl;
    if (!gl) {
      if (this.wrapEl) {
        const notice = document.createElement('div');
        notice.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#04111f;color:#f8fafc;font-weight:700;z-index:5;';
        notice.textContent = this.isAr() ? '⚠️ المتصفح لا يدعم WebGL ثلاثي الأبعاد' : '⚠️ WebGL 3D is not supported in this browser';
        this.wrapEl.appendChild(notice);
      }
      return;
    }

    const createProgram = (vsSrc, fsSrc) => {
      const comp = (t, s) => {
        const sh = gl.createShader(t);
        gl.shaderSource(sh, s);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile error');
        }
        return sh;
      };
      const p = gl.createProgram();
      gl.attachShader(p, comp(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(p, comp(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(p) || 'Shader program link error');
      }
      return p;
    };

    // Approved Stylized-Balanced 3D Ocean Shader (matched precision mediump across VS & FS for WebGL1!)
    this.oceanProg = createProgram(
      `precision mediump float;
       attribute vec2 aXZ;
       uniform mat4 uVP;
       uniform float uTime;
       varying vec3 vPos;
       varying vec3 vNorm;
       varying float vWaveH;
       void main(){
         float p1 = (aXZ.x * 0.78 + aXZ.y * 0.62) * 0.15 + uTime * 1.35;
         float p2 = (aXZ.x * -0.52 + aXZ.y * 0.85) * 0.22 + uTime * 1.85;
         float p3 = (aXZ.x * 0.35 + aXZ.y * -0.93) * 0.31 + uTime * 2.20;

         float y = sin(p1) * 0.14 + sin(p2) * 0.08 + sin(p3) * 0.04;

         float dx = cos(p1)*0.14*0.15*0.78 + cos(p2)*0.08*0.22*(-0.52) + cos(p3)*0.04*0.31*0.35;
         float dz = cos(p1)*0.14*0.15*0.62 + cos(p2)*0.08*0.22*0.85 + cos(p3)*0.04*0.31*(-0.93);

         vNorm = normalize(vec3(-dx, 1.0, -dz));
         vPos = vec3(aXZ.x, y, aXZ.y);
         vWaveH = y;
         gl_Position = uVP * vec4(vPos, 1.0);
       }`,
      `precision mediump float;
       varying vec3 vPos;
       varying vec3 vNorm;
       varying float vWaveH;
       uniform vec3 uCamPos;
       uniform float uTime;

       void main(){
         // Lightweight 2-term animated shimmer (3x faster on mobile GPU, same crisp balanced ocean look!)
         float pat = (sin(vPos.x * 0.52 + uTime * 1.1) * cos(vPos.z * 0.46 - uTime * 0.9)
                    + sin((vPos.x - vPos.z) * 0.42 + uTime * 1.4) * 0.6) * 0.55;
         vec3 N = normalize(vNorm + vec3(pat * 0.05, 0.0, pat * 0.04));

         vec3 L = normalize(vec3(0.45, 0.72, -0.52));
         vec3 V = normalize(uCamPos - vPos);
         vec3 H = normalize(L + V);

         float heightMix = clamp(vWaveH * 2.1 + 0.5, 0.0, 1.0);
         float ndv = 1.0 - max(dot(N, V), 0.0);
         float fres = ndv * ndv * ndv;
         float diff = max(dot(N, L), 0.0);
         float ndh = max(dot(N, H), 0.0);
         float s2 = ndh * ndh; float s4 = s2 * s2; float s16 = s4 * s4 * s4 * s4;
         float spec = s16 * s16;

         vec3 deepBlue   = vec3(0.05, 0.24, 0.44);
         vec3 midBlue    = vec3(0.09, 0.40, 0.62);
         vec3 crestTeal  = vec3(0.16, 0.58, 0.74);
         vec3 horizonCol = vec3(0.44, 0.70, 0.88);

         vec3 waterCol = mix(deepBlue, midBlue, smoothstep(0.15, 0.65, heightMix));
         waterCol = mix(waterCol, crestTeal, smoothstep(0.60, 0.95, heightMix) * 0.75);
         waterCol += vec3(0.06, 0.16, 0.20) * smoothstep(0.35, 0.85, pat + 0.45) * 0.4;

         vec3 col = mix(waterCol, horizonCol, clamp(fres * 0.48, 0.0, 0.55));
         col += vec3(0.98, 0.95, 0.86) * spec * 0.55 * diff;

         float foam = smoothstep(0.76, 0.96, heightMix + pat * 0.16);
         col = mix(col, vec3(0.86, 0.94, 0.98), foam * 0.34);

         float dist = length(vPos - uCamPos);
         float fog = clamp(dist * dist * 0.000052, 0.0, 1.0);
         col = mix(col, horizonCol, fog);

         gl_FragColor = vec4(col, 1.0);
       }`
    );

    this.meshProg = createProgram(
      `precision mediump float;
       attribute vec3 aPos;
       attribute vec3 aNorm;
       attribute vec3 aCol;
       uniform mat4 uModel;
       uniform mat4 uVP;
       varying vec3 vPos;
       varying vec3 vNorm;
       varying vec3 vCol;
       void main(){
         vec4 wp = uModel * vec4(aPos, 1.0);
         vPos = wp.xyz;
         vNorm = normalize(mat3(uModel) * aNorm);
         vCol = aCol;
         gl_Position = uVP * wp;
       }`,
      `precision mediump float;
       varying vec3 vPos;
       varying vec3 vNorm;
       varying vec3 vCol;
       uniform vec3 uCamPos;
       uniform float uAlpha;
       void main(){
         vec3 N = normalize(vNorm);
         vec3 L = normalize(vec3(0.45, 0.65, -0.55));
         float diff = max(dot(N, L), 0.0);
         vec3 col = vCol * (0.42 + diff * 0.78);
         float dist = length(vPos - uCamPos);
         float fog = clamp(dist * dist * 0.000064, 0.0, 1.0);
         col = mix(col, vec3(0.44, 0.70, 0.88), fog * 0.75);
         gl_FragColor = vec4(col, uAlpha);
       }`
    );

    // Optimized Ocean Grid Mesh (76%-87% fewer triangles — identical smooth rolling waves!)
    const GN = this.isMobileDevice ? 30 : 44, GEXT = 110;
    const oV = [], oI = [];
    for (let j = 0; j <= GN; j++) {
      for (let i = 0; i <= GN; i++) {
        oV.push(((i / GN) * 2 - 1) * GEXT, ((j / GN) * 2 - 1) * GEXT);
      }
    }
    for (let j = 0; j < GN; j++) {
      for (let i = 0; i < GN; i++) {
        const a = j * (GN + 1) + i, b = a + 1, c = a + GN + 1, d = c + 1;
        oI.push(a, c, b, b, c, d);
      }
    }
    this.oIndexCount = oI.length;
    this.oVBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.oVBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(oV), gl.STATIC_DRAW);
    this.oIBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.oIBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(oI), gl.STATIC_DRAW);

    const meshBuilder = () => {
      const d = [];
      const tri = (p1, p2, p3, c) => {
        const ux = p2[0]-p1[0], uy = p2[1]-p1[1], uz = p2[2]-p1[2];
        const vx = p3[0]-p1[0], vy = p3[1]-p1[1], vz = p3[2]-p1[2];
        let nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx;
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        for (const p of [p1, p2, p3]) d.push(p[0], p[1], p[2], nx, ny, nz, c[0], c[1], c[2]);
      };
      const quad = (a, b, c, e, col) => { tri(a, b, c, col); tri(a, c, e, col); };
      const box = (cx, cy, cz, sx, sy, sz, col) => {
        const hx = sx/2, hy = sy/2, hz = sz/2;
        const v = [
          [cx-hx,cy-hy,cz-hz],[cx+hx,cy-hy,cz-hz],[cx+hx,cy+hy,cz-hz],[cx-hx,cy+hy,cz-hz],
          [cx-hx,cy-hy,cz+hz],[cx+hx,cy-hy,cz+hz],[cx+hx,cy+hy,cz+hz],[cx-hx,cy+hy,cz+hz]
        ];
        quad(v[4],v[5],v[6],v[7],col); quad(v[1],v[0],v[3],v[2],col);
        quad(v[3],v[7],v[6],v[2],col); quad(v[0],v[1],v[5],v[4],col);
        quad(v[5],v[1],v[2],v[6],col); quad(v[0],v[4],v[7],v[3],col);
      };
      const build = () => {
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW);
        return { buf, count: d.length / 9 };
      };
      return { tri, quad, box, build };
    };

    const buildWarshipMesh = (lenCells, hullCol, accentCol) => {
      const m = meshBuilder();
      const L = lenCells * 1.92;
      const W = 1.25;
      const dark = [hullCol[0]*0.65, hullCol[1]*0.65, hullCol[2]*0.65];
      const deck = [0.36, 0.42, 0.48];
      const redKeel = [0.58, 0.16, 0.16];

      m.box(-0.2, 0.25, 0, L * 0.82, 0.65, W, hullCol);
      m.box(-0.2, -0.15, 0, L * 0.78, 0.3, W * 0.9, redKeel);
      m.box(-0.2, 0.6, 0, L * 0.78, 0.08, W * 0.92, deck);

      const bx0 = -0.2 + L * 0.41, bx1 = L * 0.52;
      m.quad([bx0, -0.1, -W/2], [bx1, 0.15, 0], [bx1, 0.62, 0], [bx0, 0.58, -W/2], hullCol);
      m.quad([bx1, 0.15, 0], [bx0, -0.1, W/2], [bx0, 0.58, W/2], [bx1, 0.62, 0], hullCol);
      m.tri([bx0, 0.58, -W/2], [bx1, 0.62, 0], [bx0, 0.58, W/2], deck);

      m.box(-L * 0.08, 1.05, 0, Math.min(2.2, L * 0.32), 0.85, W * 0.62, dark);
      m.box(-L * 0.06, 1.62, 0, Math.min(1.2, L * 0.2), 0.35, W * 0.44, accentCol);
      m.box(-L * 0.06, 2.15, 0, 0.12, 0.9, 0.12, [0.85, 0.9, 0.95]);
      m.box(-L * 0.06, 2.45, 0, 0.08, 0.08, 0.75, [0.85, 0.9, 0.95]);

      if (lenCells >= 3) {
        m.box(L * 0.22, 0.82, 0, 0.62, 0.34, 0.52, dark);
        m.box(L * 0.34, 0.86, 0, 0.75, 0.09, 0.12, [0.18, 0.2, 0.24]);
      }
      if (lenCells >= 4) {
        m.box(-L * 0.28, 0.82, 0, 0.62, 0.34, 0.52, dark);
        m.box(-L * 0.40, 0.86, 0, 0.75, 0.09, 0.12, [0.18, 0.2, 0.24]);
      }
      return m.build();
    };

    const buildGridFrameMesh = (color) => {
      const m = meshBuilder();
      const size = 20, half = 10, thick = 0.065;
      for (let i = 0; i <= 10; i++) {
        const p = -half + i * 2;
        m.box(0, 0.18, p, size, 0.04, i === 0 || i === 10 ? 0.14 : thick, color);
        m.box(p, 0.18, 0, i === 0 || i === 10 ? 0.14 : thick, 0.04, size, color);
      }
      return m.build();
    };

    const buildBoxMesh = (sx, sy, sz, col) => {
      const m = meshBuilder();
      m.box(0, 0, 0, sx, sy, sz, col);
      return m.build();
    };

    this.meshes = {
      playerGrid: buildGridFrameMesh([0.22, 0.75, 0.96]),
      enemyGrid:  buildGridFrameMesh([0.96, 0.45, 0.32]),
      tileGreen:  buildBoxMesh(1.82, 0.09, 1.82, [0.12, 0.85, 0.45]),
      tileRed:    buildBoxMesh(1.82, 0.09, 1.82, [0.95, 0.22, 0.24]),
      tileAim:    buildBoxMesh(1.82, 0.11, 1.82, [0.98, 0.78, 0.15]),
      hitMarker:  buildBoxMesh(0.75, 1.35, 0.75, [0.98, 0.25, 0.15]),
      hitGlow:    buildBoxMesh(0.45, 1.85, 0.45, [1.0, 0.78, 0.18]),
      missBuoy:   buildBoxMesh(0.62, 0.45, 0.62, [0.92, 0.96, 1.0]),
      shell:      buildBoxMesh(0.42, 0.42, 0.42, [1.0, 0.76, 0.16]),
      smoke:      buildBoxMesh(0.55, 0.55, 0.55, [0.96, 0.48, 0.16]),
      splash:     buildBoxMesh(0.52, 0.52, 0.52, [0.92, 0.97, 1.0]),
      playerShips: {},
      enemyShips: {}
    };

    for (const sd of SHIP_DEFS) {
      this.meshes.playerShips[sd.id] = buildWarshipMesh(sd.size, [0.44, 0.52, 0.62], [0.22, 0.75, 0.96]);
      this.meshes.enemyShips[sd.id]  = buildWarshipMesh(sd.size, [0.32, 0.26, 0.28], [0.94, 0.26, 0.26]);
    }

    this.uO = {
      aXZ: gl.getAttribLocation(this.oceanProg, 'aXZ'),
      uVP: gl.getUniformLocation(this.oceanProg, 'uVP'),
      uTime: gl.getUniformLocation(this.oceanProg, 'uTime'),
      uCamPos: gl.getUniformLocation(this.oceanProg, 'uCamPos')
    };
    this.uM = {
      aPos: gl.getAttribLocation(this.meshProg, 'aPos'),
      aNorm: gl.getAttribLocation(this.meshProg, 'aNorm'),
      aCol: gl.getAttribLocation(this.meshProg, 'aCol'),
      uModel: gl.getUniformLocation(this.meshProg, 'uModel'),
      uVP: gl.getUniformLocation(this.meshProg, 'uVP'),
      uCamPos: gl.getUniformLocation(this.meshProg, 'uCamPos'),
      uAlpha: gl.getUniformLocation(this.meshProg, 'uAlpha')
    };

    this.resizeCanvas();
  }

  resizeCanvas() {
    if (!this.canvas || !this.wrapEl || !this.gl) return;
    const rect = this.wrapEl.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width));
    const h = Math.max(300, Math.floor(rect.height));
    // Adaptive DPR cap keeps 60FPS smooth on both phones and integrated GPUs
    const maxDpr = (this.isMobileDevice || w <= 768) ? 1.15 : 1.35;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const pw = Math.floor(w * dpr);
    const ph = Math.floor(h * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    // Ensure portrait phones auto-frame the active grid even if first update ran before layout
    if (this.state && this.isPortraitViewport() && this.state.phase !== this.lastPhaseAutoFramed) {
      this.lastPhaseAutoFramed = this.state.phase;
      if (this.state.phase === 'SETUP' && !this.state.myReady) {
        this.setCameraFocus('my');
      } else if (this.state.phase === 'PLAYING') {
        this.setCameraFocus('enemy');
      }
    }
  }

  raycastWater(clientX, clientY) {
    if (!this.canvas) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = 1 - ((clientY - rect.top) / rect.height) * 2;
    const invVP = M4.invert(this.currentViewProj);
    const nearPt = M4.transformVec4(invVP, [ndcX, ndcY, -1, 1]);
    const farPt = M4.transformVec4(invVP, [ndcX, ndcY, 1, 1]);
    if (!nearPt[3] || !farPt[3]) return null;
    const p0 = [nearPt[0]/nearPt[3], nearPt[1]/nearPt[3], nearPt[2]/nearPt[3]];
    const p1 = [farPt[0]/farPt[3], farPt[1]/farPt[3], farPt[2]/farPt[3]];
    const dy = p1[1] - p0[1];
    if (Math.abs(dy) < 1e-5) return null;
    const t = (0.18 - p0[1]) / dy;
    if (t < 0) return null;
    return { x: p0[0] + (p1[0] - p0[0]) * t, z: p0[2] + (p1[2] - p0[2]) * t };
  }

  // --- Local Draft Fleet Helpers ---
  clearDraft() {
    this.draftBoard = emptyGrid();
    this.draftShips = [];
    this.placingIndex = 0;
    this.refreshHUD();
  }

  randomizeDraft() {
    this.draftBoard = emptyGrid();
    this.draftShips = [];
    for (const def of SHIP_DEFS) {
      let placed = false;
      for (let tries = 0; tries < 400 && !placed; tries++) {
        const horiz = Math.random() > 0.5;
        const r = Math.floor(Math.random() * 10);
        const c = Math.floor(Math.random() * 10);
        if (canPlaceShip(this.draftBoard, r, c, def.size, horiz)) {
          this.placeDraftShip(def, r, c, horiz);
          placed = true;
        }
      }
    }
    this.placingIndex = SHIP_DEFS.length;
    this.playSfx('place');
    this.refreshHUD();
  }

  placeDraftShip(def, row, col, horizontal) {
    for (let i = 0; i < def.size; i++) {
      const r = horizontal ? row : row + i;
      const c = horizontal ? col + i : col;
      this.draftBoard[r][c] = { shipId: def.id };
    }
    this.draftShips.push({
      id: def.id,
      nameAr: def.nameAr,
      nameEn: def.nameEn,
      size: def.size,
      row,
      col,
      horizontal,
      hits: 0,
      sunk: false
    });
  }

  submitFleet() {
    if (this.pendingAction || !this.state || this.state.phase !== 'SETUP' || this.state.myReady) return;
    if (this.draftShips.length < SHIP_DEFS.length) return;
    this.pendingAction = true;
    const payload = this.draftShips.map(s => ({
      id: s.id,
      row: s.row,
      col: s.col,
      horizontal: s.horizontal
    }));
    socket.sendGameAction({ type: 'PLACE_FLEET', ships: payload }, this.roomId);
  }

  fireAt(row, col) {
    if (this.pendingAction || !this.state || this.state.isSpectator) return;
    if (this.state.phase !== 'PLAYING' || !this.state.isMyTurn) return;

    const alreadyHit = (this.state.enemyHits || []).some(h => h.row === row && h.col === col);
    const alreadyMiss = (this.state.enemyMisses || []).some(m => m.row === row && m.col === col);
    if (alreadyHit || alreadyMiss) {
      this.showBanner(this.isAr() ? '⚠️ أطلقت على هذا المربع مسبقاً!' : '⚠️ Already targeted this cell!', '#f59e0b', 1500);
      return;
    }

    this.pendingAction = true;
    socket.sendGameAction({ type: 'FIRE', row, col }, this.roomId);
  }

  // --- Bind DOM & Canvas Listeners ---
  bindEvents() {
    this._onResize = () => this.resizeCanvas();
    window.addEventListener('resize', this._onResize);
    if (typeof ResizeObserver !== 'undefined' && this.wrapEl) {
      this._resizeObserver = new ResizeObserver(() => this.resizeCanvas());
      this._resizeObserver.observe(this.wrapEl);
    }

    this._onContextMenu = (e) => e.preventDefault();
    this.canvas?.addEventListener('contextmenu', this._onContextMenu);

    const handleBoardTap = (clientX, clientY) => {
      const hit = this.raycastWater(clientX, clientY);
      const cell = hit ? worldToCell(hit.x, hit.z) : null;
      if (!cell || !this.state || this.state.isSpectator) return;

      if (this.state.phase === 'SETUP' && !this.state.myReady && cell.board === 'player' && this.placingIndex < SHIP_DEFS.length) {
        const def = SHIP_DEFS[this.placingIndex];
        if (canPlaceShip(this.draftBoard, cell.row, cell.col, def.size, this.placingHorizontal)) {
          this.placeDraftShip(def, cell.row, cell.col, this.placingHorizontal);
          this.placingIndex++;
          this.playSfx('place');
          this.refreshHUD();
        } else {
          this.showBanner(this.isAr() ? '⚠️ موقع غير صالح للسفينة!' : '⚠️ Invalid ship placement!', '#ef4444', 1200);
        }
      } else if (this.state.phase === 'PLAYING' && this.state.isMyTurn && cell.board === 'enemy') {
        this.fireAt(cell.row, cell.col);
      }
    };

    this._onPointerDown = (e) => {
      if (e.pointerType === 'touch') {
        e.preventDefault();
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.activePointers.size === 1) {
          this.touchStartPt = { x: e.clientX, y: e.clientY };
          this.touchDidDrag = false;
          this.lastMX = e.clientX;
          this.lastMY = e.clientY;
        } else if (this.activePointers.size === 2) {
          this.touchDidDrag = true;
          const pts = [...this.activePointers.values()];
          this.pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          this.pinchStartCamDist = this.desiredCamDist;
        }
        return;
      }

      if (e.button === 2 || e.shiftKey) {
        this.isOrbiting = true;
        this.lastMX = e.clientX;
        this.lastMY = e.clientY;
        return;
      }
      handleBoardTap(e.clientX, e.clientY);
    };
    this.canvas?.addEventListener('pointerdown', this._onPointerDown);

    this._onPointerMove = (e) => {
      if (e.pointerType === 'touch' && this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.activePointers.size === 2 && this.pinchStartDist) {
          const pts = [...this.activePointers.values()];
          const curDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (curDist > 10) {
            const scale = this.pinchStartDist / curDist;
            this.desiredCamDist = Math.max(18, Math.min(92, this.pinchStartCamDist * scale));
          }
          return;
        }
        if (this.activePointers.size === 1 && this.touchStartPt) {
          const totalMoved = Math.hypot(e.clientX - this.touchStartPt.x, e.clientY - this.touchStartPt.y);
          if (totalMoved > 10) {
            this.touchDidDrag = true;
            this.camYaw -= (e.clientX - this.lastMX) * 0.0065;
            this.camPitch = Math.max(0.35, Math.min(1.38, this.camPitch + (e.clientY - this.lastMY) * 0.0055));
          }
          this.lastMX = e.clientX;
          this.lastMY = e.clientY;
        }
        return;
      }

      if (this.isOrbiting) {
        this.camYaw -= (e.clientX - this.lastMX) * 0.006;
        this.camPitch = Math.max(0.32, Math.min(1.38, this.camPitch + (e.clientY - this.lastMY) * 0.005));
        this.lastMX = e.clientX;
        this.lastMY = e.clientY;
        return;
      }
      if (!this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        this.hoveredCell = null;
        if (this.coordBadge) this.coordBadge.textContent = '--';
        return;
      }
      const hit = this.raycastWater(e.clientX, e.clientY);
      this.hoveredCell = hit ? worldToCell(hit.x, hit.z) : null;
      if (this.coordBadge) {
        this.coordBadge.textContent = this.hoveredCell
          ? `${COL_LETTERS[this.hoveredCell.col]}${this.hoveredCell.row + 1}`
          : '--';
      }
    };
    window.addEventListener('pointermove', this._onPointerMove);

    this._onPointerUp = (e) => {
      if (e.pointerType === 'touch' && this.activePointers.has(e.pointerId)) {
        const wasSingleTap = this.activePointers.size === 1 && !this.touchDidDrag;
        this.activePointers.delete(e.pointerId);
        if (this.activePointers.size < 2) this.pinchStartDist = null;
        if (this.activePointers.size === 0) {
          if (wasSingleTap) {
            handleBoardTap(e.clientX, e.clientY);
          }
          this.touchStartPt = null;
          this.touchDidDrag = false;
        }
        return;
      }
      this.isOrbiting = false;
    };
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);

    this._onWheel = (e) => {
      e.preventDefault();
      this.desiredCamDist = Math.max(18, Math.min(92, this.desiredCamDist + e.deltaY * 0.025));
    };
    this.canvas?.addEventListener('wheel', this._onWheel, { passive: false });

    this._onKeyDown = (e) => {
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.code === 'KeyR' && this.state?.phase === 'SETUP' && !this.state.myReady && !this.state.isSpectator) {
        this.placingHorizontal = !this.placingHorizontal;
        this.playSfx('place');
        this.refreshHUD();
      }
    };
    window.addEventListener('keydown', this._onKeyDown);

    this._onLangChange = () => this.refreshHUD();
    window.addEventListener('languageChanged', this._onLangChange);

    // Pause 60FPS WebGL rendering when browser tab is hidden to save GPU/CPU/Battery
    this._onVisibility = () => {
      if (document.hidden) {
        if (this.rafId) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
      } else if (!this.destroyed && !this.rafId) {
        this.lastNow = performance.now();
        this.startLoop();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibility);

    // HUD Buttons
    this.rotateBtn?.addEventListener('click', () => {
      this.placingHorizontal = !this.placingHorizontal;
      this.playSfx('place');
      this.refreshHUD();
    });
    this.randomBtn?.addEventListener('click', () => this.randomizeDraft());
    this.clearBtn?.addEventListener('click', () => {
      this.clearDraft();
      this.playSfx('place');
    });
    this.readyBtn?.addEventListener('click', () => this.submitFleet());
    this.resignBtn?.addEventListener('click', () => {
      const msg = this.isAr() ? 'هل أنت متأكد من الاستسلام؟' : 'Are you sure you want to resign?';
      if (confirm(msg)) {
        socket.sendGameAction({ type: 'RESIGN' }, this.roomId);
      }
    });
    this.camResetBtn?.addEventListener('click', () => {
      this.setCameraFocus('all');
    });
    this.camMyBtn?.addEventListener('click', () => this.setCameraFocus('my'));
    this.camAllBtn?.addEventListener('click', () => this.setCameraFocus('all'));
    this.camEnemyBtn?.addEventListener('click', () => this.setCameraFocus('enemy'));
    this.soundBtn?.addEventListener('click', () => {
      this.soundOn = !this.soundOn;
      if (this.soundBtn) this.soundBtn.textContent = this.soundOn ? '🔊' : '🔇';
    });
  }

  // --- Projectile & Explosion Effects ---
  launchShellAnimation(shot) {
    if (!shot || !this.state) return;
    const isSpec = Boolean(this.state.isSpectator);
    const leftOwnerId = isSpec ? this.state.players?.[0]?.id : this.state.myPlayerId;
    const fromLeft = shot.shooterId === leftOwnerId;
    const fromBoardX = fromLeft ? PLAYER_BOARD_X : ENEMY_BOARD_X;
    const toBoardX = fromLeft ? ENEMY_BOARD_X : PLAYER_BOARD_X;

    const end = cellToWorld(toBoardX, shot.row, shot.col);
    this.playSfx('fire');

    this.projectiles.push({
      sx: fromBoardX,
      sy: 2.2,
      sz: (Math.random() - 0.5) * 10,
      ex: end.x,
      ey: 0.25,
      ez: end.z,
      t: 0,
      dur: 0.55,
      onImpact: () => {
        const isHit = shot.result === 'HIT' || shot.result === 'SUNK';
        this.spawnExplosion(end.x, end.z, isHit);
        if (shot.result === 'SUNK') {
          this.playSfx('sunk');
          const shipName = this.isAr() ? (shot.shipNameAr || '') : (shot.shipNameEn || '');
          const text = this.isAr()
            ? `🔥 غرقت ${shipName} عند ${shot.coord}!`
            : `🔥 ${shipName} sunk at ${shot.coord}!`;
          this.showBanner(text, '#ef4444', 3000);
        } else if (shot.result === 'HIT') {
          this.playSfx('hit');
          const text = this.isAr()
            ? `💥 ضربة ناجحة عند ${shot.coord}!`
            : `💥 Direct hit at ${shot.coord}!`;
          this.showBanner(text, '#f59e0b', 1800);
        } else {
          this.playSfx('miss');
          const text = this.isAr()
            ? `💦 ماء عند ${shot.coord}`
            : `💦 Miss at ${shot.coord}`;
          this.showBanner(text, '#38bdf8', 1300);
        }
      }
    });
  }

  spawnExplosion(wx, wz, isHit) {
    const count = isHit ? 18 : 12;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * (isHit ? 6.5 : 4.2);
      this.particles.push({
        x: wx, y: 0.4, z: wz,
        vx: Math.cos(a) * spd, vy: 4 + Math.random() * (isHit ? 7 : 5.5), vz: Math.sin(a) * spd,
        life: 0.85 + Math.random() * 0.4, maxLife: 1.2,
        isHit
      });
    }
  }

  // --- Server State Update Entrypoint ---
  handleActionError(err) {
    this.pendingAction = false;
    const msg = this.isAr()
      ? (err?.messageAr || err?.messageEn || 'حركة غير صالحة')
      : (err?.messageEn || err?.messageAr || 'Invalid action');
    showToast(msg, 'warning');
  }

  update(gameState) {
    if (!gameState) return;
    this.pendingAction = false;

    // Reset local state if a brand-new match started (Rematch / Restart)
    if (gameState.gameId && gameState.gameId !== this.activeGameId) {
      this.activeGameId = gameState.gameId;
      this.lastAnimatedShotId = gameState.lastShot?.id || 0;
      this.projectiles = [];
      this.particles = [];
      this.draftBoard = emptyGrid();
      this.draftShips = [];
      this.placingIndex = 0;
      this.placingHorizontal = true;
      this.lastPhaseAutoFramed = null;
    }

    // Smart auto-framing on narrow/portrait phones when phase transitions (SETUP -> blue grid, PLAYING -> red grid)
    if (this.isPortraitViewport() && gameState.phase !== this.lastPhaseAutoFramed) {
      this.lastPhaseAutoFramed = gameState.phase;
      if (gameState.phase === 'SETUP' && !gameState.myReady) {
        this.setCameraFocus('my');
      } else if (gameState.phase === 'PLAYING') {
        this.setCameraFocus('enemy');
      }
    }

    const prevPhase = this.state?.phase;
    this.state = gameState;

    // Trigger 3D shell animation on new shots
    if (gameState.lastShot && gameState.lastShot.id > this.lastAnimatedShotId) {
      this.lastAnimatedShotId = gameState.lastShot.id;
      this.launchShellAnimation(gameState.lastShot);
    }

    if (prevPhase === 'SETUP' && gameState.phase === 'PLAYING') {
      const ar = this.isAr();
      this.showBanner(
        ar ? '⚔️ بدأت المعركة البحرية! استهدف شبكة العدو الحمراء!' : '⚔️ Battle Started! Fire on the red enemy grid!',
        '#10b981',
        3200
      );
    }

    // Update turn countdown timer
    if (gameState.status === 'PLAYING' && gameState.phase === 'PLAYING' && gameState.turnDeadline > 0) {
      this.gameTimer.start({
        serverTime: gameState.serverTime,
        turnDeadline: gameState.turnDeadline,
        turnDuration: gameState.rules?.turnTimer || 45,
        turnNumber: gameState.lastShot?.id || 0
      });
    } else {
      this.gameTimer.stop();
      this.updateTimerBadge(0);
    }

    this.refreshHUD();
  }

  refreshHUD() {
    if (!this.state) return;
    const ar = this.isAr();
    const dir = ar ? 'rtl' : 'ltr';
    if (this.topHud) this.topHud.dir = dir;
    if (this.sideHud) this.sideHud.dir = dir;
    if (this.bannerEl) this.bannerEl.dir = dir;
    if (this.brandLabel) this.brandLabel.textContent = `⚓ ${ar ? 'معركة السفن 3D' : 'Battleship 3D'}`;
    if (this.setupTitle) this.setupTitle.textContent = `🚢 ${ar ? 'وزّع أسطولك على الشبكة الزرقاء (10×10)' : 'Deploy Fleet on Blue Grid (10×10)'}`;
    if (this.battleTitle) this.battleTitle.textContent = `🎯 ${ar ? 'سجل القذائف' : 'Battle Log'}`;
    if (this.controlsHint) this.controlsHint.textContent = ar ? 'نقرة يسار: إطلاق | سحب يمين: تدوير الكاميرا | العجلة: تقريب' : 'Left Click: Fire | Right Drag: Orbit | Wheel: Zoom';
    if (this.randomBtn) this.randomBtn.textContent = `🎲 ${ar ? 'عشوائي' : 'Random'}`;
    if (this.clearBtn) this.clearBtn.textContent = `🧹 ${ar ? 'مسح' : 'Clear'}`;
    if (this.readyBtn) this.readyBtn.textContent = `⚔️ ${ar ? 'جاهز للمعركة' : 'Ready!'}`;
    if (this.resignBtn) this.resignBtn.textContent = `🏳️ ${ar ? 'استسلام' : 'Resign'}`;
    if (this.camResetBtn) this.camResetBtn.title = ar ? 'ضبط الكاميرا' : 'Reset Camera';
    if (this.soundBtn) this.soundBtn.title = ar ? 'الصوت' : 'Sound';
    if (this.camMyBtn) this.camMyBtn.textContent = ar ? '🔵 أسطولي' : '🔵 Mine';
    if (this.camAllBtn) this.camAllBtn.textContent = ar ? '🌐 الكل' : '🌐 Both';
    if (this.camEnemyBtn) this.camEnemyBtn.textContent = ar ? '🔴 العدو' : '🔴 Enemy';

    const s = this.state;
    const isSpec = Boolean(s.isSpectator);

    // Fleet count badge
    const myCount = s.phase === 'SETUP' && !s.myReady && !isSpec
      ? this.draftShips.length
      : (s.myAliveShips ?? 0);
    const enemyCount = s.enemyAliveShips ?? 5;
    if (this.fleetStatus) {
      if (isSpec) {
        const p0Name = s.players?.[0]?.username || 'P1';
        const p1Name = s.players?.[1]?.username || 'P2';
        this.fleetStatus.textContent = `${p0Name}: ${s.myAliveShips ?? 5}/5 | ${p1Name}: ${enemyCount}/5`;
      } else {
        this.fleetStatus.textContent = ar
          ? `أسطولك: ${myCount}/5 | العدو: ${enemyCount}/5`
          : `Yours: ${myCount}/5 | Enemy: ${enemyCount}/5`;
      }
    }

    // Phase & Turn Badge
    if (this.phaseBadge) {
      if (s.phase === 'SETUP') {
        this.phaseBadge.textContent = isSpec
          ? (ar ? '👁️ اللاعبون يوزعون أساطيلهم...' : '👁️ Players deploying fleets...')
          : (s.myReady
              ? (ar ? '⏳ بانتظار الخصم...' : '⏳ Waiting for opponent...')
              : (ar ? '🚢 وزّع أسطولك' : '🚢 Deploy Fleet'));
        this.phaseBadge.style.color = '#38bdf8';
      } else if (s.phase === 'PLAYING') {
        const turnPlayer = s.players?.find(p => p.id === s.currentTurnPlayerId);
        if (isSpec) {
          this.phaseBadge.textContent = ar
            ? `🎯 دور ${turnPlayer?.username || ''}`
            : `🎯 ${turnPlayer?.username || ''}'s Turn`;
          this.phaseBadge.style.color = '#fbbf24';
        } else if (s.isMyTurn) {
          this.phaseBadge.textContent = ar ? '🎯 دورك — أطلق على الشبكة الحمراء!' : '🎯 Your Turn — Fire on Red Grid!';
          this.phaseBadge.style.color = '#10b981';
        } else {
          this.phaseBadge.textContent = ar
            ? `⏳ دور ${turnPlayer?.username || 'الخصم'}...`
            : `⏳ ${turnPlayer?.username || 'Enemy'}'s Turn...`;
          this.phaseBadge.style.color = '#fbbf24';
        }
      } else {
        this.phaseBadge.textContent = ar ? `🏆 الفائز: ${s.winner || ''}` : `🏆 Winner: ${s.winner || ''}`;
        this.phaseBadge.style.color = '#10b981';
      }
    }

    // Side panel visibility
    const showSetup = s.phase === 'SETUP' && !s.myReady && !isSpec;
    const showWait = s.phase === 'SETUP' && (s.myReady || isSpec);
    const showBattle = s.phase !== 'SETUP';

    if (this.setupPanel) this.setupPanel.style.display = showSetup ? 'block' : 'none';
    if (this.waitingPanel) {
      this.waitingPanel.style.display = showWait ? 'block' : 'none';
      if (showWait && this.waitingTitle) {
        this.waitingTitle.style.color = isSpec ? '#38bdf8' : '#34d399';
        this.waitingTitle.textContent = isSpec
          ? (ar ? '👁️ وضع المشاهدة — اللاعبون يقومون بتوزيع سفنهم سراً...' : '👁️ Spectator Mode — Players are secretly deploying fleets...')
          : (ar ? '✅ تم تثبيت أسطولك! ⏳ في انتظار الخصم لإنهاء توزيع سفنه...' : '✅ Fleet Deployed! ⏳ Waiting for opponent...');
      }
    }
    if (this.battlePanel) this.battlePanel.style.display = showBattle ? 'block' : 'none';
    if (this.battleControls) this.battleControls.style.display = (!isSpec && s.status === 'PLAYING') ? 'flex' : 'none';

    // Ship list during setup
    if (showSetup && this.shipListEl) {
      this.shipListEl.innerHTML = SHIP_DEFS.map((d, idx) => {
        const placed = idx < this.draftShips.length;
        const active = idx === this.placingIndex;
        return `<div class="bs-ship-item ${active ? 'active' : ''} ${placed ? 'placed' : ''}">
          <span>${placed ? '✅' : (active ? '👉' : '⬜')} ${escapeHtml(this.getShipLabel(d))}</span>
          <span class="bs-ship-size">${d.size}</span>
        </div>`;
      }).join('');

      if (this.readyBtn) {
        const ready = this.draftShips.length === SHIP_DEFS.length;
        this.readyBtn.disabled = !ready;
      }
      if (this.rotateBtn) {
        this.rotateBtn.textContent = ar
          ? `🔄 تدوير (R): ${this.placingHorizontal ? 'أفقي' : 'عمودي'}`
          : `🔄 Rotate (R): ${this.placingHorizontal ? 'Horiz' : 'Vert'}`;
      }
    }

    // Battle Log
    if (showBattle && this.logEl) {
      const history = s.shotHistory || [];
      if (history.length === 0) {
        this.logEl.innerHTML = `<div style="color:#94a3b8;">${ar ? '⚔️ اضغط على أي مربع في شبكة العدو الحمراء لإطلاق النار.' : '⚔️ Click any cell on the red enemy grid to fire.'}</div>`;
      } else {
        this.logEl.innerHTML = history.slice(0, 14).map(item => {
          let icon = '💦', color = '#94a3b8', label = ar ? 'ماء' : 'Miss';
          if (item.result === 'SUNK') {
            icon = '🔥'; color = '#f87171';
            const sn = ar ? (item.shipNameAr || '') : (item.shipNameEn || '');
            label = ar ? `أغرق ${sn}!` : `Sunk ${sn}!`;
          } else if (item.result === 'HIT') {
            icon = '💥'; color = '#fbbf24';
            label = ar ? 'ضربة ناجحة!' : 'Direct Hit!';
          }
          return `<div style="color:${color};">${icon} <strong>[${escapeHtml(item.coord)}]</strong> ${escapeHtml(item.shooterName)}: ${escapeHtml(label)}</div>`;
        }).join('');
      }
    }
  }

  // --- 3D Render Loop ---
  drawMesh(mObj, model, alpha = 1.0) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, mObj.buf);
    gl.vertexAttribPointer(this.uM.aPos, 3, gl.FLOAT, false, 36, 0);
    gl.vertexAttribPointer(this.uM.aNorm, 3, gl.FLOAT, false, 36, 12);
    gl.vertexAttribPointer(this.uM.aCol, 3, gl.FLOAT, false, 36, 24);
    gl.uniformMatrix4fv(this.uM.uModel, false, model);
    gl.uniform1f(this.uM.uAlpha, alpha);
    gl.drawArrays(gl.TRIANGLES, 0, mObj.count);
  }

  renderShipObj(ship, boardX, meshMap, elapsed, alpha = 1.0) {
    const mesh = meshMap[ship.id];
    if (!mesh) return;
    const startW = cellToWorld(boardX, ship.row, ship.col);
    const endRow = ship.horizontal ? ship.row : ship.row + ship.size - 1;
    const endCol = ship.horizontal ? ship.col + ship.size - 1 : ship.col;
    const endW = cellToWorld(boardX, endRow, endCol);
    const cx = (startW.x + endW.x) / 2;
    const cz = (startW.z + endW.z) / 2;
    const wy = getWaveY(cx, cz, elapsed);
    const sunkTilt = ship.sunk ? 0.35 : Math.sin(elapsed * 1.8 + cx) * 0.04;
    const sunkDrop = ship.sunk ? -0.45 : 0.12;

    M4.translateInto(this._m0, cx, wy + sunkDrop, cz);
    if (!ship.horizontal) {
      M4.rotYInto(this._m1, -Math.PI / 2);
      M4.mulInto(this._m2, this._m0, this._m1);
      M4.rotZInto(this._m1, sunkTilt);
      M4.mulInto(this._m0, this._m2, this._m1);
    } else {
      M4.rotZInto(this._m1, sunkTilt);
      M4.mulInto(this._m2, this._m0, this._m1);
      this._m0.set(this._m2);
    }
    this.drawMesh(mesh, this._m0, alpha);
  }

  startLoop() {
    if (!this.gl) return;
    const tick = (now) => {
      if (this.destroyed) return;
      this.rafId = requestAnimationFrame(tick);

      const dt = Math.min(0.05, (now - this.lastNow) / 1000);
      this.lastNow = now;
      this.elapsed += dt;

      // Update projectiles
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const p = this.projectiles[i];
        p.t += dt / p.dur;
        if (p.t >= 1) {
          const cb = p.onImpact;
          this.projectiles.splice(i, 1);
          cb?.();
        }
      }

      // Update explosion/splash particles
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.life -= dt;
        pt.vy -= 14 * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.z += pt.vz * dt;
        if (pt.life <= 0 || pt.y < -0.5) this.particles.splice(i, 1);
      }

      // Smooth camera framing lerp
      const lerpFactor = Math.min(1, dt * 8);
      this.camTargetX += (this.desiredTargetX - this.camTargetX) * lerpFactor;
      this.camDist += (this.desiredCamDist - this.camDist) * lerpFactor;

      const gl = this.gl;
      this.currentEye = [
        this.camTargetX + Math.sin(this.camYaw) * Math.cos(this.camPitch) * this.camDist,
        Math.sin(this.camPitch) * this.camDist,
        Math.cos(this.camYaw) * Math.cos(this.camPitch) * this.camDist
      ];
      const proj = M4.perspective(Math.PI / 3.4, this.canvas.width / Math.max(1, this.canvas.height), 0.5, 260);
      const view = M4.lookAt(this.currentEye, [this.camTargetX, 0, 0], [0, 1, 0]);
      this.currentViewProj = M4.mul(proj, view);

      gl.clearColor(0.44, 0.70, 0.88, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      // 1. Ocean Surface
      gl.useProgram(this.oceanProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.oVBuf);
      gl.enableVertexAttribArray(this.uO.aXZ);
      gl.vertexAttribPointer(this.uO.aXZ, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.oIBuf);
      gl.uniformMatrix4fv(this.uO.uVP, false, this.currentViewProj);
      gl.uniform1f(this.uO.uTime, this.elapsed);
      gl.uniform3fv(this.uO.uCamPos, this.currentEye);
      gl.drawElements(gl.TRIANGLES, this.oIndexCount, gl.UNSIGNED_SHORT, 0);

      // 2. Meshes (Grids, Warships, Markers, Shells, Particles)
      gl.useProgram(this.meshProg);
      gl.enableVertexAttribArray(this.uM.aPos);
      gl.enableVertexAttribArray(this.uM.aNorm);
      gl.enableVertexAttribArray(this.uM.aCol);
      gl.uniformMatrix4fv(this.uM.uVP, false, this.currentViewProj);
      gl.uniform3fv(this.uM.uCamPos, this.currentEye);

      this.drawMesh(this.meshes.playerGrid, this._mGridP, 0.85);
      this.drawMesh(this.meshes.enemyGrid, this._mGridE, 0.85);

      const s = this.state;
      if (s) {
        const isSetupLocal = s.phase === 'SETUP' && !s.myReady && !s.isSpectator;
        const leftShips = isSetupLocal ? this.draftShips : (s.myShips || []);
        const rightShips = s.enemyShips || [];

        // Left Board Ships (Own fleet or spectator's sunk P1 ships)
        for (const ship of leftShips) {
          this.renderShipObj(ship, PLAYER_BOARD_X, this.meshes.playerShips, this.elapsed, 1.0);
        }

        // Right Board Ships (Server already strictly filters to sunk/ended only!)
        for (const ship of rightShips) {
          this.renderShipObj(ship, ENEMY_BOARD_X, this.meshes.enemyShips, this.elapsed, 1.0);
        }

        // Setup Placement 3D Ghost Preview
        if (isSetupLocal && this.hoveredCell?.board === 'player' && this.placingIndex < SHIP_DEFS.length) {
          const def = SHIP_DEFS[this.placingIndex];
          const valid = canPlaceShip(this.draftBoard, this.hoveredCell.row, this.hoveredCell.col, def.size, this.placingHorizontal);
          for (let i = 0; i < def.size; i++) {
            const r = this.placingHorizontal ? this.hoveredCell.row : this.hoveredCell.row + i;
            const c = this.placingHorizontal ? this.hoveredCell.col + i : this.hoveredCell.col;
            if (r >= 0 && r < 10 && c >= 0 && c < 10) {
              const wp = cellToWorld(PLAYER_BOARD_X, r, c);
              this.drawMesh(valid ? this.meshes.tileGreen : this.meshes.tileRed, M4.translateInto(this._m0, wp.x, 0.34, wp.z), 0.72);
            }
          }
          if (valid) {
            this.renderShipObj(
              { ...def, row: this.hoveredCell.row, col: this.hoveredCell.col, horizontal: this.placingHorizontal, sunk: false },
              PLAYER_BOARD_X,
              this.meshes.playerShips,
              this.elapsed,
              0.55
            );
          }
        }

        // Enemy Aim Highlight
        if (s.phase === 'PLAYING' && s.isMyTurn && !s.isSpectator && this.hoveredCell?.board === 'enemy') {
          const wp = cellToWorld(ENEMY_BOARD_X, this.hoveredCell.row, this.hoveredCell.col);
          this.drawMesh(this.meshes.tileAim, M4.translateInto(this._m0, wp.x, 0.34, wp.z), 0.72);
        }

        // Hit Flames & Miss Buoys on Both Boards
        const renderMarkers = (hits, misses, boardX) => {
          for (const h of (hits || [])) {
            const wp = cellToWorld(boardX, h.row, h.col);
            const flicker = 0.85 + Math.sin(this.elapsed * 14 + h.row + h.col) * 0.25;
            this.drawMesh(this.meshes.hitMarker, M4.translateScaleInto(this._m0, wp.x, 0.75, wp.z, 1, flicker, 1), 0.92);
            this.drawMesh(this.meshes.hitGlow, M4.translateScaleInto(this._m0, wp.x, 1.05, wp.z, 0.9, flicker * 1.1, 0.9), 0.85);
          }
          for (const ms of (misses || [])) {
            const wp = cellToWorld(boardX, ms.row, ms.col);
            this.drawMesh(this.meshes.missBuoy, M4.translateInto(this._m0, wp.x, getWaveY(wp.x, wp.z, this.elapsed) + 0.28, wp.z), 0.9);
          }
        };
        renderMarkers(s.myHits, s.myMisses, PLAYER_BOARD_X);
        renderMarkers(s.enemyHits, s.enemyMisses, ENEMY_BOARD_X);
      }

      // Flying 3D Artillery Shells
      for (const p of this.projectiles) {
        const x = p.sx + (p.ex - p.sx) * p.t;
        const z = p.sz + (p.ez - p.sz) * p.t;
        const y = p.sy + (p.ey - p.sy) * p.t + Math.sin(p.t * Math.PI) * 11.5;
        this.drawMesh(this.meshes.shell, M4.translateInto(this._m0, x, y, z), 1.0);
      }

      // Explosions & Water Splashes
      for (const pt of this.particles) {
        const sc = Math.max(0.15, pt.life / pt.maxLife);
        this.drawMesh(pt.isHit ? this.meshes.smoke : this.meshes.splash, M4.translateScaleInto(this._m0, pt.x, pt.y, pt.z, sc, sc, sc), sc);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  destroy() {
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    if (this.gameTimer) this.gameTimer.destroy();
    if (this._resizeObserver) this._resizeObserver.disconnect();
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('languageChanged', this._onLangChange);
    document.removeEventListener('visibilitychange', this._onVisibility);
    if (this.canvas) {
      this.canvas.removeEventListener('contextmenu', this._onContextMenu);
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      this.canvas.removeEventListener('wheel', this._onWheel);
    }
    // Release WebGL GPU buffers & shader programs to prevent VRAM leaks
    if (this.gl) {
      try {
        const gl = this.gl;
        if (this.oVBuf) gl.deleteBuffer(this.oVBuf);
        if (this.oIBuf) gl.deleteBuffer(this.oIBuf);
        if (this.meshes) {
          for (const val of Object.values(this.meshes)) {
            if (val && val.buf) gl.deleteBuffer(val.buf);
            else if (val && typeof val === 'object') {
              for (const sub of Object.values(val)) {
                if (sub && sub.buf) gl.deleteBuffer(sub.buf);
              }
            }
          }
        }
        if (this.oceanProg) gl.deleteProgram(this.oceanProg);
        if (this.meshProg) gl.deleteProgram(this.meshProg);
      } catch {}
    }
  }
}

export default BattleshipClient;
