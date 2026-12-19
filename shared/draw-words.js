/**
 * Draw & Guess (رسم وتخمين) Word Bank — 230+ Curated Drawable Words
 * Includes Arabic normalization and Levenshtein distance for "close guess" hints.
 */

export const DRAW_WORDS = [
  // 1. فواكه وخضار وأطعمة (Food & Fruits) — 35
  'تفاحة', 'موزة', 'برتقالة', 'بطيخ', 'عنب', 'فراولة', 'أناناس', 'ليمون', 'كرز', 'مانجو',
  'رمان', 'خيار', 'جزر', 'طماطم', 'بطاطس', 'بصل', 'ثوم', 'ذرة', 'فطر', 'فلفل',
  'بيتزا', 'برجر', 'بطاطا مقلية', 'كيك', 'آيس كريم', 'دونات', 'شوكولاتة', 'خبز', 'جبن', 'بيضة',
  'سمك مشوي', 'شوربة', 'مكرونة', 'ساندويتش', 'فنجان قهوة',

  // 2. حيوانات وطيور وبحريات (Animals) — 40
  'أسد', 'نمر', 'فيل', 'زرافة', 'قرد', 'دب', 'ذئب', 'ثعلب', 'أرنب', 'قطة',
  'كلب', 'حصان', 'جمل', 'بقرة', 'خروف', 'ماعز', 'دجاجة', 'بطة', 'بومة', 'نسر',
  'حمامة', 'ببغاء', 'طاووس', 'بطريق', 'فلامنجو', 'تمساح', 'ثعبان', 'سلحفاة', 'ضفدع', 'سمكة',
  'قرش', 'حوت', 'دولفين', 'أخطبوط', 'سلطعون', 'فراشة', 'نحلة', 'عنكبوت', 'نملة', 'قنفذ',

  // 3. مواصلات ومركبات (Transport) — 22
  'سيارة', 'حافلة', 'شاحنة', 'قطار', 'طائرة', 'هليكوبتر', 'صاروخ', 'سفينة', 'قارب', 'غواصة',
  'دراجة هوائية', 'دراجة نارية', 'سيارة إسعاف', 'سيارة إطفاء', 'سيارة شرطة', 'تاكسي', 'منطاد', 'تلفريك', 'جرار', 'يخت',
  'مركبة فضائية', 'سكوتر',

  // 4. الطبيعة والطقس والفضاء (Nature & Space) — 28
  'شمس', 'قمر', 'نجمة', 'سحابة', 'مطر', 'قوس قزح', 'برق', 'ثلج', 'رجل ثلج', 'إعصار',
  'بركان', 'جبل', 'شلال', 'نهر', 'بحر', 'جزيرة', 'صحراء', 'نخلة', 'شجرة', 'وردة',
  'زهرة دوار الشمس', 'صبار', 'غابة', 'كوكب زحل', 'الكرة الأرضية', 'نيزك', 'رائد فضاء', 'موجة',

  // 5. أدوات ومنزل وأثاث (Home & Everyday Objects) — 35
  'مفتاح', 'قفل', 'ساعة يد', 'منبه', 'نظارة', 'مظلة', 'حقيبة', 'محفظة', 'كتاب', 'قلم رصاص',
  'مقص', 'مسطرة', 'فرشاة أسنان', 'مشط', 'مرآة', 'شمعة', 'مصباح', 'مروحة', 'تلفاز', 'هاتف',
  'حاسوب', 'كاميرا', 'سماعة رأس', 'ميكروفون', 'سرير', 'كرسي', 'طاولة', 'أريكة', 'ثلاجة', 'غسالة',
  'مقلاة', 'إبريق شاي', 'ملعقة', 'شوكة', 'سكين',

  // 6. مبانٍ وأماكن ومعالم (Places & Landmarks) — 20
  'منزل', 'قلعة', 'برج إيفل', 'أهرامات', 'مسجد', 'مدرسة', 'مستشفى', 'ملعب', 'جسر', 'منارة',
  'خيمة', 'مصنع', 'مطار', 'محطة قطار', 'حديقة', 'مسبح', 'سيرك', 'مكتبة', 'متحف', 'ناطحات سحاب',

  // 7. ملابس وإكسسوارات (Clothing) — 16
  'قبعة', 'تاج', 'قميص', 'بنطلون', 'فستان', 'معطف', 'حذاء', 'جوارب', 'قفازات', 'وشاح',
  'ربطة عنق', 'خاتم', 'قلادة', 'سوار', 'حزام', 'نظارة شمسية',

  // 8. رياضة وهوايات وموسيقى (Sports & Hobbies) — 22
  'كرة قدم', 'كرة سلة', 'مضرب تنس', 'كرة بولينج', 'ملاكمة', 'سباحة', 'تزلج', 'صيد سمك', 'شطرنج', 'نرد',
  'جيتار', 'بيانو', 'طبل', 'كمان', 'بوق', 'لوحة رسم', 'كأس بطولة', 'ميدالية', 'دراجة سباق', 'قوس وسهم',
  'طائرة ورقية', 'أرجوحة',

  // 9. مهن وشخصيات وخيال (Professions & Fantasy) — 20
  'طبيب', 'مهندس', 'طباخ', 'رجل إطفاء', 'شرطي', 'طيار', 'معلم', 'رسام', 'قرصان', 'ملك',
  'ملكة', 'ساحر', 'نينجا', 'روبوت', 'شبح', 'تنين', 'كائن فضائي', 'مهرج', 'فارس', 'رجل آلي',

  // 10. متفرقات ممتعة (Fun & Misc) — 17
  'قلب', 'هدية', 'بالون', 'ألعاب نارية', 'بوصلة', 'خريطة كنز', 'صندوق كنز', 'مغناطيس', 'بطارية', 'صاروخ ورقي',
  'ساعة رملية', 'ميكروسكوب', 'تلسكوب', 'عجلة فيريس', 'سلم', 'مطرقة', 'مفك براغي'
];

// Ensure unique list (255 words)
export const UNIQUE_DRAW_WORDS = [...new Set(DRAW_WORDS)];

/**
 * Normalize Arabic/English text for fair guess matching:
 * strips diacritics, unifies alef/taa marbuta/yaa, trims & collapses spaces.
 */
export function normalizeGuessText(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic harakat
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

/**
 * Standard Levenshtein edit distance (used to detect "1 letter off -> very close!" hints)
 */
export function levenshteinDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const matrix = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) matrix[i][0] = i;
  for (let j = 0; j <= b.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }
  return matrix[a.length][b.length];
}

export function pickRandomWords(count = 3, excludeSet = new Set()) {
  let pool = UNIQUE_DRAW_WORDS.filter(w => !excludeSet.has(w));
  if (pool.length < count) {
    pool = [...UNIQUE_DRAW_WORDS];
  }
  const chosen = [];
  const copy = [...pool];
  for (let i = 0; i < count && copy.length > 0; i++) {
    const idx = Math.floor(Math.random() * copy.length);
    chosen.push(copy.splice(idx, 1)[0]);
  }
  return chosen;
}

export function maskSecretWord(word) {
  if (!word) return '';
  return Array.from(word).map(ch => (ch === ' ' ? '   ' : '_')).join(' ');
}

export default {
  DRAW_WORDS,
  UNIQUE_DRAW_WORDS,
  normalizeGuessText,
  levenshteinDistance,
  pickRandomWords,
  maskSecretWord
};
