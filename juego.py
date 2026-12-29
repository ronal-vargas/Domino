from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import pygame

from core.analisis_estrategico import calcular_probabilidades_mano
from core.game import DominoGame, JugadaLegal, RegistroJugada
from core.rules import is_max_player
from core.tiles import TILES, format_tile, hand_pips, mask_to_list
from ui.laboratorio import CALIDAD_COLORS, LaboratorioManosUI, dibujar_modal_analisis

# ======================================================================
# Constantes de ventana, geometría y paleta visual
# ======================================================================

SCREEN_W = 1360
SCREEN_H = 840
FPS = 60

# Dimensiones de fichas en mesa (proporción ~1.79 igual al sprite original 374x208)
BOARD_LONG = 64
BOARD_SHORT = 36
BOARD_GAP = 4

# Dimensiones de fichas en manos
HUMAN_LONG = 92
HUMAN_SHORT = 52
AI_LONG = 64
AI_SHORT = 36

# Límites del área central de juego donde serpentea la cadena
ARENA_LEFT_TURN = 250
ARENA_RIGHT_TURN = SCREEN_W - 250
BOARD_CENTER_X = SCREEN_W // 2
BOARD_CENTER_Y = 375

# Retardo visual entre jugadas sucesivas de la IA (ms)
AI_STEP_DELAY_MS = 550

# Colores UI
COL_PANEL = (18, 22, 28, 215)
COL_PANEL_BORDER = (70, 82, 98)
COL_TEXT = (240, 244, 248)
COL_MUTED = (168, 178, 192)
COL_ACCENT = (56, 189, 248)
COL_DROP_OK = (34, 197, 94)
COL_HINT = (250, 204, 21)

CLASIF_COLORS: Dict[str, Tuple[int, int, int]] = {
    "OPTIMA": (34, 197, 94),
    "FORZADA": (56, 189, 248),
    "BUENA": (132, 204, 22),
    "IMPRECISION": (245, 158, 11),
    "ERROR_GRAVE": (239, 68, 68),
}

# Colores distintivos por jugador para identificar en mesa quién jugó cada ficha
PLAYER_COLORS: Dict[int, Tuple[int, int, int]] = {
    0: (56, 189, 248),   # J0 (Tú)         -> Azul cielo
    1: (244, 63, 94),    # J1 (Rival Der.) -> Rojo coral
    2: (34, 197, 94),    # J2 (Tu Pareja)  -> Verde esmeralda
    3: (250, 176, 5),    # J3 (Rival Izq.) -> Ámbar dorado
}


# ======================================================================
# Estructuras de posicionamiento y orientación en mesa
# ======================================================================


@dataclass(frozen=True)
class FichaRenderMesa:
    """Describe cómo y dónde dibujar una ficha colocada en el tablero."""

    ficha_id: int
    jugador: int
    rect: pygame.Rect
    angulo: int  # 0, 90, 180, 270 grados en pygame.transform.rotate
    orientacion_cadena: Tuple[int, int]


@dataclass
class EstadoBrazo:
    """Cursor geométrico del extremo abierto de un brazo de la cadena."""

    rect_prev: pygame.Rect
    direccion: str  # "RIGHT" | "LEFT" | "DOWN" | "UP"
    lane_y: int
    giros_realizados: int = 0
    pendiente_salida_esquina: bool = False


def calcular_angulo_sprite(
    ficha_id: int,
    es_horizontal: bool,
    punta_primera: int,
    punta_segunda: int,
) -> int:
    """
    Calcula el ángulo exacto para `pygame.transform.rotate`.

    Los sprites base (`1.png`..`28.png`) están en horizontal con `a` a la IZQUIERDA
    y `b` a la DERECHA, donde `(a, b) = TILES[ficha_id]` (`a <= b`).
      - Horizontal `(izq, der)`:
          * `(a, b)` ->   0°
          * `(b, a)` -> 180°
      - Vertical `(arriba, abajo)`:
          * `(a, b)` -> 270° (giro horario: izquierda `a` sube a TOP, derecha `b` baja a BOTTOM)
          * `(b, a)` ->  90° (giro antihorario: derecha `b` sube a TOP, izquierda `a` baja a BOTTOM)
    """
    a, b = TILES[ficha_id]
    if es_horizontal:
        return 0 if (punta_primera, punta_segunda) == (a, b) else 180
    return 270 if (punta_primera, punta_segunda) == (a, b) else 90


