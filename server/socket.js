/**
 * Socket.IO Multiplayer Real-Time Server
 * Manages connections, rooms, turns, chat, and server-authoritative state distribution.
 */

import { Server } from 'socket.io';
import auth from './auth.js';
import users from './users.js';
import rooms, { activeRooms, setRoomBroadcaster } from './rooms.js';
import database from './database.js';
import { calculateMatchPoints, defaultExtractRankings } from './points.js';
import { scheduleBotTurn, cancelBotTurn } from './bots/bot-manager.js';
import { SOCKET_EVENTS, ROOM_STATUS, ERROR_CODES, GameActionError } from '../shared/constants.js';
import { sanitizeChatMessage } from '../shared/validation.js';

// Import Game Engines
import UnoGame from './games/uno.js';
import ChessGame from './games/chess.js';
import DominoGame from './games/domino.js';
import DrawGame from './games/draw.js';
import BattleshipGame from './games/battleship.js';
import SpyfallGame from './games/spyfall.js';
import ZombieGame from './games/zombie.js';

const GAME_ENGINES = {
  uno: UnoGame,
  chess: ChessGame,
  domino: DominoGame,
  draw: DrawGame,
  battleship: BattleshipGame,
  spyfall: SpyfallGame,
  zombie: ZombieGame
};

// Map of userId -> Set of socket IDs
const userSockets = new Map();
// Map of socketId -> currentRoomId
const socketRoomMap = new Map();

// Map of actionId -> timestamp for idempotent deduplication
const processedActions = new Map();
const DEBUG_SOCKET = process.env.DEBUG_SOCKET === '1';
const logSocket = (...args) => { if (DEBUG_SOCKET) console.log(...args); };

setInterval(() => {
  const now = Date.now();
  for (const [key, ts] of processedActions.entries()) {
    if (now - ts > 60000) {
      processedActions.delete(key);
    }
  }
}, 30000).unref();

// Global io instance reference
let ioInstance = null;

export function getIO() {
  return ioInstance;
}

export function disconnectBannedUser(userId, reason = 'Account banned') {
  const sockets = userSockets.get(userId);
  if (sockets && sockets.size > 0 && ioInstance) {
    for (const socketId of sockets) {
      const socket = ioInstance.sockets?.sockets?.get(socketId);
      if (socket) {
        socket.emit('user:banned', { reason });
        socket.disconnect(true);
      }
    }
    userSockets.delete(userId);
  }
}

export function getUserPresence(userId) {
  const sockets = userSockets.get(userId);
  if (!sockets || sockets.size === 0) {
    return { online: false, inGame: false, roomCode: null, gameType: null };
  }
  for (const sId of sockets) {
    const rId = socketRoomMap.get(sId);
    if (rId) {
      const room = rooms.getRoomById(rId);
      if (room) {
        return { online: true, inGame: true, roomCode: room.code, gameType: room.gameType };
      }
    }
  }
  return { online: true, inGame: false, roomCode: null, gameType: null };
}

export function sendFriendInviteToUser(targetUserId, invitePayload) {
  const sockets = userSockets.get(targetUserId);
  if (!sockets || sockets.size === 0 || !ioInstance) return false;
  for (const sId of sockets) {
    ioInstance.to(sId).emit(SOCKET_EVENTS.FRIEND_INVITE, invitePayload);
  }
  return true;
}

export function forceCloseRoom(roomId, adminUsername = 'Admin') {
  const room = rooms.getRoomById(roomId);
  if (!room) return null;
  const info = { id: room.id, code: room.code, gameType: room.gameType };
  if (ioInstance) {
    ioInstance.to(`room:${room.id}`).emit(SOCKET_EVENTS.ROOM_CLOSED, {
      roomId: room.id,
      reason: `تم إغلاق الغرفة بواسطة الإدارة (${adminUsername})`,
      reasonEn: `Room closed by admin (${adminUsername})`
    });
  }
  rooms.closeRoom(room.id);
  broadcastLobbyRoomRemoved(room.id);
  return info;
}

/**
 * Broadcast full room and game state to each participant securely
 */
