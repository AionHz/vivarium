import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { dow, minuteOfDay } from '../sim/calendar.ts';
import type { Person, Vec2, Weather, WorldState } from '../sim/types.ts';

// Stylised low-poly character kit for Vivarium (residents & decorative sidewalk walkers).
// Canonical local space: facing +Z, ground y = 0, left +X, right -X, adult height ~1.72 m.
// Fully deterministic (pure hashes of id/seed, never Math.random). No brand names or logos.

export const BodyKind = {
  Suit: 0, Hoodie: 1, Dress: 2, Puffer: 3, Shorts: 4,
  Delivery: 5, Scrubs: 6, Coat: 7, Kid: 8, Toddler: 9,
} as const;
export type BodyKind = (typeof BodyKind)[keyof typeof BodyKind];

export const HairKind = {
  Short: 0, Long: 1, Bun: 2, Curly: 3, Ponytail: 4, Bald: 5,
  Cap: 6, Beanie: 7, Headscarf: 8, Fedora: 9, ShortBeard: 10,
} as const;
export type HairKind = (typeof HairKind)[keyof typeof HairKind];

export const AccKind = {
  None: 0, Backpack: 1, DeliveryBag: 2, Shopping: 3, Briefcase: 4,
  Phone: 5, Coffee: 6, Umbrella: 7, Dog: 8, Stroller: 9,
} as const;
export type AccKind = (typeof AccKind)[keyof typeof AccKind];

export interface PersonLook {
  body: BodyKind;
  hair: HairKind;
  acc: AccKind;
  /** 0 free swing, 1 coffee/phone, 2 umbrella, 3 stroller, 4 dog leash, 5 steady carry (briefcase/shopping) */
  armPose: number;
  skin: number;
  top: number;
  bot: number;
  hairCol: number;
  accent: number;
  sx: number;
  sy: number;
  sz: number;
  /** forward torso pitch in radians (0 upright, +0.08..0.24 slouch/elderly stoop, -0.03 upbeat) */
  stoop: number;
  /** walk swing amplitude multiplier (0.65 elderly .. 1.25 brisk) */
  pace: number;
}

interface WalkerIdentity {
  seed: number;
  ageGroup: 'kid' | 'young' | 'adult' | 'elderly';
  sex: 'F' | 'M';
  archetype: 'commuter' | 'casual' | 'delivery' | 'medical' | 'student' | 'dog' | 'stroller';
  skin: number;
  hairStyle: HairKind;
  hairCol: number;
  topCol: number;
  coatCol: number;
  botCol: number;
  accentCol: number;
  sx: number;
  sy: number;
  sz: number;
  stoop: number;
  pace: number;
  hatPref: HairKind;
  propPref: AccKind;
}

// ---------------------------------------------------------------- deterministic hashing & palettes
const h32 = (n: number): number => {
  let x = n | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};
const pick = <A,>(arr: readonly A[], n: number): A => arr[Math.floor(h32(n) * arr.length) % arr.length];

const SKINS = [0xf5d6bf, 0xebc2a0, 0xdca57c, 0xc68863, 0xa86e4a, 0x8d5a3b, 0x6b432a, 0x52321f];
const HAIR_YOUNG = [0x1c1816, 0x2b2019, 0x443123, 0x64432a, 0x824328, 0xb18852, 0xcfa96c, 0x18171c];
const HAIR_DYED = [0x582c4f, 0x722b36, 0x354d69, 0x8f5d42];
const HAIR_ELDER = [0xb9bec4, 0xd6d8db, 0x7c8085, 0x9b9790];
const TOPS_CASUAL = [
  0x355c8c, 0xb8533e, 0x5c7f67, 0xc89535, 0x343840, 0xdcd6cb, 0x7a2f3d,
  0x2c5c43, 0x2e64a8, 0x9d4d31, 0x7f858d, 0xc86d5f, 0x5f4273, 0x5a633d,
];
const COATS_WINTER = [
  0x1d2026, 0x213148, 0xb38a5e, 0x46523a, 0x682934, 0x244739, 0x41566e,
  0x3e4248, 0x8c4728, 0xd8d1c5,
];
const SUITS = [0x2c3138, 0x212e45, 0x3d4854, 0x493b32, 0x545960, 0x665e53];
const PANTS = [0x283852, 0x2c3036, 0x8e7d63, 0x1e2024, 0x4d545c, 0x49523f];
const SCRUBS = [0x2a8289, 0x4c8ab8, 0x26395c, 0x6b3c64, 0x547c67];
const DELIVERY = [0xc95a22, 0x238282, 0xb5302c, 0x9cad2c, 0x27354c];
const ACCENTS = [
  0xb23238, 0xd3a431, 0x263c5e, 0x2b5f42, 0x8b623b, 0x22252b,
  0x2d7b85, 0x6b2839, 0xd9d2c4, 0x2e5ca4,
];
const DOG_COATS = [0xc79a55, 0x8c5530, 0x262422, 0xe0d6c2, 0x996d46, 0x7c8287];

// ---------------------------------------------------------------- geometry builder
type Pt = [number, number, number];
const SIGNS = [-1, 1] as const;

class CharBatch {
  parts: T.BufferGeometry[] = [];
  add(shape: T.BufferGeometry, shade: number, ch: number, limb: number, x: number, y: number, z: number) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    g.translate(x, y, z);
    const n = g.attributes.position.count;
    const c = new T.Color(shade);
    const cols = new Float32Array(n * 3);
    const part = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
      part[i * 2] = ch;
      part[i * 2 + 1] = limb;
    }
    g.setAttribute('color', new T.BufferAttribute(cols, 3));
    g.setAttribute('aPart', new T.BufferAttribute(part, 2));
    this.parts.push(g);
  }
  box(shade: number, ch: number, limb: number, x: number, y: number, z: number, w: number, h: number, d: number, rx = 0, ry = 0, rz = 0) {
    const g = new T.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    this.add(g, shade, ch, limb, x, y, z);
  }
  drum(shade: number, ch: number, limb: number, x: number, y: number, z: number, top: number, bot: number, h: number, n = 8, rx = 0, ry = 0, rz = 0) {
    const g = new T.CylinderGeometry(top, bot, h, n);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    this.add(g, shade, ch, limb, x, y, z);
  }
  oval(shade: number, ch: number, limb: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, detail = 1) {
    this.add(new T.IcosahedronGeometry(1, detail).scale(rx, ry, rz), shade, ch, limb, x, y, z);
  }
  rod(shade: number, ch: number, limb: number, a: Pt, b: Pt, rBot: number, rTop = rBot, n = 5) {
    const v = new T.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = v.length() || 0.001;
    const g = new T.CylinderGeometry(rTop, rBot, len, n);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize()));
    this.add(g, shade, ch, limb, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  }
  finish(): T.BufferGeometry {
    if (!this.parts.length) {
      const empty = new T.BufferGeometry();
      empty.setAttribute('position', new T.BufferAttribute(new Float32Array(0), 3));
      empty.setAttribute('normal', new T.BufferAttribute(new Float32Array(0), 3));
      empty.setAttribute('color', new T.BufferAttribute(new Float32Array(0), 3));
      empty.setAttribute('aPart', new T.BufferAttribute(new Float32Array(0), 2));
      return empty;
    }
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts) part.dispose();
    return merged;
  }
}

// Tint channels (aPart.x): 0 fixed, 1 skin, 2 top, 3 bot, 4 hair, 5 accent
// Limbs (aPart.y): 0 torso/pack, 1 left leg (+X), 2 right leg (-X), 3 left arm (+X), 4 right arm (-X),
//   5 head/hair/hat, 6 held-steady prop, 7 skirt/coat hem, 8 dog, 9 stroller
const CH_FIX = 0, CH_SKIN = 1, CH_TOP = 2, CH_BOT = 3, CH_HAIR = 4, CH_ACC = 5;
const L_TORSO = 0, L_LLEG = 1, L_RLEG = 2, L_LARM = 3, L_RARM = 4, L_HEAD = 5, L_PROP = 6, L_HEM = 7, L_DOG = 8, L_STROLLER = 9;

function addHead(b: CharBatch) {
  b.drum(0xeae4df, CH_SKIN, L_HEAD, 0, 1.425, 0, 0.056, 0.064, 0.11, 5);
  b.add(new T.SphereGeometry(1, 6, 5).scale(0.132, 0.160, 0.140), 0xffffff, CH_SKIN, L_HEAD, 0, 1.57, 0);
  b.box(0x894f44, CH_SKIN, L_HEAD, 0, 1.507, 0.115, 0.056, 0.010, 0.014);
  b.box(0xf2e9e2, CH_SKIN, L_HEAD, 0, 1.555, 0.142, 0.032, 0.044, 0.034, -0.22);
  for (const s of SIGNS) {
    b.box(0xf0e4dc, CH_SKIN, L_HEAD, s * 0.132, 1.56, -0.008, 0.028, 0.056, 0.034);
    b.box(0x22262e, CH_FIX, L_HEAD, s * 0.046, 1.586, 0.129, 0.024, 0.024, 0.018);
    b.box(0xd8d8d8, CH_HAIR, L_HEAD, s * 0.046, 1.616, 0.130, 0.038, 0.011, 0.016);
  }
}

function addShoe(b: CharBatch, limb: number, x: number, upperHex: number, soleHex: number, ch = CH_FIX, h = 0.09) {
  b.box(soleHex, CH_FIX, limb, x, 0.018, 0.032, 0.116, 0.036, 0.244);
  b.box(upperHex, ch, limb, x, 0.036 + (h - 0.036) / 2, 0.024, 0.106, h - 0.036, 0.220);
}

