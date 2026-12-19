/**
 * Server-Authoritative Draw & Guess (Gartic / Skribbl.io) Engine
 * Phases: CHOOSING_WORD -> DRAWING -> TURN_END -> (next drawer / next round) -> MATCH_END
 */

import crypto from 'node:crypto';
import { GAME_STATUS, ERROR_CODES, GameActionError } from '../../shared/constants.js';
import {
  pickRandomWords,
  normalizeGuessText,
  levenshteinDistance,
  maskSecretWord
} from '../../shared/draw-words.js';

export const DRAW_PHASES = {
  CHOOSING_WORD: 'CHOOSING_WORD',
  DRAWING: 'DRAWING',
  TURN_END: 'TURN_END'
};

const GUESS_RANK_POINTS = [400, 300, 220, 160, 120, 100, 90, 80, 70];
const DRAWER_POINTS_PER_GUESS = 80;

export class DrawGame {
  constructor({ room, players, rules = {} }) {
    this.gameId = crypto.randomUUID();
    this.roomId = room.id;
    this.gameType = 'draw';
    this.room = room;
    this.rules = {
      rounds: rules.rounds || 3,
      drawTime: rules.drawTime || 80,
      chooseTime: rules.chooseTime || 15
    };

    this.players = players.map((p, idx) => ({
      id: p.id,
      username: p.username,
      avatar: p.avatar,
      seat: p.seat ?? idx,
      isBot: Boolean(p.isBot),
      score: 0,
      hasGuessed: false,
      turnScore: 0
    }));

    this.status = GAME_STATUS.PLAYING;
    this.phase = DRAW_PHASES.CHOOSING_WORD;
    this.currentRound = 1;
    this.totalRounds = this.rules.rounds;
    this.drawerIndex = 0;

    this.usedWords = new Set();
    this.wordChoices = [];
    this.secretWord = null;
    this.revealedWord = null;
    this.correctGuessOrder = []; // playerIds who guessed correctly this turn
    this.strokes = []; // Array of { color, size, isEraser, points: [{x,y}] }
    this.canvasBg = '#ffffff';

    this.scores = {};
    this.players.forEach(p => { this.scores[p.id] = 0; });

    this.winner = null;
    this.winnerId = null;
    this.loser = null;
    this.loserId = null;
    this.draw = false;
    this.reason = null;
    this.finishReason = null;
    this.startedAt = Date.now();
    this.endedAt = null;
    this.finishedAt = null;

    this.phaseTimer = null;
    this.turnStartedAt = Date.now();
    this.turnDeadline = 0;
    this.turnNumber = 1;
    this.version = 1;
  }

  start() {
    this.startDrawerTurn();
  }

  clearPhaseTimer() {
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
  }

  getCurrentDrawer() {
    return this.players[this.drawerIndex] || this.players[0] || null;
  }

  startDrawerTurn() {
    this.clearPhaseTimer();
    if (this.status !== GAME_STATUS.PLAYING) return;

    this.phase = DRAW_PHASES.CHOOSING_WORD;
    this.secretWord = null;
    this.revealedWord = null;
    this.correctGuessOrder = [];
    this.strokes = [];
    this.canvasBg = '#ffffff';
    this.players.forEach(p => {
      p.hasGuessed = false;
      p.turnScore = 0;
    });

    this.wordChoices = pickRandomWords(3, this.usedWords);
    this.turnNumber++;
    this.turnStartedAt = Date.now();
    const chooseMs = (this.rules.chooseTime || 15) * 1000;
    this.turnDeadline = this.turnStartedAt + chooseMs;

    const expectedTurn = this.turnNumber;
    this.phaseTimer = setTimeout(() => {
      if (this.status !== GAME_STATUS.PLAYING || this.phase !== DRAW_PHASES.CHOOSING_WORD || this.turnNumber !== expectedTurn) {
        return;
      }
      const autoWord = this.wordChoices[Math.floor(Math.random() * this.wordChoices.length)] || this.wordChoices[0];
      this.beginDrawingWithWord(autoWord);
      this.notifyRoom();
    }, chooseMs);
  }