export function broadcastRoomState(room) {
  if (!room || !ioInstance) return;

  logSocket(`[ROOM STATE BROADCAST] room=${room.id} code=${room.code} players=${room.players.length} status=${room.status}`);

  // Attach match-finished callbacks for timer-driven endings
  if (room.gameType === 'draw' && !room.onDrawMatchFinished) {
    room.onDrawMatchFinished = handleMatchFinished;
  }
  if (room.gameType === 'zombie' && !room.onZombieFrame) {
    room.onZombieFrame = (r, frame) => {
      if (ioInstance) ioInstance.to(`room:${r.id}`).emit(SOCKET_EVENTS.ZOMBIE_FRAME, frame);
    };
  }
  if (!room.onMatchFinished) {
    room.onMatchFinished = handleMatchFinished;
  }

  // Build public room metadata ONCE per broadcast instead of N+1 times
  const publicRoom = room.getPublicRoomInfo();

  // Send personalized state ONLY to sockets currently attached to THIS room
  for (const player of room.players) {
    if (player.isBot) continue;
    const playerSockets = userSockets.get(player.id);
    if (!playerSockets || playerSockets.size === 0) continue;

    let personalizedState = null;
    for (const sId of playerSockets) {
      if (socketRoomMap.get(sId) !== room.id) continue;
      if (!personalizedState) {
        personalizedState = room.getStateForPlayer(player.id, publicRoom);
        if (personalizedState.game && !personalizedState.game.roomId) {
          personalizedState.game = { ...personalizedState.game, roomId: room.id };
        }
      }
      ioInstance.to(sId).emit(SOCKET_EVENTS.ROOM_STATE, personalizedState);
      if (personalizedState.game) {
        ioInstance.to(sId).emit(SOCKET_EVENTS.GAME_STATE, personalizedState.game);
      }
    }
  }

  // Send sanitized public state to each spectator currently attached to THIS room
  const spectators = room.spectators || [];
  if (spectators.length > 0) {
    const sharedPubGame = room.gameInstance
      ? (typeof room.gameInstance.getPublicState === 'function'
          ? room.gameInstance.getPublicState()
          : room.gameInstance.getStateForPlayer(null))
      : null;
    const now = Date.now();
    const gVer = room.gameInstance ? (room.gameInstance.version || 1) : 0;

    for (const spec of spectators) {
      const specSockets = userSockets.get(spec.id);
      if (!specSockets || specSockets.size === 0) continue;
      let specState = null;
      let specGame = null;
      for (const sId of specSockets) {
        if (socketRoomMap.get(sId) !== room.id) continue;
        if (!specState) {
          specGame = sharedPubGame ? {
            ...sharedPubGame,
            roomId: room.id,
            myPlayerId: spec.id,
            isSpectator: true,
            myHand: [],
            myColor: 'spectator'
          } : null;
          specState = {
            room: publicRoom,
            game: specGame,
            myPlayerId: spec.id,
            isHost: false,
            isSpectator: true,
            version: room.version,
            gameStateVersion: gVer,
            serverTime: now
          };
        }
        ioInstance.to(sId).emit(SOCKET_EVENTS.ROOM_STATE, specState);
        if (specGame) {
          ioInstance.to(sId).emit(SOCKET_EVENTS.GAME_STATE, specGame);
        }
      }
    }
  }

  // Schedule AI bot move if it is currently a bot's turn
  if (room.status === ROOM_STATUS.PLAYING && room.gameInstance) {
    scheduleBotTurn(room, {
      onAfterAction: (r) => {
        broadcastRoomState(r);
        broadcastLobbyRoomUpdated(r);
      },
      onMatchFinished: (r) => {
        handleMatchFinished(r);
      }
    });
  } else {
    cancelBotTurn(room.id);
  }
}

setRoomBroadcaster(broadcastRoomState);

/**
 * Broadcast lobby notifications
 */
export function broadcastLobbyRoomCreated(room) {
  if (!ioInstance || !room) return;
  if (room.privacy === 'public' && room.status !== ROOM_STATUS.CLOSED) {
    ioInstance.emit(SOCKET_EVENTS.LOBBY_ROOM_CREATED, {
      id: room.id,
      code: room.code,
      gameType: room.gameType,
      hostName: room.players.find(p => p.isHost)?.username || 'Host',
      players: `${room.players.length}/${room.maxPlayers}`,
      status: room.status,
      rules: room.rules,
      createdAt: room.createdAt
    });
  }
}

export function broadcastLobbyRoomUpdated(room) {
  if (!ioInstance || !room) return;
  ioInstance.emit(SOCKET_EVENTS.LOBBY_ROOM_UPDATED, {
    id: room.id,
    code: room.code,
    gameType: room.gameType,
    hostName: room.players.find(p => p.isHost)?.username || 'Host',
    players: `${room.players.length}/${room.maxPlayers}`,
    status: room.status,
    rules: room.rules,
    createdAt: room.createdAt
  });
}

export function broadcastLobbyRoomRemoved(roomId) {
  if (!ioInstance || !roomId) return;
  ioInstance.emit(SOCKET_EVENTS.LOBBY_ROOM_REMOVED, { id: roomId });
}

/**
 * Authoritative Match Completion & Points Awarding Handler
 * Ensures:
 * 1. Strict deduplication (points awarded once per match per player).
 * 2. Only authenticated registered accounts get points (guests get 0).
 * 3. Exact points table & player count conditions applied.
 */
export function handleMatchFinished(room) {
  if (!room || !room.gameInstance) return;
  const game = room.gameInstance;

  // 1. In-memory deduplication guard per match ID
  if (!room.awardedMatchIds) {
    room.awardedMatchIds = new Set();
  }
  const matchId = game.gameId || room.id;
  if (room.awardedMatchIds.has(matchId)) {
    return;
  }
  room.awardedMatchIds.add(matchId);
  room.status = ROOM_STATUS.FINISHED;
  cancelBotTurn(room.id);

  // Skip official store points in bot practice matches to prevent farming,
  // while still broadcasting final game-over state immediately.
  if (typeof room.hasBots === 'function' && room.hasBots()) {
    game.awardedPoints = {};
    broadcastRoomState(room);
    broadcastLobbyRoomUpdated(room);
    return;
  }

  // 2. Extract authoritative rankings from the game engine
  const rankings = (typeof game.getFinalRankings === 'function')
    ? game.getFinalRankings()
    : defaultExtractRankings(game, room.players);

  // 3. Calculate points according to official rules
  const isDraw = Boolean(game.draw);
  const totalPlayersCount = room.players.length;
  const pointsMap = calculateMatchPoints(room.gameType, rankings, totalPlayersCount, isDraw);

  game.finalRankings = rankings;
  game.awardedPoints = {};
  for (const [pId, pts] of pointsMap.entries()) {
    game.awardedPoints[pId] = pts;
  }

  // 4. Broadcast winning/end state to ALL players immediately with zero disk delay
  broadcastRoomState(room);
  broadcastLobbyRoomUpdated(room);

  // 5. Offload database persistence off the hot real-time network path
  setImmediate(() => {
    try {
      database.updateRoomStatus(room.id, ROOM_STATUS.FINISHED);
      database.recordMatchResult({
        gameId: matchId,
        roomId: room.id,
        gameType: room.gameType,
        players: room.players.map(p => ({ id: p.id, username: p.username, isGuest: p.isGuest })),
        winner: game.winner,
        loser: game.loser,
        draw: isDraw,
        reason: game.reason || 'NORMAL_FINISH',
        scores: game.scores || {},
        rankings,
        awardedPoints: game.awardedPoints,
        startedAt: game.startedAt || Date.now(),
        endedAt: game.endedAt || Date.now()
      });

      for (const p of room.players) {
        const playerRankObj = rankings.find(r => r.id === p.id);
        const rank = playerRankObj ? playerRankObj.rank : null;
        const pts = pointsMap.get(p.id) || 0;
        const isWin = !isDraw && (rank === 1);
        const isLoss = !isDraw && (rank !== null && rank > 1);

        database.awardMatchPoints({
          matchId,
          userId: p.id,
          gameType: room.gameType,
          points: pts,
          rank,
          isWin,
          isLoss,
          isDraw
        });
      }
    } catch (dbErr) {
      console.error('Failed to record match stats and award points in background:', dbErr);
    }
  });
}

