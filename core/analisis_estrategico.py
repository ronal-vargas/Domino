from __future__ import annotations

import random
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from core.rules import evaluate_domino, evaluate_tranca, is_max_player
from core.solver import DominoSolver
from core.tigre import elegir_jugada_tigre
from core.tiles import TILES, format_tile, mask_to_list


def _simular_mano_rapida_tigre(
    hands_iniciales: Tuple[int, int, int, int],
    salidor: int = 0,
    ficha_apertura_forzada: Optional[int] = None,
) -> int:
    """
    Simula una mano completa donde los 4 jugadores usan `elegir_jugada_tigre`
    (información imperfecta pura). Devuelve el puntaje desde la perspectiva de MAX (J0/J2).
    """
    from core.game import JugadaLegal, RegistroJugada

    hands = list(hands_iniciales)
    extremo_izq = -1
    extremo_der = -1
    turn = salidor
    passes = 0
    num_turno = 0
    historial: List[RegistroJugada] = []

    while True:
        hand = hands[turn]
        opciones: List[JugadaLegal] = []

        if extremo_izq == -1:
            if ficha_apertura_forzada is not None and turn == salidor:
                a, b = TILES[ficha_apertura_forzada]
                opciones.append(
                    JugadaLegal(ficha_apertura_forzada, (a, b), "centro", -1, (a, b), a, b)
                )
            else:
                for tid in mask_to_list(hand):
                    a, b = TILES[tid]
                    opciones.append(JugadaLegal(tid, (a, b), "centro", -1, (a, b), a, b))
        else:
            vistas = set()
            for tid in mask_to_list(hand):
                a, b = TILES[tid]
                if a == extremo_izq or b == extremo_izq:
                    clave = (tid, extremo_izq)
                    if clave not in vistas:
                        vistas.add(clave)
                        ni = b if a == extremo_izq else a
                        opciones.append(
                            JugadaLegal(tid, (a, b), "izquierda", extremo_izq, (ni, extremo_izq), ni, extremo_der)
                        )
                if a == extremo_der or b == extremo_der:
                    clave = (tid, extremo_der)
                    if clave not in vistas:
                        vistas.add(clave)
                        nd = b if a == extremo_der else a
                        opciones.append(
                            JugadaLegal(tid, (a, b), "derecha", extremo_der, (extremo_der, nd), extremo_izq, nd)
                        )

        if not opciones:
            passes += 1
            historial.append(
                RegistroJugada(
                    indice_evento=len(historial) + 1,
                    numero_turno=None,
                    jugador=turn,
                    es_paso=True,
                    ficha_id=None,
                    orientacion=None,
                    lado="paso",
                    extremo_jugado=None,
                    extremo_izq=extremo_izq,
                    extremo_der=extremo_der,
                )
            )
            if passes == 4:
                return evaluate_tranca((hands[0], hands[1], hands[2], hands[3]))
            turn = (turn + 1) & 3
            continue

        if len(opciones) == 1:
            elegida = opciones[0]
        else:
            elegida, _ = elegir_jugada_tigre(
                hand_mask=hand,
                jugador=turn,
                extremo_izq=extremo_izq,
                extremo_der=extremo_der,
                historial=historial,
                opciones=opciones,
            )

        num_turno += 1
        hands[turn] ^= 1 << elegida.ficha_id
        extremo_izq = elegida.nuevo_izq
        extremo_der = elegida.nuevo_der
        passes = 0

        historial.append(
            RegistroJugada(
                indice_evento=len(historial) + 1,
                numero_turno=num_turno,
                jugador=turn,
                es_paso=False,
                ficha_id=elegida.ficha_id,
                orientacion=elegida.orientacion,
                lado=elegida.lado,
                extremo_jugado=elegida.extremo_jugado,
                extremo_izq=extremo_izq,
                extremo_der=extremo_der,
            )
        )

        if hands[turn] == 0:
            return evaluate_domino((hands[0], hands[1], hands[2], hands[3]), turn)

        turn = (turn + 1) & 3


