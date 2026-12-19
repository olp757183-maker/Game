/**
 * Shared Rules Engine
 * Defines default rules, rule specifications, and validation for all games.
 */

import { GAME_TYPES } from './constants.js';

export const UNO_DEFAULT_RULES = {
  startingCards: 7,
  stacking: true,             // Stack +2 on +2, +4 on +4
  brutalStacking: false,      // Stack +4 on +2 and +2 on +4
  jumpIn: false,              // Jump in if identical card held
  sevenZero: false,           // 7 = swap hands, 0 = pass hand along
  drawUntilPlayable: false,   // Keep drawing until a valid card is drawn
  multiCardDrop: false,       // Drop multiple cards with same number in one turn
  progressive: true,          // Draw cards compound across players
  singleRound: true,          // Match ends on empty hand unless multiRound configured
  targetScore: 500,           // Points to trigger match win in multi-round mode
  turnTimer: 60               // 0 = off, 30, 60, 120 seconds
};

export const CHESS_DEFAULT_RULES = {
  timeControl: 300,           // 5 minutes (300 sec); 0 = unlimited
  increment: 3,               // 3 sec increment per move
  allowDraw: true,            // Offer and accept draw
  spectators: true            // Allow spectators
};

export const DOMINO_DEFAULT_RULES = {
  startingTiles: 7,           // 7 tiles for 2 players, 5 for 3-4
  singleRound: true,          // Match ends on domino out unless multiRound configured
  targetScore: 100,           // Match winning score
  drawRule: 'boneyard',       // 'boneyard' (draw till playable or empty) or 'pass'
  turnTimer: 45               // Seconds per turn
};

export const DRAW_DEFAULT_RULES = {
  rounds: 3,                  // Total full rounds (every player draws once per round)
  drawTime: 80,               // Drawing timer in seconds (60 or 80)
  chooseTime: 15              // Word choosing timer in seconds (10-15)
};

export const BATTLESHIP_DEFAULT_RULES = {
  extraTurnOnHit: false,      // Optional: shooter fires again after a Hit
  turnTimer: 45               // Seconds per turn (0 = off)
};

export const SPYFALL_DEFAULT_RULES = {
  category: 'places',         // 'places' | 'food' | 'animals' | 'jobs' | 'games' | 'random'
  roundTime: 360,             // Questioning duration in seconds (180..600, default 6 min)
  rounds: 1                   // Number of rounds per match (1..5)
};

export const ZOMBIE_DEFAULT_RULES = {
  startWeapon: 'm4a1',        // Starting primary weapon ('m4a1' | 'shotgun' | 'sniper' | 'flamethrower' | 'minigun')
  difficulty: 'normal',       // 'normal' | 'hard' | 'nightmare'
  nightLighting: true         // Dynamic tactical night flashlights
};

export const DEFAULT_RULES_BY_GAME = {
  [GAME_TYPES.UNO]: UNO_DEFAULT_RULES,
  [GAME_TYPES.CHESS]: CHESS_DEFAULT_RULES,
  [GAME_TYPES.DOMINO]: DOMINO_DEFAULT_RULES,
  [GAME_TYPES.DRAW]: DRAW_DEFAULT_RULES,
  [GAME_TYPES.BATTLESHIP]: BATTLESHIP_DEFAULT_RULES,
  [GAME_TYPES.SPYFALL]: SPYFALL_DEFAULT_RULES,
  [GAME_TYPES.ZOMBIE]: ZOMBIE_DEFAULT_RULES
};

/**
 * Returns a cloned copy of default rules for a game
 */
export function getDefaultRules(gameType) {
  const defaults = DEFAULT_RULES_BY_GAME[gameType] || {};
  return JSON.parse(JSON.stringify(defaults));
}

/**
 * Sanitizes and validates rules, combining custom rules with defaults
 */