export function setupSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: process.env.CORS_ORIGIN || '*',
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      credentials: true
    },
    transports: ['websocket', 'polling'],
    perMessageDeflate: { threshold: 1024 },
    pingTimeout: 20000,
    pingInterval: 25000,
    allowEIO3: true
  });

  ioInstance = io;

  // Authentication Middleware
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token || socket.handshake.query?.token;
    if (!token) {
      return next(new Error('Authentication token required'));
    }

    const user = auth.verifyToken(token);
    if (!user) {
      return next(new Error('Invalid or expired authentication token'));
    }

    socket.user = user;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.user;
    console.log(`[SOCKET CONNECT] id=${socket.id} user=${user.username} (${user.id})`);

    // Track user socket
    if (!userSockets.has(user.id)) {
      userSockets.set(user.id, new Set());
    }
    userSockets.get(user.id).add(socket.id);

    // Join Room (supports joining as Spectator when game is in progress or full, or explicit asSpectator)
    socket.on(SOCKET_EVENTS.JOIN_ROOM, ({ roomId, code, asSpectator = false }) => {
      try {
        console.log(`[ROOM JOIN] socket=${socket.id} user=${user.username} roomId=${roomId} code=${code} asSpectator=${asSpectator}`);

        let room = null;
        if (roomId) {
          room = rooms.getRoomById(roomId);
        }
        if (!room && (code || roomId)) {
          room = rooms.getRoomByCode(code || roomId);
        }

        if (!room) {
          return socket.emit(SOCKET_EVENTS.ERROR, {
            code: 'ROOM_NOT_FOUND',
            messageEn: 'Room not found',
            messageAr: 'الغرفة غير موجودة'
          });
        }

        const existingPlayer = room.players.find(p => p.id === user.id);
        const wantsSpectator = Boolean(asSpectator) || (!existingPlayer && (room.status !== ROOM_STATUS.WAITING || room.players.length >= room.maxPlayers));

        if (wantsSpectator && !existingPlayer) {
          if (room.settings.allowSpectators === false) {
            return socket.emit(SOCKET_EVENTS.ERROR, {
              code: 'ROOM_STARTED',
              messageEn: 'Game already in progress and spectators are disabled',
              messageAr: 'اللعبة بدأت بالفعل والمشاهدة غير مفعلة'
            });
          }
          const spectator = room.addSpectator(user);
          const channel = `room:${room.id}`;
          socket.join(channel);
          socketRoomMap.set(socket.id, room.id);

          socket.emit(SOCKET_EVENTS.ROOM_JOINED, {
            roomId: room.id,
            roomCode: room.code,
            isSpectator: true,
            spectator
          });

          io.to(channel).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
            id: `sys_${Date.now()}_${Math.random()}`,
            isSystem: true,
            messageEn: `👁️ ${user.username} joined as a spectator`,
            messageAr: `👁️ انضم ${user.username} كمتفرج`,
            timestamp: Date.now()
          });

          broadcastRoomState(room);
          broadcastLobbyRoomUpdated(room);
          return;
        }

        if (room.locked && !existingPlayer) {
          return socket.emit(SOCKET_EVENTS.ERROR, {
            code: 'ROOM_LOCKED',
            messageEn: 'Room is locked',
            messageAr: 'الغرفة مغلقة'
          });
        }

        // Add or re-activate player in room
        const isHost = (room.hostId === user.id);
        const wasExisting = Boolean(existingPlayer);
        const wasDisconnected = existingPlayer && !existingPlayer.connected;
        const player = room.addPlayer(user, isHost);

        // Associate socket with unified Socket.IO room channel
        const channel = `room:${room.id}`;
        socket.join(channel);
        socketRoomMap.set(socket.id, room.id);

        // Send acknowledgement to the joining client
        socket.emit(SOCKET_EVENTS.ROOM_JOINED, {
          roomId: room.id,
          roomCode: room.code,
          player,
          isReconnect: wasExisting
        });

        // Notify other room members
        if (wasDisconnected) {
          socket.to(channel).emit(SOCKET_EVENTS.ROOM_PLAYER_RECONNECTED, {
            playerId: user.id,
            username: user.username
          });
        } else if (!wasExisting) {
          socket.to(channel).emit(SOCKET_EVENTS.ROOM_PLAYER_JOINED, {
            player,
            username: user.username
          });

          io.to(channel).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
            id: `sys_${Date.now()}_${Math.random()}`,
            isSystem: true,
            messageEn: `${user.username} joined the room`,
            messageAr: `انضم ${user.username} إلى الغرفة`,
            timestamp: Date.now()
          });
        }

        // Broadcast updated room state to all players
        broadcastRoomState(room);

        // Update lobby count
        broadcastLobbyRoomUpdated(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, {
          code: 'JOIN_FAILED',
          messageEn: err.message || 'Failed to join room',
          messageAr: err.message || 'تعذر الانضمام إلى الغرفة'
        });
      }
    });

    // Leave Room
    socket.on(SOCKET_EVENTS.LEAVE_ROOM, ({ roomId } = {}) => {
      try {
        console.log(`[ROOM LEAVE] socket=${socket.id} user=${user.username} roomId=${roomId}`);
        const targetRoomId = roomId || socketRoomMap.get(socket.id);
        const room = rooms.getRoomById(targetRoomId);
        if (!room) return;

        const channel = `room:${room.id}`;
        socket.leave(channel);
        socketRoomMap.delete(socket.id);

        const removedSpec = room.removeSpectator(user.id);
        const removed = room.removePlayer(user.id);
        if (removedSpec && !removed) {
          broadcastRoomState(room);
          broadcastLobbyRoomUpdated(room);
          return;
        }
        if (removed) {
          io.to(channel).emit(SOCKET_EVENTS.ROOM_PLAYER_LEFT, {
            playerId: user.id,
            username: user.username
          });

          io.to(channel).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
            id: `sys_${Date.now()}_${Math.random()}`,
            isSystem: true,
            messageEn: `${user.username} left the room`,
            messageAr: `غادر ${user.username} الغرفة`,
            timestamp: Date.now()
          });

          const noHumansLeft = room.status === ROOM_STATUS.CLOSED
            || room.players.length === 0
            || !room.hasAnyHumans()
            || !room.hasConnectedHumans();

          if (noHumansLeft) {
            cancelBotTurn(room.id);
            rooms.closeRoom(room.id);
            broadcastLobbyRoomRemoved(room.id);
          } else {
            if (room.status === ROOM_STATUS.PLAYING && room.gameInstance && typeof room.gameInstance.handlePlayerLeft === 'function') {
              room.gameInstance.handlePlayerLeft(user.id);
              if (['GAME_OVER', 'MATCH_END', 'FINISHED'].includes(room.gameInstance.status)) {
                handleMatchFinished(room);
              } else {
                broadcastRoomState(room);
                broadcastLobbyRoomUpdated(room);
              }
            } else {
              broadcastRoomState(room);
              broadcastLobbyRoomUpdated(room);
            }
          }
        }

        socket.emit(SOCKET_EVENTS.ROOM_CLOSED, { reason: 'You left the room' });
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Start Game (Host only)
    socket.on(SOCKET_EVENTS.START_GAME, ({ roomId }) => {
      try {
        console.log(`[GAME START] socket=${socket.id} user=${user.username} roomId=${roomId}`);
        const room = rooms.getRoomById(roomId);
        if (!room) throw new Error('Room not found');

        const EngineClass = GAME_ENGINES[room.gameType];
        if (!EngineClass) throw new Error('Game engine not available');

        if (room.gameType === 'zombie' && !room.onZombieFrame) {
          room.onZombieFrame = (r, frame) => {
            if (ioInstance) ioInstance.to(`room:${r.id}`).emit(SOCKET_EVENTS.ZOMBIE_FRAME, frame);
          };
        }
        if (!room.onMatchFinished) {
          room.onMatchFinished = handleMatchFinished;
        }

        room.startGame(user.id, EngineClass);
        const channel = `room:${room.id}`;

        io.to(channel).emit(SOCKET_EVENTS.ROOM_STARTED, { roomId: room.id });

        io.to(channel).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
          id: `sys_${Date.now()}_${Math.random()}`,
          isSystem: true,
          messageEn: 'The game has started!',
          messageAr: 'بدأت اللعبة!',
          timestamp: Date.now()
        });

        broadcastRoomState(room);
        broadcastLobbyRoomUpdated(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Restart Game (Host only)
    socket.on(SOCKET_EVENTS.RESTART_GAME, ({ roomId }) => {
      try {
        const room = rooms.getRoomById(roomId);
        if (!room) throw new Error('Room not found');

        const EngineClass = GAME_ENGINES[room.gameType];
        room.restartGame(user.id, EngineClass);
        const channel = `room:${room.id}`;

        io.to(channel).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
          id: `sys_${Date.now()}_${Math.random()}`,
          isSystem: true,
          messageEn: 'Game restarted by host',
          messageAr: 'تمت إعادة بدء اللعبة بواسطة المضيف',
          timestamp: Date.now()
        });

        broadcastRoomState(room);
        broadcastLobbyRoomUpdated(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Update Settings & Rules (Host only)
    socket.on(SOCKET_EVENTS.UPDATE_SETTINGS, ({ roomId, settings, rules }) => {
      try {
        console.log(`[ROOM SETTINGS] user=${user.username} roomId=${roomId}`);
        const room = rooms.getRoomById(roomId);
        if (!room) throw new Error('Room not found');

        room.updateSettings(user.id, settings, rules);
        const channel = `room:${room.id}`;

        io.to(channel).emit(SOCKET_EVENTS.ROOM_SETTINGS_UPDATED, {
          settings: room.settings,
          rules: room.rules
        });

        broadcastRoomState(room);
        broadcastLobbyRoomUpdated(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Kick Player (Host only)
    socket.on(SOCKET_EVENTS.KICK_PLAYER, ({ roomId, targetUserId }) => {
      try {
        const room = rooms.getRoomById(roomId);
        if (!room) throw new Error('Room not found');

        const kicked = room.kickPlayer(user.id, targetUserId);
        if (kicked) {
          const kickedSockets = userSockets.get(targetUserId);
          if (kickedSockets) {
            for (const sId of kickedSockets) {
              io.to(sId).emit(SOCKET_EVENTS.NOTIFICATION, {
                messageEn: 'You have been kicked by the host',
                messageAr: 'تم طردك من الغرفة بواسطة المضيف'
              });
              io.to(sId).emit(SOCKET_EVENTS.ROOM_CLOSED, { reason: 'Kicked' });
            }
          }

          const channel = `room:${room.id}`;
          io.to(channel).emit(SOCKET_EVENTS.ROOM_PLAYER_LEFT, {
            playerId: targetUserId,
            username: kicked.username,
            kicked: true
          });

          io.to(channel).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
            id: `sys_${Date.now()}_${Math.random()}`,
            isSystem: true,
            messageEn: `${kicked.username} was kicked from the room`,
            messageAr: `تم طرد ${kicked.username} من الغرفة`,
            timestamp: Date.now()
          });

          broadcastRoomState(room);
          broadcastLobbyRoomUpdated(room);
        }
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Transfer Host
    socket.on(SOCKET_EVENTS.TRANSFER_HOST, ({ roomId, targetUserId }) => {
      try {
        const room = rooms.getRoomById(roomId);
        if (!room) throw new Error('Room not found');
        if (room.hostId !== user.id) throw new Error('Only current host can transfer host');

        room.transferHost(targetUserId);
        broadcastRoomState(room);
        broadcastLobbyRoomUpdated(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Update Player Skin
    socket.on('player:skin:update', async ({ gameType, skin }) => {
      try {
        console.log(`[SKIN UPDATE] user=${user.username} gameType=${gameType} skin=${skin}`);
        if (skin && skin !== 'default') {
          const owned = database.hasUserSkin(user.id, skin);
          if (!owned) {
            return socket.emit(SOCKET_EVENTS.ERROR, { messageEn: 'Skin not owned', messageAr: 'أنت لا تملك هذا السكن' });
          }
        }
        // Save to DB
        const profile = users.getUserProfile(user.id);
        const prefs = profile.preferences || {};
        prefs.gameSkins = prefs.gameSkins || {};
        prefs.gameSkins[gameType] = skin;
        users.updateProfile(user.id, { preferences: prefs });

        // Update in-memory user reference
        user.preferences = prefs;

        // Broadcast to current room
        const roomId = socketRoomMap.get(socket.id);
        if (roomId) {
          const room = rooms.getRoomById(roomId);
          if (room) {
            const player = room.players.find(p => p.id === user.id);
            if (player) {
              player.preferences = prefs;
            }

            const channel = `room:${room.id}`;
            io.to(channel).emit('player:skin-updated', {
              playerId: user.id,
              gameType,
              skin,
              username: user.username,
              avatar: user.avatar
            });
            broadcastRoomState(room);
          }
        }
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: 'خطأ في تحديث الشكل' });
      }
    });

    // Game Action (Server Authoritative with Atomic Validation & Rollback)
    socket.on(SOCKET_EVENTS.GAME_ACTION, ({ roomId, action, actionId }) => {
      try {
        const effActionId = actionId || action?.actionId;

        // 1. Validate request payload shape
        if (!roomId || typeof roomId !== 'string' || !action || typeof action !== 'object' || !action.type) {
          socket.emit(SOCKET_EVENTS.GAME_ERROR, {
            code: ERROR_CODES.INVALID_ACTION,
            messageAr: 'بيانات الحركة غير صالحة',
            messageEn: 'Invalid action payload',
            actionId: effActionId,
            isPlayerError: true
          });
          return;
        }

        // 2. Validate Room
        const targetRoomId = roomId || socketRoomMap.get(socket.id);
        const room = rooms.getRoomById(targetRoomId);
        if (!room) {
          socket.emit(SOCKET_EVENTS.GAME_ERROR, {
            code: ERROR_CODES.ROOM_NOT_FOUND,
            messageAr: 'الغرفة غير موجودة',
            messageEn: 'Room not found',
            actionId: effActionId,
            isPlayerError: true
          });
          return;
        }

        // 3. Validate Player is member of Room
        const isPlayer = room.players.some(p => p.id === user.id);
        if (!isPlayer) {
          socket.emit(SOCKET_EVENTS.GAME_ERROR, {
            code: ERROR_CODES.PLAYER_NOT_IN_GAME,
            messageAr: 'أنت لست عضواً في هذه الغرفة',
            messageEn: 'Player not member of room',
            actionId: effActionId,
            isPlayerError: true
          });
          return;
        }

        // 4. Validate Game is Active
        if (!room.gameInstance || room.status !== ROOM_STATUS.PLAYING) {
          const isFinished = room.status === ROOM_STATUS.FINISHED || (room.gameInstance && (room.gameInstance.status === 'MATCH_END' || room.gameInstance.status === 'FINISHED' || room.gameInstance.status === 'GAME_OVER'));
          socket.emit(SOCKET_EVENTS.GAME_ERROR, {
            code: isFinished ? ERROR_CODES.GAME_ALREADY_FINISHED : ERROR_CODES.GAME_NOT_ACTIVE,
            messageAr: isFinished ? 'انتهت اللعبة بالفعل' : 'لا توجد مباراة نشطة حالياً',
            messageEn: isFinished ? 'Game already finished' : 'No game currently active',
            actionId: effActionId,
            isPlayerError: true
          });
          if (room.gameInstance) {
            socket.emit(SOCKET_EVENTS.GAME_STATE, room.gameInstance.getStateForPlayer(user.id));
          }
          return;
        }

        // 5. Deduplication check (Idempotency)
        const dupKey = effActionId ? `${room.id}:${user.id}:${effActionId}` : null;
        if (dupKey && processedActions.has(dupKey)) {
          console.log(`[GAME ACTION DUPLICATE IGNORED] key=${dupKey} user=${user.username}`);
          socket.emit(SOCKET_EVENTS.GAME_STATE, room.gameInstance.getStateForPlayer(user.id));
          return;
        }

        logSocket(`[GAME ACTION] user=${user.username} roomId=${room.id} action=${action.type} id=${effActionId}`);

        // 6. Snapshot current game state before execution (Atomic Transaction)
        const snapshot = (typeof room.gameInstance.createSnapshot === 'function')
          ? room.gameInstance.createSnapshot()
          : null;

        try {
          // Execute authoritative game action
          const result = room.gameInstance.handleAction(user.id, action);

          // Mark actionId as processed successfully
          if (dupKey) {
            processedActions.set(dupKey, Date.now());
          }

          // Increment versions
          if (room.gameInstance) {
            room.gameInstance.version = (room.gameInstance.version || 0) + 1;
          }
          room.version++;

          // Check if match ended and record stats & match result
          const game = room.gameInstance;
          if (game.status === 'GAME_OVER' || game.status === 'MATCH_END' || game.status === 'FINISHED') {
            handleMatchFinished(room);
          } else {
            // Broadcast valid new state to ALL players in room immediately
            broadcastRoomState(room);
          }

        } catch (actionErr) {
          // ATOMIC ROLLBACK: Restore state snapshot so game state is pristine!
          if (snapshot && typeof room.gameInstance.restoreSnapshot === 'function') {
            room.gameInstance.restoreSnapshot(snapshot);
          }

          console.warn(`[GAME_ACTION_REJECTED] user=${user.username} action=${action?.type} code=${actionErr.code || 'ERR'} reason=${actionErr.message}`);

          const errorCode = actionErr.code || (
            (actionErr.message && (actionErr.message.includes('دورك') || actionErr.message.includes('حركتك')))
              ? ERROR_CODES.NOT_YOUR_TURN
              : ERROR_CODES.INVALID_MOVE
          );
          const messageAr = actionErr.messageAr || actionErr.message || 'هذه الحركة غير مسموحة';
          const messageEn = actionErr.messageEn || actionErr.message || 'Illegal move';

          const errPayload = {
            code: errorCode,
            messageAr,
            messageEn,
            actionId: effActionId,
            isPlayerError: true
          };

          // Emit GAME_ERROR & ERROR to THIS PLAYER'S SOCKET ONLY!
          // NEVER broadcast error to other players!
          socket.emit(SOCKET_EVENTS.GAME_ERROR, errPayload);
          socket.emit(SOCKET_EVENTS.ERROR, errPayload);

          // Resend current valid state to THIS player so their UI resynchronizes instantly without refresh!
          if (room.gameInstance) {
            socket.emit(SOCKET_EVENTS.GAME_STATE, room.gameInstance.getStateForPlayer(user.id));
          }
        }
      } catch (fatalErr) {
        console.error('[UNEXPECTED_GAME_ACTION_ERROR]', fatalErr);
        socket.emit(SOCKET_EVENTS.GAME_ERROR, {
          code: ERROR_CODES.INTERNAL_ERROR,
          messageAr: 'حدث خطأ في معالجة الحركة',
          messageEn: 'Internal error processing action',
          isPlayerError: true
        });
      }
    });

    // Sync Game State on demand
    socket.on(SOCKET_EVENTS.SYNC_STATE, ({ roomId }) => {
      try {
        const targetRoomId = roomId || socketRoomMap.get(socket.id);
        if (!targetRoomId) return;
        const room = rooms.getRoomById(targetRoomId);
        if (room) {
          console.log(`[SYNC STATE REQUEST] user=${user.username} roomId=${room.id} rev=${room.version}`);
          const pState = room.getStateForPlayer(user.id);
          socket.emit(SOCKET_EVENTS.ROOM_STATE, pState);
          if (pState.game) {
            socket.emit(SOCKET_EVENTS.GAME_STATE, pState.game);
          }
        }
      } catch (err) {
        console.error('[SYNC ERROR]:', err);
      }
    });

    // Rematch Consensus Voting
    socket.on(SOCKET_EVENTS.VOTE_REMATCH, ({ roomId }) => {
      try {
        const room = rooms.getRoomById(roomId);
        if (!room) throw new Error('Room not found');

        const voteResult = room.voteRematch(user.id);
        const channel = `room:${room.id}`;

        io.to(channel).emit(SOCKET_EVENTS.REMATCH_UPDATE, {
          votedCount: voteResult.votedCount,
          totalNeeded: voteResult.totalNeeded,
          votedPlayers: Array.from(room.rematchVotes),
          userWhoVoted: user.username
        });

        io.to(channel).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
          id: `sys_${Date.now()}_${Math.random()}`,
          isSystem: true,
          messageEn: `${user.username} is ready for a rematch (${voteResult.votedCount}/${voteResult.totalNeeded})`,
          messageAr: `${user.username} جاهز لإعادة المباراة (${voteResult.votedCount}/${voteResult.totalNeeded})`,
          timestamp: Date.now()
        });

        if (voteResult.ready) {
          const EngineClass = GAME_ENGINES[room.gameType];
          if (EngineClass) {
            room.startNextGame(EngineClass);

            io.to(channel).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
              id: `sys_${Date.now()}_${Math.random()}`,
              isSystem: true,
              messageEn: 'All players agreed! New match has started.',
              messageAr: 'وافق جميع اللاعبين! بدأت مباراة جديدة.',
              timestamp: Date.now()
            });
          }
        }

        broadcastRoomState(room);
        broadcastLobbyRoomUpdated(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Next Round Trigger
    socket.on(SOCKET_EVENTS.NEXT_ROUND, ({ roomId }) => {
      try {
        const room = rooms.getRoomById(roomId);
        if (!room) throw new Error('Room not found');
        if (!room.gameInstance) throw new Error('No game is currently active');

        if (typeof room.gameInstance.startNextRound === 'function') {
          room.gameInstance.startNextRound();
        } else {
          room.gameInstance.handleAction(user.id, { type: 'NEXT_ROUND' });
        }

        broadcastRoomState(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Per-socket rate limits for chat & emotes
    let chatTimestamps = [];
    let lastEmoteAt = 0;

    // Chat Message (rate-limited: max 5 messages per 5s)
    socket.on(SOCKET_EVENTS.CHAT_MESSAGE, ({ roomId, message }) => {
      try {
        const now = Date.now();
        chatTimestamps = chatTimestamps.filter(ts => now - ts < 5000);
        if (chatTimestamps.length >= 5) {
          return socket.emit(SOCKET_EVENTS.ERROR, {
            messageEn: 'You are sending messages too quickly. Please wait a moment.',
            messageAr: 'ترسل الرسائل بسرعة كبيرة، يرجى الانتظار لحظة.'
          });
        }
        chatTimestamps.push(now);

        const cleanMessage = sanitizeChatMessage(message);
        if (!cleanMessage) return;

        // Draw & Guess live guessing intercept!
        const room = rooms.getRoomById(roomId);
        if (room && room.gameType === 'draw' && room.status === 'PLAYING' && room.gameInstance && typeof room.gameInstance.evaluateGuess === 'function') {
          const guessRes = room.gameInstance.evaluateGuess(user.id, cleanMessage);
          if (guessRes.status === 'CORRECT') {
            io.to(`room:${roomId}`).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
              id: `guess_${Date.now()}_${Math.random()}`,
              isSystem: true,
              isGuessCorrect: true,
              messageEn: `🎉 ${user.username} guessed the word! (+${guessRes.pointsAwarded} pts)`,
              messageAr: `🎉 خَمّن ${user.username} الكلمة الصحيحة! (+${guessRes.pointsAwarded} نقطة)`,
              timestamp: now
            });
            broadcastRoomState(room);
            return;
          }
          if (guessRes.status === 'CLOSE') {
            socket.emit(SOCKET_EVENTS.CHAT_BROADCAST, {
              id: `hint_${Date.now()}_${Math.random()}`,
              isSystem: true,
              isPrivateHint: true,
              messageEn: `🔥 "${cleanMessage}" — You are very close!`,
              messageAr: `🔥 "${cleanMessage}" — أنت قريب جداً!`,
              timestamp: now
            });
            return;
          }
          if (guessRes.status === 'DRAWER_LEAK' || guessRes.status === 'ALREADY_GUESSED' || guessRes.status === 'SPECTATOR_BLOCKED') {
            socket.emit(SOCKET_EVENTS.CHAT_BROADCAST, {
              id: `blk_${Date.now()}_${Math.random()}`,
              isSystem: true,
              messageEn: '🚫 You cannot reveal the secret word in chat!',
              messageAr: '🚫 لا يمكنك كتابة الكلمة السرية في الدردشة!',
              timestamp: now
            });
            return;
          }
        }

        const chatObj = {
          id: `msg_${Date.now()}_${Math.random()}`,
          roomId,
          userId: user.id,
          username: user.username,
          avatar: user.avatar,
          message: cleanMessage,
          timestamp: now
        };

        // Broadcast immediately with 0ms disk latency, then persist asynchronously
        io.to(`room:${roomId}`).emit(SOCKET_EVENTS.CHAT_BROADCAST, chatObj);
        setImmediate(() => {
          try { database.saveChatMessage(chatObj); } catch {}
        });
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: 'Failed to send chat', messageAr: 'تعذر إرسال المحادثة' });
      }
    });

    // Add AI Bot (Host only, WAITING state)
    socket.on(SOCKET_EVENTS.ADD_BOT, ({ roomId, difficulty = 'medium' }) => {
      try {
        const targetRoomId = roomId || socketRoomMap.get(socket.id);
        const room = rooms.getRoomById(targetRoomId);
        if (!room) throw new Error('Room not found');
        const bot = room.addBot(user.id, difficulty);

        io.to(`room:${room.id}`).emit(SOCKET_EVENTS.CHAT_BROADCAST, {
          id: `sys_${Date.now()}_${Math.random()}`,
          isSystem: true,
          messageEn: `${bot.username} joined the room`,
          messageAr: `انضم ${bot.username} إلى الغرفة`,
          timestamp: Date.now()
        });

        broadcastRoomState(room);
        broadcastLobbyRoomUpdated(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Remove AI Bot (Host only, WAITING state)
    socket.on(SOCKET_EVENTS.REMOVE_BOT, ({ roomId, botId }) => {
      try {
        const targetRoomId = roomId || socketRoomMap.get(socket.id);
        const room = rooms.getRoomById(targetRoomId);
        if (!room) throw new Error('Room not found');
        room.removeBot(user.id, botId);
        broadcastRoomState(room);
        broadcastLobbyRoomUpdated(room);
      } catch (err) {
        socket.emit(SOCKET_EVENTS.ERROR, { messageEn: err.message, messageAr: err.message });
      }
    });

    // Real-Time Draw & Guess Canvas Stroke Relay (fast path without full DOM rebuild)
    socket.on(SOCKET_EVENTS.DRAW_STROKE, ({ roomId, stroke }) => {
      try {
        const targetRoomId = roomId || socketRoomMap.get(socket.id);
        const room = rooms.getRoomById(targetRoomId);
        if (!room || room.gameType !== 'draw' || !room.gameInstance) return;
        const res = room.gameInstance.handleAction(user.id, { type: 'DRAW_STROKE', stroke });
        if (res && res.success && res.stroke) {
          socket.to(`room:${room.id}`).emit(SOCKET_EVENTS.DRAW_STROKE, {
            roomId: room.id,
            stroke: res.stroke
          });
        }
      } catch (e) {}
    });

    // Real-Time Zombie Survival Player Input (fast-path 20Hz without DB or room broadcast)
    socket.on(SOCKET_EVENTS.ZOMBIE_INPUT, (payload) => {
      try {
        const targetRoomId = payload?.roomId || socketRoomMap.get(socket.id);
        const room = rooms.getRoomById(targetRoomId);
        if (!room || room.gameType !== 'zombie' || !room.gameInstance) return;
        room.gameInstance.handleInput(user.id, payload);
      } catch {}
    });

    // Quick Emote Broadcast (rate-limited & ownership verified)
    socket.on(SOCKET_EVENTS.ROOM_EMOTE, ({ roomId, emoteId }) => {
      try {
        const now = Date.now();
        if (now - lastEmoteAt < 1200) return;
        lastEmoteAt = now;

        const targetRoomId = roomId || socketRoomMap.get(socket.id);
        if (!targetRoomId) return;

        const emote = database.getEmoteById(emoteId);
        if (!emote || emote.status !== 'published') return;

        if (emote.price > 0) {
          const owned = database.getUserOwnedEmoteIds(user.id);
          if (!owned.includes(emote.id)) {
            return socket.emit(SOCKET_EVENTS.ERROR, {
              messageEn: 'You need to purchase this emote from the Store first.',
              messageAr: 'يجب شراء هذا التفاعل من المتجر أولاً.'
            });
          }
        }

        io.to(`room:${targetRoomId}`).emit(SOCKET_EVENTS.EMOTE_BROADCAST, {
          userId: user.id,
          username: user.username,
          emoteId: emote.id,
          emoji: emote.emoji,
          name: emote.name,
          soundType: emote.soundType,
          timestamp: now
        });
      } catch (err) {
        // ignore emote error
      }
    });

    // Reconnection Request
    socket.on(SOCKET_EVENTS.RECONNECT, ({ roomId }) => {
      console.log(`[USER RECONNECT] socket=${socket.id} user=${user.username} roomId=${roomId}`);
      const room = rooms.getRoomById(roomId);
      if (room) {
        room.clearDisconnectTimer(user.id);
        room.markPlayerConnected(user.id, true);
        const channel = `room:${room.id}`;
        socket.join(channel);
        socketRoomMap.set(socket.id, room.id);

        socket.to(channel).emit(SOCKET_EVENTS.ROOM_PLAYER_RECONNECTED, {
          playerId: user.id,
          username: user.username
        });

        const pState = room.getStateForPlayer(user.id);
        socket.emit(SOCKET_EVENTS.ROOM_STATE, pState);
        if (pState.game) {
          socket.emit(SOCKET_EVENTS.GAME_STATE, pState.game);
        }

        broadcastRoomState(room);
        broadcastLobbyRoomUpdated(room);
      }
    });

    // Disconnect Handler
    socket.on('disconnect', (reason) => {
      console.log(`[SOCKET DISCONNECT] socket=${socket.id} user=${user.username} reason=${reason}`);
      const uSockets = userSockets.get(user.id);
      if (uSockets) {
        uSockets.delete(socket.id);
        if (uSockets.size === 0) {
          userSockets.delete(user.id);
        }
      }

      const roomId = socketRoomMap.get(socket.id);
      if (roomId) {
        socketRoomMap.delete(socket.id);
        const room = rooms.getRoomById(roomId);
        if (room) {
          // Check if user has no remaining active sockets
          if (!userSockets.has(user.id)) {
            room.markPlayerConnected(user.id, false);
            const channel = `room:${room.id}`;

            io.to(channel).emit(SOCKET_EVENTS.ROOM_PLAYER_LEFT, {
              playerId: user.id,
              username: user.username,
              disconnected: true
            });

            broadcastRoomState(room);
            broadcastLobbyRoomUpdated(room);

            if (room.status === ROOM_STATUS.WAITING) {
              // Wait 6 seconds before removing player from waiting room
              room.clearDisconnectTimer(user.id);
              const timer = setTimeout(() => {
                room.clearDisconnectTimer(user.id);
                if (!userSockets.has(user.id) && room.status === ROOM_STATUS.WAITING) {
                  const removed = room.removePlayer(user.id);
                  if (removed) {
                    console.log(`[ROOM TIMEOUT REMOVAL] user=${user.username} room=${room.id}`);
                    io.to(channel).emit(SOCKET_EVENTS.ROOM_PLAYER_LEFT, {
                      playerId: user.id,
                      username: user.username,
                      timedOut: true
                    });
                    if (room.players.length === 0 || !room.hasAnyHumans()) {
                      cancelBotTurn(room.id);
                      rooms.closeRoom(room.id);
                      broadcastLobbyRoomRemoved(room.id);
                    } else {
                      broadcastRoomState(room);
                      broadcastLobbyRoomUpdated(room);
                    }
                  }
                }
              }, 6000);
              room.disconnectTimers.set(user.id, timer);

            } else if (room.status === ROOM_STATUS.PLAYING) {
              // Shorter grace window (15s) when no other humans are connected (e.g. solo/bot room)
              const onlyBotsRemain = !room.hasConnectedHumans();
              const graceSeconds = onlyBotsRemain ? 15 : 45;

              io.to(channel).emit(SOCKET_EVENTS.DISCONNECT_WARNING, {
                playerId: user.id,
                username: user.username,
                timeoutSeconds: graceSeconds
              });

              room.clearDisconnectTimer(user.id);
              const timer = setTimeout(() => {
                room.clearDisconnectTimer(user.id);
                const stillInRoom = [...socketRoomMap.entries()].some(
                  ([sId, rId]) => rId === room.id && userSockets.get(user.id)?.has(sId)
                );
                if (!stillInRoom && room.status === ROOM_STATUS.PLAYING) {
                  console.log(`[GAME TIMEOUT FORFEIT] user=${user.username} room=${room.id}`);
                  if (!room.hasConnectedHumans()) {
                    cancelBotTurn(room.id);
                    rooms.closeRoom(room.id);
                    broadcastLobbyRoomRemoved(room.id);
                    return;
                  }
                  if (room.gameInstance && typeof room.gameInstance.handlePlayerLeft === 'function') {
                    room.gameInstance.handlePlayerLeft(user.id);
                    if (['GAME_OVER', 'MATCH_END', 'FINISHED'].includes(room.gameInstance.status)) {
                      handleMatchFinished(room);
                    } else {
                      broadcastRoomState(room);
                      broadcastLobbyRoomUpdated(room);
                    }
                  }
                }
              }, graceSeconds * 1000);
              room.disconnectTimers.set(user.id, timer);
            }
          }
        }
      }
    });
  });

  return io;
}

export default setupSocketServer;
