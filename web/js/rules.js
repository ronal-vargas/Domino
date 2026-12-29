import { handPips } from "./tiles.js";

export function isMaxPlayer(player) {
  // Jugadores 0 y 2 son tu pareja (MAX); 1 y 3 son rivales (MIN)
  return player === 0 || player === 2;
}

export function evaluateDomino(hands, winner) {
  if (isMaxPlayer(winner)) {
    return handPips(hands[1]) + handPips(hands[3]);
  }
  return -(handPips(hands[0]) + handPips(hands[2]));
}

export function evaluateTranca(hands) {
  const ptsMax = handPips(hands[0]) + handPips(hands[2]);
  const ptsMin = handPips(hands[1]) + handPips(hands[3]);
  if (ptsMax < ptsMin) return ptsMin;
  if (ptsMin < ptsMax) return -ptsMax;
  return 0;
}

export function clasificarJugada(delta, opcionesLegales) {
  if (opcionesLegales <= 1) return "FORZADA";
  if (delta === 0) return "OPTIMA";
  if (delta <= 5) return "BUENA";
  if (delta <= 15) return "IMPRECISION";
  return "ERROR_GRAVE";
}
