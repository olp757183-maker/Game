/**
 * Dead Zone: Realistic 2D Co-op Zombie Survival Roguelike — Server-Authoritative 20Hz Engine
 * Supports 1-4 players (Human Co-op + Optional AI Squadmates),
 * Non-Stop Live Upgrade Queue (4 Weapons x 5 Upgrades, 7 Skills x 7 Upgrades, Progressive XP),
 * 10 Weapons, 21 Skills, 12 Monster Species, 4 Bosses, Downed/3s Revive, and Kills-based Store Ranking.
 */

import crypto from 'node:crypto';
import { GAME_STATUS, ERROR_CODES, GameActionError } from '../../shared/constants.js';
import {
  WORLD_W, WORLD_H,
  MAX_WEAPONS, MAX_WEAPON_UPGRADES,
  MAX_SKILLS, MAX_SKILL_UPGRADES,
  calcXpToNext,
  WEAPONS, WEAPON_LIST,
  SKILL_DEFS, TEAM_SUPPLY_DEFS,
  MONSTER_SPECS, BOSS_ROSTER,
  URBAN_OBSTACLES, SQUAD_PALETTES
} from '../../shared/zombie-data.js';

function resolveCircleObstacles(ent, radius) {
  for (const ob of URBAN_OBSTACLES) {
    const cx = Math.max(ob.x, Math.min(ent.x, ob.x + ob.w));
    const cy = Math.max(ob.y, Math.min(ent.y, ob.y + ob.h));
    const dx = ent.x - cx, dy = ent.y - cy;
    const dSq = dx * dx + dy * dy;
    if (dSq < radius * radius) {
      const d = Math.sqrt(dSq) || 0.001;
      ent.x += (dx / d) * (radius - d);
      ent.y += (dy / d) * (radius - d);
    }
  }
}

function pointHitsObstacle(x, y) {
  for (const ob of URBAN_OBSTACLES) {
    if (x >= ob.x && x <= ob.x + ob.w && y >= ob.y && y <= ob.y + ob.h) return ob;
  }
  return null;
}

export class ZombieGame {
  constructor({ room, players, rules }) {
    this.gameId = crypto.randomUUID();
    this.roomId = room.id;
    this.room = room;
    this.gameType = 'zombie';
    this.rules = {
      startWeapon: 'm4a1',
      difficulty: 'normal',
      nightLighting: true,
      ...(rules || {})
    };

    const diffMap = { normal: 1.0, hard: 1.35, nightmare: 1.75 };
    this.diffMult = diffMap[this.rules.difficulty] || 1.0;

    const cx = WORLD_W / 2, cy = WORLD_H / 2;
    const offsets = [[0, 0], [65, -42], [-65, -42], [0, 68]];
    const startWep = WEAPONS[this.rules.startWeapon] ? this.rules.startWeapon : 'm4a1';
    const botWeps = ['sniper', 'shotgun', 'minigun'];

    this.players = players.slice(0, 4).map((p, idx) => {
      const pal = SQUAD_PALETTES[idx % SQUAD_PALETTES.length];
      const off = offsets[idx] || [0, 0];
      const initWep = p.isBot ? botWeps[idx % botWeps.length] : startWep;
      return {
        id: p.id,
        username: p.username,
        avatar: p.avatar,
        seat: idx,
        isBot: Boolean(p.isBot),
        connected: p.connected !== false,
        uniformCol: pal.uniformCol,
        helmetCol: pal.helmetCol,
        accentCol: pal.accentCol,
        x: cx + off[0],
        y: cy + off[1],
        aimAngle: 0,
        lockedTargetId: null,
        walkPhase: 0,
        recoil: 0,
        muzzleFlash: 0,
        radius: 16,
        hp: 100,
        maxHp: 100,
        regen: 0,
        downed: false,
        reviveProgress: 0,
        speed: 225,
        damageMult: 1,
        fireRateMult: 1,
        bonusPellets: 0,
        bonusPierce: 0,
        critChance: 0.1,
        critMult: 2.0,
        vampLvl: 0,
        vampKillAcc: 0,
        weapons: [{ id: initWep, cd: 0, upgrades: 0, dmgMult: 1, rateMult: 1, maxedBonus: false }],
        skills: {}, // skillId -> 1..7 (max 7 distinct)
        magnet: 90,
        xp: 0,
        xpToNext: calcXpToNext(1),
        level: 1,
        xpMult: 1,
        kills: 0,
        gemsCollected: 0,
        shieldLvl: 0,
        shieldReady: false,
        shieldCd: 0,
        blades: 0,
        bladeAngle: 0,
        turretLvl: 0,
        droneLvl: 0,
        lightningLvl: 0,
        lightningCd: 0,
        bombLvl: 0,
        bombCd: 0,
        airstrikeLvl: 0,
        airstrikeCd: 3,
        mineLvl: 0,
        mineCd: 2,
        molotovLvl: 0,
        molotovCd: 2.5,
        cryoNovaLvl: 0,
        cryoNovaCd: 3,
        empLvl: 0,
        empCd: 4,
        upgradeQueue: [],
        activeOffer: null, // { cards: [...], timeLeft, maxTime }
        input: { mx: 0, my: 0, aimAngle: 0, autoAim: true, firing: true }
      };
    });

    this.nextEntityId = 1;
    this.zombies = [];
    this.bullets = [];
    this.enemyBullets = [];
    this.gems = [];
    this.turrets = [];
    this.drones = [];
    this.mines = [];
    this.fireZones = [];
    this.airstrikes = [];
    this.acidPools = [];
    this.pendingEvents = [];

    this.elapsed = 0;
    this.wave = 1;
    this.waveTimer = 0;
    this.spawnAcc = 0;
    this.totalKills = 0;
    this.bossActive = null;

    this.status = GAME_STATUS.PLAYING;
    this.winner = null;
    this.winnerId = null;
    this.loser = null;
    this.loserId = null;
    this.draw = false;
    this.reason = null;
    this.finishReason = null;
    this.scores = {};
    for (const p of this.players) this.scores[p.username] = 0;
    this.finalRankings = null;
    this.awardedPoints = {};

    this.startedAt = Date.now();
    this.endedAt = null;
    this.finishedAt = null;
    this.version = 1;
    this.tickInterval = null;
  }

  start() {
    this.startedAt = Date.now();
    this.status = GAME_STATUS.PLAYING;
    for (let i = 0; i < 9; i++) this.spawnMonster('walker');
    this.pushEvent({ type: 'banner', msgAr: '☣️ الموجة 1 بدأت! تحرك بـ WASD واجمع البيس للترقية!', msgEn: '☣️ Wave 1 Started! Move with WASD & grab XP!', color: '#f59e0b' });

    this.clearPhaseTimer();
    this.tickInterval = setInterval(() => {
      if (this.status !== GAME_STATUS.PLAYING) {
        this.clearPhaseTimer();
        return;
      }
      try {
        this.step(0.05);
        this.emitFrame();
      } catch (err) {
        console.warn('[ZOMBIE TICK ERROR]', err.message);
      }
    }, 50);
  }

  clearPhaseTimer() {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
  }

  pushEvent(ev) {
    if (this.pendingEvents.length < 48) {
      this.pendingEvents.push(ev);
    }
  }

