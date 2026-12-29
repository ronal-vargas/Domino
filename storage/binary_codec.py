import struct
from typing import Dict, Tuple

# Formato binario por jugada: 1 byte (tile_id + extremo) + 2 bytes (peso con signo)
MOVE_STRUCT = struct.Struct(">Bh")


def encode_state(
    hands: Tuple[int, int, int, int],
    left: int,
    right: int,
    turn: int,
    passes: int,
) -> bytes:
    """Codifica un estado completo del juego en exactamente 12 bytes."""
    key_int = 0
    h0, h1, h2, h3 = hands

    for tid in range(28):
        bit = 1 << tid
        if h0 & bit:
            loc = 0
        elif h1 & bit:
            loc = 1
        elif h2 & bit:
            loc = 2
        elif h3 & bit:
            loc = 3
        else:
            loc = 4  # Ficha ya jugada en la mesa
        key_int |= loc << (tid * 3)

    if left != -1 and right != -1 and left > right:
        left, right = right, left

    enc_left = 7 if left == -1 else left
    enc_right = 7 if right == -1 else right

    key_int |= enc_left << 84
    key_int |= enc_right << 87
    key_int |= (turn & 0b11) << 90
    key_int |= (passes & 0b11) << 92

    return key_int.to_bytes(12, byteorder="big")


def decode_state(data: bytes) -> Tuple[Tuple[int, int, int, int], int, int, int, int]:
    """Recupera (hands, left, right, turn, passes) desde los 12 bytes."""
    key_int = int.from_bytes(data, byteorder="big")
    hands = [0, 0, 0, 0]

    for tid in range(28):
        loc = (key_int >> (tid * 3)) & 0b111
        if loc < 4:
            hands[loc] |= 1 << tid

    enc_left = (key_int >> 84) & 0b111
    enc_right = (key_int >> 87) & 0b111
    left = -1 if enc_left == 7 else enc_left
    right = -1 if enc_right == 7 else enc_right
    turn = (key_int >> 90) & 0b11
    passes = (key_int >> 92) & 0b11

    return (hands[0], hands[1], hands[2], hands[3]), left, right, turn, passes


def encode_moves(moves: Dict[Tuple[int, int], int]) -> bytes:
    """Empaqueta {(tile_id, extremo_jugado): peso} en 3 bytes por jugada."""
    buf = bytearray()
    for (tid, end_played), weight in moves.items():
        enc_end = 7 if end_played == -1 else end_played
        move_byte = (tid << 3) | (enc_end & 0b111)
        buf.extend(MOVE_STRUCT.pack(move_byte, weight))
    return bytes(buf)


def decode_moves(data: bytes) -> Dict[Tuple[int, int], int]:
    """Desempaqueta los bytes de LMDB a {(tile_id, extremo_jugado): peso}."""
    moves: Dict[Tuple[int, int], int] = {}
    for move_byte, weight in MOVE_STRUCT.iter_unpack(data):
        tid = move_byte >> 3
        enc_end = move_byte & 0b111
        end_played = -1 if enc_end == 7 else enc_end
        moves[(tid, end_played)] = weight
    return moves