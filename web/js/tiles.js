// 28 fichas del dominó doble-6 ordenadas: ID 0 = [0,0], ..., ID 27 = [6,6]
export const TILES = [];
export const TILE_PIPS = new Int32Array(28);
export const TILE_ID_MATRIX = Array.from({ length: 7 }, () => new Int32Array(7));

let _idx = 0;
for (let i = 0; i < 7; i++) {
  for (let j = i; j < 7; j++) {
    TILES.push([i, j]);
    TILE_PIPS[_idx] = i + j;
    TILE_ID_MATRIX[i][j] = _idx;
    TILE_ID_MATRIX[j][i] = _idx;
    _idx++;
  }
}

export const DOUBLE_IDS = [0, 1, 2, 3, 4, 5, 6].map((p) => TILE_ID_MATRIX[p][p]);
export const FULL_DECK_MASK = (1 << 28) - 1;

export function tileIdFromPair(a, b) {
  return TILE_ID_MATRIX[a][b];
}

export function popcount(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function handPips(mask) {
  let total = 0;
  let m = mask;
  while (m !== 0) {
    const lsb = m & -m;
    const tid = 31 - Math.clz32(lsb);
    total += TILE_PIPS[tid];
    m ^= lsb;
  }
  return total;
}

export function maskToList(mask) {
  const ids = [];
  let m = mask;
  while (m !== 0) {
    const lsb = m & -m;
    const tid = 31 - Math.clz32(lsb);
    ids.push(tid);
    m ^= lsb;
  }
  return ids;
}

export function crearMascara(pairs) {
  let mask = 0;
  for (const [a, b] of pairs) {
    mask |= 1 << TILE_ID_MATRIX[a][b];
  }
  return mask;
}

export function formatTile(tid) {
  const [a, b] = TILES[tid];
  return `[${a}|${b}]`;
}

export function formatHand(mask) {
  return maskToList(mask).map(formatTile).join(" ");
}

/**
 * Generador pseudoaleatorio determinístico (Mulberry32) para semillas reproducibles.
 */
export function createRNG(seed) {
  let a = (seed == null ? (Date.now() ^ (Math.random() * 0xffffffff)) : seed) >>> 0;
  return function nextFloat() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleInPlace(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}
