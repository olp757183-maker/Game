/**
 * Room Management System
 * Handles room lifecycle, seats, host permissions, and state delegation.
 */

import crypto from 'node:crypto';
import { ROOM_STATUS, ROOM_PRIVACY, GAME_INFO, GAME_TYPES } from '../shared/constants.js';
import { getEffectiveRules } from '../shared/rules.js';
import database from './database.js';
import { createBotProfile, cancelBotTurn } from './bots/bot-manager.js';

// Active in-memory rooms: roomId -> Room
export const activeRooms = new Map();
// Code lookup: code -> roomId
export const codeToRoomId = new Map();

let roomBroadcaster = null;
export function setRoomBroadcaster(fn) {
  roomBroadcaster = fn;
}

export class Room {
  constructor({ id, code, hostUser, gameType, maxPlayers, privacy = ROOM_PRIVACY.PUBLIC, rules = {} }) {
    this.id = id || crypto.randomUUID();
    this.code = code || Room.generateCode();
    this.hostId = hostUser.id;
    this.gameType = gameType;
    this.status = ROOM_STATUS.WAITING;
    this.privacy = privacy;
    this.locked = false;

    const gameSpec = GAME_INFO[gameType];
    if (!gameSpec) {
      throw new Error(`Unsupported game type: ${gameType}`);
    }
    this.minPlayers = gameSpec.minPlayers;
    this.maxPlayers = Math.min(Math.max(maxPlayers || gameSpec.defaultPlayers, gameSpec.minPlayers), gameSpec.maxPlayers);

    this.rules = getEffectiveRules(gameType, rules);
    this.settings = {
      allowSpectators: true,
      turnTimer: this.rules.turnTimer || 0
    };

    this.players = [];
    this.spectators = [];
    this.gameInstance = null;
    this.rematchVotes = new Set();
    this.createdAt = Date.now();
    this.lastActiveAt = Date.now();
    this.version = 1;
    this.disconnectTimers = new Map();

    // Add initial host player
    this.addPlayer(hostUser, true);
  }

  static generateCode() {
    let code;
    do {
      code = Math.random().toString(36).substring(2, 8).toUpperCase();
    } while (codeToRoomId.has(code));
    return code;
  }

  clearDisconnectTimer(userId) {
    if (this.disconnectTimers.has(userId)) {
      clearTimeout(this.disconnectTimers.get(userId));
      this.disconnectTimers.delete(userId);
    }
  }

  addPlayer(user, isHost = false) {
    // Clear any disconnect timer for this user
    this.clearDisconnectTimer(user.id);

    // If user already in room, update connection
    const existing = this.players.find(p => p.id === user.id);
    if (existing) {
      existing.connected = true;
      existing.username = user.username;
      existing.avatar = user.avatar;
      existing.preferences = user.preferences || {};
      this.version++;
      return existing;
    }

    if (this.status !== ROOM_STATUS.WAITING) {
      throw new Error('Game already in progress');
    }

    if (this.locked) {
      throw new Error('Room is locked');
    }

    if (this.players.length >= this.maxPlayers) {
      throw new Error('Room is full');
    }

    const seat = this.findNextAvailableSeat();
    const playerObj = {
      id: user.id,
      username: user.username,
      avatar: user.avatar,
      isGuest: user.isGuest,
      isBot: Boolean(user.isBot),
      botDifficulty: user.botDifficulty || null,
      preferences: user.preferences || {},
      seat,
      isHost,
      connected: true,
      ready: isHost || Boolean(user.isBot), // Host & Bots are ready by default
      score: 0,
      joinedAt: Date.now()
    };

    this.players.push(playerObj);
    this.lastActiveAt = Date.now();
    this.version++;
    return playerObj;
  }

  hasBots() {
    return this.players.some(p => p.isBot);
  }

  hasAnyHumans() {
    return this.players.some(p => !p.isBot);
  }

  hasConnectedHumans() {
    return this.players.some(p => !p.isBot && p.connected);
  }

  addBot(requesterId, difficulty = 'medium') {
    if (requesterId !== this.hostId) {
      throw new Error('Only the room host can add bots');
    }
    if (this.gameType === GAME_TYPES.DRAW || this.gameType === GAME_TYPES.SPYFALL) {
      throw new Error(this.gameType === GAME_TYPES.SPYFALL
        ? 'لا يمكن إضافة بوتات في لعبة الجاسوس (برا السالفة)'
        : 'لا يمكن إضافة بوتات في لعبة الرسم والتخمين');
    }
    if (this.status !== ROOM_STATUS.WAITING) {
      throw new Error('Cannot add bots after game has started');
    }
    if (this.players.length >= this.maxPlayers) {
      throw new Error('Room is full');
    }
    const botProfile = createBotProfile(this, difficulty);
    return this.addPlayer(botProfile, false);
  }

