/**
 * Draw & Guess Client Game Controller
 * Real-time HTML5 Canvas (Mouse & Touch), Stroke Streaming, Word Picker & Live Timer.
 */

import socket from '../../js/socket.js';
import { sfx, showToast } from '../../js/utils.js';
import { SOCKET_EVENTS } from '../../shared/constants.js';
import { renderDrawGame } from './draw-renderer.js';
import GameTimer from '../../js/timer.js';

export class DrawClient {
  constructor(containerElement, roomId) {
    this.container = containerElement;
    this.roomId = roomId;
    this.state = null;

    this.brushColor = '#111827';
    this.brushSize = 7;
    this.isEraser = false;

    this.isDrawing = false;
    this.currentPoints = [];
    this.localStrokes = [];

    this.gameTimer = new GameTimer({
      onTick: ({ remainingSec }) => {
        this.updateTimerPill(remainingSec);
      }
    });

    // Listen for live fast-path strokes from the Drawer
    this.onRemoteStroke = (payload) => {
      if (!payload || payload.roomId !== this.roomId || !payload.stroke) return;
      this.localStrokes.push(payload.stroke);
      this.drawSingleStroke(payload.stroke);
    };
    socket.on(SOCKET_EVENTS.DRAW_STROKE, this.onRemoteStroke);
  }

  updateTimerPill(remainingSec) {
    const pill = this.container.querySelector('#draw-turn-timer');
    const val = this.container.querySelector('#draw-turn-timer-val');
    if (!pill || !val) return;
    val.textContent = remainingSec;
    if (remainingSec <= 10 && remainingSec > 0) {
      pill.classList.add('timer-urgent');
    } else {
      pill.classList.remove('timer-urgent');
    }
  }

  handleActionError(err) {
    const msg = err?.messageAr || err?.messageEn || 'خطأ في الإجراء';
    showToast(msg, 'warning');
  }

  update(gameState) {
    const prevPhase = this.state?.phase;
    const prevTurn = this.state?.turnNumber;
    this.state = gameState;
    this.localStrokes = Array.isArray(gameState.strokes) ? [...gameState.strokes] : [];

    if (prevPhase !== gameState.phase || prevTurn !== gameState.turnNumber) {
      if (gameState.phase === 'DRAWING' && gameState.isDrawer) {
        sfx.turnAlert();
      } else if (gameState.phase === 'TURN_END') {
        sfx.click();
      }
    }

    this.render();

    if (this.state.status === 'PLAYING' && this.state.turnDeadline > 0) {
      this.gameTimer.start({
        serverTime: this.state.serverTime,
        turnDeadline: this.state.turnDeadline,
        turnDuration: 0,
        turnNumber: this.state.turnNumber
      });
    } else {
      this.gameTimer.stop();
    }
  }

  destroy() {
    if (this.gameTimer) this.gameTimer.destroy();
    socket.off(SOCKET_EVENTS.DRAW_STROKE, this.onRemoteStroke);
  }

  render() {
    if (!this.state) return;

    this.container.innerHTML = renderDrawGame(this.state, {
      brushColor: this.brushColor,
      brushSize: this.brushSize,
      isEraser: this.isEraser
    });

    this.redrawAllStrokes();
    this.attachEventListeners();
  }

