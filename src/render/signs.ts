// Storefront sign boards with real, readable lettering: one painted atlas of shop-front boards, drawn once at start-up.
// Each trade gets its own set of New York-style generic wordings (DELI & GROCERY, PIZZA, LAUNDROMAT...), colours and
// typefaces, so a block reads as a row of different shops. No business names or brands are painted.
import * as T from 'three';

/** wordings per trade (the map's shop kinds): [main line, small line or ''] */
const WORDS: [string, string][][] = [
  [['DELI & GROCERY', 'HOT & COLD SANDWICHES'], ['GOURMET DELI', 'OPEN 24 HOURS'], ['FRUITS & VEGETABLES', ''], ['MINI MARKET', 'BEER · SODA · SNACKS'],
    ['WINE & LIQUORS', ''], ['DELI · GROCERY', 'LOTTO · ATM'], ['FRESH MARKET', 'ORGANIC PRODUCE'], ['MEAT MARKET', 'BUTCHER']],
  [['PIZZA', 'BY THE SLICE'], ['CHINESE FOOD', 'TAKE OUT · DELIVERY'], ['THAI KITCHEN', ''], ['SUSHI', 'JAPANESE RESTAURANT'],
    ['TACOS', 'MEXICAN GRILL'], ['BURGERS', 'SHAKES · FRIES'], ['TRATTORIA', 'ITALIAN CUISINE'], ['HALAL GRILL', 'GYRO · PLATTERS']],
  [['CAFÉ', 'ESPRESSO · PASTRY'], ['BAGELS', 'BAKED FRESH DAILY'], ['BAKERY', 'BREAD · CAKES'], ['COFFEE', ''],
    ['DONUTS', 'COFFEE'], ['PATISSERIE', ''], ['TEA HOUSE', ''], ['CAFÉ & BAKERY', 'BREAKFAST ALL DAY']],
  [['BAR', 'COCKTAILS'], ['TAVERN', 'EST. 1934'], ['PUB', 'DRAFT BEER'], ['LOUNGE', ''],
    ['WINE BAR', ''], ['SALOON', 'LIVE MUSIC'], ['BEER HALL', ''], ['COCKTAILS', '']],
  [['PHARMACY', ''], ['DRUGS · PHARMACY', 'PRESCRIPTIONS'], ['CHEMIST', 'VITAMINS · SURGICAL'], ['PHARMACY', 'OPEN 7 DAYS'],
    ['APOTHECARY', ''], ['PHARMACY', 'FREE DELIVERY'], ['DRUG STORE', ''], ['PHARMACY', 'VITAMINS']],
  [['BOUTIQUE', ''], ['SHOES', ''], ['JEWELRY', 'WATCH REPAIR'], ['CLOTHING', 'MEN · WOMEN'],
    ['VINTAGE', 'BUY · SELL'], ['MENSWEAR', 'TAILORING'], ['SNEAKERS', ''], ['HANDBAGS', 'ACCESSORIES']],
  [['BANK', ''], ['SAVINGS BANK', ''], ['CREDIT UNION', ''], ['BANK', 'ATM INSIDE'],
    ['SAVINGS & LOAN', ''], ['BANK', '24 HR ATM'], ['TRUST COMPANY', ''], ['BANK', '']],
  [['HARDWARE', 'KEYS CUT · PAINT'], ['FLOWERS', ''], ['PHONE REPAIR', 'CASES · CHARGERS'], ['BOOKS', 'USED & RARE'],
    ['OPTICAL', 'EYE EXAMS'], ['99¢ & UP', ''], ['PET SUPPLIES', ''], ['HOME GOODS', 'KITCHEN · BATH']],
  [['LAUNDROMAT', 'WASH & FOLD'], ['DRY CLEANERS', 'SAME DAY SERVICE'], ['CLEANERS', 'TAILOR'], ['LAUNDROMAT', 'SELF SERVICE'],
    ['WASH & FOLD', ''], ['CLEANERS', 'ALTERATIONS'], ['LAUNDRY', 'OPEN 7 DAYS'], ['DRY CLEANING', '']],
  [['NAIL SALON', 'MANICURE · PEDICURE'], ['BARBER SHOP', 'WALK-INS WELCOME'], ['HAIR SALON', ''], ['BEAUTY', 'NAILS · SPA'],
    ['BARBER', ''], ['BROWS & LASHES', ''], ['SPA', 'MASSAGE'], ['NAILS', '']],
];
/** [board, lettering] colour pairs per trade: green grocers, red restaurants, brown cafés, dark bars, blue pharmacies... */
const COLOURS: [string, string][][] = [
  [['#1f6b3f', '#ffffff'], ['#f2c230', '#1b1b1b'], ['#b5261e', '#ffffff'], ['#ffffff', '#1f6b3f']],
  [['#a8322d', '#ffffff'], ['#1b1b1b', '#f2c230'], ['#c0562b', '#fff6e0'], ['#f4efe2', '#a8322d']],
  [['#4a3324', '#f3e6cf'], ['#f4efe2', '#4a3324'], ['#2f2a28', '#e7c27a'], ['#7a5a3c', '#ffffff']],
  [['#1a1a1d', '#e7c27a'], ['#3a2b4f', '#ffffff'], ['#5a1f26', '#f3e6cf'], ['#1f2a36', '#9fd8ff']],
  [['#2d63a8', '#ffffff'], ['#ffffff', '#2d63a8'], ['#b8342f', '#ffffff'], ['#1f7a5a', '#ffffff']],
  [['#1a1a1d', '#ffffff'], ['#f4efe2', '#1a1a1d'], ['#3b3b40', '#e7c27a'], ['#ffffff', '#1a1a1d']],
  [['#1f4f8a', '#ffffff'], ['#0f5f5a', '#ffffff'], ['#1f3f6a', '#e7c27a'], ['#f4efe2', '#1f4f8a']],
  [['#c49a2c', '#1b1b1b'], ['#2a5b7a', '#ffffff'], ['#7a2a2a', '#ffffff'], ['#30343a', '#f2c230'], ['#4d7a3a', '#ffffff'], ['#f4efe2', '#30343a']],
  [['#3a8fb7', '#ffffff'], ['#ffffff', '#2a6f9a'], ['#2a6f9a', '#ffffff'], ['#5aa0c8', '#10283a']],
  [['#b0507a', '#ffffff'], ['#1a1a1d', '#f4b6cf'], ['#8a4aa0', '#ffffff'], ['#f4efe2', '#b0507a']],
];
const FONTS = ['900 {}px "Arial Black", "Helvetica Neue", Arial, sans-serif', 'bold {}px Georgia, "Times New Roman", serif',
  '800 {}px "Helvetica Neue", Helvetica, Arial, sans-serif', 'bold italic {}px Georgia, serif', 'bold {}px "Trebuchet MS", Verdana, sans-serif',
  'bold {}px "American Typewriter", "Courier New", monospace'];