  removeBot(requesterId, botId) {
    if (requesterId !== this.hostId) {
      throw new Error('Only the room host can remove bots');
    }
    if (this.status !== ROOM_STATUS.WAITING) {
      throw new Error('Cannot remove bots while game is active');
    }
    const idx = this.players.findIndex(p => p.id === botId && p.isBot);
    if (idx === -1) {
      throw new Error('Bot not found in room');
    }
    const removed = this.players.splice(idx, 1)[0];
    this.version++;
    return removed;
  }

  addSpectator(user) {
    if (this.players.some(p => p.id === user.id)) return null;
    if (this.settings.allowSpectators === false) {
      throw new Error('Spectators are not allowed in this room');
    }
    const existing = this.spectators.find(s => s.id === user.id);
    if (existing) {
      existing.username = user.username;
      existing.avatar = user.avatar;
      return existing;
    }
    const spec = {
      id: user.id,
      username: user.username,
      avatar: user.avatar,
      joinedAt: Date.now()
    };
    this.spectators.push(spec);
    this.version++;
    return spec;
  }

  removeSpectator(userId) {
    const idx = this.spectators.findIndex(s => s.id === userId);
    if (idx === -1) return null;
    const removed = this.spectators.splice(idx, 1)[0];
    this.version++;
    return removed;
  }

  findNextAvailableSeat() {
    const taken = new Set(this.players.map(p => p.seat));
    for (let i = 0; i < this.maxPlayers; i++) {
      if (!taken.has(i)) return i;
    }
    return this.players.length;
  }

  removePlayer(userId) {
    this.clearDisconnectTimer(userId);
    const idx = this.players.findIndex(p => p.id === userId);
    if (idx === -1) return null;

    const removed = this.players[idx];
    this.lastActiveAt = Date.now();
    this.version++;

    if (this.status === ROOM_STATUS.WAITING) {
      this.players.splice(idx, 1);
      // Reassign host only to a human player if host left
      if (removed.isHost && this.players.length > 0) {
        const nextHost = this.players.find(p => !p.isBot && p.connected) || this.players.find(p => !p.isBot);
        if (nextHost) {
          this.transferHost(nextHost.id);
        }
      }
      if (!this.hasAnyHumans()) {
        this.status = ROOM_STATUS.CLOSED;
      }
    } else {
      // In-game leave: mark disconnected
      removed.connected = false;
      // Reassign host only to a connected human player
      if (removed.isHost) {
        const nextHost = this.players.find(p => !p.isBot && p.connected && p.id !== userId);
        if (nextHost) {
          this.transferHost(nextHost.id);
        }
      }
      // If no connected human players remain (only bots or everyone left), close room
      if (!this.hasConnectedHumans()) {
        this.status = ROOM_STATUS.CLOSED;
      }
    }

    return removed;
  }

  markPlayerConnected(userId, connected = true) {
    if (connected) {
      this.clearDisconnectTimer(userId);
    }
    const player = this.players.find(p => p.id === userId);
    if (player) {
      player.connected = connected;
      this.lastActiveAt = Date.now();
      this.version++;
    }
    return player;
  }

  transferHost(newHostId) {
    const target = this.players.find(p => p.id === newHostId);
    if (!target) {
      throw new Error('Target player not found in room');
    }

    this.players.forEach(p => { p.isHost = (p.id === newHostId); });
    this.hostId = newHostId;
    this.version++;
    database.updateRoomHost(this.id, newHostId);
    return target;
  }

  kickPlayer(requesterId, targetUserId) {
    if (requesterId !== this.hostId) {
      throw new Error('Only the room host can kick players');
    }
    if (targetUserId === this.hostId) {
      throw new Error('Host cannot kick themselves');
    }
    const idx = this.players.findIndex(p => p.id === targetUserId);
    if (idx === -1) {
      throw new Error('Player not in room');
    }

    const kicked = this.players.splice(idx, 1)[0];
    this.version++;
    if (this.gameInstance && typeof this.gameInstance.handlePlayerLeft === 'function') {
      this.gameInstance.handlePlayerLeft(targetUserId);
    }
    return kicked;
  }

