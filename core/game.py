from __future__ import annotations

import random
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Tuple

from core.rules import (
    clasificar_jugada,
    evaluate_domino,
    evaluate_tranca,
    is_max_player,
)
from core.solver import DominoSolver
from core.tiles import (
    TILE_PIPS,
    TILES,
    format_hand,
    format_tile,
    hand_pips,
    mask_to_list,
)
from core.tigre import (
    analizar_reparto_completo,
    describir_maniobra_humana,
    elegir_jugada_tigre,
)

if TYPE_CHECKING:
    from storage.lmdb_store import DominoLMDBStore
    from storage.mysql_repo import DominoMySQLRepo

FULL_DECK_MASK: int = (1 << 28) - 1
MODOS_IA_VALIDOS = ("optima", "tigre", "heuristica", "aleatoria")


@dataclass(frozen=True)
class JugadaLegal:
    """Representa una colocación válida sobre la mesa física."""

    ficha_id: int
    ficha: Tuple[int, int]
    lado: str  # "centro" | "izquierda" | "derecha"
    extremo_jugado: int  # -1 en salida, 0..6 en mesa abierta
    orientacion: Tuple[int, int]  # (punta_izq, punta_der) tal como queda en la cadena
    nuevo_izq: int
    nuevo_der: int


@dataclass
class RegistroJugada:
    """Evento ocurrido en la partida (colocación de ficha o paso)."""

    indice_evento: int
    numero_turno: Optional[int]
    jugador: int
    es_paso: bool
    ficha_id: Optional[int]
    orientacion: Optional[Tuple[int, int]]
    lado: str  # "centro" | "izquierda" | "derecha" | "paso"
    extremo_jugado: Optional[int]
    extremo_izq: int
    extremo_der: int
    evaluacion: Optional[Dict[str, Any]] = None
    enunciado_tactico: Optional[str] = None


