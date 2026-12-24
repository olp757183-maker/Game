/**
 * Room Page Controller
 * Handles real-time room synchronization, game lifecycle, chat, and host controls.
 */

import api from './api.js';
import socket from './socket.js';
import ui from './ui.js';
import i18n from './language.js';
import { showToast, sfx, escapeHtml } from './utils.js';
import { SOCKET_EVENTS } from '../shared/constants.js';

// Game Clients
import UnoClient from '../games/uno/uno-client.js';
import ChessClient from '../games/chess/chess-client.js';
import DominoClient from '../games/domino/domino-client.js';
import DrawClient from '../games/draw/draw-client.js';
import BattleshipClient from '../games/battleship/battleship-client.js';
import SpyfallClient from '../games/spyfall/spyfall-client.js';
import ZombieClient from '../games/zombie/zombie-client.js';

window.DEBUG_GAME = false;

// Prevent any unhandled error from causing browser reload or white-screen crash
window.addEventListener('error', (event) => {
  console.warn('[ROOM_CLIENT_ERROR]', event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  console.warn('[ROOM_UNHANDLED_REJECTION]', event.reason);
});

const CHAT_ENABLED_GAMES = new Set(['draw', 'spyfall']);
let lastSidebarLayoutKey = '';

function syncRoomSidebarVisibility(room) {
  if (!room || !room.gameType) return;
  const gameType = room.gameType;
  const isWaiting = room.status === 'WAITING';
  const layoutKey = `${gameType}:${isWaiting ? 'WAIT' : 'PLAY'}`;
  if (lastSidebarLayoutKey === layoutKey) return;
  lastSidebarLayoutKey = layoutKey;

  const chatEnabled = CHAT_ENABLED_GAMES.has(gameType);
  const hideEntireSidebar = !chatEnabled && !isWaiting;

  const mainGrid = document.querySelector('.room-main-content');
  const sidebar = document.querySelector('.room-sidebar');
  const chatTabBtn = document.querySelector('.sidebar-tab-btn[data-tab="chat"]');
  const playersTabBtn = document.querySelector('.sidebar-tab-btn[data-tab="players"]');
  const chatPanel = document.getElementById('panel-chat');
  const playersPanel = document.getElementById('panel-players');
  const mobileBtn = document.getElementById('mobile-sidebar-toggle-btn');

  if (mainGrid) mainGrid.classList.toggle('no-sidebar', hideEntireSidebar);

  if (hideEntireSidebar) {
    if (sidebar) sidebar.classList.remove('mobile-open');
    if (mobileBtn) mobileBtn.style.display = 'none';
    return;
  }

  if (mobileBtn) mobileBtn.style.display = '';

  if (!chatEnabled) {
    if (chatTabBtn) {
      chatTabBtn.style.display = 'none';
      chatTabBtn.classList.remove('active');
    }
    if (chatPanel) {
      chatPanel.style.display = 'none';
      chatPanel.classList.remove('active');
    }
    if (playersTabBtn) playersTabBtn.classList.add('active');
    if (playersPanel) playersPanel.classList.add('active');
    if (mobileBtn) {
      mobileBtn.title = i18n.getLanguage() === 'ar' ? 'اللاعبون' : 'Players';
      mobileBtn.innerHTML = '👥 <span class="sidebar-unread-indicator"></span>';
    }
  } else {
    if (chatTabBtn) chatTabBtn.style.display = '';
    if (chatPanel) chatPanel.style.display = '';
    if (mobileBtn) {
      mobileBtn.title = i18n.getLanguage() === 'ar' ? 'المحادثة واللاعبون' : 'Chat & Players';
      mobileBtn.innerHTML = '💬 <span class="sidebar-unread-indicator"></span>';
    }
  }
}

let currentRoomData = null;
let currentGameData = null;
let currentGameClient = null;
let activeGameType = null;
let expectedRoomId = null;
let expectedRoomCode = null;
let latestRoomVersion = 0;
let latestGameVersion = 0;
let lastRenderedGameKey = '';
let lastPlayersFingerprint = '';
let roomLoadTimeout = null;

document.addEventListener('DOMContentLoaded', async () => {
  ui.setupGlobalNav();

  // Ensure authenticated user exists
  let token = api.getToken();
  if (!token) {
    window.location.href = '/login.html?redirect=' + encodeURIComponent(window.location.pathname + window.location.search);
    return;
  }

  // Get Room ID or Code from URL
  const urlParams = new URLSearchParams(window.location.search);
  let roomId = urlParams.get('id');
  let roomCode = urlParams.get('code');
  
  if (!roomId && !roomCode && window.location.pathname.startsWith('/room/')) {
    const pathParts = window.location.pathname.split('/');
    if (pathParts.length >= 3) {
      // Assuming /room/ID_OR_CODE
      roomCode = pathParts[2];
      roomId = pathParts[2]; // Can be either, server will resolve
    }
  }

  if (!roomId && !roomCode) {
    showToast('Invalid room URL', 'error');
    window.location.href = '/lobby.html';
    return;
  }

  expectedRoomId = roomId || null;
  expectedRoomCode = roomCode ? roomCode.toUpperCase() : null;

  console.log(`[ROOM_ENTER_REQUEST] roomId=${roomId} code=${roomCode}`);

  // Fetch initial room info via HTTP API immediately so skeleton renders instantly
  try {
    const res = await api.getRoom(roomId || roomCode);
    if (res && res.room) {
      expectedRoomId = res.room.id;
      expectedRoomCode = res.room.code ? res.room.code.toUpperCase() : expectedRoomCode;
      console.log(`[ROOM_HTTP_FETCH_SUCCESS] roomId=${res.room.id} code=${res.room.code} players=${res.room.players?.length}`);
      handleRoomState({ room: res.room });
    }
  } catch (err) {
    console.warn('[ROOM_HTTP_FETCH_ERROR] error:', err.message);
    if (err.status === 404 || (err.message && (err.message.includes('not found') || err.message.includes('غير موجودة')))) {
      const isAr = i18n.getLanguage() === 'ar';
      const titleEl = document.getElementById('room-game-title');
      if (titleEl) {
        titleEl.textContent = isAr ? '⚠️ الغرفة غير موجودة' : '⚠️ Room Not Found';
      }
      const codeBadge = document.getElementById('copy-room-code-btn');
      if (codeBadge) codeBadge.style.display = 'none';
      const linkBtn = document.getElementById('copy-room-link-btn');
      if (linkBtn) linkBtn.style.display = 'none';
      const mobileSidebarBtn = document.getElementById('mobile-sidebar-toggle-btn');
      if (mobileSidebarBtn) mobileSidebarBtn.style.display = 'none';
      const sidebar = document.querySelector('.room-sidebar');
      if (sidebar) sidebar.style.display = 'none';
      const mainGrid = document.querySelector('.room-main-content');
      if (mainGrid) mainGrid.style.gridTemplateColumns = '1fr';

      const stage = document.getElementById('game-stage-container');
      if (stage) {
        stage.innerHTML = `
          <div class="waiting-screen">
            <h2 style="color: #ef4444;">${isAr ? '⚠️ الغرفة غير موجودة' : '⚠️ Room Not Found'}</h2>
            <p style="margin: 1.25rem 0; font-size: 1.1rem;">${isAr ? 'لم يتم العثور على الغرفة المطلوبة، ربما تم إغلاقها أو أن الرمز غير صحيح.' : 'The requested room could not be found. It may have been closed or the code is invalid.'}</p>
            <a href="/lobby.html" class="btn btn-primary btn-lg" style="margin-top: 1rem;">${isAr ? '🚪 العودة لصالة الألعاب' : '🚪 Back to Lobby'}</a>
          </div>
        `;
      }
      return;
    }
  }

  // Safety timeout: If room state is not received within 10 seconds, show graceful error notice
  roomLoadTimeout = setTimeout(() => {
    if (!currentRoomData) {
      console.warn(`[ROOM_LOAD_TIMEOUT] roomId=${roomId || roomCode} room state not synced in 10s`);
      const stage = document.getElementById('game-stage-container');
      if (stage && !stage.querySelector('.room-load-error')) {
        stage.innerHTML = `
          <div class="waiting-screen room-load-error">
            <h2 style="color: #f59e0b;">⏳ استغرق تحميل الغرفة وقتاً طويلاً</h2>
            <p style="margin: 1.25rem 0; font-size: 1.05rem;">لم نتمكن من مزامنة بيانات الغرفة في الوقت المحدد. قد يكون هناك بطء في الاتصال.</p>
            <div style="display: flex; gap: 1rem; justify-content: center; margin-top: 1rem;">
              <button onclick="window.location.reload()" class="btn btn-primary">🔄 إعادة المحاولة</button>
              <a href="/lobby.html" class="btn btn-outline">🚪 العودة للصالة</a>
            </div>
          </div>
        `;
      }
    }
  }, 10000);

  // Setup Socket Events before connecting
  socket.on(SOCKET_EVENTS.ROOM_STATE, (data) => {
    handleRoomState(data);
  });

  socket.on(SOCKET_EVENTS.GAME_STATE, (gameData) => {
    if (!gameData) return;
    // Reject cross-room game state packets
    if (gameData.roomId && expectedRoomId && gameData.roomId !== expectedRoomId) {
      return;
    }
    if (gameData.version !== undefined && latestGameVersion > 0 && gameData.version < latestGameVersion) {
      return;
    }
    // Skip duplicate full re-render if ROOM_STATE already processed this exact version
    if (gameData.version !== undefined && latestGameVersion === gameData.version && currentGameData && currentGameData.version === gameData.version) {
      return;
    }
    const user = api.getUser() || {};
    gameData.myPlayerId = gameData.myPlayerId || user.id;

    // Ensure Chess color is derived if missing
    if (currentRoomData && currentRoomData.gameType === 'chess' && (!gameData.myColor || gameData.myColor === 'spectator')) {
      const me = gameData.players?.find(p => p.id === gameData.myPlayerId);
      if (me && me.color) {
        gameData.myColor = me.color;
      }
    }

    // Preserve private fields from previous game data if incoming is partial
    if (currentGameData && currentGameData.gameId === gameData.gameId) {
      if ((!gameData.myHand || gameData.myHand.length === 0) && currentGameData.myHand && currentGameData.myHand.length > 0) {
        gameData.myHand = currentGameData.myHand;
      }
      if ((!gameData.myColor || gameData.myColor === 'spectator') && currentGameData.myColor && currentGameData.myColor !== 'spectator') {
        gameData.myColor = currentGameData.myColor;
      }
    }

    currentGameData = gameData;
    if (gameData.version) latestGameVersion = gameData.version;

    // Instantly initialize game client if stage exists and room is playing
    const stage = document.getElementById('game-stage-container');
    if (currentRoomData && currentRoomData.status === 'PLAYING' && stage) {
      if (!currentGameClient || activeGameType !== currentRoomData.gameType) {
        activeGameType = currentRoomData.gameType;
        currentGameClient = createGameClient(currentRoomData.gameType, stage, currentRoomData.id);
      }
    }

    if (currentRoomData && currentGameClient) {
      const gKey = `${gameData.gameId || ''}:${gameData.version || 0}:${gameData.status || ''}`;
      if (gKey !== lastRenderedGameKey) {
        lastRenderedGameKey = gKey;
        try {
          currentGameClient.update(gameData);
        } catch (err) {
          console.warn('[Room] Client update error on GAME_STATE:', err);
        }
      }
    }

    if (currentRoomData) {
      const amHost = (currentRoomData.hostId === user.id);
      if (gameData.status === 'MATCH_END' || gameData.status === 'FINISHED' || gameData.status === 'GAME_OVER') {
        const existingRoundModal = document.getElementById('round-end-overlay');
        if (existingRoundModal) existingRoundModal.remove();
        showGameOverOverlay(currentRoomData, gameData, amHost, user.id);
      } else if (gameData.status === 'ROUND_END') {
        showRoundEndOverlay(currentRoomData, gameData, amHost, user.id);
      }
    }
  });

  socket.on('room:public-state', (data) => {
    if (data && data.room) {
      // If client already received equal or newer personalized room state, avoid redundant re-render
      if (data.room.version !== undefined && latestRoomVersion > 0 && data.room.version <= latestRoomVersion) {
        return;
      }
      // Prioritize player's own personalized game state so public channel state does not strip private cards/color
      const effectiveGame = (currentGameData && (!data.game || data.game.gameId === currentGameData.gameId))
        ? currentGameData
        : (currentGameData || data.game || null);
      handleRoomState({ room: data.room, game: effectiveGame });
    }
  });

  socket.on(SOCKET_EVENTS.REMATCH_UPDATE, (data) => {
    console.log('[Room] Rematch update:', data);
    const overlay = document.getElementById('game-over-overlay');
    if (overlay) {
      const rematchBtn = overlay.querySelector('#rematch-btn');
      if (rematchBtn) {
        const myId = api.getUser()?.id;
        const votes = data.votedPlayers || data.votes || [];
        const hasVoted = (myId && votes.includes(myId)) || rematchBtn.classList.contains('btn-secondary');
        const count = data.votedCount !== undefined ? data.votedCount : votes.length;
        const total = data.totalNeeded || currentRoomData?.players?.length || 2;
        rematchBtn.textContent = hasVoted
          ? `⏳ في انتظار بقية اللاعبين (${count} / ${total})`
          : `🔄 طلب إعادة المباراة (${count} / ${total})`;
        if (hasVoted) {
          rematchBtn.disabled = true;
          rematchBtn.classList.add('btn-secondary');
          rematchBtn.classList.remove('btn-primary');
        } else {
          rematchBtn.disabled = false;
          rematchBtn.classList.remove('btn-secondary');
          rematchBtn.classList.add('btn-primary');
        }
      }
    }
  });

  socket.on(SOCKET_EVENTS.ROOM_JOINED, (data) => {
    console.log('[Room] room:joined received:', data);
    if (data && data.roomId) {
      if (currentRoomData) {
        currentRoomData.id = data.roomId;
        currentRoomData.code = data.roomCode;
      }
    }
    if (data && data.isSpectator) {
      const mainEl = document.querySelector('main.room-main-content');
      if (mainEl && !document.getElementById('spectator-mode-banner')) {
        const banner = document.createElement('div');
        banner.id = 'spectator-mode-banner';
        banner.className = 'spectator-banner';
        banner.textContent = i18n.getLanguage() === 'ar'
          ? '👁️ أنت تشاهد المباراة كمتفرج (أوراق اللاعبين مخفية للحفاظ على النزاهة)'
          : '👁️ You are watching in Spectator Mode (Players’ private hands are hidden)';
        mainEl.parentElement?.insertBefore(banner, mainEl);
      }
      const inviteBtn = document.getElementById('invite-friend-room-btn');
      if (inviteBtn) inviteBtn.style.display = 'none';
    }
  });

  socket.on(SOCKET_EVENTS.ROOM_PLAYER_JOINED, (data) => {
    console.log('[Room] Player joined:', data);
    sfx.click();
    showToast(i18n.getLanguage() === 'ar' ? `انضم ${data.username} إلى الغرفة` : `${data.username} joined the room`, 'info');
  });

  socket.on(SOCKET_EVENTS.ROOM_PLAYER_RECONNECTED, (data) => {
    console.log('[Room] Player reconnected:', data);
    sfx.click();
    showToast(i18n.getLanguage() === 'ar' ? `عائد ${data.username} للاتصال` : `${data.username} reconnected`, 'info');
    socket.syncState(roomId || roomCode);
  });

  socket.on(SOCKET_EVENTS.DISCONNECT_WARNING, (data) => {
    console.log('[Room] Player disconnect warning:', data);
    showToast(i18n.getLanguage() === 'ar'
      ? `انقطع اتصال ${data.username}، في انتظار عودته (${data.timeoutSeconds} ثانية)`
      : `${data.username} disconnected (${data.timeoutSeconds}s grace period)`, 'warning');
  });

  socket.on(SOCKET_EVENTS.ROOM_PLAYER_LEFT, (data) => {
    console.log('[Room] Player left:', data);
    const msg = data.timedOut
      ? (i18n.getLanguage() === 'ar' ? `تم استبعاد ${data.username} لانتهاء مهلة الاتصال` : `${data.username} timed out`)
      : (i18n.getLanguage() === 'ar' ? `غادر ${data.username} الغرفة` : `${data.username} left the room`);
    showToast(msg, 'warning');
  });

  socket.on(SOCKET_EVENTS.ROOM_SETTINGS_UPDATED, (data) => {
    showToast(i18n.getLanguage() === 'ar' ? 'تم تحديث إعدادات الغرفة' : 'Room settings updated', 'info');
  });

  socket.on(SOCKET_EVENTS.ROOM_STARTED, () => {
    sfx.winFanfare();
    showToast(i18n.getLanguage() === 'ar' ? 'بدأت اللعبة!' : 'Game started!', 'success');
  });

  socket.on('player:skin-updated', (data) => {
    console.log('[Room] Skin updated for player:', data);
    if (currentRoomData && currentRoomData.players) {
      const p = currentRoomData.players.find(x => x.id === data.playerId);
      if (p) {
        p.preferences = p.preferences || {};
        p.preferences.gameSkins = p.preferences.gameSkins || {};
        p.preferences.gameSkins[data.gameType] = data.skin;
        handleRoomState({ room: currentRoomData });
      }
    }
  });

  socket.on(SOCKET_EVENTS.CHAT_BROADCAST, (chatObj) => {
    if (chatObj?.isGuessCorrect) {
      sfx.winFanfare();
    }
    appendChatMessage(chatObj);
  });

  socket.on(SOCKET_EVENTS.ROOM_CLOSED, (payload) => {
    const isAr = i18n.getLanguage() === 'ar';
    const msg = isAr ? (payload?.reason || 'تم إغلاق الغرفة') : (payload?.reasonEn || 'Room has been closed');
    showToast(msg, 'warning');
    setTimeout(() => { window.location.href = '/lobby.html'; }, 1500);
  });

  socket.on('connect', () => {
    console.log('[Room] Socket reconnected, syncing state...');
    if (roomId || roomCode) {
      socket.syncState(roomId || roomCode);
    }
  });

  socket.on('disconnect', () => {
    console.warn('[Room] Socket disconnected, waiting for reconnection...');
  });

  socket.on(SOCKET_EVENTS.GAME_ERROR, (err) => {
    console.warn('[Room] Game action error for player:', err);
    if (currentGameClient && typeof currentGameClient.handleActionError === 'function') {
      try {
        currentGameClient.handleActionError(err);
      } catch (clientErr) {
        console.error('[Room] Client error during handleActionError:', clientErr);
      }
    }
  });

  socket.on('room:error', (err) => {
    if (err && err.isPlayerError) return; // Ignore player move errors here
    console.error('[Room] Room error received:', err);
    const msg = i18n.getLanguage() === 'ar' ? (err.messageAr || err.messageEn || err.message) : (err.messageEn || err.messageAr || err.message);

    if (err.code === 'ROOM_NOT_FOUND' || err.code === 'ROOM_FULL') {
      const stage = document.getElementById('game-stage-container');
      if (stage) {
        stage.innerHTML = `
          <div class="waiting-screen">
            <h2 style="color: #ef4444;">⚠️ ${escapeHtml(msg || 'خطأ')}</h2>
            <p style="margin: 1.25rem 0; font-size: 1.1rem;">${i18n.getLanguage() === 'ar' ? 'تعذر الدخول إلى هذه الغرفة.' : 'Unable to join this room.'}</p>
            <a href="/lobby.html" class="btn btn-primary btn-lg" style="margin-top: 1rem;">🚪 ${i18n.getLanguage() === 'ar' ? 'العودة لصالة الألعاب' : 'Back to Lobby'}</a>
          </div>
        `;
      }
    }
  });

  // Connect socket and join room
  try {
    await socket.connect();
  } catch (err) {
    console.warn('[Room] Socket connect warning:', err.message);
  }

  const asSpectator = urlParams.get('spectate') === '1';
  socket.emit(SOCKET_EVENTS.JOIN_ROOM, { roomId, code: roomCode, asSpectator });

  // Invite Friend Button & Modal (hidden for guest accounts)
  const inviteBtnEl = document.getElementById('invite-friend-room-btn');
  if (inviteBtnEl && api.getUser()?.isGuest) {
    inviteBtnEl.style.display = 'none';
  }
  inviteBtnEl?.addEventListener('click', async () => {
    const listEl = document.getElementById('room-invite-friends-list');
    const isAr = i18n.getLanguage() === 'ar';
    if (!listEl) return;
    ui.openModal('room-invite-modal');
    listEl.innerHTML = `<div style="text-align:center;padding:1rem;color:var(--text-muted);">${isAr ? 'جاري تحميل الأصدقاء...' : 'Loading friends...'}</div>`;
    try {
      const { friends = [] } = await api.getFriends();
      if (friends.length === 0) {
        listEl.innerHTML = `<div style="text-align:center;padding:1rem;color:var(--text-muted);">${isAr ? 'لا يوجد أصدقاء بعد. أضف أصدقاء من صالة الألعاب.' : 'No friends yet. Add friends from the Lobby.'}</div>`;
        return;
      }
      listEl.innerHTML = friends.map(f => `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:0.55rem 0.75rem;border-bottom:1px solid var(--border);">
          <div>
            <strong>${escapeHtml(f.username)}</strong>
            <span style="font-size:0.8rem;color:var(--text-muted);margin-inline-start:0.4rem;">${f.online ? (isAr ? '🟢 متصل' : '🟢 Online') : (isAr ? '⚪ غير متصل' : '⚪ Offline')}</span>
          </div>
          <button type="button" class="btn btn-xs btn-primary btn-send-room-invite" data-id="${f.id}">${isAr ? '📨 دعوة' : '📨 Invite'}</button>
        </div>
      `).join('');
      listEl.querySelectorAll('.btn-send-room-invite').forEach(btn => {
        btn.addEventListener('click', async () => {
          try {
            const code = currentRoomData?.code || roomCode;
            const res = await api.inviteFriendToRoom(btn.getAttribute('data-id'), code);
            btn.disabled = true;
            btn.textContent = isAr ? '✓ تم الإرسال' : '✓ Sent';
            showToast(res.delivered
              ? (isAr ? 'تم إرسال الدعوة بنجاح!' : 'Invite sent!')
              : (isAr ? 'الصديق غير متصل حالياً' : 'Friend is currently offline'), res.delivered ? 'success' : 'info');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<div style="color:var(--danger);text-align:center;padding:1rem;">${escapeHtml(err.message)}</div>`;
    }
  });

  // Setup DOM Event Listeners
  setupRoomDomListeners();
});

function handleRoomState(data) {
  const { room, game, isHost: serverIsHost, myPlayerId, version, gameStateVersion } = data;
  if (!room) return;

  // Reject cross-room packets (never let another room overwrite the current page)
  if (expectedRoomId || expectedRoomCode) {
    const matchesId = expectedRoomId && (room.id === expectedRoomId || room.code?.toUpperCase() === expectedRoomId.toUpperCase());
    const matchesCode = expectedRoomCode && (room.code?.toUpperCase() === expectedRoomCode || room.id === expectedRoomCode);
    if (!matchesId && !matchesCode) {
      return;
    }
    expectedRoomId = room.id;
    if (room.code) expectedRoomCode = room.code.toUpperCase();
  }

  if (roomLoadTimeout) {
    clearTimeout(roomLoadTimeout);
    roomLoadTimeout = null;
  }

  if (version !== undefined && latestRoomVersion > 0 && version < latestRoomVersion) {
    console.log(`[Room] Stale packet ignored: rev=${version} current=${latestRoomVersion}`);
    return;
  }
  if (version) latestRoomVersion = version;
  if (gameStateVersion) latestGameVersion = gameStateVersion;

  currentRoomData = room;
  if (game) {
    // If incoming game packet lacks private fields (e.g. from public broadcast), preserve them!
    if (currentGameData && (currentGameData.gameId === game.gameId || !game.gameId)) {
      if ((!game.myHand || game.myHand.length === 0) && currentGameData.myHand && currentGameData.myHand.length > 0) {
        game.myHand = currentGameData.myHand;
      }
      if ((!game.myColor || game.myColor === 'spectator') && currentGameData.myColor && currentGameData.myColor !== 'spectator') {
        game.myColor = currentGameData.myColor;
      }
      if (!game.myPlayerId && currentGameData.myPlayerId) {
        game.myPlayerId = currentGameData.myPlayerId;
      }
    }
    currentGameData = game;
  }
  const effectiveGame = game || currentGameData || null;

  const user = api.getUser() || {};
  const amHost = (serverIsHost !== undefined) ? serverIsHost : (room.hostId === user.id);
  const myId = myPlayerId || user.id;

  // Ensure effectiveGame has all essential player-specific identifiers
  if (effectiveGame) {
    effectiveGame.myPlayerId = effectiveGame.myPlayerId || myId;

    if (room.gameType === 'chess') {
      if (!effectiveGame.myColor || effectiveGame.myColor === 'spectator') {
        const me = effectiveGame.players?.find(p => p.id === myId);
        if (me && me.color) {
          effectiveGame.myColor = me.color;
        }
      }
    } else if (room.gameType === 'uno' || room.gameType === 'domino') {
      if (!Array.isArray(effectiveGame.myHand)) {
        effectiveGame.myHand = (currentGameData?.myHand && Array.isArray(currentGameData.myHand)) ? currentGameData.myHand : [];
      }
    }
  }

  if (window.DEBUG_GAME) {
    console.log('[GAME STATE UPDATE]');
    console.log('Room:', room.id, 'Code:', room.code, 'Players:', room.players?.length);
    console.log('Game:', effectiveGame);
  }


  // Update Room Header & Sidebar Visibility (hide sidebar during gameplay for non-chat games)
  syncRoomSidebarVisibility(room);
  updateRoomHeader(room, amHost);

  // Update Players Sidebar
  updatePlayersSidebar(room.players, room.hostId, myId);

  // Stage container
  const stage = document.getElementById('game-stage-container');
  if (!stage) return;

  const existingOverlay = document.getElementById('game-over-overlay');
  const existingRoundModal = document.getElementById('round-end-overlay');

  const isGameOver = room.status === 'FINISHED' || (effectiveGame && (effectiveGame.status === 'MATCH_END' || effectiveGame.status === 'FINISHED' || effectiveGame.status === 'GAME_OVER'));
  const isRoundOver = !isGameOver && effectiveGame && effectiveGame.status === 'ROUND_END';

  if (room.status === 'WAITING') {
    if (existingOverlay) existingOverlay.remove();
    if (existingRoundModal) existingRoundModal.remove();
    if (currentGameClient && typeof currentGameClient.destroy === 'function') {
      try { currentGameClient.destroy(); } catch (err) {}
    }
    renderWaitingLobby(stage, room, amHost);
    currentGameClient = null;
    currentGameData = null;
    lastRenderedGameKey = '';
  } else if (isGameOver) {
    if (existingRoundModal) existingRoundModal.remove();

    if (!currentGameClient || activeGameType !== room.gameType) {
      activeGameType = room.gameType;
      currentGameClient = createGameClient(room.gameType, stage, room.id);
      lastRenderedGameKey = '';
    }
    if (currentGameClient && effectiveGame) {
      const gKey = `${effectiveGame.gameId || ''}:${effectiveGame.version || 0}:${effectiveGame.status || ''}`;
      if (gKey !== lastRenderedGameKey) {
        lastRenderedGameKey = gKey;
        try {
          effectiveGame.myPlayerId = myId;
          currentGameClient.update(effectiveGame);
        } catch (renderErr) {
          console.warn('Game client final render error:', renderErr);
        }
      }
    }
    showGameOverOverlay(room, effectiveGame, amHost, myId);
  } else if (isRoundOver) {
    if (existingOverlay) existingOverlay.remove();

    if (!currentGameClient || activeGameType !== room.gameType) {
      activeGameType = room.gameType;
      currentGameClient = createGameClient(room.gameType, stage, room.id);
      lastRenderedGameKey = '';
    }
    if (currentGameClient && effectiveGame) {
      const gKey = `${effectiveGame.gameId || ''}:${effectiveGame.version || 0}:${effectiveGame.status || ''}`;
      if (gKey !== lastRenderedGameKey) {
        lastRenderedGameKey = gKey;
        try {
          effectiveGame.myPlayerId = myId;
          currentGameClient.update(effectiveGame);
        } catch (renderErr) {
          console.warn('Game client round end render error:', renderErr);
        }
      }
    }
    showRoundEndOverlay(room, effectiveGame, amHost, myId);
  } else if (room.status === 'PLAYING') {
    if (existingOverlay) existingOverlay.remove();
    if (existingRoundModal) existingRoundModal.remove();

    if (!currentGameClient || activeGameType !== room.gameType) {
      activeGameType = room.gameType;
      currentGameClient = createGameClient(room.gameType, stage, room.id);
      lastRenderedGameKey = '';
    }

    if (currentGameClient && effectiveGame) {
      const gKey = `${effectiveGame.gameId || ''}:${effectiveGame.version || 0}:${effectiveGame.status || ''}`;
      if (gKey !== lastRenderedGameKey) {
        lastRenderedGameKey = gKey;
        try {
          effectiveGame.myPlayerId = myId;
          currentGameClient.update(effectiveGame);
        } catch (renderErr) {
          console.error('[Room] Game client render caught error:', renderErr);
          setTimeout(() => {
            socket.syncState(room.id);
          }, 500);
        }
      }
    }
  }
}

function createGameClient(gameType, container, roomId) {
  switch (gameType) {
    case 'uno': return new UnoClient(container, roomId);
    case 'chess': return new ChessClient(container, roomId);
    case 'domino': return new DominoClient(container, roomId);
    case 'draw': return new DrawClient(container, roomId);
    case 'battleship': return new BattleshipClient(container, roomId);
    case 'spyfall': return new SpyfallClient(container, roomId);
    case 'zombie': return new ZombieClient(container, roomId);
    default: return null;
  }
}

function updateRoomHeader(room, amHost) {
  const codeEl = document.getElementById('room-code-display');
  if (codeEl) codeEl.textContent = room.code;

  const titleEl = document.getElementById('room-game-title');
  if (titleEl) titleEl.textContent = `${room.gameType.toUpperCase()} — ${room.players.length}/${room.maxPlayers}`;

  const hostCrown = document.getElementById('room-host-badge');
  if (hostCrown) {
    hostCrown.style.display = amHost ? 'inline-block' : 'none';
  }
}

function renderWaitingLobby(stage, room, isHost) {
  // Deduplicate players by unique ID
  const uniqueMap = new Map();
  (room.players || []).forEach(p => {
    if (p && p.id && !uniqueMap.has(p.id)) {
      uniqueMap.set(p.id, p);
    }
  });
  const uniquePlayers = Array.from(uniqueMap.values());

  const isAr = i18n.getLanguage() === 'ar';
  const slots = [];
  for (let i = 0; i < room.maxPlayers; i++) {
    const player = uniquePlayers[i];
    if (player) {
      slots.push(`
        <div class="waiting-player-slot occupied ${player.connected ? '' : 'slot-disconnected'}">
          <div class="avatar-badge ${player.avatar || 'avatar1'}"></div>
          <span class="user-name">${escapeHtml(player.username)}</span>
          ${player.isHost ? `<span class="badge badge-info" data-i18n="hostBadge">${isAr ? 'مضيف' : 'Host'}</span>` : ''}
          ${player.isBot && isHost ? `<button type="button" class="btn btn-xs btn-outline remove-bot-btn" data-bot-id="${player.id}" title="${isAr ? 'إزالة البوت' : 'Remove Bot'}" style="margin-inline-start: 4px; padding: 0.1rem 0.4rem;">✕</button>` : ''}
          ${!player.connected ? `<span class="badge badge-warning" style="font-size: 0.7rem; margin-inline-start: 4px;">${isAr ? 'قطع الاتصال' : 'Disconnected'}</span>` : ''}
        </div>
      `);
    } else {
      slots.push(`
        <div class="waiting-player-slot">
          <span style="font-size: 1.6rem; opacity: 0.4;">👤</span>
          <span class="text-muted" style="font-size: 0.85rem;">${isAr ? 'مقعد فارغ' : 'Empty Slot'}</span>
        </div>
      `);
    }
  }

  const canStart = isHost && uniquePlayers.length >= room.minPlayers;
  const canAddBot = isHost && room.gameType !== 'draw' && room.gameType !== 'spyfall' && uniquePlayers.length < room.maxPlayers;

  stage.innerHTML = `
    <div class="waiting-screen">
      <h2 data-i18n="waitingForPlayers">${i18n.t('waitingForPlayers')}</h2>
      <p style="margin: 0.75rem 0;">${isAr ? 'رمز الغرفة:' : 'Room Code:'} <strong style="color: var(--accent); font-size: 1.3rem; font-family: monospace; letter-spacing: 1px;">${room.code}</strong></p>

      <div class="waiting-players-grid">
        ${slots.join('')}
      </div>

      ${canAddBot ? `
        <div style="display: flex; align-items: center; justify-content: center; gap: 0.5rem; flex-wrap: wrap; margin-bottom: 1rem;">
          <select id="bot-difficulty-select" class="form-control" aria-label="Bot Difficulty" style="width: auto; min-width: 120px; padding: 0.4rem 0.75rem;">
            <option value="easy">${isAr ? '🤖 مستوى: سهل' : '🤖 Level: Easy'}</option>
            <option value="medium" selected>${isAr ? '🤖 مستوى: متوسط' : '🤖 Level: Medium'}</option>
            <option value="hard">${isAr ? '🤖 مستوى: صعب' : '🤖 Level: Hard'}</option>
          </select>
          <button type="button" id="add-bot-btn" class="btn btn-outline">
            ➕ ${isAr ? 'إضافة بوت' : 'Add Bot'}
          </button>
        </div>
      ` : ''}

      <div class="waiting-actions">
        ${isHost ? `
          <button id="start-game-btn" class="btn btn-lg btn-primary" ${!canStart ? 'disabled' : ''} style="${canStart ? 'box-shadow: 0 0 20px rgba(16, 185, 129, 0.6); background: #10b981;' : ''}">
            🚀 ${i18n.t('startGameBtn')} (${uniquePlayers.length}/${room.minPlayers} ${uniquePlayers.length >= room.minPlayers ? (isAr ? 'جاهز!' : 'Ready!') : (isAr ? 'مطلوب' : 'Needed')})
          </button>
        ` : `
          <div class="turn-status-banner">🕒 ${isAr ? 'في انتظار المضيف لبدء اللعبة...' : 'Waiting for host to start...'} (${uniquePlayers.length}/${room.minPlayers})</div>
        `}
      </div>
    </div>
  `;

  const startBtn = stage.querySelector('#start-game-btn');
  if (startBtn) {
    startBtn.addEventListener('click', () => {
      sfx.winFanfare();
      socket.startGame(room.id);
    });
  }

  const addBotBtn = stage.querySelector('#add-bot-btn');
  if (addBotBtn) {
    addBotBtn.addEventListener('click', () => {
      const difficulty = stage.querySelector('#bot-difficulty-select')?.value || 'medium';
      sfx.click();
      socket.emit(SOCKET_EVENTS.ADD_BOT, { roomId: room.id, difficulty });
    });
  }

  stage.querySelectorAll('.remove-bot-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const botId = btn.getAttribute('data-bot-id');
      sfx.click();
      socket.emit(SOCKET_EVENTS.REMOVE_BOT, { roomId: room.id, botId });
    });
  });
}

function showRoundEndOverlay(room, game, isHost, myId) {
  let overlay = document.getElementById('round-end-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'round-end-overlay';
    overlay.className = 'modal-backdrop active';
    document.body.appendChild(overlay);
  } else {
    overlay.classList.add('active');
  }

  const roundNum = game.round || game.roundNumber || 1;
  const reason = game.reason || '';
  const winner = game.roundWinner || game.winner || null;
  const points = game.roundPointsAwarded || 0;

  overlay.innerHTML = `
    <div class="modal-box round-end-modal" id="round-end-modal-box">
      <div class="round-modal-body">
        <div class="winner-celebration-emoji">🎉</div>
        <h3 class="winner-title" style="color: var(--accent);">نهاية الجولة ${roundNum}</h3>
        ${winner ? `
          <div class="winner-announcement-box" style="background: rgba(16, 185, 129, 0.15); border: 1px solid #10b981;">
            <p class="winner-banner-text" style="color: #10b981;">الفائز بالجولة: ${escapeHtml(winner)}</p>
          </div>
        ` : ''}
        ${points > 0 ? `<p style="color: var(--text-muted); font-size: 0.95rem; margin: 0.4rem 0;">النقاط المحتسبة: <strong style="color: var(--text-color);">+${points}</strong></p>` : ''}
        ${reason ? `<div class="winner-reason-badge"><span style="color: var(--text-muted);">السبب:</span> <strong>${escapeHtml(reason)}</strong></div>` : ''}
      </div>

      <div class="round-modal-footer">
        ${isHost ? `
          <button id="next-round-btn" class="btn btn-primary btn-lg winner-action-btn" style="box-shadow: 0 0 16px rgba(6, 182, 212, 0.6);">
            ▶ الجولة التالية
          </button>
        ` : `
          <div class="turn-status-banner">🕒 في انتظار المضيف لبدء الجولة التالية...</div>
        `}
      </div>
    </div>
  `;

  const nextBtn = overlay.querySelector('#next-round-btn');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      sfx.click();
      socket.nextRound(room.id);
    });
  }
}

function showGameOverOverlay(room, game, isHost, myId) {
  let overlay = document.getElementById('game-over-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'game-over-overlay';
    overlay.className = 'modal-backdrop active';
    document.body.appendChild(overlay);
  } else {
    overlay.classList.add('active');
  }

  const user = api.getUser() || {};
  const currentUsername = user.username || '';
  const currentUserId = myId || user.id;

  const isDraw = Boolean(game?.draw);
  const winner = game?.winner;
  const winnerId = game?.winnerId;
  const loser = game?.loser;
  const loserId = game?.loserId;
  const winningTeam = game?.winningTeam;
  const reason = game?.finishReason || game?.reason;

  const myTeam = room?.players?.find(p => p.id === currentUserId)?.team;
  const amWinner = !isDraw && (
    (winnerId && winnerId === currentUserId) ||
    (winner && (winner === currentUsername || winner.includes(currentUsername))) ||
    (winningTeam !== undefined && winningTeam !== null && myTeam === winningTeam)
  );

  const amLoser = !isDraw && !amWinner && (
    (loserId && loserId === currentUserId) ||
    (loser && (loser === currentUsername || loser.includes(currentUsername))) ||
    (winningTeam !== undefined && winningTeam !== null && myTeam !== undefined && myTeam !== winningTeam)
  );

  if (!overlay.dataset.soundPlayed) {
    overlay.dataset.soundPlayed = 'true';
    if (amWinner) {
      sfx.winFanfare();
    } else if (isDraw) {
      sfx.click();
    } else {
      sfx.errorBuzz();
    }
  }

  // Rematch consensus state
  const rematchVotes = room.rematchVotes || [];
  const rematchNeeded = room.rematchNeeded || room.players?.length || 2;
  const hasVotedRematch = rematchVotes.includes(currentUserId);

  // Scores & Awarded Match Points breakdown (sorted by finalRankings with real usernames!)
  const isAr = i18n.getLanguage() === 'ar';
  let scoresHtml = '';
  const hasRankings = Array.isArray(game?.finalRankings) && game.finalRankings.length > 0;
  const hasScores = game?.scores && Object.keys(game.scores).length > 0;

  if (hasRankings || hasScores) {
    const entries = hasRankings
      ? game.finalRankings.map(r => {
          const playerObj = room.players?.find(p => p.id === r.id || p.username === r.username);
          const gameScore = r.score !== undefined
            ? r.score
            : (game.scores?.[r.id] ?? game.scores?.[r.username] ?? 0);
          return {
            rank: r.rank,
            id: r.id,
            username: playerObj?.username || r.username || r.id,
            isGuest: Boolean(playerObj?.isGuest),
            isBot: Boolean(playerObj?.isBot),
            score: gameScore
          };
        })
      : Object.entries(game.scores).map(([key, score], idx) => {
          const playerObj = room.players?.find(p => p.username === key || p.id === key);
          return {
            rank: idx + 1,
            id: playerObj ? playerObj.id : key,
            username: playerObj ? playerObj.username : key,
            isGuest: Boolean(playerObj?.isGuest),
            isBot: Boolean(playerObj?.isBot),
            score
          };
        }).sort((a, b) => b.score - a.score);

    const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
    const hasBots = Boolean(room.players?.some(p => p.isBot));

    scoresHtml = `
      <div class="winner-scores-box">
        <h4 class="winner-scores-title">${isAr ? '🏆 الترتيب ونقاط اللعب والمكافأة' : '🏆 Final Standings & Points'}</h4>
        <div class="winner-scores-grid">
          ${entries.map((item, idx) => {
            const rankNum = item.rank || (idx + 1);
            const medal = medals[rankNum] || `#${rankNum}`;
            const pts = (game.awardedPoints && game.awardedPoints[item.id] !== undefined) ? game.awardedPoints[item.id] : null;
            let ptsBadge = '';
            if (item.isBot) {
              ptsBadge = `<span style="font-size: 0.8rem; color: var(--text-muted); margin-inline-start: 6px;">(${isAr ? 'بوت' : 'Bot'})</span>`;
            } else if (hasBots) {
              ptsBadge = `<span style="font-size: 0.8rem; color: var(--text-muted); margin-inline-start: 6px;">(${isAr ? 'تدريب: 0 نقطة' : 'Practice: 0 pts'})</span>`;
            } else if (pts !== null) {
              if (item.isGuest) {
                ptsBadge = `<span style="font-size: 0.8rem; color: var(--text-muted); margin-inline-start: 6px;">(${isAr ? 'ضيف: 0 نقطة' : 'Guest: 0 pts'})</span>`;
              } else if (pts > 0) {
                ptsBadge = `<span style="font-size: 0.85rem; color: #10b981; font-weight: 800; margin-inline-start: 6px;">(+${pts} ${isAr ? 'نقطة متجر' : 'store pts'})</span>`;
              } else {
                ptsBadge = `<span style="font-size: 0.8rem; color: var(--text-muted); margin-inline-start: 6px;">(0 ${isAr ? 'نقطة' : 'pts'})</span>`;
              }
            }
            return `
            <div class="winner-score-pill">
              <span style="margin-inline-end: 6px;">${medal}</span>
              <span>${escapeHtml(item.username)}:</span>
              <strong style="color: var(--accent); margin-inline-start: 6px;">${item.score} ${isAr ? 'نقطة لعب' : 'pts'}</strong>
              ${ptsBadge}
            </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  const isZombieWipe = room.gameType === 'zombie' && (reason === 'SQUAD_WIPED' || reason === 'ALL_DISCONNECTED');

  const formatEndReason = (raw) => {
    if (!raw) return '';
    const map = {
      SQUAD_WIPED: isAr ? 'سقط جميع أفراد الفريق أمام الزومبي' : 'Squad wiped out by zombies',
      ALL_DISCONNECTED: isAr ? 'انقطع اتصال جميع اللاعبين' : 'All players disconnected',
      VOTE_TIE: isAr ? 'تعادل في الأصوات — لم يُكشف الجاسوس' : 'Tie vote — the Spy escaped',
      SPY_CAUGHT: isAr ? 'تم كشف الجاسوس بالتصويت!' : 'The Spy was caught by vote!',
      SPY_ESCAPED: isAr ? 'صوّت اللاعبون لشخص بريء وفاز الجاسوس!' : 'Citizens voted out an innocent — Spy wins!',
      SPY_GUESSED: isAr ? 'نجح الجاسوس في تخمين الكلمة السرية!' : 'The Spy guessed the secret topic!',
      SPY_WRONG_GUESS: isAr ? 'أخطأ الجاسوس في تخمين الكلمة السرية!' : 'The Spy guessed wrong!',
      CHECKMATE: isAr ? 'كش مات!' : 'Checkmate!',
      STALEMATE: isAr ? 'تعادل بالردب (Stalemate)' : 'Draw by Stalemate',
      INSUFFICIENT_MATERIAL: isAr ? 'تعادل لنقص المادة الكافية' : 'Draw by Insufficient Material',
      FIFTY_MOVE_RULE: isAr ? 'تعادل بقاعدة الـ 50 نقلة' : 'Draw by 50-Move Rule',
      THREEFOLD_REPETITION: isAr ? 'تعادل بالتكرار الثلاثي' : 'Draw by Threefold Repetition',
      MUTUAL_DRAW: isAr ? 'اتفاق متبادل على التعادل' : 'Draw by Mutual Agreement',
      DRAW_AGREED: isAr ? 'اتفاق متبادل على التعادل' : 'Draw by Mutual Agreement',
      RESIGNATION: isAr ? 'استسلام الخصم' : 'Opponent Resigned',
      RESIGN: isAr ? 'استسلام' : 'Resignation',
      TIMEOUT: isAr ? 'انتهاء الوقت' : 'Time Expired',
      FORFEIT: isAr ? 'انسحاب / انقطاع الاتصال' : 'Forfeit / Disconnect',
      FLEET_SUNK: isAr ? 'تم إغراق كامل أسطول العدو!' : 'Entire enemy fleet sunk!',
      EMPTY_HAND: isAr ? 'نفاد الأوراق / الأحجار' : 'Hand emptied',
      BLOCKED: isAr ? 'إغلاق اللعبة (أقل مجموع نقاط)' : 'Blocked game (lowest pip total)',
      ALL_ROUNDS_COMPLETED: isAr ? 'اكتملت جميع الجولات' : 'All rounds completed'
    };
    return map[String(raw).toUpperCase()] || raw;
  };
  const localizedReason = formatEndReason(reason);

  let statusHeader = '';
  let statusBanner = '';

  if (isZombieWipe) {
    statusHeader = `
      <div class="winner-celebration-emoji">💀</div>
      <h2 class="winner-title" style="color: #ef4444;">${isAr ? 'انتهت جولة النجاة (GAME OVER)' : 'SURVIVAL ENDED (GAME OVER)'}</h2>
    `;
    statusBanner = `
      <div class="winner-announcement-box" style="background: rgba(239, 68, 68, 0.15); border: 1px solid #ef4444;">
        <p class="winner-banner-text" style="color: #f87171;">☠️ ${isAr ? 'سقط الفريق! تم احتساب ترتيب القتلات ونقاط المكافأة.' : 'Squad wiped! Kill standings and rewards calculated.'}</p>
        ${winner ? `<p style="font-size: 0.95rem; color: #fbbf24; font-weight: 700; margin: 0.25rem 0;">🏆 ${isAr ? 'الأكثر قتلاً:' : 'Top Killer:'} ${escapeHtml(winner)}</p>` : ''}
      </div>
    `;
  } else if (isDraw) {
    statusHeader = `
      <div class="winner-celebration-emoji">🤝</div>
      <h2 class="winner-title" style="color: #f59e0b;">${isAr ? 'انتهت المباراة بالتعادل (DRAW)' : 'Match Ended in a Draw'}</h2>
    `;
    statusBanner = `
      <div class="winner-announcement-box" style="background: rgba(245, 158, 11, 0.15); border: 1px solid #f59e0b;">
        <p class="winner-banner-text" style="color: #f59e0b;">${isAr ? 'تعادل الفريقان / اللاعبان' : 'Both sides tied'}</p>
      </div>
    `;
  } else if (amWinner) {
    statusHeader = `
      <div class="winner-celebration-emoji">🎉</div>
      <h2 class="winner-title" style="color: #10b981;">${isAr ? 'مبروك! لقد فزت بالمباراة! (VICTORY)' : 'Congratulations! You Won! (VICTORY)'}</h2>
    `;
    statusBanner = `
      <div class="winner-announcement-box" style="background: rgba(16, 185, 129, 0.15); border: 1px solid #10b981;">
        <p class="winner-banner-text" style="color: #10b981;">🏆 ${isAr ? 'أنت الفائز باللقاء!' : 'You won the match!'}</p>
        ${loser ? `<p style="font-size: 0.95rem; color: var(--text-muted); margin: 0.2rem 0;">${isAr ? 'الخاسر:' : 'Loser:'} ${escapeHtml(loser)}</p>` : ''}
      </div>
    `;
  } else if (amLoser) {
    statusHeader = `
      <div class="winner-celebration-emoji">💔</div>
      <h2 class="winner-title" style="color: #ef4444;">${isAr ? 'حظاً أوفر في المرة القادمة (DEFEAT)' : 'Better Luck Next Time (DEFEAT)'}</h2>
    `;
    statusBanner = `
      <div class="winner-announcement-box" style="background: rgba(239, 68, 68, 0.15); border: 1px solid #ef4444;">
        <p class="winner-banner-text" style="color: #ef4444;">${isAr ? 'خسارة المباراة' : 'Match Defeat'}</p>
        ${winner ? `<p style="font-size: 1rem; color: #10b981; font-weight: 700; margin: 0.2rem 0;">${isAr ? 'الفائز:' : 'Winner:'} ${escapeHtml(winner)}</p>` : ''}
      </div>
    `;
  } else {
    // Spectator view
    statusHeader = `
      <div class="winner-celebration-emoji">🏆</div>
      <h2 class="winner-title">${isAr ? 'نهاية المباراة (GAME OVER)' : 'Game Over'}</h2>
    `;
    statusBanner = `
      <div class="winner-announcement-box" style="background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.12);">
        ${winner ? `<p class="winner-banner-text" style="color: #10b981;">🏆 ${isAr ? 'الفائز:' : 'Winner:'} ${escapeHtml(winner)}</p>` : ''}
        ${loser ? `<p style="font-size: 1rem; font-weight: 600; color: #f87171; margin: 0.2rem 0;">${isAr ? 'الخاسر:' : 'Loser:'} ${escapeHtml(loser)}</p>` : ''}
      </div>
    `;
  }

  overlay.innerHTML = `
    <div class="modal-box winner-fanfare-modal" id="winner-fanfare-modal-box">
      <div class="winner-modal-body">
        ${statusHeader}
        ${statusBanner}

        ${localizedReason ? `
          <div class="winner-reason-badge">
            <span style="color: var(--text-muted);">${isAr ? 'سبب النهاية: ' : 'Reason: '}</span>
            <strong style="color: var(--text-color); margin-inline-start: 4px;">${escapeHtml(localizedReason)}</strong>
          </div>
        ` : ''}

        ${scoresHtml}
      </div>

      <div class="winner-modal-footer">
        <button id="rematch-btn" class="btn ${hasVotedRematch ? 'btn-secondary' : 'btn-primary'} btn-lg winner-action-btn" ${hasVotedRematch ? 'disabled' : ''}>
          ${hasVotedRematch ? `⏳ في انتظار بقية اللاعبين (${rematchVotes.length} / ${rematchNeeded})` : `🔄 طلب إعادة المباراة (${rematchVotes.length} / ${rematchNeeded})`}
        </button>

        <button id="exit-to-lobby-btn" class="btn btn-outline winner-action-btn">
          🚪 العودة إلى صالة الألعاب
        </button>
      </div>
    </div>
  `;

  const rematchBtn = overlay.querySelector('#rematch-btn');
  if (rematchBtn && !hasVotedRematch) {
    let rematchVoting = false;
    rematchBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (rematchVoting || rematchBtn.disabled) return;
      rematchVoting = true;
      rematchBtn.disabled = true;
      rematchBtn.classList.add('btn-secondary');
      rematchBtn.classList.remove('btn-primary');
      rematchBtn.textContent = '⏳ جاري إرسال الطلب...';
      sfx.click();
      socket.voteRematch(room.id);
    });
  }

  const exitBtn = overlay.querySelector('#exit-to-lobby-btn');
  if (exitBtn) {
    let exitTriggered = false;
    exitBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (exitTriggered) return;
      exitTriggered = true;
      exitBtn.disabled = true;

      // Clean up game timers and listeners
      if (currentGameClient && typeof currentGameClient.destroy === 'function') {
        try {
          currentGameClient.destroy();
        } catch (err) {
          console.warn('[Room] Error destroying game client on exit:', err);
        }
      }
      if (roomLoadTimeout) {
        clearTimeout(roomLoadTimeout);
        roomLoadTimeout = null;
      }

      overlay.remove();
      socket.leaveRoom(room.id);
      window.location.href = '/lobby.html';
    });
  }
}

function updatePlayersSidebar(players, hostId) {
  const container = document.getElementById('sidebar-players-container');
  if (!container || !players) return;

  const uniqueMap = new Map();
  players.forEach(p => {
    if (p && p.id && !uniqueMap.has(p.id)) {
      uniqueMap.set(p.id, p);
    }
  });
  const uniquePlayers = Array.from(uniqueMap.values());

  const currentUserId = api.getUser()?.id;
  const isCurrentUserHost = (currentUserId === hostId);

  const fp = `${hostId}|${uniquePlayers.map(p => `${p.id}:${p.username}:${p.avatar}:${p.connected ? 1 : 0}`).join(',')}`;
  if (fp === lastPlayersFingerprint) return;
  lastPlayersFingerprint = fp;

  container.innerHTML = uniquePlayers.map(p => `
    <div class="sidebar-player-item">
      <div class="player-item-meta">
        <span class="player-connection-dot ${p.connected ? '' : 'disconnected'}"></span>
        <div class="avatar-badge ${p.avatar || 'avatar1'}"></div>
        <div>
          <span class="user-name">${escapeHtml(p.username)}</span>
          ${p.id === hostId ? '<span class="badge badge-info">Host</span>' : ''}
        </div>
      </div>
      <div>
        ${isCurrentUserHost && p.id !== hostId ? `
          <button class="btn btn-xs btn-outline kick-btn" data-id="${p.id}" title="Kick Player">✕</button>
        ` : ''}
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.kick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-id');
      if (confirm('Kick this player?')) {
        socket.kickPlayer(targetId, currentRoomData.id);
      }
    });
  });
}

function appendChatMessage(chatObj) {
  if (currentRoomData && !CHAT_ENABLED_GAMES.has(currentRoomData.gameType)) return;
  const container = document.getElementById('chat-messages-scroll');
  if (!container) return;

  const currentUserId = api.getUser()?.id;
  const isOwn = (chatObj.userId === currentUserId);

  const bubble = document.createElement('div');
  bubble.className = `chat-bubble ${isOwn ? 'own-message' : ''} ${chatObj.isSystem ? 'system-message' : ''}`;

  if (chatObj.isSystem) {
    const text = i18n.getLanguage() === 'ar' ? (chatObj.messageAr || chatObj.messageEn) : (chatObj.messageEn || chatObj.messageAr);
    bubble.textContent = `📢 ${text}`;
  } else {
    bubble.innerHTML = `
      <div class="chat-meta">
        <strong>${escapeHtml(chatObj.username)}</strong>
        <span>${new Date(chatObj.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      <div>${escapeHtml(chatObj.message)}</div>
    `;
  }

  container.appendChild(bubble);
  // Keep chat DOM lightweight (cap at latest 120 messages)
  while (container.children.length > 120) {
    container.removeChild(container.firstElementChild);
  }
  container.scrollTop = container.scrollHeight;

  // If mobile and sidebar is not open, highlight sidebar button
  const sidebar = document.querySelector('.room-sidebar');
  const indicator = document.querySelector('.sidebar-unread-indicator');
  if (sidebar && !sidebar.classList.contains('mobile-open') && indicator) {
    indicator.classList.add('has-unread');
  }
}

function setupRoomDomListeners() {
  // Copy Code
  const copyBtn = document.getElementById('copy-room-code-btn');
  if (copyBtn) {
    copyBtn.addEventListener('click', () => {
      if (currentRoomData?.code) {
        navigator.clipboard.writeText(currentRoomData.code);
        showToast(i18n.t('codeCopied'), 'success');
        sfx.click();
      }
    });
  }

  // Copy Link
  const copyLinkBtn = document.getElementById('copy-room-link-btn');
  if (copyLinkBtn) {
    copyLinkBtn.addEventListener('click', () => {
      if (currentRoomData?.id) {
        const link = `${window.location.origin}/room/${currentRoomData.id}`;
        navigator.clipboard.writeText(link);
        showToast(i18n.getLanguage() === 'ar' ? 'تم نسخ الرابط' : 'Link copied', 'success');
        sfx.click();
      }
    });
  }

  // Leave Room
  const leaveBtn = document.getElementById('leave-room-btn');
  if (leaveBtn) {
    leaveBtn.addEventListener('click', () => {
      const confirmText = i18n.getLanguage() === 'ar' ? 'هل أنت متأكد من مغادرة الغرفة؟' : 'Are you sure you want to leave the room?';
      if (confirm(confirmText)) {
        if (currentGameClient && typeof currentGameClient.destroy === 'function') {
          try { currentGameClient.destroy(); } catch (err) {}
        }
        if (roomLoadTimeout) {
          clearTimeout(roomLoadTimeout);
          roomLoadTimeout = null;
        }
        socket.leaveRoom();
        window.location.href = '/lobby.html';
      }
    });
  }

  // Cleanup local client resources on page unload WITHOUT emitting LEAVE_ROOM
  // so refreshing the tab preserves the server's reconnection grace window!
  window.addEventListener('beforeunload', () => {
    if (currentGameClient && typeof currentGameClient.destroy === 'function') {
      try { currentGameClient.destroy(); } catch (err) {}
    }
    if (roomLoadTimeout) {
      clearTimeout(roomLoadTimeout);
    }
  });

  // Send Chat
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input-text');
  if (chatForm && chatInput) {
    chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!currentRoomData || !CHAT_ENABLED_GAMES.has(currentRoomData.gameType)) return;
      const text = chatInput.value.trim();
      if (text) {
        socket.sendChatMessage(text, currentRoomData.id);
        chatInput.value = '';
      }
    });
  }

  // Sidebar Tab Switcher
  document.querySelectorAll('.sidebar-tab-btn').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-tab');
      document.querySelectorAll('.sidebar-tab-btn').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.sidebar-tab-panel').forEach(p => p.classList.remove('active'));

      tab.classList.add('active');
      const panel = document.getElementById(`panel-${target}`);
      if (panel) panel.classList.add('active');
    });
  });

  // Mobile Sidebar Toggle
  const mobileSidebarToggleBtn = document.getElementById('mobile-sidebar-toggle-btn');
  const sidebar = document.querySelector('.room-sidebar');
  if (mobileSidebarToggleBtn && sidebar) {
    mobileSidebarToggleBtn.addEventListener('click', () => {
      sidebar.classList.toggle('mobile-open');
      const isOpen = sidebar.classList.contains('mobile-open');
      mobileSidebarToggleBtn.classList.toggle('btn-primary', isOpen);
      mobileSidebarToggleBtn.classList.toggle('btn-outline', !isOpen);
      const indicator = document.querySelector('.sidebar-unread-indicator');
      if (isOpen && indicator) {
        indicator.classList.remove('has-unread');
      }
    });
  }
}
