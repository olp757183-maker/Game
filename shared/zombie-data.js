/**
 * Dead Zone: Realistic 2D Co-op Zombie Survival — Shared Game Data
 * Weapons (10), Skills (21), Team Supplies (2), Monsters (12), Bosses (4),
 * Urban Arena Map, and Balanced Progression Limits.
 */

export const WORLD_W = 2400;
export const WORLD_H = 1800;

export const MAX_WEAPONS = 4;
export const MAX_WEAPON_UPGRADES = 5;
export const MAX_SKILLS = 7;
export const MAX_SKILL_UPGRADES = 7;

export function calcXpToNext(level) {
  return Math.round(40 * Math.pow(1.28, level - 1) + (level - 1) * 25);
}

export const WEAPONS = {
  m4a1: {
    id: 'm4a1', icon: '🔫', nameAr: 'بندقية M4A1', nameEn: 'M4A1 Carbine',
    descAr: 'بندقية هجومية متوازنة وسريعة', descEn: 'Balanced tactical assault rifle',
    damage: 25, fireRate: 4.2, pellets: 1, spread: 0.04, speed: 840, pierce: 0, range: 520, color: '#fed7aa'
  },
  shotgun: {
    id: 'shotgun', icon: '💥', nameAr: 'شوتجن Benelli M4', nameEn: 'Benelli M4 Shotgun',
    descAr: '6 شظايا قوية بدفع خلفي مرعب', descEn: '6-pellet cone blast with knockback',
    damage: 17, fireRate: 1.45, pellets: 6, spread: 0.34, speed: 740, pierce: 0, knockback: 95, range: 310, color: '#fdba74'
  },
  sniper: {
    id: 'sniper', icon: '🎯', nameAr: 'قناصة باريت .50', nameEn: 'Barrett .50 Sniper',
    descAr: 'ضرر فتاك تخترق 4 وحوش بطلقة واحدة', descEn: 'Massive damage piercing 4 enemies',
    damage: 98, fireRate: 1.05, pellets: 1, spread: 0.01, speed: 1250, pierce: 4, critBonus: 0.3, range: 760, color: '#fef08a'
  },
  flamethrower: {
    id: 'flamethrower', icon: '🔥', nameAr: 'قاذف اللهب', nameEn: 'Flamethrower',
    descAr: 'سيل نار مستمر يحرق الحشود بضرر متواصل', descEn: 'Continuous fire cone inflicting burn DoT',
    damage: 11, fireRate: 12.0, pellets: 2, spread: 0.28, speed: 420, pierce: 2, burn: true, range: 230, color: '#fb923c'
  },
  minigun: {
    id: 'minigun', icon: '🌀', nameAr: 'رشاش M134 ثقيل', nameEn: 'M134 Minigun',
    descAr: 'معدل إطلاق جنوني يمزق الزومبي', descEn: 'Extreme fire rate shredding hordes',
    damage: 14, fireRate: 10.5, pellets: 1, spread: 0.14, speed: 880, pierce: 0, range: 500, color: '#fde047'
  },
  rpg: {
    id: 'rpg', icon: '🚀', nameAr: 'قاذف صواريخ RPG-7', nameEn: 'RPG-7 Launcher',
    descAr: 'صواريخ متفجرة تنسف مجموعات كاملة', descEn: 'Explosive rockets blasting huge groups',
    damage: 115, fireRate: 0.85, pellets: 1, spread: 0.02, speed: 560, pierce: 0, explosive: 105, range: 600, color: '#f97316'
  },
  railgun: {
    id: 'railgun', icon: '⚡', nameAr: 'بندقية ريلجن', nameEn: 'Railgun',
    descAr: 'شعاع كهرومغناطيسي يخترق كل شيء أمامه', descEn: 'Hyper-velocity beam piercing entire lines',
    damage: 85, fireRate: 1.35, pellets: 1, spread: 0, speed: 1500, pierce: 8, rail: true, range: 720, color: '#38bdf8'
  },
  crossbow: {
    id: 'crossbow', icon: '🏹', nameAr: 'قوس متفجر', nameEn: 'Explosive Crossbow',
    descAr: 'أسهم دقيقة تنفجر فور الاصطدام', descEn: 'Precision bolts detonating on impact',
    damage: 62, fireRate: 1.8, pellets: 1, spread: 0.02, speed: 820, pierce: 0, explosive: 68, range: 560, color: '#a78bfa'
  },
  dual_p90: {
    id: 'dual_p90', icon: '🔫', nameAr: 'رشاش P90 مزدوج', nameEn: 'Dual P90 SMG',
    descAr: 'طلقتان متوازيتان سريعتان مع خفة حركة', descEn: 'Twin high-speed bullet streams',
    damage: 15, fireRate: 7.0, pellets: 2, spread: 0.08, speed: 860, pierce: 0, range: 440, color: '#fcd34d'
  },
  cryo: {
    id: 'cryo', icon: '❄️', nameAr: 'مدفع نيتروجين', nameEn: 'Cryo Cannon',
    descAr: 'يجمّد ويبطئ الوحوش بنسبة 55% مع ضرر صقيع', descEn: 'Slows & chills monsters by 55%',
    damage: 22, fireRate: 4.5, pellets: 2, spread: 0.18, speed: 680, pierce: 1, freeze: true, range: 430, color: '#7dd3fc'
  }
};

