/**
 * Chess Dedicated Renderer
 * 8x8 Board (64 Squares), Unicode/Stylized Pieces, Responsive Desktop & Mobile Sizing.
 */

import { escapeHtml, formatTime } from '../../js/utils.js';
import i18n from '../../js/language.js';
import skinAssets from '../../js/skin-assets.js';

export const PIECE_SYMBOLS = {
  w: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' }
};

export function renderChessSquares(state, options = {}) {
  const { isFlipped = false, selectedSquare = null, legalDestinations = [], skinId = null } = options;
  const board = state.board || [];
  let html = '';

  const rowIndices = isFlipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const colIndices = isFlipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  const turnColor = state.currentTurnColor || (state.currentTurn === 'w' || state.currentTurn === 'b' ? state.currentTurn : (state.players?.find(p => p.id === state.currentTurn)?.color) || 'w');
  const lastMove = state.lastMove || (state.moveHistory?.length ? state.moveHistory[state.moveHistory.length - 1] : null);
  const lastFrom = lastMove?.from;
  const lastTo = lastMove?.to;

  for (let ri = 0; ri < 8; ri++) {
    const r = rowIndices[ri];
    for (let ci = 0; ci < 8; ci++) {
      const c = colIndices[ci];
      const isDark = (r + c) % 2 === 1;
      const piece = board[r]?.[c];
      const isSelected = selectedSquare && selectedSquare.row === r && selectedSquare.col === c;
      const isCheckSquare = state.inCheck && piece && piece.type === 'k' && piece.color === turnColor;
      const isLegalDest = legalDestinations.some(d => d.row === r && d.col === c);
      const isLastMove = Boolean(
        (lastFrom && lastFrom.row === r && lastFrom.col === c) ||
        (lastTo && lastTo.row === r && lastTo.col === c)
      );

      let pieceHtml = '';
      if (piece) {
        const customPieceImg = skinId ? skinAssets.getChessPieceAsset(skinId, piece) : null;
        if (customPieceImg) {
          pieceHtml = `<span class="chess-piece piece-${piece.color} piece-custom" aria-hidden="true"><img src="${customPieceImg}" alt="" class="chess-piece-img" /></span>`;
        } else {
          const sym = PIECE_SYMBOLS[piece.color]?.[piece.type] || '';
          pieceHtml = `<span class="chess-piece piece-${piece.color}" aria-hidden="true">${sym}</span>`;
        }
      }

      let indicatorHtml = '';
      if (isLegalDest) {
        if (piece) {
          indicatorHtml = '<span class="legal-capture-ring" aria-hidden="true"></span>';
        } else {
          indicatorHtml = '<span class="legal-move-dot" aria-hidden="true"></span>';
        }
      }

      const rankCoord = ci === 0 ? `<span class="chess-coord coord-rank" dir="ltr" aria-hidden="true">${8 - r}</span>` : '';
      const fileCoord = ri === 7 ? `<span class="chess-coord coord-file" dir="ltr" aria-hidden="true">${String.fromCharCode(97 + c)}</span>` : '';
      const sqName = `${String.fromCharCode(97 + c)}${8 - r}`;

      const squareImg = skinId ? skinAssets.getChessSquareAsset(skinId, isDark) : null;
      const squareStyle = squareImg ? `style="background-image: url('${squareImg}'); background-size: cover; background-position: center;"` : '';

      html += `
        <div class="chess-square ${isDark ? 'square-dark' : 'square-light'}
                    ${isLastMove ? 'square-last-move' : ''}
                    ${isSelected ? 'square-selected' : ''}
                    ${isCheckSquare ? 'square-check' : ''}
                    ${isLegalDest ? 'square-legal-move' : ''}"
             role="button"
             tabindex="0"
             aria-label="Square ${sqName}"
             data-row="${r}"
             data-col="${c}"
             ${squareStyle}
             title="Square ${sqName}${isLegalDest ? ' (حركة قانونية متاحة)' : ''}">
          ${rankCoord}
          ${fileCoord}
          ${indicatorHtml}
          ${pieceHtml}
        </div>
      `;
    }
  }

  return html;
}

