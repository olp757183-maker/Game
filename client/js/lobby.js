/**
 * Lobby Controller
 * Handles room browsing, filters, create room modal with custom rules accordions,
 * player count grid, and join by code.
 */

import api from './api.js';
import ui from './ui.js';
import socket from './socket.js';
import i18n from './language.js';
import { showToast, sfx, escapeHtml } from './utils.js';
import { getDefaultRules } from '../shared/rules.js';
import { SOCKET_EVENTS } from '../shared/constants.js';

let allRooms = [];
let activeGameFilter = 'all';

// Allowed players range per game
const GAME_PLAYERS_CONFIG = {
  uno: { min: 2, max: 8, options: [2, 3, 4, 6, 8], default: 4 },
  chess: { min: 2, max: 2, options: [2], default: 2 },
  domino: { min: 2, max: 4, options: [2, 3, 4], default: 4 },
  draw: { min: 2, max: 10, options: [2, 4, 6, 8, 10], default: 6 },
  battleship: { min: 2, max: 2, options: [2], default: 2 },
  spyfall: { min: 3, max: 12, options: [3, 4, 6, 8, 10, 12], default: 6 },
  zombie: { min: 1, max: 4, options: [1, 2, 3, 4], default: 4 }
};

document.addEventListener('DOMContentLoaded', async () => {
  ui.setupGlobalNav();

  // Ensure user is authenticated
  let token = api.getToken();
  if (!token) {
    window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname + window.location.search);
    return;
  }

  // Connect socket for real-time lobby synchronization
  socket.connect();

  socket.on(SOCKET_EVENTS.LOBBY_ROOM_CREATED, (newRoom) => {
    console.log('[Lobby] Real-time room created:', newRoom);
    const idx = allRooms.findIndex(r => r.id === newRoom.id || r.code === newRoom.code);
    if (idx >= 0) {
      allRooms[idx] = newRoom;
    } else {
      allRooms.unshift(newRoom);
    }
    renderRoomsTable();
  });

  socket.on(SOCKET_EVENTS.LOBBY_ROOM_UPDATED, (updatedRoom) => {
    console.log('[Lobby] Real-time room updated:', updatedRoom);
    const idx = allRooms.findIndex(r => r.id === updatedRoom.id || r.code === updatedRoom.code);
    if (idx >= 0) {
      allRooms[idx] = { ...allRooms[idx], ...updatedRoom };
    } else {
      allRooms.unshift(updatedRoom);
    }
    renderRoomsTable();
  });

  socket.on(SOCKET_EVENTS.LOBBY_ROOM_REMOVED, (data) => {
    const id = data?.id;
    console.log('[Lobby] Real-time room removed:', id);
    if (id) {
      allRooms = allRooms.filter(r => r.id !== id);
      renderRoomsTable();
    }
  });

  // Load and render initial open rooms
  await loadRooms();

  // Setup Event Listeners
  setupLobbyEvents();

  // Initial rules & player count setup
  const initGame = document.getElementById('create-room-game')?.value || 'uno';
  updatePlayerCountGrid(initGame);
  updateRulesEditorFields(initGame);
});

async function loadRooms() {
  try {
    allRooms = await api.getRooms();
    renderRoomsTable();
  } catch (err) {
    console.error('Failed to load rooms:', err);
  }
}