def calcular_probabilidades_mano(
    hands: Tuple[int, int, int, int],
    salidor: int = 0,
    solver: Optional[DominoSolver] = None,
    lmdb_store: Optional[Any] = None,
    n_simulaciones_mc: int = 120,
    on_progress: Optional[Callable[[float, str], None]] = None,
    cancel_event: Optional[Any] = None,
) -> Optional[Dict[str, Any]]:
    """
    Precalcula al inicio de la mano (reportando progreso 0.0 -> 1.0):
      1) Minimax exacto para las 7 salidas posibles (dejando caliente `solver.tt` y LMDB).
      2) Simulaciones con estrategia Tigre de Carayaca para las 7 salidas en esta repartición.
      3) Simulación Monte Carlo (N escenarios aleatorios de las 21 fichas ocultas) fijando
         la mano del salidor para estimar el % real de ganar o perder usando Tigre.
    """
    t0 = time.perf_counter()
    if solver is None:
        solver = DominoSolver()

    signo = 1 if is_max_player(salidor) else -1
    fichas_salidor = mask_to_list(hands[salidor])
    n_salidas = max(1, len(fichas_salidor))

    def _reportar(frac: float, msg: str) -> None:
        if on_progress is not None:
            on_progress(max(0.0, min(1.0, frac)), msg)

    def _cancelado() -> bool:
        return cancel_event is not None and cancel_event.is_set()

    # ------------------------------------------------------------------
    # Fase 1 (0% -> 70%): Pre-cálculo Minimax exacto de las 7 salidas
    # ------------------------------------------------------------------
    _reportar(0.04, "Minimax: analizando salidas iniciales (0/7)...")
    pesos_mm: Optional[Dict[Tuple[int, int], int]] = None

    if lmdb_store is not None:
        pesos_mm = lmdb_store.get_moves(hands, -1, -1, salidor, 0)
        if pesos_mm is not None:
            _reportar(0.70, "Minimax: 7 salidas recuperadas desde caché LMDB.")

    if pesos_mm is None:
        def _cb_mm(idx: int, total: int, tid: int, val: int) -> None:
            frac = 0.05 + (idx / max(1, total)) * 0.65
            val_h = val * signo
            _reportar(
                frac,
                f"Minimax: salida {format_tile(tid)} -> {val_h:+d} pts ({idx}/{total})",
            )

        pesos_mm = solver.evaluate_moves(
            hands,
            -1,
            -1,
            salidor,
            0,
            on_progress=_cb_mm,
            cancel_event=cancel_event,
        )
        if _cancelado():
            return None
        if lmdb_store is not None and len(pesos_mm) == n_salidas:
            lmdb_store.save_state(hands, -1, -1, salidor, 0, pesos_mm)

    if _cancelado():
        return None

    # ------------------------------------------------------------------
    # Fase 2 (70% -> 82%): Estrategia Tigre sobre esta misma repartición
    # ------------------------------------------------------------------
    _reportar(0.74, "Tigre de Carayaca: simulando las 7 salidas en esta mesa...")
    from core.game import JugadaLegal

    ops_apertura = [
        JugadaLegal(tid, TILES[tid], "centro", -1, TILES[tid], TILES[tid][0], TILES[tid][1])
        for tid in fichas_salidor
    ]
    op_tigre_pref, razon_salida_tigre = elegir_jugada_tigre(
        hand_mask=hands[salidor],
        jugador=salidor,
        extremo_izq=-1,
        extremo_der=-1,
        historial=[],
        opciones=ops_apertura,
    )

    resultados_tigre_mesa: Dict[int, int] = {}
    for idx, tid in enumerate(fichas_salidor, start=1):
        if _cancelado():
            return None
        res_max = _simular_mano_rapida_tigre(hands, salidor=salidor, ficha_apertura_forzada=tid)
        resultados_tigre_mesa[tid] = res_max * signo
        _reportar(
            0.74 + (idx / n_salidas) * 0.08,
            f"Tigre en mesa: salida {format_tile(tid)} -> {resultados_tigre_mesa[tid]:+d} pts ({idx}/{n_salidas})",
        )

    # ------------------------------------------------------------------
    # Fase 3 (82% -> 100%): Monte Carlo con las 7 fichas de J0 fijas
    # ------------------------------------------------------------------
    _reportar(0.83, f"Monte Carlo (0/{n_simulaciones_mc}): estimando probabilidad real de tu mano...")
    otras_21 = [tid for tid in range(28) if not (hands[salidor] & (1 << tid))]
    rng = random.Random(hands[salidor] ^ 0x5A3C9)

    mc_ganadas = 0
    mc_perdidas = 0
    mc_empates = 0
    mc_suma_pts = 0

    otros_jugadores = [p for p in range(4) if p != salidor]
    for sim_i in range(1, n_simulaciones_mc + 1):
        if _cancelado():
            return None
        rng.shuffle(otras_21)
        h_sim = [0, 0, 0, 0]
        h_sim[salidor] = hands[salidor]
        for k, tid in enumerate(otras_21):
            p_dest = otros_jugadores[k // 7]
            h_sim[p_dest] |= 1 << tid

        pts_h = _simular_mano_rapida_tigre(tuple(h_sim), salidor=salidor) * signo
        mc_suma_pts += pts_h
        if pts_h > 0:
            mc_ganadas += 1
        elif pts_h < 0:
            mc_perdidas += 1
        else:
            mc_empates += 1

        if sim_i % 20 == 0 or sim_i == n_simulaciones_mc:
            frac = 0.83 + (sim_i / n_simulaciones_mc) * 0.16
            _reportar(
                frac,
                f"Monte Carlo ({sim_i}/{n_simulaciones_mc}): simulando escenarios ocultos con Tigre...",
            )

    # ------------------------------------------------------------------
    # Consolidar estadísticas Minimax vs Tigre
    # ------------------------------------------------------------------
    pesos_mm_h = {tid: val * signo for (tid, _), val in pesos_mm.items()}
    mejor_tid_mm, mejor_peso_mm = max(pesos_mm_h.items(), key=lambda x: x[1])
    peor_tid_mm, peor_peso_mm = min(pesos_mm_h.items(), key=lambda x: x[1])

    ganan_mm = sum(1 for v in pesos_mm_h.values() if v > 0)
    pierden_mm = sum(1 for v in pesos_mm_h.values() if v < 0)
    empatan_mm = sum(1 for v in pesos_mm_h.values() if v == 0)
    prom_mm = round(sum(pesos_mm_h.values()) / n_salidas, 1)

    ganan_tg = sum(1 for v in resultados_tigre_mesa.values() if v > 0)
    pierden_tg = sum(1 for v in resultados_tigre_mesa.values() if v < 0)
    empatan_tg = sum(1 for v in resultados_tigre_mesa.values() if v == 0)
    prom_tg = round(sum(resultados_tigre_mesa.values()) / n_salidas, 1)
    peso_salida_tigre = resultados_tigre_mesa[op_tigre_pref.ficha_id]

    mc_pct_ganar = round((mc_ganadas / n_simulaciones_mc) * 100, 1)
    mc_pct_perder = round((mc_perdidas / n_simulaciones_mc) * 100, 1)
    mc_pct_empate = round((mc_empates / n_simulaciones_mc) * 100, 1)
    mc_prom_pts = round(mc_suma_pts / n_simulaciones_mc, 1)

    comparativa_salidas = []
    for tid, w_mm in sorted(pesos_mm_h.items(), key=lambda x: x[1], reverse=True):
        comparativa_salidas.append(
            {
                "ficha_id": tid,
                "ficha_txt": format_tile(tid),
                "peso_minimax": w_mm,
                "peso_tigre": resultados_tigre_mesa[tid],
                "es_optima_minimax": w_mm == mejor_peso_mm,
                "es_salida_tigre": tid == op_tigre_pref.ficha_id,
            }
        )

    elapsed = round(time.perf_counter() - t0, 2)
    _reportar(1.0, f"Cálculos listos en {elapsed:.2f}s.")

    return {
        "tiempo_calculo_s": elapsed,
        "minimax": {
            "mejor_ficha_id": mejor_tid_mm,
            "mejor_ficha_txt": format_tile(mejor_tid_mm),
            "mejor_peso": mejor_peso_mm,
            "peor_ficha_txt": format_tile(peor_tid_mm),
            "peor_peso": peor_peso_mm,
            "promedio_salidas": prom_mm,
            "salidas_ganadoras": ganan_mm,
            "salidas_perdedoras": pierden_mm,
            "salidas_empate": empatan_mm,
            "total_salidas": n_salidas,
            "pct_ganar_salidas": round((ganan_mm / n_salidas) * 100, 1),
            "pct_perder_salidas": round((pierden_mm / n_salidas) * 100, 1),
            "pct_empate_salidas": round((empatan_mm / n_salidas) * 100, 1),
            "optimo_pct_ganar": 100.0 if mejor_peso_mm > 0 else 0.0,
            "optimo_pct_perder": 100.0 if mejor_peso_mm < 0 else 0.0,
            "veredicto": (
                f"GANABLE ({mejor_peso_mm:+d} pts)"
                if mejor_peso_mm > 0
                else (f"PERDIDA ({mejor_peso_mm:+d} pts)" if mejor_peso_mm < 0 else "EMPATE (0 pts)")
            ),
        },
        "tigre_mesa": {
            "salida_ficha_id": op_tigre_pref.ficha_id,
            "salida_ficha_txt": format_tile(op_tigre_pref.ficha_id),
            "razon_salida": razon_salida_tigre,
            "peso_salida_elegida": peso_salida_tigre,
            "promedio_salidas": prom_tg,
            "salidas_ganadoras": ganan_tg,
            "salidas_perdedoras": pierden_tg,
            "salidas_empate": empatan_tg,
            "total_salidas": n_salidas,
            "pct_ganar_salidas": round((ganan_tg / n_salidas) * 100, 1),
            "pct_perder_salidas": round((pierden_tg / n_salidas) * 100, 1),
            "pct_empate_salidas": round((empatan_tg / n_salidas) * 100, 1),
            "veredicto": (
                f"GANA ({peso_salida_tigre:+d} pts)"
                if peso_salida_tigre > 0
                else (f"PIERDE ({peso_salida_tigre:+d} pts)" if peso_salida_tigre < 0 else "EMPATE (0 pts)")
            ),
        },
        "tigre_montecarlo": {
            "simulaciones": n_simulaciones_mc,
            "ganadas": mc_ganadas,
            "perdidas": mc_perdidas,
            "empates": mc_empates,
            "pct_ganar": mc_pct_ganar,
            "pct_perder": mc_pct_perder,
            "pct_empate": mc_pct_empate,
            "promedio_pts": mc_prom_pts,
        },
        "comparativa_salidas": comparativa_salidas,
    }
