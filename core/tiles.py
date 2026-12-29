from typing import Tuple

# 28 fichas ordenadas: ID 0 = (0,0), ..., ID 27 = (6,6)
TILES: Tuple[Tuple[int, int], ...] = tuple(
    (i, j) for i in range(7) for j in range(i, 7)
)

# Puntos de cada ficha indexados por ID
TILE_PIPS: Tuple[int, ...] = tuple(a + b for a, b in TILES)


def hand_pips(mask: int) -> int:
    """Suma los puntos de todas las fichas presentes en una máscara de 28 bits."""
    total = 0
    while mask:
        lsb = mask & -mask
        total += TILE_PIPS[lsb.bit_length() - 1]
        mask ^= lsb
    return total


def mask_to_list(mask: int) -> list[int]:
    """Convierte un bitmask en una lista de IDs de fichas."""
    ids = []
    while mask:
        lsb = mask & -mask
        ids.append(lsb.bit_length() - 1)
        mask ^= lsb
    return ids


def format_tile(tid: int) -> str:
    a, b = TILES[tid]
    return f"[{a}|{b}]"


def format_hand(mask: int) -> str:
    return " ".join(format_tile(tid) for tid in mask_to_list(mask))