export function getEffectiveRules(gameType, customRules = {}) {
  const defaults = getDefaultRules(gameType);
  const effective = { ...defaults };

  if (!customRules || typeof customRules !== 'object') {
    return effective;
  }

  switch (gameType) {
    case GAME_TYPES.UNO:
      if (typeof customRules.startingCards === 'number' && customRules.startingCards >= 1 && customRules.startingCards <= 15) {
        effective.startingCards = Math.floor(customRules.startingCards);
      }
      if (typeof customRules.stacking === 'boolean') effective.stacking = customRules.stacking;
      if (typeof customRules.brutalStacking === 'boolean') effective.brutalStacking = customRules.brutalStacking;
      if (typeof customRules.jumpIn === 'boolean') effective.jumpIn = customRules.jumpIn;
      if (typeof customRules.sevenZero === 'boolean') effective.sevenZero = customRules.sevenZero;
      if (typeof customRules.drawUntilPlayable === 'boolean') effective.drawUntilPlayable = customRules.drawUntilPlayable;
      if (typeof customRules.multiCardDrop === 'boolean') effective.multiCardDrop = customRules.multiCardDrop;
      if (typeof customRules.progressive === 'boolean') effective.progressive = customRules.progressive;
      if (typeof customRules.singleRound === 'boolean') effective.singleRound = customRules.singleRound;
      if (typeof customRules.targetScore === 'number' && customRules.targetScore >= 1 && customRules.targetScore <= 2000) {
        effective.targetScore = Math.floor(customRules.targetScore);
      }
      if (typeof customRules.turnTimer === 'number') {
        effective.turnTimer = customRules.turnTimer;
      }
      break;

    case GAME_TYPES.CHESS:
      if (typeof customRules.timeControl === 'number') {
        effective.timeControl = customRules.timeControl;
      }
      if (typeof customRules.increment === 'number') {
        effective.increment = customRules.increment;
      }
      if (typeof customRules.allowDraw === 'boolean') effective.allowDraw = customRules.allowDraw;
      if (typeof customRules.spectators === 'boolean') effective.spectators = customRules.spectators;
      break;

    case GAME_TYPES.DOMINO:
      if (typeof customRules.startingTiles === 'number' && customRules.startingTiles >= 1 && customRules.startingTiles <= 7) {
        effective.startingTiles = Math.floor(customRules.startingTiles);
      }
      if (typeof customRules.singleRound === 'boolean') effective.singleRound = customRules.singleRound;
      if (typeof customRules.targetScore === 'number' && customRules.targetScore >= 1) {
        effective.targetScore = Math.floor(customRules.targetScore);
      }
      if (['boneyard', 'pass'].includes(customRules.drawRule)) {
        effective.drawRule = customRules.drawRule;
      }
      if (typeof customRules.turnTimer === 'number') {
        effective.turnTimer = customRules.turnTimer;
      }
      break;

    case GAME_TYPES.DRAW:
      if (typeof customRules.rounds === 'number' && customRules.rounds >= 1 && customRules.rounds <= 10) {
        effective.rounds = Math.floor(customRules.rounds);
      }
      if (typeof customRules.drawTime === 'number' && customRules.drawTime >= 30 && customRules.drawTime <= 180) {
        effective.drawTime = Math.floor(customRules.drawTime);
      }
      if (typeof customRules.chooseTime === 'number' && customRules.chooseTime >= 10 && customRules.chooseTime <= 30) {
        effective.chooseTime = Math.floor(customRules.chooseTime);
      }
      break;

    case GAME_TYPES.BATTLESHIP:
      if (typeof customRules.extraTurnOnHit === 'boolean') {
        effective.extraTurnOnHit = customRules.extraTurnOnHit;
      }
      if (typeof customRules.turnTimer === 'number') {
        effective.turnTimer = customRules.turnTimer;
      }
      break;

    case GAME_TYPES.SPYFALL:
      if (typeof customRules.category === 'string' && ['places', 'food', 'animals', 'jobs', 'games', 'random'].includes(customRules.category)) {
        effective.category = customRules.category;
      }
      if (typeof customRules.roundTime === 'number' && customRules.roundTime >= 120 && customRules.roundTime <= 600) {
        effective.roundTime = Math.floor(customRules.roundTime);
      }
      if (typeof customRules.rounds === 'number' && customRules.rounds >= 1 && customRules.rounds <= 10) {
        effective.rounds = Math.floor(customRules.rounds);
      }
      break;

    case GAME_TYPES.ZOMBIE:
      if (typeof customRules.startWeapon === 'string' && ['m4a1', 'shotgun', 'sniper', 'flamethrower', 'minigun', 'rpg', 'railgun', 'crossbow', 'dual_p90', 'cryo'].includes(customRules.startWeapon)) {
        effective.startWeapon = customRules.startWeapon;
      }
      if (typeof customRules.difficulty === 'string' && ['normal', 'hard', 'nightmare'].includes(customRules.difficulty)) {
        effective.difficulty = customRules.difficulty;
      }
      if (typeof customRules.nightLighting === 'boolean') {
        effective.nightLighting = customRules.nightLighting;
      }
      break;
  }

  return effective;
}
