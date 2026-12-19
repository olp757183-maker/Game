/**
 * Draw & Guess (رسم وتخمين) Dedicated Renderer
 */

import { escapeHtml } from '../../js/utils.js';
import i18n from '../../js/language.js';

export const DRAW_PALETTE = [
  '#111827', '#ef4444', '#f97316', '#eab308',
  '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6',
  '#ec4899', '#78350f', '#9ca3af', '#ffffff'
];

export const BRUSH_SIZES = [
  { size: 3, label: 'S' },
  { size: 7, label: 'M' },
  { size: 14, label: 'L' },
  { size: 24, label: 'XL' }
];

export function renderDrawGame(state, options = {}) {
  if (!state) return '<div class="game-loading">جاري تحميل لعبة الرسم والتخمين...</div>';

  const isAr = i18n.getLanguage() === 'ar';
  const isDrawer = Boolean(state.isDrawer);
  const isSpectator = Boolean(state.isSpectator);
  const phase = state.phase || 'CHOOSING_WORD';
  const activeColor = options.brushColor || '#111827';
  const activeSize = options.brushSize || 7;
  const isEraser = Boolean(options.isEraser);

  // Word Banner HTML
  let wordBannerHtml = '';
  if (phase === 'CHOOSING_WORD') {
    wordBannerHtml = isDrawer
      ? `<span class="draw-word-badge">🎨 ${isAr ? 'اختر كلمة للرسم!' : 'Choose a word to draw!'}</span>`
      : `<span class="draw-word-badge">⏳ ${isAr ? `${escapeHtml(state.drawerUsername)} يختار كلمة...` : `${escapeHtml(state.drawerUsername)} is choosing a word...`}</span>`;
  } else if (phase === 'DRAWING') {
    if (isDrawer && state.secretWord) {
      wordBannerHtml = `
        <div class="draw-word-badge is-secret">
          <span>🎨 ${isAr ? 'ارسم:' : 'Draw:'}</span>
          <strong style="font-size: 1.25rem; letter-spacing: 0.5px;">${escapeHtml(state.secretWord)}</strong>
        </div>
      `;
    } else {
      wordBannerHtml = `
        <div class="draw-word-badge is-masked">
          <span class="masked-word-chars" dir="auto">${escapeHtml(state.maskedWord || '_ _ _')}</span>
          <span class="word-len-tag">(${state.wordLength || 0} ${isAr ? 'حروف' : 'letters'})</span>
        </div>
      `;
    }
  } else if (phase === 'TURN_END') {
    wordBannerHtml = `
      <div class="draw-word-badge is-revealed">
        <span>✅ ${isAr ? 'الكلمة كانت:' : 'The word was:'}</span>
        <strong>${escapeHtml(state.revealedWord || '')}</strong>
      </div>
    `;
  }

  // Sort players by score descending for live leaderboard
  const rankedPlayers = [...(state.players || [])].sort((a, b) => (b.score || 0) - (a.score || 0));

  return `
    <div class="game-container draw-game-container">
      <!-- Top HUD: Round, Word/Hint, Timer -->
      <div class="draw-hud-bar">
        <div class="draw-round-pill">
          🏁 ${isAr ? `الجولة ${state.currentRound || 1} / ${state.totalRounds || 3}` : `Round ${state.currentRound || 1} / ${state.totalRounds || 3}`}
        </div>

        <div class="draw-word-center">
          ${wordBannerHtml}
        </div>

        <div class="turn-timer-pill" id="draw-turn-timer" dir="ltr">
          ⏱ <span id="draw-turn-timer-val">--</span>s
        </div>
      </div>

      <!-- Canvas Stage Wrapper -->
      <div class="draw-canvas-wrapper">
        <canvas id="draw-canvas" class="draw-canvas ${isDrawer && phase === 'DRAWING' ? 'can-draw' : ''}" width="900" height="540"></canvas>

        <!-- Drawer Word Picker Overlay -->
        ${isDrawer && phase === 'CHOOSING_WORD' && (state.wordChoices || []).length > 0 ? `
          <div class="draw-overlay-card">
            <h3>🎨 ${isAr ? 'اختر الكلمة التي سترسمها:' : 'Choose a word to draw:'}</h3>
            <p class="draw-overlay-hint">${isAr ? 'ممنوع كتابة الحروف أو الأرقام داخل الرسمة!' : 'No letters or numbers allowed in your drawing!'}</p>
            <div class="draw-word-choices">
              ${state.wordChoices.map(w => `
                <button type="button" class="btn btn-lg btn-primary draw-word-choice-btn" data-word="${escapeHtml(w)}">
                  ${escapeHtml(w)}
                </button>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <!-- Turn End Reveal Overlay -->
        ${phase === 'TURN_END' ? `
          <div class="draw-overlay-card">
            <div style="font-size: 2rem;">🎉</div>
            <h3>${isAr ? 'انتهى الدور!' : 'Turn Complete!'}</h3>
            <p style="font-size: 1.2rem; margin: 0.5rem 0;">
              ${isAr ? 'الكلمة كانت:' : 'The word was:'}
              <strong style="color: var(--accent);">${escapeHtml(state.revealedWord || '')}</strong>
            </p>
            <div class="draw-turn-scores">
              ${(state.players || []).filter(p => (p.turnScore || 0) > 0).map(p => `
                <span class="badge badge-success">${escapeHtml(p.username)}: +${p.turnScore}</span>
              `).join('') || `<span style="color: var(--text-muted);">${isAr ? 'لم يخمّن أحد هذه الجولة' : 'Nobody guessed this turn'}</span>`}
            </div>
          </div>
        ` : ''}
      </div>

      <!-- Drawer Toolbar (Only visible to active Drawer during DRAWING) -->
      ${isDrawer && phase === 'DRAWING' ? `
        <div class="draw-toolbar">
          <div class="draw-palette">
            ${DRAW_PALETTE.map(c => `
              <button type="button" class="draw-color-swatch ${(!isEraser && activeColor === c) ? 'active' : ''}"
                data-color="${c}" style="background:${c};" title="${c}" aria-label="Color ${c}"></button>
            `).join('')}
          </div>

          <div class="draw-tools-right">
            <div class="draw-sizes">
              ${BRUSH_SIZES.map(b => `
                <button type="button" class="btn btn-xs ${activeSize === b.size ? 'btn-primary' : 'btn-outline'} draw-size-btn" data-size="${b.size}">
                  ${b.label}
                </button>
              `).join('')}
            </div>

            <button type="button" id="draw-eraser-btn" class="btn btn-xs ${isEraser ? 'btn-warning' : 'btn-outline'}" title="${isAr ? 'ممحاة' : 'Eraser'}">
              🧽 ${isAr ? 'ممحاة' : 'Eraser'}
            </button>
            <button type="button" id="draw-undo-btn" class="btn btn-xs btn-outline" title="${isAr ? 'تراجع' : 'Undo'}">
              ↩️ ${isAr ? 'تراجع' : 'Undo'}
            </button>
            <button type="button" id="draw-clear-btn" class="btn btn-xs btn-danger" title="${isAr ? 'مسح الكل' : 'Clear'}">
              🗑️ ${isAr ? 'مسح' : 'Clear'}
            </button>
          </div>
        </div>
      ` : ''}

      <!-- Guesser Status Hint (guessing happens directly in the Chat Sidebar) -->
      ${!isDrawer && !isSpectator && phase === 'DRAWING' && state.hasGuessed ? `
        <div class="draw-guessed-badge">✅ ${isAr ? 'أحسنت! لقد خمّنت الكلمة الصحيحة!' : 'Awesome! You guessed the word!'}</div>
      ` : ''}

      <!-- Live Scoreboard Strip -->
      <div class="draw-scoreboard-strip">
        ${rankedPlayers.map((p, idx) => `
          <div class="draw-player-chip ${p.isDrawer ? 'is-drawer' : ''} ${p.hasGuessed ? 'has-guessed' : ''}">
            <span class="draw-rank-num">#${idx + 1}</span>
            <div class="avatar-badge ${p.avatar || 'avatar1'}" style="width:26px;height:26px;"></div>
            <div class="draw-player-meta">
              <span class="draw-player-name">${escapeHtml(p.username)} ${p.isDrawer ? '✏️' : (p.hasGuessed ? '✅' : '')}</span>
              <span class="draw-player-pts">${p.score || 0} ${isAr ? 'نقطة' : 'pts'}</span>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

export default { renderDrawGame, DRAW_PALETTE, BRUSH_SIZES };
