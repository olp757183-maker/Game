/**
 * Spyfall / برا السالفة — Curated Categories & Secret Topics Database
 * 5 rich categories × 24 topics = 120 curated Arabic/English topics!
 */

export const SPYFALL_CATEGORIES = {
  places: {
    id: 'places',
    icon: '🗺️',
    nameAr: 'أماكن',
    nameEn: 'Places',
    items: [
      { id: 'airport', ar: 'مطار', en: 'Airport' },
      { id: 'hospital', ar: 'مستشفى', en: 'Hospital' },
      { id: 'pirate_ship', ar: 'سفينة قراصنة', en: 'Pirate Ship' },
      { id: 'school', ar: 'مدرسة', en: 'School' },
      { id: 'restaurant', ar: 'مطعم', en: 'Restaurant' },
      { id: 'space_station', ar: 'محطة فضاء', en: 'Space Station' },
      { id: 'cinema', ar: 'سينما', en: 'Cinema' },
      { id: 'bank', ar: 'بنك', en: 'Bank' },
      { id: 'zoo', ar: 'حديقة حيوان', en: 'Zoo' },
      { id: 'hotel', ar: 'فندق', en: 'Hotel' },
      { id: 'stadium', ar: 'ملعب كرة قدم', en: 'Football Stadium' },
      { id: 'beach', ar: 'شاطئ', en: 'Beach' },
      { id: 'library', ar: 'مكتبة', en: 'Library' },
      { id: 'train', ar: 'قطار', en: 'Train' },
      { id: 'submarine', ar: 'غواصة', en: 'Submarine' },
      { id: 'castle', ar: 'قلعة تاريخية', en: 'Castle' },
      { id: 'market', ar: 'سوق شعبي', en: 'Street Market' },
      { id: 'police_station', ar: 'مركز شرطة', en: 'Police Station' },
      { id: 'museum', ar: 'متحف', en: 'Museum' },
      { id: 'farm', ar: 'مزرعة', en: 'Farm' },
      { id: 'gym', ar: 'صالة رياضية', en: 'Gym' },
      { id: 'circus', ar: 'سيرك', en: 'Circus' },
      { id: 'embassy', ar: 'سفارة', en: 'Embassy' },
      { id: 'amusement_park', ar: 'مدينة ملاهي', en: 'Amusement Park' }
    ]
  },
  food: {
    id: 'food',
    icon: '🍔',
    nameAr: 'أكلات',
    nameEn: 'Food',
    items: [
      { id: 'kabsa', ar: 'كبسة', en: 'Kabsa' },
      { id: 'pizza', ar: 'بيتزا', en: 'Pizza' },
      { id: 'shawarma', ar: 'شاورما', en: 'Shawarma' },
      { id: 'burger', ar: 'برغر', en: 'Burger' },
      { id: 'sushi', ar: 'سوشي', en: 'Sushi' },
      { id: 'mandi', ar: 'مندي', en: 'Mandi' },
      { id: 'molokhia', ar: 'ملوخية', en: 'Molokhia' },
      { id: 'falafel', ar: 'فلافل', en: 'Falafel' },
      { id: 'koshary', ar: 'كشري', en: 'Koshary' },
      { id: 'maqluba', ar: 'مقلوبة', en: 'Maqluba' },
      { id: 'kunafa', ar: 'كنافة', en: 'Kunafa' },
      { id: 'pasta', ar: 'باستا', en: 'Pasta' },
      { id: 'mansaf', ar: 'منسف', en: 'Mansaf' },
      { id: 'samosa', ar: 'سمبوسة', en: 'Samosa' },
      { id: 'bbq', ar: 'مشاوي', en: 'Grilled BBQ' },
      { id: 'tabbouleh', ar: 'تبولة', en: 'Tabbouleh' },
      { id: 'donuts', ar: 'دونات', en: 'Donuts' },
      { id: 'ice_cream', ar: 'آيس كريم', en: 'Ice Cream' },
      { id: 'broasted', ar: 'دجاج بروستد', en: 'Fried Chicken' },
      { id: 'kibbeh', ar: 'كبة', en: 'Kibbeh' },
      { id: 'biryani', ar: 'برياني', en: 'Biryani' },
      { id: 'fries', ar: 'بطاطس مقلية', en: 'French Fries' },
      { id: 'pancake', ar: 'بانكيك', en: 'Pancakes' },
      { id: 'hummus', ar: 'حمص', en: 'Hummus' }
    ]
  },
  animals: {
    id: 'animals',
    icon: '🦁',
    nameAr: 'حيوانات',
    nameEn: 'Animals',
    items: [
      { id: 'lion', ar: 'أسد', en: 'Lion' },
      { id: 'elephant', ar: 'فيل', en: 'Elephant' },
      { id: 'dolphin', ar: 'دولفين', en: 'Dolphin' },
      { id: 'penguin', ar: 'بطريق', en: 'Penguin' },
      { id: 'giraffe', ar: 'زرافة', en: 'Giraffe' },
      { id: 'tiger', ar: 'نمر', en: 'Tiger' },
      { id: 'wolf', ar: 'ذئب', en: 'Wolf' },
      { id: 'falcon', ar: 'صقر', en: 'Falcon' },
      { id: 'camel', ar: 'جمل', en: 'Camel' },
      { id: 'panda', ar: 'باندا', en: 'Panda' },
      { id: 'kangaroo', ar: 'كنغر', en: 'Kangaroo' },
      { id: 'shark', ar: 'قرش', en: 'Shark' },
      { id: 'octopus', ar: 'أخطبوط', en: 'Octopus' },
      { id: 'fox', ar: 'ثعلب', en: 'Fox' },
      { id: 'monkey', ar: 'قرد', en: 'Monkey' },
      { id: 'horse', ar: 'حصان', en: 'Horse' },
      { id: 'owl', ar: 'بومة', en: 'Owl' },
      { id: 'crocodile', ar: 'تمساح', en: 'Crocodile' },
      { id: 'bee', ar: 'نحلة', en: 'Bee' },
      { id: 'turtle', ar: 'سلحفاة', en: 'Turtle' },
      { id: 'cheetah', ar: 'فهد', en: 'Cheetah' },
      { id: 'polar_bear', ar: 'دب قطبي', en: 'Polar Bear' },
      { id: 'peacock', ar: 'طاووس', en: 'Peacock' },
      { id: 'bat', ar: 'خفاش', en: 'Bat' }
    ]
  },
  jobs: {
    id: 'jobs',
    icon: '💼',
    nameAr: 'مهن',
    nameEn: 'Jobs',
    items: [
      { id: 'doctor', ar: 'طبيب', en: 'Doctor' },
      { id: 'pilot', ar: 'طيار', en: 'Pilot' },
      { id: 'astronaut', ar: 'رائد فضاء', en: 'Astronaut' },
      { id: 'chef', ar: 'طباخ', en: 'Chef' },
      { id: 'programmer', ar: 'مبرمج', en: 'Programmer' },
      { id: 'police', ar: 'شرطي', en: 'Police Officer' },
      { id: 'firefighter', ar: 'إطفائي', en: 'Firefighter' },
      { id: 'teacher', ar: 'معلم', en: 'Teacher' },
      { id: 'lawyer', ar: 'محامي', en: 'Lawyer' },
      { id: 'engineer', ar: 'مهندس', en: 'Engineer' },
      { id: 'photographer', ar: 'مصور', en: 'Photographer' },
      { id: 'barber', ar: 'حلاق', en: 'Barber' },
      { id: 'dentist', ar: 'طبيب أسنان', en: 'Dentist' },
      { id: 'farmer', ar: 'مزارع', en: 'Farmer' },
      { id: 'journalist', ar: 'صحفي', en: 'Journalist' },
      { id: 'sailor', ar: 'بحار', en: 'Sailor' },
      { id: 'artist', ar: 'رسام', en: 'Artist' },
      { id: 'taxi_driver', ar: 'سائق تاكسي', en: 'Taxi Driver' },
      { id: 'carpenter', ar: 'نجار', en: 'Carpenter' },
      { id: 'baker', ar: 'خباز', en: 'Baker' },
      { id: 'pharmacist', ar: 'صيدلي', en: 'Pharmacist' },
      { id: 'actor', ar: 'ممثل', en: 'Actor' },
      { id: 'judge', ar: 'قاضي', en: 'Judge' },
      { id: 'coach', ar: 'مدرب رياضي', en: 'Sports Coach' }
    ]
  },
  games: {
    id: 'games',
    icon: '🎮',
    nameAr: 'ألعاب فيديو',
    nameEn: 'Video Games',
    items: [
      { id: 'minecraft', ar: 'ماينكرافت', en: 'Minecraft' },
      { id: 'fortnite', ar: 'فورتنايت', en: 'Fortnite' },
      { id: 'pubg', ar: 'ببجي', en: 'PUBG' },
      { id: 'fifa', ar: 'فيفا', en: 'FIFA / EA FC' },
      { id: 'gta', ar: 'قراند (GTA)', en: 'GTA' },
      { id: 'cod', ar: 'كول أوف ديوتي', en: 'Call of Duty' },
      { id: 'roblox', ar: 'روبلوكس', en: 'Roblox' },
      { id: 'lol', ar: 'ليج أوف ليجندز', en: 'League of Legends' },
      { id: 'valorant', ar: 'فالورانت', en: 'Valorant' },
      { id: 'among_us', ar: 'أمونج أس', en: 'Among Us' },
      { id: 'mario', ar: 'سوبر ماريو', en: 'Super Mario' },
      { id: 'zelda', ar: 'زيلدا', en: 'Zelda' },
      { id: 'rdr', ar: 'ريد ديد', en: 'Red Dead Redemption' },
      { id: 'elden_ring', ar: 'إلدن رينج', en: 'Elden Ring' },
      { id: 'clash_royale', ar: 'كلاش رويال', en: 'Clash Royale' },
      { id: 'overwatch', ar: 'أوفرواتش', en: 'Overwatch' },
      { id: 'rocket_league', ar: 'روكيت ليج', en: 'Rocket League' },
      { id: 'tetris', ar: 'تيتريس', en: 'Tetris' },
      { id: 'pacman', ar: 'باك مان', en: 'Pac-Man' },
      { id: 'sonic', ar: 'سونيك', en: 'Sonic' },
      { id: 'cyberpunk', ar: 'سايبر بانك', en: 'Cyberpunk 2077' },
      { id: 'cs', ar: 'كاونتر سترايك', en: 'Counter-Strike' },
      { id: 'genshin', ar: 'جينشين إمباكت', en: 'Genshin Impact' },
      { id: 'god_of_war', ar: 'إله الحرب (God of War)', en: 'God of War' }
    ]
  }
};

export const SPYFALL_CATEGORY_IDS = Object.keys(SPYFALL_CATEGORIES);

export function pickSpyfallRoundData(requestedCategory = 'places', usedItemIds = new Set()) {
  const catId = (requestedCategory === 'random' || !SPYFALL_CATEGORIES[requestedCategory])
    ? SPYFALL_CATEGORY_IDS[Math.floor(Math.random() * SPYFALL_CATEGORY_IDS.length)]
    : requestedCategory;

  const cat = SPYFALL_CATEGORIES[catId];
  const unused = cat.items.filter(it => !usedItemIds.has(`${catId}:${it.id}`));
  const pool = unused.length > 0 ? unused : cat.items;
  const chosen = pool[Math.floor(Math.random() * pool.length)];

  return {
    category: {
      id: cat.id,
      icon: cat.icon,
      nameAr: cat.nameAr,
      nameEn: cat.nameEn
    },
    secretItem: chosen,
    possibleItems: cat.items
  };
}

export default SPYFALL_CATEGORIES;