function renderRoomsTable() {
  const tbody = document.getElementById('rooms-table-body');
  const searchVal = document.getElementById('room-search-input')?.value.toLowerCase().trim() || '';

  if (!tbody) return;

  const filtered = allRooms.filter(r => {
    const matchesGame = (activeGameFilter === 'all' || r.gameType === activeGameFilter);
    const matchesSearch = (!searchVal || r.code.toLowerCase().includes(searchVal) || r.hostName.toLowerCase().includes(searchVal));
    return matchesGame && matchesSearch;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="empty-rooms-state" data-i18n="noRoomsFound">
          ${i18n.t('noRoomsFound')}
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(room => `
    <tr>
      <td data-label="${i18n.t('roomCodeCol') || 'رمز الغرفة'}"><span class="room-code-tag">${room.code}</span></td>
      <td data-label="${i18n.t('gameCol') || 'اللعبة'}"><strong>${room.gameType.toUpperCase()}</strong></td>
      <td data-label="${i18n.t('hostCol') || 'المضيف'}">${escapeHtml(room.hostName)}</td>
      <td data-label="${i18n.t('playersCol') || 'اللاعبون'}">${room.players}</td>
      <td data-label="${i18n.t('statusCol') || 'الحالة'}">
        <span class="status-indicator status-${room.status.toLowerCase()}">
          <span class="status-dot"></span>
          ${room.status}
        </span>
      </td>
      <td data-label="${i18n.t('actionCol') || 'الإجراء'}">
        ${room.status === 'PLAYING' ? `
          <a href="/room/${room.code}?spectate=1" class="btn btn-sm btn-outline">
            👁️ ${i18n.getLanguage() === 'ar' ? 'مشاهدة' : 'Watch'}
          </a>
        ` : `
          <button class="btn btn-sm btn-primary join-room-btn" data-code="${room.code}">
            ${i18n.t('joinBtn')}
          </button>
        `}
      </td>
    </tr>
  `).join('');

  // Attach join clicks
  tbody.querySelectorAll('.join-room-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-code');
      joinRoomByCode(code);
    });
  });
}

