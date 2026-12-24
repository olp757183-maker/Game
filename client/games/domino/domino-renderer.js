/**
 * Domino Dedicated Renderer
 * Domino tiles with authentic pips (dots), horizontal/vertical board chain, player hand & boneyard.
 */

import { escapeHtml } from '../../js/utils.js';
import i18n from '../../js/language.js';
import skinAssets from '../../js/skin-assets.js';

export function renderPips(num) {
  const n = parseInt(num, 10);
  if (isNaN(n) || n < 0) return '';
  const pipLayouts = {
    0: '',
    1: '<div class="pip center"></div>',
    2: '<div class="pip top-left"></div><div class="pip bottom-right"></div>',
    3: '<div class="pip top-left"></div><div class="pip center"></div><div class="pip bottom-right"></div>',
    4: '<div class="pip top-left"></div><div class="pip top-right"></div><div class="pip bottom-left"></div><div class="pip bottom-right"></div>',
    5: '<div class="pip top-left"></div><div class="pip top-right"></div><div class="pip center"></div><div class="pip bottom-left"></div><div class="pip bottom-right"></div>',
    6: '<div class="pip top-left"></div><div class="pip top-right"></div><div class="pip mid-left"></div><div class="pip mid-right"></div><div class="pip bottom-left"></div><div class="pip bottom-right"></div>'
  };
  return `<div class="pips-grid pips-${n}">${pipLayouts[n] || ''}</div>`;
}

export function renderBoardTile(tile, options = {}) {
  if (!tile) return '';
  const { skinId = null } = options;
  const leftVal = tile.placedLeft !== undefined ? tile.placedLeft : (tile.left !== undefined ? tile.left : 0);
  const rightVal = tile.placedRight !== undefined ? tile.placedRight : (tile.right !== undefined ? tile.right : 0);
  const isDouble = Boolean(tile.isDouble || leftVal === rightVal);
  const orientClass = isDouble ? 'tile-double tile-vertical' : 'tile-horizontal';

  const customImg = skinId ? skinAssets.getDominoTileAsset(skinId, tile) : null;
  if (customImg) {
    return `
      <div class="domino-tile board-tile ${orientClass} tile-custom" data-left="${leftVal}" data-right="${rightVal}" title="Domino [${leftVal}|${rightVal}]">
        <img src="${customImg}" class="domino-custom-img" alt="[${leftVal}|${rightVal}]" />
      </div>
    `;
  }

  return `
    <div class="domino-tile board-tile ${orientClass}" data-left="${leftVal}" data-right="${rightVal}" title="Domino [${leftVal}|${rightVal}]">
      <div class="tile-half half-top">${renderPips(leftVal)}</div>
      <div class="tile-divider"></div>
      <div class="tile-half half-bottom">${renderPips(rightVal)}</div>
    </div>
  `;
}

export function renderHandTile(tile, isMyTurn, isSelected = false, options = {}) {
  if (!tile) return '';
  const { skinId = null, isPlayable = null } = options;
  const leftVal = tile.left !== undefined ? tile.left : 0;
  const rightVal = tile.right !== undefined ? tile.right : 0;
  const playClass = isMyTurn && isPlayable !== null ? (isPlayable ? 'tile-playable' : 'tile-unplayable') : '';

  const customImg = skinId ? skinAssets.getDominoTileAsset(skinId, tile) : null;
  if (customImg) {
    return `
      <div class="domino-tile hand-tile ${isSelected ? 'selected' : ''} ${playClass} tile-custom"
           role="button"
           tabindex="${isMyTurn ? '0' : '-1'}"
           aria-pressed="${isSelected ? 'true' : 'false'}"
           aria-label="Domino [${leftVal}|${rightVal}]"
           data-id="${tile.id || ''}"
           data-left="${leftVal}"
           data-right="${rightVal}"
           title="Tile [${leftVal}|${rightVal}]">
        <img src="${customImg}" class="domino-custom-img" alt="[${leftVal}|${rightVal}]" />
      </div>
    `;
  }

  return `
    <div class="domino-tile hand-tile ${isSelected ? 'selected' : ''} ${playClass}"
         role="button"
         tabindex="${isMyTurn ? '0' : '-1'}"
         aria-pressed="${isSelected ? 'true' : 'false'}"
         aria-label="Domino [${leftVal}|${rightVal}]"
         data-id="${tile.id || ''}"
         data-left="${leftVal}"
         data-right="${rightVal}"
         title="Tile [${leftVal}|${rightVal}]">
      <div class="tile-half half-top">${renderPips(leftVal)}</div>
      <div class="tile-divider"></div>
      <div class="tile-half half-bottom">${renderPips(rightVal)}</div>
    </div>
  `;
}