  beginDrawingWithWord(word) {
    this.clearPhaseTimer();
    this.secretWord = word;
    this.usedWords.add(word);
    this.wordChoices = [];
    this.phase = DRAW_PHASES.DRAWING;
    this.strokes = [];
    this.canvasBg = '#ffffff';
    this.turnNumber++;
    this.turnStartedAt = Date.now();
    const drawMs = (this.rules.drawTime || 80) * 1000;
    this.turnDeadline = this.turnStartedAt + drawMs;
    this.version++;

    const expectedTurn = this.turnNumber;
    this.phaseTimer = setTimeout(() => {
      if (this.status !== GAME_STATUS.PLAYING || this.phase !== DRAW_PHASES.DRAWING || this.turnNumber !== expectedTurn) {
        return;
      }
      this.endDrawingTurn('TIME_UP');
      this.notifyRoom();
    }, drawMs);
  }

  endDrawingTurn(reason = 'TIME_UP') {
    this.clearPhaseTimer();
    if (this.status !== GAME_STATUS.PLAYING) return;

    this.phase = DRAW_PHASES.TURN_END;
    this.revealedWord = this.secretWord;
    this.turnNumber++;
    this.turnStartedAt = Date.now();
    const revealMs = 4000;
    this.turnDeadline = this.turnStartedAt + revealMs;
    this.version++;

    const expectedTurn = this.turnNumber;
    this.phaseTimer = setTimeout(() => {
      if (this.status !== GAME_STATUS.PLAYING || this.phase !== DRAW_PHASES.TURN_END || this.turnNumber !== expectedTurn) {
        return;
      }
      this.advanceToNextDrawer();
      this.notifyRoom();
    }, revealMs);
  }

  advanceToNextDrawer() {
    this.drawerIndex++;
    if (this.drawerIndex >= this.players.length) {
      this.drawerIndex = 0;
      this.currentRound++;
    }

    if (this.currentRound > this.totalRounds) {
      this.finishMatch();
      return;
    }

    this.startDrawerTurn();
    this.version++;
  }

  finishMatch() {
    this.clearPhaseTimer();
    this.status = GAME_STATUS.MATCH_END;
    this.endedAt = Date.now();
    this.finishedAt = this.endedAt;
    this.reason = 'ROUNDS_COMPLETED';
    this.finishReason = 'ROUNDS_COMPLETED';

    const rankings = this.getFinalRankings();
    const top = rankings[0] || null;
    const bottom = rankings[rankings.length - 1] || null;
    this.winner = top ? top.username : null;
    this.winnerId = top ? top.id : null;
    this.loser = bottom && bottom.id !== top?.id ? bottom.username : null;
    this.loserId = bottom && bottom.id !== top?.id ? bottom.id : null;
    this.draw = false;
    this.version++;

    if (this.room && typeof this.room.onDrawMatchFinished === 'function') {
      this.room.onDrawMatchFinished(this.room);
    }
  }

  notifyRoom() {
    if (this.room && typeof this.room.notifyStateChanged === 'function') {
      this.room.notifyStateChanged();
    }
  }

  handleAction(playerId, action) {
    if (this.status === GAME_STATUS.MATCH_END || this.status === GAME_STATUS.FINISHED) {
      throw new GameActionError(ERROR_CODES.GAME_ALREADY_FINISHED, 'انتهت اللعبة بالفعل', 'Game has finished');
    }

    const drawer = this.getCurrentDrawer();
    const isDrawer = drawer && drawer.id === playerId;

    switch (action.type) {
      case 'CHOOSE_WORD': {
        if (!isDrawer || this.phase !== DRAW_PHASES.CHOOSING_WORD) {
          throw new GameActionError(ERROR_CODES.INVALID_ACTION, 'لا يمكنك اختيار كلمة الآن', 'Cannot choose word right now');
        }
        const chosen = this.wordChoices.includes(action.word) ? action.word : this.wordChoices[0];
        if (!chosen) throw new GameActionError(ERROR_CODES.INVALID_ACTION, 'لا توجد كلمات متاحة', 'No words available');
        this.beginDrawingWithWord(chosen);
        return { success: true, event: 'WORD_CHOSEN' };
      }

      case 'DRAW_STROKE': {
        if (!isDrawer || this.phase !== DRAW_PHASES.DRAWING) {
          return { success: false };
        }
        const stroke = this.sanitizeStroke(action.stroke);
        if (stroke) {
          if (this.strokes.length < 1500) {
            this.strokes.push(stroke);
          }
          this.version++;
          return { success: true, event: 'STROKE_ADDED', stroke };
        }
        return { success: false };
      }

      case 'UNDO_STROKE': {
        if (!isDrawer || this.phase !== DRAW_PHASES.DRAWING) {
          throw new GameActionError(ERROR_CODES.NOT_YOUR_TURN, 'الرسام فقط يمكنه التراجع', 'Only the drawer can undo');
        }
        if (this.strokes.length > 0) {
          this.strokes.pop();
          this.version++;
        }
        return { success: true, event: 'STROKE_UNDONE' };
      }

      case 'CLEAR_CANVAS': {
        if (!isDrawer || this.phase !== DRAW_PHASES.DRAWING) {
          throw new GameActionError(ERROR_CODES.NOT_YOUR_TURN, 'الرسام فقط يمكنه مسح اللوحة', 'Only the drawer can clear');
        }
        this.strokes = [];
        this.canvasBg = '#ffffff';
        this.version++;
        return { success: true, event: 'CANVAS_CLEARED' };
      }

      case 'FILL_CANVAS': {
        if (!isDrawer || this.phase !== DRAW_PHASES.DRAWING) {
          return { success: false };
        }
        const color = typeof action.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(action.color) ? action.color : '#ffffff';
        this.canvasBg = color;
        this.strokes = [];
        this.version++;
        return { success: true, event: 'CANVAS_FILLED', color };
      }

      case 'GUESS_WORD': {
        return this.evaluateGuess(playerId, action.guess);
      }

      default:
        throw new GameActionError(ERROR_CODES.INVALID_ACTION, `حركة غير معروفة: ${action.type}`, `Unknown draw action: ${action.type}`);
    }
  }

