from __future__ import annotations

import argparse
from concurrent.futures import ProcessPoolExecutor
import csv
import math
import os
from pathlib import Path
import random
import sys
import time
from typing import Any, Dict, List, Tuple

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from core.game import DominoGame, JugadaLegal, RegistroJugada
from core.rules import evaluate_domino, evaluate_tranca
from core.solver import DominoSolver
from core.tigre import analizar_mano_individual, elegir_jugada_tigre
from core.tiles import TILE_PIPS, TILES, mask_to_list


# ======================================================================
# 1. Combinatoria exacta del Dominó Doble-6 (28 fichas, 4 jugadores x 7)
# ======================================================================


def calcular_combinatoria_domino() -> Dict[str, int]:
    manos_1_jugador = math.comb(28, 7)
    combinaciones_pareja_14 = math.comb(28, 14)
    repartos_otras_21 = math.comb(21, 7) * math.comb(14, 7)
    repartos_4_jugadores_ordenados = manos_1_jugador * repartos_otras_21
    # Quitando simetría de rotaciones/asientos equivalentes (2 parejas x 2 asientos x 2 = 8? o 4! = 24)
    repartos_sin_orden_jugadores = repartos_4_jugadores_ordenados // math.factorial(4)
    return {
        "manos_7_fichas_1_jugador": manos_1_jugador,
        "combinaciones_14_fichas_pareja": combinaciones_pareja_14,
        "repartos_21_fichas_ocultas": repartos_otras_21,
        "repartos_totales_4_jugadores": repartos_4_jugadores_ordenados,
        "repartos_sin_etiquetas_asiento": repartos_sin_orden_jugadores,
    }


# ======================================================================
# 2. Simulador ultrarrápido de mano completa (información imperfecta)
# ======================================================================