function addArms(
  b: CharBatch,
  xOff: number,
  sleeveW: number,
  sleeveD: number,
  longSleeve: boolean,
  sleeveCh = CH_TOP,
  shade = 0xffffff,
  handY = 0.83,
  shoulderY = 1.36,
) {
  for (const s of SIGNS) {
    const limb = s > 0 ? L_LARM : L_RARM;
    const armX = s * xOff;
    if (longSleeve) {
      const len = shoulderY - (handY + 0.06);
      b.box(shade, sleeveCh, limb, armX, handY + 0.06 + len / 2, 0, sleeveW, len, sleeveD);
      b.box(0xf4f2ee, CH_SKIN, limb, armX, handY + 0.015, 0.004, sleeveW * 0.72, 0.09, sleeveD * 0.72);
    } else {
      b.box(shade, sleeveCh, limb, armX, shoulderY - 0.11, 0, sleeveW * 1.04, 0.20, sleeveD * 1.04);
      const foreLen = shoulderY - 0.20 - handY;
      b.box(0xffffff, CH_SKIN, limb, armX, handY + foreLen / 2, 0.004, sleeveW * 0.74, foreLen, sleeveD * 0.74);
    }
  }
}

function buildBodyGeometries(): T.BufferGeometry[] {
  const out: T.BufferGeometry[] = [];

  // 0: Suit (tailored blazer, lapels, crisp white shirt V, accent tie)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.105, 0x23252a, 0x16181c);
      b.box(0xf5f5f5, CH_BOT, limb, s * 0.105, 0.48, 0, 0.132, 0.78, 0.152);
    }
    b.box(0xf0f0f0, CH_BOT, L_TORSO, 0, 0.87, 0, 0.345, 0.13, 0.21);
    b.box(0x201d1c, CH_FIX, L_TORSO, 0, 0.935, 0, 0.352, 0.028, 0.218);
    b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.15, 0, 0.37, 0.43, 0.22);
    // Blazer shoulders/chest & lapels
    b.box(0xe8e8e8, CH_TOP, L_TORSO, 0, 1.32, 0, 0.41, 0.11, 0.228);
    b.box(0xf6f6f2, CH_FIX, L_TORSO, 0, 1.24, 0.102, 0.125, 0.25, 0.032);
    b.box(0xffffff, CH_ACC, L_TORSO, 0, 1.21, 0.120, 0.036, 0.25, 0.016);
    b.box(0xefefef, CH_ACC, L_TORSO, 0, 1.34, 0.122, 0.048, 0.035, 0.02);
    for (const s of SIGNS) {
      b.box(0xdcdcdc, CH_TOP, L_TORSO, s * 0.088, 1.22, 0.112, 0.068, 0.28, 0.024, 0, 0, -s * 0.18);
    }
    addArms(b, 0.232, 0.106, 0.116, true, CH_TOP, 0xf8f8f8);
    addHead(b);
    out.push(b.finish());
  }

  // 1: Hoodie (sneakers, jeans, kangaroo pocket, draped hood behind neck, drawstrings)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.105, 0x363b42, 0xebeae4, CH_FIX, 0.095);
      b.box(0xffffff, CH_BOT, limb, s * 0.105, 0.48, 0, 0.138, 0.78, 0.156);
    }
    b.box(0xf2f2f2, CH_BOT, L_TORSO, 0, 0.87, 0, 0.35, 0.13, 0.215);
    b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.15, 0, 0.38, 0.46, 0.238);
    b.box(0xefefef, CH_TOP, L_TORSO, 0, 1.04, 0.118, 0.24, 0.14, 0.032);
    b.box(0xe6e6e6, CH_TOP, L_TORSO, 0, 1.39, -0.118, 0.26, 0.11, 0.14, 0.28);
    for (const s of SIGNS) {
      b.box(0xf4f4f0, CH_FIX, L_TORSO, s * 0.045, 1.27, 0.125, 0.014, 0.17, 0.014);
    }
    addArms(b, 0.234, 0.112, 0.122, true, CH_TOP, 0xffffff);
    addHead(b);
    out.push(b.finish());
  }

  // 2: Dress / Skirt (flats, bare calves, flared A-line skirt hem, fitted bodice, accent belt)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.096, 0x2f2b30, 0x1b191d, CH_FIX, 0.072);
      b.box(0xf8f4f0, CH_SKIN, limb, s * 0.096, 0.30, 0, 0.092, 0.46, 0.102);
    }
    b.drum(0xf6f6f6, CH_BOT, L_HEM, 0, 0.69, 0, 0.176, 0.278, 0.50, 8);
    b.box(0xffffff, CH_BOT, L_TORSO, 0, 0.90, 0, 0.31, 0.10, 0.195);
    b.box(0xffffff, CH_ACC, L_TORSO, 0, 0.97, 0, 0.325, 0.05, 0.206);
    b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.18, 0, 0.325, 0.38, 0.198);
    addArms(b, 0.214, 0.092, 0.10, true, CH_TOP, 0xffffff, 0.85);
    addHead(b);
    out.push(b.finish());
  }

  // 3: Puffer coat (boots, quilted horizontal baffles, stand-up collar, dark center zip)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.108, 0x2a2522, 0x181513, CH_FIX, 0.12);
      b.box(0xf2f2f2, CH_BOT, limb, s * 0.108, 0.50, 0, 0.142, 0.76, 0.162);
    }
    b.box(0xebebeb, CH_BOT, L_TORSO, 0, 0.86, 0, 0.36, 0.12, 0.22);
    const baffles = [
      [0.90, 0.205, 0.228, 0xffffff],
      [1.03, 0.222, 0.244, 0xeaeaea],
      [1.16, 0.216, 0.238, 0xffffff],
      [1.29, 0.228, 0.246, 0xededed],
    ] as const;
    for (const [y, rTop, rBot, sh] of baffles) {
      const g = new T.CylinderGeometry(rTop, rBot, 0.135, 6).scale(1.01, 1, 0.72);
      b.add(g, sh, CH_TOP, L_TORSO, 0, y, 0);
    }
    b.drum(0xf2f2f2, CH_TOP, L_TORSO, 0, 1.39, 0, 0.145, 0.175, 0.095, 6);
    b.box(0x22262c, CH_FIX, L_TORSO, 0, 1.13, 0.168, 0.026, 0.56, 0.022);
    addArms(b, 0.272, 0.128, 0.138, true, CH_TOP, 0xf6f6f6);
    addHead(b);
    out.push(b.finish());
  }

  // 4: Shorts + T-shirt (sneakers, ankle socks, bare calves, shorts, crewneck tee, bare forearms)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.105, 0xd8dadf, 0xf0f0ec, CH_FIX, 0.088);
      b.box(0xf4f4f0, CH_FIX, limb, s * 0.105, 0.125, 0, 0.102, 0.075, 0.112);
      b.box(0xffffff, CH_SKIN, limb, s * 0.105, 0.35, 0, 0.104, 0.38, 0.114);
      b.box(0xf5f5f5, CH_BOT, limb, s * 0.105, 0.70, 0, 0.142, 0.36, 0.16);
    }
    b.box(0xf5f5f5, CH_BOT, L_TORSO, 0, 0.87, 0, 0.35, 0.13, 0.212);
    b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.15, 0, 0.355, 0.45, 0.21);
    b.drum(0xececec, CH_TOP, L_TORSO, 0, 1.375, 0, 0.11, 0.12, 0.04, 8);
    addArms(b, 0.228, 0.106, 0.112, false, CH_TOP, 0xffffff);
    addHead(b);
    out.push(b.finish());
  }

  // 5: Delivery jacket (work boots, dark pants, utility jacket, crisp hi-vis reflective bands)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.108, 0x26262a, 0x161618, CH_FIX, 0.12);
      b.box(0x2d323b, CH_FIX, limb, s * 0.108, 0.50, 0, 0.14, 0.76, 0.158);
    }
    b.box(0x2d323b, CH_FIX, L_TORSO, 0, 0.86, 0, 0.355, 0.12, 0.215);
    b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.14, 0, 0.39, 0.46, 0.236);
    // Hi-vis reflective bands on torso
    b.box(0xdfec62, CH_FIX, L_TORSO, 0, 1.01, 0, 0.402, 0.055, 0.246);
    b.box(0xeef4f8, CH_FIX, L_TORSO, 0, 1.21, 0, 0.402, 0.048, 0.246);
    b.box(0x25282e, CH_FIX, L_TORSO, 0, 1.15, 0.126, 0.024, 0.48, 0.02);
    b.drum(0xededed, CH_TOP, L_TORSO, 0, 1.38, 0, 0.135, 0.16, 0.08, 8);
    addArms(b, 0.24, 0.114, 0.124, true, CH_TOP, 0xf8f8f8);
    for (const s of SIGNS) {
      b.box(0xdfec62, CH_FIX, s > 0 ? L_LARM : L_RARM, s * 0.24, 1.02, 0, 0.122, 0.046, 0.132);
    }
    addHead(b);
    out.push(b.finish());
  }

  // 6: Scrubs (white hospital sneakers, relaxed tunic & pants, V-neck skin inset, chest pocket + ID badge)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.105, 0xf2f4f5, 0xd8dce0, CH_FIX, 0.088);
      b.box(0xf5f5f5, CH_BOT, limb, s * 0.105, 0.48, 0, 0.138, 0.78, 0.156);
    }
    b.box(0xf0f0f0, CH_BOT, L_TORSO, 0, 0.87, 0, 0.35, 0.13, 0.214);
    b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.14, 0, 0.375, 0.46, 0.224);
    b.box(0xffffff, CH_SKIN, L_TORSO, 0, 1.33, 0.108, 0.10, 0.10, 0.022, 0, 0, Math.PI / 4);
    b.box(0xeaeaea, CH_TOP, L_TORSO, 0.10, 1.18, 0.116, 0.09, 0.10, 0.018);
    b.box(0xfafafa, CH_FIX, L_TORSO, 0.105, 1.24, 0.122, 0.056, 0.072, 0.012);
    addArms(b, 0.232, 0.110, 0.116, false, CH_TOP, 0xffffff);
    addHead(b);
    out.push(b.finish());
  }

  // 7: Wool overcoat + scarf (dress boots, trousers, flared lower coat hem, cozy wrapped scarf)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.105, 0x2a2320, 0x191513, CH_FIX, 0.115);
      b.box(0xf2f2f2, CH_BOT, limb, s * 0.105, 0.48, 0, 0.132, 0.76, 0.15);
    }
    b.drum(0xf6f6f6, CH_TOP, L_HEM, 0, 0.72, 0, 0.205, 0.258, 0.44, 8);
    b.box(0xebebeb, CH_TOP, L_TORSO, 0, 0.89, 0, 0.36, 0.10, 0.22);
    b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.15, 0, 0.39, 0.46, 0.236);
    for (const s of SIGNS) {
      b.box(0xe4e4e4, CH_TOP, L_TORSO, s * 0.095, 1.24, 0.116, 0.078, 0.24, 0.028, 0, 0, -s * 0.18);
    }
    // Cozy scarf ring + hanging tail down left chest
    b.drum(0xffffff, CH_ACC, L_TORSO, 0, 1.39, 0, 0.165, 0.175, 0.095, 8);
    b.box(0xf0f0f0, CH_ACC, L_TORSO, 0.092, 1.20, 0.134, 0.072, 0.31, 0.032, -0.05, 0, 0.06);
    addArms(b, 0.242, 0.116, 0.126, true, CH_TOP, 0xffffff);
    addHead(b);
    out.push(b.finish());
  }

  // 8: Kid (compact narrower torso & limbs + full-size shared head so scale gives authentic kid proportions)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.088, 0xf2f2f2, 0xf0f0ec, CH_ACC, 0.095);
      b.box(0xffffff, CH_BOT, limb, s * 0.088, 0.48, 0, 0.115, 0.78, 0.132);
    }
    b.box(0xf0f0f0, CH_BOT, L_TORSO, 0, 0.87, 0, 0.285, 0.12, 0.186);
    b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.15, 0, 0.305, 0.45, 0.205);
    b.box(0xf4f4f0, CH_FIX, L_TORSO, 0, 1.22, 0.104, 0.28, 0.055, 0.018);
    addArms(b, 0.196, 0.092, 0.10, true, CH_TOP, 0xffffff, 0.86);
    addHead(b);
    out.push(b.finish());
  }

  // 9: Toddler (bundled jumpsuit + little boots + full-size shared head)
  {
    const b = new CharBatch();
    for (const s of SIGNS) {
      const limb = s > 0 ? L_LLEG : L_RLEG;
      addShoe(b, limb, s * 0.082, 0x3b2c25, 0x201814, CH_FIX, 0.10);
      b.box(0xffffff, CH_BOT, limb, s * 0.082, 0.48, 0, 0.118, 0.76, 0.134);
    }
    b.oval(0xf4f4f4, CH_BOT, L_TORSO, 0, 0.88, 0, 0.165, 0.11, 0.128, 0);
    b.oval(0xffffff, CH_TOP, L_TORSO, 0, 1.15, 0, 0.182, 0.26, 0.138, 1);
    b.drum(0xf2f2f2, CH_ACC, L_TORSO, 0, 1.38, 0, 0.135, 0.15, 0.07, 8);
    addArms(b, 0.188, 0.096, 0.104, true, CH_TOP, 0xffffff, 0.88);
    addHead(b);
    out.push(b.finish());
  }

  return out;
}