  sanitizeStroke(stroke) {
    if (!stroke || typeof stroke !== 'object' || !Array.isArray(stroke.points) || stroke.points.length === 0) {
      return null;
    }
    const color = typeof stroke.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(stroke.color) ? stroke.color : '#111827';
    const size = Math.max(1, Math.min(48, Number(stroke.size) || 4));
    const isEraser = Boolean(stroke.isEraser);
    const points = stroke.points.slice(0, 300).map(pt => ({
      x: Math.max(0, Math.min(1, Number(pt.x) || 0)),
      y: Math.max(0, Math.min(1, Number(pt.y) || 0))
    }));
    return { color, size, isEraser, points };
  }

  /**
   * Evaluate a chat message / guess during DRAWING phase.
   */
  evaluateGuess(playerId, rawText) {
    if (this.status !== GAME_STATUS.PLAYING || this.phase !== DRAW_PHASES.DRAWING || !this.secretWord) {
      return { status: 'NOT_DRAWING' };
    }

    const player = this.players.find(p => p.id === playerId);
    if (!player) {
      // Spectators cannot guess or leak the secret word
      const normSpec = normalizeGuessText(rawText);
      const normSecret = normalizeGuessText(this.secretWord);
      if (normSpec && normSecret && normSpec.includes(normSecret)) {
        return { status: 'SPECTATOR_BLOCKED' };
      }
      return { status: 'MISS' };
    }

    const drawer = this.getCurrentDrawer();
    const normGuess = normalizeGuessText(rawText);
    const normSecret = normalizeGuessText(this.secretWord);

    if (!normGuess) return { status: 'MISS' };

    // Prevent drawer from leaking the secret word in chat
    if (drawer && drawer.id === playerId) {
      if (normGuess === normSecret || normGuess.includes(normSecret)) {
        return { status: 'DRAWER_LEAK' };
      }
      return { status: 'MISS' };
    }

    // Already guessed players cannot leak the word in chat
    if (player.hasGuessed) {
      if (normGuess === normSecret || normGuess.includes(normSecret)) {
        return { status: 'ALREADY_GUESSED' };
      }
      return { status: 'MISS' };
    }

    // Exact match!
    if (normGuess === normSecret) {
      const orderIdx = this.correctGuessOrder.length;
      const basePoints = GUESS_RANK_POINTS[orderIdx] ?? 70;
      const drawDurationMs = Math.max(1000, (this.rules.drawTime || 80) * 1000);
      const remainingRatio = Math.max(0, Math.min(1, (this.turnDeadline - Date.now()) / drawDurationMs));
      const speedBonus = Math.round(remainingRatio * 50);
      const pointsAwarded = basePoints + speedBonus;

      player.hasGuessed = true;
      player.turnScore = pointsAwarded;
      player.score += pointsAwarded;
      this.scores[player.id] = player.score;
      this.correctGuessOrder.push(player.id);

      // Drawer gets points for every successful guesser
      let drawerPoints = 0;
      if (drawer) {
        drawerPoints = DRAWER_POINTS_PER_GUESS;
        drawer.turnScore += drawerPoints;
        drawer.score += drawerPoints;
        this.scores[drawer.id] = drawer.score;
      }

      this.version++;

      // Check if ALL non-drawer players have guessed correctly
      const nonDrawers = this.players.filter(p => !drawer || p.id !== drawer.id);
      const allGuessed = nonDrawers.length > 0 && nonDrawers.every(p => p.hasGuessed);
      if (allGuessed) {
        this.endDrawingTurn('ALL_GUESSED');
      }

      return {
        status: 'CORRECT',
        username: player.username,
        pointsAwarded,
        drawerPoints,
        allGuessed
      };
    }

    // Close guess check (1 character edit distance for words >= 3 chars)
    if (normSecret.length >= 3 && levenshteinDistance(normGuess, normSecret) === 1) {
      return { status: 'CLOSE', username: player.username };
    }

    return { status: 'MISS' };
  }

