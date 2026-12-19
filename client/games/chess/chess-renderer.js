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

  for (const r of rowIndices) {
    for (const c of colIndices) {
      const isDark = (r + c) % 2 === 1;
      const piece = board[r]?.[c];
      const isSelected = selectedSquare && selectedSquare.row === r && selectedSquare.col === c;
      const isCheckSquare = state.inCheck && piece && piece.type === 'k' && piece.color === turnColor;
      const isLegalDest = legalDestinations.some(d => d.row === r && d.col === c);

      let pieceHtml = '';
      if (piece) {
        const customPieceImg = skinId ? skinAssets.getChessPieceAsset(skinId, piece) : null;
        if (customPieceImg) {
          pieceHtml = `<span class="chess-piece piece-${piece.color} piece-custom"><img src="${customPieceImg}" alt="${piece.color}_${piece.type}" class="chess-piece-img" /></span>`;
        } else {
          const sym = PIECE_SYMBOLS[piece.color]?.[piece.type] || '';
          pieceHtml = `<span class="chess-piece piece-${piece.color}">${sym}</span>`;
        }
      }

      let indicatorHtml = '';
      if (isLegalDest) {
        if (piece) {
          indicatorHtml = '<span class="legal-capture-ring"></span>';
        } else {
          indicatorHtml = '<span class="legal-move-dot"></span>';
        }
      }

      const squareImg = skinId ? skinAssets.getChessSquareAsset(skinId, isDark) : null;
      const squareStyle = squareImg ? `style="background-image: url('${squareImg}'); background-size: cover; background-position: center;"` : '';

      html += `
        <div class="chess-square ${isDark ? 'square-dark' : 'square-light'}
                    ${isSelected ? 'square-selected' : ''}
                    ${isCheckSquare ? 'square-check' : ''}
                    ${isLegalDest ? 'square-legal-move' : ''}"
             data-row="${r}"
             data-col="${c}"
             ${squareStyle}
             title="Square ${String.fromCharCode(97 + c)}${8 - r}${isLegalDest ? ' (حركة قانونية متاحة)' : ''}">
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

  const whitePlayer = state.players?.find(p => p.color === 'w') || { username: 'White', timeLeft: 300 };
  const blackPlayer = state.players?.find(p => p.color === 'b') || { username: 'Black', timeLeft: 300 };

  const topPlayer = isFlipped ? whitePlayer : blackPlayer;
  const bottomPlayer = isFlipped ? blackPlayer : whitePlayer;
  const mySkin = state.room?.players?.find(p => p.id === myId)?.preferences?.gameSkins?.chess || state.preferences?.gameSkins?.chess || 'default';

  return `
    <div class="game-container chess-game-container skin-${mySkin}">
      <!-- Top Opponent Strip -->
      <div class="game-header chess-player-strip ${topPlayer.color === turnColor ? 'active-clock' : ''}">
        <div class="player-info-wrap">
          <div class="avatar-badge ${topPlayer.avatar || 'avatar1'}"></div>
          <div>
            <span class="player-name">${escapeHtml(topPlayer.username)}</span>
            <span class="player-color-tag">(${topPlayer.color === 'w' ? 'White / أبيض' : 'Black / أسود'})</span>
          </div>
        </div>
        <div class="chess-timer-badge" id="chess-timer-top" data-color="${topPlayer.color}">
          ⏱ ${formatTime(topPlayer.timeLeft || 0)}
        </div>
      </div>

      <!-- Center Board Stage -->
      <div class="game-board chess-center-board">
        <div class="chess-grid-wrapper">
          <div class="chess-board ${isFlipped ? 'board-flipped' : ''}" id="chess-board-grid">
            ${renderChessSquares(state, { isFlipped, selectedSquare, legalDestinations, skinId: mySkin })}
          </div>
        </div>
      </div>

      <!-- Bottom Player Strip -->
      <div class="player-area chess-player-strip ${bottomPlayer.color === turnColor ? 'active-clock' : ''}">
        <div class="player-info-wrap">
          <div class="avatar-badge ${bottomPlayer.avatar || 'avatar1'}"></div>
          <div>
            <span class="player-name">${escapeHtml(bottomPlayer.username)} (أنت)</span>
            <span class="player-color-tag">(${bottomPlayer.color === 'w' ? 'White / أبيض' : 'Black / أسود'})</span>
          </div>
        </div>
        <div class="chess-timer-badge" id="chess-timer-bottom" data-color="${bottomPlayer.color}">
          ⏱ ${formatTime(bottomPlayer.timeLeft || 0)}
        </div>
      </div>

      <!-- Game Status & Action Controls -->
      <div class="game-actions chess-actions-bar">
        <div class="chess-status-pill">
          ${state.inCheck ? `<span class="badge badge-danger">⚠️ ${i18n.t('chessCheck') || 'كش ملك (Check!)'}</span>` : ''}
          <span class="turn-status-banner ${isMyTurn ? 'my-turn-banner' : ''}">
            ${isMyTurn ? `🟢 ${i18n.t('yourTurn')}!` : `🕒 ${i18n.t('waitingTurn')}`}
          </span>
        </div>

        <div class="chess-btn-group">
          ${state.drawOfferedBy && state.drawOfferedBy !== myId ? `
            <button id="chess-accept-draw-btn" class="btn btn-sm btn-success">
              ✓ ${i18n.getLanguage() === 'ar' ? 'قبول التعادل' : 'Accept Draw'}
            </button>
            <button id="chess-decline-draw-btn" class="btn btn-sm btn-outline">
              ✕ ${i18n.getLanguage() === 'ar' ? 'رفض التعادل' : 'Decline Draw'}
            </button>
          ` : `
            <button id="chess-draw-btn" class="btn btn-sm btn-outline" ${!isMyTurn ? 'disabled' : ''}>
              🤝 ${i18n.t('chessDrawOfferBtn') || 'عرض تعادل'}
            </button>
          `}
          <button id="chess-resign-btn" class="btn btn-sm btn-danger">
            🏳️ ${i18n.t('chessResignBtn') || 'استسلام'}
          </button>
        </div>
      </div>

      <!-- Captured Pieces, Material Diff & Algebraic Move History -->
      ${(() => {
        const capW = state.capturedPieces?.w || [];
        const capB = state.capturedPieces?.b || [];
        const adv = state.materialAdvantage || 0;
        const wIcons = capW.map(t => PIECE_SYMBOLS['b_' + t] || '').join(' ');
        const bIcons = capB.map(t => PIECE_SYMBOLS['w_' + t] || '').join(' ');
        const moves = state.moveHistory || [];
        const pairs = [];
        for (let i = 0; i < moves.length; i += 2) {
          pairs.push({
            num: Math.floor(i / 2) + 1,
            w: moves[i]?.notation || '',
            b: moves[i + 1]?.notation || ''
          });
        }
        const isAr = i18n.getLanguage() === 'ar';
        return `
          <div class="chess-meta-extras">
            <div class="chess-captured-row">
              <div class="captured-group">
                <span class="captured-label">⬜ ${isAr ? 'أسر الأبيض:' : 'White captured:'}</span>
                <span class="captured-icons">${wIcons || '—'}</span>
                ${adv > 0 ? `<span class="material-adv-badge">+${adv}</span>` : ''}
              </div>
              <div class="captured-group">
                <span class="captured-label">⬛ ${isAr ? 'أسر الأسود:' : 'Black captured:'}</span>
                <span class="captured-icons">${bIcons || '—'}</span>
                ${adv < 0 ? `<span class="material-adv-badge">+${Math.abs(adv)}</span>` : ''}
              </div>
            </div>
            ${pairs.length > 0 ? `
              <div class="chess-notation-panel">
                <div class="notation-title">📝 ${isAr ? 'سجل الحركات' : 'Move History'}</div>
                <div class="notation-list" dir="ltr">
                  ${pairs.map(p => `<span class="notation-pair"><strong>${p.num}.</strong> ${escapeHtml(p.w)} ${escapeHtml(p.b)}</span>`).join(' ')}
                </div>
              </div>
            ` : ''}
          </div>
        `;
      })()}

      <!-- Pawn Promotion Modal -->
      <div id="chess-promotion-modal" class="wild-modal-backdrop">
        <div class="wild-modal-box">
          <h3>ترقية البيدق (Pawn Promotion)</h3>
          <p style="color: var(--text-muted); font-size: 0.85rem; margin-bottom: 1rem;">اختر القطعة التي تريد الترقية إليها:</p>
          <div class="promotion-choices-grid">
            <button class="promo-btn" data-promo="q">♕ Queen (وزير)</button>
            <button class="promo-btn" data-promo="r">♖ Rook (قلعة)</button>
            <button class="promo-btn" data-promo="b">♗ Bishop (فيل)</button>
            <button class="promo-btn" data-promo="n">♘ Knight (حصان)</button>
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