function buildHairGeometries(): T.BufferGeometry[] {
  const out: T.BufferGeometry[] = [];
  const capDome = (b: CharBatch, ch = CH_HAIR, shade = 0xffffff, y = 1.635, sy = 0.125, r = 0.146) => {
    b.add(new T.SphereGeometry(1, 6, 4).scale(r * 0.99, sy, r * 1.05), shade, ch, L_HEAD, 0, y, -0.014);
  };

  // 0: Short
  {
    const b = new CharBatch();
    capDome(b, CH_HAIR, 0xffffff, 1.64, 0.12, 0.146);
    b.box(0xf4f4f4, CH_HAIR, L_HEAD, 0, 1.61, -0.06, 0.275, 0.14, 0.16);
    b.box(0xededed, CH_HAIR, L_HEAD, 0, 1.68, 0.10, 0.22, 0.06, 0.09, 0.15);
    out.push(b.finish());
  }

  // 1: Long
  {
    const b = new CharBatch();
    capDome(b, CH_HAIR, 0xffffff, 1.64, 0.125, 0.150);
    b.box(0xeeeeee, CH_HAIR, L_HEAD, 0, 1.44, -0.125, 0.27, 0.38, 0.10);
    for (const s of SIGNS) {
      b.box(0xf7f7f7, CH_HAIR, L_HEAD, s * 0.132, 1.52, 0.015, 0.062, 0.22, 0.125);
    }
    out.push(b.finish());
  }

  // 2: Bun
  {
    const b = new CharBatch();
    capDome(b, CH_HAIR, 0xffffff, 1.635, 0.122, 0.147);
    b.box(0xf2f2f2, CH_HAIR, L_HEAD, 0, 1.59, -0.06, 0.268, 0.12, 0.15);
    b.drum(0xffffff, CH_ACC, L_HEAD, 0, 1.71, -0.095, 0.056, 0.062, 0.032, 8, 1.15);
    b.oval(0xf4f4f4, CH_HAIR, L_HEAD, 0, 1.74, -0.135, 0.074, 0.074, 0.074, 1);
    out.push(b.finish());
  }

  // 3: Curly / Afro crown
  {
    const b = new CharBatch();
    const puffs: [number, number, number, number, number][] = [
      [0, 1.72, -0.01, 0.115, 0xffffff],
      [0.105, 1.66, -0.01, 0.098, 0xf2f2f2],
      [-0.105, 1.66, -0.01, 0.098, 0xf2f2f2],
      [0.08, 1.70, -0.095, 0.094, 0xeaeaea],
      [-0.08, 1.70, -0.095, 0.094, 0xeaeaea],
      [0, 1.60, -0.125, 0.098, 0xededed],
      [0, 1.70, 0.072, 0.088, 0xf8f8f8],
    ];
    for (const [x, y, z, r, sh] of puffs) b.oval(sh, CH_HAIR, L_HEAD, x, y, z, r, r, r, 0);
    out.push(b.finish());
  }

  // 4: Ponytail
  {
    const b = new CharBatch();
    capDome(b, CH_HAIR, 0xffffff, 1.635, 0.122, 0.147);
    b.box(0xf2f2f2, CH_HAIR, L_HEAD, 0, 1.59, -0.06, 0.268, 0.12, 0.15);
    b.drum(0xffffff, CH_ACC, L_HEAD, 0, 1.60, -0.155, 0.048, 0.048, 0.036, 8, Math.PI / 2);
    b.rod(0xf2f2f2, CH_HAIR, L_HEAD, [0, 1.60, -0.16], [0, 1.38, -0.225], 0.048, 0.022, 7);
    out.push(b.finish());
  }

  // 5: Bald (skipped at draw time)
  out.push(new CharBatch().finish());

  // 6: Baseball Cap
  {
    const b = new CharBatch();
    b.box(0xf0f0f0, CH_HAIR, L_HEAD, 0, 1.56, -0.09, 0.268, 0.10, 0.13);
    b.oval(0xffffff, CH_ACC, L_HEAD, 0, 1.675, -0.005, 0.148, 0.102, 0.155, 1);
    b.box(0xeaeaea, CH_ACC, L_HEAD, 0, 1.652, 0.145, 0.23, 0.022, 0.165, 0.06);
    b.oval(0xe0e0e0, CH_ACC, L_HEAD, 0, 1.775, -0.005, 0.022, 0.015, 0.022, 0);
    out.push(b.finish());
  }

  // 7: Beanie (winter knit + folded cuff + pom-pom)
  {
    const b = new CharBatch();
    b.box(0xf0f0f0, CH_HAIR, L_HEAD, 0, 1.58, -0.075, 0.27, 0.10, 0.15);
    b.oval(0xffffff, CH_ACC, L_HEAD, 0, 1.69, -0.01, 0.152, 0.115, 0.156, 1);
    b.drum(0xeeeeee, CH_ACC, L_HEAD, 0, 1.648, -0.005, 0.158, 0.160, 0.066, 10);
    b.oval(0xf7f7f7, CH_ACC, L_HEAD, 0, 1.815, -0.015, 0.044, 0.044, 0.044, 0);
    out.push(b.finish());
  }

  // 8: Headscarf / Hijab (frames face cleanly without covering mouth/chin)
  {
    const b = new CharBatch();
    b.add(new T.SphereGeometry(1, 6, 5).scale(0.156, 0.165, 0.148), 0xffffff, CH_ACC, L_HEAD, 0, 1.62, -0.042);
    for (const s of SIGNS) {
      b.box(0xf5f5f5, CH_ACC, L_HEAD, s * 0.128, 1.535, -0.012, 0.046, 0.19, 0.125);
    }
    b.box(0xeeeeee, CH_ACC, L_HEAD, 0, 1.415, -0.005, 0.21, 0.065, 0.16);
    b.drum(0xeaeaea, CH_ACC, L_HEAD, 0, 1.385, -0.025, 0.150, 0.208, 0.10, 6);
    out.push(b.finish());
  }

  // 9: Fedora
  {
    const b = new CharBatch();
    b.box(0xf0f0f0, CH_HAIR, L_HEAD, 0, 1.565, -0.08, 0.268, 0.10, 0.14);
    b.drum(0xf2f2f2, CH_ACC, L_HEAD, 0, 1.656, 0, 0.235, 0.242, 0.024, 12);
    b.drum(0x22252b, CH_FIX, L_HEAD, 0, 1.678, 0, 0.152, 0.155, 0.036, 10);
    b.drum(0xffffff, CH_ACC, L_HEAD, 0, 1.735, -0.005, 0.13, 0.152, 0.105, 10);
    b.box(0xe6e6e6, CH_ACC, L_HEAD, 0, 1.79, 0.005, 0.06, 0.022, 0.19);
    out.push(b.finish());
  }

  // 10: Short + Beard
  {
    const b = new CharBatch();
    capDome(b, CH_HAIR, 0xffffff, 1.64, 0.12, 0.146);
    b.box(0xf4f4f4, CH_HAIR, L_HEAD, 0, 1.61, -0.06, 0.275, 0.14, 0.16);
    b.box(0xededed, CH_HAIR, L_HEAD, 0, 1.68, 0.10, 0.22, 0.06, 0.09, 0.15);
    // Beard & mustache
    b.oval(0xededed, CH_HAIR, L_HEAD, 0, 1.48, 0.072, 0.118, 0.072, 0.092, 0);
    b.box(0xe6e6e6, CH_HAIR, L_HEAD, 0, 1.525, 0.134, 0.105, 0.028, 0.034);
    out.push(b.finish());
  }

  return out;
}

