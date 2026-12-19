/**
 * Server-Authoritative Bot AI Manager
 * Supports Easy, Medium, and Hard difficulty levels for UNO, Chess, and Domino.
 */

import { GAME_STATUS, UNO_COLORS, UNO_VALUES } from '../../shared/constants.js';

const botTimers = new Map(); // roomId -> timeoutId

export const BOT_DIFFICULTIES = ['easy', 'medium', 'hard'];

export function createBotProfile(room, difficulty = 'medium') {
  const diff = BOT_DIFFICULTIES.includes(difficulty) ? difficulty : 'medium';
  const existingBotCount = (room.players || []).filter(p => p.isBot).length;
  const num = existingBotCount + 1;
  const diffLabels = { easy: 'سهل', medium: 'متوسط', hard: 'صعب' };
  const avatarNum = ((num + 1) % 6) + 1;

  return {
    id: `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    username: `🤖 Bot_${num} (${diffLabels[diff]})`,
    avatar: `avatar${avatarNum}`,
    isGuest: true,
    isBot: true,
    botDifficulty: diff,
    preferences: {}
  };
}

export function cancelBotTurn(roomId) {
  if (botTimers.has(roomId)) {
    clearTimeout(botTimers.get(roomId));
    botTimers.delete(roomId);
  }
}

// ==========================================
// UNO BOT AI
// ==========================================
export function chooseUnoAction(game, botPlayer, difficulty = 'medium') {
  const hand = botPlayer.hand || [];
  const playable = hand.filter(c => game.isPlayable(c));

  if (playable.length === 0) {
    if (game.hasDrawnThisTurn && !game.rules.drawUntilPlayable) {
      return { type: 'PASS_TURN' };
    }
    return { type: 'DRAW_CARD' };
  }

  const pickBestColor = (remainingHand) => {
    const counts = { red: 0, blue: 0, green: 0, yellow: 0 };
    for (const c of remainingHand) {
      if (counts[c.color] !== undefined) counts[c.color]++;
    }
    if (difficulty === 'easy') {
      const colors = [UNO_COLORS.RED, UNO_COLORS.BLUE, UNO_COLORS.GREEN, UNO_COLORS.YELLOW];
      return colors[Math.floor(Math.random() * colors.length)];
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  };

  const pickSwapTarget = () => {
    const others = game.players.filter(p => p.id !== botPlayer.id);
    if (others.length === 0) return null;
    if (difficulty === 'easy') return others[Math.floor(Math.random() * others.length)].id;
    others.sort((a, b) => a.hand.length - b.hand.length);
    return others[0].id;
  };

  // Hard: check Multi-Card Drop opportunity
  if (difficulty === 'hard' && game.rules.multiCardDrop && (game.pendingDraw || 0) === 0) {
    const numValues = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
    for (const first of playable) {
      if (!numValues.includes(String(first.value))) continue;
      const sameNum = hand.filter(c => c.value === first.value);
      if (sameNum.length >= 2) {
        const ordered = [first, ...sameNum.filter(c => c.id !== first.id)];
        const remaining = hand.filter(c => !ordered.some(o => o.id === c.id));
        const bestColor = pickBestColor(remaining);
        // Put card with bestColor at the end so it sets the new color
        const bestIdx = ordered.findIndex((c, idx) => idx > 0 && c.color === bestColor);
        if (bestIdx > 0 && bestIdx < ordered.length - 1) {
          const [chosen] = ordered.splice(bestIdx, 1);
          ordered.push(chosen);
        }
        return {
          type: 'PLAY_CARDS',
          cardIds: ordered.map(c => c.id),
          callUno: remaining.length === 1,
          swapTargetId: first.value === UNO_VALUES.SEVEN && game.rules.sevenZero ? pickSwapTarget() : null
        };
      }
    }
  }

  let chosenCard = playable[0];

  if (difficulty === 'easy') {
    chosenCard = playable[Math.floor(Math.random() * playable.length)];
  } else {
    const nonWilds = playable.filter(c => c.color !== UNO_COLORS.WILD);
    const total = game.players.length;
    const nextIdx = (game.currentTurnIndex + game.direction + total) % total;
    const nextPlayer = game.players[nextIdx];
    const nextLowCards = nextPlayer && nextPlayer.hand.length <= 2;

    if (difficulty === 'hard' && nextLowCards) {
      const attack = playable.find(c =>
        c.value === UNO_VALUES.WILD_DRAW_FOUR ||
        c.value === UNO_VALUES.DRAW_TWO ||
        c.value === UNO_VALUES.SKIP ||
        c.value === UNO_VALUES.REVERSE
      );
      if (attack) {
        chosenCard = attack;
      } else if (nonWilds.length > 0) {
        nonWilds.sort((a, b) => (b.score || 0) - (a.score || 0));
        chosenCard = nonWilds[0];
      }
    } else if (nonWilds.length > 0) {
      nonWilds.sort((a, b) => (b.score || 0) - (a.score || 0));
      chosenCard = nonWilds[0];
    } else {
      chosenCard = playable[0];
    }
  }

  const remaining = hand.filter(c => c.id !== chosenCard.id);
  return {
    type: 'PLAY_CARD',
    cardId: chosenCard.id,
    chosenColor: chosenCard.color === UNO_COLORS.WILD ? pickBestColor(remaining) : null,
    callUno: difficulty !== 'easy' && remaining.length === 1,
    swapTargetId: chosenCard.value === UNO_VALUES.SEVEN && game.rules.sevenZero ? pickSwapTarget() : null
  };
}

// ==========================================
// CHESS BOT AI (Easy / Minimax Medium / Alpha-Beta Hard)
// ==========================================
const PIECE_VALS = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
const CENTER_BONUS = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 5, 5, 5, 5, 5, 5, 0],
  [0, 5, 15, 20, 20, 15, 5, 0],
  [0, 5, 20, 30, 30, 20, 5, 0],
  [0, 5, 20, 30, 30, 20, 5, 0],
  [0, 5, 15, 20, 20, 15, 5, 0],
  [0, 5, 5, 5, 5, 5, 5, 0],
  [0, 0, 0, 0, 0, 0, 0, 0]
];

function evaluateChessBoard(board, perspectiveColor) {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      let val = PIECE_VALS[p.type] || 0;
      if (p.type !== 'k') {
        val += CENTER_BONUS[r][c];
      }
      if (p.type === 'p') {
        val += (p.color === 'w' ? (6 - r) : (r - 1)) * 10;
      }
      score += (p.color === perspectiveColor ? val : -val);
    }
  }
  return score;
}

function applyMoveOnClone(board, move) {
  const next = board.map(row => row.map(cell => (cell ? { ...cell } : null)));
  const piece = next[move.from.row][move.from.col];
  next[move.to.row][move.to.col] = piece;
  next[move.from.row][move.from.col] = null;
  if (move.isEnPassant) {
    next[move.from.row][move.to.col] = null;
  }
  if (move.isCastlingKingside) {
    next[move.to.row][5] = next[move.to.row][7];
    next[move.to.row][7] = null;
  } else if (move.isCastlingQueenside) {
    next[move.to.row][3] = next[move.to.row][0];
    next[move.to.row][0] = null;
  }
  if (piece && piece.type === 'p' && (move.to.row === 0 || move.to.row === 7)) {
    piece.type = 'q';
  }
  return next;
}

function getSafeMovesForBoard(game, board, color) {
  const res = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color) {
        const pseudos = game.getPseudoLegalMoves(board, r, c, false, null);
        for (const m of pseudos) {
          const nb = applyMoveOnClone(board, m);
          if (!game.isKingInCheck(nb, color)) {
            res.push(m);
          }
        }
      }
    }
  }
  return res;
}

function alphaBeta(game, board, depth, alpha, beta, maximizing, botColor, turnColor) {
  if (depth === 0) {
    return evaluateChessBoard(board, botColor);
  }
  const moves = getSafeMovesForBoard(game, board, turnColor);
  if (moves.length === 0) {
    if (game.isKingInCheck(board, turnColor)) {
      return maximizing ? -100000 - depth : 100000 + depth;
    }
    return 0; // Stalemate
  }

  // Order captures first for faster alpha-beta pruning
  moves.sort((a, b) => (board[b.to.row][b.to.col] ? 1 : 0) - (board[a.to.row][a.to.col] ? 1 : 0));
  const nextTurn = turnColor === 'w' ? 'b' : 'w';

  if (maximizing) {
    let best = -Infinity;
    for (const m of moves) {
      const val = alphaBeta(game, applyMoveOnClone(board, m), depth - 1, alpha, beta, false, botColor, nextTurn);
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (beta <= alpha) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of moves) {
      const val = alphaBeta(game, applyMoveOnClone(board, m), depth - 1, alpha, beta, true, botColor, nextTurn);
      if (val < best) best = val;
      if (best < beta) beta = best;
      if (beta <= alpha) break;
    }
    return best;
  }
}

export function chooseChessAction(game, botPlayer, difficulty = 'medium') {
  const color = botPlayer.color;
  const legalMoves = game.getLegalMoves(color);
  if (legalMoves.length === 0) return null;

  if (difficulty === 'easy') {
    const captures = legalMoves.filter(m => game.board[m.to.row][m.to.col]);
    const pool = (captures.length > 0 && Math.random() < 0.45) ? captures : legalMoves;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    return { type: 'MOVE', from: chosen.from, to: chosen.to, promotion: 'q' };
  }

  const depth = difficulty === 'hard' ? 2 : 1; // +1 ply from root = 3 plies for hard, 2 plies for medium
  const enemyColor = color === 'w' ? 'b' : 'w';
  let bestScore = -Infinity;
  let bestMoves = [];

  for (const m of legalMoves) {
    const nextBoard = applyMoveOnClone(game.board, m);
    const score = alphaBeta(game, nextBoard, depth, -Infinity, Infinity, false, color, enemyColor);
    if (score > bestScore) {
      bestScore = score;
      bestMoves = [m];
    } else if (score === bestScore) {
      bestMoves.push(m);
    }
  }

  const chosen = bestMoves[Math.floor(Math.random() * bestMoves.length)] || legalMoves[0];
  return { type: 'MOVE', from: chosen.from, to: chosen.to, promotion: 'q' };
}

// ==========================================
// DOMINO BOT AI
// ==========================================
export function chooseDominoAction(game, botPlayer, difficulty = 'medium') {
  const hand = botPlayer.hand || [];
  const isEmpty = game.leftEnd === null && game.rightEnd === null;

  const candidates = [];
  for (const tile of hand) {
    if (isEmpty) {
      candidates.push({ tile, side: 'right', newLeft: tile.left, newRight: tile.right });
    } else {
      if (tile.left === game.leftEnd || tile.right === game.leftEnd) {
        const newLeft = tile.right === game.leftEnd ? tile.left : tile.right;
        candidates.push({ tile, side: 'left', newLeft, newRight: game.rightEnd });
      }
      if (tile.left === game.rightEnd || tile.right === game.rightEnd) {
        const newRight = tile.left === game.rightEnd ? tile.right : tile.left;
        candidates.push({ tile, side: 'right', newLeft: game.leftEnd, newRight });
      }
    }
  }

  if (candidates.length === 0) {
    if (game.boneyard && game.boneyard.length > 0 && game.rules?.drawRule !== 'pass') {
      return { type: 'DRAW_TILE' };
    }
    return { type: 'PASS' };
  }

  if (difficulty === 'easy') {
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    return { type: 'PLAY_TILE', tileId: pick.tile.id, side: pick.side };
  }

  if (difficulty === 'medium') {
    candidates.sort((a, b) => (b.tile.left + b.tile.right) - (a.tile.left + a.tile.right));
    return { type: 'PLAY_TILE', tileId: candidates[0].tile.id, side: candidates[0].side };
  }

  // Hard: score by pip dump + future hand flexibility on open ends
  let best = candidates[0];
  let bestScore = -Infinity;
  for (const cand of candidates) {
    const pipScore = (cand.tile.left + cand.tile.right) * 2;
    const isDoubleBonus = cand.tile.left === cand.tile.right ? 4 : 0;
    const remaining = hand.filter(t => t.id !== cand.tile.id);
    let followUps = 0;
    for (const r of remaining) {
      if (r.left === cand.newLeft || r.right === cand.newLeft || r.left === cand.newRight || r.right === cand.newRight) {
        followUps++;
      }
    }
    const total = pipScore + isDoubleBonus + followUps * 3;
    if (total > bestScore) {
      bestScore = total;
      best = cand;
    }
  }
  return { type: 'PLAY_TILE', tileId: best.tile.id, side: best.side };
}

// ==========================================
// BATTLESHIP BOT AI (Easy / Hunt-Target Medium / Axis-Aligned Hard)
// ==========================================
export function chooseBattleshipAction(game, botPlayer, difficulty = 'medium') {
  if (!game || game.phase !== 'PLAYING') return null;
  const target = typeof game.getOpponent === 'function' ? game.getOpponent(botPlayer.id) : null;
  if (!target) return null;

  const untargeted = game.getUntargetedCells(target.id);
  if (untargeted.length === 0) return null;

  if (difficulty === 'easy') {
    const pick = untargeted[Math.floor(Math.random() * untargeted.length)];
    return { type: 'FIRE', row: pick.row, col: pick.col };
  }

  const availSet = new Set(untargeted.map(c => `${c.row},${c.col}`));
  const targetBoard = game.boards[target.id];
  const targetShips = game.ships[target.id] || [];
  const sunkIds = new Set(targetShips.filter(s => s.sunk).map(s => s.id));

  // Collect hits belonging to ships that are NOT yet sunk
  const activeHits = [];
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 10; c++) {
      const cell = targetBoard[r][c];
      if (cell && cell.hit && !sunkIds.has(cell.shipId)) {
        activeHits.push({ row: r, col: c });
      }
    }
  }

  // Hard: if 2+ active hits align horizontally or vertically, extend the line first
  if (difficulty === 'hard' && activeHits.length >= 2) {
    const lineCandidates = [];
    for (let i = 0; i < activeHits.length; i++) {
      for (let j = i + 1; j < activeHits.length; j++) {
        const a = activeHits[i], b = activeHits[j];
        if (a.row === b.row && Math.abs(a.col - b.col) === 1) {
          const minC = Math.min(a.col, b.col);
          const maxC = Math.max(a.col, b.col);
          if (availSet.has(`${a.row},${minC - 1}`)) lineCandidates.push({ row: a.row, col: minC - 1 });
          if (availSet.has(`${a.row},${maxC + 1}`)) lineCandidates.push({ row: a.row, col: maxC + 1 });
        } else if (a.col === b.col && Math.abs(a.row - b.row) === 1) {
          const minR = Math.min(a.row, b.row);
          const maxR = Math.max(a.row, b.row);
          if (availSet.has(`${minR - 1},${a.col}`)) lineCandidates.push({ row: minR - 1, col: a.col });
          if (availSet.has(`${maxR + 1},${a.col}`)) lineCandidates.push({ row: maxR + 1, col: a.col });
        }
      }
    }
    if (lineCandidates.length > 0) {
      const pick = lineCandidates[Math.floor(Math.random() * lineCandidates.length)];
      return { type: 'FIRE', row: pick.row, col: pick.col };
    }
  }

  // Medium & Hard: target orthogonal neighbors of any unsunk hit
  if (activeHits.length > 0) {
    const neighbors = [];
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const h of activeHits) {
      for (const [dr, dc] of dirs) {
        const nr = h.row + dr;
        const nc = h.col + dc;
        if (availSet.has(`${nr},${nc}`)) {
          neighbors.push({ row: nr, col: nc });
        }
      }
    }
    if (neighbors.length > 0) {
      const pick = neighbors[Math.floor(Math.random() * neighbors.length)];
      return { type: 'FIRE', row: pick.row, col: pick.col };
    }
  }

  // Hunt mode: checkerboard parity search (optimal for minimum ship size 2)
  const checkerboard = untargeted.filter(c => (c.row + c.col) % 2 === 0);
  const pool = checkerboard.length > 0 ? checkerboard : untargeted;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return { type: 'FIRE', row: pick.row, col: pick.col };
}

// ==========================================
// BOT TURN SCHEDULER
// ==========================================
export function getActiveTurnBot(room) {
  if (!room || !room.gameInstance || room.status !== 'PLAYING') return null;
  const game = room.gameInstance;
  if (game.status !== GAME_STATUS.PLAYING) return null;

  if (room.gameType === 'zombie') {
    return null; // Zombie AI squadmates run inside the 20Hz real-time ZombieGame tick
  }
  let turnPlayerId = null;
  if (room.gameType === 'chess') {
    const currentP = game.players?.find(p => p.color === game.currentTurn);
    turnPlayerId = currentP ? currentP.id : null;
  } else if (room.gameType === 'draw') {
    if (game.phase !== 'CHOOSING_WORD') return null;
    const drawer = typeof game.getCurrentDrawer === 'function' ? game.getCurrentDrawer() : null;
    turnPlayerId = drawer ? drawer.id : null;
  } else if (room.gameType === 'battleship') {
    if (game.phase !== 'PLAYING') return null;
    const currentP = typeof game.getCurrentPlayer === 'function' ? game.getCurrentPlayer() : null;
    turnPlayerId = currentP ? currentP.id : null;
  } else {
    const currentP = typeof game.getCurrentPlayer === 'function'
      ? game.getCurrentPlayer()
      : game.players?.[game.currentTurnIndex];
    turnPlayerId = currentP ? currentP.id : null;
  }

  if (!turnPlayerId) return null;
  const roomPlayer = room.players.find(p => p.id === turnPlayerId && p.isBot);
  if (!roomPlayer) return null;

  const gamePlayer = game.players.find(p => p.id === turnPlayerId);
  return { roomPlayer, gamePlayer };
}

export function scheduleBotTurn(room, { onAfterAction, onMatchFinished } = {}) {
  if (!room) return;
  cancelBotTurn(room.id);

  const active = getActiveTurnBot(room);
  if (!active || !active.gamePlayer) return;

  const { roomPlayer, gamePlayer } = active;
  const difficulty = roomPlayer.botDifficulty || 'medium';
  const delayMs = 800 + Math.floor(Math.random() * 650);

  const timer = setTimeout(() => {
    botTimers.delete(room.id);
    try {
      const stillActive = getActiveTurnBot(room);
      if (!stillActive || stillActive.roomPlayer.id !== roomPlayer.id) return;

      const game = room.gameInstance;
      let action = null;
      if (room.gameType === 'uno') {
        action = chooseUnoAction(game, stillActive.gamePlayer, difficulty);
      } else if (room.gameType === 'chess') {
        action = chooseChessAction(game, stillActive.gamePlayer, difficulty);
      } else if (room.gameType === 'domino') {
        action = chooseDominoAction(game, stillActive.gamePlayer, difficulty);
      } else if (room.gameType === 'battleship') {
        action = chooseBattleshipAction(game, stillActive.gamePlayer, difficulty);
      } else if (room.gameType === 'draw' && game.phase === 'CHOOSING_WORD' && game.wordChoices?.length > 0) {
        const picked = game.wordChoices[Math.floor(Math.random() * game.wordChoices.length)];
        action = { type: 'CHOOSE_WORD', word: picked };
      }

      if (!action) return;
      game.handleAction(roomPlayer.id, action);

      if (game.status === GAME_STATUS.MATCH_END || game.status === GAME_STATUS.FINISHED) {
        if (typeof onMatchFinished === 'function') {
          onMatchFinished(room);
        }
      }

      if (typeof onAfterAction === 'function') {
        onAfterAction(room);
      }
    } catch (err) {
      console.warn(`[BOT ERROR] room=${room.id} bot=${roomPlayer.username}:`, err.message);
    }
  }, delayMs);

  botTimers.set(room.id, timer);
}

export default {
  BOT_DIFFICULTIES,
  createBotProfile,
  cancelBotTurn,
  chooseUnoAction,
  chooseChessAction,
  chooseDominoAction,
  chooseBattleshipAction,
  scheduleBotTurn
};
