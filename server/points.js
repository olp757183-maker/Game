/**
 * Authoritative Points & Ranking System
 * Calculates match points based on final game rankings and player counts.
 * 
 * Rules:
 * 1. Registered Accounts Only:
 *    - Handled by database.awardMatchPoints() which verifies !user.isGuest.
 * 2. UNO:
 *    - 1st: 10, 2nd: 7, 3rd: 4, 4th+: 1
 *    - If 2 players: 1st gets 10 points, 2nd gets 2.
 *    - If 3 players: 1st gets 10 points, 2nd & 3rd get 2 each.
 *    - If 4+ players: 1st: 10, 2nd: 7, 3rd: 4, 4th+: 1.
 * 3. Chess:
 *    - Winner: 10 points
 *    - Loser: 3 points
 *    - Draw: 0 points for both
 * 4. Domino:
 *    - 1st: 12, 2nd: 8, 3rd: 5
 *    - If 2 players: 1st gets 12 points, 2nd gets 4.
 *    - If 3 players: 1st gets 12 points, 2nd gets 4, 3rd gets 0.
 *    - If 4+ players: 1st: 12, 2nd: 8, 3rd: 5, 4th+: 0.
 * 5. Draw & Guess (رسم وتخمين):
 *    - 1st: 15, 2nd: 10, 3rd: 5, 4th to 10th: 3 each.
 * 6. Battleship 3D (معركة السفن):
 *    - Winner: 10 points, Loser: 3 points, Draw: 0.
 * 7. Spyfall (الجاسوس / برا السالفة):
 *    - 1st: 12, 2nd: 8, 3rd: 5, 4th: 4, 5th+: 2 each.
 * 8. Dead Zone Zombie Survival (نجاة الزومبي — أكثر قتلات):
 *    - 1st: 10, 2nd: 7, 3rd: 5, 4th: 3.
 */

export const POINTS_TABLE = {
  uno: {
    1: 10,
    2: 7,
    3: 4,
    default4Plus: 1,
    smallRoomOther: 2
  },
  chess: {
    winner: 10,
    loser: 3,
    draw: 0
  },
  domino: {
    1: 12,
    2: 8,
    3: 5,
    default4Plus: 0,
    smallRoomSecond: 4
  },
  draw: {
    1: 15,
    2: 10,
    3: 5,
    rank4To10: 3
  },
  battleship: {
    winner: 10,
    loser: 3,
    draw: 0
  },
  spyfall: {
    1: 12,
    2: 8,
    3: 5,
    4: 4,
    other: 2
  },
  zombie: {
    1: 10,
    2: 7,
    3: 5,
    4: 3
  }
};

/**
 * Calculate match points for each participant.
 * @param {string} gameType - 'uno' | 'chess' | 'domino'
 * @param {Array<{id: string, username: string, rank: number}>} rankings - Ordered final rankings
 * @param {number} playerCount - Total players in the match
 * @param {boolean} isDraw - Whether game ended in a draw
 * @returns {Map<string, number>} Map of playerId -> awarded points
 */