function buildAccGeometries(): T.BufferGeometry[] {
  const out: T.BufferGeometry[] = [];

  // 0: None (skipped at draw time)
  out.push(new CharBatch().finish());

  // 1: Backpack (torso)
  {
    const b = new CharBatch();
    b.box(0xffffff, CH_ACC, L_TORSO, 0, 1.15, -0.19, 0.27, 0.38, 0.145);
    b.box(0xededed, CH_ACC, L_TORSO, 0, 1.04, -0.268, 0.21, 0.16, 0.045);
    b.box(0x2d3138, CH_FIX, L_TORSO, 0, 1.11, -0.292, 0.18, 0.02, 0.016);
    for (const s of SIGNS) {
      b.box(0x2d3138, CH_FIX, L_TORSO, s * 0.13, 1.24, 0.116, 0.038, 0.26, 0.022);
      b.box(0x2d3138, CH_FIX, L_TORSO, s * 0.13, 1.375, -0.02, 0.038, 0.024, 0.28);
    }
    out.push(b.finish());
  }

  // 2: Insulated Delivery Bag (boxy NYC courier cube, no logos)
  {
    const b = new CharBatch();
    b.box(0xffffff, CH_ACC, L_TORSO, 0, 1.24, -0.295, 0.40, 0.46, 0.34);
    b.box(0xedf2f5, CH_FIX, L_TORSO, 0, 1.16, -0.468, 0.38, 0.055, 0.016);
    b.box(0xedf2f5, CH_FIX, L_TORSO, 0, 1.16, -0.295, 0.412, 0.05, 0.31);
    b.box(0x25282e, CH_FIX, L_TORSO, 0, 1.44, -0.295, 0.41, 0.026, 0.35);
    for (const s of SIGNS) {
      b.box(0x25282e, CH_FIX, L_TORSO, s * 0.14, 1.24, 0.118, 0.042, 0.28, 0.022);
      b.box(0x25282e, CH_FIX, L_TORSO, s * 0.14, 1.385, -0.03, 0.042, 0.024, 0.30);
    }
    out.push(b.finish());
  }

  // 3: Shopping Bag (swings with right arm)
  {
    const b = new CharBatch();
    b.box(0xffffff, CH_ACC, L_RARM, -0.258, 0.56, 0.015, 0.11, 0.32, 0.26);
    b.box(0xf2ede4, CH_FIX, L_RARM, -0.258, 0.71, 0.015, 0.116, 0.04, 0.266);
    for (const s of SIGNS) {
      b.rod(0x3b3632, CH_FIX, L_RARM, [-0.245, 0.72, 0.015 + s * 0.06], [-0.235, 0.82, 0.01], 0.008, 0.008, 4);
    }
    out.push(b.finish());
  }

  // 4: Briefcase (swings gently with armPose=5)
  {
    const b = new CharBatch();
    b.box(0x3a2b22, CH_FIX, L_RARM, -0.26, 0.62, 0.02, 0.09, 0.28, 0.39);
    b.box(0xc8b27c, CH_FIX, L_RARM, -0.308, 0.70, 0.02, 0.016, 0.04, 0.06);
    b.box(0x261d17, CH_FIX, L_RARM, -0.25, 0.785, 0.02, 0.026, 0.055, 0.13);
    out.push(b.finish());
  }

  // 5: Phone (held steady with armPose=1, right hand at (-0.232, 1.05, 0.43))
  {
    const b = new CharBatch();
    b.box(0x1e2128, CH_FIX, L_PROP, -0.222, 1.075, 0.455, 0.075, 0.142, 0.016, -0.45, 0.2, 0);
    b.box(0xd6ecff, CH_FIX, L_PROP, -0.220, 1.079, 0.448, 0.062, 0.118, 0.008, -0.45, 0.2, 0);
    out.push(b.finish());
  }

  // 6: Coffee Cup (held steady with armPose=1, right hand at (-0.232, 1.05, 0.43))
  {
    const b = new CharBatch();
    b.drum(0xf2ece1, CH_FIX, L_PROP, -0.232, 1.06, 0.455, 0.044, 0.032, 0.14, 8);
    b.drum(0x9c7248, CH_FIX, L_PROP, -0.232, 1.052, 0.455, 0.042, 0.037, 0.062, 8);
    b.drum(0xffffff, CH_FIX, L_PROP, -0.232, 1.135, 0.455, 0.047, 0.047, 0.022, 8);
    out.push(b.finish());
  }

  // 7: Umbrella (held steady with armPose=2, right hand at (-0.232, 1.178, 0.498))
  {
    const b = new CharBatch();
    b.box(0x2a2d33, CH_FIX, L_PROP, -0.232, 1.175, 0.505, 0.034, 0.10, 0.034);
    b.rod(0x2a2d33, CH_FIX, L_PROP, [-0.232, 1.18, 0.505], [0, 2.02, 0.10], 0.014, 0.014, 4);
    const canopy = new T.ConeGeometry(0.58, 0.23, 6);
    b.add(canopy, 0xffffff, CH_ACC, L_PROP, 0, 1.98, 0.10);
    b.rod(0x9da5ad, CH_FIX, L_PROP, [0, 2.08, 0.10], [0, 2.16, 0.08], 0.015, 0.008, 4);
    out.push(b.finish());
  }

  // 8: Dog on a leash (leash L_PROP + dog L_DOG grounded beside/ahead of owner)
  {
    const b = new CharBatch();
    b.rod(0x332b26, CH_FIX, L_PROP, [-0.232, 0.87, 0.22], [-0.44, 0.47, 0.90], 0.009, 0.009, 4);
    // Dog body, head, snout, nose, ears, collar, tail, 4 trotting legs
    b.box(0xffffff, CH_ACC, L_DOG, -0.44, 0.34, 0.72, 0.22, 0.24, 0.52);
    for (const sx of SIGNS) for (const sz of SIGNS) {
      b.box(0xf0f0f0, CH_ACC, L_DOG, -0.44 + sx * 0.074, 0.13, 0.72 + sz * 0.18, 0.068, 0.26, 0.072);
    }
    b.box(0xc93b3b, CH_FIX, L_DOG, -0.44, 0.45, 0.92, 0.16, 0.048, 0.11);
    b.oval(0xffffff, CH_ACC, L_DOG, -0.44, 0.48, 0.98, 0.11, 0.105, 0.11, 0);
    b.box(0xf4f4f4, CH_ACC, L_DOG, -0.44, 0.45, 1.09, 0.095, 0.075, 0.11);
    b.box(0x1b1d20, CH_FIX, L_DOG, -0.44, 0.475, 1.15, 0.036, 0.032, 0.026);
    for (const sx of SIGNS) {
      b.box(0xd8d8d8, CH_ACC, L_DOG, -0.44 + sx * 0.105, 0.47, 0.96, 0.04, 0.11, 0.065, 0, 0, -sx * 0.2);
    }
    b.rod(0xf2f2f2, CH_ACC, L_DOG, [-0.44, 0.40, 0.46], [-0.44, 0.56, 0.34], 0.034, 0.02, 5);
    out.push(b.finish());
  }

  // 9: Stroller (grounded glide L_STROLLER, handlebar at y=1.03, z=0.43 for armPose=3)
  {
    const b = new CharBatch();
    b.rod(0x23262b, CH_FIX, L_STROLLER, [-0.25, 1.03, 0.43], [0.25, 1.03, 0.43], 0.018, 0.018, 4);
    for (const s of SIGNS) {
      b.rod(0x32363d, CH_FIX, L_STROLLER, [s * 0.24, 1.03, 0.43], [s * 0.24, 0.10, 0.62], 0.016, 0.016, 4);
      b.rod(0x32363d, CH_FIX, L_STROLLER, [s * 0.24, 0.56, 0.56], [s * 0.24, 0.10, 1.12], 0.015, 0.015, 4);
      b.rod(0x32363d, CH_FIX, L_STROLLER, [s * 0.24, 0.10, 0.62], [s * 0.24, 0.10, 1.12], 0.014, 0.014, 4);
      for (const z of [0.62, 1.12]) {
        b.drum(0x1c1e22, CH_FIX, L_STROLLER, s * 0.26, 0.10, z, 0.10, 0.10, 0.055, 6, 0, 0, Math.PI / 2);
      }
    }
    b.box(0x2e333a, CH_FIX, L_STROLLER, 0, 0.28, 0.87, 0.42, 0.08, 0.42);
    b.box(0x3a404a, CH_FIX, L_STROLLER, 0, 0.56, 0.86, 0.46, 0.30, 0.48);
    // Tiny baby blanket & head peeking inside seat
    b.box(0xf4efe4, CH_FIX, L_STROLLER, 0, 0.61, 0.94, 0.34, 0.12, 0.28);
    b.oval(0xeec7a6, CH_SKIN, L_STROLLER, 0, 0.72, 0.84, 0.082, 0.082, 0.082, 0);
    // Sun canopy hood
    b.box(0xffffff, CH_ACC, L_STROLLER, 0, 0.86, 0.77, 0.48, 0.28, 0.36, -0.25);
    out.push(b.finish());
  }

  return out;
}