def _avanzar_brazo(
    estado: EstadoBrazo,
    ficha_id: int,
    jugador: int,
    in_pip: int,
    out_pip: int,
    tipo_brazo: str,  # "DER" (gira hacia abajo) | "IZQ" (gira hacia arriba)
) -> Tuple[FichaRenderMesa, EstadoBrazo]:
    """
    Coloca la siguiente ficha conectando `in_pip` con el extremo previo y dejando `out_pip` libre.
    Dobla las esquinas en forma de S sin solapar fichas dobles.
    """
    L = BOARD_LONG
    S = BOARD_SHORT
    G = BOARD_GAP
    es_doble = in_pip == out_pip
    prev = estado.rect_prev
    dir_actual = estado.direccion

    # 1. Si venimos de colocar la ficha vertical de esquina, el siguiente paso cierra el giro en U
    if estado.pendiente_salida_esquina:
        nueva_dir = "LEFT" if estado.giros_realizados % 2 == 1 and tipo_brazo == "DER" else (
            "RIGHT" if estado.giros_realizados % 2 == 1 and tipo_brazo == "IZQ" else (
                "RIGHT" if tipo_brazo == "DER" else "LEFT"
            )
        )
        if dir_actual == "DOWN":
            # El extremo `out_pip` previo está en la mitad inferior de `prev`
            if nueva_dir == "LEFT":
                rect = pygame.Rect(prev.right - L, prev.bottom + G, L, S)
                ang = calcular_angulo_sprite(ficha_id, True, out_pip, in_pip)
            else:
                rect = pygame.Rect(prev.left, prev.bottom + G, L, S)
                ang = calcular_angulo_sprite(ficha_id, True, in_pip, out_pip)
        else:  # dir_actual == "UP"
            if nueva_dir == "RIGHT":
                rect = pygame.Rect(prev.left, prev.top - G - S, L, S)
                ang = calcular_angulo_sprite(ficha_id, True, in_pip, out_pip)
            else:
                rect = pygame.Rect(prev.right - L, prev.top - G - S, L, S)
                ang = calcular_angulo_sprite(ficha_id, True, out_pip, in_pip)

        nuevo_estado = EstadoBrazo(
            rect_prev=rect,
            direccion=nueva_dir,
            lane_y=rect.centery,
            giros_realizados=estado.giros_realizados,
            pendiente_salida_esquina=False,
        )
        return FichaRenderMesa(ficha_id, jugador, rect, ang, (in_pip, out_pip)), nuevo_estado

    # 2. Verificar si debemos iniciar un giro vertical al acercarnos a los bordes laterales
    necesita_giro = (
        (dir_actual == "RIGHT" and prev.right + G + L > ARENA_RIGHT_TURN)
        or (dir_actual == "LEFT" and prev.left - G - L < ARENA_LEFT_TURN)
    )

    if necesita_giro:
        dir_vertical = "DOWN" if tipo_brazo == "DER" else "UP"
        if dir_vertical == "DOWN":
            x_col = prev.right - S if dir_actual == "RIGHT" else prev.left
            rect = pygame.Rect(x_col, prev.bottom + G, S, L)
            ang = calcular_angulo_sprite(ficha_id, False, in_pip, out_pip)
        else:
            x_col = prev.left if dir_actual == "LEFT" else prev.right - S
            rect = pygame.Rect(x_col, prev.top - G - L, S, L)
            ang = calcular_angulo_sprite(ficha_id, False, out_pip, in_pip)

        nuevo_estado = EstadoBrazo(
            rect_prev=rect,
            direccion=dir_vertical,
            lane_y=estado.lane_y,
            giros_realizados=estado.giros_realizados + 1,
            pendiente_salida_esquina=True,
        )
        return FichaRenderMesa(ficha_id, jugador, rect, ang, (in_pip, out_pip)), nuevo_estado

    # 3. Avance recto horizontal ("RIGHT" o "LEFT"), atravesando los dobles si hay margen
    margen_doble_ok = (
        (dir_actual == "RIGHT" and prev.right + G + S + L <= ARENA_RIGHT_TURN)
        or (dir_actual == "LEFT" and prev.left - G - S - L >= ARENA_LEFT_TURN)
    )
    usar_doble_atravesado = es_doble and margen_doble_ok

    if dir_actual == "RIGHT":
        if usar_doble_atravesado:
            rect = pygame.Rect(prev.right + G, estado.lane_y - L // 2, S, L)
            ang = calcular_angulo_sprite(ficha_id, False, in_pip, out_pip)
        else:
            rect = pygame.Rect(prev.right + G, estado.lane_y - S // 2, L, S)
            ang = calcular_angulo_sprite(ficha_id, True, in_pip, out_pip)
    else:  # "LEFT"
        if usar_doble_atravesado:
            rect = pygame.Rect(prev.left - G - S, estado.lane_y - L // 2, S, L)
            ang = calcular_angulo_sprite(ficha_id, False, out_pip, in_pip)
        else:
            rect = pygame.Rect(prev.left - G - L, estado.lane_y - S // 2, L, S)
            ang = calcular_angulo_sprite(ficha_id, True, out_pip, in_pip)

    nuevo_estado = EstadoBrazo(
        rect_prev=rect,
        direccion=dir_actual,
        lane_y=estado.lane_y,
        giros_realizados=estado.giros_realizados,
        pendiente_salida_esquina=False,
    )
    return FichaRenderMesa(ficha_id, jugador, rect, ang, (in_pip, out_pip)), nuevo_estado


def calcular_layout_mesa(
    historial: List[RegistroJugada],
) -> Tuple[List[FichaRenderMesa], pygame.Rect, Optional[pygame.Rect], Optional[pygame.Rect]]:
    """
    Reconstruye las posiciones y rotaciones exactas de toda la cadena a partir del historial,
    manteniendo fija la ficha de salida en el centro y devolviendo también los rectángulos
    de destino para soltar en 'centro', 'izquierda' y 'derecha'.
    """
    L = BOARD_LONG
    S = BOARD_SHORT
    jugadas_colocadas = [ev for ev in historial if not ev.es_paso and ev.ficha_id is not None]

    rect_centro = pygame.Rect(BOARD_CENTER_X - L // 2, BOARD_CENTER_Y - L // 2, L, L)
    if not jugadas_colocadas:
        return [], rect_centro, None, None

    # 1. Ficha central de apertura
    apertura = jugadas_colocadas[0]
    tid0 = apertura.ficha_id  # type: ignore[assignment]
    a0, b0 = apertura.orientacion  # type: ignore[misc]
    if a0 == b0:
        rect0 = pygame.Rect(BOARD_CENTER_X - S // 2, BOARD_CENTER_Y - L // 2, S, L)
        ang0 = calcular_angulo_sprite(tid0, False, a0, b0)
    else:
        rect0 = pygame.Rect(BOARD_CENTER_X - L // 2, BOARD_CENTER_Y - S // 2, L, S)
        ang0 = calcular_angulo_sprite(tid0, True, a0, b0)

    ficha_central = FichaRenderMesa(tid0, apertura.jugador, rect0, ang0, (a0, b0))

    estado_izq = EstadoBrazo(rect_prev=rect0, direccion="LEFT", lane_y=BOARD_CENTER_Y)
    estado_der = EstadoBrazo(rect_prev=rect0, direccion="RIGHT", lane_y=BOARD_CENTER_Y)

    render_izq: List[FichaRenderMesa] = []
    render_der: List[FichaRenderMesa] = []

    for ev in jugadas_colocadas[1:]:
        tid = ev.ficha_id  # type: ignore[assignment]
        p_izq, p_der = ev.orientacion  # type: ignore[misc]
        if ev.lado == "izquierda":
            # En cadena_mesa al insertar a la izquierda: orientacion = (nuevo_izq, viejo_izq)
            ficha_r, estado_izq = _avanzar_brazo(
                estado_izq, tid, ev.jugador, in_pip=p_der, out_pip=p_izq, tipo_brazo="IZQ"
            )
            render_izq.append(ficha_r)
        else:
            # En cadena_mesa al agregar a la derecha: orientacion = (viejo_der, nuevo_der)
            ficha_r, estado_der = _avanzar_brazo(
                estado_der, tid, ev.jugador, in_pip=p_izq, out_pip=p_der, tipo_brazo="DER"
            )
            render_der.append(ficha_r)

    # Calcular cajas fantasma donde aterrizaría la próxima ficha no-doble por izquierda y derecha
    ficha_fantasma_izq, _ = _avanzar_brazo(estado_izq, 1, 0, 0, 1, "IZQ")
    ficha_fantasma_der, _ = _avanzar_brazo(estado_der, 1, 0, 0, 1, "DER")

    todas = list(reversed(render_izq)) + [ficha_central] + render_der
    return todas, rect_centro, ficha_fantasma_izq.rect, ficha_fantasma_der.rect


# ======================================================================
# Gestor de recursos gráficos (temas claro/oscuro, dorsos y escalado)
# ======================================================================


class GestorSprites:
    def __init__(self, raiz: Path) -> None:
        self.raiz = raiz
        self.tema_oscuro = False
        self._raw_claro: Dict[int, pygame.Surface] = {}
        self._raw_oscuro: Dict[int, pygame.Surface] = {}
        self._cache: Dict[Tuple[bool, int, int, int, int], pygame.Surface] = {}
        self._cargar_imagenes()
        self.fondo = self._cargar_fondo()

    def _cargar_imagenes(self) -> None:
        dir_claro = self.raiz / "assets" / "tiles" / "light"
        dir_oscuro = self.raiz / "assets" / "tiles" / "dark"

        for tid in range(28):
            nombre = f"{tid + 1}.png"
            ruta_c = dir_claro / nombre
            surf_c = pygame.image.load(str(ruta_c)).convert_alpha()
            self._raw_claro[tid] = surf_c

            ruta_o = dir_oscuro / nombre
            if ruta_o.exists():
                self._raw_oscuro[tid] = pygame.image.load(str(ruta_o)).convert_alpha()
            else:
                self._raw_oscuro[tid] = surf_c

    def _cargar_fondo(self) -> pygame.Surface:
        ruta_tablero = self.raiz / "assets" / "tablero.png"
        if ruta_tablero.exists():
            img = pygame.image.load(str(ruta_tablero)).convert()
            return pygame.transform.smoothscale(img, (SCREEN_W, SCREEN_H))
        surf = pygame.Surface((SCREEN_W, SCREEN_H))
        surf.fill((22, 48, 36))
        return surf

    def alternar_tema(self) -> None:
        self.tema_oscuro = not self.tema_oscuro

    def obtener_ficha(self, ficha_id: int, ancho_h: int, alto_h: int, angulo: int) -> pygame.Surface:
        """
        Devuelve el sprite escalado a `(ancho_h, alto_h)` (en horizontal base) y luego rotado `angulo`°.
        """
        clave = (self.tema_oscuro, ficha_id, ancho_h, alto_h, angulo)
        if clave not in self._cache:
            base_dict = self._raw_oscuro if self.tema_oscuro else self._raw_claro
            escalada = pygame.transform.smoothscale(base_dict[ficha_id], (ancho_h, alto_h))
            rotada = pygame.transform.rotate(escalada, angulo) if angulo != 0 else escalada
            self._cache[clave] = rotada
        return self._cache[clave]

    def obtener_dorso(self, ancho: int, alto: int) -> pygame.Surface:
        """Genera un dorso biselado acorde al tema actual."""
        clave = (self.tema_oscuro, -1, ancho, alto, 0)
        if clave not in self._cache:
            surf = pygame.Surface((ancho, alto), pygame.SRCALPHA)
            col_base = (44, 48, 56) if self.tema_oscuro else (224, 216, 196)
            col_borde = (22, 24, 30) if self.tema_oscuro else (165, 156, 136)
            col_detalle = (78, 86, 102) if self.tema_oscuro else (194, 185, 164)
            pygame.draw.rect(surf, col_borde, (0, 2, ancho, alto - 2), border_radius=7)
            pygame.draw.rect(surf, col_base, (0, 0, ancho, alto - 3), border_radius=7)
            pygame.draw.rect(surf, col_detalle, (5, 5, ancho - 10, alto - 13), width=2, border_radius=5)
            self._cache[clave] = surf
        return self._cache[clave]


# ======================================================================
# Componentes simples de interfaz
# ======================================================================


@dataclass
class BotonUI:
    etiqueta: str
    rect: pygame.Rect
    accion: str
    color_fondo: Tuple[int, int, int] = (38, 48, 64)

    def dibujar(self, screen: pygame.Surface, font: pygame.font.Font, mouse_pos: Tuple[int, int]) -> None:
        hover = self.rect.collidepoint(mouse_pos)
        bg = tuple(min(255, c + 24) for c in self.color_fondo) if hover else self.color_fondo
        pygame.draw.rect(screen, bg, self.rect, border_radius=7)
        pygame.draw.rect(screen, COL_PANEL_BORDER, self.rect, width=1, border_radius=7)
        txt = font.render(self.etiqueta, True, COL_TEXT)
        screen.blit(txt, txt.get_rect(center=self.rect.center))


# ======================================================================
# Aplicación Principal Pygame
# ======================================================================


class DominoPygameApp:
    def __init__(
        self,
        usar_bd: bool = True,
        jugador_nombre: str = "Jugador",
        semilla_inicial: Optional[int] = None,
        modo_ia_inicial: str = "tigre",
    ) -> None:
        pygame.init()
        pygame.display.set_caption(
            "Domino Analyzer — Parejas 2v2 (Tigre de Carayaca + Minimax + Laboratorio)"
        )
        self.screen = pygame.display.set_mode((SCREEN_W, SCREEN_H))
        self.clock = pygame.time.Clock()

        self.font_sm = pygame.font.SysFont("segoeui", 14)
        self.font_md = pygame.font.SysFont("segoeui", 16, bold=True)
        self.font_lg = pygame.font.SysFont("segoeui", 23, bold=True)
        self.font_xl = pygame.font.SysFont("segoeui", 28, bold=True)

        self.raiz = Path(__file__).resolve().parent
        self.sprites = GestorSprites(self.raiz)

        # Inicializar almacenamiento híbrido con fallback limpio si MySQL está apagado
        self.lmdb_store = None
        self.mysql_repo = None
        self.estado_bd_texto = "En memoria"
        if usar_bd:
            self._conectar_almacenamiento()

        self.game = DominoGame(
            jugador_humano=0,
            jugador_nombre=jugador_nombre,
            modo_ia=modo_ia_inicial,
            evaluar_humano=True,
            lmdb_store=self.lmdb_store,
            mysql_repo=self.mysql_repo,
        )

        # Estado visual, modales y Laboratorio de 28 fichas
        self.manos_abiertas = False
        self.mostrar_modal_analisis = False
        self.laboratorio = LaboratorioManosUI(
            SCREEN_W,
            SCREEN_H,
            self.sprites,
            PLAYER_COLORS,
            self._etiqueta_jugador,
        )

        self.ficha_seleccionada: Optional[int] = None
        self.arrastrando_ficha: Optional[int] = None
        self.pos_arrastre: Tuple[int, int] = (0, 0)
        self.origen_clic: Tuple[int, int] = (0, 0)

        self.pista_actual: Optional[Tuple[int, int, int]] = None  # (tid, extremo, peso)
        self.ultimo_mensaje: str = ""
        self.ultima_eval: Optional[Dict[str, Any]] = None
        self.aviso_paso: Optional[Tuple[int, float]] = None  # (jugador, expira_ts)

        # Hilo en segundo plano para no congelar los 60 FPS durante cálculos del solver
        self._trabajando = False
        self._precalculando = False
        self._progreso_precalculo: float = 0.0
        self._texto_precalculo: str = ""
        self._cancel_precalculo: Optional[threading.Event] = None
        self._hilo_precalculo: Optional[threading.Thread] = None
        self._lock = threading.Lock()
        self._proximo_turno_ia_ts = 0.0

        # Botones superiores (incluye maestro modo_ia='tigre', Análisis [A] y Laboratorio [L])
        self.btn_ia_global = BotonUI("IA: TIGRE [M]", pygame.Rect(762, 8, 148, 32), "ia_global", (154, 72, 18))
        self.botones_barra = [
            BotonUI("Nueva [N]", pygame.Rect(658, 8, 98, 32), "nueva", (30, 64, 110)),
            self.btn_ia_global,
            BotonUI("Análisis [A]", pygame.Rect(916, 8, 108, 32), "analisis", (52, 62, 92)),
            BotonUI("Laboratorio [L]", pygame.Rect(1030, 8, 132, 32), "laboratorio", (20, 92, 98)),
            BotonUI("Manos [V]", pygame.Rect(1168, 8, 108, 32), "ver_manos"),
            BotonUI("Tema [T]", pygame.Rect(1282, 8, 66, 32), "tema"),
        ]
        self._actualizar_etiqueta_ia_global()

        # Interruptores individuales por cada robot (J1, J2, J3) actualizados al renderizar
        self.rects_toggle_robot: Dict[int, pygame.Rect] = {
            1: pygame.Rect(SCREEN_W - 146, 175, 128, 26),
            2: pygame.Rect(SCREEN_W // 2 + 110, 44, 128, 26),
            3: pygame.Rect(18, 175, 128, 26),
        }

        self.boton_pista = BotonUI("Pista IA [H]", pygame.Rect(18, SCREEN_H - 160, 132, 34), "pista", (85, 68, 24))
        self.boton_pasar = BotonUI(
            "Pasar Turno [Espacio]",
            pygame.Rect(SCREEN_W // 2 - 115, SCREEN_H - 246, 230, 40),
            "pasar",
            (153, 52, 38),
        )
        self.boton_cerrar_analisis = pygame.Rect(0, 0, 240, 38)

        # Botones del modal de cierre de mano / partido
        self.boton_modal_nueva = BotonUI(
            "Siguiente Mano [Enter]",
            pygame.Rect(0, 0, 220, 40),
            "nueva",
            (22, 128, 68),
        )
        self.boton_modal_analisis = BotonUI(
            "Análisis Inicial [A]",
            pygame.Rect(0, 0, 190, 40),
            "analisis",
            (42, 68, 108),
        )
        self.boton_modal_reiniciar_suma = BotonUI(
            "Reiniciar Suma (0-0)",
            pygame.Rect(0, 0, 195, 40),
            "reiniciar_partido",
            (110, 48, 48),
        )

        self.iniciar_mano(semilla=semilla_inicial)

    def _conectar_almacenamiento(self) -> None:
        try:
            from storage.lmdb_store import DominoLMDBStore

            lmdb_dir = self.raiz / ".cache" / "domino_lmdb"
            lmdb_dir.mkdir(parents=True, exist_ok=True)
            self.lmdb_store = DominoLMDBStore(str(lmdb_dir), map_size_mb=64)
            self.estado_bd_texto = "LMDB local"
        except Exception:
            self.lmdb_store = None
            return

        try:
            from storage.mysql_repo import DominoMySQLRepo

            repo = DominoMySQLRepo()
            repo.inicializar_esquema(str(self.raiz / "storage" / "schema.sql"))
            self.mysql_repo = repo
            self.estado_bd_texto = "MySQL + LMDB"
        except Exception:
            self.mysql_repo = None
            self.estado_bd_texto = "LMDB (MySQL offline)"

    def _actualizar_etiqueta_ia_global(self) -> None:
        modos = {self.game.obtener_modo_ia(r) for r in (1, 2, 3)}
        if modos == {"tigre"}:
            self.btn_ia_global.etiqueta = "IA: TIGRE [M]"
            self.btn_ia_global.color_fondo = (154, 72, 18)
        elif modos == {"optima"}:
            self.btn_ia_global.etiqueta = "IA: MINIMAX [M]"
            self.btn_ia_global.color_fondo = (36, 58, 104)
        else:
            self.btn_ia_global.etiqueta = "IA: MIXTA [M]"
            self.btn_ia_global.color_fondo = (98, 52, 132)

    def _alternar_ia_global(self) -> None:
        modos = {self.game.obtener_modo_ia(r) for r in (1, 2, 3)}
        nuevo = "optima" if modos == {"tigre"} else "tigre"
        for r in (1, 2, 3):
            self.game.establecer_modo_ia(r, nuevo)
        self._actualizar_etiqueta_ia_global()
        etiqueta = "Tigre de Carayaca (info. imperfecta)" if nuevo == "tigre" else "Minimax (óptima)"
        self.ultimo_mensaje = f"Modo IA de los 3 robots cambiado a: {etiqueta}."

    def _alternar_ia_robot(self, robot: int) -> None:
        nuevo = self.game.alternar_tigre_robot(robot)
        self._actualizar_etiqueta_ia_global()
        nom = "TIGRE" if nuevo == "tigre" else "MINIMAX"
        self.ultimo_mensaje = f"{self._etiqueta_jugador(robot)} configurado en modo IA: {nom}."

    def _cancelar_precalculo_activo(self) -> None:
        if self._cancel_precalculo is not None:
            self._cancel_precalculo.set()
        if self._hilo_precalculo is not None and self._hilo_precalculo.is_alive():
            self._hilo_precalculo.join(timeout=0.35)
        self._precalculando = False

    def _lanzar_precalculo_mano(self) -> None:
        """
        Ejecuta al iniciar la mano todos los cálculos estratégicos en segundo plano
        actualizando el progress bar (0% -> 100%) para que la 1ª jugada sea instantánea.
        """
        cancel_ev = threading.Event()
        self._cancel_precalculo = cancel_ev
        self._precalculando = True
        self._progreso_precalculo = 0.02
        self._texto_precalculo = "Iniciando precálculo Minimax + Tigre + Monte Carlo..."

        hands_snap = self.game.hands
        salidor = self.game.turno_actual

        def _on_prog(frac: float, msg: str) -> None:
            if not cancel_ev.is_set():
                self._progreso_precalculo = frac
                self._texto_precalculo = msg

        def _worker() -> None:
            try:
                with self._lock:
                    res = calcular_probabilidades_mano(
                        hands=hands_snap,
                        salidor=salidor,
                        solver=self.game.solver,
                        lmdb_store=self.lmdb_store,
                        n_simulaciones_mc=120,
                        on_progress=_on_prog,
                        cancel_event=cancel_ev,
                    )
                    if res is not None and not cancel_ev.is_set() and self.game.hands == hands_snap:
                        self.game.probabilidades_iniciales = res
                        mm = res["minimax"]
                        mc = res["tigre_montecarlo"]
                        self.ultimo_mensaje = (
                            f"Precálculo listo ({res['tiempo_calculo_s']:.2f}s) — "
                            f"Minimax: {mm['veredicto']} ({mm['pct_ganar_salidas']}% salidas) | "
                            f"Tigre (120 rep.): {mc['pct_ganar']}% Ganar / {mc['pct_perder']}% Perder. ¡Elige salida!"
                        )
            finally:
                if self._cancel_precalculo is cancel_ev:
                    self._precalculando = False

        hilo = threading.Thread(target=_worker, daemon=True)
        self._hilo_precalculo = hilo
        hilo.start()

    def iniciar_mano(
        self,
        semilla: Optional[int] = None,
        hands_personalizadas: Optional[Tuple[int, int, int, int]] = None,
    ) -> None:
        if self._trabajando:
            return
        self._cancelar_precalculo_activo()

        self.ficha_seleccionada = None
        self.arrastrando_ficha = None
        self.pista_actual = None
        self.ultima_eval = None
        self.aviso_paso = None
        self.mostrar_modal_analisis = False
        self.game.nueva_partida(semilla=semilla, hands=hands_personalizadas)

        info_j0 = self.game.analisis_inicial["individual"][0]
        if hands_personalizadas is not None:
            self.manos_abiertas = True
            self.botones_barra[4].etiqueta = "Manos: Abiertas"
            self.ultimo_mensaje = (
                f"Mano de Laboratorio cargada ({info_j0['calidad']}, {info_j0['puntos_totales']} pts). "
                "Precalculando estrategias..."
            )
        else:
            etiq_sal = self._etiqueta_jugador(self.game.turno_actual)
            modo_sal = "Sorteo inicial" if self.game.origen_salida == "sorteo" else "Rotación derecha"
            self.ultimo_mensaje = (
                f"{modo_sal}: sale {etiq_sal} | Tu mano: {info_j0['calidad']} ({info_j0['puntos_totales']} pts). "
                "Precalculando..."
            )
        self._proximo_turno_ia_ts = time.perf_counter() + 0.45
        self._lanzar_precalculo_mano()

    # ------------------------------------------------------------------
    # Ejecución asíncrona de jugadas (Humano e IA)
    # ------------------------------------------------------------------

    def _lanzar_tarea(self, fn) -> None:
        self._trabajando = True

        def _wrapper() -> None:
            try:
                fn()
            finally:
                self._trabajando = False

        threading.Thread(target=_wrapper, daemon=True).start()

    def _ejecutar_jugada_humana_async(self, ficha_id: int, lado: str) -> None:
        self.ficha_seleccionada = None
        self.arrastrando_ficha = None
        self.pista_actual = None

        def _tarea() -> None:
            with self._lock:
                ev = self.game.jugar_ficha(ficha_id, lado=lado)
                self._procesar_post_evento(ev)
                self._proximo_turno_ia_ts = time.perf_counter() + (AI_STEP_DELAY_MS / 1000.0)

        self._lanzar_tarea(_tarea)

    def _ejecutar_paso_humano(self) -> None:
        if self._trabajando or not self.game.es_turno_humano or self.game.tiene_jugada_legal(0):
            return
        with self._lock:
            ev = self.game.pasar_turno()
            self._procesar_post_evento(ev)
            self._proximo_turno_ia_ts = time.perf_counter() + (AI_STEP_DELAY_MS / 1000.0)

    def _ejecutar_turno_ia_async(self) -> None:
        def _tarea() -> None:
            with self._lock:
                if not self.game.en_curso or self.game.es_turno_humano:
                    return
                ev = self.game.jugar_turno_ia()
                self._procesar_post_evento(ev)
                self._proximo_turno_ia_ts = time.perf_counter() + (AI_STEP_DELAY_MS / 1000.0)

        self._lanzar_tarea(_tarea)

    def _solicitar_pista_async(self) -> None:
        if self._trabajando or self._precalculando or not self.game.es_turno_humano or not self.game.tiene_jugada_legal(0):
            return

        def _tarea() -> None:
            with self._lock:
                pesos = self.game.obtener_pesos_turno()
                maximizing = is_max_player(self.game.jugador_humano)
                (tid, ext), peso = (
                    max(pesos.items(), key=lambda x: x[1])
                    if maximizing
                    else min(pesos.items(), key=lambda x: x[1])
                )
                self.pista_actual = (tid, ext, peso)
                self.ficha_seleccionada = tid
                ext_txt = "centro" if ext == -1 else f"extremo {ext}"
                self.ultimo_mensaje = f"Pista Minimax: {format_tile(tid)} en {ext_txt} (peso {peso:+d} pts)."

        self._lanzar_tarea(_tarea)

    def _procesar_post_evento(self, ev: RegistroJugada) -> None:
        nombre_j = self._etiqueta_jugador(ev.jugador)
        if ev.jugador != 0:
            modo_tag = "Tigre" if self.game.obtener_modo_ia(ev.jugador) == "tigre" else "Minimax"
            nombre_j = f"{nombre_j} [{modo_tag}]"

        if ev.es_paso:
            self.aviso_paso = (ev.jugador, time.perf_counter() + 1.4)
            self.ultimo_mensaje = f"{nombre_j} pasa."
        else:
            ficha_txt = format_tile(ev.ficha_id)  # type: ignore[arg-type]
            detalle = f" — «{ev.enunciado_tactico}»" if ev.enunciado_tactico else ""
            self.ultimo_mensaje = f"{nombre_j} jugó {ficha_txt} ({ev.lado}){detalle}"
            if ev.evaluacion is not None:
                self.ultima_eval = ev.evaluacion

    @staticmethod
    def _etiqueta_jugador(p: int) -> str:
        return {
            0: "J0 (Tú)",
            1: "J1 (Rival Der.)",
            2: "J2 (Tu Pareja)",
            3: "J3 (Rival Izq.)",
        }[p]

    # ------------------------------------------------------------------
    # Geometría de la mano humana y detección de destinos
    # ------------------------------------------------------------------

    def _rects_mano_humana(self) -> List[Tuple[int, pygame.Rect]]:
        ids = mask_to_list(self.game.hands[0])
        n = len(ids)
        if n == 0:
            return []
        espacio = 10
        ancho_total = n * HUMAN_SHORT + (n - 1) * espacio
        x0 = (SCREEN_W - ancho_total) // 2
        y_base = SCREEN_H - HUMAN_LONG - 14
        resultado: List[Tuple[int, pygame.Rect]] = []
        for idx, tid in enumerate(ids):
            elevacion = -12 if tid == self.ficha_seleccionada else 0
            rect = pygame.Rect(x0 + idx * (HUMAN_SHORT + espacio), y_base + elevacion, HUMAN_SHORT, HUMAN_LONG)
            resultado.append((tid, rect))
        return resultado

    def _destinos_legales_para_ficha(
        self,
        ficha_id: int,
        rect_centro: pygame.Rect,
        rect_izq: Optional[pygame.Rect],
        rect_der: Optional[pygame.Rect],
    ) -> List[Tuple[JugadaLegal, pygame.Rect]]:
        if not self.game.es_turno_humano:
            return []
        legales = [j for j in self.game.obtener_jugadas_legales(0) if j.ficha_id == ficha_id]
        destinos: List[Tuple[JugadaLegal, pygame.Rect]] = []
        for j in legales:
            if j.lado == "centro":
                destinos.append((j, rect_centro))
            elif j.lado == "izquierda" and rect_izq is not None:
                destinos.append((j, rect_izq))
            elif j.lado == "derecha" and rect_der is not None:
                destinos.append((j, rect_der))
        return destinos

    # ------------------------------------------------------------------
    # Manejo de eventos
    # ------------------------------------------------------------------

    def manejar_eventos(
        self,
        rect_centro: pygame.Rect,
        rect_izq: Optional[pygame.Rect],
        rect_der: Optional[pygame.Rect],
    ) -> bool:
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                return False

            # 1. Si el Laboratorio Drag & Drop está abierto, delegar todos los eventos a él
            if self.laboratorio.activo:
                nuevas_manos = self.laboratorio.manejar_evento(event)
                if nuevas_manos is not None:
                    self.iniciar_mano(hands_personalizadas=nuevas_manos)
                continue

            # 2. Si el modal de Análisis Inicial [A] está abierto
            if self.mostrar_modal_analisis:
                if event.type == pygame.KEYDOWN and event.key in (pygame.K_ESCAPE, pygame.K_a):
                    self.mostrar_modal_analisis = False
                elif (
                    event.type == pygame.MOUSEBUTTONDOWN
                    and event.button == 1
                    and self.boton_cerrar_analisis.collidepoint(event.pos)
                ):
                    self.mostrar_modal_analisis = False
                continue

            if event.type == pygame.KEYDOWN:
                if event.key == pygame.K_ESCAPE:
                    self.ficha_seleccionada = None
                    self.arrastrando_ficha = None
                elif event.key == pygame.K_n or (event.key == pygame.K_RETURN and self.game.terminada):
                    self.iniciar_mano()
                elif event.key == pygame.K_m:
                    self._alternar_ia_global()
                elif event.key == pygame.K_a:
                    self.mostrar_modal_analisis = not self.mostrar_modal_analisis
                elif event.key == pygame.K_l and not self._trabajando:
                    self._cancelar_precalculo_activo()
                    self.laboratorio.abrir(self.game.manos_iniciales)
                elif event.key == pygame.K_v:
                    self._alternar_visibilidad_manos()
                elif event.key == pygame.K_t:
                    self.sprites.alternar_tema()
                elif event.key == pygame.K_h:
                    self._solicitar_pista_async()
                elif event.key == pygame.K_SPACE:
                    self._ejecutar_paso_humano()
                elif event.key in (pygame.K_1, pygame.K_2, pygame.K_3):
                    robot_idx = int(event.unicode)
                    self._alternar_ia_robot(robot_idx)

            elif event.type == pygame.MOUSEBUTTONDOWN and event.button == 1:
                pos = event.pos

                # Modal de fin de partida
                if self.game.terminada:
                    if self.boton_modal_nueva.rect.collidepoint(pos):
                        self.iniciar_mano()
                        continue
                    if self.boton_modal_analisis.rect.collidepoint(pos):
                        self.mostrar_modal_analisis = True
                        continue
                    if self.boton_modal_reiniciar_suma.rect.collidepoint(pos):
                        self.game.reiniciar_partido()
                        self.iniciar_mano()
                        continue
                    # Permitir también usar la barra superior estando en fin de mano
                    accion_top = self._verificar_clic_botones(pos)
                    if accion_top:
                        self._ejecutar_accion_ui(accion_top)
                    continue

                # Interruptores individuales IA Tigre / Minimax de cada robot (J1, J2, J3)
                robot_clic = next(
                    (r for r, rect_r in self.rects_toggle_robot.items() if rect_r.collidepoint(pos)),
                    None,
                )
                if robot_clic is not None:
                    self._alternar_ia_robot(robot_clic)
                    continue

                # Botones superiores e inferiores
                accion_btn = self._verificar_clic_botones(pos)
                if accion_btn:
                    self._ejecutar_accion_ui(accion_btn)
                    continue

                if self._trabajando or self._precalculando or not self.game.es_turno_humano:
                    continue

                # Si ya había una ficha seleccionada y hace clic en una zona de destino verde
                if self.ficha_seleccionada is not None:
                    destinos = self._destinos_legales_para_ficha(
                        self.ficha_seleccionada, rect_centro, rect_izq, rect_der
                    )
                    jugada_clic = next(
                        (j for j, r in destinos if r.inflate(28, 28).collidepoint(pos)),
                        None,
                    )
                    if jugada_clic is not None:
                        self._ejecutar_jugada_humana_async(jugada_clic.ficha_id, jugada_clic.lado)
                        continue

                # Verificar si hizo clic sobre una ficha de su mano
                jugables_ids = {j.ficha_id for j in self.game.obtener_jugadas_legales(0)}
                for tid, rect in reversed(self._rects_mano_humana()):
                    if rect.collidepoint(pos):
                        if tid in jugables_ids:
                            self.arrastrando_ficha = tid
                            self.ficha_seleccionada = tid
                            self.pos_arrastre = pos
                            self.origen_clic = pos
                        else:
                            self.ultimo_mensaje = f"La ficha {format_tile(tid)} no encaja en los extremos actuales."
                        break

            elif event.type == pygame.MOUSEMOTION:
                if self.arrastrando_ficha is not None:
                    self.pos_arrastre = event.pos

            elif event.type == pygame.MOUSEBUTTONUP and event.button == 1:
                if self.arrastrando_ficha is not None:
                    tid = self.arrastrando_ficha
                    pos = event.pos
                    self.arrastrando_ficha = None

                    destinos = self._destinos_legales_para_ficha(tid, rect_centro, rect_izq, rect_der)
                    dist_clic = abs(pos[0] - self.origen_clic[0]) + abs(pos[1] - self.origen_clic[1])

                    jugada_drop = next(
                        (j for j, r in destinos if r.inflate(44, 44).collidepoint(pos)),
                        None,
                    )
                    if jugada_drop is not None:
                        self._ejecutar_jugada_humana_async(jugada_drop.ficha_id, jugada_drop.lado)
                        continue

                    if dist_clic < 12 and destinos:
                        extremos_posibles = {j.extremo_jugado for j, _ in destinos}
                        if len(extremos_posibles) == 1:
                            elegida = destinos[0][0]
                            self._ejecutar_jugada_humana_async(elegida.ficha_id, elegida.lado)
                        else:
                            self.ficha_seleccionada = tid
                            self.ultimo_mensaje = (
                                f"{format_tile(tid)} sirve por ambos lados: haz clic en el recuadro "
                                f"verde izquierdo ({self.game.extremo_izq}) o derecho ({self.game.extremo_der})."
                            )

        return True

    def _verificar_clic_botones(self, pos: Tuple[int, int]) -> Optional[str]:
        for b in self.botones_barra:
            if b.rect.collidepoint(pos):
                return b.accion
        if self.boton_pista.rect.collidepoint(pos):
            return self.boton_pista.accion
        if (
            self.game.es_turno_humano
            and not self.game.tiene_jugada_legal(0)
            and self.boton_pasar.rect.collidepoint(pos)
        ):
            return self.boton_pasar.accion
        return None

    def _ejecutar_accion_ui(self, accion: str) -> None:
        if accion == "nueva":
            self.iniciar_mano()
        elif accion == "ia_global":
            self._alternar_ia_global()
        elif accion == "analisis":
            self.mostrar_modal_analisis = not self.mostrar_modal_analisis
        elif accion == "laboratorio":
            if not self._trabajando:
                self._cancelar_precalculo_activo()
                self.laboratorio.abrir(self.game.manos_iniciales)
        elif accion == "ver_manos":
            self._alternar_visibilidad_manos()
        elif accion == "tema":
            self.sprites.alternar_tema()
        elif accion == "pista":
            self._solicitar_pista_async()
        elif accion == "pasar":
            self._ejecutar_paso_humano()

    def _alternar_visibilidad_manos(self) -> None:
        self.manos_abiertas = not self.manos_abiertas
        self.botones_barra[4].etiqueta = (
            "Manos: Abiertas" if self.manos_abiertas else "Manos: Ocultas"
        )

    # ------------------------------------------------------------------
    # Renderizado completo del fotograma
    # ------------------------------------------------------------------

    def renderizar(
        self,
        fichas_mesa: List[FichaRenderMesa],
        rect_centro: pygame.Rect,
        rect_izq: Optional[pygame.Rect],
        rect_der: Optional[pygame.Rect],
    ) -> None:
        # Si está abierto el Laboratorio Drag & Drop, renderizar su pantalla dedicada
        if self.laboratorio.activo:
            self.laboratorio.renderizar(
                self.screen, (self.font_sm, self.font_md, self.font_lg)
            )
            pygame.display.flip()
            return

        mouse_pos = pygame.mouse.get_pos()
        self.screen.blit(self.sprites.fondo, (0, 0))

        # 1. Barra superior
        self._dibujar_barra_superior(mouse_pos)

        # 2. Cadena de fichas orientadas y coloreadas por jugador
        self._dibujar_cadena_mesa(fichas_mesa)

        # 3. Zonas de destino válidas
        self._dibujar_zonas_destino(rect_centro, rect_izq, rect_der)

        # 4. Manos de los 4 jugadores + interruptores individuales de IA por robot
        self._dibujar_manos_ia(mouse_pos)
        self._dibujar_mano_humana(mouse_pos)

        # 5. Diagnóstico inicial + estado táctico + explicador táctico
        self._dibujar_hud_evaluacion(mouse_pos)

        # 6. Ficha siendo arrastrada
        if self.arrastrando_ficha is not None:
            surf_drag = self.sprites.obtener_ficha(self.arrastrando_ficha, HUMAN_LONG, HUMAN_SHORT, 90)
            rect_drag = surf_drag.get_rect(center=self.pos_arrastre)
            self.screen.blit(surf_drag, rect_drag)
            pygame.draw.rect(self.screen, COL_ACCENT, rect_drag.inflate(4, 4), width=2, border_radius=6)

        # 7. Modal de cierre de mano / suma de puntos del partido
        if self.game.terminada and not self.mostrar_modal_analisis:
            self._dibujar_modal_resumen(mouse_pos)

        # 8. Modal de Análisis Individual y en Conjunto [A]
        if self.mostrar_modal_analisis:
            dibujar_modal_analisis(
                self.screen,
                self.game.analisis_inicial,
                self.game.probabilidades_iniciales,
                PLAYER_COLORS,
                self._etiqueta_jugador,
                (self.font_sm, self.font_md, self.font_lg),
                self.boton_cerrar_analisis,
                mouse_pos,
            )

        # 9. Progress Bar de precálculo estratégico al iniciar la mano
        if self._precalculando:
            self._dibujar_progress_bar_precalculo()

        pygame.display.flip()

    def _dibujar_progress_bar_precalculo(self) -> None:
        velo = pygame.Surface((SCREEN_W, SCREEN_H), pygame.SRCALPHA)
        velo.fill((8, 12, 18, 155))
        self.screen.blit(velo, (0, 0))

        caja = pygame.Rect(SCREEN_W // 2 - 320, BOARD_CENTER_Y - 82, 640, 164)
        pygame.draw.rect(self.screen, (18, 25, 36), caja, border_radius=12)
        pygame.draw.rect(self.screen, COL_ACCENT, caja, width=2, border_radius=12)

        tit = self.font_md.render(
            "PRECALCULANDO ESTRATEGIAS DE LA MANO (MINIMAX + TIGRE + MONTE CARLO)",
            True,
            COL_ACCENT,
        )
        self.screen.blit(tit, tit.get_rect(center=(caja.centerx, caja.y + 28)))

        # Barra de progreso horizontal con porcentaje centrado
        barra = pygame.Rect(caja.x + 32, caja.y + 58, caja.width - 64, 28)
        pygame.draw.rect(self.screen, (30, 40, 56), barra, border_radius=8)
        fill_w = int(round(barra.width * max(0.0, min(1.0, self._progreso_precalculo))))
        if fill_w > 0:
            col_fill = (34, 197, 94) if self._progreso_precalculo >= 0.85 else (56, 189, 248)
            pygame.draw.rect(self.screen, col_fill, (barra.x, barra.y, fill_w, barra.height), border_radius=8)
        pygame.draw.rect(self.screen, (110, 132, 160), barra, width=1, border_radius=8)

        pct_txt = self.font_md.render(f"{int(round(self._progreso_precalculo * 100))}%", True, (255, 255, 255))
        self.screen.blit(pct_txt, pct_txt.get_rect(center=barra.center))

        estado_surf = self.font_sm.render(self._texto_precalculo[:78], True, COL_TEXT)
        self.screen.blit(estado_surf, estado_surf.get_rect(center=(caja.centerx, caja.y + 108)))

        nota = self.font_sm.render(
            "Al finalizar, tu primera jugada y el panel de probabilidades [A] responderán al instante.",
            True,
            COL_MUTED,
        )
        self.screen.blit(nota, nota.get_rect(center=(caja.centerx, caja.y + 136)))

    def _dibujar_barra_superior(self, mouse_pos: Tuple[int, int]) -> None:
        barra = pygame.Surface((SCREEN_W, 48), pygame.SRCALPHA)
        barra.fill((12, 16, 22, 230))
        self.screen.blit(barra, (0, 0))
        pygame.draw.line(self.screen, COL_PANEL_BORDER, (0, 48), (SCREEN_W, 48), 1)

        titulo = self.font_md.render("DOMINO ANALYZER", True, COL_ACCENT)
        self.screen.blit(titulo, (16, 13))

        marcador = self.font_md.render(
            f"Suma Nosotros: {self.game.puntos_partido_max}/{self.game.meta_puntos}  |  "
            f"Rivales: {self.game.puntos_partido_min}/{self.game.meta_puntos}  |  "
            f"BD: {self.estado_bd_texto}",
            True,
            COL_TEXT,
        )
        self.screen.blit(marcador, (186, 13))

        for b in self.botones_barra:
            b.dibujar(self.screen, self.font_sm, mouse_pos)

    def _dibujar_cadena_mesa(self, fichas_mesa: List[FichaRenderMesa]) -> None:
        # Sombra sutil del área central cuando la mesa está vacía
        if not fichas_mesa:
            guia = self.font_sm.render(
                "Tu salida: haz clic o arrastra cualquier ficha de tu mano para abrir", True, COL_MUTED
            )
            self.screen.blit(guia, guia.get_rect(center=(BOARD_CENTER_X, BOARD_CENTER_Y + 58)))

        ultimo_tid: Optional[int] = None
        for ev in reversed(self.game.historial):
            if not ev.es_paso and ev.ficha_id is not None:
                ultimo_tid = ev.ficha_id
                break

        for fm in fichas_mesa:
            col_jugador = PLAYER_COLORS[fm.jugador]
            sombra = fm.rect.move(2, 3)
            pygame.draw.rect(self.screen, (0, 0, 0, 120), sombra, border_radius=5)

            surf = self.sprites.obtener_ficha(fm.ficha_id, BOARD_LONG, BOARD_SHORT, fm.angulo)
            self.screen.blit(surf, fm.rect)

            # Tinte translúcido + marco del color del jugador que colocó la ficha
            tinte = pygame.Surface((fm.rect.width, fm.rect.height), pygame.SRCALPHA)
            pygame.draw.rect(
                tinte,
                (col_jugador[0], col_jugador[1], col_jugador[2], 46),
                (0, 0, fm.rect.width, fm.rect.height),
                border_radius=5,
            )
            self.screen.blit(tinte, fm.rect.topleft)
            pygame.draw.rect(self.screen, col_jugador, fm.rect.inflate(2, 2), width=3, border_radius=5)

            # Halo blanco exterior para identificar además cuál fue la última ficha jugada
            if len(fichas_mesa) > 1 and fm.ficha_id == ultimo_tid:
                pygame.draw.rect(self.screen, (255, 255, 255), fm.rect.inflate(6, 6), width=2, border_radius=6)

    def _dibujar_zonas_destino(
        self,
        rect_centro: pygame.Rect,
        rect_izq: Optional[pygame.Rect],
        rect_der: Optional[pygame.Rect],
    ) -> None:
        if not self.game.es_turno_humano or self._trabajando:
            return

        ficha_activa = self.arrastrando_ficha if self.arrastrando_ficha is not None else self.ficha_seleccionada
        if ficha_activa is not None:
            destinos = self._destinos_legales_para_ficha(ficha_activa, rect_centro, rect_izq, rect_der)
        else:
            # Mostrar marcadores tenues en los extremos abiertos cuando hay jugadas disponibles
            destinos = []
            vistas = set()
            for j in self.game.obtener_jugadas_legales(0):
                if j.lado not in vistas:
                    vistas.add(j.lado)
                    r = rect_centro if j.lado == "centro" else (rect_izq if j.lado == "izquierda" else rect_der)
                    if r is not None:
                        destinos.append((j, r))

        for j, rect in destinos:
            activo = ficha_activa is not None
            relleno = pygame.Surface((rect.width, rect.height), pygame.SRCALPHA)
            relleno.fill((34, 197, 94, 85 if activo else 35))
            self.screen.blit(relleno, rect.topleft)
            pygame.draw.rect(
                self.screen,
                COL_DROP_OK if activo else (110, 210, 145),
                rect,
                width=3 if activo else 2,
                border_radius=5,
            )
            etiqueta = "SALIDA" if j.lado == "centro" else f"{j.extremo_jugado}"
            lbl = self.font_md.render(etiqueta, True, COL_TEXT)
            self.screen.blit(lbl, lbl.get_rect(center=rect.center))

    def _dibujar_manos_ia(self, mouse_pos: Tuple[int, int]) -> None:
        mostrar_caras = self.manos_abiertas or self.game.terminada
        espacio = 6

        # J2 — Arriba (Tu Pareja, fichas verticales)
        ids_j2 = mask_to_list(self.game.hands[2])
        w_j2 = len(ids_j2) * AI_SHORT + max(0, len(ids_j2) - 1) * espacio
        x_j2 = (SCREEN_W - w_j2) // 2
        y_j2 = 84
        fondo_j2 = self._dibujar_etiqueta_jugador(2, (SCREEN_W // 2 - 68, 64))
        self.rects_toggle_robot[2] = pygame.Rect(fondo_j2.right + 8, fondo_j2.top, 128, fondo_j2.height)
        self._dibujar_toggle_robot(2, self.rects_toggle_robot[2], mouse_pos)
        for i, tid in enumerate(ids_j2):
            pos = (x_j2 + i * (AI_SHORT + espacio), y_j2)
            surf = (
                self.sprites.obtener_ficha(tid, AI_LONG, AI_SHORT, 90)
                if mostrar_caras
                else self.sprites.obtener_dorso(AI_SHORT, AI_LONG)
            )
            self.screen.blit(surf, pos)

        # J3 — Izquierda (Rival, fichas horizontales)
        ids_j3 = mask_to_list(self.game.hands[3])
        h_j3 = len(ids_j3) * AI_SHORT + max(0, len(ids_j3) - 1) * espacio
        y_j3 = max(210, BOARD_CENTER_Y - h_j3 // 2)
        x_j3 = 20
        fondo_j3 = self._dibujar_etiqueta_jugador(3, (90, y_j3 - 48))
        self.rects_toggle_robot[3] = pygame.Rect(fondo_j3.left, fondo_j3.bottom + 4, 132, 24)
        self._dibujar_toggle_robot(3, self.rects_toggle_robot[3], mouse_pos)
        for i, tid in enumerate(ids_j3):
            pos = (x_j3, y_j3 + i * (AI_SHORT + espacio))
            surf = (
                self.sprites.obtener_ficha(tid, AI_LONG, AI_SHORT, 0)
                if mostrar_caras
                else self.sprites.obtener_dorso(AI_LONG, AI_SHORT)
            )
            self.screen.blit(surf, pos)

        # J1 — Derecha (Rival, fichas horizontales)
        ids_j1 = mask_to_list(self.game.hands[1])
        h_j1 = len(ids_j1) * AI_SHORT + max(0, len(ids_j1) - 1) * espacio
        y_j1 = max(210, BOARD_CENTER_Y - h_j1 // 2)
        x_j1 = SCREEN_W - AI_LONG - 20
        fondo_j1 = self._dibujar_etiqueta_jugador(1, (SCREEN_W - 90, y_j1 - 48))
        self.rects_toggle_robot[1] = pygame.Rect(fondo_j1.right - 132, fondo_j1.bottom + 4, 132, 24)
        self._dibujar_toggle_robot(1, self.rects_toggle_robot[1], mouse_pos)
        for i, tid in enumerate(ids_j1):
            pos = (x_j1, y_j1 + i * (AI_SHORT + espacio))
            surf = (
                self.sprites.obtener_ficha(tid, AI_LONG, AI_SHORT, 0)
                if mostrar_caras
                else self.sprites.obtener_dorso(AI_LONG, AI_SHORT)
            )
            self.screen.blit(surf, pos)

    def _dibujar_toggle_robot(self, robot: int, rect: pygame.Rect, mouse_pos: Tuple[int, int]) -> None:
        es_tigre = self.game.obtener_modo_ia(robot) == "tigre"
        hover = rect.collidepoint(mouse_pos)
        base_bg = (154, 72, 18) if es_tigre else (30, 56, 108)
        bg = tuple(min(255, c + 24) for c in base_bg) if hover else base_bg
        borde = (250, 204, 21) if es_tigre else (96, 165, 250)
        pygame.draw.rect(self.screen, bg, rect, border_radius=6)
        pygame.draw.rect(self.screen, borde, rect, width=1, border_radius=6)
        txt = f"IA: {'TIGRE' if es_tigre else 'MINIMAX'} [{robot}]"
        lbl = self.font_sm.render(txt, True, COL_TEXT)
        self.screen.blit(lbl, lbl.get_rect(center=rect.center))

    def _dibujar_etiqueta_jugador(self, jugador: int, centro: Tuple[int, int]) -> pygame.Rect:
        es_turno = self.game.en_curso and self.game.turno_actual == jugador
        col_jugador = PLAYER_COLORS[jugador]
        prefijo = "TURNO: " if es_turno else ""
        texto = f"{prefijo}{self._etiqueta_jugador(jugador)}"
        color_txt = COL_TEXT
        if self.aviso_paso and self.aviso_paso[0] == jugador and time.perf_counter() < self.aviso_paso[1]:
            texto += " — ¡PASÓ!"
            color_txt = (252, 165, 165)

        surf = self.font_md.render(texto, True, color_txt)
        ancho_total = surf.get_width() + 20
        fondo = pygame.Rect(0, 0, ancho_total + 18, surf.get_height() + 8)
        fondo.center = centro
        if fondo.left < 12:
            fondo.left = 12
        if fondo.right > SCREEN_W - 12:
            fondo.right = SCREEN_W - 12

        panel = pygame.Surface((fondo.width, fondo.height), pygame.SRCALPHA)
        panel.fill((14, 19, 27, 232 if es_turno else 190))
        self.screen.blit(panel, fondo.topleft)

        pygame.draw.rect(self.screen, col_jugador, fondo, width=3 if es_turno else 2, border_radius=7)
        if es_turno:
            pygame.draw.rect(self.screen, (255, 255, 255), fondo.inflate(4, 4), width=1, border_radius=8)

        cx_dot = fondo.left + 14
        cy_dot = fondo.centery
        pygame.draw.circle(self.screen, col_jugador, (cx_dot, cy_dot), 6)
        pygame.draw.circle(self.screen, (255, 255, 255), (cx_dot, cy_dot), 6, width=1)

        self.screen.blit(surf, (cx_dot + 12, fondo.top + 4))
        return fondo

    def _dibujar_mano_humana(self, mouse_pos: Tuple[int, int]) -> None:
        jugables_ids = (
            {j.ficha_id for j in self.game.obtener_jugadas_legales(0)}
            if self.game.es_turno_humano
            else set()
        )
        self._dibujar_etiqueta_jugador(0, (SCREEN_W // 2, SCREEN_H - HUMAN_LONG - 38))

        for tid, rect in self._rects_mano_humana():
            if tid == self.arrastrando_ficha:
                continue

            es_jugable = tid in jugables_ids
            hover = es_jugable and rect.collidepoint(mouse_pos) and not self._trabajando
            rect_draw = rect.move(0, -6) if hover else rect

            surf = self.sprites.obtener_ficha(tid, HUMAN_LONG, HUMAN_SHORT, 90)
            if self.game.es_turno_humano and not es_jugable:
                copia = surf.copy()
                copia.fill((145, 145, 145, 255), special_flags=pygame.BLEND_RGBA_MULT)
                self.screen.blit(copia, rect_draw)
            else:
                self.screen.blit(surf, rect_draw)

            if self.pista_actual and self.pista_actual[0] == tid:
                pygame.draw.rect(self.screen, COL_HINT, rect_draw.inflate(6, 6), width=3, border_radius=7)
            elif tid == self.ficha_seleccionada:
                pygame.draw.rect(self.screen, COL_ACCENT, rect_draw.inflate(4, 4), width=3, border_radius=6)
            elif es_jugable:
                pygame.draw.rect(self.screen, COL_DROP_OK, rect_draw.inflate(2, 2), width=2, border_radius=6)

        if self.game.es_turno_humano and not jugables_ids and not self._trabajando:
            self.boton_pasar.dibujar(self.screen, self.font_md, mouse_pos)

    def _dibujar_hud_evaluacion(self, mouse_pos: Tuple[int, int]) -> None:
        # 1. Botón de pista + Tarjeta izquierda con el Análisis Inicial de Mano (fallas, dobles, puntos, calidad)
        if self.game.es_turno_humano and self.game.tiene_jugada_legal(0):
            self.boton_pista.dibujar(self.screen, self.font_sm, mouse_pos)

        if self.game.analisis_inicial:
            info_j0 = self.game.analisis_inicial["individual"][0]
            probs = self.game.probabilidades_iniciales
            card_izq = pygame.Rect(18, SCREEN_H - 126, 430, 112)
            s_izq = pygame.Surface((card_izq.width, card_izq.height), pygame.SRCALPHA)
            s_izq.fill((14, 18, 25, 234))
            self.screen.blit(s_izq, card_izq.topleft)

            col_cal = CALIDAD_COLORS.get(info_j0["calidad"], COL_ACCENT)
            pygame.draw.rect(self.screen, col_cal, card_izq, width=2, border_radius=8)

            fallas_s = "0" if not info_j0["fallas"] else ",".join(map(str, info_j0["fallas"]))
            l1 = self.font_md.render(
                f"Mano J0: {info_j0['calidad']} ({info_j0['puntos_totales']} pts | {len(info_j0['dobles'])} dob | fallas: {fallas_s})",
                True,
                col_cal,
            )
            self.screen.blit(l1, (card_izq.x + 12, card_izq.y + 7))

            if probs is not None:
                mm = probs["minimax"]
                tg = probs["tigre_mesa"]
                mc = probs["tigre_montecarlo"]
                l2 = self.font_sm.render(
                    f"Minimax: {mm['pct_ganar_salidas']}% G / {mm['pct_perder_salidas']}% P "
                    f"(Ópt {mm['mejor_ficha_txt']}: {mm['mejor_peso']:+d} pts)",
                    True,
                    COL_ACCENT,
                )
                l3 = self.font_sm.render(
                    f"Tigre  : Mesa {tg['pct_ganar_salidas']}% G ({tg['peso_salida_elegida']:+d}) | "
                    f"120 rep: {mc['pct_ganar']}% G / {mc['pct_perder']}% P",
                    True,
                    COL_HINT,
                )
                l4 = self.font_sm.render(
                    "Pulsa Análisis [A] para ver los 4 jugadores, parejas y 7 salidas",
                    True,
                    COL_MUTED,
                )
            else:
                l2 = self.font_sm.render("Calculando probabilidad de ganar con Minimax...", True, COL_TEXT)
                l3 = self.font_sm.render("Calculando probabilidad de ganar con Tigre...", True, COL_MUTED)
                l4 = self.font_sm.render("Espera unos segundos a que complete el precálculo", True, COL_MUTED)

            self.screen.blit(l2, (card_izq.x + 12, card_izq.y + 34))
            self.screen.blit(l3, (card_izq.x + 12, card_izq.y + 58))
            self.screen.blit(l4, (card_izq.x + 12, card_izq.y + 83))

        # 2. Panel central con el enunciado táctico vivo de la última acción
        panel_w = 880
        panel_rect = pygame.Rect((SCREEN_W - panel_w) // 2, SCREEN_H - 196, panel_w, 32)
        panel = pygame.Surface((panel_rect.width, panel_rect.height), pygame.SRCALPHA)
        panel.fill(COL_PANEL)
        self.screen.blit(panel, panel_rect.topleft)
        pygame.draw.rect(self.screen, COL_PANEL_BORDER, panel_rect, width=1, border_radius=7)

        texto_estado = "Calculando evaluación..." if self._trabajando else self.ultimo_mensaje
        txt = self.font_sm.render(texto_estado, True, COL_HINT if self._trabajando else COL_TEXT)
        self.screen.blit(txt, txt.get_rect(center=panel_rect.center))

        # 3. Tarjeta derecha: Explicador Táctico ("Coach Tigre" + Minimax)
        if self.ultima_eval is not None:
            ev = self.ultima_eval
            card = pygame.Rect(SCREEN_W - 438, SCREEN_H - 126, 420, 112)
            surf_c = pygame.Surface((card.width, card.height), pygame.SRCALPHA)
            surf_c.fill((14, 18, 25, 236))
            self.screen.blit(surf_c, card.topleft)

            col_c = CLASIF_COLORS.get(ev["clasificacion"], COL_ACCENT)
            pygame.draw.rect(self.screen, col_c, card, width=2, border_radius=8)

            encabezado = self.font_md.render(
                f"Explicador: {ev['clasificacion']} (Δ {ev['delta']} pts)", True, col_c
            )
            jugada_h = format_tile(ev["ficha_humana"])
            jugada_o = format_tile(ev["ficha_optima"])
            det1 = self.font_sm.render(
                f"Jugaste {jugada_h} ({ev['peso_humano']:+d})  |  Minimax: {jugada_o} ({ev['peso_optimo']:+d})",
                True,
                COL_TEXT,
            )
            maniobra = ev.get("maniobra_humana", "")
            consejo = f"Tigre: {ev.get('jugada_tigre', '')} — {ev.get('consejo_tigre', '')}"
            det2 = self.font_sm.render(f"Tú: {maniobra}"[:58], True, (186, 230, 253))
            det3 = self.font_sm.render(consejo[:60], True, COL_HINT)

            self.screen.blit(encabezado, (card.x + 12, card.y + 6))
            self.screen.blit(det1, (card.x + 12, card.y + 32))
            self.screen.blit(det2, (card.x + 12, card.y + 56))
            self.screen.blit(det3, (card.x + 12, card.y + 80))

    def _dibujar_modal_resumen(self, mouse_pos: Tuple[int, int]) -> None:
        velo = pygame.Surface((SCREEN_W, SCREEN_H), pygame.SRCALPHA)
        velo.fill((8, 12, 18, 188))
        self.screen.blit(velo, (0, 0))

        modal = pygame.Rect(SCREEN_W // 2 - 460, SCREEN_H // 2 - 275, 920, 550)
        pygame.draw.rect(self.screen, (19, 25, 35), modal, border_radius=12)
        pygame.draw.rect(self.screen, COL_ACCENT, modal, width=2, border_radius=12)

        resumen = self.game.resumen_partida()
        pts_h = resumen["puntaje_equipo_humano"] or 0
        gano_humano = pts_h > 0
        color_tit = COL_DROP_OK if gano_humano else ((248, 113, 113) if pts_h < 0 else COL_HINT)

        if resumen["partido_terminado"]:
            campeon = "¡VICTORIA DEL PARTIDO (NOSOTROS >= 100 PTS)!" if resumen["suma_puntos_nosotros"] >= resumen["meta_puntos"] else "FIN DEL PARTIDO — GANAN RIVALES (>= 100 PTS)"
            tit_str = campeon
        elif resumen["motivo_fin"] == "DOMINO":
            tit_str = f"¡DOMINÓ de {self._etiqueta_jugador(resumen['ganador_jugador'])}!"
        else:
            tit_str = "¡MANO CERRADA POR TRANCA!"

        t_surf = self.font_xl.render(tit_str, True, color_tit)
        self.screen.blit(t_surf, t_surf.get_rect(center=(SCREEN_W // 2, modal.y + 32)))

        # Bloque destacado de Suma de Puntos Obtenidos (en la mano y acumulado total)
        caja_pts = pygame.Rect(modal.x + 36, modal.y + 62, modal.width - 72, 62)
        pygame.draw.rect(self.screen, (26, 35, 49), caja_pts, border_radius=8)
        pygame.draw.rect(self.screen, (72, 92, 118), caja_pts, width=1, border_radius=8)

        p0, p1, p2, p3 = resumen["tantos_restantes"]
        linea_mano = (
            f"Puntos obtenidos en esta mano: Nosotros +{resumen['puntos_obtenidos_nosotros_mano']} pts  |  "
            f"Rivales +{resumen['puntos_obtenidos_ellos_mano']} pts   "
            f"(Restantes: J0+J2={p0 + p2} pts vs J1+J3={p1 + p3} pts)"
        )
        linea_suma = (
            f"SUMA TOTAL OBTENIDA ({resumen['manos_completadas']} mano(s)):   "
            f"Nosotros (J0+J2) = {resumen['suma_puntos_nosotros']} pts   |   "
            f"Rivales (J1+J3) = {resumen['suma_puntos_ellos']} pts   (Meta: {resumen['meta_puntos']} pts)"
        )
        self.screen.blit(
            self.font_sm.render(linea_mano, True, COL_TEXT),
            self.font_sm.render(linea_mano, True, COL_TEXT).get_rect(center=(SCREEN_W // 2, caja_pts.y + 18)),
        )
        self.screen.blit(
            self.font_md.render(linea_suma, True, COL_HINT),
            self.font_md.render(linea_suma, True, COL_HINT).get_rect(center=(SCREEN_W // 2, caja_pts.y + 44)),
        )

        metricas_str = (
            f"Precisión Minimax: {resumen['aciertos_optimos']}/{resumen['turnos_evaluados']} "
            f"({resumen['precision_simple']}%)   |   "
            f"Delta promedio: {resumen['delta_promedio']} pts"
        )
        m_surf = self.font_md.render(metricas_str, True, COL_ACCENT)
        self.screen.blit(m_surf, m_surf.get_rect(center=(SCREEN_W // 2, modal.y + 144)))

        # Tabla turno a turno con Explicación Táctica del Tigre
        y_fila = modal.y + 174
        cols_x = [
            modal.x + 36,   # Turno
            modal.x + 92,   # Tu jugada
            modal.x + 225,  # Óptima Minimax
            modal.x + 360,  # Delta
            modal.x + 422,  # Clasificación
            modal.x + 558,  # Maniobra / Enunciado del libro
        ]
        headers = ["Turno", "Tu Jugada", "Óptima Minimax", "Delta", "Calificación", "Enunciado Táctico (El Tigre)"]
        for hx, htxt in zip(cols_x, headers):
            self.screen.blit(self.font_sm.render(htxt, True, COL_MUTED), (hx, y_fila))
        pygame.draw.line(
            self.screen, COL_PANEL_BORDER, (modal.x + 32, y_fila + 22), (modal.right - 32, y_fila + 22), 1
        )
        y_fila += 28

        for ev in resumen["evaluaciones_humano"][:8]:
            jh = f"{format_tile(ev['ficha_humana'])} ({ev['peso_humano']:+d})"
            jo = f"{format_tile(ev['ficha_optima'])} ({ev['peso_optimo']:+d})"
            self.screen.blit(self.font_sm.render(f"#{ev['turno']:02d}", True, COL_TEXT), (cols_x[0], y_fila))
            self.screen.blit(self.font_sm.render(jh, True, COL_TEXT), (cols_x[1], y_fila))
            self.screen.blit(self.font_sm.render(jo, True, COL_MUTED), (cols_x[2], y_fila))
            self.screen.blit(self.font_sm.render(f"{ev['delta']} pts", True, COL_TEXT), (cols_x[3], y_fila))

            col_cl = CLASIF_COLORS.get(ev["clasificacion"], COL_TEXT)
            self.screen.blit(self.font_md.render(ev["clasificacion"], True, col_cl), (cols_x[4], y_fila - 1))

            man_txt = (ev.get("maniobra_humana") or "")[:42]
            self.screen.blit(self.font_sm.render(man_txt, True, (186, 230, 253)), (cols_x[5], y_fila))
            y_fila += 27

        if resumen["partida_id"] is not None:
            db_lbl = self.font_sm.render(
                f"Persistida en MySQL (partida_id = #{resumen['partida_id']})", True, COL_MUTED
            )
            self.screen.blit(db_lbl, db_lbl.get_rect(center=(SCREEN_W // 2, modal.bottom - 72)))

        # Tres botones inferiores: Siguiente Mano, Análisis Inicial y Reiniciar Suma
        y_btns = modal.bottom - 34
        self.boton_modal_nueva.rect.center = (SCREEN_W // 2 - 215, y_btns)
        self.boton_modal_analisis.rect.center = (SCREEN_W // 2 + 10, y_btns)
        self.boton_modal_reiniciar_suma.rect.center = (SCREEN_W // 2 + 225, y_btns)
        self.boton_modal_nueva.dibujar(self.screen, self.font_md, mouse_pos)
        self.boton_modal_analisis.dibujar(self.screen, self.font_md, mouse_pos)
        self.boton_modal_reiniciar_suma.dibujar(self.screen, self.font_md, mouse_pos)

    # ------------------------------------------------------------------
    # Bucle principal a 60 FPS
    # ------------------------------------------------------------------

    def ejecutar(self) -> None:
        corriendo = True
        try:
            while corriendo:
                fichas_mesa, rect_centro, rect_izq, rect_der = calcular_layout_mesa(self.game.historial)

                corriendo = self.manejar_eventos(rect_centro, rect_izq, rect_der)

                # Disparar automáticamente el turno de la IA respetando el retardo visual
                if (
                    not self.laboratorio.activo
                    and not self.mostrar_modal_analisis
                    and not self._precalculando
                    and self.game.en_curso
                    and not self.game.es_turno_humano
                    and not self._trabajando
                    and time.perf_counter() >= self._proximo_turno_ia_ts
                ):
                    self._ejecutar_turno_ia_async()

                self.renderizar(fichas_mesa, rect_centro, rect_izq, rect_der)
                self.clock.tick(FPS)
        finally:
            self._cancelar_precalculo_activo()
            if self.lmdb_store is not None:
                self.lmdb_store.close()
            pygame.quit()


def main() -> None:
    parser = argparse.ArgumentParser(description="Interfaz Gráfica Domino Analyzer (Pygame)")
    parser.add_argument("--sin-bd", action="store_true", help="Ejecutar solo en memoria sin LMDB/MySQL")
    parser.add_argument("--jugador", type=str, default="Jugador", help="Nombre del jugador humano")
    parser.add_argument("--semilla", type=int, default=None, help="Semilla opcional para reproducir mano")
    parser.add_argument(
        "--ia",
        choices=["tigre", "optima"],
        default="tigre",
        help="Modo IA inicial de los robots ('tigre' o 'optima')",
    )
    args = parser.parse_args()

    app = DominoPygameApp(
        usar_bd=not args.sin_bd,
        jugador_nombre=args.jugador,
        semilla_inicial=args.semilla,
        modo_ia_inicial=args.ia,
    )
    app.ejecutar()


if __name__ == "__main__":
    main()