  updateSettings(requesterId, newSettings, newRules) {
    if (requesterId !== this.hostId) {
      throw new Error('Only the host can update room settings');
    }
    if (this.status === ROOM_STATUS.PLAYING) {
      throw new Error('Cannot change rules while a game is active');
    }

    if (newRules) {
      this.rules = getEffectiveRules(this.gameType, newRules);
    }

    if (newSettings) {
      if (typeof newSettings.maxPlayers === 'number') {
        const spec = GAME_INFO[this.gameType];
        const val = Math.max(spec.minPlayers, Math.min(newSettings.maxPlayers, spec.maxPlayers));
        if (val >= this.players.length) {
          this.maxPlayers = val;
        }
      }
      if (typeof newSettings.locked === 'boolean') {
        this.locked = newSettings.locked;
      }
      if (typeof newSettings.privacy === 'string' && [ROOM_PRIVACY.PUBLIC, ROOM_PRIVACY.PRIVATE].includes(newSettings.privacy)) {
        this.privacy = newSettings.privacy;
      }
      this.settings = { ...this.settings, ...newSettings };
    }

    this.version++;
    database.saveRoom(this);
    return this.getPublicRoomInfo();
  }

  startGame(requesterId, GameEngineClass) {
    if (requesterId !== this.hostId) {
      throw new Error('Only the room host can start the game');
    }

    if (this.players.length < this.minPlayers) {
      throw new Error(`At least ${this.minPlayers} players are required to start ${this.gameType.toUpperCase()}`);
    }

    this.status = ROOM_STATUS.PLAYING;
    this.gameInstance = new GameEngineClass({
      room: this,
      players: this.players,
      rules: this.rules
    });

    this.rematchVotes.clear();
    this.version++;
    this.gameInstance.start();
    database.updateRoomStatus(this.id, this.status);
    return this.gameInstance;
  }

  restartGame(requesterId, GameEngineClass) {
    if (requesterId !== this.hostId) {
      throw new Error('Only the host can restart the game');
    }
    if (this.gameInstance && typeof this.gameInstance.clearPhaseTimer === 'function') {
      this.gameInstance.clearPhaseTimer();
    }
    this.status = ROOM_STATUS.WAITING;
    this.gameInstance = null;
    this.rematchVotes.clear();
    this.version++;
    return this.startGame(requesterId, GameEngineClass);
  }

  voteRematch(userId) {
    const player = this.players.find(p => p.id === userId);
    if (!player) throw new Error('Player not in room');

    this.rematchVotes.add(userId);
    // Bots automatically agree to rematch
    for (const p of this.players) {
      if (p.isBot) this.rematchVotes.add(p.id);
    }
    this.version++;
    const activePlayers = this.players.filter(p => p.connected);
    const totalNeeded = Math.max(this.minPlayers, activePlayers.length);
    const isReady = this.rematchVotes.size >= totalNeeded;

    return {
      votedCount: this.rematchVotes.size,
      totalNeeded,
      ready: isReady
    };
  }

  startNextGame(GameEngineClass) {
    if (this.gameInstance && typeof this.gameInstance.clearPhaseTimer === 'function') {
      this.gameInstance.clearPhaseTimer();
    }
    this.rematchVotes.clear();
    this.status = ROOM_STATUS.PLAYING;
    this.gameInstance = new GameEngineClass({
      room: this,
      players: this.players,
      rules: this.rules
    });
    this.version++;
    this.gameInstance.start();
    database.updateRoomStatus(this.id, this.status);
    return this.gameInstance;
  }

  // Get sanitized info visible in lobby or room
  getPublicRoomInfo() {
    return {
      id: this.id,
      code: this.code,
      hostId: this.hostId,
      gameType: this.gameType,
      status: this.status,
      privacy: this.privacy,
      locked: this.locked,
      maxPlayers: this.maxPlayers,
      minPlayers: this.minPlayers,
      playerCount: this.players.length,
      version: this.version,
      players: this.players.map(p => ({
        id: p.id,
        username: p.username,
        avatar: p.avatar,
        preferences: p.preferences || {},
        seat: p.seat,
        isHost: p.isHost,
        connected: p.connected,
        score: p.score
      })),
      rematchVotes: Array.from(this.rematchVotes),
      rematchNeeded: Math.max(this.minPlayers, this.players.filter(p => p.connected).length),
      settings: this.settings,
      rules: this.rules,
      createdAt: this.createdAt
    };
  }