// Single ultra-lightweight 60-tri silhouette used beyond 100 m in walk mode and at far map zoom
function buildFarBodyGeometry(): T.BufferGeometry {
  const b = new CharBatch();
  for (const s of SIGNS) {
    b.box(0xffffff, CH_BOT, s > 0 ? L_LLEG : L_RLEG, s * 0.105, 0.43, 0, 0.14, 0.86, 0.16);
  }
  b.box(0xffffff, CH_TOP, L_TORSO, 0, 1.13, 0, 0.38, 0.56, 0.23);
  b.box(0xffffff, CH_SKIN, L_HEAD, 0, 1.56, 0, 0.24, 0.27, 0.24);
  b.box(0xffffff, CH_HAIR, L_HEAD, 0, 1.66, -0.015, 0.26, 0.12, 0.26);
  return b.finish();
}

// Precomputed sRGB -> linear lookup table so the vertex shader skips pow() on every vertex
const SRGB_LIN = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  const lin = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  SRGB_LIN[i] = Math.round(lin * 255);
}

// ---------------------------------------------------------------- shared material & template cache
let cachedBodies: T.BufferGeometry[] | null = null;
let cachedHairs: T.BufferGeometry[] | null = null;
let cachedAccs: T.BufferGeometry[] | null = null;
let cachedFar: T.BufferGeometry | null = null;
let cachedMaterial: T.MeshLambertMaterial | null = null;

function getTemplates() {
  if (!cachedBodies) cachedBodies = buildBodyGeometries();
  if (!cachedHairs) cachedHairs = buildHairGeometries();
  if (!cachedAccs) cachedAccs = buildAccGeometries();
  if (!cachedFar) cachedFar = buildFarBodyGeometry();
  return { bodies: cachedBodies, hairs: cachedHairs, accs: cachedAccs, far: cachedFar };
}

export function peopleMaterial(): T.MeshLambertMaterial {
  if (cachedMaterial) return cachedMaterial;
  const mat = new T.MeshLambertMaterial({ vertexColors: true });
  mat.customProgramCacheKey = () => 'vivarium-people-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `attribute vec2 aPart;
attribute vec3 iSkin, iTop, iBot, iHair, iAccent;
attribute vec4 iPose;
vec3 vpRotYZ(vec3 p, float py, float a) {
  float c = cos(a), s = sin(a), dy = p.y - py;
  return vec3(p.x, py + dy * c + p.z * s, p.z * c - dy * s);
}
vec3 vpRotYZDir(vec3 n, float a) {
  float c = cos(a), s = sin(a);
  return vec3(n.x, n.y * c + n.z * s, n.z * c - n.y * s);
}
vec3 vpRotXZ(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
` +
      shader.vertexShader
        .replace(
          '#include <color_vertex>',
          `#include <color_vertex>
int vpCh = int(aPart.x + 0.5);
vec3 vpTint = vpCh == 1 ? iSkin : vpCh == 2 ? iTop : vpCh == 3 ? iBot : vpCh == 4 ? iHair : vpCh == 5 ? iAccent : vec3(1.0);
if (vpCh > 0) vColor.rgb *= vpTint;`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `int vpLimb = int(aPart.y + 0.5);
float vpPhase = iPose.x;
float vpAmp = iPose.y;
float vpStoop = iPose.z;
int vpArm = int(iPose.w + 0.5);
float vpSwing = sin(vpPhase) * 0.41 * vpAmp;
float vpHipDrop = 0.84 * (1.0 - cos(vpSwing));
float vpBob = -vpHipDrop;
float vpLift = max(0.0, cos(vpPhase)) * 0.095 * vpAmp;
float vpTrail = max(0.0, -cos(vpPhase)) * 0.095 * vpAmp;
float vpRArm = vpArm == 1 ? (0.95 + sin(vpPhase) * 0.04 * vpAmp)
  : vpArm == 2 ? (1.22 + sin(vpPhase) * 0.03 * vpAmp)
  : vpArm == 3 ? 0.90
  : vpArm == 4 ? (0.42 + sin(vpPhase) * 0.08 * vpAmp)
  : vpArm == 5 ? (vpSwing * 0.30)
  : (vpSwing * 0.85);
float vpLArm = vpArm == 3 ? 0.90 : (-vpSwing * 0.85);
float vpHeadYaw = sin(vpPhase * 0.22) * 0.10 * vpAmp;
#include <beginnormal_vertex>
if (vpLimb == 1) objectNormal = vpRotYZDir(objectNormal, vpSwing);
else if (vpLimb == 2) objectNormal = vpRotYZDir(objectNormal, -vpSwing);
else if (vpLimb == 3) { objectNormal = vpRotYZDir(objectNormal, vpLArm); objectNormal = vpRotYZDir(objectNormal, -vpStoop); }
else if (vpLimb == 4) { objectNormal = vpRotYZDir(objectNormal, vpRArm); objectNormal = vpRotYZDir(objectNormal, -vpStoop); }
else if (vpLimb == 5) { objectNormal = vpRotYZDir(objectNormal, vpStoop * 0.65); objectNormal = vpRotXZ(objectNormal, vpHeadYaw); objectNormal = vpRotYZDir(objectNormal, -vpStoop); }
else if (vpLimb == 6) { objectNormal = vpRotYZDir(objectNormal, -vpStoop); }
else if (vpLimb == 0 && position.y > 0.88) { objectNormal = vpRotYZDir(objectNormal, -vpStoop); }`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
if (vpLimb == 1) {
  transformed = vpRotYZ(transformed, 0.84, vpSwing);
  transformed.y += vpBob - position.z * sin(vpSwing) * (1.0 - smoothstep(0.09, 0.32, position.y)) + vpLift * (1.0 - smoothstep(0.0, 0.55, position.y));
} else if (vpLimb == 2) {
  transformed = vpRotYZ(transformed, 0.84, -vpSwing);
  transformed.y += vpBob + position.z * sin(vpSwing) * (1.0 - smoothstep(0.09, 0.32, position.y)) + vpTrail * (1.0 - smoothstep(0.0, 0.55, position.y));
} else if (vpLimb == 3) {
  transformed = vpRotYZ(transformed, 1.36, vpLArm);
  transformed = vpRotYZ(transformed, 0.88, -vpStoop);
  transformed.y += vpArm == 3 ? 0.0 : vpBob;
} else if (vpLimb == 4) {
  transformed = vpRotYZ(transformed, 1.36, vpRArm);
  transformed = vpRotYZ(transformed, 0.88, -vpStoop);
  transformed.y += vpArm == 3 ? 0.0 : vpBob;
} else if (vpLimb == 5) {
  transformed = vpRotYZ(transformed, 1.44, vpStoop * 0.65);
  transformed = vpRotXZ(transformed, vpHeadYaw);
  transformed = vpRotYZ(transformed, 0.88, -vpStoop);
  transformed.y += vpBob;
} else if (vpLimb == 6) {
  transformed = vpRotYZ(transformed, 0.88, -vpStoop);
  transformed.y += vpBob + sin(vpPhase) * 0.008 * vpAmp;
} else if (vpLimb == 7) {
  float vpHem = 1.0 - smoothstep(0.45, 0.92, position.y);
  transformed.z += sign(position.z + 0.001) * abs(vpSwing) * vpHem * 0.14;
  transformed.y += vpBob;
} else if (vpLimb == 8) {
  float vpDogLeg = 1.0 - smoothstep(0.20, 0.28, position.y);
  transformed.z += sin(vpPhase * 2.0) * sign((position.z - 0.72) * (position.x + 0.44)) * 0.10 * vpAmp * vpDogLeg;
  transformed.y += abs(sin(vpPhase * 2.0)) * 0.018 * vpAmp;
} else if (vpLimb == 0) {
  if (position.y > 0.88) transformed = vpRotYZ(transformed, 0.88, -vpStoop);
  transformed.y += vpBob;
}`,
        );
  };
  cachedMaterial = mat;
  return mat;
}

// ---------------------------------------------------------------- PeoplePool (instanced renderer)
const sharedObj = new T.Object3D();

function attachAttrs(geo: T.BufferGeometry, cap: number) {
  const mkColor = () => {
    const a = new T.InstancedBufferAttribute(new Uint8Array(cap * 3), 3, true);
    a.setUsage(T.DynamicDrawUsage);
    return a;
  };
  const iSkin = mkColor(), iTop = mkColor(), iBot = mkColor(), iHair = mkColor(), iAccent = mkColor();
  const iPose = new T.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
  iPose.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('iSkin', iSkin);
  geo.setAttribute('iTop', iTop);
  geo.setAttribute('iBot', iBot);
  geo.setAttribute('iHair', iHair);
  geo.setAttribute('iAccent', iAccent);
  geo.setAttribute('iPose', iPose);
  return { iSkin, iTop, iBot, iHair, iAccent, iPose };
}

class PeopleLayer {
  mesh: T.InstancedMesh;
  private scene: T.Scene;
  private template: T.BufferGeometry;
  private mat: T.Material;
  private cap: number;
  private attrs: ReturnType<typeof attachAttrs>;

