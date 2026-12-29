import pymysql
from pymysql.cursors import DictCursor
from typing import Any, Dict, Optional, Tuple
from core.rules import clasificar_jugada, is_max_player
from core.solver import DominoSolver
from storage.binary_codec import encode_state
from storage.lmdb_store import DominoLMDBStore


class DominoMySQLRepo:
    def __init__(
        self,
        host: str = "127.0.0.1",
        user: str = "root",
        password: str = "",
        database: str = "domino_analyzer",
        port: int = 3306,
    ) -> None:
        self.config = {
            "host": host,
            "user": user,
            "password": password,
            "database": database,
            "port": port,
            "charset": "utf8mb4",
            "cursorclass": DictCursor,
            "autocommit": False,
        }

    def _connect(self, include_db: bool = True):
        cfg = dict(self.config)
        if not include_db:
            cfg.pop("database", None)
        return pymysql.connect(**cfg)

    def inicializar_esquema(self, schema_path: str = "storage/schema.sql") -> None:
        """Aplica storage/schema.sql sentencia por sentencia (idempotente)."""
        from pathlib import Path

        sql_text = Path(schema_path).read_text(encoding="utf-8")
        sentencias = [stmt.strip() for stmt in sql_text.split(";") if stmt.strip()]

        conn = self._connect(include_db=False)
        try:
            with conn.cursor() as cur:
                for stmt in sentencias:
                    cur.execute(stmt)
            conn.commit()
        finally:
            conn.close()

    def crear_partida(
        self,
        jugador_nombre: str,
        hands: Tuple[int, int, int, int],
        left: int,
        right: int,
        turn: int,
        semilla: Optional[int] = None,
    ) -> int:
        """Crea el registro de la partida y devuelve su ID."""
        estado_inicial = encode_state(hands, left, right, turn, 0)
        sql = """
            INSERT INTO partidas (jugador_nombre, semilla_reparticion, estado_inicial)
            VALUES (%s, %s, %s)
        """
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, (jugador_nombre, semilla, estado_inicial))
                partida_id = cur.lastrowid
            conn.commit()
            return int(partida_id)
        finally:
            conn.close()

    def registrar_y_evaluar_turno(
        self,
        partida_id: int,
        numero_turno: int,
        hands: Tuple[int, int, int, int],
        left: int,
        right: int,
        turn: int,
        passes: int,
        ficha_humana: int,
        extremo_humano: int,
        lmdb_store: DominoLMDBStore,
        solver: Optional[DominoSolver] = None,
    ) -> Dict[str, Any]:
        """
        Evalúa la ficha elegida por el humano contra LMDB y guarda el resultado en MySQL.
        Si el estado no existe en LMDB y se pasa un solver, lo calcula y lo guarda.
        """
        pesos = lmdb_store.get_moves(hands, left, right, turn, passes)
        if pesos is None:
            if solver is None:
                raise ValueError("Estado no encontrado en LMDB y no se proporcionó solver.")
            pesos = solver.evaluate_moves(hands, left, right, turn, passes)
            lmdb_store.save_state(hands, left, right, turn, passes, pesos)

        jugada_humana = (ficha_humana, extremo_humano)
        if jugada_humana not in pesos:
            raise ValueError(f"Jugada ilegal para el estado actual: {jugada_humana}")

        maximizing = is_max_player(turn)
        mejor_jugada, peso_optimo = (
            max(pesos.items(), key=lambda x: x[1])
            if maximizing
            else min(pesos.items(), key=lambda x: x[1])
        )

        peso_humano = pesos[jugada_humana]
        delta = abs(peso_optimo - peso_humano)
        opciones_legales = len(pesos)
        es_optima = delta == 0
        clasificacion = clasificar_jugada(delta, opciones_legales)
        estado_bin = encode_state(hands, left, right, turn, passes)

        sql = """
            INSERT INTO evaluacion_turnos (
                partida_id, numero_turno, estado_binario, opciones_legales,
                ficha_optima, extremo_optimo, peso_optimo,
                ficha_humana, extremo_humano, peso_humano,
                delta, es_optima, clasificacion
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute(
                    sql,
                    (
                        partida_id,
                        numero_turno,
                        estado_bin,
                        opciones_legales,
                        mejor_jugada[0],
                        mejor_jugada[1],
                        peso_optimo,
                        ficha_humana,
                        extremo_humano,
                        peso_humano,
                        delta,
                        es_optima,
                        clasificacion,
                    ),
                )
            conn.commit()
        finally:
            conn.close()

        return {
            "turno": numero_turno,
            "opciones_legales": opciones_legales,
            "ficha_optima": mejor_jugada[0],
            "extremo_optimo": mejor_jugada[1],
            "peso_optimo": peso_optimo,
            "ficha_humana": ficha_humana,
            "extremo_humano": extremo_humano,
            "peso_humano": peso_humano,
            "delta": delta,
            "es_optima": es_optima,
            "clasificacion": clasificacion,
        }

    def finalizar_partida(self, partida_id: int, puntaje_final: int) -> Dict[str, Any]:
        """
        Calcula la precisión final ignorando turnos forzados (opciones_legales = 1)
        y marca la partida como finalizada.
        """
        sql_stats = """
            SELECT
                COUNT(*) AS turnos_evaluados,
                COALESCE(SUM(es_optima), 0) AS aciertos_optimos,
                COALESCE(AVG(delta), 0) AS delta_promedio
            FROM evaluacion_turnos
            WHERE partida_id = %s AND opciones_legales > 1
        """
        sql_update = """
            UPDATE partidas
            SET estado = 'finalizada',
                puntaje_final = %s,
                turnos_evaluados = %s,
                aciertos_optimos = %s,
                precision_simple = %s,
                delta_promedio = %s,
                finalizado_en = CURRENT_TIMESTAMP
            WHERE id = %s
        """
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute(sql_stats, (partida_id,))
                stats = cur.fetchone()

                evaluados = int(stats["turnos_evaluados"])
                aciertos = int(stats["aciertos_optimos"])
                delta_prom = round(float(stats["delta_promedio"]), 2)
                precision = round((aciertos / evaluados) * 100, 2) if evaluados > 0 else 100.0

                cur.execute(
                    sql_update,
                    (puntaje_final, evaluados, aciertos, precision, delta_prom, partida_id),
                )
            conn.commit()
            return {
                "partida_id": partida_id,
                "puntaje_final": puntaje_final,
                "turnos_evaluados": evaluados,
                "aciertos_optimos": aciertos,
                "precision_simple": precision,
                "delta_promedio": delta_prom,
            }
        finally:
            conn.close()

    def obtener_resumen_partida(self, partida_id: int) -> Dict[str, Any]:
        """Devuelve las métricas de la partida y el detalle turno por turno."""
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT * FROM partidas WHERE id = %s", (partida_id,))
                partida = cur.fetchone()
                cur.execute(
                    """
                    SELECT numero_turno, opciones_legales, ficha_optima, extremo_optimo,
                           peso_optimo, ficha_humana, extremo_humano, peso_humano,
                           delta, es_optima, clasificacion
                    FROM evaluacion_turnos
                    WHERE partida_id = %s
                    ORDER BY numero_turno ASC
                    """,
                    (partida_id,),
                )
                turnos = cur.fetchall()
            return {"partida": partida, "turnos": turnos}
        finally:
            conn.close()

    def eliminar_partida(self, partida_id: int) -> bool:
        """Elimina una partida (y sus turnos por ON DELETE CASCADE)."""
        conn = self._connect()
        try:
            with conn.cursor() as cur:
                eliminadas = cur.execute("DELETE FROM partidas WHERE id = %s", (partida_id,))
            conn.commit()
            return eliminadas > 0
        finally:
            conn.close()


def ejecutar_prueba_integral(db_lmdb_path: str = "./domino_lmdb_test") -> None:
    """Ejecuta una prueba integral de binary_codec + LMDB + Solver + MySQL."""
    import random
    import time
    from core.rules import evaluate_domino, evaluate_tranca
    from core.tiles import format_hand, format_tile, mask_to_list
    from storage.binary_codec import decode_moves, decode_state, encode_moves

    print("=" * 68)
    print("PRUEBA INTEGRAL DE STORAGE (Binary Codec + LMDB + MariaDB/MySQL)")
    print("=" * 68)

    # 1. Repartición reproducible (semilla 42); siempre sale el jugador humano (J0)
    semilla = 42
    random.seed(semilla)
    deck = list(range(28))
    random.shuffle(deck)

    hands_list = [0, 0, 0, 0]
    starter = 0
    for idx, tid in enumerate(deck):
        hands_list[idx // 7] |= 1 << tid
    initial_hands = (hands_list[0], hands_list[1], hands_list[2], hands_list[3])

    # 2. Verificación de Codec Binario y Clasificador
    raw_init = encode_state(initial_hands, -1, -1, starter, 0)
    assert len(raw_init) == 12, f"Se esperaban 12 bytes, obtenido {len(raw_init)}"
    assert decode_state(raw_init) == (initial_hands, -1, -1, starter, 0)

    # Simetría canónica de extremos (left > right == left < right)
    key_5_2 = encode_state(initial_hands, 5, 2, 1, 2)
    key_2_5 = encode_state(initial_hands, 2, 5, 1, 2)
    assert key_5_2 == key_2_5, "Fallo de normalización canónica de extremos"
    assert decode_state(key_5_2) == (initial_hands, 2, 5, 1, 2)

    sample_moves = {(27, -1): 0, (20, 6): -17, (11, 0): 24}
    assert decode_moves(encode_moves(sample_moves)) == sample_moves

    assert clasificar_jugada(99, 1) == "FORZADA"
    assert clasificar_jugada(0, 2) == "OPTIMA"
    assert clasificar_jugada(5, 3) == "BUENA"
    assert clasificar_jugada(15, 3) == "IMPRECISION"
    assert clasificar_jugada(16, 3) == "ERROR_GRAVE"
    print("[OK] Fase 1: binary_codec (12B estado / 3B jugada / simetría) y clasificador")

    # 3. Verificación de LMDB
    store = DominoLMDBStore(db_lmdb_path, map_size_mb=64)
    repo = DominoMySQLRepo()
    solver = DominoSolver()

    try:
        store.save_state(initial_hands, 5, 1, 2, 1, {(10, 1): -8, (14, 5): 4})
        cached_sym = store.get_moves(initial_hands, 1, 5, 2, 1)
        assert cached_sym == {(10, 1): -8, (14, 5): 4}
        print(f"[OK] Fase 2: LMDB lectura/escritura simétrica (entradas previas: {store.count()})")

        # 4. Asegurar esquema y probar flujo completo de partida en MariaDB/MySQL
        repo.inicializar_esquema()
        conn_clean = repo._connect()
        try:
            with conn_clean.cursor() as cur:
                cur.execute(
                    "DELETE FROM partidas WHERE jugador_nombre = %s AND estado = 'en_curso'",
                    ("Jugador_Prueba_Integral",),
                )
            conn_clean.commit()
        finally:
            conn_clean.close()

        partida_id = repo.crear_partida(
            jugador_nombre="Jugador_Prueba_Integral",
            hands=initial_hands,
            left=-1,
            right=-1,
            turn=starter,
            semilla=semilla,
        )
        print(f"[OK] Partida #{partida_id} creada en MySQL (sale siempre J{starter} con ficha libre)")
        for p in range(4):
            rol = "HUMANO" if p == starter else ("PAREJA" if is_max_player(p) == is_max_player(starter) else "RIVAL")
            print(f"     J{p} ({rol}): {format_hand(initial_hands[p])}")

        # Validar rechazo de jugada ilegal (ficha que no pertenece a la mano de J0)
        ficha_ajena = mask_to_list(initial_hands[1])[0]
        try:
            repo.registrar_y_evaluar_turno(
                partida_id=partida_id,
                numero_turno=1,
                hands=initial_hands,
                left=-1,
                right=-1,
                turn=starter,
                passes=0,
                ficha_humana=ficha_ajena,
                extremo_humano=-1,
                lmdb_store=store,
                solver=solver,
            )
            raise AssertionError("Debió rechazar jugada ilegal")
        except ValueError:
            pass

        # Simular la partida completa; el jugador humano (starter) alterna jugadas óptimas y subóptimas
        hands = list(initial_hands)
        left, right = -1, -1
        turn = starter
        passes = 0
        numero_turno_mesa = 0
        decisiones_no_forzadas_humano = 0
        t0 = time.perf_counter()

        print("\n--- Turnos evaluados del jugador humano ---")
        while True:
            cur_hands = (hands[0], hands[1], hands[2], hands[3])
            moves = solver.get_legal_moves(hands[turn], left, right)

            if not moves:
                passes += 1
                if passes == 4:
                    puntaje_final = evaluate_tranca(cur_hands)
                    motivo_fin = "TRANCA"
                    break
                turn = (turn + 1) & 3
                continue

            numero_turno_mesa += 1
            estaba_en_lmdb = store.get_moves(cur_hands, left, right, turn, passes) is not None

            if turn == starter:
                # Obtener jugadas para decidir qué ficha simulará jugar el humano
                pesos_vista = (
                    store.get_moves(cur_hands, left, right, turn, passes)
                    if estaba_en_lmdb
                    else solver.evaluate_moves(cur_hands, left, right, turn, passes)
                )
                maximizing = is_max_player(turn)
                ordenadas = sorted(pesos_vista.items(), key=lambda x: x[1], reverse=maximizing)

                if len(ordenadas) == 1:
                    elegida = ordenadas[0][0]
                else:
                    decisiones_no_forzadas_humano += 1
                    # 1ra decisión libre: juega óptimo; siguientes: juega la peor opción para probar deltas
                    elegida = ordenadas[0][0] if decisiones_no_forzadas_humano == 1 else ordenadas[-1][0]

                if not estaba_en_lmdb and decisiones_no_forzadas_humano == 1:
                    # Probar primero que sin solver ni caché falla controladamente
                    try:
                        repo.registrar_y_evaluar_turno(
                            partida_id=partida_id,
                            numero_turno=numero_turno_mesa,
                            hands=cur_hands,
                            left=left,
                            right=right,
                            turn=turn,
                            passes=passes,
                            ficha_humana=elegida[0],
                            extremo_humano=elegida[1],
                            lmdb_store=store,
                            solver=None,
                        )
                        raise AssertionError("Debió exigir solver ante cache miss en LMDB")
                    except ValueError:
                        pass

                    # Ahora probar rama cache-miss -> cálculo con solver -> autoguardado en LMDB
                    eval_turno = repo.registrar_y_evaluar_turno(
                        partida_id=partida_id,
                        numero_turno=numero_turno_mesa,
                        hands=cur_hands,
                        left=left,
                        right=right,
                        turn=turn,
                        passes=passes,
                        ficha_humana=elegida[0],
                        extremo_humano=elegida[1],
                        lmdb_store=store,
                        solver=solver,
                    )
                    assert store.get_moves(cur_hands, right, left, turn, passes) is not None
                else:
                    if not estaba_en_lmdb:
                        store.save_state(cur_hands, left, right, turn, passes, pesos_vista)
                    # Probar rama cache-hit puro (solver=None)
                    eval_turno = repo.registrar_y_evaluar_turno(
                        partida_id=partida_id,
                        numero_turno=numero_turno_mesa,
                        hands=cur_hands,
                        left=left,
                        right=right,
                        turn=turn,
                        passes=passes,
                        ficha_humana=elegida[0],
                        extremo_humano=elegida[1],
                        lmdb_store=store,
                        solver=None,
                    )

                print(
                    f"  Turno #{eval_turno['turno']:02d} | Opciones: {eval_turno['opciones_legales']} | "
                    f"Humana: {format_tile(eval_turno['ficha_humana'])}@{eval_turno['extremo_humano']} "
                    f"({eval_turno['peso_humano']:+d}) | "
                    f"Óptima: {format_tile(eval_turno['ficha_optima'])}@{eval_turno['extremo_optimo']} "
                    f"({eval_turno['peso_optimo']:+d}) | "
                    f"Delta: {eval_turno['delta']} -> {eval_turno['clasificacion']}"
                )
            else:
                pesos = store.get_moves(cur_hands, left, right, turn, passes)
                if pesos is None:
                    pesos = solver.evaluate_moves(cur_hands, left, right, turn, passes)
                    store.save_state(cur_hands, left, right, turn, passes, pesos)
                maximizing = is_max_player(turn)
                ordenadas = sorted(pesos.items(), key=lambda x: x[1], reverse=maximizing)
                elegida = ordenadas[0][0]

            tid, end_played = elegida
            nl, nr = next((nl, nr) for t, e, nl, nr in moves if t == tid and e == end_played)
            hands[turn] ^= 1 << tid
            passes = 0

            if hands[turn] == 0:
                cur_hands = (hands[0], hands[1], hands[2], hands[3])
                puntaje_final = evaluate_domino(cur_hands, turn)
                motivo_fin = f"DOMINÓ de J{turn}"
                break

            left, right = nl, nr
            turn = (turn + 1) & 3

        elapsed = time.perf_counter() - t0
        cierre = repo.finalizar_partida(partida_id, puntaje_final)
        resumen = repo.obtener_resumen_partida(partida_id)

        # 5. Verificaciones de integridad sobre los datos persistidos en MySQL
        partida_db = resumen["partida"]
        turnos_db = resumen["turnos"]
        no_forzados = [t for t in turnos_db if t["opciones_legales"] > 1]
        aciertos_esp = sum(1 for t in no_forzados if t["es_optima"])
        precision_esp = round((aciertos_esp / len(no_forzados)) * 100, 2)
        delta_esp = round(sum(t["delta"] for t in no_forzados) / len(no_forzados), 2)

        assert partida_db["estado"] == "finalizada"
        assert int(partida_db["puntaje_final"]) == puntaje_final
        assert int(partida_db["turnos_evaluados"]) == len(no_forzados)
        assert int(partida_db["aciertos_optimos"]) == aciertos_esp
        assert float(partida_db["precision_simple"]) == precision_esp
        assert float(partida_db["delta_promedio"]) == delta_esp
        assert partida_db["finalizado_en"] is not None

        # 6. Verificar ON DELETE CASCADE con una partida efímera
        tmp_id = repo.crear_partida("Tmp_Cascade_Check", initial_hands, -1, -1, starter, semilla=0)
        primera_ficha_j0 = mask_to_list(initial_hands[starter])[0]
        repo.registrar_y_evaluar_turno(
            partida_id=tmp_id,
            numero_turno=1,
            hands=initial_hands,
            left=-1,
            right=-1,
            turn=starter,
            passes=0,
            ficha_humana=primera_ficha_j0,
            extremo_humano=-1,
            lmdb_store=store,
            solver=None,
        )
        assert repo.eliminar_partida(tmp_id) is True
        resumen_tmp = repo.obtener_resumen_partida(tmp_id)
        assert resumen_tmp["partida"] is None and len(resumen_tmp["turnos"]) == 0

        print("\n--- Resumen Final Persistido en MariaDB/MySQL ---")
        print(f"  Cierre de mano    : {motivo_fin} ({puntaje_final:+d} pts) en {elapsed:.3f}s")
        print(f"  Partida ID        : #{cierre['partida_id']} (estado='{partida_db['estado']}')")
        print(f"  Turnos registrados: {len(turnos_db)} totales | {cierre['turnos_evaluados']} evaluables (sin forzadas)")
        print(f"  Aciertos óptimos  : {cierre['aciertos_optimos']}/{cierre['turnos_evaluados']} ({cierre['precision_simple']}%)")
        print(f"  Delta promedio    : {cierre['delta_promedio']} pts perdidos/decisión")
        print(f"  Estados en LMDB   : {store.count()} | Nodos solver: {solver.nodes_visited:,}")
        print("[OK] Fase 3 y 4: Persistencia MySQL + Cache-Aside LMDB + ON DELETE CASCADE verificados.")
    finally:
        store.close()


if __name__ == "__main__":
    ejecutar_prueba_integral()