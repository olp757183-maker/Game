/**
 * Spyfall / برا السالفة — Server-Authoritative Social Deduction Engine
 * Strict anti-cheat role/word filtering, category picker, interactive Q&A turn tracker,
 * Call Vote & timeout voting, Spy instant guess, and multi-round scoring.
 */

import crypto from 'node:crypto';
import { GAME_STATUS, ERROR_CODES, GameActionError } from '../../shared/constants.js';
import { pickSpyfallRoundData } from '../../shared/spyfall-data.js';

const VOTE_DURATION_SEC = 45;

export class SpyfallGame {
  constructor({ room, players, rules }) {
    this.gameId = crypto.randomUUID();
    this.roomId = room.id;
    this.room = room;
    this.gameType = 'spyfall';
    this.rules = {
      category: 'places',
      roundTime: 360,
      rounds: 1,
      ...(rules || {})
    };

    this.players = players.map((p, idx) => ({
      id: p.id,
      username: p.username,
      avatar: p.avatar,
      seat: idx,
      score: 0,
      connected: p.connected !== false
    }));

    this.totalRounds = Math.max(1, Math.min(10, Number(this.rules.rounds) || 1));
    this.round = 0;
    this.usedItemIds = new Set();

    // Per-round secrets (strictly filtered per player)
    this.category = null;
    this.secretItem = null;
    this.possibleItems = [];
    this.spyId = null;

    // Questioning & Voting state
    this.phase = 'QUESTIONING'; // 'QUESTIONING' | 'VOTING' | 'ROUND_END' | 'FINISHED'
    this.status = GAME_STATUS.PLAYING;
    this.currentAskerId = null;
    this.currentTargetId = null;
    this.lastAskerId = null;
    this.qaLog = []; // { id, askerId, askerName, targetId, targetName, question, answer, timestamp }
    this.qaCounter = 0;

    this.voteCallerId = null;
    this.voteCallerName = null;
    this.nominatedSuspectId = null;
    this.votes = {}; // voterId -> targetId
    this.roundOutcome = null; // { winningSide, reason, spyId, spyName, secretItem, accusedId, accusedName, spyGuessedItem, voteBreakdown }

    // Match results
    this.winner = null;
    this.winnerId = null;
    this.loser = null;
    this.loserId = null;
    this.draw = false;
    this.reason = null;
    this.finishReason = null;
    this.roundWinner = null;
    this.scores = {};
    for (const p of this.players) {
      this.scores[p.username] = 0;
    }
    this.finalRankings = null;
    this.awardedPoints = {};

    this.startedAt = Date.now();
    this.endedAt = null;
    this.finishedAt = null;
    this.turnDeadline = null;
    this.phaseTimer = null;
    this.version = 1;
  }

  start() {
    this.startedAt = Date.now();
    this.startNextRound();
  }

  clearPhaseTimer() {
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
    this.turnDeadline = null;
  }

  schedulePhaseTimer(seconds, callback) {
    this.clearPhaseTimer();
    const secs = Math.max(5, Number(seconds) || 60);
    this.turnDeadline = Date.now() + secs * 1000;
    const expectedRound = this.round;
    const expectedPhase = this.phase;

    this.phaseTimer = setTimeout(() => {
      this.phaseTimer = null;
      if (this.round !== expectedRound || this.phase !== expectedPhase) return;
      if (this.status !== GAME_STATUS.PLAYING) return;
      try {
        callback();
      } catch (err) {
        console.warn('[SPYFALL TIMER ERROR]', err.message);
      }
    }, secs * 1000);
  }