  constructor(scene: T.Scene, template: T.BufferGeometry, cap: number, mat: T.Material) {
    this.scene = scene;
    this.template = template;
    this.mat = mat;
    this.cap = Math.max(16, cap);
    const geo = template.clone();
    this.attrs = attachAttrs(geo, this.cap);
    this.mesh = new T.InstancedMesh(geo, mat, this.cap);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  private grow() {
    const nextCap = this.cap * 2;
    const oldMesh = this.mesh;
    const oldGeo = oldMesh.geometry;
    const oldAttrs = this.attrs;
    const geo = this.template.clone();
    const attrs = attachAttrs(geo, nextCap);
    const mesh = new T.InstancedMesh(geo, this.mat, nextCap);
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.instanceMatrix.array.set(oldMesh.instanceMatrix.array);
    (attrs.iSkin.array as Uint8Array).set(oldAttrs.iSkin.array as Uint8Array);
    (attrs.iTop.array as Uint8Array).set(oldAttrs.iTop.array as Uint8Array);
    (attrs.iBot.array as Uint8Array).set(oldAttrs.iBot.array as Uint8Array);
    (attrs.iHair.array as Uint8Array).set(oldAttrs.iHair.array as Uint8Array);
    (attrs.iAccent.array as Uint8Array).set(oldAttrs.iAccent.array as Uint8Array);
    (attrs.iPose.array as Float32Array).set(oldAttrs.iPose.array as Float32Array);
    mesh.count = oldMesh.count;
    this.scene.remove(oldMesh);
    oldGeo.dispose();
    oldMesh.dispose();
    this.scene.add(mesh);
    this.cap = nextCap;
    this.mesh = mesh;
    this.attrs = attrs;
  }

  write(look: PersonLook, phase: number, amp: number, armPose: number) {
    if (this.mesh.count === this.cap) this.grow();
    const i = this.mesh.count;
    const j = i * 3;
    this.mesh.setMatrixAt(i, sharedObj.matrix);
    const a = this.attrs;
    const sk = a.iSkin.array as Uint8Array;
    const tp = a.iTop.array as Uint8Array;
    const bt = a.iBot.array as Uint8Array;
    const hr = a.iHair.array as Uint8Array;
    const ac = a.iAccent.array as Uint8Array;
    sk[j] = SRGB_LIN[(look.skin >>> 16) & 255]; sk[j + 1] = SRGB_LIN[(look.skin >>> 8) & 255]; sk[j + 2] = SRGB_LIN[look.skin & 255];
    tp[j] = SRGB_LIN[(look.top >>> 16) & 255]; tp[j + 1] = SRGB_LIN[(look.top >>> 8) & 255]; tp[j + 2] = SRGB_LIN[look.top & 255];
    bt[j] = SRGB_LIN[(look.bot >>> 16) & 255]; bt[j + 1] = SRGB_LIN[(look.bot >>> 8) & 255]; bt[j + 2] = SRGB_LIN[look.bot & 255];
    hr[j] = SRGB_LIN[(look.hairCol >>> 16) & 255]; hr[j + 1] = SRGB_LIN[(look.hairCol >>> 8) & 255]; hr[j + 2] = SRGB_LIN[look.hairCol & 255];
    ac[j] = SRGB_LIN[(look.accent >>> 16) & 255]; ac[j + 1] = SRGB_LIN[(look.accent >>> 8) & 255]; ac[j + 2] = SRGB_LIN[look.accent & 255];
    a.iPose.setXYZW(i, phase, amp, look.stoop, armPose);
    this.mesh.count = i + 1;
  }

  flush() {
    const count = this.mesh.count;
    this.mesh.visible = count > 0;
    if (!count) return;
    const a = this.attrs;
    for (const attr of [this.mesh.instanceMatrix, a.iSkin, a.iTop, a.iBot, a.iHair, a.iAccent, a.iPose]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, count * attr.itemSize);
      attr.needsUpdate = true;
    }
  }
}

export class PeoplePool {
  private grid = new PersonGrid();
  private bodies: PeopleLayer[];
  private hairs: (PeopleLayer | null)[];
  private accs: (PeopleLayer | null)[];
  private farBody: PeopleLayer;

  constructor(scene: T.Scene, totalCap = 2000) {
    const tpl = getTemplates();
    const mat = peopleMaterial();
    const layerCap = Math.max(32, Math.ceil(totalCap / 48));
    this.bodies = tpl.bodies.map(g => new PeopleLayer(scene, g, layerCap, mat));
    this.hairs = tpl.hairs.map((g, i) => (i === HairKind.Bald ? null : new PeopleLayer(scene, g, layerCap, mat)));
    this.accs = tpl.accs.map((g, i) => (i === AccKind.None ? null : new PeopleLayer(scene, g, Math.max(16, Math.ceil(layerCap * 0.6)), mat)));
    this.farBody = new PeopleLayer(scene, tpl.far, Math.max(128, totalCap), mat);
  }

  personAt(x: number, z: number, from?: Vec2) { return this.grid.has(x, z, from); }

  begin() {
    this.grid.clear();
    for (const l of this.bodies) l.mesh.count = 0;
    for (const l of this.hairs) if (l) l.mesh.count = 0;
    for (const l of this.accs) if (l) l.mesh.count = 0;
    this.farBody.mesh.count = 0;
  }

  put(x: number, y: number, z: number, angle: number, look: PersonLook, phase: number, movingAmp: number, distSq: number, closeMode: boolean) {
    // The camera walks on the ground. Ignore people crossing above us on bridge decks.
    if (distSq < 24 * 24 && y < 2) {
      this.grid.add(x, z);
      if (look.acc === AccKind.Stroller) this.grid.add(x + Math.sin(angle) * .86 * look.sz, z + Math.cos(angle) * .86 * look.sz);
    }
    sharedObj.position.set(x, y, z);
    sharedObj.rotation.set(0, angle, 0);
    sharedObj.scale.set(look.sx, look.sy, look.sz);
    sharedObj.updateMatrix();

    // Far LOD: single 60-tri instanced silhouette beyond 100 m in walk mode or at distant map zoom
    if (!closeMode || distSq > 10000) {
      this.farBody.write(look, phase, movingAmp, 0);
      if (look.acc === AccKind.Umbrella && (!closeMode || distSq < 48400)) {
        this.accs[AccKind.Umbrella]?.write(look, phase, movingAmp, 2);
      }
      return;
    }

    let drawAcc = false;
    if (look.acc !== AccKind.None) {
      const large =
        look.acc === AccKind.Umbrella ||
        look.acc === AccKind.Stroller ||
        look.acc === AccKind.Dog ||
        look.acc === AccKind.DeliveryBag ||
        look.acc === AccKind.Backpack;
      drawAcc = large ? distSq < 10000 : distSq < 6400;
    }
    const armPose = drawAcc ? look.armPose : 0;

    this.bodies[look.body].write(look, phase, movingAmp, armPose);
    if (look.hair !== HairKind.Bald) {
      this.hairs[look.hair]?.write(look, phase, movingAmp, armPose);
    }
    if (drawAcc) {
      this.accs[look.acc]?.write(look, phase, movingAmp, armPose);
    }
  }

  flush() {
    for (const l of this.bodies) l.flush();
    for (const l of this.hairs) if (l) l.flush();
    for (const l of this.accs) if (l) l.flush();
    this.farBody.flush();
  }
}

// ---------------------------------------------------------------- PersonGrid (zero-alloc spatial hash)
const GRID_BUCKETS = 256;
const GRID_INV = 0.5; // 2.0 m cells

export class PersonGrid {
  private head = new Int32Array(GRID_BUCKETS);
  private px: Float32Array;
  private pz: Float32Array;
  private next: Int32Array;
  private count = 0;

  constructor(cap = 512) {
    const n = Math.max(64, cap);
    this.px = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.next = new Int32Array(n);
    this.head.fill(-1);
  }

  clear() {
    this.count = 0;
    this.head.fill(-1);
  }

  private grow() {
    const n = this.px.length * 2;
    const px = new Float32Array(n);
    const pz = new Float32Array(n);
    const next = new Int32Array(n);
    px.set(this.px);
    pz.set(this.pz);
    next.set(this.next);
    this.px = px;
    this.pz = pz;
    this.next = next;
  }