export const WEAPON_LIST = Object.values(WEAPONS);

export const SKILL_DEFS = [
  { id: 'fire_rate', catAr: 'مهارة هجومية', catEn: 'Offense', icon: '🔥', nameAr: 'سرعة الإطلاق', nameEn: 'Fire Rate', descAr: 'تزيد سرعة إطلاق جميع أسلحتك +14%', descEn: '+14% fire rate for all weapons', rarity: 'common' },
  { id: 'multishot', catAr: 'مهارة هجومية', catEn: 'Offense', icon: '🔱', nameAr: 'الطلقة المتفرقة', nameEn: 'Multishot', descAr: 'كل ترقيتين +1 طلقة متفرقة و+10% ضرر', descEn: '+1 projectile every 2 levels & +10% dmg', rarity: 'rare' },
  { id: 'pierce', catAr: 'مهارة هجومية', catEn: 'Offense', icon: '🗡️', nameAr: 'الرصاص الخارق', nameEn: 'Piercing Rounds', descAr: 'يخترق كل رصاص عدواً إضافياً +1', descEn: '+1 enemy penetration per shot', rarity: 'rare' },
  { id: 'crit', catAr: 'مهارة هجومية', catEn: 'Offense', icon: '📡', nameAr: 'ليزر الاستهداف', nameEn: 'Laser Sight', descAr: '+10% فرصة ضربة حرجة و+20% ضرر حرج', descEn: '+10% crit chance & +20% crit dmg', rarity: 'common' },
  { id: 'damage', catAr: 'مهارة هجومية', catEn: 'Offense', icon: '🔫', nameAr: 'العيار الثقيل', nameEn: 'Heavy Caliber', descAr: 'قوة نارية +18% لجميع أسلحتك ومهاراتك', descEn: '+18% damage across all weapons & skills', rarity: 'common' },
  { id: 'vampiric', catAr: 'مهارة علاجية', catEn: 'Sustain', icon: '🩸', nameAr: 'ذخيرة مصاص الدماء', nameEn: 'Vampiric Rounds', descAr: 'تستعيد +2 صحة مقابل كل 4 قتلى', descEn: 'Heal +2 HP every 4 kills', rarity: 'rare' },

  { id: 'max_hp', catAr: 'مهارة دفاعية', catEn: 'Defense', icon: '❤️', nameAr: 'السترة المضادة', nameEn: 'Kevlar Vest', descAr: 'زيادة الحد الأقصى للصحة +35 وإسعاف فوري', descEn: '+35 Max HP and instant heal', rarity: 'common' },
  { id: 'regen', catAr: 'مهارة دفاعية', catEn: 'Defense', icon: '💉', nameAr: 'الأدرينالين', nameEn: 'Adrenaline', descAr: 'استعادة صحة تلقائية +2.5/ث لكل مستوى', descEn: '+2.5 HP/sec continuous regen', rarity: 'common' },
  { id: 'speed', catAr: 'مهارة حركة', catEn: 'Mobility', icon: '🥾', nameAr: 'الرشاقة القتالية', nameEn: 'Combat Agility', descAr: 'سرعة جري أعلى +10% لمراوغة الحشود', descEn: '+10% movement speed', rarity: 'common' },
  { id: 'shield', catAr: 'مهارة دفاعية', catEn: 'Defense', icon: '🛡️', nameAr: 'الدرع التكتيكي', nameEn: 'Tactical Shield', descAr: 'يمتص ضربة كاملة ويقلل وقت الشحن', descEn: 'Absorbs 1 full hit on cooldown', rarity: 'rare' },
  { id: 'magnet', catAr: 'مهارة تجميع', catEn: 'Utility', icon: '🧲', nameAr: 'مغناطيس البيس', nameEn: 'XP Magnet', descAr: 'يوسّع مدى سحب البيس +35% لكل مستوى', descEn: '+35% XP pickup pull radius', rarity: 'common' },

  { id: 'drone', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '🚁', nameAr: 'طائرة درون مقاتلة', nameEn: 'Combat Drone', descAr: 'درون تحلق حولك وتصطاد الوحوش تلقائياً', descEn: 'Autonomous drone hunting nearby threats', rarity: 'rare' },
  { id: 'airstrike', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '✈️', nameAr: 'القصف الجوي', nameEn: 'Airstrike', descAr: 'قصف قنابل ضخمة على تجمعات الوحوش', descEn: 'Carpet-bombs dense zombie clusters', rarity: 'rare' },
  { id: 'mines', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '🧨', nameAr: 'الألغام الأرضية', nameEn: 'Proximity Mines', descAr: 'تزرع ألغاماً ذكية خلفك تنفجر بالوحوش', descEn: 'Drops explosive proximity mines', rarity: 'rare' },
  { id: 'molotov', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '🍾', nameAr: 'قنابل المولوتوف', nameEn: 'Molotov Cocktail', descAr: 'ترمي زجاجات حارقة تترك بحيرات نار', descEn: 'Throws burning napalm fire pools', rarity: 'rare' },
  { id: 'cryo_nova', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '❄️', nameAr: 'نبضة التجميد', nameEn: 'Cryo Nova', descAr: 'موجة صقيع تجمد وتبطئ الوحوش المحيطة', descEn: 'Freezing shockwave slowing nearby foes', rarity: 'rare' },
  { id: 'emp', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '🔋', nameAr: 'نبضة EMP الدافعة', nameEn: 'EMP Blast', descAr: 'تدفع وتصعق الوحوش القريبة بعيداً عنك', descEn: 'Repels & damages surrounding hordes', rarity: 'rare' },
  { id: 'blades', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '⚙️', nameAr: 'المناشير الدوّارة', nameEn: 'Orbiting Blades', descAr: 'شفرات معدنية تدور حولك وتمزق الوحوش', descEn: 'Spinning steel blades slicing foes', rarity: 'rare' },
  { id: 'turret', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '🤖', nameAr: 'برج الرشاش الآلي', nameEn: 'Auto Turret', descAr: 'ينشر ويطوّر أبراج حراسة تطلق تلقائياً', descEn: 'Deploys automated sentry turrets', rarity: 'rare' },
  { id: 'lightning', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '⚡', nameAr: 'صاعق تيسلا', nameEn: 'Tesla Arc', descAr: 'برق متسلسل يقفز بين أقرب الوحوش', descEn: 'Chain lightning zapping closest foes', rarity: 'rare' },
  { id: 'bomb', catAr: 'مهارة تكتيكية', catEn: 'Tactical', icon: '💣', nameAr: 'القنبلة الموقوتة', nameEn: 'Frag Bomb', descAr: 'تفجير دائري قوي حولك يطيح بالحشود', descEn: 'Periodic radial frag explosion', rarity: 'rare' }
];

