import crypto from 'node:crypto';
import { CHESS_COLORS, GAME_STATUS, ERROR_CODES, GameActionError } from '../../shared/constants.js';

export class ChessGame {
  constructor({ room, players, rules }) {
    this.gameId = crypto.randomUUID();
    this.roomId = room.id;
    this.gameType = 'chess';
    this.room = room;
    this.players = players.map((p, idx) => ({
      id: p.id,
      username: p.username,
      avatar: p.avatar,
      seat: idx,
      color: idx === 0 ? CHESS_COLORS.WHITE : CHESS_COLORS.BLACK,
      timeLeft: (rules.timeControl || 300), // in seconds
      score: 0
    }));
    this.rules = rules;

    this.board = this.createInitialBoard();
    this.currentTurn = CHESS_COLORS.WHITE;
    this.moveHistory = [];
    this.capturedPieces = { w: [], b: [] }; // pieces captured BY w / BY b
    this.enPassantTarget = null; // { row, col }
    this.castlingRights = {
      w: { kingside: true, queenside: true },
      b: { kingside: true, queenside: true }
    };
    this.status = GAME_STATUS.PLAYING;
    this.winner = null;
    this.winnerId = null;
    this.loser = null;
    this.loserId = null;
    this.draw = false;
    this.reason = null;
    this.finishReason = null;
    this.round = 1;
    this.scores = {};
    for (const p of this.players) {
      this.scores[p.username] = 0;
    }
    this.inCheck = false;
    this.drawOfferedBy = null;
    this.halfMoveClock = 0; // Half-moves since last pawn move or capture (50-move rule = 100)
    this.positionCounts = {};
    this.recordCurrentPosition();
    this.startedAt = Date.now();
    this.endedAt = null;
    this.finishedAt = null;
    this.turnStartedAt = Date.now();
    this.turnNumber = 1;
    this.turnTimeout = null;
    this.version = 1;
  }

  createSnapshot() {
    return {
      board: this.cloneBoard(this.board),
      currentTurn: this.currentTurn,
      moveHistory: [...this.moveHistory],
      enPassantTarget: this.enPassantTarget ? { ...this.enPassantTarget } : null,
      castlingRights: {
        w: { ...this.castlingRights.w },
        b: { ...this.castlingRights.b }
      },
      status: this.status,
      inCheck: this.inCheck,
      halfMoveClock: this.halfMoveClock,
      positionCounts: { ...this.positionCounts },
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason,
      endedAt: this.endedAt,
      finishedAt: this.finishedAt,
      scores: { ...this.scores },
      players: this.players.map(p => ({ ...p })),
      turnStartedAt: this.turnStartedAt,
      turnNumber: this.turnNumber,
      version: this.version
    };
  }

  restoreSnapshot(snap) {
    if (!snap) return;
    this.board = this.cloneBoard(snap.board);
    this.currentTurn = snap.currentTurn;
    this.moveHistory = [...snap.moveHistory];
    this.enPassantTarget = snap.enPassantTarget ? { ...snap.enPassantTarget } : null;
    this.castlingRights = {
      w: { ...snap.castlingRights.w },
      b: { ...snap.castlingRights.b }
    };
    this.status = snap.status;
    this.inCheck = snap.inCheck;
    if (typeof snap.halfMoveClock === 'number') this.halfMoveClock = snap.halfMoveClock;
    if (snap.positionCounts) this.positionCounts = { ...snap.positionCounts };
    this.winner = snap.winner;
    this.winnerId = snap.winnerId;
    this.loser = snap.loser;
    this.loserId = snap.loserId;
    this.draw = snap.draw;
    this.reason = snap.reason;
    this.finishReason = snap.finishReason;
    this.endedAt = snap.endedAt;
    this.finishedAt = snap.finishedAt;
    this.scores = { ...snap.scores };
    this.players = snap.players.map(p => ({ ...p }));
    if (snap.turnStartedAt) this.turnStartedAt = snap.turnStartedAt;
    if (snap.turnNumber) this.turnNumber = snap.turnNumber;
    this.version = snap.version;
  }

  start() {
    this.startClock();
  }