  getFinalRankings() {
    const sorted = [...this.players].sort((a, b) => (b.score - a.score) || (a.seat - b.seat));
    return sorted.map((p, idx) => ({
      id: p.id,
      username: p.username,
      avatar: p.avatar,
      score: p.score,
      rank: idx + 1
    }));
  }

  getPublicState() {
    const drawer = this.getCurrentDrawer();
    return {
      gameId: this.gameId,
      roomId: this.roomId,
      gameType: 'draw',
      version: this.version,
      status: this.status,
      phase: this.phase,
      currentRound: this.currentRound,
      totalRounds: this.totalRounds,
      drawerId: drawer ? drawer.id : null,
      drawerUsername: drawer ? drawer.username : '',
      currentTurn: drawer ? drawer.id : null,
      currentTurnPlayerId: drawer ? drawer.id : null,
      maskedWord: this.secretWord ? maskSecretWord(this.secretWord) : '',
      wordLength: this.secretWord ? this.secretWord.replace(/\s+/g, '').length : 0,
      revealedWord: (this.phase === DRAW_PHASES.TURN_END || this.status === GAME_STATUS.MATCH_END) ? this.revealedWord : null,
      strokes: this.strokes,
      canvasBg: this.canvasBg,
      correctGuessCount: this.correctGuessOrder.length,
      scores: this.scores,
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason,
      finalRankings: this.getFinalRankings(),
      awardedPoints: this.awardedPoints || null,
      rules: this.rules,
      serverTime: Date.now(),
      turnStartedAt: this.turnStartedAt,
      turnDeadline: this.turnDeadline,
      turnNumber: this.turnNumber,
      players: this.players.map(p => ({
        id: p.id,
        username: p.username,
        avatar: p.avatar,
        seat: p.seat,
        isBot: p.isBot,
        score: p.score,
        turnScore: p.turnScore,
        hasGuessed: p.hasGuessed,
        isDrawer: Boolean(drawer && p.id === drawer.id)
      }))
    };
  }

  getStateForPlayer(playerId) {
    const pub = this.getPublicState();
    const drawer = this.getCurrentDrawer();
    const isDrawer = Boolean(drawer && drawer.id === playerId);
    const me = this.players.find(p => p.id === playerId);

    return {
      ...pub,
      myPlayerId: playerId,
      isDrawer,
      hasGuessed: Boolean(me && me.hasGuessed),
      // Private drawer-only secrets:
      secretWord: isDrawer ? this.secretWord : null,
      wordChoices: (isDrawer && this.phase === DRAW_PHASES.CHOOSING_WORD) ? this.wordChoices : []
    };
  }

  handlePlayerLeft(playerId) {
    const idx = this.players.findIndex(p => p.id === playerId);
    if (idx === -1) return;
    const wasDrawer = idx === this.drawerIndex;
    this.players.splice(idx, 1);

    if (this.players.length < 2 && this.status === GAME_STATUS.PLAYING) {
      this.finishMatch();
      return;
    }

    if (idx < this.drawerIndex) {
      this.drawerIndex = Math.max(0, this.drawerIndex - 1);
    } else if (wasDrawer) {
      this.drawerIndex = this.drawerIndex % this.players.length;
      this.startDrawerTurn();
    }
    this.version++;
  }
}

export default DrawGame;