def _repartir_semilla(semilla: int) -> Tuple[int, int, int, int]:
    rng = random.Random(semilla)
    mazo = list(range(28))
    rng.shuffle(mazo)
    h = [0, 0, 0, 0]
    for i, tid in enumerate(mazo):
        h[i // 7] |= 1 << tid
    return (h[0], h[1], h[2], h[3])


def _simular_mano_fast(
    hands_init: Tuple[int, int, int, int],
    modos: Tuple[str, str, str, str],
    rng_seed: int,
    salidor: int = 0,
) -> Tuple[int, str, int]:
    """
    Simula una mano completa sin overhead de objetos de BD.
    Devuelve `(puntaje_max, motivo_fin, turnos_colocados)`.
    """
    rng = random.Random(rng_seed)
    hands = list(hands_init)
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
                return evaluate_tranca((hands[0], hands[1], hands[2], hands[3])), "TRANCA", num_turno
            turn = (turn + 1) & 3
            continue

        modo = modos[turn]
        if len(opciones) == 1:
            elegida = opciones[0]
        elif modo == "tigre":
            elegida, _ = elegir_jugada_tigre(
                hand_mask=hand,
                jugador=turn,
                extremo_izq=extremo_izq,
                extremo_der=extremo_der,
                historial=historial,
                opciones=opciones,
            )
        elif modo == "heuristica":
            elegida = max(
                opciones,
                key=lambda j: (1 if j.ficha[0] == j.ficha[1] else 0, TILE_PIPS[j.ficha_id], j.ficha_id),
            )
        else:  # aleatoria
            elegida = rng.choice(opciones)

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
            return evaluate_domino((hands[0], hands[1], hands[2], hands[3]), turn), "DOMINO", num_turno

        turn = (turn + 1) & 3


def _worker_lote_duelo(args: Tuple[str, str, int, int, bool]) -> Dict[str, Any]:
    """Ejecuta un rango de semillas [inicio, fin) para un duelo (modo_a vs modo_b)."""
    modo_a, modo_b, seed_ini, seed_fin, duplicado = args
    n_manos = 0
    gana_a = 0
    pierde_a = 0
    empate = 0
    pts_a = 0
    pts_b = 0
    domino_cnt = 0
    tranca_cnt = 0
    suma_pts_sq = 0.0

    # Estadísticas desglosadas cuando modo_a == modo_b (análisis estructural)
    por_calidad: Dict[str, List[int]] = {
        "BUENO": [0, 0, 0],
        "REGULAR": [0, 0, 0],
        "MALO": [0, 0, 0],
    }
    por_dobles: Dict[int, List[int]] = {d: [0, 0, 0] for d in range(8)}
    por_fallas: Dict[int, List[int]] = {f: [0, 0, 0] for f in range(8)}
    recolectar_estructura = modo_a == modo_b and not duplicado

    for seed in range(seed_ini, seed_fin):
        hands = _repartir_semilla(seed)

        # Partida 1 (Ida): Pareja A es MAX (J0/J2, con salida); Pareja B es MIN (J1/J3)
        p1, mot1, _ = _simular_mano_fast(hands, (modo_a, modo_b, modo_a, modo_b), seed * 1009 + 1, salidor=0)
        n_manos += 1
        if mot1 == "DOMINO":
            domino_cnt += 1
        else:
            tranca_cnt += 1
        if p1 > 0:
            gana_a += 1
            pts_a += p1
        elif p1 < 0:
            pierde_a += 1
            pts_b += abs(p1)
        else:
            empate += 1
        suma_pts_sq += p1 * p1

        if recolectar_estructura:
            info = analizar_mano_individual(hands[0], es_salidor=True)
            cal = info["calidad"]
            n_dob = len(info["dobles"])
            n_fal = len(info["fallas"])
            for tabla, clave in ((por_calidad, cal), (por_dobles, n_dob), (por_fallas, n_fal)):
                tabla[clave][0] += 1
                if p1 > 0:
                    tabla[clave][1] += 1
                tabla[clave][2] += p1

        # Partida 2 (Vuelta duplicada): mismas 4 manos, pero B ocupa J0/J2 (con salida) y A ocupa J1/J3
        if duplicado:
            p2, mot2, _ = _simular_mano_fast(hands, (modo_b, modo_a, modo_b, modo_a), seed * 1009 + 2, salidor=0)
            p2_para_a = -p2
            n_manos += 1
            if mot2 == "DOMINO":
                domino_cnt += 1
            else:
                tranca_cnt += 1
            if p2_para_a > 0:
                gana_a += 1
                pts_a += p2_para_a
            elif p2_para_a < 0:
                pierde_a += 1
                pts_b += abs(p2_para_a)
            else:
                empate += 1
            suma_pts_sq += p2_para_a * p2_para_a

    return {
        "n_manos": n_manos,
        "gana_a": gana_a,
        "pierde_a": pierde_a,
        "empate": empate,
        "pts_a": pts_a,
        "pts_b": pts_b,
        "domino": domino_cnt,
        "tranca": tranca_cnt,
        "suma_pts_sq": suma_pts_sq,
        "por_calidad": por_calidad,
        "por_dobles": por_dobles,
        "por_fallas": por_fallas,
    }


def ejecutar_duelo_paralelo(
    modo_a: str,
    modo_b: str,
    n_repartos: int,
    duplicado: bool,
    workers: int,
) -> Dict[str, Any]:
    lote = max(1, math.ceil(n_repartos / workers))
    tareas = []
    for ini in range(1, n_repartos + 1, lote):
        fin = min(n_repartos + 1, ini + lote)
        tareas.append((modo_a, modo_b, ini, fin, duplicado))

    acum = {
        "n_manos": 0,
        "gana_a": 0,
        "pierde_a": 0,
        "empate": 0,
        "pts_a": 0,
        "pts_b": 0,
        "domino": 0,
        "tranca": 0,
        "suma_pts_sq": 0.0,
        "por_calidad": {"BUENO": [0, 0, 0], "REGULAR": [0, 0, 0], "MALO": [0, 0, 0]},
        "por_dobles": {d: [0, 0, 0] for d in range(8)},
        "por_fallas": {f: [0, 0, 0] for f in range(8)},
    }

    if workers <= 1:
        parciales = [_worker_lote_duelo(t) for t in tareas]
    else:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            parciales = list(pool.map(_worker_lote_duelo, tareas))

    for res in parciales:
        for k in ("n_manos", "gana_a", "pierde_a", "empate", "pts_a", "pts_b", "domino", "tranca", "suma_pts_sq"):
            acum[k] += res[k]
        for tname in ("por_calidad", "por_dobles", "por_fallas"):
            for clave, vals in res[tname].items():
                for i in range(3):
                    acum[tname][clave][i] += vals[i]

    n = acum["n_manos"]
    p_win = acum["gana_a"] / n
    ic95_win = 1.96 * math.sqrt(p_win * (1.0 - p_win) / n) * 100.0
    neto = (acum["pts_a"] - acum["pts_b"]) / n
    var_pts = max(0.0, (acum["suma_pts_sq"] / n) - neto * neto)
    ic95_pts = 1.96 * math.sqrt(var_pts / n)

    acum["pct_gana_a"] = round(p_win * 100.0, 2)
    acum["pct_pierde_a"] = round((acum["pierde_a"] / n) * 100.0, 2)
    acum["pct_empate"] = round((acum["empate"] / n) * 100.0, 2)
    acum["ic95_win_pct"] = round(ic95_win, 2)
    acum["neto_por_mano"] = round(neto, 2)
    acum["ic95_pts"] = round(ic95_pts, 2)
    acum["pct_domino"] = round((acum["domino"] / n) * 100.0, 2)
    acum["pct_tranca"] = round((acum["tranca"] / n) * 100.0, 2)
    return acum


def ejecutar_benchmark_minimax(n_manos_mm: int) -> List[Dict[str, Any]]:
    """Mide precisión óptima exacta y delta perdido/turno contra el Oráculo Minimax."""
    tot = {m: [0, 0, 0, 0] for m in ("tigre", "heuristica", "aleatoria")}
    for seed in range(1, n_manos_mm + 1):
        solver_shared = DominoSolver()
        for modo in ("tigre", "heuristica", "aleatoria"):
            tt_backup = dict(solver_shared.tt)
            g = DominoGame(
                jugador_humano=0,
                modos_ia={0: modo, 1: "tigre", 2: "tigre", 3: "tigre"},
                evaluar_humano=True,
                solver=solver_shared,
            )
            g.nueva_partida(semilla=seed)
            solver_shared.tt.update(tt_backup)
            while g.en_curso:
                g.jugar_turno_ia()
            r = g.resumen_partida()
            tot[modo][0] += r["turnos_evaluados"]
            tot[modo][1] += r["aciertos_optimos"]
            tot[modo][2] += sum(
                e["delta"] for e in r["evaluaciones_humano"] if e["opciones_legales"] > 1
            )
            tot[modo][3] += 1 if (r["puntaje_equipo_humano"] or 0) > 0 else 0

    filas = []
    for modo, (ev, opt, delta_sum, wins) in tot.items():
        filas.append(
            {
                "estrategia": modo,
                "manos": n_manos_mm,
                "turnos_evaluados": ev,
                "aciertos_optimos": opt,
                "precision_pct": round((opt / ev) * 100.0, 2) if ev else 0.0,
                "delta_promedio": round(delta_sum / ev, 2) if ev else 0.0,
                "manos_ganadas": wins,
            }
        )
    return filas


def exportar_csv(ruta: Path, filas_duelos: List[Dict[str, Any]]) -> None:
    campos = [
        "duelo",
        "duplicado",
        "manos_jugadas",
        "pct_gana_a",
        "ic95_win_pct",
        "pct_pierde_a",
        "pct_empate",
        "neto_pts_mano",
        "ic95_pts",
        "pts_favor_a",
        "pts_contra_b",
        "pct_domino",
        "pct_tranca",
    ]
    with ruta.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=campos)
        w.writeheader()
        w.writerows(filas_duelos)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Benchmark estadístico masivo de estrategias de Dominó (Duplicado + Combinatoria)"
    )
    parser.add_argument(
        "--repartos",
        type=int,
        default=5000,
        help="Número de reparticiones únicas por duelo (en modo duplicado = 2x manos; defecto: 5000 -> 10,000 manos/duelo)",
    )
    parser.add_argument(
        "--minimax",
        type=int,
        default=0,
        help="Opcional: número de manos completas a evaluar contra el Oráculo Minimax",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=max(1, min(8, (os.cpu_count() or 4))),
        help="Núcleos paralelos a utilizar",
    )
    parser.add_argument(
        "--csv",
        type=str,
        default="data/resultados_benchmark.csv",
        help="Archivo CSV de salida con los resultados",
    )
    args = parser.parse_args()

    t0 = time.perf_counter()
    comb = calcular_combinatoria_domino()
    print("=" * 78)
    print("1. COMBINATORIA EXACTA DEL DOMINÓ DOBLE-6 (28 FICHAS, 4 JUGADORES x 7)")
    print("=" * 78)
    print(f"  Manos distintas para 1 jugador  C(28,7)       : {comb['manos_7_fichas_1_jugador']:>22,}")
    print(f"  Combinaciones de pareja (14 f.) C(28,14)      : {comb['combinaciones_14_fichas_pareja']:>22,}")
    print(f"  Repartos posibles de las otras 21 fichas      : {comb['repartos_21_fichas_ocultas']:>22,}")
    print(f"  Repartos totales 4 jugadores 28!/(7!)^4       : {comb['repartos_totales_4_jugadores']:>22,}")
    print(f"  Repartos únicos sin orden de asientos (/24)   : {comb['repartos_sin_etiquetas_asiento']:>22,}")

    print("\n" + "=" * 78)
    print(
        f"2. TORNEO MASIVO DUPLICADO ({args.repartos:,} repartos x 2 = {args.repartos*2:,} manos/duelo "
        f"| {args.workers} núcleos)"
    )
    print("=" * 78)

    duelos_config = [
        ("tigre", "heuristica", True, "Tigre vs Heurística (duplicado)"),
        ("tigre", "aleatoria", True, "Tigre vs Aleatoria (duplicado)"),
        ("heuristica", "aleatoria", True, "Heurística vs Aleatoria (duplicado)"),
        ("tigre", "tigre", False, "Tigre (salidor) vs Tigre (espejo)"),
    ]

    filas_csv: List[Dict[str, Any]] = []
    res_espejo: Dict[str, Any] = {}

    for m_a, m_b, dup, etiqueta in duelos_config:
        n_rep = args.repartos if dup else args.repartos * 2
        td = time.perf_counter()
        res = ejecutar_duelo_paralelo(m_a, m_b, n_rep, duplicado=dup, workers=args.workers)
        dt = time.perf_counter() - td
        if not dup:
            res_espejo = res

        print(
            f"\n  [{etiqueta}] — {res['n_manos']:,} manos en {dt:.2f}s\n"
            f"    Gana {m_a.upper():<10}: {res['pct_gana_a']:5.2f}% ± {res['ic95_win_pct']:.2f}%  |  "
            f"Pierde: {res['pct_pierde_a']:5.2f}%  |  Empate: {res['pct_empate']:4.2f}%\n"
            f"    Margen neto    : {res['neto_por_mano']:+6.2f} ± {res['ic95_pts']:.2f} pts/mano  "
            f"(Total: {res['pts_a']:,} vs {res['pts_b']:,} pts)\n"
            f"    Cierre de mano : Dominó {res['pct_domino']:.1f}%  |  Tranca {res['pct_tranca']:.1f}%"
        )

        filas_csv.append(
            {
                "duelo": etiqueta,
                "duplicado": "SI" if dup else "NO",
                "manos_jugadas": res["n_manos"],
                "pct_gana_a": res["pct_gana_a"],
                "ic95_win_pct": res["ic95_win_pct"],
                "pct_pierde_a": res["pct_pierde_a"],
                "pct_empate": res["pct_empate"],
                "neto_pts_mano": res["neto_por_mano"],
                "ic95_pts": res["ic95_pts"],
                "pts_favor_a": res["pts_a"],
                "pts_contra_b": res["pts_b"],
                "pct_domino": res["pct_domino"],
                "pct_tranca": res["pct_tranca"],
            }
        )

    # Desglose estructural sobre las 10,000 manos espejo Tigre vs Tigre
    if res_espejo:
        print("\n" + "=" * 78)
        print(f"3. IMPACTO ESTRUCTURAL DE LA MANO INICIAL ({res_espejo['n_manos']:,} MANOS TIGRE vs TIGRE)")
        print("=" * 78)
        print("  a) Según Clasificación del Tigre de Carayaca:")
        for cal in ("BUENO", "REGULAR", "MALO"):
            tot, w, sp = res_espejo["por_calidad"][cal]
            if tot:
                print(
                    f"     {cal:<8}: {tot:5,d} manos ({tot/res_espejo['n_manos']*100:5.1f}%) | "
                    f"Gana: {w/tot*100:5.2f}% | Promedio: {sp/tot:+6.2f} pts/mano"
                )
        print("\n  b) Según Cantidad de Dobles en tu mano:")
        for d in range(8):
            tot, w, sp = res_espejo["por_dobles"][d]
            if tot >= 10:
                print(
                    f"     {d} doble(s): {tot:5,d} manos ({tot/res_espejo['n_manos']*100:5.1f}%) | "
                    f"Gana: {w/tot*100:5.2f}% | Promedio: {sp/tot:+6.2f} pts/mano"
                )
        print("\n  c) Según Cantidad de Fallas en tu mano:")
        for f in range(8):
            tot, w, sp = res_espejo["por_fallas"][f]
            if tot >= 10:
                print(
                    f"     {f} falla(s): {tot:5,d} manos ({tot/res_espejo['n_manos']*100:5.1f}%) | "
                    f"Gana: {w/tot*100:5.2f}% | Promedio: {sp/tot:+6.2f} pts/mano"
                )

    if args.minimax > 0:
        print("\n" + "=" * 78)
        print(f"4. PRECISIÓN Y DELTA CONTRA EL ORÁCULO MINIMAX ({args.minimax} MANOS COMPLETAS)")
        print("=" * 78)
        for fila in ejecutar_benchmark_minimax(args.minimax):
            print(
                f"  {fila['estrategia'].upper():<10}: Precisión óptima {fila['precision_pct']:5.2f}% "
                f"({fila['aciertos_optimos']}/{fila['turnos_evaluados']}) | "
                f"Delta promedio: {fila['delta_promedio']:5.2f} pts/turno"
            )

    ruta_csv = Path(args.csv)
    ruta_csv.parent.mkdir(parents=True, exist_ok=True)
    exportar_csv(ruta_csv, filas_csv)
    print("\n" + "=" * 78)
    print(f"Benchmark finalizado en {time.perf_counter() - t0:.2f}s | CSV exportado: {ruta_csv.resolve()}")
    print("=" * 78)


if __name__ == "__main__":
    main()
