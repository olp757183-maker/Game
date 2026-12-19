/**
 * Battleship 3D (معركة السفن) — Server-Authoritative Game Engine
 * 1v1 Naval Strategy on 10x10 Grids with strict anti-cheat state filtering,
 * turn timer, optional extra-turn-on-hit rule, and full spectator safety.
 */

import crypto from 'node:crypto';
import { GAME_STATUS, ERROR_CODES, GameActionError } from '../../shared/constants.js';

export const BATTLESHIP_FLEET = [
  { id: 'carrier',    nameAr: 'حاملة طائرات', nameEn: 'Carrier',    size: 5 },
  { id: 'battleship', nameAr: 'بارجة حربية',  nameEn: 'Battleship', size: 4 },
  { id: 'cruiser',    nameAr: 'طراد بحري',    nameEn: 'Cruiser',    size: 3 },
  { id: 'submarine',  nameAr: 'غواصة',        nameEn: 'Submarine',  size: 3 },
  { id: 'destroyer',  nameAr: 'مدمرة',        nameEn: 'Destroyer',  size: 2 }
];

export const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
export const BOARD_SIZE = 10;

export function createEmptyBoard() {
  return Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));
}

export function canPlaceShip(board, row, col, size, horizontal) {
  if (!Number.isInteger(row) || !Number.isInteger(col)) return false;
  for (let i = 0; i < size; i++) {
    const r = horizontal ? row : row + i;
    const c = horizontal ? col + i : col;
    if (r < 0 || r >= BOARD_SIZE || c < 0 || c >= BOARD_SIZE) return false;
    if (board[r][c] !== null) return false;
  }
  return true;
}