export function renderChess(state, options = {}) {
  if (typeof window !== 'undefined' && window.DEBUG_GAME) {
    console.log('[RENDER] Rendering Chess', state);
  }

  if (!state) return '<div class="game-loading">جاري تحميل لوحة الشطرنج...</div>';

  const myId = state.myPlayerId;
  let myColor = state.myColor;
  if (!myColor || myColor === 'spectator') {
    const me = state.players?.find(p => p.id === myId);
    if (me && me.color) {
      myColor = me.color;
      state.myColor = me.color;
    }
  }

  const isFlipped = (myColor === 'b');
  const turnColor = state.currentTurnColor || (state.currentTurn === 'w' || state.currentTurn === 'b' ? state.currentTurn : (state.players?.find(p => p.id === state.currentTurn)?.color) || 'w');
  const isMyTurn = (myColor && myColor === turnColor) || (myId && myId === state.currentTurnPlayerId) || (myId && myId === state.currentTurn);
  const selectedSquare = options.selectedSquare || null;
  const legalDestinations = options.legalDestinations || [];
  const isAr = i18n.getLanguage() === 'ar';

  const whitePlayer = state.players?.find(p => p.color === 'w') || { username: 'White', color: 'w', timeLeft: 300 };
  const blackPlayer = state.players?.find(p => p.color === 'b') || { username: 'Black', color: 'b', timeLeft: 300 };

  const topPlayer = isFlipped ? whitePlayer : blackPlayer;
  const bottomPlayer = isFlipped ? blackPlayer : whitePlayer;
  const mySkin = state.room?.players?.find(p => p.id === myId)?.preferences?.gameSkins?.chess || state.preferences?.gameSkins?.chess || 'default';

  // Captured pieces & move history (fixed symbol lookup!)
  const capW = state.capturedPieces?.w || [];
  const capB = state.capturedPieces?.b || [];
  const adv = state.materialAdvantage || 0;
  const wIcons = capW.map(t => PIECE_SYMBOLS.b?.[t] || '').join('');
  const bIcons = capB.map(t => PIECE_SYMBOLS.w?.[t] || '').join('');
  const moves = state.moveHistory || [];
  const pairs = [];
  for (let i = 0; i < moves.length; i += 2) {
    pairs.push({
      num: Math.floor(i / 2) + 1,
      w: moves[i]?.notation || '',
      b: moves[i + 1]?.notation || ''
    });
  }

  const colorLabel = (c) => c === 'w'
    ? (isAr ? '⬜ أبيض' : '⬜ White')
    : (isAr ? '⬛ أسود' : '⬛ Black');

  return `
    <div class="game-container chess-game-container skin-${mySkin}">
      <div class="chess-arena-grid">
        <!-- Center Board Showcase -->
        <div class="chess-board-area">
          <div class="chess-grid-wrapper">
            <div class="chess-board ${isFlipped ? 'board-flipped' : ''}" id="chess-board-grid" dir="ltr">
              ${renderChessSquares(state, { isFlipped, selectedSquare, legalDestinations, skinId: mySkin })}
            </div>
          </div>
        </div>

        <!-- Top Opponent Strip -->
        <div class="chess-player-strip chess-area-top ${topPlayer.color === turnColor ? 'active-clock' : ''}">
          <div class="player-info-wrap">
            <div class="avatar-badge ${topPlayer.avatar || 'avatar1'}"></div>
            <div class="chess-player-meta">
              <span class="player-name">${escapeHtml(topPlayer.username)}</span>
              <span class="player-color-tag">${colorLabel(topPlayer.color)}</span>
            </div>
          </div>
          <div class="chess-timer-badge" id="chess-timer-top" data-color="${topPlayer.color}" dir="ltr">
            ⏱ ${formatTime(topPlayer.timeLeft || 0)}
          </div>
        </div>

        <!-- Turn Status Pill -->
        <div class="chess-status-area">
          <div class="chess-status-pill">
            ${state.inCheck ? `<span class="badge badge-danger chess-check-pill">⚠️ ${i18n.t('chessCheck') || 'كش ملك!'}</span>` : ''}
            <span class="game-status-badge ${isMyTurn ? 'my-turn' : ''}">
              ${isMyTurn ? `🟢 ${i18n.t('yourTurn')}!` : `🕒 ${i18n.t('waitingTurn')}`}
            </span>
          </div>
        </div>

        <!-- Captured Pieces & Scrollable Move History -->
        <div class="chess-meta-extras chess-area-meta">
          <div class="chess-captured-row">
            <div class="captured-group">
              <span class="captured-label">⬜ ${isAr ? 'أسر الأبيض:' : 'White:'}</span>
              <span class="captured-icons cap-dark">${wIcons || '—'}</span>
              ${adv > 0 ? `<span class="material-adv-badge" dir="ltr">+${adv}</span>` : ''}
            </div>
            <div class="captured-group">
              <span class="captured-label">⬛ ${isAr ? 'أسر الأسود:' : 'Black:'}</span>
              <span class="captured-icons cap-light">${bIcons || '—'}</span>
              ${adv < 0 ? `<span class="material-adv-badge" dir="ltr">+${Math.abs(adv)}</span>` : ''}
            </div>
          </div>
          <div class="chess-notation-panel">
            <div class="notation-title">📝 ${isAr ? 'سجل الحركات' : 'Move History'}</div>
            <div class="notation-list" dir="ltr">
              ${pairs.length > 0
                ? pairs.map(p => `<span class="notation-pair"><strong>${p.num}.</strong> ${escapeHtml(p.w)} ${escapeHtml(p.b)}</span>`).join(' ')
                : `<span class="notation-empty" dir="${isAr ? 'rtl' : 'ltr'}">${isAr ? 'بانتظار النقلة الأولى...' : 'Waiting for first move...'}</span>`
              }
            </div>
          </div>
        </div>

        <!-- Action Controls -->
        <div class="chess-actions-bar chess-area-actions">
          <div class="chess-btn-group">
            ${state.drawOfferedBy && state.drawOfferedBy !== myId ? `
              <button id="chess-accept-draw-btn" class="btn btn-sm btn-success">
                ✓ ${isAr ? 'قبول التعادل' : 'Accept Draw'}
              </button>
              <button id="chess-decline-draw-btn" class="btn btn-sm btn-outline">
                ✕ ${isAr ? 'رفض التعادل' : 'Decline Draw'}
              </button>
            ` : `
              <button id="chess-draw-btn" class="btn btn-sm btn-outline" ${!isMyTurn ? 'disabled' : ''}>
                🤝 ${i18n.t('chessDrawOfferBtn') || 'طلب تعادل'}
              </button>
            `}
            <button id="chess-resign-btn" class="btn btn-sm btn-danger">
              🏳️ ${i18n.t('chessResignBtn') || 'استسلام'}
            </button>
          </div>
        </div>

        <!-- Bottom Player Strip -->
        <div class="chess-player-strip chess-area-bottom ${bottomPlayer.color === turnColor ? 'active-clock' : ''}">
          <div class="player-info-wrap">
            <div class="avatar-badge ${bottomPlayer.avatar || 'avatar1'}"></div>
            <div class="chess-player-meta">
              <span class="player-name">${escapeHtml(bottomPlayer.username)} ${isAr ? '(أنت)' : '(You)'}</span>
              <span class="player-color-tag">${colorLabel(bottomPlayer.color)}</span>
            </div>
          </div>
          <div class="chess-timer-badge" id="chess-timer-bottom" data-color="${bottomPlayer.color}" dir="ltr">
            ⏱ ${formatTime(bottomPlayer.timeLeft || 0)}
          </div>
        </div>
      </div>

      <!-- Pawn Promotion Modal -->
      <div id="chess-promotion-modal" class="wild-modal-backdrop">
        <div class="wild-modal-box">
          <h3>${isAr ? 'ترقية البيدق' : 'Pawn Promotion'}</h3>
          <p style="color: var(--text-muted); font-size: 0.85rem; margin-bottom: 1rem;">${isAr ? 'اختر القطعة التي تريد الترقية إليها:' : 'Choose a piece to promote to:'}</p>
          <div class="promotion-choices-grid">
            <button class="promo-btn" data-promo="q">♕ ${isAr ? 'وزير (Queen)' : 'Queen'}</button>
            <button class="promo-btn" data-promo="r">♖ ${isAr ? 'رخ (Rook)' : 'Rook'}</button>
            <button class="promo-btn" data-promo="b">♗ ${isAr ? 'فيل (Bishop)' : 'Bishop'}</button>
            <button class="promo-btn" data-promo="n">♘ ${isAr ? 'حصان (Knight)' : 'Knight'}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export default {
  renderChess,
  renderChessSquares,
  PIECE_SYMBOLS
};
