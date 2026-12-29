import lmdb
from typing import Dict, Optional, Tuple
from storage.binary_codec import encode_state, encode_moves, decode_moves


class DominoLMDBStore:
    def __init__(self, db_path: str = "./domino_lmdb", map_size_mb: int = 1024) -> None:
        self.env = lmdb.open(
            db_path,
            map_size=map_size_mb * 1024 * 1024,
            subdir=True,
            lock=True,
            readahead=False,  # Mejor rendimiento para lecturas aleatorias
        )

    def save_state(
        self,
        hands: Tuple[int, int, int, int],
        left: int,
        right: int,
        turn: int,
        passes: int,
        moves: Dict[Tuple[int, int], int],
    ) -> None:
        """Guarda un único estado evaluado en LMDB."""
        key = encode_state(hands, left, right, turn, passes)
        val = encode_moves(moves)
        with self.env.begin(write=True) as txn:
            txn.put(key, val)

    def save_batch(self, batch: Dict[bytes, bytes]) -> None:
        """Guarda miles de pares (clave_12b, valor_binario) en una sola transacción."""
        with self.env.begin(write=True) as txn:
            for key, val in batch.items():
                txn.put(key, val)

    def get_moves(
        self,
        hands: Tuple[int, int, int, int],
        left: int,
        right: int,
        turn: int,
        passes: int,
    ) -> Optional[Dict[Tuple[int, int], int]]:
        """Consulta el peso de las jugadas legales para un estado exacto."""
        key = encode_state(hands, left, right, turn, passes)
        with self.env.begin(write=False) as txn:
            raw = txn.get(key)
        return decode_moves(raw) if raw is not None else None

    def count(self) -> int:
        """Devuelve la cantidad total de estados almacenados."""
        with self.env.begin(write=False) as txn:
            return txn.stat()["entries"]

    def close(self) -> None:
        self.env.close()


if __name__ == "__main__":
    import random
    import time
    from core.tiles import format_tile
    from core.solver import DominoSolver

    # 1. Generar una mano de prueba y evaluar las 7 salidas posibles del Jugador 0 (humano)
    random.seed(42)
    deck = list(range(28))
    random.shuffle(deck)

    hands_list = [0, 0, 0, 0]
    for i, tid in enumerate(deck):
        hands_list[i // 7] |= 1 << tid

    hands = tuple(hands_list)
    starter = 0

    solver = DominoSolver()
    pesos = solver.evaluate_moves(hands, -1, -1, starter)

    # 2. Guardar en LMDB y verificar tamaño binario
    store = DominoLMDBStore("./domino_lmdb_test", map_size_mb=64)
    key_bin = encode_state(hands, -1, -1, starter, 0)
    val_bin = encode_moves(pesos)
    store.save_batch({key_bin: val_bin})

    # 3. Leer de vuelta desde disco
    t0 = time.perf_counter()
    recuperado = store.get_moves(hands, -1, -1, starter, 0)
    elapsed_us = (time.perf_counter() - t0) * 1_000_000

    print(f"Clave guardada: {len(key_bin)} bytes ({key_bin.hex()})")
    print(f"Valor guardado: {len(val_bin)} bytes para {len(pesos)} salidas posibles")
    print(f"Lectura desde LMDB en {elapsed_us:.1f} microsegundos:")
    for (tid, end), w in recuperado.items():
        print(f"  Salir con {format_tile(tid)} (extremo {end}) -> {w:+d} pts")

    print(f"Total de estados en LMDB: {store.count()}")
    store.close()