export function renderDomino(state, options = {}) {
  if (typeof window !== 'undefined' && window.DEBUG_GAME) {
    console.log('[RENDER] Rendering Domino', state);
  }

  const isAr = i18n.getLanguage() !== 'en';
  if (!state) return `<div class="game-loading">${isAr ? 'جاري تحميل طاولة الدومينو...' : 'Loading Domino table...'}</div>`;

  const myId = state.myPlayerId;
  const isMyTurn = (state.currentTurnPlayerId === myId);
  const opponents = state.players.filter(p => p.id !== myId);
  const selectedTileId = options.selectedTileId || null;

  const selectedTile = (state.myHand || []).find(t => t.id === selectedTileId);
  const isBoardEmpty = (state.board || []).length === 0;
  const canLeft = selectedTile && (isBoardEmpty || selectedTile.left === state.leftEnd || selectedTile.right === state.leftEnd);
  const canRight = selectedTile && (isBoardEmpty || selectedTile.left === state.rightEnd || selectedTile.right === state.rightEnd);

  const isTilePlayable = (t) => isBoardEmpty || t.left === state.leftEnd || t.right === state.leftEnd || t.left === state.rightEnd || t.right === state.rightEnd;

  // Check if player has no playable tiles
  const hasPlayableTile = isBoardEmpty
    ? (state.myHand?.length > 0)
    : (state.myHand || []).some(isTilePlayable);

  const mySkin = state.room?.players?.find(p => p.id === myId)?.preferences?.gameSkins?.domino || state.preferences?.gameSkins?.domino || 'default';

  return `
    <div class="game-container domino-game-container skin-${mySkin}">
      <!-- Game Header / Ends & Boneyard Meta -->
      <div class="game-header">
        <div class="boneyard-pill ${isMyTurn && state.boneyardCount > 0 && !hasPlayableTile ? 'can-draw-boneyard pulse-glow' : ''}"
             id="domino-boneyard-slot"
             role="button"
             tabindex="${isMyTurn && state.boneyardCount > 0 ? '0' : '-1'}"
             title="${isMyTurn && state.boneyardCount > 0 ? (isAr ? 'اضغط هنا لسحب قطعة من المخزن' : 'Click to draw from boneyard') : (isAr ? 'مخزن السحب' : 'Boneyard')}">
          <span class="badge badge-info">🁢 ${i18n.t('dominoBoneyard') || (isAr ? 'المخزن' : 'Boneyard')}: <strong>${state.boneyardCount}</strong></span>
        </div>

        <div class="ends-tracker" dir="ltr">
          <span class="end-tag left-end ${canLeft ? 'end-target-legal pulse-target' : ''}"
                id="domino-target-left"
                data-side="left"
                role="button"
                tabindex="${canLeft ? '0' : '-1'}"
                title="${canLeft ? (isAr ? 'اضغط لوضع القطعة على الطرف الأيسر' : 'Click to place tile on left end') : (isAr ? 'الطرف الأيسر' : 'Left End')}">
            ◀ ${isAr ? 'يسار' : 'Left'}: <strong>${state.leftEnd ?? '-'}</strong>
          </span>
          <span class="end-tag right-end ${canRight ? 'end-target-legal pulse-target' : ''}"
                id="domino-target-right"
                data-side="right"
                role="button"
                tabindex="${canRight ? '0' : '-1'}"
                title="${canRight ? (isAr ? 'اضغط لوضع القطعة على الطرف الأيمن' : 'Click to place tile on right end') : (isAr ? 'الطرف الأيمن' : 'Right End')}">
            ${isAr ? 'يمين' : 'Right'}: <strong>${state.rightEnd ?? '-'}</strong> ▶
          </span>
        </div>

        <div class="game-status-badge ${isMyTurn ? 'my-turn' : ''}">
          ${isMyTurn ? `🟢 ${i18n.t('yourTurn')}` : `🕒 ${i18n.t('waitingTurn')}`}
        </div>

        <div class="turn-timer-pill" id="domino-turn-timer" dir="ltr">
          ⏱ <span id="domino-turn-timer-val">--</span>s
        </div>
      </div>

      <!-- Opponents Area -->
      <div class="opponent-area">
        ${opponents.map(opp => {
          const isOppTurn = (opp.id === state.currentTurnPlayerId);
          return `
            <div class="opponent-box ${isOppTurn ? 'active-turn' : ''}">
              <div class="opponent-meta">
                <div class="avatar-badge ${opp.avatar || 'avatar1'}"></div>
                <div class="opponent-info">
                  <span class="opponent-name">${escapeHtml(opp.username)}</span>
                  <span class="opponent-card-count">🁢 ${opp.tileCount} ${isAr ? 'قطع' : 'tiles'}</span>
                  <span class="score-pill">${isAr ? 'النقاط' : 'Score'}: ${opp.score}</span>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>

      <!-- Center Board: Domino Chain -->
      <div class="game-board domino-center-table">
        <div class="domino-chain-scroll" dir="ltr">
          <div class="domino-chain" id="domino-chain-container" dir="ltr">
            ${canLeft && !isBoardEmpty ? `<div class="chain-drop-zone drop-left" data-side="left" role="button" tabindex="0" title="${isAr ? 'ضع هنا (يسار)' : 'Place here (Left)'}">◀</div>` : ''}
            ${isBoardEmpty ? `
              <div class="empty-table-placeholder ${selectedTile ? 'can-drop-first' : ''}" id="domino-empty-table" title="${isAr ? 'اضغط هنا لوضع أول قطعة' : 'Click to place first tile'}">
                <span>🁢 ${selectedTile ? (isAr ? 'اضغط هنا لوضع أول قطعة دومينو!' : 'Click here to place the first tile!') : (isAr ? 'اختر قطعة من يدك لبدء السلسلة!' : 'Select a tile from your hand to start!')}</span>
              </div>
            ` : state.board.map(t => renderBoardTile(t, { skinId: mySkin })).join('')}
            ${canRight && !isBoardEmpty ? `<div class="chain-drop-zone drop-right" data-side="right" role="button" tabindex="0" title="${isAr ? 'ضع هنا (يمين)' : 'Place here (Right)'}">▶</div>` : ''}
          </div>
        </div>
      </div>

      <!-- Contextual Turn Bar (No standalone action buttons) -->
      <div class="game-actions domino-direct-actions">
        ${isMyTurn && !hasPlayableTile && state.boneyardCount === 0 ? `
          <button id="domino-pass-chip" class="btn btn-sm btn-outline domino-pass-chip pulse-glow">
            ⏭ ${i18n.t('dominoPassBtn') || (isAr ? 'تمرير الدور (لا توجد حركة)' : 'Pass Turn (No Moves)')}
          </button>
        ` : ''}
      </div>

      <!-- Player Hand Area -->
      <div class="player-area">
        <div class="player-hand-label">
          <span>${isAr ? `قطعك (${state.myHand?.length || 0})` : `Your Tiles (${state.myHand?.length || 0})`}</span>
        </div>
        <div class="player-hand domino-hand-scroll" id="domino-hand-container">
          ${(state.myHand || []).map(t => renderHandTile(t, isMyTurn, t.id === selectedTileId, { skinId: mySkin, isPlayable: isTilePlayable(t) })).join('')}
        </div>
      </div>

      <!-- Pick Side Modal (when tile can be played on both Left and Right) -->
      <div id="domino-side-modal" class="wild-modal-backdrop" aria-hidden="true">
        <div class="wild-modal-box">
          <h3 data-i18n="dominoPickSide">${i18n.t('dominoPickSide') || (isAr ? 'اختر طرف اللعب' : 'Choose Side')}</h3>
          <p style="color: var(--text-muted); font-size: 0.85rem; margin-bottom: 1rem;">${isAr ? 'هذه القطعة تطابق كلا طرفي السلسلة، أين تريد وضعها؟' : 'This tile matches both ends of the chain. Where would you like to place it?'}</p>
          <div class="domino-side-btn-group" dir="ltr">
            <button class="btn btn-info side-pick-btn" data-side="left">◀ ${i18n.t('dominoLeft') || (isAr ? 'اليسار' : 'Left')} (${state.leftEnd})</button>
            <button class="btn btn-primary side-pick-btn" data-side="right">${i18n.t('dominoRight') || (isAr ? 'اليمين' : 'Right')} (${state.rightEnd}) ▶</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export default {
  renderDomino,
  renderBoardTile,
  renderHandTile,
  renderPips
};