export const TEAM_SUPPLY_DEFS = [
  { id: 'team_heal', catAr: 'إمداد جماعي نادر', catEn: 'Rare Team Drop', icon: '🚑', nameAr: 'إسعاف جوي للفريق', nameEn: 'Squad Med-Drop', descAr: 'يشفي كامل الفرقة +60% وينعش الجرحى فوراً!', descEn: 'Heals whole squad +60% & revives downed allies!', rarity: 'team', isSupply: true },
  { id: 'team_magnet', catAr: 'إمداد جماعي نادر', catEn: 'Rare Team Drop', icon: '🌟', nameAr: 'تعزيز وخبرة الفرقة', nameEn: 'Squad XP Boost', descAr: 'يزيد مغناطيس البيس +25% والخبرة +15% للفريق!', descEn: '+25% magnet & +15% XP for entire squad!', rarity: 'team', isSupply: true }
];

export const MONSTER_SPECS = {
  walker:  { r: 14, hp: 38,  spd: 76,  dmg: 12, skin: '#78866b', shirt: '#3b3a36', xp: 10, eye: '#ef4444', minWave: 1 },
  runner:  { r: 12, hp: 25,  spd: 142, dmg: 10, skin: '#8f6b64', shirt: '#4c1d1d', xp: 14, eye: '#f97316', minWave: 1 },
  hound:   { r: 10, hp: 22,  spd: 172, dmg: 11, skin: '#4a3728', shirt: '#2b1d14', xp: 15, eye: '#facc15', quad: true, minWave: 1 },
  spitter: { r: 15, hp: 46,  spd: 82,  dmg: 12, skin: '#7d8f4f', shirt: '#2b3a24', xp: 20, eye: '#bef264', ranged: true, minWave: 2 },
  boomer:  { r: 20, hp: 62,  spd: 68,  dmg: 14, skin: '#a16207', shirt: '#422006', xp: 26, eye: '#fde047', explodes: true, minWave: 2 },
  leaper:  { r: 13, hp: 42,  spd: 98,  dmg: 15, skin: '#581c87', shirt: '#2e1065', xp: 22, eye: '#e879f9', leaper: true, minWave: 2 },
  brute:   { r: 23, hp: 160, spd: 55,  dmg: 22, skin: '#646e5e', shirt: '#1e293b', xp: 36, eye: '#ef4444', armored: true, minWave: 3 },
  phantom: { r: 13, hp: 48,  spd: 126, dmg: 16, skin: '#94a3b8', shirt: '#1e293b', xp: 26, eye: '#38bdf8', stealth: true, minWave: 3 },
  bat:     { r: 11, hp: 24,  spd: 150, dmg: 9,  skin: '#3f3f46', shirt: '#18181b', xp: 16, eye: '#f43f5e', flying: true, minWave: 3 },
  pyro:    { r: 15, hp: 72,  spd: 115, dmg: 16, skin: '#7c2d12', shirt: '#431407', xp: 28, eye: '#fde047', burning: true, minWave: 4 },
  necro:   { r: 17, hp: 110, spd: 64,  dmg: 12, skin: '#6b21a8', shirt: '#1e1b4b', xp: 40, eye: '#c084fc', summoner: true, minWave: 4 },
  charger: { r: 20, hp: 135, spd: 86,  dmg: 22, skin: '#0e7490', shirt: '#164e63', xp: 34, eye: '#bae6fd', charger: true, minWave: 4 }
};