  add(x: number, z: number) {
    if (this.count === this.px.length) this.grow();
    const cx = Math.floor(x * GRID_INV);
    const cz = Math.floor(z * GRID_INV);
    const b = (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & (GRID_BUCKETS - 1);
    const idx = this.count++;
    this.px[idx] = x;
    this.pz[idx] = z;
    this.next[idx] = this.head[b];
    this.head[b] = idx;
  }

  has(x: number, z: number, from?: Vec2): boolean {
    const r = .58, r2 = r * r;
    const x0 = Math.floor((x - r) * GRID_INV);
    const x1 = Math.floor((x + r) * GRID_INV);
    const z0 = Math.floor((z - r) * GRID_INV);
    const z1 = Math.floor((z + r) * GRID_INV);
    for (let cx = x0; cx <= x1; cx++) {
      const hx = Math.imul(cx, 73856093);
      for (let cz = z0; cz <= z1; cz++) {
        const b = (hx ^ Math.imul(cz, 19349663)) & (GRID_BUCKETS - 1);
        for (let i = this.head[b]; i !== -1; i = this.next[i]) {
          const dx = this.px[i] - x;
          const dz = this.pz[i] - z;
          if (dx * dx + dz * dz > r2) continue;
          // If a moving pedestrian reached a stationary viewer, let the viewer step away, even while paused.
          if (from && (x - from.x) * (from.x - this.px[i]) + (z - from.z) * (from.z - this.pz[i]) >= 0) continue;
          return true;
        }
      }
    }
    return false;
  }
}

// ---------------------------------------------------------------- deterministic personality & weather mapping
function armPoseFor(acc: AccKind): number {
  switch (acc) {
    case AccKind.Phone:
    case AccKind.Coffee:
      return 1;
    case AccKind.Umbrella:
      return 2;
    case AccKind.Stroller:
      return 3;
    case AccKind.Dog:
      return 4;
    case AccKind.Briefcase:
    case AccKind.Shopping:
      return 5;
    default:
      return 0;
  }
}

export function weatherKey(weather: Weather, t: number): number {
  const tempBand = weather.tempC < 9 ? 0 : weather.tempC < 21 ? 1 : 2;
  const rain = weather.rain > 0.15 || weather.snow > 0.35 ? 1 : 0;
  const wd = dow(t);
  const m = minuteOfDay(t);
  const rush = wd >= 1 && wd <= 5 && ((m >= 390 && m <= 600) || (m >= 960 && m <= 1170)) ? 1 : 0;
  return tempBand | (rain << 2) | (rush << 3);
}

function pickHair(seed: number, sex: 'F' | 'M', ageGroup: 'kid' | 'young' | 'adult' | 'elderly'): HairKind {
  const r = h32(seed + 11);
  if (sex === 'F') {
    if (ageGroup === 'kid') return r < 0.32 ? HairKind.Ponytail : r < 0.62 ? HairKind.Long : r < 0.85 ? HairKind.Curly : HairKind.Short;
    if (ageGroup === 'elderly') return r < 0.38 ? HairKind.Short : r < 0.72 ? HairKind.Bun : r < 0.88 ? HairKind.Curly : HairKind.Long;
    return r < 0.28 ? HairKind.Long : r < 0.48 ? HairKind.Ponytail : r < 0.68 ? HairKind.Bun : r < 0.84 ? HairKind.Curly : HairKind.Short;
  }
  if (ageGroup === 'kid') return r < 0.72 ? HairKind.Short : HairKind.Curly;
  if (ageGroup === 'elderly') return r < 0.35 ? HairKind.Bald : r < 0.70 ? HairKind.Short : r < 0.88 ? HairKind.ShortBeard : HairKind.Curly;
  return r < 0.42 ? HairKind.Short : r < 0.66 ? HairKind.ShortBeard : r < 0.82 ? HairKind.Curly : r < 0.92 ? HairKind.Bald : HairKind.Long;
}

function walkerIdentity(seed: number): WalkerIdentity {
  const s = seed | 0;
  const ageR = h32(s + 1);
  const ageGroup: WalkerIdentity['ageGroup'] = ageR < 0.08 ? 'kid' : ageR < 0.42 ? 'young' : ageR < 0.86 ? 'adult' : 'elderly';
  const sex: 'F' | 'M' = h32(s + 2) < 0.5 ? 'F' : 'M';

  const archR = h32(s + 3);
  let archetype: WalkerIdentity['archetype'] = 'casual';
  if (ageGroup === 'kid') archetype = 'student';
  else if (archR < 0.24) archetype = 'commuter';
  else if (archR < 0.29) archetype = 'delivery';
  else if (archR < 0.33) archetype = 'medical';
  else if (archR < 0.41 && ageGroup === 'young') archetype = 'student';
  else if (archR < 0.46) archetype = 'dog';
  else if (archR < 0.50 && ageGroup !== 'elderly') archetype = 'stroller';

  const skin = pick(SKINS, s + 5);
  const hairStyle = pickHair(s, sex, ageGroup);
  const hairCol = ageGroup === 'elderly'
    ? pick(HAIR_ELDER, s + 13)
    : ageGroup === 'young' && h32(s + 17) < 0.05
      ? pick(HAIR_DYED, s + 19)
      : pick(HAIR_YOUNG, s + 13);

  const topCol = archetype === 'delivery'
    ? pick(DELIVERY, s + 23)
    : archetype === 'medical'
      ? pick(SCRUBS, s + 23)
      : archetype === 'commuter'
        ? pick(SUITS, s + 23)
        : pick(TOPS_CASUAL, s + 23);
  const coatCol = pick(COATS_WINTER, s + 29);
  const botCol = archetype === 'medical' ? topCol : archetype === 'commuter' ? topCol : pick(PANTS, s + 31);
  const accentCol = archetype === 'dog' ? pick(DOG_COATS, s + 37) : pick(ACCENTS, s + 37);

  // Body build variation (slim/average/broad, tall/short, kids, elderly with slight stoop)
  const buildR = h32(s + 41);
  const widthMul = buildR < 0.32 ? 0.88 + h32(s + 43) * 0.06 : buildR < 0.72 ? 0.96 + h32(s + 43) * 0.09 : 1.07 + h32(s + 43) * 0.12;
  let sy = ageGroup === 'kid' ? 0.72 + h32(s + 47) * 0.12 : ageGroup === 'elderly' ? 0.91 + h32(s + 47) * 0.09 : 0.93 + h32(s + 47) * 0.14;
  if (sex === 'F' && ageGroup !== 'kid') sy *= 0.96;
  const sx = ageGroup === 'kid' ? 0.78 + h32(s + 53) * 0.10 : widthMul;
  const sz = ageGroup === 'kid' ? sx : 0.92 + (widthMul - 1) * 0.75 + h32(s + 59) * 0.08;

  const stoop = ageGroup === 'elderly' ? 0.13 + h32(s + 61) * 0.11 : h32(s + 61) < 0.12 ? 0.06 : 0;
  const pace = ageGroup === 'elderly'
    ? 0.65 + h32(s + 67) * 0.16
    : archetype === 'commuter' || archetype === 'delivery'
      ? 1.06 + h32(s + 67) * 0.18
      : 0.90 + h32(s + 67) * 0.22;
  // Headwear preference
  const hatR = h32(s + 73);
  let hatPref: HairKind = HairKind.Bald; // sentinel for "keep natural hair"
  if (sex === 'F' && h32(s + 79) < 0.05 && archetype !== 'medical') hatPref = HairKind.Headscarf;
  else if (hatR < 0.16) hatPref = HairKind.Beanie;
  else if (hatR < 0.28) hatPref = HairKind.Cap;
  else if (hatR < 0.33 && (archetype === 'commuter' || ageGroup === 'elderly')) hatPref = HairKind.Fedora;

  // Everyday dry-weather prop preference
  const propR = h32(s + 83);
  let propPref: AccKind = AccKind.None;
  if (archetype === 'delivery') propPref = AccKind.DeliveryBag;
  else if (archetype === 'student') propPref = AccKind.Backpack;
  else if (archetype === 'dog') propPref = AccKind.Dog;
  else if (archetype === 'stroller') propPref = AccKind.Stroller;
  else if (archetype === 'commuter') propPref = propR < 0.38 ? AccKind.Briefcase : propR < 0.64 ? AccKind.Coffee : propR < 0.80 ? AccKind.Phone : AccKind.Backpack;
  else if (archetype === 'medical') propPref = propR < 0.35 ? AccKind.Backpack : propR < 0.62 ? AccKind.Coffee : AccKind.Phone;
  else propPref = propR < 0.18 ? AccKind.Shopping : propR < 0.34 ? AccKind.Phone : propR < 0.48 ? AccKind.Coffee : propR < 0.60 ? AccKind.Backpack : AccKind.None;

  return {
    seed: s, ageGroup, sex, archetype, skin, hairStyle, hairCol,
    topCol, coatCol, botCol, accentCol, sx, sy, sz, stoop, pace, hatPref, propPref,
  };
}

export function lookForWalker(seed: number, key: number): PersonLook {
  const id = walkerIdentity(seed), s = id.seed;
  const cold = (key & 3) === 0, hot = (key & 3) === 2;
  const rainy = (key & 4) !== 0, rush = (key & 8) !== 0;
  const r = h32(s + 97);

  let body: BodyKind;
  let top = id.topCol;
  let bot = id.botCol;
  let accent = id.accentCol;

  if (id.ageGroup === 'kid') {
    body = BodyKind.Kid;
    top = cold ? id.coatCol : id.topCol;
  } else if (id.archetype === 'delivery') {
    body = BodyKind.Delivery;
    top = id.topCol;
    bot = 0x262930;
  } else if (id.archetype === 'medical') {
    body = cold && r < 0.32 ? BodyKind.Puffer : BodyKind.Scrubs;
    top = body === BodyKind.Puffer ? id.coatCol : id.topCol;
    bot = id.topCol;
  } else if (cold) {
    // Rich cold-weather mix so Midtown looks wintry without turning everyone into identical puffers
    if (id.archetype === 'commuter') {
      if (r < 0.34) { body = BodyKind.Coat; top = id.coatCol; }
      else if (r < 0.64) { body = BodyKind.Suit; top = id.topCol; bot = id.topCol; }
      else { body = BodyKind.Puffer; top = id.coatCol; }
    } else if (r < 0.36) { body = BodyKind.Puffer; top = id.coatCol; }
    else if (r < 0.56) { body = BodyKind.Coat; top = id.coatCol; }
    else if (r < 0.72) { body = BodyKind.Hoodie; top = id.topCol; }
    else if (r < 0.84) { body = BodyKind.Suit; top = pick(SUITS, s + 101); bot = top; }
    else { body = BodyKind.Coat; top = id.topCol; }
  } else if (hot) {
    if (id.archetype === 'commuter') {
      if (r < 0.55) { body = BodyKind.Suit; top = id.topCol; bot = id.topCol; }
      else if (id.sex === 'F' && r < 0.85) { body = BodyKind.Dress; top = id.topCol; bot = h32(s + 103) < 0.5 ? id.topCol : id.botCol; }
      else { body = BodyKind.Shorts; top = id.topCol; }
    } else if (r < 0.42) { body = BodyKind.Shorts; top = id.topCol; }
    else if (r < 0.72 && (id.sex === 'F' || h32(s + 107) < 0.15)) { body = BodyKind.Dress; top = id.topCol; bot = h32(s + 103) < 0.5 ? id.topCol : id.botCol; }
    else if (r < 0.88) { body = BodyKind.Hoodie; top = id.topCol; }
    else { body = BodyKind.Suit; top = pick(SUITS, s + 101); bot = top; }
  } else {
    // Mild weather
    if (id.archetype === 'commuter') {
      if (rush || r < 0.65) { body = BodyKind.Suit; top = id.topCol; bot = id.topCol; }
      else { body = BodyKind.Coat; top = id.coatCol; }
    } else if (r < 0.36) { body = BodyKind.Hoodie; top = id.topCol; }
    else if (r < 0.56) { body = BodyKind.Dress; top = id.topCol; bot = h32(s + 103) < 0.5 ? id.topCol : id.botCol; }
    else if (r < 0.72) { body = BodyKind.Suit; top = pick(SUITS, s + 101); bot = top; }
    else if (r < 0.86) { body = BodyKind.Shorts; top = id.topCol; }
    else if (r < 0.94) { body = BodyKind.Coat; top = id.coatCol; }
    else { body = BodyKind.Puffer; top = id.coatCol; }
  }

  // Headwear (more beanies in cold weather; headscarves always worn)
  let hair = id.hairStyle;
  if (id.hatPref === HairKind.Headscarf) {
    hair = HairKind.Headscarf;
    if (accent === top) accent = pick(ACCENTS, s + 139);
  }
  else if (id.hatPref === HairKind.Beanie && (cold || h32(s + 109) < 0.35)) hair = HairKind.Beanie;
  else if (id.hatPref === HairKind.Cap && (!cold || h32(s + 109) < 0.55)) hair = HairKind.Cap;
  else if (id.hatPref === HairKind.Fedora) hair = HairKind.Fedora;
  else if (cold && id.ageGroup !== 'kid' && h32(s + 113) < 0.22 && body !== BodyKind.Suit) hair = HairKind.Beanie;

  // Accessory (umbrella overrides dry-weather handhelds in rain for most walkers)
  let acc = id.propPref;
  if (rainy && acc !== AccKind.Dog && acc !== AccKind.Stroller && acc !== AccKind.DeliveryBag && h32(s + 127) < 0.68) {
    acc = AccKind.Umbrella;
    accent = pick(ACCENTS, s + 131);
  }
  if (acc === AccKind.Dog) accent = pick(DOG_COATS, s + 37);

  return {
    body, hair, acc, armPose: armPoseFor(acc),
    skin: id.skin, top, bot, hairCol: id.hairCol, accent,
    sx: id.sx, sy: id.sy, sz: id.sz, stoop: id.stoop, pace: id.pace,
  };
}

export function lookForResident(p: Person, w: WorldState): PersonLook {
  const s = (p.id * 2654435761) | 0;
  const ageGroup: WalkerIdentity['ageGroup'] = p.age < 13 ? 'kid' : p.age < 32 ? 'young' : p.age < 68 ? 'adult' : 'elderly';
  const cold = w.weather.tempC < 9;
  const hot = w.weather.tempC >= 21;
  const rainy = w.weather.rain > 0.15 || w.weather.snow > 0.35;
  const dog = w.animals[p.dog];
  const role = (p.job?.role ?? '').toLowerCase();
  const wage = p.job?.wage ?? 0;

  const isMedical = role.includes('doctor') || role.includes('nurse');
  const isPolice = role.includes('officer');
  const isCorp = role.includes('accountant') || role.includes('insurance') || role.includes('bank') || role.includes('mayor')
    || role.includes('principal') || role.includes('manager') || role.includes('founder') || wage >= 38 || p.money > 15000;
  const isBlueCollar = role.includes('machinist') || role.includes('assembler') || role.includes('operator')
    || role.includes('stocker') || role.includes('janitor') || role.includes('farmer') || role.includes('attendant');

  const hairBase = pickHair(s, p.sex, ageGroup);
  const hairCol = p.age >= 65
    ? pick(HAIR_ELDER, s + 13)
    : p.age >= 16 && p.age < 30 && h32(s + 17) < 0.05
      ? pick(HAIR_DYED, s + 19)
      : pick(HAIR_YOUNG, s + 13);

  let body: BodyKind;
  let top = p.shirt;
  let bot = pick(PANTS, s + 31);
  let accent = pick(ACCENTS, s + 37);

  if (p.age < 5) {
    body = BodyKind.Toddler;
    top = cold ? pick(COATS_WINTER, s + 29) : p.shirt;
  } else if (p.age < 13) {
    body = BodyKind.Kid;
    top = cold ? pick(COATS_WINTER, s + 29) : p.shirt;
  } else if (isMedical && p.activity === 'work') {
    body = BodyKind.Scrubs;
    top = pick(SCRUBS, s + 23);
    bot = top;
  } else if (isPolice) {
    body = BodyKind.Suit;
    top = 0x1d2b44;
    bot = 0x192338;
    accent = 0x26344f;
  } else if (p.activity === 'exercise' && !cold) {
    body = BodyKind.Shorts;
    bot = 0x252a32;
  } else if (isBlueCollar && p.activity === 'work') {
    body = BodyKind.Delivery;
    top = cold ? pick(DELIVERY, s + 23) : 0x3b4d5c;
    bot = 0x262a30;
  } else if (cold) {
    if (isCorp) {
      body = h32(s + 97) < 0.55 ? BodyKind.Coat : BodyKind.Suit;
      top = body === BodyKind.Coat ? pick(COATS_WINTER, s + 29) : pick(SUITS, s + 23);
      if (body === BodyKind.Suit) bot = top;
    } else if (h32(s + 97) < 0.44) {
      body = BodyKind.Puffer;
      top = pick(COATS_WINTER, s + 29);
    } else if (h32(s + 97) < 0.68) {
      body = BodyKind.Coat;
      top = pick(COATS_WINTER, s + 29);
    } else {
      body = BodyKind.Hoodie;
    }
  } else if (hot) {
    if (isCorp && p.activity === 'work') { body = BodyKind.Suit; top = pick(SUITS, s + 23); bot = top; }
    else if (p.sex === 'F' && h32(s + 97) < 0.42) { body = BodyKind.Dress; bot = h32(s + 103) < 0.5 ? top : bot; }
    else { body = BodyKind.Shorts; }
  } else {
    if (isCorp && (p.activity === 'work' || h32(s + 97) < 0.45)) { body = BodyKind.Suit; top = pick(SUITS, s + 23); bot = top; }
    else if (p.sex === 'F' && h32(s + 97) < 0.34) { body = BodyKind.Dress; bot = h32(s + 103) < 0.5 ? top : bot; }
    else { body = BodyKind.Hoodie; }
  }

  // Headwear
  let hair = hairBase;
  if (isPolice) hair = HairKind.Cap;
  else if (p.sex === 'F' && p.religiosity > 0.72 && h32(s + 79) < 0.25) hair = HairKind.Headscarf;
  else if (cold && p.age >= 5 && h32(s + 113) < 0.28 && body !== BodyKind.Suit) hair = HairKind.Beanie;
  else if (!cold && p.exerciseHabit > 0.6 && h32(s + 113) < 0.24) hair = HairKind.Cap;
  else if (isCorp && cold && h32(s + 113) < 0.14) hair = HairKind.Fedora;

  // Accessory driven by activity
  let acc: AccKind = AccKind.None;
  if (p.age >= 5 && p.school && (p.activity === 'school' || p.age < 13)) acc = AccKind.Backpack;
  else if (p.activity === 'shop') acc = AccKind.Shopping;
  else if (p.activity === 'work' && isCorp) acc = AccKind.Briefcase;
  else if (p.activity === 'walkdog' && (!dog || dog.state === 'inside' || dog.state === 'gone')) { acc = AccKind.Dog; accent = pick(DOG_COATS, s + 37); }
  else if (p.activity === 'eatout' && h32(s + 83) < 0.35) acc = AccKind.Coffee;
  else if (p.activity === 'stroll' && h32(s + 83) < 0.28) acc = AccKind.Phone;
  else if (p.age >= 13 && h32(s + 83) < 0.18) acc = AccKind.Coffee;

  if (rainy && p.age >= 5 && acc !== AccKind.Dog && h32(s + 127) < 0.7) {
    acc = AccKind.Umbrella;
    accent = pick(ACCENTS, s + 131);
  }

  // Body build & mood posture/pace
  const buildR = h32(s + 41);
  const widthMul = buildR < 0.32 ? 0.89 + h32(s + 43) * 0.06 : buildR < 0.72 ? 0.96 + h32(s + 43) * 0.09 : 1.07 + h32(s + 43) * 0.11;
  let sy = p.age < 5 ? 0.56 + h32(s + 47) * 0.07 : p.age < 13 ? 0.72 + h32(s + 47) * 0.12 : p.age >= 68 ? 0.91 + h32(s + 47) * 0.08 : 0.93 + h32(s + 47) * 0.14;
  if (p.sex === 'F' && p.age >= 13) sy *= 0.96;
  const sx = p.age < 5 ? 0.64 + h32(s + 53) * 0.06 : p.age < 13 ? 0.78 + h32(s + 53) * 0.09 : widthMul;
  const sz = p.age < 13 ? sx : 0.92 + (widthMul - 1) * 0.75 + h32(s + 59) * 0.08;

  let stoop = p.age >= 68 ? 0.14 + h32(s + 61) * 0.10 : 0;
  let pace = p.age >= 68 ? 0.68 + h32(s + 67) * 0.14 : 0.92 + h32(s + 67) * 0.18;
  if (p.mood < -0.2 || p.needs.energy < 0.25) { stoop += 0.08; pace *= 0.82; }
  else if (p.mood > 0.35) { stoop = Math.max(-0.03, stoop - 0.03); pace *= 1.12; }
  stoop = Math.min(0.28, stoop);
  pace = Math.min(1.25, Math.max(0.6, pace));

  return {
    body, hair, acc, armPose: armPoseFor(acc),
    skin: p.skin, top, bot, hairCol, accent,
    sx, sy, sz, stoop, pace,
  };
}