  notifyStateChanged() {
    this.version++;
    if (this.gameInstance && typeof this.gameInstance.version === 'number') {
      this.gameInstance.version++;
    }
    this.lastActiveAt = Date.now();
    if (typeof roomBroadcaster === 'function') {
      roomBroadcaster(this);
    }
  }

  // Get full room state + player's secret state (accepts precomputed publicRoom to avoid N× rebuilds)
  getStateForPlayer(userId, publicRoomOverride = null) {
    const publicRoom = publicRoomOverride || this.getPublicRoomInfo();
    let gameState = null;

    if (this.gameInstance) {
      gameState = this.gameInstance.getStateForPlayer(userId);
    }

    return {
      room: publicRoom,
      game: gameState,
      myPlayerId: userId,
      isHost: (this.hostId === userId),
      isSpectator: false,
      version: this.version,
      gameStateVersion: this.gameInstance ? (this.gameInstance.version || 1) : 0,
      serverTime: Date.now()
    };
  }

  // Get sanitized room & game state for spectators (NO private hands/tiles!)
  getStateForSpectator(userId, publicRoomOverride = null) {
    const publicRoom = publicRoomOverride || this.getPublicRoomInfo();
    let gameState = null;

    if (this.gameInstance) {
      const pub = typeof this.gameInstance.getPublicState === 'function'
        ? this.gameInstance.getPublicState()
        : this.gameInstance.getStateForPlayer(null);
      gameState = {
        ...pub,
        myPlayerId: userId,
        isSpectator: true,
        myHand: [],
        myColor: 'spectator'
      };
    }

    return {
      room: publicRoom,
      game: gameState,
      myPlayerId: userId,
      isHost: false,
      isSpectator: true,
      version: this.version,
      gameStateVersion: this.gameInstance ? (this.gameInstance.version || 1) : 0,
      serverTime: Date.now()
    };
  }
}

export const rooms = {
  createRoom({ hostUser, gameType, maxPlayers, privacy = ROOM_PRIVACY.PUBLIC, rules = {} }) {
    const room = new Room({ hostUser, gameType, maxPlayers, privacy, rules });
    activeRooms.set(room.id, room);
    codeToRoomId.set(room.code, room.id);
    database.saveRoom(room);
    return room;
  },

  getRoomById(id) {
    return activeRooms.get(id) || null;
  },

  getRoomByCode(code) {
    if (!code) return null;
    const clean = code.trim().toUpperCase();
    const id = codeToRoomId.get(clean);
    if (!id) return null;
    return activeRooms.get(id) || null;
  },

  listPublicRooms() {
    const list = [];
    for (const room of activeRooms.values()) {
      if (room.privacy === ROOM_PRIVACY.PUBLIC && room.status !== ROOM_STATUS.CLOSED) {
        list.push({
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
    return list;
  },

  closeRoom(roomId) {
    cancelBotTurn(roomId);
    const room = activeRooms.get(roomId);
    if (room) {
      if (room.gameInstance && typeof room.gameInstance.clearPhaseTimer === 'function') {
        room.gameInstance.clearPhaseTimer();
      }
      for (const t of room.disconnectTimers.values()) {
        clearTimeout(t);
      }
      room.disconnectTimers.clear();
      room.status = ROOM_STATUS.CLOSED;
      codeToRoomId.delete(room.code);
      activeRooms.delete(roomId);
      database.deleteRoom(roomId);
    }
  }
};

// Automatic Stale/Abandoned Room Garbage Collector (prevents unbounded RAM growth)
setInterval(() => {
  const now = Date.now();
  for (const [roomId, room] of activeRooms.entries()) {
    const idleMs = now - (room.lastActiveAt || room.createdAt || now);
    const connectedHumans = room.players.filter(p => !p.isBot && p.connected).length;
    const isAbandonedEmpty = connectedHumans === 0 && idleMs > 15 * 60 * 1000; // 15m with 0 humans
    const isStaleFinished = room.status === ROOM_STATUS.FINISHED && idleMs > 30 * 60 * 1000; // 30m finished
    const isAncient = idleMs > 3 * 60 * 60 * 1000; // 3h hard cap
    if (isAbandonedEmpty || isStaleFinished || isAncient) {
      rooms.closeRoom(roomId);
    }
  }
}, 5 * 60 * 1000).unref();

export default rooms;