export const SIGN_ASPECT = 512 / 96;      // width / height of one painted board in the atlas
const CW = 512, CH = 96, COLS = 4, PER = 8, KINDS = WORDS.length;

/** The atlas (sRGB canvas texture) and where each board sits in it, as [u0, v0, du, dv] in texture coordinates. */
export function signAtlas(): { texture: T.Texture; cell: (kind: number, h: number) => [number, number, number, number] } {
  const rows = Math.ceil(KINDS * PER / COLS), W = CW * COLS, H = 2 ** Math.ceil(Math.log2(rows * CH));
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let k = 0; k < KINDS; k++) for (let v = 0; v < PER; v++) {
    const n = k * PER + v, x0 = (n % COLS) * CW, y0 = Math.floor(n / COLS) * CH;
    const [main, sub] = WORDS[k][v], [board, ink] = COLOURS[k][(v * 3 + k) % COLOURS[k].length];
    const font = FONTS[(v * 5 + k * 3) % FONTS.length];
    g.fillStyle = board; g.fillRect(x0, y0, CW, CH);
    // a thin trim line top and bottom (kept off the cell edge so stretched boards don't smear it)
    g.fillStyle = ink; g.globalAlpha = .55;
    if ((v + k) % 3 !== 0) { g.fillRect(x0 + 6, y0 + 7, CW - 12, 2); g.fillRect(x0 + 6, y0 + CH - 9, CW - 12, 2); }
    g.globalAlpha = 1;
    const fit = (text: string, size: number, max: number, f: string) => {
      g.font = f.replace('{}', String(size));
      const w = g.measureText(text).width;
      if (w > max) g.font = f.replace('{}', String(Math.floor(size * max / w)));
    };
    const mainY = sub ? y0 + CH * .42 : y0 + CH * .53;
    fit(main, sub ? 46 : 56, CW - 44, font);
    g.fillText(main, x0 + CW / 2, mainY);
    if (sub) {
      fit(sub, 17, CW - 60, '700 {}px "Helvetica Neue", Helvetica, Arial, sans-serif');
      g.fillText(sub, x0 + CW / 2, y0 + CH * .79);
    }
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 8;
  texture.minFilter = T.LinearMipmapLinearFilter;
  return {
    texture,
    cell: (kind, h) => {
      const n = (Math.min(KINDS - 1, Math.max(0, kind | 0))) * PER + Math.floor(h * PER) % PER;
      // canvas y runs down, texture v runs up (flipY)
      return [(n % COLS) * CW / W, 1 - (Math.floor(n / COLS) + 1) * CH / H, CW / W, CH / H];
    },
  };
}