class DominoGame:
    """
    Controlador de partida de Dominó por parejas (J0/J2 vs J1/J3).

    Mantiene tanto la cadena visual orientada en mesa (para UI en Pygame / CLI)
    como el estado canónico de bitmasks para evaluación exacta con DominoSolver,
    modo IA 'tigre' individual por robot, caché opcional en LMDB y MySQL/MariaDB.
    """

    def __init__(
        self,
        jugador_humano: int = 0,
        jugador_nombre: str = "Jugador",
        modo_ia: str = "optima",
        modos_ia: Optional[Dict[int, str]] = None,
        evaluar_humano: bool = True,
        meta_puntos: int = 100,
        solver: Optional[DominoSolver] = None,
        lmdb_store: Optional[DominoLMDBStore] = None,
        mysql_repo: Optional[DominoMySQLRepo] = None,
    ) -> None:
        if jugador_humano not in (0, 1, 2, 3):
            raise ValueError("jugador_humano debe estar entre 0 y 3.")
        if modo_ia not in MODOS_IA_VALIDOS:
            raise ValueError(f"modo_ia debe ser uno de {MODOS_IA_VALIDOS}.")
        if mysql_repo is not None and lmdb_store is None:
            raise ValueError("Se requiere lmdb_store cuando se utiliza mysql_repo.")

        self.jugador_humano: int = jugador_humano
        self.jugador_nombre: str = jugador_nombre
        self.modo_ia: str = modo_ia
        self.modos_ia: Dict[int, str] = {p: modo_ia for p in range(4)}
        if modos_ia:
            for p, m in modos_ia.items():
                self.establecer_modo_ia(p, m)

        self.evaluar_humano: bool = evaluar_humano
        self.meta_puntos: int = meta_puntos
        self.solver: DominoSolver = solver if solver is not None else DominoSolver()
        self.lmdb_store: Optional[DominoLMDBStore] = lmdb_store
        self.mysql_repo: Optional[DominoMySQLRepo] = mysql_repo
        self._rng = random.Random()

        # Acumulador de puntos del partido completo (tantera) y control de salida rotativa
        self.puntos_partido_max: int = 0
        self.puntos_partido_min: int = 0
        self.manos_completadas: int = 0
        self.salidor_actual: Optional[int] = None
        self.origen_salida: str = "sorteo"  # "sorteo" | "rotacion" | "manual"

        # Estado dinámico de la mano actual
        self.semilla: Optional[int] = None
        self.partida_id: Optional[int] = None
        self.manos_iniciales: Tuple[int, int, int, int] = (0, 0, 0, 0)
        self.analisis_inicial: Dict[str, Any] = {}
        self.probabilidades_iniciales: Optional[Dict[str, Any]] = None
        self.hands: Tuple[int, int, int, int] = (0, 0, 0, 0)
        self.cadena_mesa: List[Tuple[int, int]] = []
        self.extremo_izq: int = -1
        self.extremo_der: int = -1
        self.turno_actual: int = 0
        self.pases_consecutivos: int = 0
        self.numero_turno: int = 0  # Fichas colocadas en mesa
        self.estado: str = "sin_iniciar"  # "sin_iniciar" | "en_curso" | "finalizada"
        self.motivo_fin: Optional[str] = None  # "DOMINO" | "TRANCA"
        self.ganador_jugador: Optional[int] = None
        self.equipo_ganador: Optional[str] = None  # "MAX" | "MIN" | "EMPATE"
        self.puntaje_final: Optional[int] = None
        self.historial: List[RegistroJugada] = []
        self.evaluaciones_humano: List[Dict[str, Any]] = []

    # ------------------------------------------------------------------
    # Propiedades de consulta rápida
    # ------------------------------------------------------------------

    @property
    def en_curso(self) -> bool:
        return self.estado == "en_curso"

    @property
    def terminada(self) -> bool:
        return self.estado == "finalizada"

    @property
    def es_turno_humano(self) -> bool:
        return self.estado == "en_curso" and self.turno_actual == self.jugador_humano

    @property
    def extremos_canonicos(self) -> Tuple[int, int]:
        if self.extremo_izq == -1:
            return (-1, -1)
        if self.extremo_izq <= self.extremo_der:
            return (self.extremo_izq, self.extremo_der)
        return (self.extremo_der, self.extremo_izq)

    # ------------------------------------------------------------------
    # Configuración de IA por robot y tantera del partido
    # ------------------------------------------------------------------

    def obtener_modo_ia(self, jugador: int) -> str:
        return self.modos_ia.get(jugador, self.modo_ia)

    def establecer_modo_ia(self, jugador: int, modo: str) -> None:
        if jugador not in (0, 1, 2, 3):
            raise ValueError("jugador debe estar entre 0 y 3.")
        if modo not in MODOS_IA_VALIDOS:
            raise ValueError(f"modo inválido '{modo}'. Válidos: {MODOS_IA_VALIDOS}")
        self.modos_ia[jugador] = modo

    def establecer_modo_ia_global(self, modo: str) -> None:
        if modo not in MODOS_IA_VALIDOS:
            raise ValueError(f"modo inválido '{modo}'. Válidos: {MODOS_IA_VALIDOS}")
        self.modo_ia = modo
        for p in range(4):
            self.modos_ia[p] = modo

    def alternar_tigre_robot(self, jugador: int) -> str:
        """Alterna un robot específico entre 'tigre' y 'optima' (Minimax)."""
        nuevo = "optima" if self.obtener_modo_ia(jugador) == "tigre" else "tigre"
        self.establecer_modo_ia(jugador, nuevo)
        return nuevo

    def reiniciar_partido(self) -> None:
        """Reinicia la tantera acumulada de puntos a cero y habilita nuevo sorteo de salida."""
        self.puntos_partido_max = 0
        self.puntos_partido_min = 0
        self.manos_completadas = 0
        self.salidor_actual = None
        self.origen_salida = "sorteo"

    @property
    def partido_terminado(self) -> bool:
        return (
            self.puntos_partido_max >= self.meta_puntos
            or self.puntos_partido_min >= self.meta_puntos
        )

    # ------------------------------------------------------------------
    # Inicio y configuración de mano
    # ------------------------------------------------------------------

    def nueva_partida(
        self,
        semilla: Optional[int] = None,
        hands: Optional[Tuple[int, int, int, int]] = None,
        turno_inicial: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Reparte una nueva mano (sorteando la 1ª salida del partido y rotando a la derecha después)."""
        if self.partido_terminado and hands is None:
            self.reiniciar_partido()

        self.semilla = semilla
        self._rng = random.Random(semilla)

        if hands is not None:
            self._validar_manos(hands)
            reparto = (hands[0], hands[1], hands[2], hands[3])
        else:
            mazo = list(range(28))
            self._rng.shuffle(mazo)
            manos_lista = [0, 0, 0, 0]
            for idx, tid in enumerate(mazo):
                manos_lista[idx // 7] |= 1 << tid
            reparto = (manos_lista[0], manos_lista[1], manos_lista[2], manos_lista[3])

        if turno_inicial is not None:
            salidor = turno_inicial
            self.origen_salida = "manual"
        elif hands is not None:
            salidor = self.jugador_humano
            self.origen_salida = "manual"
        elif self.salidor_actual is None:
            # Inicio de partido a 100 puntos: sorteo libre entre los 4 jugadores
            salidor = self._rng.randint(0, 3)
            self.origen_salida = "sorteo"
        else:
            # Siguiente mano del partido: rota al jugador de la derecha ((salidor + 1) % 4)
            salidor = (self.salidor_actual + 1) & 3
            self.origen_salida = "rotacion"

        if salidor not in (0, 1, 2, 3):
            raise ValueError("turno_inicial debe estar entre 0 y 3.")
        if reparto[salidor] == 0:
            raise ValueError(f"El jugador inicial {salidor} no tiene fichas para salir.")

        self.salidor_actual = salidor

        self.solver.tt.clear()
        self.solver.nodes_visited = 0

        self.manos_iniciales = reparto
        self.hands = reparto
        self.analisis_inicial = analizar_reparto_completo(reparto, salidor=salidor)
        self.probabilidades_iniciales = None
        self.cadena_mesa = []
        self.extremo_izq = -1
        self.extremo_der = -1
        self.turno_actual = salidor
        self.pases_consecutivos = 0
        self.numero_turno = 0
        self.estado = "en_curso"
        self.motivo_fin = None
        self.ganador_jugador = None
        self.equipo_ganador = None
        self.puntaje_final = None
        self.historial = []
        self.evaluaciones_humano = []
        self.partida_id = None

        if self.mysql_repo is not None:
            self.partida_id = self.mysql_repo.crear_partida(
                jugador_nombre=self.jugador_nombre,
                hands=self.hands,
                left=-1,
                right=-1,
                turn=self.turno_actual,
                semilla=semilla,
            )

        return self.estado_actual()

    @staticmethod
    def _validar_manos(hands: Tuple[int, int, int, int]) -> None:
        if len(hands) != 4:
            raise ValueError("Se requieren exactamente 4 manos.")
        acumulado = 0
        for p, mask in enumerate(hands):
            if mask < 0 or (mask & ~FULL_DECK_MASK):
                raise ValueError(f"Mano inválida para jugador {p}.")
            if acumulado & mask:
                raise ValueError("Una misma ficha aparece en más de un jugador.")
            acumulado |= mask
        if acumulado == 0:
            raise ValueError("Al menos un jugador debe tener fichas.")

    # ------------------------------------------------------------------
    # Generación de jugadas y evaluación
    # ------------------------------------------------------------------

    def obtener_jugadas_legales(self, jugador: Optional[int] = None) -> List[JugadaLegal]:
        """
        Devuelve todas las colocaciones visuales legales para el jugador indicado.
        En mesa con extremos iguales (ej. 6|6), incluye tanto 'izquierda' como 'derecha'
        para facilitar interfaces gráficas de arrastrar y soltar.
        """
        if not self.en_curso:
            return []

        p = self.turno_actual if jugador is None else jugador
        hand = self.hands[p]
        jugadas: List[JugadaLegal] = []

        if self.extremo_izq == -1:
            for tid in mask_to_list(hand):
                a, b = TILES[tid]
                jugadas.append(JugadaLegal(tid, (a, b), "centro", -1, (a, b), a, b))
            return jugadas

        for tid in mask_to_list(hand):
            a, b = TILES[tid]
            if a == self.extremo_izq or b == self.extremo_izq:
                nuevo_izq = b if a == self.extremo_izq else a
                jugadas.append(
                    JugadaLegal(
                        ficha_id=tid,
                        ficha=(a, b),
                        lado="izquierda",
                        extremo_jugado=self.extremo_izq,
                        orientacion=(nuevo_izq, self.extremo_izq),
                        nuevo_izq=nuevo_izq,
                        nuevo_der=self.extremo_der,
                    )
                )
            if a == self.extremo_der or b == self.extremo_der:
                nuevo_der = b if a == self.extremo_der else a
                jugadas.append(
                    JugadaLegal(
                        ficha_id=tid,
                        ficha=(a, b),
                        lado="derecha",
                        extremo_jugado=self.extremo_der,
                        orientacion=(self.extremo_der, nuevo_der),
                        nuevo_izq=self.extremo_izq,
                        nuevo_der=nuevo_der,
                    )
                )
        return jugadas

    def obtener_opciones_unicas(self, jugador: Optional[int] = None) -> List[JugadaLegal]:
        """
        Devuelve las jugadas estratégicamente distintas (sin duplicar 'izquierda'/'derecha'
        cuando ambos extremos abiertos tienen el mismo número).
        """
        vistas = set()
        unicas: List[JugadaLegal] = []
        for j in self.obtener_jugadas_legales(jugador):
            clave = (j.ficha_id, j.extremo_jugado)
            if clave not in vistas:
                vistas.add(clave)
                unicas.append(j)
        return unicas

    def tiene_jugada_legal(self, jugador: Optional[int] = None) -> bool:
        return len(self.obtener_jugadas_legales(jugador)) > 0

    def obtener_pesos_turno(self) -> Dict[Tuple[int, int], int]:
        """Obtiene {(tile_id, extremo_jugado): peso} consultando LMDB o calculando con el solver."""
        if not self.en_curso:
            raise RuntimeError("La partida no está en curso.")

        c_left, c_right = self.extremos_canonicos
        pesos: Optional[Dict[Tuple[int, int], int]] = None

        if self.lmdb_store is not None:
            pesos = self.lmdb_store.get_moves(
                self.hands, c_left, c_right, self.turno_actual, self.pases_consecutivos
            )

        if pesos is None:
            pesos = self.solver.evaluate_moves(
                self.hands, c_left, c_right, self.turno_actual, self.pases_consecutivos
            )
            if self.lmdb_store is not None:
                self.lmdb_store.save_state(
                    self.hands,
                    c_left,
                    c_right,
                    self.turno_actual,
                    self.pases_consecutivos,
                    pesos,
                )

        return pesos

    # ------------------------------------------------------------------
    # Ejecución de turnos (humano e IA)
    # ------------------------------------------------------------------

    def pasar_turno(self) -> RegistroJugada:
        """Registra un paso cuando el jugador en turno no tiene jugadas legales."""
        self._asegurar_en_curso()
        if self.tiene_jugada_legal(self.turno_actual):
            raise ValueError(f"El jugador {self.turno_actual} tiene jugadas legales y no puede pasar.")

        jugador = self.turno_actual
        self.pases_consecutivos += 1

        evento = RegistroJugada(
            indice_evento=len(self.historial) + 1,
            numero_turno=None,
            jugador=jugador,
            es_paso=True,
            ficha_id=None,
            orientacion=None,
            lado="paso",
            extremo_jugado=None,
            extremo_izq=self.extremo_izq,
            extremo_der=self.extremo_der,
            evaluacion=None,
        )
        self.historial.append(evento)

        if self.pases_consecutivos == 4:
            puntaje = evaluate_tranca(self.hands)
            self._cerrar_partida(motivo="TRANCA", ganador_jugador=None, puntaje_final=puntaje)
        else:
            self.turno_actual = (self.turno_actual + 1) & 3

        return evento

    def jugar_ficha(
        self,
        ficha_id: int,
        lado: Optional[str] = None,
        extremo: Optional[int] = None,
        enunciado_ia: Optional[str] = None,
    ) -> RegistroJugada:
        """
        Ejecuta una jugada indicando `lado` ('centro'/'izquierda'/'derecha') y/o `extremo` (-1 o 0..6).
        Si es el turno del humano y `evaluar_humano=True`, calcula evaluación numérica + explicación táctica.
        """
        self._asegurar_en_curso()
        jugada = self._resolver_jugada_legal(ficha_id, lado, extremo)

        jugador = self.turno_actual
        proximo_numero_turno = self.numero_turno + 1
        evaluacion: Optional[Dict[str, Any]] = None
        enunciado_tactico: Optional[str] = enunciado_ia

        if jugador == self.jugador_humano:
            opciones_unicas_h = self.obtener_opciones_unicas(jugador)
            explicacion = describir_maniobra_humana(
                hand_antes=self.hands[jugador],
                jugador=jugador,
                jugada_elegida=jugada,
                extremo_izq_antes=self.extremo_izq,
                extremo_der_antes=self.extremo_der,
                historial_antes=self.historial,
                opciones_disponibles=opciones_unicas_h,
            )
            enunciado_tactico = explicacion["maniobra_humana"]

            if self.evaluar_humano:
                evaluacion = self._evaluar_jugada_humana(
                    numero_turno=proximo_numero_turno,
                    ficha_humana=jugada.ficha_id,
                    extremo_humano=jugada.extremo_jugado,
                )
                evaluacion["maniobra_humana"] = explicacion["maniobra_humana"]
                evaluacion["jugada_tigre"] = explicacion["jugada_tigre"]
                evaluacion["consejo_tigre"] = explicacion["consejo_tigre"]
                self.evaluaciones_humano.append(evaluacion)

        # Actualizar estado de manos y cadena en mesa
        self.numero_turno = proximo_numero_turno
        manos_lista = list(self.hands)
        manos_lista[jugador] ^= 1 << jugada.ficha_id
        self.hands = (manos_lista[0], manos_lista[1], manos_lista[2], manos_lista[3])

        if jugada.lado == "centro":
            self.cadena_mesa = [jugada.orientacion]
        elif jugada.lado == "izquierda":
            self.cadena_mesa.insert(0, jugada.orientacion)
        else:
            self.cadena_mesa.append(jugada.orientacion)

        self.extremo_izq = jugada.nuevo_izq
        self.extremo_der = jugada.nuevo_der
        self.pases_consecutivos = 0

        evento = RegistroJugada(
            indice_evento=len(self.historial) + 1,
            numero_turno=self.numero_turno,
            jugador=jugador,
            es_paso=False,
            ficha_id=jugada.ficha_id,
            orientacion=jugada.orientacion,
            lado=jugada.lado,
            extremo_jugado=jugada.extremo_jugado,
            extremo_izq=self.extremo_izq,
            extremo_der=self.extremo_der,
            evaluacion=evaluacion,
            enunciado_tactico=enunciado_tactico,
        )
        self.historial.append(evento)

        if self.hands[jugador] == 0:
            puntaje = evaluate_domino(self.hands, jugador)
            self._cerrar_partida(motivo="DOMINO", ganador_jugador=jugador, puntaje_final=puntaje)
        else:
            self.turno_actual = (self.turno_actual + 1) & 3

        return evento

    def jugar_turno_ia(self) -> RegistroJugada:
        """Ejecuta un único turno automático según el modo configurado para el robot actual."""
        self._asegurar_en_curso()
        jugador = self.turno_actual
        modo_robot = self.obtener_modo_ia(jugador)
        opciones = self.obtener_opciones_unicas(jugador)
        if not opciones:
            return self.pasar_turno()

        if modo_robot == "tigre":
            elegida, enunciado = elegir_jugada_tigre(
                hand_mask=self.hands[jugador],
                jugador=jugador,
                extremo_izq=self.extremo_izq,
                extremo_der=self.extremo_der,
                historial=self.historial,
                opciones=opciones,
            )
            return self.jugar_ficha(elegida.ficha_id, lado=elegida.lado, enunciado_ia=enunciado)

        if len(opciones) == 1:
            elegida = opciones[0]
            return self.jugar_ficha(elegida.ficha_id, lado=elegida.lado, enunciado_ia="Tiro único obligado")

        if modo_robot == "aleatoria":
            elegida = self._rng.choice(opciones)
            return self.jugar_ficha(elegida.ficha_id, lado=elegida.lado, enunciado_ia="Jugada al azar")

        if modo_robot == "heuristica":
            elegida = max(
                opciones,
                key=lambda j: (1 if j.ficha[0] == j.ficha[1] else 0, TILE_PIPS[j.ficha_id], j.ficha_id),
            )
            return self.jugar_ficha(elegida.ficha_id, lado=elegida.lado, enunciado_ia="Descarga heurística")

        # modo_robot == "optima" (Minimax omnisciente)
        pesos = self.obtener_pesos_turno()
        maximizing = is_max_player(jugador)
        if maximizing:
            mejor_par, peso_m = max(
                pesos.items(),
                key=lambda item: (item[1], TILE_PIPS[item[0][0]], item[0][0]),
            )
        else:
            mejor_par, peso_m = min(
                pesos.items(),
                key=lambda item: (item[1], -TILE_PIPS[item[0][0]], -item[0][0]),
            )

        return self.jugar_ficha(
            ficha_id=mejor_par[0],
            extremo=mejor_par[1],
            enunciado_ia=f"Minimax óptimo ({peso_m:+d} pts)",
        )

    def avanzar_hasta_humano(self, auto_pasar_humano: bool = False) -> List[RegistroJugada]:
        """
        Avanza turnos de la IA hasta que le toque jugar al humano o termine la partida.
        Si `auto_pasar_humano=True`, también ejecuta automáticamente los pasos forzosos del humano.
        """
        eventos: List[RegistroJugada] = []
        while self.en_curso:
            if self.turno_actual == self.jugador_humano:
                if auto_pasar_humano and not self.tiene_jugada_legal(self.jugador_humano):
                    eventos.append(self.pasar_turno())
                    continue
                break
            eventos.append(self.jugar_turno_ia())
        return eventos

    # ------------------------------------------------------------------
    # Internos de validación, evaluación y cierre
    # ------------------------------------------------------------------

    def _asegurar_en_curso(self) -> None:
        if self.estado != "en_curso":
            raise RuntimeError(f"Acción no permitida: estado de partida = '{self.estado}'.")

    def _resolver_jugada_legal(
        self,
        ficha_id: int,
        lado: Optional[str],
        extremo: Optional[int],
    ) -> JugadaLegal:
        candidatas = [j for j in self.obtener_jugadas_legales() if j.ficha_id == ficha_id]
        if not candidatas:
            raise ValueError(
                f"La ficha {format_tile(ficha_id) if 0 <= ficha_id < 28 else ficha_id} "
                f"no es jugable en la mesa actual ({self.extremo_izq}|{self.extremo_der})."
            )

        if lado is not None:
            candidatas = [j for j in candidatas if j.lado == lado]
            if not candidatas:
                raise ValueError(f"La ficha {format_tile(ficha_id)} no puede jugarse por '{lado}'.")

        if extremo is not None:
            candidatas = [j for j in candidatas if j.extremo_jugado == extremo]
            if not candidatas:
                raise ValueError(
                    f"La ficha {format_tile(ficha_id)} no coincide con el extremo {extremo}."
                )

        # Si ambos extremos son distintos y no se especificó ni lado ni extremo, exigir desambiguación
        extremos_distintos = {j.extremo_jugado for j in candidatas}
        if len(extremos_distintos) > 1:
            raise ValueError(
                f"Jugada ambigua para {format_tile(ficha_id)}: puede jugarse por izquierda "
                f"({self.extremo_izq}) o derecha ({self.extremo_der}). Especifica `lado` o `extremo`."
            )

        return candidatas[0]

    def _evaluar_jugada_humana(
        self,
        numero_turno: int,
        ficha_humana: int,
        extremo_humano: int,
    ) -> Dict[str, Any]:
        c_left, c_right = self.extremos_canonicos

        if self.mysql_repo is not None and self.lmdb_store is not None and self.partida_id is not None:
            return self.mysql_repo.registrar_y_evaluar_turno(
                partida_id=self.partida_id,
                numero_turno=numero_turno,
                hands=self.hands,
                left=c_left,
                right=c_right,
                turn=self.turno_actual,
                passes=self.pases_consecutivos,
                ficha_humana=ficha_humana,
                extremo_humano=extremo_humano,
                lmdb_store=self.lmdb_store,
                solver=self.solver,
            )

        pesos = self.obtener_pesos_turno()
        jugada_humana = (ficha_humana, extremo_humano)
        if jugada_humana not in pesos:
            raise ValueError(f"Jugada ilegal para evaluación: {jugada_humana}")

        maximizing = is_max_player(self.turno_actual)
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

    def _cerrar_partida(
        self,
        motivo: str,
        ganador_jugador: Optional[int],
        puntaje_final: int,
    ) -> None:
        self.estado = "finalizada"
        self.motivo_fin = motivo
        self.ganador_jugador = ganador_jugador
        self.puntaje_final = puntaje_final

        if puntaje_final > 0:
            self.equipo_ganador = "MAX"
            self.puntos_partido_max += puntaje_final
        elif puntaje_final < 0:
            self.equipo_ganador = "MIN"
            self.puntos_partido_min += abs(puntaje_final)
        else:
            self.equipo_ganador = "EMPATE"

        self.manos_completadas += 1

        if self.mysql_repo is not None and self.partida_id is not None:
            self.mysql_repo.finalizar_partida(self.partida_id, puntaje_final)

    # ------------------------------------------------------------------
    # Formateo y resúmenes
    # ------------------------------------------------------------------

    def formatear_mesa(self) -> str:
        if not self.cadena_mesa:
            return "(mesa vacía)"
        return "-".join(f"[{a}|{b}]" for a, b in self.cadena_mesa)

    def estado_actual(self) -> Dict[str, Any]:
        return {
            "partida_id": self.partida_id,
            "estado": self.estado,
            "turno_actual": self.turno_actual,
            "es_turno_humano": self.es_turno_humano,
            "numero_turno": self.numero_turno,
            "pases_consecutivos": self.pases_consecutivos,
            "extremo_izq": self.extremo_izq,
            "extremo_der": self.extremo_der,
            "cadena_mesa": list(self.cadena_mesa),
            "hands": self.hands,
            "fichas_por_jugador": tuple(mask.bit_count() for mask in self.hands),
            "tantos_por_jugador": tuple(hand_pips(mask) for mask in self.hands),
        }

    def resumen_partida(self) -> Dict[str, Any]:
        no_forzados = [e for e in self.evaluaciones_humano if e["opciones_legales"] > 1]
        evaluados = len(no_forzados)
        aciertos = sum(1 for e in no_forzados if e["es_optima"])
        precision = round((aciertos / evaluados) * 100, 2) if evaluados > 0 else 100.0
        delta_prom = round(sum(e["delta"] for e in no_forzados) / evaluados, 2) if evaluados > 0 else 0.0

        puntaje_perspectiva_humano: Optional[int] = None
        if self.puntaje_final is not None:
            puntaje_perspectiva_humano = (
                self.puntaje_final if is_max_player(self.jugador_humano) else -self.puntaje_final
            )

        humano_es_max = is_max_player(self.jugador_humano)
        suma_nosotros = self.puntos_partido_max if humano_es_max else self.puntos_partido_min
        suma_ellos = self.puntos_partido_min if humano_es_max else self.puntos_partido_max

        return {
            "partida_id": self.partida_id,
            "jugador_nombre": self.jugador_nombre,
            "jugador_humano": self.jugador_humano,
            "semilla": self.semilla,
            "estado": self.estado,
            "motivo_fin": self.motivo_fin,
            "ganador_jugador": self.ganador_jugador,
            "equipo_ganador": self.equipo_ganador,
            "puntaje_final": self.puntaje_final,
            "puntaje_equipo_humano": puntaje_perspectiva_humano,
            "puntos_obtenidos_nosotros_mano": max(0, puntaje_perspectiva_humano or 0),
            "puntos_obtenidos_ellos_mano": max(0, -(puntaje_perspectiva_humano or 0)),
            "suma_puntos_nosotros": suma_nosotros,
            "suma_puntos_ellos": suma_ellos,
            "manos_completadas": self.manos_completadas,
            "meta_puntos": self.meta_puntos,
            "partido_terminado": self.partido_terminado,
            "turnos_mesa": self.numero_turno,
            "eventos_totales": len(self.historial),
            "turnos_humano_totales": len(self.evaluaciones_humano),
            "turnos_evaluados": evaluados,
            "aciertos_optimos": aciertos,
            "precision_simple": precision,
            "delta_promedio": delta_prom,
            "tantos_restantes": tuple(hand_pips(mask) for mask in self.hands),
            "analisis_inicial": self.analisis_inicial,
            "modos_ia": dict(self.modos_ia),
            "evaluaciones_humano": list(self.evaluaciones_humano),
        }


# ======================================================================
# Modos CLI: demostración automatizada y partida interactiva en consola
# ======================================================================


def _ejecutar_demo(usar_bd: bool = False) -> None:
    import time

    lmdb_store = None
    mysql_repo = None
    if usar_bd:
        from storage.lmdb_store import DominoLMDBStore
        from storage.mysql_repo import DominoMySQLRepo

        lmdb_store = DominoLMDBStore("./domino_lmdb_test", map_size_mb=64)
        mysql_repo = DominoMySQLRepo()
        mysql_repo.inicializar_esquema()

    try:
        game = DominoGame(
            jugador_humano=0,
            jugador_nombre="Demo_Controlador",
            modo_ia="optima",
            evaluar_humano=True,
            lmdb_store=lmdb_store,
            mysql_repo=mysql_repo,
        )
        t0 = time.perf_counter()
        game.nueva_partida(semilla=42)

        print("=" * 72)
        print(f"DEMO CONTROLADOR DE PARTIDA (BD={'ACTIVA' if usar_bd else 'EN MEMORIA'})")
        print("=" * 72)
        for p in range(4):
            etiqueta = "HUMANO" if p == game.jugador_humano else f"IA-{game.modo_ia}"
            print(f"  J{p} ({etiqueta}): {format_hand(game.hands[p])}")
        print("-" * 72)

        while game.en_curso:
            for ev in game.avanzar_hasta_humano(auto_pasar_humano=True):
                _imprimir_evento(ev, game)

            if not game.en_curso:
                break

            opciones = game.obtener_opciones_unicas()
            # En la demo, el humano elige su primera opción disponible para ejercitar la evaluación
            elegida = opciones[0]
            ev_h = game.jugar_ficha(elegida.ficha_id, lado=elegida.lado)
            _imprimir_evento(ev_h, game)

            # Verificar invariante física de la cadena de fichas en mesa
            for idx in range(len(game.cadena_mesa) - 1):
                assert game.cadena_mesa[idx][1] == game.cadena_mesa[idx + 1][0], "Cadena de mesa rota"
            assert game.cadena_mesa[0][0] == game.extremo_izq
            assert game.cadena_mesa[-1][1] == game.extremo_der

        elapsed = time.perf_counter() - t0
        resumen = game.resumen_partida()

        print("-" * 72)
        print(f"Mesa final ({len(game.cadena_mesa)} fichas): {game.formatear_mesa()}")
        print(
            f"Resultado: {resumen['motivo_fin']} | Equipo ganador: {resumen['equipo_ganador']} | "
            f"Puntaje humano: {resumen['puntaje_equipo_humano']:+d} pts ({elapsed:.3f}s)"
        )
        print(
            f"Calidad humano: {resumen['aciertos_optimos']}/{resumen['turnos_evaluados']} óptimas "
            f"({resumen['precision_simple']}%) | Delta prom.: {resumen['delta_promedio']} pts"
        )
        if resumen["partida_id"] is not None:
            print(f"Persistida en MariaDB/MySQL con partida_id = #{resumen['partida_id']}")
    finally:
        if lmdb_store is not None:
            lmdb_store.close()


def _imprimir_evento(ev: RegistroJugada, game: DominoGame) -> None:
    if ev.es_paso:
        print(f"  [Evento {ev.indice_evento:02d}] J{ev.jugador} PASA (mesa {ev.extremo_izq}|{ev.extremo_der})")
        return

    a, b = ev.orientacion  # type: ignore[misc]
    base = (
        f"  [Turno  {ev.numero_turno:02d}] J{ev.jugador} juega [{a}|{b}] por {ev.lado:<9} "
        f"-> extremos {ev.extremo_izq}|{ev.extremo_der}"
    )
    if ev.evaluacion is not None:
        ev_d = ev.evaluacion
        opt = format_tile(ev_d["ficha_optima"])
        base += (
            f" | {ev_d['clasificacion']} (peso {ev_d['peso_humano']:+d}, "
            f"óptima {opt}@{ev_d['extremo_optimo']}={ev_d['peso_optimo']:+d}, delta={ev_d['delta']})"
        )
    print(base)


def _jugar_consola_interactiva(usar_bd: bool = False, semilla: Optional[int] = None) -> None:
    lmdb_store = None
    mysql_repo = None
    if usar_bd:
        from storage.lmdb_store import DominoLMDBStore
        from storage.mysql_repo import DominoMySQLRepo

        lmdb_store = DominoLMDBStore("./domino_lmdb_test", map_size_mb=64)
        mysql_repo = DominoMySQLRepo()
        mysql_repo.inicializar_esquema()

    try:
        nombre = input("Nombre del jugador [Jugador]: ").strip() or "Jugador"
        game = DominoGame(
            jugador_humano=0,
            jugador_nombre=nombre,
            modo_ia="optima",
            evaluar_humano=True,
            lmdb_store=lmdb_store,
            mysql_repo=mysql_repo,
        )
        game.nueva_partida(semilla=semilla)
        print("\n=== Nueva Partida (Tú eres J0, tu pareja es J2) ===")

        while game.en_curso:
            for ev in game.avanzar_hasta_humano(auto_pasar_humano=False):
                _imprimir_evento(ev, game)

            if not game.en_curso:
                break

            print(f"\nMesa: {game.formatear_mesa()}  (Extremos: {game.extremo_izq} | {game.extremo_der})")
            print(f"Tu mano (J0): {format_hand(game.hands[0])}")

            opciones = game.obtener_jugadas_legales()
            if not opciones:
                input("No tienes fichas jugables. Presiona Enter para pasar...")
                ev_p = game.pasar_turno()
                _imprimir_evento(ev_p, game)
                continue

            # Si ambos extremos valen lo mismo, mostrar opciones únicas salvo que quiera elegir lado visual
            mostrar = opciones if game.extremo_izq != game.extremo_der else game.obtener_opciones_unicas()
            for idx, op in enumerate(mostrar, start=1):
                print(f"  {idx}) {format_tile(op.ficha_id)} por {op.lado} (conecta con {op.extremo_jugado})")

            while True:
                raw = input(f"Elige jugada [1-{len(mostrar)}]: ").strip()
                if raw.isdigit() and 1 <= int(raw) <= len(mostrar):
                    seleccion = mostrar[int(raw) - 1]
                    break
                print("Selección inválida, intenta de nuevo.")

            ev_h = game.jugar_ficha(seleccion.ficha_id, lado=seleccion.lado)
            _imprimir_evento(ev_h, game)

        resumen = game.resumen_partida()
        print("\n================ RESUMEN DE LA PARTIDA ================")
        print(f"Motivo de cierre : {resumen['motivo_fin']} (Equipo ganador: {resumen['equipo_ganador']})")
        print(f"Puntaje tu pareja: {resumen['puntaje_equipo_humano']:+d} pts")
        print(
            f"Precisión        : {resumen['aciertos_optimos']}/{resumen['turnos_evaluados']} "
            f"({resumen['precision_simple']}%) | Delta promedio: {resumen['delta_promedio']} pts"
        )
        if resumen["partida_id"] is not None:
            print(f"Guardada en MySQL: Partida #{resumen['partida_id']}")
    finally:
        if lmdb_store is not None:
            lmdb_store.close()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Controlador de Partida de Dominó")
    parser.add_argument("--jugar", action="store_true", help="Iniciar partida interactiva en consola")
    parser.add_argument("--db", action="store_true", help="Activar caché LMDB y persistencia en MySQL")
    parser.add_argument("--semilla", type=int, default=None, help="Semilla opcional de repartición")
    args = parser.parse_args()

    if args.jugar:
        _jugar_consola_interactiva(usar_bd=args.db, semilla=args.semilla)
    else:
        _ejecutar_demo(usar_bd=args.db)
