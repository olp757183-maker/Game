/**
 * Shared Constants for Classic Games Online
 * Used by both Frontend and Backend
 */

export const GAME_TYPES = {
  UNO: 'uno',
  CHESS: 'chess',
  DOMINO: 'domino',
  DRAW: 'draw',
  BATTLESHIP: 'battleship',
  SPYFALL: 'spyfall',
  ZOMBIE: 'zombie'
};

export const GAME_INFO = {
  [GAME_TYPES.UNO]: {
    id: 'uno',
    nameEn: 'UNO',
    nameAr: 'أونو',
    minPlayers: 2,
    maxPlayers: 8,
    defaultPlayers: 4,
    descriptionEn: 'The world-famous card shedding game with action cards and wild colors.',
    descriptionAr: 'لعبة البطاقات الشهيرة القائمة على التخلص من الأوراق وبطاقات الحركة والألوان.'
  },
  [GAME_TYPES.CHESS]: {
    id: 'chess',
    nameEn: 'Chess',
    nameAr: 'شطرنج',
    minPlayers: 2,
    maxPlayers: 2,
    defaultPlayers: 2,
    descriptionEn: 'The timeless strategy duel of kings, queens, knights, and tactical brilliance.',
    descriptionAr: 'المبارزة الاستراتيجية الخالدة بين الملوك والوزراء والفرسان والتكتيك الذكي.'
  },
  [GAME_TYPES.DOMINO]: {
    id: 'domino',
    nameEn: 'Domino',
    nameAr: 'دومينو',
    minPlayers: 2,
    maxPlayers: 4,
    defaultPlayers: 2,
    descriptionEn: 'Classic double-six domino matching game with drawing, blocking, and rounds.',
    descriptionAr: 'لعبة الدومينو الكلاسيكية المزدوجة الستة مع سحب الأحجار والتسكير وحساب النقاط.'
  },
  [GAME_TYPES.DRAW]: {
    id: 'draw',
    nameEn: 'Draw & Guess',
    nameAr: 'رسم وتخمين',
    minPlayers: 2,
    maxPlayers: 10,
    defaultPlayers: 6,
    descriptionEn: 'Fast-paced drawing and guessing party game with 250+ words, live canvas, and podium rankings.',
    descriptionAr: 'لعبة الرسم والتخمين الجماعية الممتعة مع أكثر من 250 كلمة، لوحة رسم مباشرة، وترتيب الفائزين.'
  },
  [GAME_TYPES.BATTLESHIP]: {
    id: 'battleship',
    nameEn: 'Battleship 3D',
    nameAr: 'معركة السفن 3D',
    minPlayers: 2,
    maxPlayers: 2,
    defaultPlayers: 2,
    descriptionEn: 'Classic 1v1 naval strategy on a 3D 10x10 ocean grid — place your fleet and sink your opponent!',
    descriptionAr: 'لعبة استراتيجية بحرية ثلاثية الأبعاد (1 ضد 1) على شبكة 10×10 — وزّع أسطولك وأغرق سفن الخصم!'
  },
  [GAME_TYPES.SPYFALL]: {
    id: 'spyfall',
    nameEn: 'Spyfall (Out of the Loop)',
    nameAr: 'الجاسوس / برا السالفة',
    minPlayers: 3,
    maxPlayers: 12,
    defaultPlayers: 6,
    descriptionEn: 'Social deduction party game — ask clever questions to uncover the Spy before they guess the secret topic!',
    descriptionAr: 'لعبة الذكاء والخداع الجماعية — اطرح أسئلة ذكية لكشف الجاسوس قبل أن يعرف الكلمة السرية!'
  },
  [GAME_TYPES.ZOMBIE]: {
    id: 'zombie',
    nameEn: 'Dead Zone (Zombie Survival)',
    nameAr: 'المنطقة الميتة (نجاة الزومبي)',
    minPlayers: 1,
    maxPlayers: 4,
    defaultPlayers: 4,
    descriptionEn: 'Realistic 2D co-op zombie survival roguelike (1-4 players) with live non-stop upgrades, 10 weapons, 12 monster types & bosses!',
    descriptionAr: 'لعبة نجاة زومبي جماعية واقعية (1-4 لاعبين) مع ترقيات حية بدون توقف، 10 أسلحة، 12 نوع وحش وزعماء!'
  }
};

export const ROOM_STATUS = {
  WAITING: 'WAITING',
  PLAYING: 'PLAYING',
  FINISHED: 'FINISHED',
  CLOSED: 'CLOSED'
};

export const ROOM_PRIVACY = {
  PUBLIC: 'public',
  PRIVATE: 'private'
};