  redrawAllStrokes() {
    const canvas = this.container.querySelector('#draw-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = this.state?.canvasBg || '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (const stroke of this.localStrokes) {
      this.drawSingleStroke(stroke, canvas, ctx);
    }
  }

  drawSingleStroke(stroke, canvasEl = null, ctxEl = null) {
    const canvas = canvasEl || this.container.querySelector('#draw-canvas');
    if (!canvas || !stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
    const ctx = ctxEl || canvas.getContext('2d');

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke.isEraser ? (this.state?.canvasBg || '#ffffff') : (stroke.color || '#111827');
    ctx.lineWidth = stroke.size || 6;

    const pts = stroke.points;
    ctx.beginPath();
    if (pts.length === 1) {
      const x = pts[0].x * canvas.width;
      const y = pts[0].y * canvas.height;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.arc(x, y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(pts[0].x * canvas.width, pts[0].y * canvas.height);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x * canvas.width, pts[i].y * canvas.height);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  getNormalizedPoint(canvas, e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / Math.max(1, rect.width);
    const y = (e.clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(1, Number(x.toFixed(4)))),
      y: Math.max(0, Math.min(1, Number(y.toFixed(4))))
    };
  }

  emitStrokeChunk(points) {
    if (!points || points.length === 0) return;
    const stroke = {
      color: this.brushColor,
      size: this.isEraser ? Math.max(16, this.brushSize * 2) : this.brushSize,
      isEraser: this.isEraser,
      points: [...points]
    };
    this.localStrokes.push(stroke);
    socket.emit(SOCKET_EVENTS.DRAW_STROKE, { roomId: this.roomId, stroke });
  }

  attachEventListeners() {
    // Word choice buttons
    this.container.querySelectorAll('.draw-word-choice-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const word = btn.getAttribute('data-word');
        sfx.click();
        socket.sendGameAction({ type: 'CHOOSE_WORD', word }, this.roomId);
      });
    });

    // Drawer tools & canvas pointer events
    if (!this.state?.isDrawer || this.state?.phase !== 'DRAWING') return;

    const syncToolbarActive = () => {
      this.container.querySelectorAll('.draw-color-swatch').forEach(b => {
        b.classList.toggle('active', !this.isEraser && b.getAttribute('data-color') === this.brushColor);
      });
      this.container.querySelectorAll('.draw-size-btn').forEach(b => {
        b.classList.toggle('btn-primary', parseInt(b.getAttribute('data-size'), 10) === this.brushSize);
        b.classList.toggle('btn-outline', parseInt(b.getAttribute('data-size'), 10) !== this.brushSize);
      });
      const erBtn = this.container.querySelector('#draw-eraser-btn');
      if (erBtn) {
        erBtn.classList.toggle('btn-primary', this.isEraser);
        erBtn.classList.toggle('btn-outline', !this.isEraser);
      }
    };

    this.container.querySelectorAll('.draw-color-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        this.brushColor = btn.getAttribute('data-color');
        this.isEraser = false;
        sfx.click();
        syncToolbarActive();
      });
    });

    this.container.querySelectorAll('.draw-size-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.brushSize = parseInt(btn.getAttribute('data-size'), 10) || 7;
        sfx.click();
        syncToolbarActive();
      });
    });

    this.container.querySelector('#draw-eraser-btn')?.addEventListener('click', () => {
      this.isEraser = !this.isEraser;
      sfx.click();
      syncToolbarActive();
    });

    this.container.querySelector('#draw-undo-btn')?.addEventListener('click', () => {
      sfx.click();
      socket.sendGameAction({ type: 'UNDO_STROKE' }, this.roomId);
    });

    this.container.querySelector('#draw-clear-btn')?.addEventListener('click', () => {
      sfx.click();
      socket.sendGameAction({ type: 'CLEAR_CANVAS' }, this.roomId);
    });

    const canvas = this.container.querySelector('#draw-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const startDraw = (e) => {
      e.preventDefault();
      canvas.setPointerCapture?.(e.pointerId);
      this.isDrawing = true;
      const pt = this.getNormalizedPoint(canvas, e);
      this.currentPoints = [pt];
      this.drawSingleStroke({
        color: this.brushColor,
        size: this.isEraser ? Math.max(16, this.brushSize * 2) : this.brushSize,
        isEraser: this.isEraser,
        points: [pt]
      }, canvas, ctx);
    };

    const moveDraw = (e) => {
      if (!this.isDrawing) return;
      e.preventDefault();
      const pt = this.getNormalizedPoint(canvas, e);
      const prev = this.currentPoints[this.currentPoints.length - 1];
      // Distance thinning: skip sub-pixel micro-jitter (< 0.45% canvas width) to cut socket traffic ~60%
      if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.0045) return;
      this.currentPoints.push(pt);
      if (prev) {
        this.drawSingleStroke({
          color: this.brushColor,
          size: this.isEraser ? Math.max(16, this.brushSize * 2) : this.brushSize,
          isEraser: this.isEraser,
          points: [prev, pt]
        }, canvas, ctx);
      }
      // Stream chunks live so guessers see lines appear smoothly while drawing
      if (this.currentPoints.length >= 24) {
        const lastPt = this.currentPoints[this.currentPoints.length - 1];
        this.emitStrokeChunk(this.currentPoints);
        this.currentPoints = [lastPt];
      }
    };

    const endDraw = () => {
      if (!this.isDrawing) return;
      this.isDrawing = false;
      if (this.currentPoints.length > 0) {
        this.emitStrokeChunk(this.currentPoints);
      }
      this.currentPoints = [];
    };

    canvas.addEventListener('pointerdown', startDraw);
    canvas.addEventListener('pointermove', moveDraw);
    canvas.addEventListener('pointerup', endDraw);
    canvas.addEventListener('pointercancel', endDraw);
    canvas.addEventListener('pointerleave', endDraw);
  }
}

export default DrawClient;