  handleInput(playerId, payload) {
    if (this.status !== GAME_STATUS.PLAYING || !payload) return;
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.isBot) return;
    const mx = Number(payload.mx);
    const my = Number(payload.my);
    p.input.mx = Number.isFinite(mx) ? Math.max(-1, Math.min(1, mx)) : 0;
    p.input.my = Number.isFinite(my) ? Math.max(-1, Math.min(1, my)) : 0;
    if (Number.isFinite(Number(payload.aimAngle))) {
      p.input.aimAngle = Number(payload.aimAngle);
    }
    if (typeof payload.autoAim === 'boolean') {
      p.input.autoAim = payload.autoAim;
    }
    if (typeof payload.firing === 'boolean') {
      p.input.firing = payload.firing;
    }
  }

  handleAction(playerId, action) {
    if (this.status !== GAME_STATUS.PLAYING) {
      throw new GameActionError(ERROR_CODES.GAME_ALREADY_FINISHED, 'Match already ended', 'انتهت المباراة بالفعل');
    }
    const p = this.players.find(x => x.id === playerId);
    if (!p) {
      throw new GameActionError(ERROR_CODES.PLAYER_NOT_IN_GAME, 'Not in game', 'أنت لست في هذه المباراة');
    }

    if (action.type === 'CHOOSE_UPGRADE') {
      const idx = Number(action.index);
      if (!p.activeOffer || !Number.isInteger(idx) || idx < 0 || idx >= p.activeOffer.cards.length) {
        throw new GameActionError(ERROR_CODES.INVALID_MOVE, 'No active upgrade choice', 'لا توجد ترقية نشطة حالياً');
      }
      const chosen = p.activeOffer.cards[idx];
      p.activeOffer = null;
      this.applyUpgradeCard(p, chosen);
      this.pumpUpgradeQueue(p);
      return { ok: true, chosenId: chosen.id };
    }

    if (action.type === 'RESIGN' || action.type === 'END_RUN') {
      p.hp = 0;
      p.downed = true;
      p.reviveProgress = 0;
      if (this.players.every(m => m.downed || !m.connected)) {
        this.endMatch('SQUAD_WIPED');
      }
      return { ok: true };
    }

    throw new GameActionError(ERROR_CODES.INVALID_ACTION, `Unsupported action: ${action.type}`, 'حركة غير مدعومة');
  }

  // --- Progression: Max 4 Weapons (5 upgrades each), Max 7 Skills (7 upgrades each) ---
  buildCandidateCards(p) {
    const candidates = [];

    // 1. Existing Weapons Upgrades (up to 5)
    for (const slot of p.weapons) {
      if (slot.upgrades < MAX_WEAPON_UPGRADES) {
        const w = WEAPONS[slot.id];
        const nextUpg = slot.upgrades + 1;
        const isFinal = nextUpg === MAX_WEAPON_UPGRADES;
        candidates.push({
          id: `wep_upg_${w.id}`,
          kind: 'weapon_upgrade',
          wepId: w.id,
          icon: w.icon,
          rarity: 'weapon',
          catAr: `ترقية سلاح (${nextUpg}/${MAX_WEAPON_UPGRADES})${isFinal ? ' ★MAX' : ''}`,
          catEn: `Weapon Upgrade (${nextUpg}/${MAX_WEAPON_UPGRADES})${isFinal ? ' ★MAX' : ''}`,
          nameAr: `تطوير ${w.nameAr}`,
          nameEn: `Upgrade ${w.nameEn}`,
          descAr: isFinal ? 'التطوير الأقصى (5/5)! +30% ضرر، +15% سرعة، وطلقة/اختراق إضافي!' : `+25% ضرر و+10% سرعة إطلاق لـ ${w.nameAr}`,
          descEn: isFinal ? 'MAX Tier (5/5)! +30% dmg, +15% rate & +1 bonus shot/pierce!' : `+25% damage & +10% fire rate for ${w.nameEn}`
        });
      }
    }

    // 2. New Weapons (ONLY if < 4)
    if (p.weapons.length < MAX_WEAPONS) {
      for (const w of WEAPON_LIST) {
        if (p.weapons.some(ew => ew.id === w.id)) continue;
        candidates.push({
          id: `wep_new_${w.id}`,
          kind: 'weapon_new',
          wepId: w.id,
          icon: w.icon,
          rarity: 'weapon',
          catAr: `سلاح جديد (${p.weapons.length + 1}/${MAX_WEAPONS})`,
          catEn: `New Weapon (${p.weapons.length + 1}/${MAX_WEAPONS})`,
          nameAr: `سلاح: ${w.nameAr}`,
          nameEn: `Weapon: ${w.nameEn}`,
          descAr: `${w.descAr} (يطلق تلقائياً مع أسلحتك!)`,
          descEn: `${w.descEn} (auto-fires with your arsenal!)`
        });
      }
    }

    // 3. Skills (Max 7 distinct skills, each up to 7 upgrades)
    const ownedSkillIds = Object.keys(p.skills);
    const canAddNewSkill = ownedSkillIds.length < MAX_SKILLS;
    for (const sk of SKILL_DEFS) {
      const curLvl = p.skills[sk.id] || 0;
      if (curLvl >= MAX_SKILL_UPGRADES) continue;
      if (curLvl === 0 && !canAddNewSkill) continue;
      const nextLvl = curLvl + 1;
      candidates.push({
        id: `skill_${sk.id}`,
        kind: curLvl === 0 ? 'skill_new' : 'skill_upgrade',
        skillId: sk.id,
        icon: sk.icon,
        rarity: sk.rarity,
        catAr: curLvl === 0
          ? `${sk.catAr} • جديد (${ownedSkillIds.length + 1}/${MAX_SKILLS})`
          : `${sk.catAr} (${nextLvl}/${MAX_SKILL_UPGRADES})${nextLvl === MAX_SKILL_UPGRADES ? ' ★MAX' : ''}`,
        catEn: curLvl === 0
          ? `${sk.catEn} • New (${ownedSkillIds.length + 1}/${MAX_SKILLS})`
          : `${sk.catEn} (${nextLvl}/${MAX_SKILL_UPGRADES})${nextLvl === MAX_SKILL_UPGRADES ? ' ★MAX' : ''}`,
        nameAr: curLvl === 0 ? sk.nameAr : `${sk.nameAr} Lv.${nextLvl}`,
        nameEn: curLvl === 0 ? sk.nameEn : `${sk.nameEn} Lv.${nextLvl}`,
        descAr: sk.descAr,
        descEn: sk.descEn
      });
    }

    // 4. Rare Team Supplies (instant buff, does not consume skill slot)
    if (Math.random() < 0.22 || candidates.length < 3) {
      for (const sup of TEAM_SUPPLY_DEFS) {
        if (sup.id === 'team_magnet' && this.players.length === 1 && candidates.length >= 3) continue;
        candidates.push({
          id: sup.id,
          kind: 'team_supply',
          supplyId: sup.id,
          icon: sup.icon,
          rarity: 'team',
          catAr: sup.catAr,
          catEn: sup.catEn,
          nameAr: sup.nameAr,
          nameEn: sup.nameEn,
          descAr: sup.descAr,
          descEn: sup.descEn
        });
      }
    }

    return candidates;
  }

  rollThreeUpgrades(p) {
    const pool = this.buildCandidateCards(p);
    const picks = [];
    const wepCards = pool.filter(c => c.kind === 'weapon_new' || c.kind === 'weapon_upgrade');
    if (wepCards.length > 0 && Math.random() < 0.7) {
      picks.push(wepCards[Math.floor(Math.random() * wepCards.length)]);
    }
    const rem = pool.filter(c => !picks.includes(c));
    while (picks.length < 3 && rem.length > 0) {
      picks.push(rem.splice(Math.floor(Math.random() * rem.length), 1)[0]);
    }
    return picks;
  }

  applyUpgradeCard(p, card) {
    if (!card) return;
    if (card.kind === 'weapon_new') {
      if (p.weapons.length < MAX_WEAPONS && !p.weapons.some(ew => ew.id === card.wepId)) {
        p.weapons.push({ id: card.wepId, cd: 0, upgrades: 0, dmgMult: 1, rateMult: 1, maxedBonus: false });
      }
    } else if (card.kind === 'weapon_upgrade') {
      const slot = p.weapons.find(ew => ew.id === card.wepId);
      if (slot && slot.upgrades < MAX_WEAPON_UPGRADES) {
        slot.upgrades += 1;
        slot.dmgMult *= (slot.upgrades === MAX_WEAPON_UPGRADES ? 1.3 : 1.25);
        slot.rateMult *= (slot.upgrades === MAX_WEAPON_UPGRADES ? 1.15 : 1.1);
        if (slot.upgrades === MAX_WEAPON_UPGRADES) slot.maxedBonus = true;
      }
    } else if (card.kind === 'skill_new' || card.kind === 'skill_upgrade') {
      const cur = p.skills[card.skillId] || 0;
      if (cur >= MAX_SKILL_UPGRADES) return;
      if (cur === 0 && Object.keys(p.skills).length >= MAX_SKILLS) return;
      const lvl = cur + 1;
      p.skills[card.skillId] = lvl;
      this.applySkillEffect(p, card.skillId, lvl);
    } else if (card.kind === 'team_supply') {
      if (card.supplyId === 'team_heal') {
        for (const m of this.players) {
          if (m.downed) { m.downed = false; m.reviveProgress = 0; m.hp = Math.round(m.maxHp * 0.7); }
          else m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.6);
        }
        this.pushEvent({ type: 'banner', msgAr: `🚑 فعّل ${p.username} إسعافاً جماعياً للفريق!`, msgEn: `🚑 ${p.username} deployed Squad Med-Drop!`, color: '#22c55e' });
      } else if (card.supplyId === 'team_magnet') {
        for (const m of this.players) { m.magnet *= 1.25; m.xpMult *= 1.15; }
        this.pushEvent({ type: 'banner', msgAr: `🌟 عزّز ${p.username} مغناطيس وخبرة الفريق!`, msgEn: `🌟 ${p.username} boosted Squad Magnet & XP!`, color: '#f59e0b' });
      }
    }

    this.pushEvent({ type: 'float', x: Math.round(p.x), y: Math.round(p.y - 30), text: `${card.icon} ${card.nameAr}`, color: '#facc15', size: 14 });
    this.pushEvent({ type: 'sfx', kind: 'pickUpg', playerId: p.id });
  }

  applySkillEffect(p, skillId, lvl) {
    switch (skillId) {
      case 'fire_rate': p.fireRateMult *= 1.14; break;
      case 'multishot': if (lvl % 2 === 1) p.bonusPellets += 1; else p.damageMult *= 1.1; break;
      case 'pierce': p.bonusPierce += 1; break;
      case 'crit': p.critChance = Math.min(0.9, p.critChance + 0.1); p.critMult += 0.2; break;
      case 'damage': p.damageMult *= 1.18; break;
      case 'vampiric': p.vampLvl = lvl; break;
      case 'max_hp': p.maxHp += 35; p.hp = Math.min(p.maxHp, p.hp + 35); break;
      case 'regen': p.regen += 2.5; break;
      case 'speed': p.speed *= 1.1; break;
      case 'shield': p.shieldLvl = lvl; p.shieldReady = true; p.shieldCd = 0; break;
      case 'magnet': p.magnet *= 1.35; break;
      case 'drone':
        p.droneLvl = lvl;
        if (lvl <= 3) {
          this.drones.push({ id: this.nextEntityId++, ownerId: p.id, color: p.accentCol, x: p.x, y: p.y, orbitAngle: Math.random() * 6, fireCd: 0 });
        }
        break;
      case 'airstrike': p.airstrikeLvl = lvl; break;
      case 'mines': p.mineLvl = lvl; break;
      case 'molotov': p.molotovLvl = lvl; break;
      case 'cryo_nova': p.cryoNovaLvl = lvl; break;
      case 'emp': p.empLvl = lvl; break;
      case 'blades': p.blades = lvl; break;
      case 'turret':
        p.turretLvl = lvl;
        {
          const existing = this.turrets.filter(t => t.ownerId === p.id);
          if (existing.length >= Math.min(3, lvl)) {
            existing.forEach(t => { t.fireRate += 0.7; t.damage += 8; });
          } else {
            this.turrets.push({
              id: this.nextEntityId++, ownerId: p.id, color: p.accentCol,
              x: Math.max(40, Math.min(WORLD_W - 40, p.x + (Math.random() - 0.5) * 60)),
              y: Math.max(40, Math.min(WORLD_H - 40, p.y + (Math.random() - 0.5) * 60)),
              fireCd: 0, fireRate: 3.0 + lvl * 0.45, damage: 17 + lvl * 6, angle: 0, muzzleFlash: 0
            });
          }
        }
        break;
      case 'lightning': p.lightningLvl = lvl; break;
      case 'bomb': p.bombLvl = lvl; break;
    }
  }

  pumpUpgradeQueue(p) {
    if (p.activeOffer || p.upgradeQueue.length === 0) return;
    p.activeOffer = { cards: p.upgradeQueue.shift(), timeLeft: 12, maxTime: 12 };
  }

  grantXp(p, amount) {
    if (p.downed) return;
    p.xp += amount * p.xpMult;
    p.gemsCollected += 1;
    while (p.xp >= p.xpToNext) {
      p.xp -= p.xpToNext;
      p.level += 1;
      p.xpToNext = calcXpToNext(p.level);
      p.hp = Math.min(p.maxHp, p.hp + 12);

      if (p.isBot) {
        const cards = this.rollThreeUpgrades(p);
        if (cards.length > 0) this.applyUpgradeCard(p, cards[Math.floor(Math.random() * cards.length)]);
      } else {
        this.pushEvent({ type: 'sfx', kind: 'levelUp', playerId: p.id });
        this.pushEvent({ type: 'float', x: Math.round(p.x), y: Math.round(p.y - 36), text: `★ Lv.${p.level}!`, color: '#facc15', size: 16 });
        const cards = this.rollThreeUpgrades(p);
        if (cards.length > 0) {
          p.upgradeQueue.push(cards);
          this.pumpUpgradeQueue(p);
        }
      }
    }
  }

  spawnMonster(kind = null, customPos = null) {
    const alive = this.players.filter(p => !p.downed);
    const anchor = alive.length > 0 ? alive[Math.floor(Math.random() * alive.length)] : this.players[0];
    if (!kind) {
      const unlocked = Object.entries(MONSTER_SPECS).filter(([, s]) => this.wave >= s.minWave).map(([k]) => k);
      kind = unlocked[Math.floor(Math.random() * unlocked.length)];
    }
    const sp = MONSTER_SPECS[kind] || MONSTER_SPECS.walker;
    let x, y;
    if (customPos) { x = customPos.x; y = customPos.y; }
    else {
      const a = Math.random() * Math.PI * 2;
      const dist = 540 + Math.random() * 220;
      x = Math.max(40, Math.min(WORLD_W - 40, anchor.x + Math.cos(a) * dist));
      y = Math.max(40, Math.min(WORLD_H - 40, anchor.y + Math.sin(a) * dist));
    }
    const scale = (1 + (this.wave - 1) * 0.22) * this.diffMult;
    this.zombies.push({
      id: this.nextEntityId++, kind, ...sp,
      x, y, hp: sp.hp * scale, maxHp: sp.hp * scale,
      speed: sp.spd + this.wave * 2.4,
      angle: 0, walkPhase: Math.random() * 6,
      hitFlash: 0, slowTimer: 0, burnTimer: 0, burnOwner: null,
      shootCd: 1.5 + Math.random(), specialCd: 3 + Math.random() * 2,
      dashState: null, isBoss: false
    });
  }

  spawnBoss() {
    const alive = this.players.filter(p => !p.downed);
    const anchor = alive[0] || this.players[0];
    const a = Math.random() * Math.PI * 2;
    const x = Math.max(100, Math.min(WORLD_W - 100, anchor.x + Math.cos(a) * 520));
    const y = Math.max(100, Math.min(WORLD_H - 100, anchor.y + Math.sin(a) * 520));
    const spec = BOSS_ROSTER[Math.floor((this.wave / 2 - 1) % BOSS_ROSTER.length)] || BOSS_ROSTER[0];
    const bossHp = Math.round((1050 + this.wave * 560 + this.players.length * 280) * this.diffMult);
    const b = {
      id: this.nextEntityId++, kind: 'boss', isBoss: true, style: spec.style,
      nameAr: `${spec.nameAr} (موجة ${this.wave})`,
      nameEn: `${spec.nameEn} (Wave ${this.wave})`,
      x, y, r: 38, hp: bossHp, maxHp: bossHp,
      speed: 78 + this.wave * 2.4, damage: 28,
      skin: spec.skin, shirt: spec.shirt, eye: spec.eye, xp: 200,
      angle: 0, walkPhase: 0, hitFlash: 0, slowTimer: 0, burnTimer: 0, burnOwner: null,
      abilityCd: 3.2, leapState: null
    };
    this.zombies.push(b);
    this.bossActive = b;
    this.pushEvent({ type: 'sfx', kind: 'boss' });
    this.pushEvent({ type: 'banner', msgAr: `⚠️ إنذار! ظهر الزعيم: ${b.nameAr}!`, msgEn: `⚠️ BOSS INCOMING: ${b.nameEn}!`, color: '#dc2626' });
  }

  dropGems(x, y, totalXp, burstCount = 1) {
    if (this.gems.length > 180) return;
    const per = Math.max(8, Math.round(totalXp / burstCount));
    for (let i = 0; i < burstCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = burstCount > 1 ? 15 + Math.random() * 52 : Math.random() * 14;
      const color = per >= 30 ? '#facc15' : (per >= 16 ? '#38bdf8' : '#4ade80');
      this.gems.push({
        id: this.nextEntityId++,
        x: Math.max(24, Math.min(WORLD_W - 24, x + Math.cos(a) * d)),
        y: Math.max(24, Math.min(WORLD_H - 24, y + Math.sin(a) * d)),
        val: per, color, r: per >= 30 ? 6.5 : 5, life: 45
      });
    }
  }

  explodeAt(x, y, radius, dmg, owner, color = '#f97316') {
    this.pushEvent({ type: 'boom', x: Math.round(x), y: Math.round(y), r: Math.round(radius), color });
    for (const z of this.zombies) {
      if (z.hp > 0 && Math.hypot(z.x - x, z.y - y) < radius + z.r) {
        this.damageZombie(z, dmg, owner, false, Math.atan2(z.y - y, z.x - x));
      }
    }
  }

  killZombie(z, killer) {
    this.totalKills++;
    if (killer) {
      killer.kills++;
      this.scores[killer.username] = killer.kills;
      if (killer.vampLvl > 0 && !killer.downed) {
        killer.vampKillAcc++;
        if (killer.vampKillAcc >= 4) {
          killer.vampKillAcc = 0;
          killer.hp = Math.min(killer.maxHp, killer.hp + killer.vampLvl * 2);
        }
      }
    }
    this.pushEvent({ type: 'blood', x: Math.round(z.x), y: Math.round(z.y), amt: z.isBoss ? 5 : (z.r >= 20 ? 3 : 1.4), boom: Boolean(z.explodes) });

    if (z.explodes) {
      this.pushEvent({ type: 'boom', x: Math.round(z.x), y: Math.round(z.y), r: 96, color: '#f59e0b' });
      for (const p of this.players) if (!p.downed && Math.hypot(p.x - z.x, p.y - z.y) < 96) this.damagePlayer(p, 20);
      for (const oz of this.zombies) if (oz !== z && oz.hp > 0 && Math.hypot(oz.x - z.x, oz.y - z.y) < 96) this.damageZombie(oz, 35, killer, false, 0);
    }

    if (z.isBoss) {
      this.pushEvent({ type: 'boom', x: Math.round(z.x), y: Math.round(z.y), r: 140, color: '#f97316' });
      this.dropGems(z.x, z.y, z.xp, 14);
      this.pushEvent({ type: 'banner', msgAr: '🏆 تم سحق الزعيم! غنائم بيس ضخمة + ترقية نادرة للفريق!', msgEn: '🏆 BOSS SLAIN! Massive XP + Bonus Upgrade!', color: '#f59e0b' });
      for (const p of this.players) {
        if (!p.isBot && !p.downed) {
          const cards = this.rollThreeUpgrades(p);
          if (cards.length > 0) { p.upgradeQueue.push(cards); this.pumpUpgradeQueue(p); }
        }
      }
      this.bossActive = null;
    } else {
      this.dropGems(z.x, z.y, z.xp, z.r >= 20 ? 3 : 1);
    }
  }

  damageZombie(z, dmg, owner, isCrit = false, hitAngle = 0) {
    if (z.hp <= 0) return;
    z.hp -= dmg;
    z.hitFlash = 0.08;
    if (isCrit || Math.random() < 0.35) {
      this.pushEvent({
        type: 'float', x: Math.round(z.x + (Math.random() - 0.5) * 14), y: Math.round(z.y - z.r - 4),
        text: isCrit ? `🎯${Math.round(dmg)}!` : `${Math.round(dmg)}`,
        color: isCrit ? '#facc15' : '#e2e8f0', size: isCrit ? 14 : 11
      });
    }
    if (z.hp <= 0) this.killZombie(z, owner);
  }

  damagePlayer(p, dmg) {
    if (p.downed || !Number.isFinite(dmg) || dmg <= 0) return;
    if (p.shieldLvl > 0 && p.shieldReady) {
      p.shieldReady = false;
      p.shieldCd = Math.max(4, 11 - p.shieldLvl * 2);
      this.pushEvent({ type: 'float', x: Math.round(p.x), y: Math.round(p.y - 24), text: '🛡️ صد!', color: '#38bdf8', size: 13 });
      return;
    }
    p.hp -= dmg;
    if (p.hp <= 0) {
      p.hp = 0; p.downed = true; p.reviveProgress = 0;
      this.pushEvent({ type: 'blood', x: Math.round(p.x), y: Math.round(p.y), amt: 1.5 });
      this.pushEvent({ type: 'banner', msgAr: `🩸 سقط ${p.username}! قف بجانبه 3ث لإحيائه!`, msgEn: `🩸 ${p.username} is DOWN! Stand near 3s to revive!`, color: '#dc2626' });
      if (this.players.every(m => m.downed || !m.connected)) {
        this.endMatch('SQUAD_WIPED');
      }
    }
  }

  findBestTarget(origin, maxRange = 620) {
    let best = null, bestScore = Infinity;
    for (const z of this.zombies) {
      if (z.hp <= 0) continue;
      const d = Math.hypot(z.x - origin.x, z.y - origin.y);
      if (d > maxRange) continue;
      const priority = d - (z.isBoss ? 40 : 0) - (z.explodes ? 25 : 0);
      if (priority < bestScore) { bestScore = priority; best = z; }
    }
    return best;
  }

  fireWeaponSlot(p, wepSlot, angle) {
    const spec = WEAPONS[wepSlot.id];
    const mx = p.x + Math.cos(angle) * 24, my = p.y + Math.sin(angle) * 24;
    p.recoil = Math.max(p.recoil, spec.id === 'sniper' || spec.id === 'shotgun' ? 6 : 3.5);
    p.muzzleFlash = 0.06;
    this.pushEvent({ type: 'shoot', wepId: spec.id, x: Math.round(mx), y: Math.round(my), angle: Number(angle.toFixed(2)), freeze: Boolean(spec.freeze), playerId: p.id });

    if (spec.rail) {
      const endX = mx + Math.cos(angle) * spec.range, endY = my + Math.sin(angle) * spec.range;
      this.pushEvent({ type: 'rail', x1: Math.round(mx), y1: Math.round(my), x2: Math.round(endX), y2: Math.round(endY) });
      const dx = Math.cos(angle), dy = Math.sin(angle);
      for (const z of this.zombies) {
        if (z.hp <= 0) continue;
        const proj = (z.x - mx) * dx + (z.y - my) * dy;
        if (proj < 0 || proj > spec.range) continue;
        const perp = Math.abs((z.x - mx) * -dy + (z.y - my) * dx);
        if (perp < z.r + 12) {
          const isCrit = Math.random() < p.critChance + 0.2;
          const dmg = spec.damage * p.damageMult * wepSlot.dmgMult * (isCrit ? p.critMult : 1);
          this.damageZombie(z, dmg, p, isCrit, angle);
        }
      }
      return;
    }

    const pellets = spec.pellets + p.bonusPellets + (wepSlot.maxedBonus ? 1 : 0);
    for (let i = 0; i < pellets; i++) {
      if (this.bullets.length > 260) break;
      const spreadOff = pellets === 1
        ? (Math.random() - 0.5) * spec.spread
        : ((i / (pellets - 1)) - 0.5) * Math.max(0.14, spec.spread) + (Math.random() - 0.5) * 0.04;
      const a = angle + spreadOff;
      const isCrit = Math.random() < (p.critChance + (spec.critBonus || 0));
      this.bullets.push({
        owner: p, x: mx, y: my, angle: a,
        vx: Math.cos(a) * spec.speed, vy: Math.sin(a) * spec.speed,
        dmg: spec.damage * p.damageMult * wepSlot.dmgMult * (isCrit ? p.critMult : 1),
        isCrit, pierceLeft: spec.pierce + p.bonusPierce + (wepSlot.maxedBonus ? 1 : 0),
        hitSet: new Set(),
        explosive: spec.explosive ? (spec.explosive + (wepSlot.maxedBonus ? 30 : 0)) : 0,
        knockback: spec.knockback || 0,
        burn: Boolean(spec.burn), freeze: Boolean(spec.freeze),
        color: isCrit ? '#fde047' : spec.color,
        life: spec.range / spec.speed
      });
    }
  }

  step(dt) {
    if (this.status !== GAME_STATUS.PLAYING) return;
    this.elapsed += dt;
    this.waveTimer += dt;

    if (this.waveTimer >= 26) {
      this.waveTimer = 0;
      this.wave += 1;
      this.pushEvent({ type: 'banner', msgAr: `🌊 الموجة ${this.wave} — اشتدت الهجمة!`, msgEn: `🌊 Wave ${this.wave} — Horde Intensifies!`, color: '#f59e0b' });
      if (this.wave % 2 === 0 && !this.bossActive) this.spawnBoss();
    }

    const maxZombies = Math.min(110, 22 + this.wave * 10 + this.players.length * 8);
    const spawnRate = (1.15 + this.wave * 0.36 + this.players.length * 0.25) * this.diffMult;
    this.spawnAcc += dt * spawnRate;
    while (this.spawnAcc >= 1 && this.zombies.length < maxZombies) {
      this.spawnAcc -= 1;
      this.spawnMonster();
    }

    const leader = this.players.find(x => !x.isBot && !x.downed) || this.players.find(x => !x.downed) || this.players[0];

    for (const p of this.players) {
      p.recoil = Math.max(0, p.recoil - dt * 26);
      p.muzzleFlash = Math.max(0, p.muzzleFlash - dt);

      // Non-Stop Live Upgrade 12s Safety Auto-Pick
      if (p.activeOffer) {
        p.activeOffer.timeLeft -= dt;
        if (p.activeOffer.timeLeft <= 0) {
          const autoCard = p.activeOffer.cards[Math.floor(Math.random() * p.activeOffer.cards.length)];
          p.activeOffer = null;
          this.applyUpgradeCard(p, autoCard);
          this.pumpUpgradeQueue(p);
        }
      }

      if (p.shieldLvl > 0 && !p.shieldReady) { p.shieldCd -= dt; if (p.shieldCd <= 0) p.shieldReady = true; }
      if (!p.downed && p.regen > 0 && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + p.regen * dt);

      if (p.downed) {
        p.lockedTargetId = null;
        const rescuer = this.players.find(o => !o.downed && o.connected && Math.hypot(o.x - p.x, o.y - p.y) < 68);
        if (rescuer) {
          p.reviveProgress += dt / 3.0;
          if (p.reviveProgress >= 1) {
            p.downed = false; p.reviveProgress = 0; p.hp = Math.round(p.maxHp * 0.65);
            this.pushEvent({ type: 'sfx', kind: 'revive' });
            this.pushEvent({ type: 'banner', msgAr: `💚 تم إنعاش ${p.username} بواسطة ${rescuer.username}!`, msgEn: `💚 ${p.username} revived by ${rescuer.username}!`, color: '#22c55e' });
          }
        } else {
          p.reviveProgress = Math.max(0, p.reviveProgress - dt * 0.25);
        }
        continue;
      }

      let mx = 0, my = 0;
      if (!p.isBot) {
        mx = p.input.mx;
        my = p.input.my;
      } else {
        const downedMate = this.players.find(o => o.downed && o.connected);
        const nearZ = this.findBestTarget(p, 160);
        if (downedMate) {
          const a = Math.atan2(downedMate.y - p.y, downedMate.x - p.x);
          if (Math.hypot(downedMate.x - p.x, downedMate.y - p.y) > 26) { mx = Math.cos(a); my = Math.sin(a); }
        } else if (nearZ && Math.hypot(nearZ.x - p.x, nearZ.y - p.y) < 130) {
          const a = Math.atan2(p.y - nearZ.y, p.x - nearZ.x); mx = Math.cos(a); my = Math.sin(a);
        } else {
          let bestGem = null, bestGD = 220;
          for (const g of this.gems) { const d = Math.hypot(g.x - p.x, g.y - p.y); if (d < bestGD) { bestGD = d; bestGem = g; } }
          if (bestGem) { const a = Math.atan2(bestGem.y - p.y, bestGem.x - p.x); mx = Math.cos(a); my = Math.sin(a); }
          else if (leader && Math.hypot(leader.x - p.x, leader.y - p.y) > 155) {
            const a = Math.atan2(leader.y - p.y, leader.x - p.x); mx = Math.cos(a); my = Math.sin(a);
          }
        }
      }

      const len = Math.hypot(mx, my);
      if (len > 0) { mx /= len; my /= len; p.walkPhase += dt * 11; }
      p.x = Math.max(24, Math.min(WORLD_W - 24, p.x + mx * p.speed * dt));
      p.y = Math.max(24, Math.min(WORLD_H - 24, p.y + my * p.speed * dt));
      resolveCircleObstacles(p, p.radius);

      for (const ap of this.acidPools) if (Math.hypot(p.x - ap.x, p.y - ap.y) < ap.r) this.damagePlayer(p, 14 * dt);

      const useAutoAim = p.isBot || p.input.autoAim !== false;
      let lockedTgt = null;
      if (useAutoAim) {
        lockedTgt = this.findBestTarget(p, 620);
        p.lockedTargetId = lockedTgt ? lockedTgt.id : null;
        if (lockedTgt) p.aimAngle = Math.atan2(lockedTgt.y - p.y, lockedTgt.x - p.x);
        else if (len > 0) p.aimAngle = Math.atan2(my, mx);
      } else {
        p.lockedTargetId = null;
        p.aimAngle = p.input.aimAngle;
      }

      const shouldFire = useAutoAim ? Boolean(lockedTgt) : Boolean(p.input.firing);
      for (const wepSlot of p.weapons) {
        wepSlot.cd -= dt;
        if (shouldFire && wepSlot.cd <= 0) {
          const spec = WEAPONS[wepSlot.id];
          const distTo = lockedTgt ? Math.hypot(lockedTgt.x - p.x, lockedTgt.y - p.y) : 0;
          if (!useAutoAim || distTo <= spec.range + 40) {
            wepSlot.cd = 1 / (spec.fireRate * p.fireRateMult * (wepSlot.rateMult || 1));
            this.fireWeaponSlot(p, wepSlot, p.aimAngle);
          }
        }
      }

      // Active Tactical Skills
      if (p.blades > 0) {
        p.bladeAngle += dt * 4.8;
        for (let bi = 0; bi < p.blades; bi++) {
          const ba = p.bladeAngle + (bi / p.blades) * Math.PI * 2;
          const bx = p.x + Math.cos(ba) * 56, by = p.y + Math.sin(ba) * 56;
          for (const z of this.zombies) {
            if (z.hp <= 0) continue;
            const dx = z.x - bx, dy = z.y - by, rr = z.r + 12;
            if (dx * dx + dy * dy < rr * rr) this.damageZombie(z, (20 + p.blades * 5) * p.damageMult * dt * 6, p, false, ba);
          }
        }
      }
      if (p.lightningLvl > 0) {
        p.lightningCd -= dt;
        if (p.lightningCd <= 0 && this.zombies.length > 0) {
          p.lightningCd = Math.max(1.0, 2.4 - p.lightningLvl * 0.2);
          const sorted = this.zombies.filter(z => z.hp > 0).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
          const tgts = sorted.slice(0, 1 + p.lightningLvl);
          if (tgts.length > 0 && Math.hypot(tgts[0].x - p.x, tgts[0].y - p.y) < 360) {
            let lx = p.x, ly = p.y;
            const pts = [{ x: Math.round(lx), y: Math.round(ly) }];
            for (const tz of tgts) {
              pts.push({ x: Math.round(tz.x), y: Math.round(tz.y) });
              this.damageZombie(tz, (42 + p.lightningLvl * 20) * p.damageMult, p, false, 0);
            }
            this.pushEvent({ type: 'zap', pts });
          }
        }
      }
      if (p.bombLvl > 0) {
        p.bombCd -= dt;
        if (p.bombCd <= 0) {
          p.bombCd = Math.max(2.4, 5.2 - p.bombLvl * 0.4);
          this.explodeAt(p.x, p.y, 118 + p.bombLvl * 18, (62 + p.bombLvl * 26) * p.damageMult, p);
        }
      }
      if (p.mineLvl > 0) {
        p.mineCd -= dt;
        if (p.mineCd <= 0 && this.mines.length < 24) {
          p.mineCd = Math.max(2.0, 4.4 - p.mineLvl * 0.35);
          this.mines.push({ id: this.nextEntityId++, owner: p, x: p.x, y: p.y, blastR: 86 + p.mineLvl * 12, dmg: (75 + p.mineLvl * 28) * p.damageMult, life: 35 });
        }
      }
      if (p.molotovLvl > 0) {
        p.molotovCd -= dt;
        if (p.molotovCd <= 0) {
          const tgt = this.findBestTarget(p, 420);
          if (tgt) {
            p.molotovCd = Math.max(3.0, 6.2 - p.molotovLvl * 0.5);
            this.fireZones.push({ id: this.nextEntityId++, owner: p, x: tgt.x, y: tgt.y, r: 62 + p.molotovLvl * 10, dps: (28 + p.molotovLvl * 14) * p.damageMult, life: 4.8, maxLife: 4.8 });
          }
        }
      }
      if (p.cryoNovaLvl > 0) {
        p.cryoNovaCd -= dt;
        if (p.cryoNovaCd <= 0) {
          p.cryoNovaCd = Math.max(3.4, 6.5 - p.cryoNovaLvl * 0.45);
          const r = 165 + p.cryoNovaLvl * 24;
          this.pushEvent({ type: 'freeze', x: Math.round(p.x), y: Math.round(p.y), r });
          for (const z of this.zombies) {
            if (z.hp > 0 && Math.hypot(z.x - p.x, z.y - p.y) < r + z.r) {
              z.slowTimer = Math.max(z.slowTimer, 3.8);
              this.damageZombie(z, (26 + p.cryoNovaLvl * 14) * p.damageMult, p, false, 0);
            }
          }
        }
      }
      if (p.empLvl > 0) {
        p.empCd -= dt;
        if (p.empCd <= 0) {
          p.empCd = Math.max(3.8, 7.2 - p.empLvl * 0.5);
          const r = 155 + p.empLvl * 22;
          this.pushEvent({ type: 'emp', x: Math.round(p.x), y: Math.round(p.y), r });
          for (const z of this.zombies) {
            const d = Math.hypot(z.x - p.x, z.y - p.y);
            if (z.hp > 0 && d < r + z.r) {
              const a = Math.atan2(z.y - p.y, z.x - p.x);
              if (!z.isBoss) { z.x += Math.cos(a) * 85; z.y += Math.sin(a) * 85; }
              this.damageZombie(z, (34 + p.empLvl * 16) * p.damageMult, p, false, a);
            }
          }
        }
      }
      if (p.airstrikeLvl > 0) {
        p.airstrikeCd -= dt;
        if (p.airstrikeCd <= 0 && this.zombies.length > 0) {
          p.airstrikeCd = Math.max(5.2, 9.5 - p.airstrikeLvl * 0.6);
          const count = Math.min(6, 3 + p.airstrikeLvl);
          for (let k = 0; k < count; k++) {
            const rz = this.zombies[Math.floor(Math.random() * this.zombies.length)];
            if (rz) {
              this.airstrikes.push({
                id: this.nextEntityId++, owner: p,
                x: rz.x + (Math.random() - 0.5) * 60, y: rz.y + (Math.random() - 0.5) * 60,
                r: 82, dmg: (125 + p.airstrikeLvl * 42) * p.damageMult, fuse: 0.9 + k * 0.18
              });
            }
          }
        }
      }
    }

    // Drones & Turrets
    for (const dr of this.drones) {
      const owner = this.players.find(p => p.id === dr.ownerId); if (!owner || owner.downed) continue;
      dr.orbitAngle += dt * 2.2;
      dr.x += (owner.x + Math.cos(dr.orbitAngle) * 74 - dr.x) * Math.min(1, dt * 6);
      dr.y += (owner.y + Math.sin(dr.orbitAngle) * 74 - dr.y) * Math.min(1, dt * 6);
      dr.fireCd -= dt;
      if (dr.fireCd <= 0) {
        const tgt = this.findBestTarget(dr, 380);
        if (tgt) {
          dr.fireCd = Math.max(0.2, 0.38 - owner.droneLvl * 0.03);
          const a = Math.atan2(tgt.y - dr.y, tgt.x - dr.x);
          this.bullets.push({
            owner, x: dr.x, y: dr.y, angle: a, vx: Math.cos(a) * 820, vy: Math.sin(a) * 820,
            dmg: (18 + owner.droneLvl * 5) * owner.damageMult, isCrit: false, pierceLeft: 0, hitSet: new Set(), color: '#38bdf8', life: 0.55
          });
        }
      }
    }
    for (const t of this.turrets) {
      const owner = this.players.find(p => p.id === t.ownerId);
      t.muzzleFlash = Math.max(0, t.muzzleFlash - dt); t.fireCd -= dt;
      if (t.fireCd <= 0) {
        const best = this.findBestTarget(t, 380);
        if (best) {
          t.fireCd = 1 / t.fireRate; t.angle = Math.atan2(best.y - t.y, best.x - t.x); t.muzzleFlash = 0.06;
          this.bullets.push({
            owner, x: t.x + Math.cos(t.angle) * 16, y: t.y + Math.sin(t.angle) * 16, angle: t.angle,
            vx: Math.cos(t.angle) * 760, vy: Math.sin(t.angle) * 760,
            dmg: t.damage, isCrit: false, pierceLeft: 0, hitSet: new Set(), color: '#fde047', life: 0.75
          });
        }
      }
    }

    // Mines, Airstrikes, FireZones
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i]; m.life -= dt;
      if (m.life <= 0) { this.mines.splice(i, 1); continue; }
      if (this.zombies.some(z => z.hp > 0 && !z.flying && Math.hypot(z.x - m.x, z.y - m.y) < z.r + 22)) {
        this.explodeAt(m.x, m.y, m.blastR, m.dmg, m.owner, '#ef4444');
        this.mines.splice(i, 1);
      }
    }
    for (let i = this.airstrikes.length - 1; i >= 0; i--) {
      const as = this.airstrikes[i]; as.fuse -= dt;
      if (as.fuse <= 0) { this.explodeAt(as.x, as.y, as.r, as.dmg, as.owner, '#fb923c'); this.airstrikes.splice(i, 1); }
    }
    for (let i = this.fireZones.length - 1; i >= 0; i--) {
      const fz = this.fireZones[i]; fz.life -= dt;
      if (fz.life <= 0) { this.fireZones.splice(i, 1); continue; }
      for (const z of this.zombies) {
        if (z.hp > 0 && Math.hypot(z.x - fz.x, z.y - fz.y) < fz.r + z.r) {
          z.burnTimer = Math.max(z.burnTimer, 1.5); z.burnOwner = fz.owner;
          this.damageZombie(z, fz.dps * dt, fz.owner, false, 0);
        }
      }
    }

    // Bullets (cap active count to prevent late-wave CPU/bandwidth spikes)
    if (this.bullets.length > 130) this.bullets.splice(0, this.bullets.length - 130);
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (b.life <= 0 || b.x < 0 || b.x > WORLD_W || b.y < 0 || b.y > WORLD_H) { this.bullets.splice(i, 1); continue; }
      if (!b.burn && pointHitsObstacle(b.x, b.y)) {
        if (b.explosive) this.explodeAt(b.x, b.y, b.explosive, b.dmg, b.owner);
        this.bullets.splice(i, 1); continue;
      }
      let destroyed = false;
      const bPad = b.burn ? 12 : 6;
      for (const z of this.zombies) {
        if (z.hp <= 0 || b.hitSet.has(z)) continue;
        const dx = z.x - b.x, dy = z.y - b.y, rr = z.r + bPad;
        if (dx * dx + dy * dy < rr * rr) {
          b.hitSet.add(z);
          if (b.explosive) { this.explodeAt(b.x, b.y, b.explosive, b.dmg, b.owner); destroyed = true; break; }
          if (b.burn) { z.burnTimer = 2.6; z.burnOwner = b.owner; }
          if (b.freeze) { z.slowTimer = 2.8; }
          if (b.knockback && !z.isBoss) { z.x += Math.cos(b.angle) * b.knockback * 0.25; z.y += Math.sin(b.angle) * b.knockback * 0.25; }
          this.damageZombie(z, b.dmg, b.owner, b.isCrit, b.angle);
          if (b.pierceLeft > 0) b.pierceLeft -= 1; else { destroyed = true; break; }
        }
      }
      if (destroyed) this.bullets.splice(i, 1);
    }

    // Enemy Bullets
    for (let i = this.enemyBullets.length - 1; i >= 0; i--) {
      const eb = this.enemyBullets[i];
      eb.x += eb.vx * dt; eb.y += eb.vy * dt; eb.life -= dt;
      if (eb.life <= 0 || pointHitsObstacle(eb.x, eb.y)) {
        if (eb.acid && this.acidPools.length < 20) this.acidPools.push({ x: eb.x, y: eb.y, r: 28, life: 4.5, maxLife: 4.5 });
        this.enemyBullets.splice(i, 1); continue;
      }
      for (const p of this.players) {
        if (!p.downed && Math.hypot(p.x - eb.x, p.y - eb.y) < p.radius + eb.r) {
          this.damagePlayer(p, eb.dmg);
          if (eb.acid && this.acidPools.length < 20) this.acidPools.push({ x: eb.x, y: eb.y, r: 28, life: 4.5, maxLife: 4.5 });
          this.enemyBullets.splice(i, 1); break;
        }
      }
    }

    // Monsters & Bosses AI
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      if (z.hp <= 0) { this.zombies.splice(i, 1); continue; }
      if (z.hitFlash > 0) z.hitFlash -= dt;
      if (z.slowTimer > 0) z.slowTimer -= dt;
      if (z.burnTimer > 0) {
        z.burnTimer -= dt; z.hp -= 18 * dt;
        if (z.hp <= 0) { this.killZombie(z, z.burnOwner); this.zombies.splice(i, 1); continue; }
      }

      let target = null, bestD = Infinity;
      for (const p of this.players) { if (p.downed) continue; const d = Math.hypot(p.x - z.x, p.y - z.y); if (d < bestD) { bestD = d; target = p; } }
      if (!target) continue;

      const a = Math.atan2(target.y - z.y, target.x - z.x);
      z.angle = a;
      const spdMult = z.slowTimer > 0 ? 0.45 : 1.0;
      z.walkPhase += dt * (z.speed / 12) * spdMult;

      if (z.isBoss) {
        if (z.leapState) {
          z.leapState.t += dt / 0.7;
          z.x = z.leapState.sx + (z.leapState.ex - z.leapState.sx) * Math.min(1, z.leapState.t);
          z.y = z.leapState.sy + (z.leapState.ey - z.leapState.sy) * Math.min(1, z.leapState.t);
          if (z.leapState.t >= 1) {
            this.pushEvent({ type: 'boom', x: Math.round(z.x), y: Math.round(z.y), r: 140, color: '#dc2626' });
            for (const p of this.players) if (!p.downed && Math.hypot(p.x - z.x, p.y - z.y) < 140) this.damagePlayer(p, 26);
            z.leapState = null;
          }
          continue;
        }
        z.abilityCd -= dt;
        if (z.abilityCd <= 0) {
          z.abilityCd = 4.0;
          const r = Math.random();
          if (r < 0.35) {
            z.leapState = { sx: z.x, sy: z.y, ex: target.x, ey: target.y, t: 0 };
          } else if (r < 0.72) {
            const cnt = z.style === 'inferno' ? 14 : 10;
            for (let k = 0; k < cnt; k++) {
              const ba = (k / cnt) * Math.PI * 2;
              this.enemyBullets.push({ x: z.x, y: z.y, vx: Math.cos(ba) * 255, vy: Math.sin(ba) * 255, r: 7, dmg: 14, color: z.style === 'queen' ? '#84cc16' : '#f97316', acid: z.style === 'queen', life: 2.1 });
            }
          } else {
            const sk = z.style === 'queen' ? 'hound' : (z.style === 'volt' ? 'phantom' : (z.style === 'inferno' ? 'pyro' : 'runner'));
            for (let k = 0; k < 4; k++) this.spawnMonster(sk, { x: z.x + (Math.random() - 0.5) * 90, y: z.y + (Math.random() - 0.5) * 90 });
          }
        }
      }

      if (z.dashState) {
        z.dashState.t -= dt; z.x += z.dashState.vx * dt; z.y += z.dashState.vy * dt;
        if (z.dashState.t <= 0) z.dashState = null;
      } else if ((z.leaper || z.charger) && bestD < 280 && bestD > 85) {
        z.specialCd -= dt;
        if (z.specialCd <= 0) {
          z.specialCd = z.charger ? 4.2 : 3.2;
          const ds = z.charger ? 360 : 330;
          z.dashState = { vx: Math.cos(a) * ds, vy: Math.sin(a) * ds, t: 0.45 };
        }
        z.x += Math.cos(a) * z.speed * spdMult * dt; z.y += Math.sin(a) * z.speed * spdMult * dt;
      } else if (z.summoner) {
        z.specialCd -= dt;
        if (z.specialCd <= 0 && this.zombies.length < maxZombies + 8) {
          z.specialCd = 5.5;
          this.spawnMonster('hound', { x: z.x + (Math.random() - 0.5) * 50, y: z.y + (Math.random() - 0.5) * 50 });
          this.spawnMonster('walker', { x: z.x + (Math.random() - 0.5) * 50, y: z.y + (Math.random() - 0.5) * 50 });
        }
        if (bestD > 250) { z.x += Math.cos(a) * z.speed * spdMult * dt; z.y += Math.sin(a) * z.speed * spdMult * dt; }
      } else if (z.ranged && bestD < 340) {
        z.shootCd -= dt;
        if (z.shootCd <= 0) {
          z.shootCd = 2.4;
          this.enemyBullets.push({ x: z.x, y: z.y, vx: Math.cos(a) * 265, vy: Math.sin(a) * 265, r: 6, dmg: 11, color: '#84cc16', acid: true, life: 1.8 });
        }
        if (bestD > 190) { z.x += Math.cos(a) * z.speed * 0.5 * spdMult * dt; z.y += Math.sin(a) * z.speed * 0.5 * spdMult * dt; }
      } else {
        z.x += Math.cos(a) * z.speed * spdMult * dt; z.y += Math.sin(a) * z.speed * spdMult * dt;
      }

      if (!z.flying) resolveCircleObstacles(z, z.r);
      if (bestD < z.r + target.radius) {
        this.damagePlayer(target, (z.dmg || z.damage || 12) * dt * 2.2);
        z.x -= Math.cos(a) * 24 * dt; z.y -= Math.sin(a) * 24 * dt;
      }
    }

    // XP Gems (merge excess gems so payload stays compact)
    while (this.gems.length > 140) {
      const removed = this.gems.shift();
      if (this.gems.length > 0 && removed) this.gems[this.gems.length - 1].val += removed.val;
    }
    for (let i = this.gems.length - 1; i >= 0; i--) {
      const g = this.gems[i]; g.life -= dt; if (g.life <= 0) { this.gems.splice(i, 1); continue; }
      let puller = null, bestDSq = Infinity;
      for (const p of this.players) {
        if (p.downed) continue;
        const dx = p.x - g.x, dy = p.y - g.y;
        const dSq = dx * dx + dy * dy;
        const mSq = p.magnet * p.magnet;
        if (dSq < mSq && dSq < bestDSq) { bestDSq = dSq; puller = p; }
      }
      if (puller) {
        const bestD = Math.sqrt(bestDSq);
        const a = Math.atan2(puller.y - g.y, puller.x - g.x);
        const spd = 400 + (1 - bestD / puller.magnet) * 300;
        g.x += Math.cos(a) * spd * dt; g.y += Math.sin(a) * spd * dt;
        if (bestD < puller.radius + 10) {
          this.pushEvent({ type: 'sfx', kind: 'gem', playerId: puller.id });
          this.grantXp(puller, g.val);
          this.gems.splice(i, 1);
        }
      }
    }

    for (let i = this.acidPools.length - 1; i >= 0; i--) { this.acidPools[i].life -= dt; if (this.acidPools[i].life <= 0) this.acidPools.splice(i, 1); }
  }

  buildFrame() {
    const offers = {};
    for (const p of this.players) {
      if (p.activeOffer) {
        offers[p.id] = {
          cards: p.activeOffer.cards,
          timeLeft: Number(p.activeOffer.timeLeft.toFixed(2)),
          maxTime: p.activeOffer.maxTime,
          queueLen: p.upgradeQueue.length
        };
      }
    }

    const events = this.pendingEvents;
    this.pendingEvents = [];

    return {
      roomId: this.roomId,
      gameId: this.gameId,
      elapsed: Number(this.elapsed.toFixed(1)),
      wave: this.wave,
      totalKills: this.totalKills,
      boss: (this.bossActive && this.bossActive.hp > 0) ? {
        nameAr: this.bossActive.nameAr, nameEn: this.bossActive.nameEn,
        hp: Math.ceil(this.bossActive.hp), maxHp: this.bossActive.maxHp
      } : null,
      players: this.players.map(p => ({
        id: p.id, username: p.username, isBot: p.isBot,
        uCol: p.uniformCol, hCol: p.helmetCol, aCol: p.accentCol,
        x: Math.round(p.x), y: Math.round(p.y), spd: Math.round(p.speed),
        a: Number(p.aimAngle.toFixed(2)), wp: Number(p.walkPhase.toFixed(1)),
        rec: Number(p.recoil.toFixed(1)), mf: p.muzzleFlash > 0 ? 1 : 0,
        hp: Math.ceil(p.hp), maxHp: p.maxHp,
        dn: p.downed ? 1 : 0, rv: Number(p.reviveProgress.toFixed(2)),
        lvl: p.level, xp: Math.floor(p.xp), xpn: p.xpToNext,
        k: p.kills, gm: p.gemsCollected,
        sh: (p.shieldLvl > 0 && p.shieldReady) ? 1 : 0,
        bl: p.blades, ba: Number(p.bladeAngle.toFixed(2)),
        lt: p.lockedTargetId,
        weps: p.weapons.map(w => ({ id: w.id, u: w.upgrades })),
        sks: p.skills
      })),
      zombies: this.zombies.map(z => {
        const obj = {
          id: z.id, k: z.kind, x: Math.round(z.x), y: Math.round(z.y),
          a: Number(z.angle.toFixed(2)), wp: Number(z.walkPhase.toFixed(1)),
          hp: Math.ceil(z.hp), mhp: Math.ceil(z.maxHp)
        };
        if (z.hitFlash > 0) obj.hf = 1;
        if (z.slowTimer > 0) obj.sl = 1;
        if (z.isBoss) {
          obj.bs = 1; obj.r = z.r; obj.sk = z.skin; obj.sh = z.shirt; obj.ey = z.eye;
          if (z.leapState) { obj.lx = Math.round(z.leapState.ex); obj.ly = Math.round(z.leapState.ey); }
        }
        return obj;
      }),
      bullets: this.bullets.map(b => {
        const obj = { x: Math.round(b.x), y: Math.round(b.y), vx: Math.round(b.vx), vy: Math.round(b.vy), a: Number(b.angle.toFixed(2)), c: b.color };
        if (b.burn) obj.bn = 1;
        if (b.explosive) obj.ex = 1;
        if (b.isCrit) obj.cr = 1;
        return obj;
      }),
      eBullets: this.enemyBullets.map(eb => ({ x: Math.round(eb.x), y: Math.round(eb.y), vx: Math.round(eb.vx), vy: Math.round(eb.vy), r: eb.r, c: eb.color })),
      gems: this.gems.map(g => ({ x: Math.round(g.x), y: Math.round(g.y), r: g.r, c: g.color })),
      turrets: this.turrets.map(t => ({ x: Math.round(t.x), y: Math.round(t.y), a: Number(t.angle.toFixed(2)), c: t.color, mf: t.muzzleFlash > 0 ? 1 : 0 })),
      drones: this.drones.map(d => ({ x: Math.round(d.x), y: Math.round(d.y), c: d.color })),
      mines: this.mines.map(m => ({ x: Math.round(m.x), y: Math.round(m.y) })),
      fireZones: this.fireZones.map(f => ({ x: Math.round(f.x), y: Math.round(f.y), r: Math.round(f.r), lf: Number((f.life / f.maxLife).toFixed(2)) })),
      airstrikes: this.airstrikes.map(a => ({ x: Math.round(a.x), y: Math.round(a.y), r: a.r, f: Number(a.fuse.toFixed(2)) })),
      acidPools: this.acidPools.map(a => ({ x: Math.round(a.x), y: Math.round(a.y), r: a.r, lf: Number((a.life / a.maxLife).toFixed(2)) })),
      offers,
      events
    };
  }

  emitFrame() {
    if (typeof this.room?.onZombieFrame === 'function') {
      this.room.onZombieFrame(this.room, this.buildFrame());
    }
  }

  endMatch(reason = 'SQUAD_WIPED') {
    if (this.status === GAME_STATUS.MATCH_END) return;
    this.clearPhaseTimer();
    this.status = GAME_STATUS.MATCH_END;
    this.endedAt = Date.now();
    this.finishedAt = this.endedAt;
    this.reason = reason;
    this.finishReason = reason;

    const rankings = this.getFinalRankings();
    this.finalRankings = rankings;
    this.winner = rankings[0]?.username || '';
    this.winnerId = rankings[0]?.id || null;
    this.loser = rankings.length > 1 ? rankings[rankings.length - 1]?.username : null;
    this.loserId = rankings.length > 1 ? rankings[rankings.length - 1]?.id : null;
    this.draw = false;

    if (typeof this.room?.onMatchFinished === 'function') {
      this.room.onMatchFinished(this.room);
    }
  }

  handlePlayerLeft(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (p) {
      p.connected = false;
      p.downed = true;
    }
    if (this.status === GAME_STATUS.PLAYING && this.players.every(m => m.downed || !m.connected || m.isBot)) {
      const anyAliveHuman = this.players.some(m => !m.isBot && m.connected && !m.downed);
      if (!anyAliveHuman) this.endMatch('PLAYERS_LEFT');
    }
  }

  getFinalRankings() {
    // Ranked strictly by MOST KILLS (1st = 10 pts, 2nd = 7 pts, 3rd = 5 pts, 4th = 3 pts)
    const sorted = [...this.players].sort((a, b) => (b.kills - a.kills) || (b.level - a.level) || (b.gemsCollected - a.gemsCollected));
    return sorted.map((p, idx) => ({
      id: p.id,
      username: p.username,
      rank: idx + 1,
      score: p.kills, // Display kill count as main game score on Game Over Podium!
      kills: p.kills,
      level: p.level,
      gemsCollected: p.gemsCollected
    }));
  }

  getStateForPlayer(playerId) {
    return {
      gameId: this.gameId,
      gameType: this.gameType,
      status: this.status,
      version: this.version,
      rules: this.rules,
      myPlayerId: playerId,
      isSpectator: false,
      wave: this.wave,
      elapsed: Number(this.elapsed.toFixed(1)),
      totalKills: this.totalKills,
      players: this.players.map(p => ({ id: p.id, username: p.username, avatar: p.avatar, kills: p.kills, level: p.level, isBot: p.isBot })),
      winner: this.winner,
      winnerId: this.winnerId,
      loser: this.loser,
      loserId: this.loserId,
      draw: this.draw,
      reason: this.reason,
      finishReason: this.finishReason,
      scores: { ...this.scores },
      finalRankings: this.finalRankings,
      awardedPoints: this.awardedPoints,
      initialFrame: this.status === GAME_STATUS.PLAYING ? this.buildFrame() : null
    };
  }

  getPublicState() {
    return {
      ...this.getStateForPlayer(null),
      isSpectator: true
    };
  }
}

export default ZombieGame;