export const GAME_STATUS = {
  WAITING: 'WAITING',
  STARTING: 'STARTING',
  PLAYING: 'PLAYING',
  ROUND_END: 'ROUND_END',
  MATCH_END: 'MATCH_END',
  FINISHED: 'FINISHED'
};

export const SOCKET_EVENTS = {
  // Client -> Server
  JOIN_ROOM: 'room:join',
  LEAVE_ROOM: 'room:leave',
  START_GAME: 'room:start',
  UPDATE_SETTINGS: 'room:settings',
  KICK_PLAYER: 'room:kick',
  TRANSFER_HOST: 'room:transfer_host',
  GAME_ACTION: 'game:action',
  CHAT_MESSAGE: 'chat:message',
  RESTART_GAME: 'room:restart',
  VOTE_REMATCH: 'game:vote_rematch',
  NEXT_ROUND: 'game:next_round',
  RECONNECT: 'user:reconnect',
  SYNC_STATE: 'game:sync_state',
  ROOM_EMOTE: 'room:emote',
  ADD_BOT: 'room:add_bot',
  REMOVE_BOT: 'room:remove_bot',
  DRAW_STROKE: 'draw:stroke',
  ZOMBIE_INPUT: 'zombie:input',
  ZOMBIE_FRAME: 'zombie:frame',
  DRAW_CLEAR: 'draw:clear',
  DRAW_UNDO: 'draw:undo',

  // Server -> Client
  ROOM_JOINED: 'room:joined',
  ROOM_PLAYER_JOINED: 'room:player-joined',
  ROOM_PLAYER_LEFT: 'room:player-left',
  ROOM_PLAYER_RECONNECTED: 'room:player-reconnected',
  DISCONNECT_WARNING: 'room:disconnect-warning',
  ROOM_SETTINGS_UPDATED: 'room:settings-updated',
  ROOM_STARTED: 'room:started',
  ROOM_STATE: 'room:state',
  GAME_STATE: 'game:state',
  REMATCH_UPDATE: 'game:rematch_update',
  CHAT_BROADCAST: 'chat:broadcast',
  EMOTE_BROADCAST: 'room:emote-broadcast',
  FRIEND_INVITE: 'friend:invite',
  ERROR: 'room:error',
  ERROR_MESSAGE: 'error:message',
  GAME_ERROR: 'game:error',
  NOTIFICATION: 'system:notification',
  ROOM_CLOSED: 'room:closed',

  // Lobby Real-Time Events
  LOBBY_ROOM_CREATED: 'lobby:room-created',
  LOBBY_ROOM_UPDATED: 'lobby:room-updated',
  LOBBY_ROOM_REMOVED: 'lobby:room-removed'
};

export const ERROR_CODES = {
  NOT_YOUR_TURN: 'NOT_YOUR_TURN',
  INVALID_MOVE: 'INVALID_MOVE',
  INVALID_ACTION: 'INVALID_ACTION',
  CARD_NOT_IN_HAND: 'CARD_NOT_IN_HAND',
  TILE_NOT_IN_HAND: 'TILE_NOT_IN_HAND',
  GAME_ALREADY_FINISHED: 'GAME_ALREADY_FINISHED',
  GAME_NOT_ACTIVE: 'GAME_NOT_ACTIVE',
  PLAYER_NOT_IN_GAME: 'PLAYER_NOT_IN_GAME',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_FULL: 'ROOM_FULL',
  DUPLICATE_ACTION: 'DUPLICATE_ACTION',
  INTERNAL_ERROR: 'INTERNAL_ERROR'
};

export class GameActionError extends Error {
  constructor(code, messageAr, messageEn) {
    super(messageAr || messageEn || code);
    this.name = 'GameActionError';
    this.code = code;
    this.messageAr = messageAr;
    this.messageEn = messageEn;
    this.isPlayerError = true;
  }
}

export const UNO_COLORS = {
  RED: 'red',
  BLUE: 'blue',
  GREEN: 'green',
  YELLOW: 'yellow',
  WILD: 'wild'
};

export const UNO_VALUES = {
  ZERO: '0',
  ONE: '1',
  TWO: '2',
  THREE: '3',
  FOUR: '4',
  FIVE: '5',
  SIX: '6',
  SEVEN: '7',
  EIGHT: '8',
  NINE: '9',
  SKIP: 'skip',
  REVERSE: 'reverse',
  DRAW_TWO: 'draw2',
  WILD: 'wild',
  WILD_DRAW_FOUR: 'wild4'
};

export const CHESS_COLORS = {
  WHITE: 'w',
  BLACK: 'b'
};

export const CHESS_PIECES = {
  PAWN: 'p',
  KNIGHT: 'n',
  BISHOP: 'b',
  ROOK: 'r',
  QUEEN: 'q',
  KING: 'k'
};