export const BOSS_ROSTER = [
  { id: 'butcher', nameAr: '👹 الجزار المدرّع',    nameEn: 'Armored Butcher', skin: '#5c2d2d', shirt: '#18181b', eye: '#facc15', style: 'butcher' },
  { id: 'queen',   nameAr: '☣️ ملكة الطاعون السام', nameEn: 'Plague Queen',    skin: '#4d7c0f', shirt: '#1a2e05', eye: '#bef264', style: 'queen' },
  { id: 'volt',    nameAr: '⚡ المتحوّر الصاعق',    nameEn: 'Volt Titan',      skin: '#1e3a8a', shirt: '#0f172a', eye: '#38bdf8', style: 'volt' },
  { id: 'inferno', nameAr: '🔥 سيد الجحيم الناري',  nameEn: 'Inferno Overlord', skin: '#9a3412', shirt: '#270a05', eye: '#fef08a', style: 'inferno' }
];

export const URBAN_OBSTACLES = [
  { type: 'car', x: 640, y: 740, w: 126, h: 62, color: '#475569', burned: false },
  { type: 'car', x: 1620, y: 980, w: 126, h: 62, color: '#7f1d1d', burned: true },
  { type: 'car', x: 1030, y: 310, w: 62, h: 126, color: '#3f4e3d', burned: false },
  { type: 'car', x: 1320, y: 1360, w: 62, h: 126, color: '#334155', burned: true },
  { type: 'barrier', x: 960, y: 790, w: 92, h: 24 },
  { type: 'barrier', x: 1350, y: 990, w: 92, h: 24 },
  { type: 'barrier', x: 1390, y: 760, w: 24, h: 90 },
  { type: 'barrier', x: 980, y: 960, w: 24, h: 90 },
  { type: 'crate', x: 420, y: 360, w: 130, h: 64, color: '#5c4033' },
  { type: 'crate', x: 1840, y: 360, w: 130, h: 64, color: '#364958' },
  { type: 'crate', x: 430, y: 1380, w: 130, h: 64, color: '#3d4c3b' },
  { type: 'crate', x: 1820, y: 1380, w: 130, h: 64, color: '#5c3d3d' }
];

export const URBAN_LAMPS = [
  { x: 890, y: 630, r: 245 },
  { x: 1510, y: 630, r: 245 },
  { x: 890, y: 1170, r: 245 },
  { x: 1510, y: 1170, r: 245 },
  { x: 1680, y: 1010, r: 165, fire: true },
  { x: 1350, y: 1420, r: 160, fire: true }
];

export const SQUAD_PALETTES = [
  { uniformCol: '#3d4f3a', helmetCol: '#273325', accentCol: '#38bdf8' },
  { uniformCol: '#3b4252', helmetCol: '#242933', accentCol: '#a78bfa' },
  { uniformCol: '#374c45', helmetCol: '#1f302a', accentCol: '#34d399' },
  { uniformCol: '#4d4136', helmetCol: '#302820', accentCol: '#fb923c' }
];
