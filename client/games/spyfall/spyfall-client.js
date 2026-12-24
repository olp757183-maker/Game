/**
 * Spyfall / برا السالفة — Client Game Controller
 * Features:
 * - Screen-safe Secret Role Card (tap to reveal / tap to hide)
 * - Countdown timer (MM:SS)
 * - Dual-mode Q&A tracker (works seamlessly for both Discord/WhatsApp voice & in-game text)
 * - Interactive 24-topic category grid with local cross-out notes
 * - Spy instant guess modal with confirmation
 * - Full Voting screen with live voter progress & dramatic round reveal
 */

import socket from '../../js/socket.js';
import i18n from '../../js/language.js';
import { sfx, showToast, escapeHtml } from '../../js/utils.js';
import GameTimer from '../../js/timer.js';

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export class SpyfallClient {
  constructor(containerElement, roomId) {
    this.container = containerElement;
    this.roomId = roomId;
    this.state = null;
    this.activeGameId = null;
    this.activeRound = 0;

    // Local UI state preserved across socket updates
    this.cardRevealed = false;
    this.crossedItemIds = new Set();
    this.selectedTargetId = null;
    this.draftQuestion = '';
    this.draftAnswer = '';
    this.spyGuessModalOpen = false;
    this.pendingSpyGuessId = null;

    this.gameTimer = new GameTimer({
      onTick: ({ remainingSec }) => {
        this.updateTimerDisplay(remainingSec);
      }
    });

    this._onLangChange = () => {
      if (this.state) this.render();
    };
    window.addEventListener('languageChanged', this._onLangChange);
  }

  isAr() {
    return i18n.getLanguage() === 'ar';
  }

  itemLabel(item) {
    if (!item) return '';
    return this.isAr() ? (item.ar || item.en) : (item.en || item.ar);
  }

  categoryLabel(cat) {
    if (!cat) return '';
    return this.isAr() ? (cat.nameAr || cat.nameEn) : (cat.nameEn || cat.nameAr);
  }

  updateTimerDisplay(remainingSec) {
    const pill = this.container.querySelector('#spy-timer-pill');
    const val = this.container.querySelector('#spy-timer-val');
    if (!pill || !val) return;
    val.textContent = formatMMSS(remainingSec);
    pill.classList.toggle('urgent', remainingSec > 0 && remainingSec <= 30);
  }

  handleActionError(err) {
    const msg = this.isAr()
      ? (err?.messageAr || err?.messageEn || 'حركة غير صالحة')
      : (err?.messageEn || err?.messageAr || 'Invalid action');
    showToast(msg, 'warning');
  }

  update(gameState) {
    if (!gameState) return;
    const prevPhase = this.state?.phase;

    // Reset secret card concealment & local scratchpad on new game or new round
    if (gameState.gameId !== this.activeGameId || gameState.round !== this.activeRound) {
      this.activeGameId = gameState.gameId;
      this.activeRound = gameState.round;
      this.cardRevealed = false;
      this.crossedItemIds.clear();
      this.selectedTargetId = null;
      this.draftQuestion = '';
      this.draftAnswer = '';
      this.spyGuessModalOpen = false;
      this.pendingSpyGuessId = null;
    }

    if (prevPhase && prevPhase !== gameState.phase) {
      if (gameState.phase === 'VOTING') {
        sfx.turnAlert();
      } else if (gameState.phase === 'ROUND_END' || gameState.phase === 'FINISHED') {
        this.spyGuessModalOpen = false;
        sfx.winFanfare();
      }
    }

    this.state = gameState;
    this.render();

    if (gameState.status === 'PLAYING' && gameState.turnDeadline > 0) {
      this.gameTimer.start({
        serverTime: gameState.serverTime,
        turnDeadline: gameState.turnDeadline,
        turnDuration: 0,
        turnNumber: `${gameState.round}_${gameState.phase}`
      });
    } else {
      this.gameTimer.stop();
    }
  }

  destroy() {
    if (this.gameTimer) this.gameTimer.destroy();
    window.removeEventListener('languageChanged', this._onLangChange);
  }

  getReasonText(outcome) {
    if (!outcome) return '';
    const ar = this.isAr();
    switch (outcome.reason) {
      case 'SPY_CAUGHT':
        return ar
          ? `✅ تم كشف الجاسوس (${outcome.spyName}) بالتصويت!`
          : `✅ The Spy (${outcome.spyName}) was caught by vote!`;
      case 'WRONG_ACCUSATION':
        return ar
          ? `❌ صوّت اللاعبون لشخص بريء (${outcome.accusedName}) — نجا الجاسوس!`
          : `❌ Players voted out an innocent (${outcome.accusedName}) — Spy escapes!`;
      case 'VOTE_TIE':
        return ar
          ? '⚖️ تعادل في الأصوات — لم يتم كشف الجاسوس!'
          : '⚖️ Vote ended in a tie — The Spy escapes!';
      case 'SPY_GUESSED_CORRECT':
        return ar
          ? `🎯 خمّن الجاسوس الكلمة السرية (${this.itemLabel(outcome.spyGuessedItem)}) بنجاح!`
          : `🎯 The Spy correctly guessed the secret word (${this.itemLabel(outcome.spyGuessedItem)})!`;
      case 'SPY_GUESSED_WRONG':
        return ar
          ? `💥 أخطأ الجاسوس وخمّن (${this.itemLabel(outcome.spyGuessedItem)}) — فاز اللاعبون!`
          : `💥 The Spy guessed wrong (${this.itemLabel(outcome.spyGuessedItem)}) — Citizens win!`;
      case 'SPY_LEFT':
        return ar ? '🚪 غادر الجاسوس الغرفة!' : '🚪 The Spy left the room!';
      default:
        return '';
    }
  }

  render() {
    if (!this.state) return;
    const s = this.state;
    const ar = this.isAr();
    const isSpec = Boolean(s.isSpectator);
    const isSpy = s.myRole === 'SPY';
    const isRevealedPhase = s.phase === 'ROUND_END' || s.phase === 'FINISHED';
    const remainingInitial = s.turnDeadline ? Math.max(0, Math.ceil((s.turnDeadline - (s.serverTime || Date.now())) / 1000)) : 0;

    // Preserve active input focus, value & caret position before re-render
    const activeEl = document.activeElement;
    const focusedInputId = (activeEl && (activeEl.id === 'spy-question-input' || activeEl.id === 'spy-answer-input')) ? activeEl.id : null;
    const focusedSelStart = focusedInputId ? activeEl.selectionStart : null;
    const focusedSelEnd = focusedInputId ? activeEl.selectionEnd : null;

    const existingQInput = this.container.querySelector('#spy-question-input');
    if (existingQInput) this.draftQuestion = existingQInput.value;
    const existingAInput = this.container.querySelector('#spy-answer-input');
    if (existingAInput) this.draftAnswer = existingAInput.value;

    const catIcon = s.category?.icon || '🕵️';
    const catName = this.categoryLabel(s.category);

    // 1. Secret Identity Card HTML
    const secretCardHtml = this.buildSecretCardHtml(s);

    // 2. Main Interactive Phase Body (QUESTIONING / VOTING / REVEAL)
    let phasePanelHtml = '';
    if (s.phase === 'QUESTIONING') {
      const asker = s.players?.find(p => p.id === s.currentAskerId);
      const target = s.players?.find(p => p.id === s.currentTargetId);
      const amAsker = !isSpec && s.myPlayerId === s.currentAskerId && !s.currentTargetId;
      const amTarget = !isSpec && s.myPlayerId === s.currentTargetId;

      const askablePlayers = (s.players || []).filter(p =>
        p.id !== s.myPlayerId && !(s.players.length >= 3 && s.lastAskerId && p.id === s.lastAskerId)
      );
      if (amAsker && (!this.selectedTargetId || !askablePlayers.some(p => p.id === this.selectedTargetId))) {
        this.selectedTargetId = askablePlayers[0]?.id || null;
      }

      phasePanelHtml = `
        <div class="spy-phase-card">
          <div class="spy-turn-banner">
            ${target
              ? (ar
                  ? `💬 <strong>${escapeHtml(asker?.username || '')}</strong> يسأل <strong>${escapeHtml(target.username)}</strong>...`
                  : `💬 <strong>${escapeHtml(asker?.username || '')}</strong> is asking <strong>${escapeHtml(target.username)}</strong>...`)
              : (ar
                  ? `🎤 دور <strong>${escapeHtml(asker?.username || '')}</strong> لطرح سؤال على أحد اللاعبين`
                  : `🎤 <strong>${escapeHtml(asker?.username || '')}</strong>'s turn to ask a question`)}
          </div>

          ${amAsker ? `
            <div class="spy-ask-box">
              <div class="spy-sub-label">${ar ? 'اختر اللاعب الذي ستسأله:' : 'Choose a player to ask:'}</div>
              <div class="spy-target-pills">
                ${askablePlayers.map(p => `
                  <button type="button" class="spy-target-pill ${this.selectedTargetId === p.id ? 'active' : ''}" data-target-id="${p.id}">
                    ${escapeHtml(p.username)}
                  </button>
                `).join('')}
              </div>
              <div class="spy-qa-input-row">
                <input type="text" id="spy-question-input" class="form-control" maxlength="180"
                  placeholder="${ar ? 'اكتب سؤالك هنا (أو اسأله صوتياً واضغط تمرير الدور)...' : 'Type your question (or ask on voice and pass turn)...'}"
                  value="${escapeHtml(this.draftQuestion)}">
                <button type="button" id="spy-send-question-btn" class="btn btn-primary btn-sm">❓ ${ar ? 'طرح السؤال' : 'Ask'}</button>
                <button type="button" id="spy-pass-voice-btn" class="btn btn-outline btn-sm" title="${ar ? 'مناسب للعب الصوتي عبر ديسكورد/واتساب' : 'Great for Discord/WhatsApp voice play'}">🎙️ ${ar ? 'سألت صوتياً' : 'Voice Pass'}</button>
              </div>
            </div>
          ` : ''}

          ${amTarget ? `
            <div class="spy-answer-box">
              ${s.qaLog?.[0]?.question ? `<div class="spy-current-q">"${escapeHtml(s.qaLog[0].question)}"</div>` : ''}
              <div class="spy-qa-input-row">
                <input type="text" id="spy-answer-input" class="form-control" maxlength="180"
                  placeholder="${ar ? 'اكتب إجابتك هنا (اختياري)...' : 'Type your answer (optional)...'}"
                  value="${escapeHtml(this.draftAnswer)}">
                <button type="button" id="spy-send-answer-btn" class="btn btn-primary btn-sm" style="background:#10b981;">✅ ${ar ? 'أجبت — دوري بالسؤال' : 'Answered — My Turn'}</button>
              </div>
            </div>
          ` : ''}

          ${(s.qaLog && s.qaLog.length > 0) ? `
            <div class="spy-qa-log">
              ${s.qaLog.slice(0, 6).map(entry => `
                <div class="spy-qa-item">
                  <span class="spy-qa-who"><strong>${escapeHtml(entry.askerName)}</strong> ➔ <strong>${escapeHtml(entry.targetName)}</strong></span>
                  ${entry.question ? `<span class="spy-qa-q">«${escapeHtml(entry.question)}»</span>` : `<span class="spy-qa-verbal">🎙️ ${ar ? 'سؤال صوتي' : 'Voice Q'}</span>`}
                  ${entry.answer ? `<span class="spy-qa-a">↳ ${escapeHtml(entry.answer)}</span>` : ''}
                </div>
              `).join('')}
            </div>
          ` : `
            <div class="spy-qa-empty">${ar ? '💡 نصيحة: اسأل أسئلة غير مباشرة مثل "هل نذهب هنا في الإجازة؟" أو "هل تحتاج تذكرة؟"' : '💡 Tip: Ask subtle questions like "Do people dress casually here?"'}</div>
          `}
        </div>
      `;
    } else if (s.phase === 'VOTING') {
      const suspectObj = s.players?.find(p => p.id === s.nominatedSuspectId);
      phasePanelHtml = `
        <div class="spy-phase-card spy-voting-card">
          <div class="spy-voting-header">
            <div>
              <h3 style="margin:0;color:#fbbf24;">🗳️ ${ar ? 'مرحلة التصويت — من هو الجاسوس؟' : 'Voting Phase — Who is the Spy?'}</h3>
              <p style="margin:0.25rem 0 0;font-size:0.85rem;color:var(--text-muted);">
                ${s.voteCallerName
                  ? (ar ? `أوقف ${escapeHtml(s.voteCallerName)} اللعب للتصويت` : `${escapeHtml(s.voteCallerName)} called for a vote`)
                  : (ar ? '⏰ انتهى الوقت! حان وقت كشف الجاسوس' : '⏰ Time is up! Vote for the Spy!')}
                ${suspectObj ? ` • ${ar ? 'المشتبه به:' : 'Suspect:'} <strong>${escapeHtml(suspectObj.username)}</strong>` : ''}
              </p>
            </div>
            <span class="spy-vote-progress">${s.votedCount || 0} / ${s.totalVoters || s.players.length} ${ar ? 'صوّتوا' : 'voted'}</span>
          </div>

          <div class="spy-vote-grid">
            ${(s.players || []).map(p => {
              const isMe = p.id === s.myPlayerId;
              const isMyVote = s.myVoteTargetId === p.id;
              return `
                <div class="spy-vote-player-card ${isMyVote ? 'selected' : ''}">
                  <div class="spy-vote-player-info">
                    <div class="avatar-badge ${p.avatar || 'avatar1'}"></div>
                    <div>
                      <div class="spy-vote-name">${escapeHtml(p.username)} ${isMe ? `<small>(${ar ? 'أنت' : 'You'})</small>` : ''}</div>
                      <div class="spy-vote-status">${p.hasVoted ? (ar ? '✅ صوّت' : '✅ Voted') : (ar ? '⏳ بانتظار صوته' : '⏳ Thinking...')}</div>
                    </div>
                  </div>
                  ${(!isSpec && !isMe) ? `
                    <button type="button" class="btn btn-sm ${isMyVote ? 'btn-primary' : 'btn-outline'} spy-cast-vote-btn" data-target-id="${p.id}">
                      ${isMyVote ? (ar ? '✓ تم اختياره' : '✓ Voted') : (ar ? '🗳️ صوّت' : '🗳️ Vote')}
                    </button>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    } else if (isRevealedPhase && s.roundOutcome) {
      const out = s.roundOutcome;
      const spyWon = out.winningSide === 'SPY';
      phasePanelHtml = `
        <div class="spy-phase-card spy-reveal-card ${spyWon ? 'spy-win' : 'citizens-win'}">
          <div class="spy-reveal-title">${spyWon ? (ar ? '🕵️ فاز الجاسوس!' : '🕵️ The Spy Wins!') : (ar ? '👥 فاز اللاعبون!' : '👥 Citizens Win!')}</div>
          <p class="spy-reveal-reason">${escapeHtml(this.getReasonText(out))}</p>
          <div class="spy-reveal-facts">
            <div class="spy-fact-pill"><span>🕵️ ${ar ? 'الجاسوس:' : 'The Spy:'}</span> <strong>${escapeHtml(out.spyName)}</strong></div>
            <div class="spy-fact-pill"><span>🎯 ${ar ? 'الكلمة السرية:' : 'Secret Word:'}</span> <strong>${escapeHtml(this.itemLabel(out.secretItem))}</strong></div>
          </div>
          ${(out.voteBreakdown && out.voteBreakdown.length > 0) ? `
            <div class="spy-vote-breakdown">
              ${out.voteBreakdown.map(v => `
                <span class="spy-vote-chip">${escapeHtml(v.voterName)} ➔ <strong>${escapeHtml(v.targetName)}</strong></span>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }

    // 3. Possible Topics Grid (Always visible so Spy can blend in & guess, Citizens can cross out!)
    const topicsHtml = `
      <div class="spy-topics-panel">
        <div class="spy-topics-header">
          <strong>${catIcon} ${ar ? `قائمة مواضيع فئة "${catName}" (${(s.possibleItems || []).length})` : `"${catName}" Possible Topics (${(s.possibleItems || []).length})`}</strong>
          <span class="spy-topics-tip">${ar ? 'اضغط على أي كلمة لشطبها كملاحظة شخصية' : 'Click any item to cross it out locally'}</span>
        </div>
        <div class="spy-topics-grid">
          ${(s.possibleItems || []).map(it => {
            const crossed = this.crossedItemIds.has(it.id);
            const isSecretRevealed = isRevealedPhase && s.secretItem && s.secretItem.id === it.id;
            return `
              <button type="button" class="spy-topic-chip ${crossed ? 'crossed' : ''} ${isSecretRevealed ? 'is-secret-match' : ''}" data-item-id="${it.id}">
                ${escapeHtml(this.itemLabel(it))}
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;

    // 4. Spy Guess Modal (Only for Spy when opened)
    const spyModalHtml = (this.spyGuessModalOpen && isSpy && !isRevealedPhase) ? `
      <div class="spy-guess-backdrop" id="spy-guess-backdrop">
        <div class="spy-guess-modal">
          <div class="spy-guess-header">
            <h3 style="margin:0;color:#fbbf24;">🕵️ ${ar ? 'كشف الكلمة السرية (فرصة واحدة!)' : 'Guess the Secret Topic (One Shot!)'}</h3>
            <button type="button" id="spy-close-guess-btn" class="btn btn-xs btn-outline">✕</button>
          </div>
          <p style="font-size:0.85rem;color:var(--text-muted);margin:0.4rem 0 0.85rem;">
            ${ar ? 'اختر الكلمة التي تعتقد أنها السرية. إذا أصبت تفوز فوراً، وإذا أخطأت تخسر الجولة!' : 'Pick the secret topic. Correct = instant win; Wrong = instant loss!'}
          </p>
          <div class="spy-guess-grid">
            ${(s.possibleItems || []).map(it => `
              <button type="button" class="spy-guess-choice ${this.pendingSpyGuessId === it.id ? 'selected' : ''}" data-guess-id="${it.id}">
                ${escapeHtml(this.itemLabel(it))}
              </button>
            `).join('')}
          </div>
          <div class="spy-guess-footer">
            <button type="button" id="spy-cancel-guess-btn" class="btn btn-outline btn-sm">${ar ? 'إلغاء' : 'Cancel'}</button>
            <button type="button" id="spy-confirm-guess-btn" class="btn btn-primary btn-sm" style="background:#ef4444;" ${!this.pendingSpyGuessId ? 'disabled' : ''}>
              🎯 ${ar ? 'تأكيد التخمين وإيقاف اللعبة' : 'Confirm Guess & Stop Game'}
            </button>
          </div>
        </div>
      </div>
    ` : '';

    this.container.innerHTML = `
      <div class="spyfall-game-container" dir="${ar ? 'rtl' : 'ltr'}">
        <!-- Top HUD -->
        <div class="spy-top-bar">
          <div class="spy-top-left">
            <span class="spy-cat-badge">${catIcon} ${escapeHtml(catName)}</span>
            ${s.totalRounds > 1 ? `<span class="spy-round-badge">${ar ? `الجولة ${s.round}/${s.totalRounds}` : `Round ${s.round}/${s.totalRounds}`}</span>` : ''}
            <span class="spy-timer-pill ${remainingInitial > 0 && remainingInitial <= 30 ? 'urgent' : ''}" id="spy-timer-pill" dir="ltr">
              ⏱ <span id="spy-timer-val">${formatMMSS(remainingInitial)}</span>
            </span>
          </div>
          <div class="spy-top-actions">
            ${(!isSpec && s.phase === 'QUESTIONING') ? `
              <button type="button" id="spy-call-vote-btn" class="btn btn-sm btn-outline" style="border-color:#f59e0b;color:#fbbf24;">
                🛑 ${ar ? 'إيقاف / تصويت' : 'Stop & Vote'}
              </button>
            ` : ''}
            ${(!isSpec && isSpy && (s.phase === 'QUESTIONING' || s.phase === 'VOTING')) ? `
              <button type="button" id="spy-open-guess-btn" class="btn btn-sm btn-primary" style="background:#ef4444;${this.cardRevealed ? '' : 'display:none;'}">
                🕵️ ${ar ? 'تخمين الكلمة' : 'Guess Word'}
              </button>
            ` : ''}
          </div>
        </div>

        <div id="spy-secret-card-slot">${secretCardHtml}</div>
        ${phasePanelHtml}
        ${topicsHtml}
        ${spyModalHtml}
      </div>
    `;

    this.bindDOMEvents();

    // Restore focus & cursor seamlessly if user was typing a question/answer
    if (focusedInputId) {
      const restored = this.container.querySelector(`#${focusedInputId}`);
      if (restored) {
        restored.focus();
        try {
          if (focusedSelStart !== null && focusedSelEnd !== null) {
            restored.setSelectionRange(focusedSelStart, focusedSelEnd);
          }
        } catch {}
      }
    }
  }

  buildSecretCardHtml(s) {
    const ar = this.isAr();
    const isSpec = Boolean(s.isSpectator);
    const isSpy = s.myRole === 'SPY';
    const isRevealedPhase = s.phase === 'ROUND_END' || s.phase === 'FINISHED';
    const catIcon = s.category?.icon || '🕵️';

    if (isSpec) {
      return `
        <div class="spy-secret-card spy-card-spectator">
          <div class="spy-card-icon">👁️</div>
          <div class="spy-card-body">
            <strong>${ar ? 'وضع المشاهدة (متفرج)' : 'Spectator Mode'}</strong>
            <p>${ar ? 'الهويات والكلمة السرية مخفية حتى نهاية الجولة للحفاظ على النزاهة.' : 'Roles and secret topic are hidden until round reveal.'}</p>
          </div>
        </div>
      `;
    }
    if (this.cardRevealed || isRevealedPhase) {
      if (isSpy) {
        return `
          <div class="spy-secret-card spy-card-spy ${isRevealedPhase ? '' : 'clickable'}" id="spy-secret-card-toggle" role="button" tabindex="0">
            <div class="spy-card-icon">🕵️</div>
            <div class="spy-card-body">
              <div class="spy-role-tag spy-tag-crimson">${ar ? 'أنت الجاسوس! (برا السالفة)' : 'YOU ARE THE SPY!'}</div>
              <p class="spy-secret-hint">${ar ? 'حاول معرفة الكلمة السرية من أسئلة الآخرين دون أن يكشفوك!' : 'Listen closely and figure out the secret word without getting caught!'}</p>
            </div>
            ${!isRevealedPhase ? `<span class="spy-hide-pill">🙈 ${ar ? 'إخفاء' : 'Hide'}</span>` : ''}
          </div>
        `;
      }
      return `
        <div class="spy-secret-card spy-card-citizen ${isRevealedPhase ? '' : 'clickable'}" id="spy-secret-card-toggle" role="button" tabindex="0">
          <div class="spy-card-icon">${catIcon}</div>
          <div class="spy-card-body">
            <div class="spy-role-tag spy-tag-emerald">${ar ? 'أنت داخل السالفة (مواطن)' : 'YOU ARE IN THE LOOP'}</div>
            <div class="spy-secret-word">${escapeHtml(this.itemLabel(s.secretItem))}</div>
            <p class="spy-secret-hint">${ar ? 'اسأل بذكاء لكشف الجاسوس دون فضح الكلمة!' : 'Ask clever questions to expose the Spy without giving the word away!'}</p>
          </div>
          ${!isRevealedPhase ? `<span class="spy-hide-pill">🙈 ${ar ? 'إخفاء' : 'Hide'}</span>` : ''}
        </div>
      `;
    }
    return `
      <div class="spy-secret-card spy-card-locked clickable" id="spy-secret-card-toggle" role="button" tabindex="0">
        <div class="spy-card-icon">🔒</div>
        <div class="spy-card-body">
          <strong>${ar ? 'بطاقتك السرية مخفية' : 'Your Secret Card is Hidden'}</strong>
          <p>${ar ? 'اضغط هنا لكشف دورك والكلمة السرية (تأكد ألا يرى أحد شاشتك!)' : 'Tap here to reveal your role & secret word (protect your screen!)'}</p>
        </div>
        <span class="spy-reveal-pill">👁️ ${ar ? 'كشف' : 'Reveal'}</span>
      </div>
    `;
  }

  bindSecretCardToggle() {
    const secretCard = this.container.querySelector('#spy-secret-card-toggle');
    if (!secretCard) return;
    const toggle = () => {
      this.cardRevealed = !this.cardRevealed;
      sfx.click();
      // Update only the secret card slot & Spy Guess button in-place (preserves input focus, typed drafts, and scroll)
      const slot = this.container.querySelector('#spy-secret-card-slot');
      if (slot && this.state) {
        slot.innerHTML = this.buildSecretCardHtml(this.state);
        this.bindSecretCardToggle();
      }
      const guessBtn = this.container.querySelector('#spy-open-guess-btn');
      if (guessBtn) {
        guessBtn.style.display = this.cardRevealed ? '' : 'none';
      }
    };
    secretCard.addEventListener('click', toggle);
    secretCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
  }

  bindDOMEvents() {
    const s = this.state;
    if (!s) return;

    // Secret card reveal/hide toggle (in-place DOM update)
    this.bindSecretCardToggle();

    // Target selection pills (in-place class toggle — never rebuilds DOM or drops draft input!)
    const targetPills = this.container.querySelectorAll('.spy-target-pill');
    targetPills.forEach(btn => {
      btn.addEventListener('click', () => {
        this.selectedTargetId = btn.getAttribute('data-target-id');
        targetPills.forEach(p => p.classList.toggle('active', p === btn));
        sfx.click();
      });
    });

    // Send Question
    const sendQBtn = this.container.querySelector('#spy-send-question-btn');
    const qInput = this.container.querySelector('#spy-question-input');
    const submitQ = () => {
      if (!this.selectedTargetId) return;
      const question = qInput ? qInput.value.trim() : '';
      this.draftQuestion = '';
      sfx.click();
      socket.sendGameAction({ type: 'ASK_QUESTION', targetId: this.selectedTargetId, question }, this.roomId);
    };
    sendQBtn?.addEventListener('click', submitQ);
    qInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitQ();
      }
    });

    // Voice Pass (instant turn pass for Discord/WhatsApp)
    const passBtn = this.container.querySelector('#spy-pass-voice-btn');
    passBtn?.addEventListener('click', () => {
      if (!this.selectedTargetId) return;
      const question = qInput ? qInput.value.trim() : '';
      this.draftQuestion = '';
      sfx.click();
      socket.sendGameAction({ type: 'PASS_TURN', targetId: this.selectedTargetId, question }, this.roomId);
    });

    // Send Answer
    const sendABtn = this.container.querySelector('#spy-send-answer-btn');
    const aInput = this.container.querySelector('#spy-answer-input');
    const submitA = () => {
      const answer = aInput ? aInput.value.trim() : '';
      this.draftAnswer = '';
      sfx.click();
      socket.sendGameAction({ type: 'ANSWER_QUESTION', answer }, this.roomId);
    };
    sendABtn?.addEventListener('click', submitA);
    aInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitA();
      }
    });

    // Call Vote
    const callVoteBtn = this.container.querySelector('#spy-call-vote-btn');
    callVoteBtn?.addEventListener('click', () => {
      sfx.click();
      socket.sendGameAction({ type: 'CALL_VOTE' }, this.roomId);
    });

    // Cast Vote
    this.container.querySelectorAll('.spy-cast-vote-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-target-id');
        if (!targetId) return;
        sfx.click();
        socket.sendGameAction({ type: 'CAST_VOTE', targetId }, this.roomId);
      });
    });

    // Topic chips (local cross-out note)
    this.container.querySelectorAll('.spy-topic-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-item-id');
        if (!id) return;
        if (this.crossedItemIds.has(id)) {
          this.crossedItemIds.delete(id);
        } else {
          this.crossedItemIds.add(id);
        }
        btn.classList.toggle('crossed');
        sfx.click();
      });
    });

    // Spy Guess Modal controls
    this.container.querySelector('#spy-open-guess-btn')?.addEventListener('click', () => {
      this.spyGuessModalOpen = true;
      this.pendingSpyGuessId = null;
      sfx.click();
      this.render();
    });
    const closeSpyModal = () => {
      this.spyGuessModalOpen = false;
      this.pendingSpyGuessId = null;
      this.render();
    };
    this.container.querySelector('#spy-close-guess-btn')?.addEventListener('click', closeSpyModal);
    this.container.querySelector('#spy-cancel-guess-btn')?.addEventListener('click', closeSpyModal);

    this.container.querySelectorAll('.spy-guess-choice').forEach(btn => {
      btn.addEventListener('click', () => {
        this.pendingSpyGuessId = btn.getAttribute('data-guess-id');
        sfx.click();
        this.render();
      });
    });

    this.container.querySelector('#spy-confirm-guess-btn')?.addEventListener('click', () => {
      if (!this.pendingSpyGuessId) return;
      const chosenId = this.pendingSpyGuessId;
      this.spyGuessModalOpen = false;
      this.pendingSpyGuessId = null;
      sfx.click();
      socket.sendGameAction({ type: 'SPY_GUESS', itemId: chosenId }, this.roomId);
    });
  }
}

export default SpyfallClient;
