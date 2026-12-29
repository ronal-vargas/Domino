import { TILES } from "./tiles.js";
import { isMaxPlayer, evaluateDomino, evaluateTranca } from "./rules.js";

const EXACT = 0;
const LOWERBOUND = 1;
const UPPERBOUND = 2;
const INF = 10000;

// Tabla de transposición de 2^20 (1,048,576 entradas, ~18 MB estáticos sin GC)
const TT_BITS = 20;
const TT_SIZE = 1 << TT_BITS;
const TT_MASK = TT_SIZE - 1;

// Pre-aplanamos las caras de las 28 fichas para acceso ultrarrápido en el bucle interno
const TILE_A = new Int32Array(28);
const TILE_B = new Int32Array(28);
for (let i = 0; i < 28; i++) {
  TILE_A[i] = TILES[i][0];
  TILE_B[i] = TILES[i][1];
}

export class DominoSolver {
  constructor() {
    this.ttK0 = new Int32Array(TT_SIZE);
    this.ttK1 = new Int32Array(TT_SIZE);
    this.ttK2 = new Int32Array(TT_SIZE);
    this.ttK3 = new Int32Array(TT_SIZE);
    this.ttVal = new Uint16Array(TT_SIZE);
    this.nodesVisited = 0;
  }

  clear() {
    this.ttVal.fill(0);
    this.nodesVisited = 0;
  }

  getLegalMoves(hand, left, right) {
    const moves = [];
    if (left === -1) {
      let m = hand;
      while (m !== 0) {
        const tid = 31 - Math.clz32(m);
        moves.push([tid, -1, TILE_A[tid], TILE_B[tid]]);
        m ^= 1 << tid;
      }
      return moves;
    }

    let m = hand;
    while (m !== 0) {
      const tid = 31 - Math.clz32(m);
      const a = TILE_A[tid];
      const b = TILE_B[tid];

      if (a === left || b === left) {
        const newEnd = a === left ? b : a;
        const nl = newEnd <= right ? newEnd : right;
        const nr = newEnd <= right ? right : newEnd;
        moves.push([tid, left, nl, nr]);
      }

      if (left !== right && (a === right || b === right)) {
        const newEnd = a === right ? b : a;
        const nl = left <= newEnd ? left : newEnd;
        const nr = left <= newEnd ? newEnd : left;
        moves.push([tid, right, nl, nr]);
      }

      m ^= 1 << tid;
    }
    return moves;
  }