  startNextRound() {
    this.clearPhaseTimer();
    this.round += 1;
    this.status = GAME_STATUS.PLAYING;
    this.phase = 'QUESTIONING';

    const picked = pickSpyfallRoundData(this.rules.category, this.usedItemIds);
    this.category = picked.category;
    this.secretItem = picked.secretItem;
    this.possibleItems = picked.possibleItems;
    this.usedItemIds.add(`${picked.category.id}:${picked.secretItem.id}`);

    // Pick 1 random Spy among players
    const activePlayers = this.getActivePlayers();
    const spyPick = activePlayers[Math.floor(Math.random() * activePlayers.length)] || this.players[0];
    this.spyId = spyPick.id;

    // Pick 1 random starting asker
    const askerPick = activePlayers[Math.floor(Math.random() * activePlayers.length)] || this.players[0];
    this.currentAskerId = askerPick.id;
    this.currentTargetId = null;
    this.lastAskerId = null;
    this.qaLog = [];

    this.voteCallerId = null;
    this.voteCallerName = null;
    this.nominatedSuspectId = null;
    this.votes = {};
    this.roundOutcome = null;
    this.roundWinner = null;

    const roundSecs = Number(this.rules.roundTime) || 360;
    this.schedulePhaseTimer(roundSecs, () => {
      this.beginVotingPhase(null, null, true);
      this.room?.notifyStateChanged?.();
    });
  }

  getActivePlayers() {
    const conn = this.players.filter(p => p.connected !== false);
    return conn.length >= 2 ? conn : this.players;
  }

  beginVotingPhase(callerPlayer = null, suspectId = null, isTimeout = false) {
    if (this.phase !== 'QUESTIONING') return;
    this.phase = 'VOTING';
    this.votes = {};
    this.voteCallerId = callerPlayer ? callerPlayer.id : null;
    this.voteCallerName = callerPlayer ? callerPlayer.username : null;
    this.nominatedSuspectId = suspectId || null;

    this.schedulePhaseTimer(VOTE_DURATION_SEC, () => {
      this.tallyVotes();
      if (this.status === GAME_STATUS.MATCH_END || this.status === GAME_STATUS.FINISHED) {
        if (typeof this.room?.onMatchFinished === 'function') {
          this.room.onMatchFinished(this.room);
        } else {
          this.room?.notifyStateChanged?.();
        }
      } else {
        this.room?.notifyStateChanged?.();
      }
    });
  }

  createSnapshot() {
    return {
      players: this.players.map(p => ({ ...p })),
      phase: this.phase,
      status: this.status,
      currentAskerId: this.currentAskerId,
      currentTargetId: this.currentTargetId,
      lastAskerId: this.lastAskerId,
      qaLog: this.qaLog.map(q => ({ ...q })),
      qaCounter: this.qaCounter,
      voteCallerId: this.voteCallerId,
      voteCallerName: this.voteCallerName,
      nominatedSuspectId: this.nominatedSuspectId,
      votes: { ...this.votes },
      roundOutcome: this.roundOutcome ? { ...this.roundOutcome } : null,
      scores: { ...this.scores },
      winner: this.winner,
      winnerId: this.winnerId,
      reason: this.reason,
      finishReason: this.finishReason,
      version: this.version
    };
  }

  restoreSnapshot(snap) {
    if (!snap) return;
    this.players = snap.players.map(p => ({ ...p }));
    this.phase = snap.phase;
    this.status = snap.status;
    this.currentAskerId = snap.currentAskerId;
    this.currentTargetId = snap.currentTargetId;
    this.lastAskerId = snap.lastAskerId;
    this.qaLog = snap.qaLog;
    this.qaCounter = snap.qaCounter;
    this.voteCallerId = snap.voteCallerId;
    this.voteCallerName = snap.voteCallerName;
    this.nominatedSuspectId = snap.nominatedSuspectId;
    this.votes = snap.votes;
    this.roundOutcome = snap.roundOutcome;
    this.scores = snap.scores;
    this.winner = snap.winner;
    this.winnerId = snap.winnerId;
    this.reason = snap.reason;
    this.finishReason = snap.finishReason;
    this.version = snap.version;
  }