  createInitialBoard() {
    // 8x8 representation: row 0 is rank 8 (Black), row 7 is rank 1 (White)
    // col 0 = a, col 7 = h
    const board = Array(8).fill(null).map(() => Array(8).fill(null));

    const backRank = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];

    for (let c = 0; c < 8; c++) {
      board[0][c] = { type: backRank[c], color: 'b' };
      board[1][c] = { type: 'p', color: 'b' };
      board[6][c] = { type: 'p', color: 'w' };
      board[7][c] = { type: backRank[c], color: 'w' };
    }

    return board;
  }

  startClock() {
    if ((this.rules.timeControl || 0) <= 0) return;
    this.turnStartedAt = Date.now();
    this.scheduleTurnTimeout();
  }

  scheduleTurnTimeout() {
    this.clearTurnTimeout();
    if (this.status !== GAME_STATUS.PLAYING) return;
    if ((this.rules.timeControl || 0) <= 0) return;

    const activePlayer = this.players.find(p => p.color === this.currentTurn);
    if (!activePlayer || activePlayer.timeLeft <= 0) return;

    const expectedTurnNumber = this.turnNumber;
    const expectedColor = this.currentTurn;
    const remainingMs = Math.max(0, activePlayer.timeLeft * 1000);
    this.turnDeadline = this.turnStartedAt + remainingMs;

    this.turnTimeout = setTimeout(() => {
      this.handleClockTimeout(expectedTurnNumber, expectedColor);
    }, remainingMs);
  }

  handleClockTimeout(expectedTurnNumber, expectedColor) {
    if (this.status !== GAME_STATUS.PLAYING) return;
    if (this.turnNumber !== expectedTurnNumber || this.currentTurn !== expectedColor) return;

    const activePlayer = this.players.find(p => p.color === this.currentTurn);
    if (!activePlayer) return;

    activePlayer.timeLeft = 0;
    this.status = GAME_STATUS.MATCH_END;
    this.endedAt = Date.now();
    this.finishedAt = this.endedAt;
    const opponent = this.players.find(p => p.color !== this.currentTurn);

    // Official rule: Timeout against insufficient mating material is a Draw
    if (opponent && this.hasInsufficientMatingMaterial(this.board, opponent.color)) {
      this.winner = null;
      this.winnerId = null;
      this.loser = null;
      this.loserId = null;
      this.draw = true;
      this.reason = 'TIMEOUT_INSUFFICIENT_MATERIAL';
      this.finishReason = 'TIMEOUT_INSUFFICIENT_MATERIAL';
      for (const p of this.players) {
        this.scores[p.username] = (this.scores[p.username] || 0) + 0.5;
      }
    } else {
      this.winner = opponent ? opponent.username : null;
      this.winnerId = opponent ? opponent.id : null;
      this.loser = activePlayer.username;
      this.loserId = activePlayer.id;
      this.draw = false;
      this.reason = 'TIMEOUT';
      this.finishReason = 'TIMEOUT';
      if (opponent) this.scores[opponent.username] = (this.scores[opponent.username] || 0) + 1;
    }
    this.clearTurnTimeout();

    if (this.room && typeof this.room.notifyStateChanged === 'function') {
      this.room.notifyStateChanged();
    }
  }

  clearTurnTimeout() {
    this.turnDeadline = 0;
    if (this.turnTimeout) {
      clearTimeout(this.turnTimeout);
      this.turnTimeout = null;
    }
  }

  isInsideBoard(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }

  cloneBoard(board) {
    return board.map(row => row.map(cell => (cell ? { ...cell } : null)));
  }

  findKing(board, color) {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const piece = board[r][c];
        if (piece && piece.type === 'k' && piece.color === color) {
          return { row: r, col: c };
        }
      }
    }
    return null;
  }

  isSquareAttacked(board, targetRow, targetCol, attackerColor) {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const piece = board[r][c];
        if (piece && piece.color === attackerColor) {
          if (piece.type === 'p') {
            // Pawns attack diagonally forward only, never straight ahead
            const dir = attackerColor === 'w' ? -1 : 1;
            if (r + dir === targetRow && (c - 1 === targetCol || c + 1 === targetCol)) {
              return true;
            }
            continue;
          }
          const attacks = this.getPseudoLegalMoves(board, r, c, false, null);
          if (attacks.some(m => m.to.row === targetRow && m.to.col === targetCol)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  getPositionKey() {
    let boardStr = '';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = this.board[r][c];
        boardStr += p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '.';
      }
      boardStr += '/';
    }
    const cr =
      (this.castlingRights.w.kingside ? 'K' : '') +
      (this.castlingRights.w.queenside ? 'Q' : '') +
      (this.castlingRights.b.kingside ? 'k' : '') +
      (this.castlingRights.b.queenside ? 'q' : '') || '-';
    const ep = this.enPassantTarget ? `${this.enPassantTarget.row},${this.enPassantTarget.col}` : '-';
    return `${boardStr} ${this.currentTurn} ${cr} ${ep}`;
  }

  recordCurrentPosition() {
    const key = this.getPositionKey();
    this.positionCounts[key] = (this.positionCounts[key] || 0) + 1;
    return this.positionCounts[key];
  }

  hasInsufficientMatingMaterial(board, color) {
    const pieces = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.color === color && p.type !== 'k') {
          pieces.push({ type: p.type, row: r, col: c });
        }
      }
    }
    if (pieces.length === 0) return true; // Bare King
    if (pieces.length === 1 && (pieces[0].type === 'b' || pieces[0].type === 'n')) {
      return true; // King + single Bishop or Knight
    }
    return false;
  }

  isInsufficientMaterial(board) {
    const whitePieces = [];
    const blackPieces = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p || p.type === 'k') continue;
        if (p.color === 'w') whitePieces.push({ type: p.type, row: r, col: c });
        else blackPieces.push({ type: p.type, row: r, col: c });
      }
    }
    const total = whitePieces.length + blackPieces.length;
    if (total === 0) return true; // K vs K
    if (total === 1) {
      const only = whitePieces[0] || blackPieces[0];
      return only.type === 'b' || only.type === 'n'; // K+B vs K or K+N vs K
    }
    if (whitePieces.length === 1 && blackPieces.length === 1) {
      const wp = whitePieces[0];
      const bp = blackPieces[0];
      if (wp.type === 'b' && bp.type === 'b') {
        // K+B vs K+B on same-colored squares
        return ((wp.row + wp.col) % 2) === ((bp.row + bp.col) % 2);
      }
    }
    return false;
  }

  isKingInCheck(board, color) {
    const kingPos = this.findKing(board, color);
    if (!kingPos) return false;
    const enemyColor = color === 'w' ? 'b' : 'w';
    return this.isSquareAttacked(board, kingPos.row, kingPos.col, enemyColor);
  }

  getPseudoLegalMoves(board, r, c, includeCastling = true, enPassant = this.enPassantTarget) {
    const piece = board[r][c];
    if (!piece) return [];

    const moves = [];
    const color = piece.color;
    const enemyColor = color === 'w' ? 'b' : 'w';

    if (piece.type === 'p') {
      const dir = (color === 'w') ? -1 : 1;
      const startRow = (color === 'w') ? 6 : 1;

      // Forward 1
      const forwardR = r + dir;
      if (this.isInsideBoard(forwardR, c) && !board[forwardR][c]) {
        moves.push({ from: { row: r, col: c }, to: { row: forwardR, col: c } });

        // Forward 2
        const forward2R = r + 2 * dir;
        if (r === startRow && !board[forward2R][c]) {
          moves.push({ from: { row: r, col: c }, to: { row: forward2R, col: c }, isDoublePawn: true });
        }
      }

      // Diagonal captures
      for (const dc of [-1, 1]) {
        const capR = r + dir;
        const capC = c + dc;
        if (this.isInsideBoard(capR, capC)) {
          const targetPiece = board[capR][capC];
          if (targetPiece && targetPiece.color === enemyColor) {
            moves.push({ from: { row: r, col: c }, to: { row: capR, col: capC } });
          } else if (enPassant && enPassant.row === capR && enPassant.col === capC) {
            // En Passant
            moves.push({ from: { row: r, col: c }, to: { row: capR, col: capC }, isEnPassant: true });
          }
        }
      }
    }

    if (piece.type === 'n') {
      const knightOffsets = [
        [-2, -1], [-2, 1], [-1, -2], [-1, 2],
        [1, -2], [1, 2], [2, -1], [2, 1]
      ];
      for (const [dr, dc] of knightOffsets) {
        const nr = r + dr;
        const nc = c + dc;
        if (this.isInsideBoard(nr, nc)) {
          const target = board[nr][nc];
          if (!target || target.color === enemyColor) {
            moves.push({ from: { row: r, col: c }, to: { row: nr, col: nc } });
          }
        }
      }
    }

    const slide = (directions) => {
      for (const [dr, dc] of directions) {
        let nr = r + dr;
        let nc = c + dc;
        while (this.isInsideBoard(nr, nc)) {
          const target = board[nr][nc];
          if (!target) {
            moves.push({ from: { row: r, col: c }, to: { row: nr, col: nc } });
          } else {
            if (target.color === enemyColor) {
              moves.push({ from: { row: r, col: c }, to: { row: nr, col: nc } });
            }
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
    };

    if (piece.type === 'b') {
      slide([[-1, -1], [-1, 1], [1, -1], [1, 1]]);
    }

    if (piece.type === 'r') {
      slide([[-1, 0], [1, 0], [0, -1], [0, 1]]);
    }

    if (piece.type === 'q') {
      slide([[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]]);
    }

    if (piece.type === 'k') {
      const kingDirs = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
      for (const [dr, dc] of kingDirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (this.isInsideBoard(nr, nc)) {
          const target = board[nr][nc];
          if (!target || target.color === enemyColor) {
            moves.push({ from: { row: r, col: c }, to: { row: nr, col: nc } });
          }
        }
      }

      // Castling
      if (includeCastling) {
        const rights = this.castlingRights[color];
        const kingRow = color === 'w' ? 7 : 0;
        if (r === kingRow && c === 4 && !this.isKingInCheck(board, color)) {
          // Kingside (O-O)
          const ksRook = board[kingRow][7];
          if (rights.kingside && ksRook && ksRook.type === 'r' && ksRook.color === color && !board[kingRow][5] && !board[kingRow][6]) {
            if (!this.isSquareAttacked(board, kingRow, 5, enemyColor) &&
                !this.isSquareAttacked(board, kingRow, 6, enemyColor)) {
              moves.push({ from: { row: r, col: c }, to: { row: kingRow, col: 6 }, isCastlingKingside: true });
            }
          }
          // Queenside (O-O-O)
          const qsRook = board[kingRow][0];
          if (rights.queenside && qsRook && qsRook.type === 'r' && qsRook.color === color && !board[kingRow][1] && !board[kingRow][2] && !board[kingRow][3]) {
            if (!this.isSquareAttacked(board, kingRow, 3, enemyColor) &&
                !this.isSquareAttacked(board, kingRow, 2, enemyColor)) {
              moves.push({ from: { row: r, col: c }, to: { row: kingRow, col: 2 }, isCastlingQueenside: true });
            }
          }
        }
      }
    }

    return moves;
  }

  getLegalMoves(color = this.currentTurn) {
    const legalMoves = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const piece = this.board[r][c];
        if (piece && piece.color === color) {
          const pseudos = this.getPseudoLegalMoves(this.board, r, c, true, this.enPassantTarget);
          for (const m of pseudos) {
            if (this.isMoveSafe(m, color)) {
              legalMoves.push(m);
            }
          }
        }
      }
    }
    return legalMoves;
  }

  isMoveSafe(move, color) {
    const tempBoard = this.cloneBoard(this.board);
    const piece = tempBoard[move.from.row][move.from.col];

    tempBoard[move.to.row][move.to.col] = piece;
    tempBoard[move.from.row][move.from.col] = null;

    if (move.isEnPassant) {
      const enemyPawnRow = move.from.row;
      tempBoard[enemyPawnRow][move.to.col] = null;
    }

    return !this.isKingInCheck(tempBoard, color);
  }

  handleAction(playerId, action) {
    if (this.status === GAME_STATUS.MATCH_END || this.status === GAME_STATUS.FINISHED) {
      throw new GameActionError(ERROR_CODES.GAME_ALREADY_FINISHED, 'انتهت اللعبة بالفعل (Game has finished)', 'Game has finished');
    }

    const player = this.players.find(p => p.id === playerId);
    if (!player) throw new GameActionError(ERROR_CODES.PLAYER_NOT_IN_GAME, 'اللاعب غير متواجد في المباراة', 'Player not in game');

    switch (action.type) {
      case 'MOVE':
        return this.executeMove(player, action.from, action.to, action.promotion);

      case 'RESIGN':
        return this.executeResign(player);

      case 'OFFER_DRAW':
        return this.executeOfferDraw(player);

      case 'RESPOND_DRAW':
        return this.executeRespondDraw(player, action.accept);

      default:
        throw new GameActionError(ERROR_CODES.INVALID_ACTION, `حركة غير معروفة: ${action.type}`, `Unknown chess action: ${action.type}`);
    }
  }

  executeMove(player, from, to, promotion = 'q') {
    if (player.color !== this.currentTurn) {
      throw new GameActionError(ERROR_CODES.NOT_YOUR_TURN, 'ليس دورك الآن (ليست هذه حركتك)', 'Not your turn');
    }

    if (!from || !to || typeof from.row !== 'number' || typeof from.col !== 'number' || typeof to.row !== 'number' || typeof to.col !== 'number') {
      throw new GameActionError(ERROR_CODES.INVALID_ACTION, 'إحداثيات الحركة غير صالحة', 'Invalid move coordinates');
    }

    const piece = this.board[from.row]?.[from.col];
    if (!piece || piece.color !== player.color) {
      throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'حركة غير قانونية (هذه الحركة غير مسموحة)', 'Illegal move');
    }

    const legalMoves = this.getLegalMoves(player.color);
    const validMove = legalMoves.find(m =>
      m.from.row === from.row && m.from.col === from.col &&
      m.to.row === to.row && m.to.col === to.col
    );

    if (!validMove) {
      throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'حركة غير قانونية (هذه الحركة غير مسموحة)', 'Illegal move');
    }

    // Execute Move on Board
    const movingPiece = this.board[from.row][from.col];
    const originalPieceType = movingPiece.type;
    const isPawnMove = movingPiece.type === 'p';
    const capturedPiece = validMove.isEnPassant ? this.board[from.row][to.col] : this.board[to.row][to.col];

    this.board[to.row][to.col] = movingPiece;
    this.board[from.row][from.col] = null;

    if (capturedPiece) {
      this.capturedPieces[player.color].push(capturedPiece.type);
    }

    // Handle En Passant capture removal
    if (validMove.isEnPassant) {
      this.board[from.row][to.col] = null;
    }

    // Handle Castling Rook reposition
    if (validMove.isCastlingKingside) {
      this.board[to.row][5] = this.board[to.row][7];
      this.board[to.row][7] = null;
    } else if (validMove.isCastlingQueenside) {
      this.board[to.row][3] = this.board[to.row][0];
      this.board[to.row][0] = null;
    }

    // Handle Pawn Promotion
    if (movingPiece.type === 'p') {
      const promotionRank = player.color === 'w' ? 0 : 7;
      if (to.row === promotionRank) {
        const allowedPromotions = ['q', 'r', 'b', 'n'];
        movingPiece.type = allowedPromotions.includes(promotion) ? promotion : 'q';
      }
    }

    // Update Castling Rights (moved king/rook OR captured home-corner rook)
    if (movingPiece.type === 'k') {
      this.castlingRights[player.color].kingside = false;
      this.castlingRights[player.color].queenside = false;
    }
    if (movingPiece.type === 'r') {
      const ownHomeRow = player.color === 'w' ? 7 : 0;
      if (from.row === ownHomeRow && from.col === 0) this.castlingRights[player.color].queenside = false;
      if (from.row === ownHomeRow && from.col === 7) this.castlingRights[player.color].kingside = false;
    }
    if (capturedPiece && capturedPiece.type === 'r') {
      const enemyColor = player.color === 'w' ? 'b' : 'w';
      const enemyHomeRow = enemyColor === 'w' ? 7 : 0;
      if (to.row === enemyHomeRow && to.col === 0) this.castlingRights[enemyColor].queenside = false;
      if (to.row === enemyHomeRow && to.col === 7) this.castlingRights[enemyColor].kingside = false;
    }

    // Update 50-move half-move clock
    if (isPawnMove || capturedPiece) {
      this.halfMoveClock = 0;
    } else {
      this.halfMoveClock += 1;
    }

    // Clear any pending draw offer once a move is played
    this.drawOfferedBy = null;

    // Update En Passant Target
    if (validMove.isDoublePawn) {
      const epRow = (from.row + to.row) / 2;
      this.enPassantTarget = { row: epRow, col: from.col };
    } else {
      this.enPassantTarget = null;
    }

    // Deduct elapsed thinking time authoritatively
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - this.turnStartedAt) / 1000);
    player.timeLeft = Math.max(0, player.timeLeft - elapsedSec);

    // Add increment to player's clock
    const inc = this.rules.increment || 0;
    player.timeLeft += inc;

    this.turnStartedAt = now;
    this.turnNumber++;

    // Switch turn
    const nextColor = this.currentTurn === 'w' ? 'b' : 'w';
    this.currentTurn = nextColor;
    this.inCheck = this.isKingInCheck(this.board, nextColor);

    // Build standard algebraic notation
    const files = 'abcdefgh';
    const toSq = `${files[to.col]}${8 - to.row}`;
    let notation = '';
    if (validMove.isCastlingKingside) {
      notation = 'O-O';
    } else if (validMove.isCastlingQueenside) {
      notation = 'O-O-O';
    } else {
      const pieceLetter = originalPieceType === 'p' ? '' : originalPieceType.toUpperCase();
      const captureMark = capturedPiece ? (originalPieceType === 'p' ? `${files[from.col]}x` : 'x') : '';
      const promoMark = (originalPieceType === 'p' && movingPiece.type !== 'p') ? `=${movingPiece.type.toUpperCase()}` : '';
      notation = `${pieceLetter}${captureMark}${toSq}${promoMark}`;
    }

    // Record history
    const moveRecord = {
      from,
      to,
      piece: movingPiece.type,
      color: player.color,
      captured: capturedPiece ? capturedPiece.type : null,
      notation,
      timestamp: Date.now()
    };
    this.moveHistory.push(moveRecord);

    this.version++;

    // Record position for Threefold Repetition
    const repetitionCount = this.recordCurrentPosition();

    // Check for checkmate, stalemate, insufficient material, 50-move rule, or threefold repetition
    const endAsDraw = (drawReason) => {
      this.endedAt = Date.now();
      this.finishedAt = this.endedAt;
      this.status = GAME_STATUS.MATCH_END;
      this.winner = null;
      this.winnerId = null;
      this.loser = null;
      this.loserId = null;
      this.draw = true;
      this.reason = drawReason;
      this.finishReason = drawReason;
      for (const p of this.players) {
        this.scores[p.username] = (this.scores[p.username] || 0) + 0.5;
      }
      this.clearTurnTimeout();
    };

    const opponentMoves = this.getLegalMoves(nextColor);
    if (opponentMoves.length === 0 && this.inCheck) {
      moveRecord.notation += '#';
    } else if (this.inCheck) {
      moveRecord.notation += '+';
    }
    if (opponentMoves.length === 0) {
      if (this.inCheck) {
        this.endedAt = Date.now();
        this.finishedAt = this.endedAt;
        const opponentPlayer = this.players.find(p => p.color === nextColor);
        this.status = GAME_STATUS.MATCH_END;
        this.winner = player.username;
        this.winnerId = player.id;
        this.loser = opponentPlayer ? opponentPlayer.username : null;
        this.loserId = opponentPlayer ? opponentPlayer.id : null;
        this.draw = false;
        this.reason = 'CHECKMATE';
        this.finishReason = 'CHECKMATE';
        this.scores[player.username] = (this.scores[player.username] || 0) + 1;
        this.clearTurnTimeout();
      } else {
        endAsDraw('STALEMATE');
      }
    } else if (this.isInsufficientMaterial(this.board)) {
      endAsDraw('INSUFFICIENT_MATERIAL');
    } else if (this.halfMoveClock >= 100) {
      endAsDraw('FIFTY_MOVE_RULE');
    } else if (repetitionCount >= 3) {
      endAsDraw('THREEFOLD_REPETITION');
    } else {
      this.scheduleTurnTimeout();
    }

    return { success: true, event: 'MOVE_EXECUTED', inCheck: this.inCheck, status: this.status };
  }

  executeResign(player) {
    this.status = GAME_STATUS.MATCH_END;
    this.endedAt = Date.now();
    this.finishedAt = this.endedAt;
    const opponent = this.players.find(p => p.id !== player.id);
    this.winner = opponent ? opponent.username : null;
    this.winnerId = opponent ? opponent.id : null;
    this.loser = player.username;
    this.loserId = player.id;
    this.draw = false;
    this.reason = 'RESIGNATION';
    this.finishReason = 'RESIGNATION';
    if (opponent) this.scores[opponent.username] = (this.scores[opponent.username] || 0) + 1;
    this.clearTurnTimeout();
    return { success: true, event: 'RESIGNED', winner: this.winner };
  }

  executeOfferDraw(player) {
    if (!this.rules.allowDraw) {
      throw new Error('Draws are not enabled for this match');
    }
    this.drawOfferedBy = player.id;
    return { success: true, event: 'DRAW_OFFERED', offeredBy: player.username };
  }

  executeRespondDraw(player, accept) {
    if (!this.drawOfferedBy || this.drawOfferedBy === player.id) {
      throw new Error('No pending draw offer to respond to');
    }

    if (accept) {
      this.status = GAME_STATUS.MATCH_END;
      this.endedAt = Date.now();
      this.finishedAt = this.endedAt;
      this.winner = null;
      this.winnerId = null;
      this.loser = null;
      this.loserId = null;
      this.draw = true;
      this.reason = 'DRAW_AGREEMENT';
      this.finishReason = 'DRAW_AGREEMENT';
      for (const p of this.players) {
        this.scores[p.username] = (this.scores[p.username] || 0) + 0.5;
      }
      this.clearTurnTimeout();
      return { success: true, event: 'DRAW_ACCEPTED' };
    } else {
      this.drawOfferedBy = null;
      return { success: true, event: 'DRAW_DECLINED' };
    }
  }

  getMaterialAdvantage() {
    const vals = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
    let wScore = 0;
    let bScore = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = this.board[r][c];
        if (!p) continue;
        if (p.color === 'w') wScore += (vals[p.type] || 0);
        else bScore += (vals[p.type] || 0);
      }
    }
    return wScore - bScore;
  }

  getFinalRankings() {
    if (this.status !== GAME_STATUS.MATCH_END && this.status !== GAME_STATUS.FINISHED) {
      return [];
    }
    if (this.draw) {
      return this.players.map(p => ({ id: p.id, username: p.username, rank: 1, isDraw: true }));
    }
    const winner = this.players.find(p => p.id === this.winnerId || p.username === this.winner);
    const loser = this.players.find(p => p.id === this.loserId || p.username === this.loser);
    const result = [];
    if (winner) result.push({ id: winner.id, username: winner.username, rank: 1 });
    if (loser) result.push({ id: loser.id, username: loser.username, rank: 2 });
    return result;
  }

  getPublicState() {
    const currentTurnPlayer = this.players.find(p => p.color === this.currentTurn);
    const currentElapsed = (this.status === GAME_STATUS.PLAYING && currentTurnPlayer) ? Math.max(0, (Date.now() - this.turnStartedAt) / 1000) : 0;
    const activeRemaining = currentTurnPlayer ? Math.max(0, currentTurnPlayer.timeLeft - currentElapsed) : 0;
    const turnDeadline = (this.status === GAME_STATUS.PLAYING && currentTurnPlayer && (this.rules.timeControl || 0) > 0)
      ? (this.turnStartedAt + Math.round(activeRemaining * 1000))
      : 0;

    return {
      gameId: this.gameId,
      roomId: this.roomId,
      gameType: 'chess',
      version: this.version,
      board: this.board,
      currentTurn: currentTurnPlayer ? currentTurnPlayer.id : this.currentTurn,
      currentTurnPlayerId: currentTurnPlayer ? currentTurnPlayer.id : null,
      currentTurnColor: this.currentTurn,
      serverTime: Date.now(),
      turnStartedAt: this.turnStartedAt,
      turnDeadline,
      turnNumber: this.turnNumber,
      status: this.status,
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason || this.reason,
      finishedAt: this.finishedAt || this.endedAt,
      round: this.round,
      scores: this.scores,
      finalRankings: this.getFinalRankings(),
      awardedPoints: this.awardedPoints || null,
      rules: this.rules,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      inCheck: this.inCheck,
      drawOfferedBy: this.drawOfferedBy,
      enPassantTarget: this.enPassantTarget,
      castlingRights: this.castlingRights,
      halfMoveClock: this.halfMoveClock,
      players: this.players.map(p => {
        const isCurrent = (this.status === GAME_STATUS.PLAYING && p.color === this.currentTurn);
        const pTime = isCurrent ? Math.max(0, p.timeLeft - currentElapsed) : p.timeLeft;
        return {
          id: p.id,
          username: p.username,
          avatar: p.avatar,
          color: p.color,
          timeLeft: Math.round(pTime),
          seat: p.seat,
          score: this.scores[p.username] || 0
        };
      }),
      historyLength: this.moveHistory.length,
      moveHistory: this.moveHistory.map(m => ({ notation: m.notation || '', color: m.color })),
      capturedPieces: this.capturedPieces,
      materialAdvantage: this.getMaterialAdvantage(),
      lastMove: this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1] : null
    };
  }

  getStateForPlayer(playerId) {
    const me = this.players.find(p => p.id === playerId);
    const myColor = me ? me.color : null;
    const currentTurnPlayer = this.players.find(p => p.color === this.currentTurn);
    const currentElapsed = (this.status === GAME_STATUS.PLAYING && currentTurnPlayer) ? Math.max(0, (Date.now() - this.turnStartedAt) / 1000) : 0;
    const activeRemaining = currentTurnPlayer ? Math.max(0, currentTurnPlayer.timeLeft - currentElapsed) : 0;
    const turnDeadline = (this.status === GAME_STATUS.PLAYING && currentTurnPlayer && (this.rules.timeControl || 0) > 0)
      ? (this.turnStartedAt + Math.round(activeRemaining * 1000))
      : 0;

    return {
      gameId: this.gameId,
      roomId: this.roomId,
      gameType: 'chess',
      myPlayerId: playerId,
      version: this.version,
      board: this.board,
      currentTurn: currentTurnPlayer ? currentTurnPlayer.id : this.currentTurn,
      currentTurnPlayerId: currentTurnPlayer ? currentTurnPlayer.id : null,
      currentTurnColor: this.currentTurn,
      serverTime: Date.now(),
      turnStartedAt: this.turnStartedAt,
      turnDeadline,
      turnNumber: this.turnNumber,
      status: this.status,
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason || this.reason,
      finishedAt: this.finishedAt || this.endedAt,
      round: this.round,
      scores: this.scores,
      finalRankings: this.getFinalRankings(),
      awardedPoints: this.awardedPoints || null,
      rules: this.rules,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      inCheck: this.inCheck,
      drawOfferedBy: this.drawOfferedBy,
      enPassantTarget: this.enPassantTarget,
      castlingRights: this.castlingRights,
      halfMoveClock: this.halfMoveClock,
      myColor: myColor || 'spectator',
      players: this.players.map(p => {
        const isCurrent = (this.status === GAME_STATUS.PLAYING && p.color === this.currentTurn);
        const pTime = isCurrent ? Math.max(0, p.timeLeft - currentElapsed) : p.timeLeft;
        return {
          id: p.id,
          username: p.username,
          avatar: p.avatar,
          color: p.color,
          timeLeft: Math.round(pTime),
          seat: p.seat,
          score: this.scores[p.username] || 0
        };
      }),
      historyLength: this.moveHistory.length,
      moveHistory: this.moveHistory.map(m => ({ notation: m.notation || '', color: m.color })),
      capturedPieces: this.capturedPieces,
      materialAdvantage: this.getMaterialAdvantage(),
      lastMove: this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1] : null
    };
  }

  handlePlayerLeft(playerId) {
    const leaving = this.players.find(p => p.id === playerId);
    if (leaving && this.status === GAME_STATUS.PLAYING) {
      this.executeResign(leaving);
    }
  }
}

export default ChessGame;