function setupLobbyEvents() {
  // Game Shelf Selection
  document.querySelectorAll('.game-shelf-card').forEach(card => {
    card.addEventListener('click', () => {
      const game = card.getAttribute('data-game');
      document.querySelectorAll('.game-shelf-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');

      const gameSelect = document.getElementById('create-room-game');
      if (gameSelect) {
        gameSelect.value = game;
        updatePlayerCountGrid(game);
        updateRulesEditorFields(game);
        updateSkinOptions(game);
      }
      ui.openModal('create-room-modal');
    });
  });

  async function updateSkinOptions(gameType) {
    const skinSelect = document.getElementById('create-room-skin');
    if (!skinSelect) return;
    skinSelect.innerHTML = '<option value="default">الافتراضي (Default)</option>';
    try {
      const ownedSkins = await api.getMySkins(gameType);
      const user = api.getUser();
      const activeSkin = user?.preferences?.gameSkins?.[gameType] || 'default';
      if (ownedSkins && ownedSkins.length > 0) {
        for (const skin of ownedSkins) {
          const opt = document.createElement('option');
          opt.value = skin.id;
          opt.textContent = `${skin.name}`;
          if (skin.id === activeSkin) {
            opt.selected = true;
          }
          skinSelect.appendChild(opt);
        }
      }
    } catch (err) {
      console.warn('Could not load skins for lobby room creation', err);
    }
  }

  // Filter Pills
  document.querySelectorAll('.filter-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      activeGameFilter = pill.getAttribute('data-filter');
      renderRoomsTable();
    });
  });

  // Search Input
  const searchInput = document.getElementById('room-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', () => renderRoomsTable());
  }

  // Friends System in Lobby
  setupFriendsSection();

  // Create Room Button
  const openCreateModalBtn = document.getElementById('open-create-room-btn');
  if (openCreateModalBtn) {
    openCreateModalBtn.addEventListener('click', () => {
      const selectedGame = document.getElementById('create-room-game')?.value || 'uno';
      updatePlayerCountGrid(selectedGame);
      updateRulesEditorFields(selectedGame);
      updateSkinOptions(selectedGame);
      ui.openModal('create-room-modal');
    });
  }

  // Game select change inside create modal
  const gameSelect = document.getElementById('create-room-game');
  if (gameSelect) {
    gameSelect.addEventListener('change', (e) => {
      const g = e.target.value;
      updatePlayerCountGrid(g);
      updateRulesEditorFields(g);
      updateSkinOptions(g);
    });
  }

  // Create Room Form Submit with disabled button state and duplicate prevention
  const createForm = document.getElementById('create-room-form');
  if (createForm) {
    let isCreatingRoom = false;
    createForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isCreatingRoom) return;

      const submitBtn = createForm.querySelector('button[type="submit"]');
      const originalText = submitBtn ? submitBtn.textContent : 'إنشاء الغرفة';

      const gameType = document.getElementById('create-room-game')?.value;
      const privacy = document.getElementById('create-room-privacy')?.value;
      const maxPlayers = parseInt(document.getElementById('create-room-max-players')?.value || '4', 10);
      const rules = collectRulesFromForm(gameType);
      const chosenSkin = document.getElementById('create-room-skin')?.value || 'default';

      if (!gameType) {
        showToast('يرجى اختيار نوع اللعبة أولاً', 'warning');
        return;
      }

      isCreatingRoom = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '⏳ جاري إنشاء الغرفة...';
      }

      // Equip chosen skin before creating room
      if (chosenSkin) {
        await api.equipSkin(gameType, chosenSkin).catch(() => {});
      }

      const requestId = `cr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const startTime = Date.now();
      console.log(`[CREATE_ROOM_REQUEST] requestId=${requestId} gameType=${gameType} maxPlayers=${maxPlayers} privacy=${privacy}`);

      try {
        const res = await api.createRoom({ gameType, maxPlayers, privacy, rules, requestId });
        const elapsed = Date.now() - startTime;
        console.log(`[CREATE_ROOM_SUCCESS] requestId=${requestId} roomId=${res.room.id} code=${res.room.code} elapsed=${elapsed}ms`);
        if (submitBtn) {
          submitBtn.textContent = '✅ تم إنشاء الغرفة!';
        }
        sfx.winFanfare();
        // Redirect to created room
        window.location.href = `/room/${res.room.id}`;
      } catch (err) {
        isCreatingRoom = false;
        const elapsed = Date.now() - startTime;
        if (err.status === 408) {
          console.warn(`[CREATE_ROOM_TIMEOUT] requestId=${requestId} elapsed=${elapsed}ms`);
        } else {
          console.error(`[CREATE_ROOM_ERROR] requestId=${requestId} error=${err.message} elapsed=${elapsed}ms`);
        }
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        }
        sfx.errorBuzz();
        const displayMsg = err.message || 'حدث خطأ أثناء محاولة إنشاء الغرفة، يرجى المحاولة ثانية';
        showToast(displayMsg, 'error');
      }
    });
  }

  // Join Room by Code Modal & Button
  const openJoinModalBtn = document.getElementById('open-join-room-btn');
  if (openJoinModalBtn) {
    openJoinModalBtn.addEventListener('click', () => {
      ui.openModal('join-room-modal');
    });
  }

  const joinForm = document.getElementById('join-room-form');
  if (joinForm) {
    joinForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = document.getElementById('join-room-code-input')?.value.trim().toUpperCase();
      if (!code) return;
      joinRoomByCode(code);
    });
  }
}

async function joinRoomByCode(code) {
  try {
    const res = await api.joinRoom(code);
    window.location.href = `/room/${res.room.id}`;
  } catch (err) {
    sfx.errorBuzz();
    showToast(err.message, 'error');
  }
}

function updatePlayerCountGrid(gameType) {
  const container = document.getElementById('player-count-buttons-grid');
  const hiddenInput = document.getElementById('create-room-max-players');
  if (!container || !hiddenInput) return;

  const config = GAME_PLAYERS_CONFIG[gameType] || { min: 2, max: 4, options: [2, 3, 4], default: 4 };
  const allCounts = gameType === 'draw'
    ? [2, 4, 6, 8, 10]
    : (gameType === 'spyfall'
        ? [3, 4, 6, 8, 10, 12]
        : (gameType === 'zombie' ? [1, 2, 3, 4] : [2, 3, 4, 6, 8]));

  let currentVal = parseInt(hiddenInput.value, 10);
  if (!config.options.includes(currentVal)) {
    currentVal = config.default;
    hiddenInput.value = currentVal;
  }

  container.innerHTML = allCounts.map(count => {
    const isAllowed = config.options.includes(count);
    const isSelected = (count === currentVal);
    return `
      <button type="button"
              class="player-count-btn ${isSelected ? 'active' : ''}"
              data-count="${count}"
              ${!isAllowed ? 'disabled' : ''}>
        ${count} لاعبين
      </button>
    `;
  }).join('');

  // Attach button click handlers
  container.querySelectorAll('.player-count-btn:not([disabled])').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.player-count-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      hiddenInput.value = btn.getAttribute('data-count');
      sfx.click();
    });
  });
}

function updateRulesEditorFields(gameType) {
  const container = document.getElementById('game-specific-rules-container');
  if (!container) return;

  const defaults = getDefaultRules(gameType);

  if (gameType === 'uno') {
    container.innerHTML = `
      <div class="rules-accordion">
        <!-- General Rules -->
        <div class="accordion-item open">
          <button type="button" class="accordion-header">
            <span>⚙️ القواعد العامة (General Rules)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label" for="rule-starting-cards">${i18n.t('startingCardsRule')}:</label>
              <input type="number" id="rule-starting-cards" class="form-control" min="3" max="15" value="${defaults.startingCards}">
            </div>
            <div class="form-group">
              <label class="form-label" style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" id="rule-draw-until-playable" ${defaults.drawUntilPlayable ? 'checked' : ''}>
                <span>${i18n.t('drawUntilPlayableRule')}</span>
              </label>
            </div>
          </div>
        </div>

        <!-- Special Gameplay -->
        <div class="accordion-item open">
          <button type="button" class="accordion-header">
            <span>🎴 قوى البطاقات (Gameplay & Stacking)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label" style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" id="rule-stacking" ${defaults.stacking ? 'checked' : ''}>
                <span>${i18n.t('stackingRule')}</span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" id="rule-brutal-stacking" ${defaults.brutalStacking ? 'checked' : ''}>
                <span>${i18n.t('brutalStackingRule')}</span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" id="rule-seven-zero" ${defaults.sevenZero ? 'checked' : ''}>
                <span>${i18n.t('sevenZeroRule')}</span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" id="rule-jump-in" ${defaults.jumpIn ? 'checked' : ''}>
                <span>${i18n.t('jumpInRule')}</span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" id="rule-multi-card-drop" ${defaults.multiCardDrop ? 'checked' : ''}>
                <span>${i18n.t('multiCardDropRule')}</span>
              </label>
            </div>
          </div>
        </div>

        <!-- Timer -->
        <div class="accordion-item">
          <button type="button" class="accordion-header">
            <span>⏱️ مؤقت الدور (Turn Timer)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label" for="rule-turn-timer">${i18n.t('turnTimerRule')}:</label>
              <select id="rule-turn-timer" class="form-control">
                <option value="0">${i18n.t('timerOff')}</option>
                <option value="30">30 ${i18n.t('secondsLabel')}</option>
                <option value="60" selected>60 ${i18n.t('secondsLabel')}</option>
                <option value="120">120 ${i18n.t('secondsLabel')}</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (gameType === 'chess') {
    container.innerHTML = `
      <div class="rules-accordion">
        <div class="accordion-item open">
          <button type="button" class="accordion-header">
            <span>⏱️ مؤقت الوقت (Time Control)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label">الوقت الإجمالي لكل لاعب:</label>
              <select id="rule-time-control" class="form-control">
                <option value="0">بدون وقت (Unlimited)</option>
                <option value="60">دقيقة واحدة (Bullet)</option>
                <option value="180">3 دقائق (Blitz)</option>
                <option value="300" selected>5 دقائق (Rapid)</option>
                <option value="600">10 دقائق (Classical)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">الزيادة بعد كل نقلة (Increment):</label>
              <select id="rule-increment" class="form-control">
                <option value="0">0 ثانية</option>
                <option value="2">2 ثانية</option>
                <option value="3" selected>3 ثوانٍ</option>
                <option value="5">5 ثوانٍ</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (gameType === 'domino') {
    container.innerHTML = `
      <div class="rules-accordion">
        <div class="accordion-item open">
          <button type="button" class="accordion-header">
            <span>🁢 قواعد الدومينو (General & Scoring)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label">عدد القطع لكل لاعب عند البداية:</label>
              <input type="number" id="rule-starting-tiles" class="form-control" min="4" max="7" value="${defaults.startingTiles}">
            </div>
            <div class="form-group">
              <label class="form-label">الهدف للفوز بالمباراة (Target Score):</label>
              <select id="rule-target-score" class="form-control">
                <option value="50">50 نقطة</option>
                <option value="100" selected>100 نقطة</option>
                <option value="150">150 نقطة</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (gameType === 'draw') {
    container.innerHTML = `
      <div class="rules-accordion">
        <div class="accordion-item open">
          <button type="button" class="accordion-header">
            <span>🎨 إعدادات الرسم والتخمين (Draw & Guess)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label" for="rule-draw-rounds">عدد الجولات (Rounds):</label>
              <select id="rule-draw-rounds" class="form-control">
                <option value="2">2 جولات</option>
                <option value="3" selected>3 جولات</option>
                <option value="4">4 جولات</option>
                <option value="5">5 جولات</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="rule-draw-time">وقت الرسم لكل دور (Draw Time):</label>
              <select id="rule-draw-time" class="form-control">
                <option value="60">60 ثانية</option>
                <option value="80" selected>80 ثانية</option>
                <option value="100">100 ثانية</option>
                <option value="120">120 ثانية</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="rule-choose-time">وقت اختيار الكلمة (Choose Time):</label>
              <select id="rule-choose-time" class="form-control">
                <option value="10">10 ثوانٍ</option>
                <option value="15" selected>15 ثانية</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (gameType === 'battleship') {
    container.innerHTML = `
      <div class="rules-accordion">
        <div class="accordion-item open">
          <button type="button" class="accordion-header">
            <span>⚓ قوانين معركة السفن (Battleship 3D)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label" style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" id="rule-extra-turn-hit" ${defaults.extraTurnOnHit ? 'checked' : ''}>
                <span>${i18n.t('extraTurnOnHitRule')}</span>
              </label>
            </div>
            <div class="form-group">
              <label class="form-label" for="rule-bs-turn-timer">${i18n.t('turnTimerRule')}:</label>
              <select id="rule-bs-turn-timer" class="form-control">
                <option value="0">${i18n.t('timerOff')}</option>
                <option value="30">30 ${i18n.t('secondsLabel')}</option>
                <option value="45" selected>45 ${i18n.t('secondsLabel')}</option>
                <option value="60">60 ${i18n.t('secondsLabel')}</option>
                <option value="90">90 ${i18n.t('secondsLabel')}</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (gameType === 'spyfall') {
    container.innerHTML = `
      <div class="rules-accordion">
        <div class="accordion-item open">
          <button type="button" class="accordion-header">
            <span>🕵️ إعدادات الجاسوس / برا السالفة (Spyfall)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label" for="rule-spy-category">${i18n.t('spyCategoryRule')}:</label>
              <select id="rule-spy-category" class="form-control">
                <option value="places" selected>🗺️ أماكن (Places)</option>
                <option value="food">🍔 أكلات (Food)</option>
                <option value="animals">🦁 حيوانات (Animals)</option>
                <option value="jobs">💼 مهن (Jobs)</option>
                <option value="games">🎮 ألعاب فيديو (Video Games)</option>
                <option value="random">🎲 عشوائي (كل الفئات)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="rule-spy-time">${i18n.t('spyRoundTimeRule')}:</label>
              <select id="rule-spy-time" class="form-control">
                <option value="180">3 دقائق</option>
                <option value="300">5 دقائق</option>
                <option value="360" selected>6 دقائق</option>
                <option value="480">8 دقائق</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="rule-spy-rounds">${i18n.t('spyRoundsRule')}:</label>
              <select id="rule-spy-rounds" class="form-control">
                <option value="1" selected>جولة واحدة (سريع)</option>
                <option value="2">جولتان</option>
                <option value="3">3 جولات</option>
                <option value="5">5 جولات</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    `;
  } else if (gameType === 'zombie') {
    container.innerHTML = `
      <div class="rules-accordion">
        <div class="accordion-item open">
          <button type="button" class="accordion-header">
            <span>☣️ إعدادات المنطقة الميتة (Dead Zone)</span>
            <span class="accordion-icon">▼</span>
          </button>
          <div class="accordion-content">
            <div class="form-group">
              <label class="form-label" for="rule-zombie-weapon">${i18n.t('zombieWeaponRule')}:</label>
              <select id="rule-zombie-weapon" class="form-control">
                <option value="m4a1" selected>🔫 بندقية M4A1 (متوازنة)</option>
                <option value="shotgun">💥 شوتجن Benelli M4</option>
                <option value="sniper">🎯 قناصة باريت .50</option>
                <option value="flamethrower">🔥 قاذف اللهب</option>
                <option value="minigun">🌀 رشاش M134 ثقيل</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" for="rule-zombie-diff">${i18n.t('zombieDiffRule')}:</label>
              <select id="rule-zombie-diff" class="form-control">
                <option value="normal" selected>عادي (Normal)</option>
                <option value="hard">صعب (Hard)</option>
                <option value="nightmare">كابوس (Nightmare)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label" style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                <input type="checkbox" id="rule-zombie-night" ${defaults.nightLighting !== false ? 'checked' : ''}>
                <span>${i18n.t('zombieNightRule')}</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // Setup accordion toggle listeners
  container.querySelectorAll('.accordion-header').forEach(header => {
    header.addEventListener('click', () => {
      const item = header.closest('.accordion-item');
      if (item) {
        item.classList.toggle('open');
      }
    });
  });
}

function collectRulesFromForm(gameType) {
  const rules = {};
  if (gameType === 'uno') {
    rules.startingCards = parseInt(document.getElementById('rule-starting-cards')?.value || '7', 10);
    rules.stacking = document.getElementById('rule-stacking')?.checked ?? true;
    rules.brutalStacking = document.getElementById('rule-brutal-stacking')?.checked ?? false;
    rules.sevenZero = document.getElementById('rule-seven-zero')?.checked ?? false;
    rules.jumpIn = document.getElementById('rule-jump-in')?.checked ?? false;
    rules.drawUntilPlayable = document.getElementById('rule-draw-until-playable')?.checked ?? false;
    rules.multiCardDrop = document.getElementById('rule-multi-card-drop')?.checked ?? false;
    rules.turnTimer = parseInt(document.getElementById('rule-turn-timer')?.value || '60', 10);
  } else if (gameType === 'chess') {
    rules.timeControl = parseInt(document.getElementById('rule-time-control')?.value || '300', 10);
    rules.increment = parseInt(document.getElementById('rule-increment')?.value || '3', 10);
  } else if (gameType === 'domino') {
    rules.startingTiles = parseInt(document.getElementById('rule-starting-tiles')?.value || '7', 10);
    rules.targetScore = parseInt(document.getElementById('rule-target-score')?.value || '100', 10);
  } else if (gameType === 'draw') {
    rules.rounds = parseInt(document.getElementById('rule-draw-rounds')?.value || '3', 10);
    rules.drawTime = parseInt(document.getElementById('rule-draw-time')?.value || '80', 10);
    rules.chooseTime = parseInt(document.getElementById('rule-choose-time')?.value || '15', 10);
  } else if (gameType === 'battleship') {
    rules.extraTurnOnHit = document.getElementById('rule-extra-turn-hit')?.checked ?? false;
    rules.turnTimer = parseInt(document.getElementById('rule-bs-turn-timer')?.value || '45', 10);
  } else if (gameType === 'spyfall') {
    rules.category = document.getElementById('rule-spy-category')?.value || 'places';
    rules.roundTime = parseInt(document.getElementById('rule-spy-time')?.value || '360', 10);
    rules.rounds = parseInt(document.getElementById('rule-spy-rounds')?.value || '1', 10);
  } else if (gameType === 'zombie') {
    rules.startWeapon = document.getElementById('rule-zombie-weapon')?.value || 'm4a1';
    rules.difficulty = document.getElementById('rule-zombie-diff')?.value || 'normal';
    rules.nightLighting = document.getElementById('rule-zombie-night')?.checked ?? true;
  }
  return rules;
}


async function setupFriendsSection() {
  const user = api.getUser();
  const section = document.getElementById('lobby-friends-section');
  if (!section) return;
  if (!user || user.isGuest) {
    section.style.display = 'none';
    return;
  }

  const form = document.getElementById('add-friend-form');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('add-friend-username');
    const uname = input?.value.trim();
    if (!uname) return;
    try {
      await api.sendFriendRequest(uname);
      input.value = '';
      sfx.click();
      showToast(i18n.getLanguage() === 'ar' ? 'تم إرسال طلب الصداقة!' : 'Friend request sent!', 'success');
      loadFriendsUI();
    } catch (err) {
      sfx.errorBuzz();
      showToast(err.message, 'error');
    }
  });

  await loadFriendsUI();
}

async function loadFriendsUI() {
  const reqBox = document.getElementById('pending-friend-requests');
  const listBox = document.getElementById('friends-list-container');
  if (!listBox) return;
  const isAr = i18n.getLanguage() === 'ar';

  try {
    const { friends = [], pendingRequests = [] } = await api.getFriends();

    if (reqBox) {
      reqBox.innerHTML = pendingRequests.map(r => `
        <div style="display:flex;align-items:center;justify-content:space-between;background:var(--surface-alt);border:1px solid var(--border);border-radius:8px;padding:0.5rem 0.75rem;margin-bottom:0.4rem;">
          <span>📩 <strong>${escapeHtml(r.username)}</strong> ${isAr ? 'أرسل لك طلب صداقة' : 'sent you a friend request'}</span>
          <div style="display:flex;gap:0.4rem;">
            <button type="button" class="btn btn-xs btn-primary btn-accept-fr" data-id="${r.id}">${isAr ? 'قبول' : 'Accept'}</button>
            <button type="button" class="btn btn-xs btn-outline btn-decline-fr" data-id="${r.id}">${isAr ? 'رفض' : 'Decline'}</button>
          </div>
        </div>
      `).join('');

      reqBox.querySelectorAll('.btn-accept-fr').forEach(b => b.addEventListener('click', async () => {
        await api.respondFriendRequest(b.getAttribute('data-id'), true);
        loadFriendsUI();
      }));
      reqBox.querySelectorAll('.btn-decline-fr').forEach(b => b.addEventListener('click', async () => {
        await api.respondFriendRequest(b.getAttribute('data-id'), false);
        loadFriendsUI();
      }));
    }

    if (friends.length === 0) {
      listBox.innerHTML = `<div style="color:var(--text-muted);font-size:0.9rem;">${isAr ? 'لا يوجد أصدقاء بعد. أضف أصدقاءك بالاسم للعب معاً!' : 'No friends yet. Add friends by username to play together!'}</div>`;
      return;
    }

    listBox.innerHTML = friends.map(f => {
      const statusText = f.inGame
        ? (isAr ? `🎮 داخل لعبة (${(f.gameType || '').toUpperCase()})` : `🎮 In Game (${(f.gameType || '').toUpperCase()})`)
        : (f.online ? (isAr ? '🟢 متصل' : '🟢 Online') : (isAr ? '⚪ غير متصل' : '⚪ Offline'));
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;background:var(--surface-alt);border:1px solid var(--border);border-radius:10px;padding:0.65rem 0.8rem;">
          <div>
            <div style="font-weight:700;">${escapeHtml(f.username)}</div>
            <div style="font-size:0.78rem;color:var(--text-muted);">${statusText}</div>
          </div>
          <div style="display:flex;gap:0.35rem;align-items:center;">
            ${f.inGame && f.roomCode ? `<a href="/room/${encodeURIComponent(f.roomCode)}?spectate=1" class="btn btn-xs btn-outline" title="${isAr ? 'مشاهدة' : 'Watch'}">👁️</a>` : ''}
            <button type="button" class="btn btn-xs btn-outline btn-remove-friend" data-id="${f.id}" title="${isAr ? 'إزالة' : 'Remove'}">✕</button>
          </div>
        </div>
      `;
    }).join('');

    listBox.querySelectorAll('.btn-remove-friend').forEach(b => b.addEventListener('click', async () => {
      await api.removeFriend(b.getAttribute('data-id'));
      loadFriendsUI();
    }));
  } catch (err) {
    // ignore if guest
  }
}