  handleAction(playerId, action) {
    const player = this.players.find(p => p.id === playerId);
    if (!player) {
      throw new GameActionError(ERROR_CODES.PLAYER_NOT_IN_GAME, 'Player not in match', 'أنت لست لاعباً في هذه المباراة');
    }

    if (action.type === 'NEXT_ROUND') {
      if (this.status !== GAME_STATUS.ROUND_END) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Round has not ended yet', 'لم تنتهِ الجولة بعد');
      }
      this.startNextRound();
      return { ok: true };
    }

    if (this.status !== GAME_STATUS.PLAYING) {
      throw new GameActionError(ERROR_CODES.GAME_ALREADY_FINISHED, 'Round or match already ended', 'انتهت الجولة بالفعل');
    }

    // 1. Ask a Question / Pick Target (supports both voice pass & text question)
    if (action.type === 'ASK_QUESTION' || action.type === 'PASS_TURN') {
      if (this.phase !== 'QUESTIONING') {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Questioning phase is over', 'انتهت مرحلة الأسئلة');
      }
      if (playerId !== this.currentAskerId) {
        throw new GameActionError(ERROR_CODES.NOT_YOUR_TURN, 'It is not your turn to ask', 'ليس دورك لطرح السؤال');
      }
      const target = this.players.find(p => p.id === action.targetId);
      if (!target || target.id === playerId) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Choose another player to ask', 'اختر لاعباً آخر لتوجيه السؤال إليه');
      }
      if (this.players.length >= 3 && this.lastAskerId && target.id === this.lastAskerId) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'You cannot immediately ask back the player who just asked you', 'لا يمكنك سؤال نفس اللاعب الذي سألك للتو مباشرة');
      }

      const qText = typeof action.question === 'string' ? action.question.trim().slice(0, 180) : '';
      if (action.type === 'PASS_TURN') {
        // Voice mode quick pass: record verbal turn & pass asking directly to target
        this.qaCounter++;
        this.qaLog.unshift({
          id: this.qaCounter,
          askerId: player.id,
          askerName: player.username,
          targetId: target.id,
          targetName: target.username,
          question: qText || null,
          answer: null,
          verbal: !qText,
          timestamp: Date.now()
        });
        if (this.qaLog.length > 25) this.qaLog.length = 25;
        this.lastAskerId = player.id;
        this.currentAskerId = target.id;
        this.currentTargetId = null;
        return { ok: true };
      }

      // Text/tracked Q&A: set target to answer
      this.currentTargetId = target.id;
      this.qaCounter++;
      this.qaLog.unshift({
        id: this.qaCounter,
        askerId: player.id,
        askerName: player.username,
        targetId: target.id,
        targetName: target.username,
        question: qText || null,
        answer: null,
        verbal: !qText,
        timestamp: Date.now()
      });
      if (this.qaLog.length > 25) this.qaLog.length = 25;
      return { ok: true };
    }

    // 2. Answer Question -> Become Next Asker
    if (action.type === 'ANSWER_QUESTION') {
      if (this.phase !== 'QUESTIONING') {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Questioning phase is over', 'انتهت مرحلة الأسئلة');
      }
      if (playerId !== this.currentTargetId) {
        throw new GameActionError(ERROR_CODES.NOT_YOUR_TURN, 'You are not the one being asked', 'السؤال ليس موجهاً إليك الآن');
      }
      const ansText = typeof action.answer === 'string' ? action.answer.trim().slice(0, 180) : '';
      if (this.qaLog[0] && this.qaLog[0].targetId === playerId && !this.qaLog[0].answer) {
        this.qaLog[0].answer = ansText || null;
      }
      this.lastAskerId = this.currentAskerId;
      this.currentAskerId = playerId;
      this.currentTargetId = null;
      return { ok: true };
    }

    // 3. Call Vote (Any player during QUESTIONING)
    if (action.type === 'CALL_VOTE') {
      if (this.phase !== 'QUESTIONING') {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Voting is already active', 'التصويت بدأ بالفعل');
      }
      const suspect = action.suspectId ? this.players.find(p => p.id === action.suspectId && p.id !== playerId) : null;
      this.beginVotingPhase(player, suspect ? suspect.id : null, false);
      return { ok: true, phase: this.phase };
    }

    // 4. Cast Vote (During VOTING)
    if (action.type === 'CAST_VOTE') {
      if (this.phase !== 'VOTING') {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Voting has not started yet', 'لم تبدأ مرحلة التصويت بعد');
      }
      const target = this.players.find(p => p.id === action.targetId);
      if (!target || target.id === playerId) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'You must vote for another player', 'يجب التصويت للاعب آخر');
      }
      this.votes[playerId] = target.id;

      const active = this.getActivePlayers();
      const allVoted = active.every(p => Boolean(this.votes[p.id]));
      if (allVoted) {
        this.tallyVotes();
      }
      return { ok: true, allVoted };
    }

    // 5. Spy Instant Guess (Spy ONLY, during QUESTIONING or VOTING!)
    if (action.type === 'SPY_GUESS') {
      if (playerId !== this.spyId) {
        throw new GameActionError(ERROR_CODES.INVALID_ACTION, 'Only the Spy can guess the secret topic', 'الجاسوس فقط يمكنه تخمين الكلمة السرية');
      }
      if (this.phase !== 'QUESTIONING' && this.phase !== 'VOTING') {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Cannot guess after round ended', 'لا يمكن التخمين بعد انتهاء الجولة');
      }
      const guessed = this.possibleItems.find(it => it.id === action.itemId || it.ar === action.word || it.en === action.word);
      if (!guessed) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'Please select a valid topic from the list', 'يرجى اختيار موضوع صالح من القائمة');
      }

      const isCorrect = guessed.id === this.secretItem.id;
      if (isCorrect) {
        this.concludeRound({
          winningSide: 'SPY',
          reason: 'SPY_GUESSED_CORRECT',
          spyGuessedItem: guessed
        });
      } else {
        this.concludeRound({
          winningSide: 'CITIZENS',
          reason: 'SPY_GUESSED_WRONG',
          spyGuessedItem: guessed
        });
      }
      return { ok: true, isCorrect };
    }

    throw new GameActionError(ERROR_CODES.INVALID_ACTION, `Unsupported action: ${action.type}`, 'حركة غير مدعومة');
  }

  tallyVotes() {
    if (this.phase !== 'VOTING') return;
    const counts = {};
    for (const targetId of Object.values(this.votes)) {
      counts[targetId] = (counts[targetId] || 0) + 1;
    }

    let maxVotes = 0;
    let topCandidates = [];
    for (const [tId, cnt] of Object.entries(counts)) {
      if (cnt > maxVotes) {
        maxVotes = cnt;
        topCandidates = [tId];
      } else if (cnt === maxVotes) {
        topCandidates.push(tId);
      }
    }

    const voteBreakdown = Object.entries(this.votes).map(([vId, tId]) => {
      const voter = this.players.find(p => p.id === vId);
      const target = this.players.find(p => p.id === tId);
      return {
        voterId: vId,
        voterName: voter?.username || vId,
        targetId: tId,
        targetName: target?.username || tId
      };
    });

    if (maxVotes === 0 || topCandidates.length !== 1) {
      this.concludeRound({
        winningSide: 'SPY',
        reason: 'VOTE_TIE',
        voteBreakdown
      });
      return;
    }

    const accusedId = topCandidates[0];
    const accused = this.players.find(p => p.id === accusedId);
    if (accusedId === this.spyId) {
      this.concludeRound({
        winningSide: 'CITIZENS',
        reason: 'SPY_CAUGHT',
        accusedId,
        accusedName: accused?.username || accusedId,
        voteBreakdown
      });
    } else {
      this.concludeRound({
        winningSide: 'SPY',
        reason: 'WRONG_ACCUSATION',
        accusedId,
        accusedName: accused?.username || accusedId,
        voteBreakdown
      });
    }
  }

  concludeRound({ winningSide, reason, accusedId = null, accusedName = null, spyGuessedItem = null, voteBreakdown = [] }) {
    this.clearPhaseTimer();
    const spyPlayer = this.players.find(p => p.id === this.spyId);

    // Award in-game round points
    if (winningSide === 'SPY') {
      if (spyPlayer) {
        spyPlayer.score += (reason === 'SPY_GUESSED_CORRECT' ? 100 : 80);
      }
    } else {
      for (const p of this.players) {
        if (p.id !== this.spyId) {
          p.score += 50;
          if (this.votes[p.id] === this.spyId) {
            p.score += 20; // Sharp detective bonus!
          }
        }
      }
    }

    for (const p of this.players) {
      this.scores[p.username] = p.score;
    }

    this.roundOutcome = {
      winningSide,
      reason,
      spyId: this.spyId,
      spyName: spyPlayer?.username || '',
      secretItem: this.secretItem,
      category: this.category,
      accusedId,
      accusedName,
      spyGuessedItem,
      voteBreakdown
    };

    this.roundWinner = winningSide === 'SPY'
      ? `🕵️ الجاسوس (${spyPlayer?.username || ''})`
      : '👥 اللاعبون (كشفوا الجاسوس!)';
    this.reason = reason;
    this.finishReason = reason;

    if (this.round >= this.totalRounds) {
      this.finishMatch(winningSide, spyPlayer, reason);
    } else {
      this.phase = 'ROUND_END';
      this.status = GAME_STATUS.ROUND_END;
    }
  }

  finishMatch(lastWinningSide, spyPlayer, reason) {
    this.clearPhaseTimer();
    this.phase = 'FINISHED';
    this.status = GAME_STATUS.MATCH_END;
    this.endedAt = Date.now();
    this.finishedAt = this.endedAt;

    const rankings = this.getFinalRankings();
    this.finalRankings = rankings;

    if (this.totalRounds === 1) {
      if (lastWinningSide === 'SPY' && spyPlayer) {
        this.winner = `🕵️ ${spyPlayer.username}`;
        this.winnerId = spyPlayer.id;
      } else {
        this.winner = rankings[0]?.username || 'اللاعبون';
        this.winnerId = rankings[0]?.id || null;
      }
    } else {
      this.winner = rankings[0]?.username || '';
      this.winnerId = rankings[0]?.id || null;
    }
    this.loser = rankings[rankings.length - 1]?.username || null;
    this.loserId = rankings[rankings.length - 1]?.id || null;
    this.draw = false;
    this.reason = reason;
    this.finishReason = reason;
  }

  handlePlayerLeft(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (p) p.connected = false;
    if (this.status !== GAME_STATUS.PLAYING) return;

    const remaining = this.players.filter(x => x.connected !== false);
    if (remaining.length < 2) {
      this.finishMatch('CITIZENS', this.players.find(x => x.id === this.spyId), 'PLAYERS_LEFT');
      this.room?.onMatchFinished?.(this.room);
      return;
    }

    // If Spy left mid-round, Citizens win the round
    if (playerId === this.spyId) {
      this.concludeRound({ winningSide: 'CITIZENS', reason: 'SPY_LEFT' });
      if (this.status === GAME_STATUS.MATCH_END) {
        this.room?.onMatchFinished?.(this.room);
      } else {
        this.room?.notifyStateChanged?.();
      }
      return;
    }

    // If current asker or target left, rotate turn cleanly
    if (this.currentAskerId === playerId || this.currentTargetId === playerId) {
      this.currentAskerId = remaining[0].id;
      this.currentTargetId = null;
    }

    // If voting and all remaining active players have now voted, tally immediately
    if (this.phase === 'VOTING' && remaining.every(x => Boolean(this.votes[x.id]))) {
      this.tallyVotes();
      if (this.status === GAME_STATUS.MATCH_END) {
        this.room?.onMatchFinished?.(this.room);
      } else {
        this.room?.notifyStateChanged?.();
      }
    }
  }

  getFinalRankings() {
    const sorted = [...this.players].sort((a, b) => b.score - a.score);
    let currentRank = 1;
    return sorted.map((p, idx) => {
      if (idx > 0 && p.score < sorted[idx - 1].score) {
        currentRank = idx + 1;
      }
      return {
        id: p.id,
        username: p.username,
        rank: currentRank,
        score: p.score
      };
    });
  }

  buildPlayersSummary() {
    return this.players.map(p => ({
      id: p.id,
      username: p.username,
      avatar: p.avatar,
      seat: p.seat,
      score: p.score,
      connected: p.connected !== false,
      hasVoted: Boolean(this.votes[p.id])
    }));
  }

  getStateForPlayer(playerId) {
    const me = this.players.find(p => p.id === playerId);
    if (!me) return this.getPublicState();

    const isRevealed = this.phase === 'ROUND_END' || this.phase === 'FINISHED';
    const isSpy = playerId === this.spyId;

    return {
      gameId: this.gameId,
      gameType: this.gameType,
      status: this.status,
      phase: this.phase,
      version: this.version,
      rules: this.rules,
      round: this.round,
      totalRounds: this.totalRounds,
      myPlayerId: playerId,
      isSpectator: false,
      myRole: isSpy ? 'SPY' : 'CITIZEN',
      // STRICT ANTI-CHEAT: Spy NEVER receives secretItem while round is active!
      secretItem: (isRevealed || !isSpy) ? this.secretItem : null,
      spyId: isRevealed ? this.spyId : (isSpy ? this.spyId : null),
      category: this.category,
      possibleItems: this.possibleItems,
      currentAskerId: this.currentAskerId,
      currentTargetId: this.currentTargetId,
      lastAskerId: this.lastAskerId,
      qaLog: this.qaLog.slice(0, 15),
      voteCallerId: this.voteCallerId,
      voteCallerName: this.voteCallerName,
      nominatedSuspectId: this.nominatedSuspectId,
      myVoteTargetId: this.votes[playerId] || null,
      votedCount: Object.keys(this.votes).length,
      totalVoters: this.getActivePlayers().length,
      roundOutcome: isRevealed ? this.roundOutcome : null,
      players: this.buildPlayersSummary(),
      turnDeadline: this.turnDeadline,
      serverTime: Date.now(),
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      roundWinner: this.roundWinner,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason,
      scores: { ...this.scores },
      finalRankings: this.finalRankings,
      awardedPoints: this.awardedPoints
    };
  }

  getPublicState() {
    const isRevealed = this.phase === 'ROUND_END' || this.phase === 'FINISHED';
    return {
      gameId: this.gameId,
      gameType: this.gameType,
      status: this.status,
      phase: this.phase,
      version: this.version,
      rules: this.rules,
      round: this.round,
      totalRounds: this.totalRounds,
      myPlayerId: null,
      isSpectator: true,
      myRole: 'SPECTATOR',
      // STRICT ANTI-CHEAT: Spectators NEVER see secretItem or spyId until reveal!
      secretItem: isRevealed ? this.secretItem : null,
      spyId: isRevealed ? this.spyId : null,
      category: this.category,
      possibleItems: this.possibleItems,
      currentAskerId: this.currentAskerId,
      currentTargetId: this.currentTargetId,
      lastAskerId: this.lastAskerId,
      qaLog: this.qaLog.slice(0, 15),
      voteCallerId: this.voteCallerId,
      voteCallerName: this.voteCallerName,
      nominatedSuspectId: this.nominatedSuspectId,
      myVoteTargetId: null,
      votedCount: Object.keys(this.votes).length,
      totalVoters: this.getActivePlayers().length,
      roundOutcome: isRevealed ? this.roundOutcome : null,
      players: this.buildPlayersSummary(),
      turnDeadline: this.turnDeadline,
      serverTime: Date.now(),
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      roundWinner: this.roundWinner,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason,
      scores: { ...this.scores },
      finalRankings: this.finalRankings,
      awardedPoints: this.awardedPoints
    };
  }
}

export default SpyfallGame;
