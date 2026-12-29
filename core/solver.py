import random
import time
from typing import Any, Callable, Dict, List, Optional, Tuple
from core.tiles import TILES, format_tile, format_hand
from core.rules import is_max_player, evaluate_domino, evaluate_tranca

EXACT = 0
LOWERBOUND = 1
UPPERBOUND = 2
INF = 10_000


class DominoSolver:
    def __init__(self) -> None:
        # Clave: (hands, left, right, turn, passes) -> (valor, tipo_cota)
        self.tt: Dict[Tuple, Tuple[int, int]] = {}
        self.nodes_visited: int = 0

    def get_legal_moves(
        self, hand: int, left: int, right: int
    ) -> List[Tuple[int, int, int, int]]:
        """
        Devuelve lista de tuplas: (tile_id, extremo_jugado, nuevo_left, nuevo_right).
        Si la mesa está vacía (left == -1), cualquier ficha de la mano es válida para salir.
        Itera desde las fichas más altas hacia las más bajas para acelerar la poda Alfa-Beta.
        """
        moves = []

        if left == -1:
            m = hand
            while m:
                tid = m.bit_length() - 1
                a, b = TILES[tid]
                moves.append((tid, -1, a, b))
                m ^= 1 << tid
            return moves

        m = hand
        while m:
            tid = m.bit_length() - 1
            a, b = TILES[tid]

            # Intentar jugar por el extremo izquierdo
            if a == left or b == left:
                new_end = b if a == left else a
                nl, nr = (new_end, right) if new_end <= right else (right, new_end)
                moves.append((tid, left, nl, nr))

            # Intentar jugar por el extremo derecho (solo si es distinto al izquierdo)
            if left != right and (a == right or b == right):
                new_end = b if a == right else a
                nl, nr = (left, new_end) if left <= new_end else (new_end, left)
                moves.append((tid, right, nl, nr))

            m ^= 1 << tid

        return moves

    def minimax(
        self,
        hands: Tuple[int, int, int, int],
        left: int,
        right: int,
        turn: int,
        passes: int,
        alpha: int = -INF,
        beta: int = INF,
    ) -> int:
        self.nodes_visited += 1
        state_key = (hands, left, right, turn, passes)

        # 1. Consulta en Tabla de Transposición
        cached = self.tt.get(state_key)
        if cached is not None:
            val, flag = cached
            if flag == EXACT:
                return val
            if flag == LOWERBOUND:
                alpha = max(alpha, val)
            elif flag == UPPERBOUND:
                beta = min(beta, val)
            if alpha >= beta:
                return val

        alpha_orig = alpha
        beta_orig = beta

        # 2. Generar jugadas legales
        hand = hands[turn]
        moves = self.get_legal_moves(hand, left, right)
        next_turn = (turn + 1) & 3

        # 3. Caso de Paso o Tranca
        if not moves:
            if passes + 1 == 4:
                return evaluate_tranca(hands)
            val = self.minimax(hands, left, right, next_turn, passes + 1, alpha, beta)
            if val <= alpha_orig:
                flag = UPPERBOUND
            elif val >= beta_orig:
                flag = LOWERBOUND
            else:
                flag = EXACT
            self.tt[state_key] = (val, flag)
            return val

        # 4. Expansión Minimax con Poda Alfa-Beta
        maximizing = is_max_player(turn)
        best_val = -INF if maximizing else INF

        for tid, _, nl, nr in moves:
            new_hand = hand ^ (1 << tid)
            new_hands = list(hands)
            new_hands[turn] = new_hand
            new_hands_tuple = tuple(new_hands)

            if new_hand == 0:
                val = evaluate_domino(new_hands_tuple, turn)
            else:
                val = self.minimax(new_hands_tuple, nl, nr, next_turn, 0, alpha, beta)

            if maximizing:
                if val > best_val:
                    best_val = val
                if best_val > alpha:
                    alpha = best_val
            else:
                if val < best_val:
                    best_val = val
                if best_val < beta:
                    beta = best_val

            if beta <= alpha:
                break

        # 5. Guardar en Tabla de Transposición
        if best_val <= alpha_orig:
            flag = UPPERBOUND
        elif best_val >= beta_orig:
            flag = LOWERBOUND
        else:
            flag = EXACT

        self.tt[state_key] = (best_val, flag)
        return best_val

    def evaluate_moves(
        self,
        hands: Tuple[int, int, int, int],
        left: int,
        right: int,
        turn: int,
        passes: int = 0,
        on_progress: Optional[Callable[[int, int, int, int], None]] = None,
        cancel_event: Optional[Any] = None,
    ) -> Dict[Tuple[int, int], int]:
        """
        Calcula el peso EXACTO de cada jugada legal disponible en el turno actual.
        Devuelve: {(tile_id, extremo_jugado): peso_en_puntos}
        """
        hand = hands[turn]
        moves = self.get_legal_moves(hand, left, right)
        next_turn = (turn + 1) & 3
        results: Dict[Tuple[int, int], int] = {}
        total = len(moves)

        for idx, (tid, end_played, nl, nr) in enumerate(moves, start=1):
            if cancel_event is not None and cancel_event.is_set():
                return results

            new_hand = hand ^ (1 << tid)
            new_hands = list(hands)
            new_hands[turn] = new_hand
            new_hands_tuple = tuple(new_hands)

            if new_hand == 0:
                val = evaluate_domino(new_hands_tuple, turn)
            else:
                val = self.minimax(new_hands_tuple, nl, nr, next_turn, 0, -INF, INF)

            results[(tid, end_played)] = val
            if on_progress is not None:
                on_progress(idx, total, tid, val)

        return results


if __name__ == "__main__":
    # Prueba rápida: siempre sale el Jugador 0 (humano) con salida libre entre sus 7 fichas
    random.seed(42)
    deck = list(range(28))
    random.shuffle(deck)

    hands_list = [0, 0, 0, 0]
    for i, tid in enumerate(deck):
        hands_list[i // 7] |= 1 << tid

    hands = tuple(hands_list)
    starter = 0
    print(f"Sale el Jugador {starter} (salida libre)")
    for p in range(4):
        print(f"  J{p}: {format_hand(hands[p])}")

    solver = DominoSolver()
    t0 = time.perf_counter()
    pesos = solver.evaluate_moves(hands, -1, -1, starter)
    elapsed = time.perf_counter() - t0

    print(f"\nEvaluación de las 7 salidas posibles para Jugador {starter} en {elapsed:.3f}s:")
    print(f"Nodos visitados: {solver.nodes_visited:,} | Estados cacheados: {len(solver.tt):,}")
    for (tid, _), peso in sorted(pesos.items(), key=lambda x: x[1], reverse=is_max_player(starter)):
        print(f"  Salir con {format_tile(tid)} -> Peso: {peso:+d} pts")