from typing import Tuple
from core.tiles import hand_pips


def is_max_player(player: int) -> bool:
    """Jugadores 0 y 2 son tu equipo (MAX); 1 y 3 son rivales (MIN)."""
    return player == 0 or player == 2


def evaluate_domino(hands: Tuple[int, int, int, int], winner: int) -> int:
    """Peso exacto cuando un jugador se queda sin fichas."""
    if is_max_player(winner):
        return hand_pips(hands[1]) + hand_pips(hands[3])
    return -(hand_pips(hands[0]) + hand_pips(hands[2]))


def evaluate_tranca(hands: Tuple[int, int, int, int]) -> int:
    """Peso exacto cuando ocurren 4 pasos consecutivos."""
    pts_max = hand_pips(hands[0]) + hand_pips(hands[2])
    pts_min = hand_pips(hands[1]) + hand_pips(hands[3])

    if pts_max < pts_min:
        return pts_min
    if pts_min < pts_max:
        return -pts_max
    return 0


def clasificar_jugada(delta: int, opciones_legales: int) -> str:
    """Clasifica la calidad de la decisión según los puntos perdidos (delta)."""
    if opciones_legales <= 1:
        return "FORZADA"
    if delta == 0:
        return "OPTIMA"
    if delta <= 5:
        return "BUENA"
    if delta <= 15:
        return "IMPRECISION"
    return "ERROR_GRAVE"