export function calculateMatchPoints(gameType, rankings = [], playerCount = 0, isDraw = false) {
  const pointsMap = new Map();
  const N = playerCount || rankings.length;

  // Initialize all to 0
  rankings.forEach(p => pointsMap.set(p.id, 0));

  if (isDraw) {
    return pointsMap;
  }

  if (gameType === 'chess' || gameType === 'battleship') {
    const tbl = POINTS_TABLE[gameType];
    rankings.forEach(p => {
      if (p.rank === 1) {
        pointsMap.set(p.id, tbl.winner);
      } else if (p.rank === 2) {
        pointsMap.set(p.id, tbl.loser);
      } else {
        pointsMap.set(p.id, 0);
      }
    });
    return pointsMap;
  }

  if (gameType === 'uno') {
    rankings.forEach(p => {
      let pts = 0;
      if (N <= 3) {
        // For 2 or 3 players: 1st gets 10, remaining players get 2 each
        if (p.rank === 1) {
          pts = POINTS_TABLE.uno[1];
        } else {
          pts = POINTS_TABLE.uno.smallRoomOther;
        }
      } else {
        // For 4+ players: 1st: 10, 2nd: 7, 3rd: 4, 4th+: 1
        if (p.rank === 1) pts = POINTS_TABLE.uno[1];
        else if (p.rank === 2) pts = POINTS_TABLE.uno[2];
        else if (p.rank === 3) pts = POINTS_TABLE.uno[3];
        else if (p.rank >= 4) pts = POINTS_TABLE.uno.default4Plus;
      }
      pointsMap.set(p.id, pts);
    });
    return pointsMap;
  }

  if (gameType === 'domino') {
    rankings.forEach(p => {
      let pts = 0;
      if (N <= 3) {
        // For 2 or 3 players: 1st gets 12, 2nd gets 4, 3rd gets 0
        if (p.rank === 1) {
          pts = POINTS_TABLE.domino[1];
        } else if (p.rank === 2) {
          pts = POINTS_TABLE.domino.smallRoomSecond;
        } else {
          pts = 0;
        }
      } else {
        // For 4+ players: 1st: 12, 2nd: 8, 3rd: 5
        if (p.rank === 1) pts = POINTS_TABLE.domino[1];
        else if (p.rank === 2) pts = POINTS_TABLE.domino[2];
        else if (p.rank === 3) pts = POINTS_TABLE.domino[3];
        else pts = 0;
      }
      pointsMap.set(p.id, pts);
    });
    return pointsMap;
  }

  if (gameType === 'draw') {
    rankings.forEach(p => {
      let pts = 0;
      if (p.rank === 1) pts = POINTS_TABLE.draw[1];
      else if (p.rank === 2) pts = POINTS_TABLE.draw[2];
      else if (p.rank === 3) pts = POINTS_TABLE.draw[3];
      else if (p.rank >= 4 && p.rank <= 10) pts = POINTS_TABLE.draw.rank4To10;
      pointsMap.set(p.id, pts);
    });
    return pointsMap;
  }

  if (gameType === 'spyfall') {
    rankings.forEach(p => {
      let pts = POINTS_TABLE.spyfall.other;
      if (p.rank === 1) pts = POINTS_TABLE.spyfall[1];
      else if (p.rank === 2) pts = POINTS_TABLE.spyfall[2];
      else if (p.rank === 3) pts = POINTS_TABLE.spyfall[3];
      else if (p.rank === 4) pts = POINTS_TABLE.spyfall[4];
      pointsMap.set(p.id, pts);
    });
    return pointsMap;
  }

  if (gameType === 'zombie') {
    rankings.forEach(p => {
      const pts = POINTS_TABLE.zombie[p.rank] ?? 3;
      pointsMap.set(p.id, pts);
    });
    return pointsMap;
  }

  return pointsMap;
}

/**
 * Fallback rankings extractor if gameInstance.getFinalRankings() is not available
 */
export function defaultExtractRankings(game, roomPlayers = []) {
  if (!game) return [];
  const players = game.players || roomPlayers;
  if (!players || players.length === 0) return [];

  if (game.draw) {
    return players.map(p => ({ id: p.id, username: p.username, rank: 1, isDraw: true }));
  }

  const winner = players.find(p => p.id === game.winnerId || p.username === game.winner);
  const others = players.filter(p => p.id !== (winner ? winner.id : null));

  const result = [];
  if (winner) {
    result.push({ id: winner.id, username: winner.username, rank: 1 });
  }
  others.forEach((p, idx) => {
    result.push({ id: p.id, username: p.username, rank: idx + 2 });
  });
  return result;
}

export default {
  POINTS_TABLE,
  calculateMatchPoints,
  defaultExtractRankings
};