export function generateRandomFleet() {
  const board = createEmptyBoard();
  const ships = [];
  for (const def of BATTLESHIP_FLEET) {
    let placed = false;
    for (let tries = 0; tries < 500 && !placed; tries++) {
      const horizontal = Math.random() > 0.5;
      const row = Math.floor(Math.random() * BOARD_SIZE);
      const col = Math.floor(Math.random() * BOARD_SIZE);
      if (canPlaceShip(board, row, col, def.size, horizontal)) {
        for (let i = 0; i < def.size; i++) {
          const r = horizontal ? row : row + i;
          const c = horizontal ? col + i : col;
          board[r][c] = { shipId: def.id, hit: false };
        }
        ships.push({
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
        placed = true;
      }
    }
    if (!placed) {
      // Deterministic fallback scan
      outer: for (let r = 0; r < BOARD_SIZE; r++) {
        for (let c = 0; c < BOARD_SIZE; c++) {
          for (const horizontal of [true, false]) {
            if (canPlaceShip(board, r, c, def.size, horizontal)) {
              for (let i = 0; i < def.size; i++) {
                const rr = horizontal ? r : r + i;
                const cc = horizontal ? c + i : c;
                board[rr][cc] = { shipId: def.id, hit: false };
              }
              ships.push({
                id: def.id,
                nameAr: def.nameAr,
                nameEn: def.nameEn,
                size: def.size,
                row: r,
                col: c,
                horizontal,
                hits: 0,
                sunk: false
              });
              placed = true;
              break outer;
            }
          }
        }
      }
    }
  }
  return { board, ships };
}

export class BattleshipGame {
  constructor({ room, players, rules }) {
    this.gameId = crypto.randomUUID();
    this.roomId = room.id;
    this.room = room;
    this.gameType = 'battleship';
    this.rules = {
      extraTurnOnHit: false,
      turnTimer: 45,
      ...(rules || {})
    };

    this.players = players.slice(0, 2).map((p, idx) => ({
      id: p.id,
      username: p.username,
      avatar: p.avatar,
      seat: idx,
      isBot: Boolean(p.isBot),
      ready: false,
      shotsFired: 0,
      shotsHit: 0,
      shipsSunkCount: 0,
      score: 0
    }));

    this.boards = {};
    this.ships = {};
    this.hits = {};
    this.misses = {};
    for (const p of this.players) {
      this.boards[p.id] = createEmptyBoard();
      this.ships[p.id] = [];
      this.hits[p.id] = [];
      this.misses[p.id] = [];
    }

    this.status = GAME_STATUS.PLAYING;
    this.phase = 'SETUP'; // 'SETUP' | 'PLAYING' | 'FINISHED'
    this.currentTurnIndex = 0;
    this.shotCounter = 0;
    this.lastShot = null;
    this.shotHistory = [];

    this.winner = null;
    this.winnerId = null;
    this.loser = null;
    this.loserId = null;
    this.draw = false;
    this.reason = null;
    this.finishReason = null;
    this.scores = {};
    for (const p of this.players) {
      this.scores[p.username] = 0;
    }
    this.finalRankings = null;
    this.awardedPoints = {};

    this.startedAt = Date.now();
    this.endedAt = null;
    this.finishedAt = null;
    this.turnDeadline = null;
    this.phaseTimer = null;
    this.version = 1;
  }

  start() {
    this.startedAt = Date.now();
    this.phase = 'SETUP';
    this.status = GAME_STATUS.PLAYING;

    // Bots automatically deploy their fleet secretly and mark ready immediately
    for (const p of this.players) {
      if (p.isBot) {
        const { board, ships } = generateRandomFleet();
        this.boards[p.id] = board;
        this.ships[p.id] = ships;
        p.ready = true;
      }
    }

    if (this.players.length === 2 && this.players.every(p => p.ready)) {
      this.beginBattlePhase();
    }
  }

  beginBattlePhase() {
    this.phase = 'PLAYING';
    this.currentTurnIndex = 0;
    this.scheduleTurnTimer();
  }

  clearPhaseTimer() {
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
    this.turnDeadline = null;
  }

  clearTurnTimer() {
    this.clearPhaseTimer();
  }

  scheduleTurnTimer() {
    this.clearPhaseTimer();
    if (this.status !== GAME_STATUS.PLAYING || this.phase !== 'PLAYING') return;
    const secs = Number(this.rules.turnTimer) || 0;
    if (secs <= 0) return;

    this.turnDeadline = Date.now() + secs * 1000;
    const turnPlayer = this.getCurrentPlayer();
    const expectedTurnPlayerId = turnPlayer ? turnPlayer.id : null;
    const expectedShotCount = this.shotCounter;

    this.phaseTimer = setTimeout(() => {
      this.phaseTimer = null;
      if (this.status !== GAME_STATUS.PLAYING || this.phase !== 'PLAYING') return;
      const cur = this.getCurrentPlayer();
      if (!cur || cur.id !== expectedTurnPlayerId || this.shotCounter !== expectedShotCount) return;

      try {
        const target = this.getOpponent(cur.id);
        if (!target) return;
        const untargeted = this.getUntargetedCells(target.id);
        if (untargeted.length === 0) return;
        const pick = untargeted[Math.floor(Math.random() * untargeted.length)];
        this.handleAction(cur.id, { type: 'FIRE', row: pick.row, col: pick.col, isAutoTimeout: true });

        if (this.status === GAME_STATUS.MATCH_END || this.status === GAME_STATUS.FINISHED) {
          if (typeof this.room?.onMatchFinished === 'function') {
            this.room.onMatchFinished(this.room);
          } else {
            this.room?.notifyStateChanged?.();
          }
        } else {
          this.room?.notifyStateChanged?.();
        }
      } catch (err) {
        console.warn('[BATTLESHIP TIMER ERROR]', err.message);
      }
    }, secs * 1000);
  }

  getCurrentPlayer() {
    return this.players[this.currentTurnIndex] || null;
  }

  getOpponent(playerId) {
    return this.players.find(p => p.id !== playerId) || null;
  }

  getUntargetedCells(targetPlayerId) {
    const board = this.boards[targetPlayerId];
    const missSet = new Set((this.misses[targetPlayerId] || []).map(m => `${m.row},${m.col}`));
    const avail = [];
    if (!board) return avail;
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (board[r][c]?.hit) continue;
        if (missSet.has(`${r},${c}`)) continue;
        avail.push({ row: r, col: c });
      }
    }
    return avail;
  }

  createSnapshot() {
    const cloneBoards = {};
    const cloneShips = {};
    const cloneHits = {};
    const cloneMisses = {};
    for (const p of this.players) {
      cloneBoards[p.id] = this.boards[p.id].map(row => row.map(c => (c ? { ...c } : null)));
      cloneShips[p.id] = this.ships[p.id].map(s => ({ ...s }));
      cloneHits[p.id] = this.hits[p.id].map(h => ({ ...h }));
      cloneMisses[p.id] = this.misses[p.id].map(m => ({ ...m }));
    }
    return {
      players: this.players.map(p => ({ ...p })),
      boards: cloneBoards,
      ships: cloneShips,
      hits: cloneHits,
      misses: cloneMisses,
      status: this.status,
      phase: this.phase,
      currentTurnIndex: this.currentTurnIndex,
      shotCounter: this.shotCounter,
      lastShot: this.lastShot ? { ...this.lastShot } : null,
      shotHistory: this.shotHistory.map(s => ({ ...s })),
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason,
      scores: { ...this.scores },
      endedAt: this.endedAt,
      finishedAt: this.finishedAt,
      version: this.version
    };
  }

  restoreSnapshot(snap) {
    if (!snap) return;
    this.players = snap.players.map(p => ({ ...p }));
    this.boards = snap.boards;
    this.ships = snap.ships;
    this.hits = snap.hits;
    this.misses = snap.misses;
    this.status = snap.status;
    this.phase = snap.phase;
    this.currentTurnIndex = snap.currentTurnIndex;
    this.shotCounter = snap.shotCounter;
    this.lastShot = snap.lastShot;
    this.shotHistory = snap.shotHistory;
    this.winner = snap.winner;
    this.winnerId = snap.winnerId;
    this.loser = snap.loser;
    this.loserId = snap.loserId;
    this.draw = snap.draw;
    this.reason = snap.reason;
    this.finishReason = snap.finishReason;
    this.scores = { ...snap.scores };
    this.endedAt = snap.endedAt;
    this.finishedAt = snap.finishedAt;
    this.version = snap.version;
  }

  handleAction(playerId, action) {
    if (this.status !== GAME_STATUS.PLAYING) {
      throw new GameActionError(ERROR_CODES.GAME_ALREADY_FINISHED, 'Game already finished', 'المباراة منتهية بالفعل');
    }

    const player = this.players.find(p => p.id === playerId);
    if (!player) {
      throw new GameActionError(ERROR_CODES.PLAYER_NOT_IN_GAME, 'Player not in match', 'أنت لست لاعباً في هذه المباراة');
    }

    if (action.type === 'RESIGN') {
      const opp = this.getOpponent(playerId);
      if (opp) {
        this.endMatch(opp, player, 'RESIGN');
      }
      return { ok: true };
    }

    if (action.type === 'PLACE_FLEET') {
      if (this.phase !== 'SETUP') {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Fleet setup phase is already over', 'انتهت مرحلة توزيع الأسطول بالفعل');
      }
      if (player.ready) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Fleet already locked in', 'تم تثبيت أسطولك مسبقاً');
      }

      const submitted = action.ships;
      if (!Array.isArray(submitted) || submitted.length !== BATTLESHIP_FLEET.length) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'All 5 ships must be placed', 'يجب وضع جميع السفن الخمس على الشبكة');
      }

      const newBoard = createEmptyBoard();
      const newShips = [];
      const seenIds = new Set();

      for (const def of BATTLESHIP_FLEET) {
        const entry = submitted.find(s => s && s.id === def.id);
        if (!entry || seenIds.has(def.id)) {
          throw new GameActionError(ERROR_CODES.INVALID_MOVE, `Missing ship: ${def.nameEn}`, `السفينة مفقودة: ${def.nameAr}`);
        }
        seenIds.add(def.id);

        const row = Number(entry.row);
        const col = Number(entry.col);
        const horizontal = Boolean(entry.horizontal);

        if (!canPlaceShip(newBoard, row, col, def.size, horizontal)) {
          throw new GameActionError(ERROR_CODES.INVALID_MOVE, `Invalid placement for ${def.nameEn}`, `موقع غير صالح للسفينة: ${def.nameAr}`);
        }

        for (let i = 0; i < def.size; i++) {
          const r = horizontal ? row : row + i;
          const c = horizontal ? col + i : col;
          newBoard[r][c] = { shipId: def.id, hit: false };
        }

        newShips.push({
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

      this.boards[playerId] = newBoard;
      this.ships[playerId] = newShips;
      player.ready = true;

      if (this.players.every(p => p.ready)) {
        this.beginBattlePhase();
      }
      return { ok: true, phase: this.phase };
    }

    if (action.type === 'FIRE') {
      if (this.phase !== 'PLAYING') {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Wait for both players to finish placing ships', 'انتظر حتى ينهي كلا اللاعبين توزيع أسطولهما');
      }

      const cur = this.getCurrentPlayer();
      if (!cur || cur.id !== playerId) {
        throw new GameActionError(ERROR_CODES.NOT_YOUR_TURN, 'It is not your turn', 'ليس دورك الآن');
      }

      const row = Number(action.row);
      const col = Number(action.col);
      if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Invalid grid coordinates', 'إحداثيات غير صالحة');
      }

      const target = this.getOpponent(playerId);
      if (!target) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Opponent not found', 'الخصم غير موجود');
      }

      const targetBoard = this.boards[target.id];
      const cell = targetBoard[row][col];
      const alreadyMissed = this.misses[target.id].some(m => m.row === row && m.col === col);
      if ((cell && cell.hit) || alreadyMissed) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'You already fired at this cell', 'لقد أطلقت النار على هذا المربع مسبقاً');
      }

      player.shotsFired++;
      this.shotCounter++;
      const coord = `${COL_LETTERS[col]}${row + 1}`;
      let shotRecord;

      if (cell) {
        cell.hit = true;
        this.hits[target.id].push({ row, col });
        player.shotsHit++;
        player.score += 10;

        const ship = this.ships[target.id].find(s => s.id === cell.shipId);
        ship.hits++;
        let result = 'HIT';
        if (ship.hits >= ship.size) {
          ship.sunk = true;
          result = 'SUNK';
          player.shipsSunkCount++;
          player.score += 50;
        }
        this.scores[player.username] = player.score;

        shotRecord = {
          id: this.shotCounter,
          shooterId: player.id,
          shooterName: player.username,
          targetId: target.id,
          row,
          col,
          coord,
          result,
          shipId: result === 'SUNK' ? ship.id : null,
          shipNameAr: result === 'SUNK' ? ship.nameAr : null,
          shipNameEn: result === 'SUNK' ? ship.nameEn : null,
          timestamp: Date.now()
        };
        this.lastShot = shotRecord;
        this.shotHistory.unshift(shotRecord);
        if (this.shotHistory.length > 30) this.shotHistory.length = 30;

        // Check Win Condition: all enemy ships sunk
        if (this.ships[target.id].every(s => s.sunk)) {
          this.endMatch(player, target, 'FLEET_DESTROYED');
          return { ok: true, shot: shotRecord, matchEnded: true };
        }

        // Advance turn unless extraTurnOnHit is enabled
        if (!this.rules.extraTurnOnHit) {
          this.currentTurnIndex = 1 - this.currentTurnIndex;
        }
        this.scheduleTurnTimer();
        return { ok: true, shot: shotRecord };
      } else {
        this.misses[target.id].push({ row, col });
        shotRecord = {
          id: this.shotCounter,
          shooterId: player.id,
          shooterName: player.username,
          targetId: target.id,
          row,
          col,
          coord,
          result: 'MISS',
          shipId: null,
          shipNameAr: null,
          shipNameEn: null,
          timestamp: Date.now()
        };
        this.lastShot = shotRecord;
        this.shotHistory.unshift(shotRecord);
        if (this.shotHistory.length > 30) this.shotHistory.length = 30;

        this.currentTurnIndex = 1 - this.currentTurnIndex;
        this.scheduleTurnTimer();
        return { ok: true, shot: shotRecord };
      }
    }

    throw new GameActionError(ERROR_CODES.INVALID_ACTION, `Unsupported action: ${action.type}`, 'حركة غير مدعومة');
  }

  endMatch(winnerObj, loserObj, reason = 'FLEET_DESTROYED') {
    this.clearPhaseTimer();
    this.phase = 'FINISHED';
    this.status = GAME_STATUS.MATCH_END;
    this.winner = winnerObj.username;
    this.winnerId = winnerObj.id;
    this.loser = loserObj.username;
    this.loserId = loserObj.id;
    this.draw = false;
    this.reason = reason;
    this.finishReason = reason;
    this.endedAt = Date.now();
    this.finishedAt = this.endedAt;
    this.finalRankings = this.getFinalRankings();
  }

  handlePlayerLeft(playerId) {
    if (this.status !== GAME_STATUS.PLAYING) return;
    const leaver = this.players.find(p => p.id === playerId);
    const remaining = this.players.find(p => p.id !== playerId);
    if (leaver && remaining) {
      this.endMatch(remaining, leaver, 'OPPONENT_LEFT');
      if (typeof this.room?.onMatchFinished === 'function') {
        this.room.onMatchFinished(this.room);
      }
    }
  }

  getFinalRankings() {
    const rankings = [];
    if (this.winnerId) {
      const w = this.players.find(p => p.id === this.winnerId);
      const l = this.players.find(p => p.id === this.loserId) || this.players.find(p => p.id !== this.winnerId);
      if (w) {
        rankings.push({
          id: w.id,
          username: w.username,
          rank: 1,
          score: w.score,
          shipsRemaining: (this.ships[w.id] || []).filter(s => !s.sunk).length
        });
      }
      if (l) {
        rankings.push({
          id: l.id,
          username: l.username,
          rank: 2,
          score: l.score,
          shipsRemaining: (this.ships[l.id] || []).filter(s => !s.sunk).length
        });
      }
      return rankings;
    }

    return [...this.players]
      .sort((a, b) => b.score - a.score)
      .map((p, i) => ({
        id: p.id,
        username: p.username,
        rank: i + 1,
        score: p.score,
        shipsRemaining: (this.ships[p.id] || []).filter(s => !s.sunk).length
      }));
  }

  buildPlayersSummary() {
    return this.players.map(p => {
      const fleet = this.ships[p.id] || [];
      const alive = fleet.length > 0 ? fleet.filter(s => !s.sunk).length : (p.ready ? BATTLESHIP_FLEET.length : 0);
      return {
        id: p.id,
        username: p.username,
        avatar: p.avatar,
        seat: p.seat,
        isBot: p.isBot,
        ready: p.ready,
        shotsFired: p.shotsFired,
        shotsHit: p.shotsHit,
        shipsSunkCount: p.shipsSunkCount,
        shipsAlive: alive,
        score: p.score
      };
    });
  }

  getStateForPlayer(playerId) {
    const me = this.players.find(p => p.id === playerId);
    if (!me) {
      return this.getPublicState();
    }
    const enemy = this.getOpponent(playerId);
    const isEnded = this.status === GAME_STATUS.MATCH_END || this.status === GAME_STATUS.FINISHED;
    const currentP = this.phase === 'PLAYING' ? this.getCurrentPlayer() : null;

    const myFleet = this.ships[me.id] || [];
    const enemyFleet = enemy ? (this.ships[enemy.id] || []) : [];

    // Anti-cheat: only expose enemy ships that are SUNK (or all ships once match ends)
    const visibleEnemyShips = isEnded
      ? enemyFleet.map(s => ({ ...s }))
      : enemyFleet.filter(s => s.sunk).map(s => ({ ...s }));

    return {
      gameId: this.gameId,
      gameType: this.gameType,
      status: this.status,
      phase: this.phase,
      version: this.version,
      rules: this.rules,
      myPlayerId: me.id,
      enemyPlayerId: enemy ? enemy.id : null,
      isSpectator: false,
      currentTurnPlayerId: currentP ? currentP.id : null,
      isMyTurn: Boolean(currentP && currentP.id === me.id),
      myReady: Boolean(me.ready),
      enemyReady: Boolean(enemy?.ready),
      myShips: myFleet.map(s => ({ ...s })),
      myHits: (this.hits[me.id] || []).map(h => ({ ...h })),
      myMisses: (this.misses[me.id] || []).map(m => ({ ...m })),
      enemyShips: visibleEnemyShips,
      enemyHits: enemy ? (this.hits[enemy.id] || []).map(h => ({ ...h })) : [],
      enemyMisses: enemy ? (this.misses[enemy.id] || []).map(m => ({ ...m })) : [],
      myAliveShips: myFleet.length > 0 ? myFleet.filter(s => !s.sunk).length : 0,
      enemyAliveShips: enemyFleet.length > 0 ? enemyFleet.filter(s => !s.sunk).length : BATTLESHIP_FLEET.length,
      players: this.buildPlayersSummary(),
      lastShot: this.lastShot ? { ...this.lastShot } : null,
      shotHistory: this.shotHistory.slice(0, 20),
      turnDeadline: this.turnDeadline,
      serverTime: Date.now(),
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason,
      scores: { ...this.scores },
      finalRankings: this.finalRankings,
      awardedPoints: this.awardedPoints
    };
  }

  getPublicState() {
    const p0 = this.players[0] || null;
    const p1 = this.players[1] || null;
    const isEnded = this.status === GAME_STATUS.MATCH_END || this.status === GAME_STATUS.FINISHED;
    const currentP = this.phase === 'PLAYING' ? this.getCurrentPlayer() : null;

    const p0Fleet = p0 ? (this.ships[p0.id] || []) : [];
    const p1Fleet = p1 ? (this.ships[p1.id] || []) : [];

    // Spectators NEVER see unsunk ships of either player until match end
    const visibleP0Ships = isEnded ? p0Fleet.map(s => ({ ...s })) : p0Fleet.filter(s => s.sunk).map(s => ({ ...s }));
    const visibleP1Ships = isEnded ? p1Fleet.map(s => ({ ...s })) : p1Fleet.filter(s => s.sunk).map(s => ({ ...s }));

    return {
      gameId: this.gameId,
      gameType: this.gameType,
      status: this.status,
      phase: this.phase,
      version: this.version,
      rules: this.rules,
      myPlayerId: p0 ? p0.id : null,
      enemyPlayerId: p1 ? p1.id : null,
      isSpectator: true,
      currentTurnPlayerId: currentP ? currentP.id : null,
      isMyTurn: false,
      myReady: Boolean(p0?.ready),
      enemyReady: Boolean(p1?.ready),
      myShips: visibleP0Ships,
      myHits: p0 ? (this.hits[p0.id] || []).map(h => ({ ...h })) : [],
      myMisses: p0 ? (this.misses[p0.id] || []).map(m => ({ ...m })) : [],
      enemyShips: visibleP1Ships,
      enemyHits: p1 ? (this.hits[p1.id] || []).map(h => ({ ...h })) : [],
      enemyMisses: p1 ? (this.misses[p1.id] || []).map(m => ({ ...m })) : [],
      myAliveShips: p0Fleet.length > 0 ? p0Fleet.filter(s => !s.sunk).length : BATTLESHIP_FLEET.length,
      enemyAliveShips: p1Fleet.length > 0 ? p1Fleet.filter(s => !s.sunk).length : BATTLESHIP_FLEET.length,
      players: this.buildPlayersSummary(),
      lastShot: this.lastShot ? { ...this.lastShot } : null,
      shotHistory: this.shotHistory.slice(0, 20),
      turnDeadline: this.turnDeadline,
      serverTime: Date.now(),
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason,
      scores: { ...this.scores },
      finalRankings: this.finalRankings,
      awardedPoints: this.awardedPoints
    };
  }
}

export default BattleshipGame;