  minimax(h0, h1, h2, h3, left, right, turn, passes, alpha, beta) {
    this.nodesVisited++;

    // Empaquetado exacto de 128 bits sin colisiones falsas
    const k0 = (h0 | (passes << 28)) | 0;
    const k1 = (h1 | (turn << 28)) | 0;
    const k2 = (h2 | ((left + 1) << 28)) | 0;
    const k3 = (h3 | ((right + 1) << 28)) | 0;

    let hash =
      Math.imul(k0, 0x9e3779b1) ^
      Math.imul(k1, 0x85ebca77) ^
      Math.imul(k2, 0xc2b2ae3d) ^
      Math.imul(k3, 0x27d4eb2f);
    hash = (hash ^ (hash >>> 15)) & TT_MASK;

    const packed = this.ttVal[hash];
    if (
      packed !== 0 &&
      this.ttK0[hash] === k0 &&
      this.ttK1[hash] === k1 &&
      this.ttK2[hash] === k2 &&
      this.ttK3[hash] === k3
    ) {
      const flag = (packed & 3) - 1;
      const val = (packed >>> 2) - 512;
      if (flag === EXACT) return val;
      if (flag === LOWERBOUND) {
        if (val > alpha) alpha = val;
      } else if (flag === UPPERBOUND) {
        if (val < beta) beta = val;
      }
      if (alpha >= beta) return val;
    }

    const alphaOrig = alpha;
    const betaOrig = beta;

    const hand = turn === 0 ? h0 : turn === 1 ? h1 : turn === 2 ? h2 : h3;
    const nextTurn = (turn + 1) & 3;

    // Generar jugadas en línea para máxima velocidad
    let hasMove = false;
    const maximizing = turn === 0 || turn === 2;
    let bestVal = maximizing ? -INF : INF;

    if (left === -1) {
      let m = hand;
      while (m !== 0) {
        hasMove = true;
        const tid = 31 - Math.clz32(m);
        const bit = 1 << tid;
        m ^= bit;
        const newHand = hand ^ bit;

        const nh0 = turn === 0 ? newHand : h0;
        const nh1 = turn === 1 ? newHand : h1;
        const nh2 = turn === 2 ? newHand : h2;
        const nh3 = turn === 3 ? newHand : h3;

        const val =
          newHand === 0
            ? evaluateDomino([nh0, nh1, nh2, nh3], turn)
            : this.minimax(nh0, nh1, nh2, nh3, TILE_A[tid], TILE_B[tid], nextTurn, 0, alpha, beta);

        if (maximizing) {
          if (val > bestVal) bestVal = val;
          if (bestVal > alpha) alpha = bestVal;
        } else {
          if (val < bestVal) bestVal = val;
          if (bestVal < beta) beta = bestVal;
        }
        if (beta <= alpha) break;
      }
    } else {
      let m = hand;
      outer: while (m !== 0) {
        const tid = 31 - Math.clz32(m);
        const bit = 1 << tid;
        m ^= bit;
        const a = TILE_A[tid];
        const b = TILE_B[tid];

        // Rama 1: extremo izquierdo
        if (a === left || b === left) {
          hasMove = true;
          const newEnd = a === left ? b : a;
          const nl = newEnd <= right ? newEnd : right;
          const nr = newEnd <= right ? right : newEnd;
          const newHand = hand ^ bit;

          const nh0 = turn === 0 ? newHand : h0;
          const nh1 = turn === 1 ? newHand : h1;
          const nh2 = turn === 2 ? newHand : h2;
          const nh3 = turn === 3 ? newHand : h3;

          const val =
            newHand === 0
              ? evaluateDomino([nh0, nh1, nh2, nh3], turn)
              : this.minimax(nh0, nh1, nh2, nh3, nl, nr, nextTurn, 0, alpha, beta);

          if (maximizing) {
            if (val > bestVal) bestVal = val;
            if (bestVal > alpha) alpha = bestVal;
          } else {
            if (val < bestVal) bestVal = val;
            if (bestVal < beta) beta = bestVal;
          }
          if (beta <= alpha) break outer;
        }

        // Rama 2: extremo derecho (si es distinto del izquierdo)
        if (left !== right && (a === right || b === right)) {
          hasMove = true;
          const newEnd = a === right ? b : a;
          const nl = left <= newEnd ? left : newEnd;
          const nr = left <= newEnd ? newEnd : left;
          const newHand = hand ^ bit;

          const nh0 = turn === 0 ? newHand : h0;
          const nh1 = turn === 1 ? newHand : h1;
          const nh2 = turn === 2 ? newHand : h2;
          const nh3 = turn === 3 ? newHand : h3;

          const val =
            newHand === 0
              ? evaluateDomino([nh0, nh1, nh2, nh3], turn)
              : this.minimax(nh0, nh1, nh2, nh3, nl, nr, nextTurn, 0, alpha, beta);

          if (maximizing) {
            if (val > bestVal) bestVal = val;
            if (bestVal > alpha) alpha = bestVal;
          } else {
            if (val < bestVal) bestVal = val;
            if (bestVal < beta) beta = bestVal;
          }
          if (beta <= alpha) break outer;
        }
      }
    }

    if (!hasMove) {
      if (passes + 1 === 4) {
        return evaluateTranca([h0, h1, h2, h3]);
      }
      bestVal = this.minimax(h0, h1, h2, h3, left, right, nextTurn, passes + 1, alpha, beta);
    }

    let flag = EXACT;
    if (bestVal <= alphaOrig) flag = UPPERBOUND;
    else if (bestVal >= betaOrig) flag = LOWERBOUND;

    this.ttK0[hash] = k0;
    this.ttK1[hash] = k1;
    this.ttK2[hash] = k2;
    this.ttK3[hash] = k3;
    this.ttVal[hash] = ((bestVal + 512) << 2) | (flag + 1);

    return bestVal;
  }

  /**
   * Devuelve Array de { tid, extremo, peso } para cada jugada legal única.
   */
  evaluateMoves(hands, left, right, turn, passes = 0, onProgress = null) {
    let cLeft = left;
    let cRight = right;
    if (cLeft !== -1 && cRight !== -1 && cLeft > cRight) {
      const tmp = cLeft;
      cLeft = cRight;
      cRight = tmp;
    }

    const hand = hands[turn];
    const moves = this.getLegalMoves(hand, cLeft, cRight);
    const nextTurn = (turn + 1) & 3;
    const results = [];
    const total = moves.length;

    for (let i = 0; i < total; i++) {
      const [tid, endPlayed, nl, nr] = moves[i];
      const newHand = hand ^ (1 << tid);
      const nh = [hands[0], hands[1], hands[2], hands[3]];
      nh[turn] = newHand;

      const val =
        newHand === 0
          ? evaluateDomino(nh, turn)
          : this.minimax(nh[0], nh[1], nh[2], nh[3], nl, nr, nextTurn, 0, -INF, INF);

      results.push({ tid, extremo: endPlayed, peso: val });
      if (onProgress) {
        onProgress(i + 1, total, tid, val);
      }
    }
    return results;
  }
}
