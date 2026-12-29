from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional, Tuple

import pygame

from core.tiles import TILES, format_tile, mask_to_list
from core.tigre import (
    MANOS_DEL_LIBRO,
    analizar_conjunto_pareja,
    analizar_mano_individual,
)

CALIDAD_COLORS: Dict[str, Tuple[int, int, int]] = {
    "BUENO": (34, 197, 94),
    "REGULAR": (250, 204, 21),
    "MALO": (239, 68, 68),
    "EN_ARMADO": (148, 163, 184),
}


# ======================================================================
# 1. Modal de Análisis Inicial (Individual por Jugador y En Conjunto)
# ======================================================================


def _dibujar_barra_probabilidad(
    screen: pygame.Surface,
    rect: pygame.Rect,
    pct_ganar: float,
    pct_perder: float,
    pct_empate: float,
) -> None:
    """Dibuja una barra segmentada verde (ganar) / gris (empate) / rojo (perder)."""
    pygame.draw.rect(screen, (36, 44, 58), rect, border_radius=5)
    w_tot = rect.width
    w_g = int(round(w_tot * (pct_ganar / 100.0)))
    w_e = int(round(w_tot * (pct_empate / 100.0)))
    w_p = max(0, w_tot - w_g - w_e) if pct_perder > 0 else 0

    x = rect.x
    if w_g > 0:
        pygame.draw.rect(screen, (34, 197, 94), (x, rect.y, w_g, rect.height), border_radius=4)
        x += w_g
    if w_e > 0:
        pygame.draw.rect(screen, (148, 163, 184), (x, rect.y, w_e, rect.height))
        x += w_e
    if w_p > 0:
        pygame.draw.rect(screen, (239, 68, 68), (x, rect.y, rect.right - x, rect.height), border_radius=4)
    pygame.draw.rect(screen, (90, 106, 128), rect, width=1, border_radius=5)


def dibujar_modal_analisis(
    screen: pygame.Surface,
    analisis: Dict[str, Any],
    probabilidades: Optional[Dict[str, Any]],
    player_colors: Dict[int, Tuple[int, int, int]],
    etiqueta_fn: Callable[[int], str],
    fonts: Tuple[pygame.font.Font, pygame.font.Font, pygame.font.Font],
    btn_cerrar_rect: pygame.Rect,
    mouse_pos: Tuple[int, int],
) -> None:
    """
    Dibuja el diagnóstico completo estilo Tigre de Carayaca + Probabilidades Minimax vs Tigre:
      1) Cada jugador por separado (J0..J3): puntos, dobles, fallas exactas y calidad.
      2) Ambas parejas en conjunto (J0+J2 vs J1+J3): puntos/168, dobles, fallas conjuntas y dominio.
      3) Porcentajes de ganar o perder usando Minimax y usando Tigre (en mesa y Monte Carlo).
    """
    font_sm, font_md, font_lg = fonts
    sw, sh = screen.get_size()

    velo = pygame.Surface((sw, sh), pygame.SRCALPHA)
    velo.fill((8, 12, 18, 200))
    screen.blit(velo, (0, 0))

    modal = pygame.Rect(sw // 2 - 610, sh // 2 - 385, 1220, 770)
    pygame.draw.rect(screen, (17, 23, 33), modal, border_radius=12)
    pygame.draw.rect(screen, (56, 189, 248), modal, width=2, border_radius=12)

    tit = font_lg.render(
        "ANÁLISIS ESTRATÉGICO DE MANOS Y PROBABILIDAD DE VICTORIA (MINIMAX vs TIGRE)",
        True,
        (56, 189, 248),
    )
    screen.blit(tit, tit.get_rect(center=(modal.centerx, modal.y + 26)))

    # --- A. Tabla Individual por Jugador ---
    sec1 = font_md.render("1. Diagnóstico Individual por Jugador (Manos Iniciales)", True, (240, 244, 248))
    screen.blit(sec1, (modal.x + 28, modal.y + 52))

    cols_x = [
        modal.x + 28,   # Jugador
        modal.x + 204,  # Puntos
        modal.x + 278,  # Dobles
        modal.x + 566,  # Fallas
        modal.x + 732,  # Mayorías/Violín
        modal.x + 895,  # Clasificación
    ]
    headers = ["Jugador", "Puntos", "Dobles (pelo/acomp.)", "Fallas (0..6)", "Mayorías", "Juego"]
    y = modal.y + 78
    for cx, htxt in zip(cols_x, headers):
        screen.blit(font_sm.render(htxt, True, (160, 174, 192)), (cx, y))
    pygame.draw.line(screen, (64, 78, 96), (modal.x + 24, y + 20), (modal.right - 24, y + 20), 1)
    y += 26

    indiv = analisis.get("individual", {})
    for p in range(4):
        info = indiv.get(p)
        if not info:
            continue
        col_p = player_colors[p]
        fila_bg = pygame.Rect(modal.x + 24, y - 3, modal.width - 48, 42)
        pygame.draw.rect(screen, (24, 32, 45), fila_bg, border_radius=6)
        pygame.draw.rect(screen, col_p, fila_bg, width=1, border_radius=6)

        pygame.draw.circle(screen, col_p, (cols_x[0] + 8, y + 9), 5)
        screen.blit(font_md.render(etiqueta_fn(p), True, (240, 244, 248)), (cols_x[0] + 18, y - 1))
        screen.blit(font_md.render(f"{info['puntos_totales']} pts", True, (240, 244, 248)), (cols_x[1], y - 1))

        if not info["dobles"]:
            dob_txt = "0 (ninguno)"
        else:
            partes_d = [
                f"[{d}|{d}] {'pelo' if d in info['dobles_en_pelo'] else 'acomp.'}"
                for d in info["dobles"]
            ]
            dob_txt = f"{len(info['dobles'])}: " + ", ".join(partes_d)
        screen.blit(font_sm.render(dob_txt[:42], True, (226, 232, 240)), (cols_x[2], y))

        fallas = info["fallas"]
        fallas_str = "0 (sin fallas)" if not fallas else f"{len(fallas)} -> [{', '.join(map(str, fallas))}]"
        col_falla = (34, 197, 94) if not fallas else ((250, 204, 21) if len(fallas) <= 2 else (248, 113, 113))
        screen.blit(font_sm.render(fallas_str, True, col_falla), (cols_x[3], y))

        if info["violines"]:
            may_str = ", ".join(f"Violín {pv}({cv})" for pv, cv in info["violines"])
        elif info["mayorias"]:
            may_str = ", ".join(f"Pinta {m}(4)" for m in info["mayorias"])
        else:
            may_str = "Repartido"
        screen.blit(font_sm.render(may_str, True, (200, 212, 226)), (cols_x[4], y))

        cal = info["calidad"]
        col_cal = CALIDAD_COLORS.get(cal, (240, 244, 248))
        screen.blit(font_md.render(cal, True, col_cal), (cols_x[5], y - 1))
        screen.blit(font_sm.render(info["motivo"], True, (150, 164, 182)), (cols_x[0] + 18, y + 19))
        y += 47

    # --- B. Análisis En Conjunto por Parejas ---
    y += 4
    sec2 = font_md.render("2. Diagnóstico en Conjunto por Parejas (168 tantos totales)", True, (240, 244, 248))
    screen.blit(sec2, (modal.x + 28, y))
    y += 24

    parejas = analisis.get("parejas", {})
    ancho_b = modal.width // 2 - 34
    for clave, bx, col_borde in [
        ("MAX", modal.x + 24, (34, 197, 94)),
        ("MIN", modal.centerx + 10, (244, 63, 94)),
    ]:
        p_info = parejas.get(clave)
        if not p_info:
            continue
        caja = pygame.Rect(bx, y, ancho_b, 108)
        pygame.draw.rect(screen, (23, 30, 43), caja, border_radius=8)
        pygame.draw.rect(screen, col_borde, caja, width=2, border_radius=8)

        cal_c = p_info["calidad"]
        col_cc = CALIDAD_COLORS.get(cal_c, (240, 244, 248))
        screen.blit(font_md.render(p_info["nombre"], True, (240, 244, 248)), (caja.x + 14, caja.y + 8))
        lbl_cal = font_md.render(f"Conjunto: {cal_c}", True, col_cc)
        screen.blit(lbl_cal, (caja.right - lbl_cal.get_width() - 14, caja.y + 8))

        dobs_c = "ninguno" if not p_info["dobles"] else ", ".join(f"[{d}|{d}]" for d in p_info["dobles"])
        fall_c = (
            "Ninguna (cubren las 7 pintas)"
            if not p_info["fallas_conjuntas"]
            else f"¡Ambos fallan en: {p_info['fallas_conjuntas']}!"
        )
        dom_c = (
            "Ninguna >= 5"
            if not p_info["pintas_dominadas"]
            else ", ".join(f"{p}({c}/7)" for p, c in p_info["pintas_dominadas"])
        )
        lineas = [
            f"Puntos: {p_info['puntos_totales']}/168 pts  |  Dobles ({len(p_info['dobles'])}): {dobs_c}",
            f"Fallas conjuntas: {fall_c}",
            f"Pintas puestas  : {dom_c}",
        ]
        ly = caja.y + 34
        for lin in lineas:
            screen.blit(font_sm.render(lin, True, (214, 222, 234)), (caja.x + 14, ly))
            ly += 22

    # --- C. Probabilidad de Ganar o Perder: Minimax vs Tigre de Carayaca ---
    y += 120
    sec3 = font_md.render(
        "3. Probabilidad de Ganar o Perder para J0 — Comparativa MINIMAX vs TIGRE DE CARAYACA",
        True,
        (250, 204, 21),
    )
    screen.blit(sec3, (modal.x + 28, y))
    y += 26

    h_card = 240
    if probabilidades is None:
        aviso = pygame.Rect(modal.x + 24, y, modal.width - 48, h_card)
        pygame.draw.rect(screen, (23, 30, 43), aviso, border_radius=8)
        pygame.draw.rect(screen, (70, 86, 108), aviso, width=1, border_radius=8)
        msg = font_md.render("Calculando probabilidades Minimax y Tigre...", True, (250, 204, 21))
        screen.blit(msg, msg.get_rect(center=aviso.center))
    else:
        mm = probabilidades["minimax"]
        tg = probabilidades["tigre_mesa"]
        mc = probabilidades["tigre_montecarlo"]
        comp = probabilidades["comparativa_salidas"]

        w_c1 = 382
        w_c2 = 416
        w_c3 = modal.width - 48 - w_c1 - w_c2 - 24
        c1 = pygame.Rect(modal.x + 24, y, w_c1, h_card)
        c2 = pygame.Rect(c1.right + 12, y, w_c2, h_card)
        c3 = pygame.Rect(c2.right + 12, y, w_c3, h_card)

        # -- Tarjeta 1: MINIMAX --
        pygame.draw.rect(screen, (22, 30, 44), c1, border_radius=9)
        pygame.draw.rect(screen, (56, 189, 248), c1, width=2, border_radius=9)
        screen.blit(font_md.render("Usando MINIMAX (Info. Perfecta)", True, (56, 189, 248)), (c1.x + 14, c1.y + 10))

        col_vm = (34, 197, 94) if mm["mejor_peso"] > 0 else ((239, 68, 68) if mm["mejor_peso"] < 0 else (250, 204, 21))
        screen.blit(
            font_md.render(f"Jugando óptimo: {mm['veredicto']}", True, col_vm),
            (c1.x + 14, c1.y + 38),
        )
        screen.blit(
            font_sm.render(
                f"Óptimo -> Ganar: {mm['optimo_pct_ganar']:.0f}%  |  Perder: {mm['optimo_pct_perder']:.0f}%  "
                f"(Salida {mm['mejor_ficha_txt']})",
                True,
                (226, 232, 240),
            ),
            (c1.x + 14, c1.y + 64),
        )
        _dibujar_barra_probabilidad(
            screen,
            pygame.Rect(c1.x + 14, c1.y + 88, c1.width - 28, 14),
            mm["optimo_pct_ganar"],
            mm["optimo_pct_perder"],
            100.0 - mm["optimo_pct_ganar"] - mm["optimo_pct_perder"],
        )

        screen.blit(
            font_sm.render(
                f"Sobre tus 7 salidas posibles (Minimax):",
                True,
                (160, 174, 192),
            ),
            (c1.x + 14, c1.y + 114),
        )
        screen.blit(
            font_md.render(
                f"Ganar: {mm['pct_ganar_salidas']}% ({mm['salidas_ganadoras']}/7)   |   "
                f"Perder: {mm['pct_perder_salidas']}% ({mm['salidas_perdedoras']}/7)",
                True,
                (240, 244, 248),
            ),
            (c1.x + 14, c1.y + 134),
        )
        _dibujar_barra_probabilidad(
            screen,
            pygame.Rect(c1.x + 14, c1.y + 160, c1.width - 28, 14),
            mm["pct_ganar_salidas"],
            mm["pct_perder_salidas"],
            mm["pct_empate_salidas"],
        )
        screen.blit(
            font_sm.render(
                f"Promedio 7 salidas: {mm['promedio_salidas']:+.1f} pts  |  Peor: {mm['peor_ficha_txt']} ({mm['peor_peso']:+d})",
                True,
                (190, 202, 218),
            ),
            (c1.x + 14, c1.y + 186),
        )
        screen.blit(
            font_sm.render(
                f"Cálculo completo en {probabilidades['tiempo_calculo_s']:.2f}s (Turno 1 instantáneo)",
                True,
                (134, 239, 172),
            ),
            (c1.x + 14, c1.y + 210),
        )

        # -- Tarjeta 2: TIGRE DE CARAYACA --
        pygame.draw.rect(screen, (22, 30, 44), c2, border_radius=9)
        pygame.draw.rect(screen, (250, 176, 5), c2, width=2, border_radius=9)
        screen.blit(font_md.render("Usando TIGRE DE CARAYACA (Info. Real)", True, (250, 204, 21)), (c2.x + 14, c2.y + 10))

        col_vt = (34, 197, 94) if tg["peso_salida_elegida"] > 0 else ((239, 68, 68) if tg["peso_salida_elegida"] < 0 else (250, 204, 21))
        screen.blit(
            font_md.render(f"En esta mesa ({tg['salida_ficha_txt']}): {tg['veredicto']}", True, col_vt),
            (c2.x + 14, c2.y + 38),
        )
        screen.blit(
            font_sm.render(
                f"7 salidas Tigre -> Ganar: {tg['pct_ganar_salidas']}% ({tg['salidas_ganadoras']}/7)  |  "
                f"Perder: {tg['pct_perder_salidas']}% ({tg['salidas_perdedoras']}/7)",
                True,
                (226, 232, 240),
            ),
            (c2.x + 14, c2.y + 64),
        )
        _dibujar_barra_probabilidad(
            screen,
            pygame.Rect(c2.x + 14, c2.y + 88, c2.width - 28, 14),
            tg["pct_ganar_salidas"],
            tg["pct_perder_salidas"],
            tg["pct_empate_salidas"],
        )

        screen.blit(
            font_sm.render(
                f"Probabilidad real de tu mano ({mc['simulaciones']} repartos ocultos):",
                True,
                (160, 174, 192),
            ),
            (c2.x + 14, c2.y + 114),
        )
        screen.blit(
            font_md.render(
                f"Ganar: {mc['pct_ganar']}%   |   Perder: {mc['pct_perder']}%   |   Emp: {mc['pct_empate']}%",
                True,
                (240, 244, 248),
            ),
            (c2.x + 14, c2.y + 134),
        )
        _dibujar_barra_probabilidad(
            screen,
            pygame.Rect(c2.x + 14, c2.y + 160, c2.width - 28, 14),
            mc["pct_ganar"],
            mc["pct_perder"],
            mc["pct_empate"],
        )
        screen.blit(
            font_sm.render(
                f"Esperanza Monte Carlo: {mc['promedio_pts']:+.1f} pts  |  En mesa: {tg['promedio_salidas']:+.1f} pts",
                True,
                (190, 202, 218),
            ),
            (c2.x + 14, c2.y + 186),
        )
        screen.blit(
            font_sm.render(f"Criterio Tigre: {tg['razon_salida'][:48]}", True, (253, 224, 71)),
            (c2.x + 14, c2.y + 210),
        )

        # -- Tarjeta 3: Tabla comparativa de las 7 salidas --
        pygame.draw.rect(screen, (22, 30, 44), c3, border_radius=9)
        pygame.draw.rect(screen, (96, 114, 138), c3, width=1, border_radius=9)
        screen.blit(font_md.render("7 Salidas: Minimax vs Tigre", True, (240, 244, 248)), (c3.x + 12, c3.y + 10))
        screen.blit(font_sm.render("Ficha", True, (154, 168, 186)), (c3.x + 14, c3.y + 38))
        screen.blit(font_sm.render("Minimax", True, (56, 189, 248)), (c3.x + 86, c3.y + 38))
        screen.blit(font_sm.render("Tigre", True, (250, 204, 21)), (c3.x + 166, c3.y + 38))
        screen.blit(font_sm.render("Marca", True, (154, 168, 186)), (c3.x + 236, c3.y + 38))
        pygame.draw.line(screen, (60, 74, 92), (c3.x + 10, c3.y + 57), (c3.right - 10, c3.y + 57), 1)

        ry = c3.y + 63
        for item in comp[:7]:
            col_m = (34, 197, 94) if item["peso_minimax"] > 0 else ((248, 113, 113) if item["peso_minimax"] < 0 else (226, 232, 240))
            col_t = (34, 197, 94) if item["peso_tigre"] > 0 else ((248, 113, 113) if item["peso_tigre"] < 0 else (226, 232, 240))
            tags = []
            if item["es_optima_minimax"]:
                tags.append("MM")
            if item["es_salida_tigre"]:
                tags.append("TG")
            tag_str = "+".join(tags) if tags else "-"
            screen.blit(font_sm.render(item["ficha_txt"], True, (240, 244, 248)), (c3.x + 14, ry))
            screen.blit(font_sm.render(f"{item['peso_minimax']:+d} pts", True, col_m), (c3.x + 86, ry))
            screen.blit(font_sm.render(f"{item['peso_tigre']:+d} pts", True, col_t), (c3.x + 166, ry))
            screen.blit(font_sm.render(tag_str, True, (250, 204, 21) if tags else (110, 122, 138)), (c3.x + 236, ry))
            ry += 24

    # Botón cerrar
    btn_cerrar_rect.center = (modal.centerx, modal.bottom - 24)
    hover = btn_cerrar_rect.collidepoint(mouse_pos)
    pygame.draw.rect(screen, (52, 68, 92) if hover else (38, 50, 68), btn_cerrar_rect, border_radius=7)
    pygame.draw.rect(screen, (110, 128, 152), btn_cerrar_rect, width=1, border_radius=7)
    t_cerrar = font_md.render("Cerrar Análisis [A / Esc]", True, (240, 244, 248))
    screen.blit(t_cerrar, t_cerrar.get_rect(center=btn_cerrar_rect.center))


# ======================================================================
# 2. Laboratorio de Manos del Libro + Constructor Drag & Drop (Sin Azar)
# ======================================================================


class LaboratorioManosUI:
    """
    Permite:
      1) Cargar con 1 clic cualquiera de las 5 manos históricas del libro del Tigre de Carayaca.
      2) Ver las 28 fichas boca arriba y arrastrarlas manualmente con el ratón a cada jugador
         (J0, J1, J2, J3) sin azar, intercambiándolas o devolviéndolas a la bandeja central.
      3) Inspeccionar en vivo las fallas, dobles, puntos y clasificación individual y conjunta
         mientras se arma la mano, y lanzarla directamente al tablero de juego.
    """

    TILE_W = 68
    TILE_H = 38

    def __init__(
        self,
        screen_w: int,
        screen_h: int,
        sprites: Any,
        player_colors: Dict[int, Tuple[int, int, int]],
        etiqueta_fn: Callable[[int], str],
    ) -> None:
        self.sw = screen_w
        self.sh = screen_h
        self.sprites = sprites
        self.player_colors = player_colors
        self.etiqueta_fn = etiqueta_fn

        self.activo = False
        # Asignación actual: tile_id -> jugador (0..3) o None si está en la bandeja central
        self.asignacion: Dict[int, Optional[int]] = {tid: None for tid in range(28)}
        self.preset_activo_idx: Optional[int] = 0
        self.mensaje_lab: str = ""

        # Estado de drag & drop dentro del laboratorio
        self.arrastrando_tid: Optional[int] = None
        self.pos_mouse: Tuple[int, int] = (0, 0)

        # Geometría fija de las 4 cajas de jugadores y la bandeja central de 28 fichas
        self.cajas_jugadores: Dict[int, pygame.Rect] = {
            0: pygame.Rect(34, 492, 628, 210),              # J0 Abajo-Izq
            2: pygame.Rect(34, 152, 628, 210),              # J2 Arriba-Izq (Pareja)
            1: pygame.Rect(self.sw - 662, 152, 628, 210),   # J1 Arriba-Der (Rival Der.)
            3: pygame.Rect(self.sw - 662, 492, 628, 210),   # J3 Abajo-Der (Rival Izq.)
        }
        self.rect_bandeja = pygame.Rect(34, 370, self.sw - 68, 112)

        # Botones de presets del libro (fila superior)
        self.rects_presets: List[pygame.Rect] = []
        ancho_p = 248
        esp_p = 12
        x0_p = (self.sw - (len(MANOS_DEL_LIBRO) * ancho_p + (len(MANOS_DEL_LIBRO) - 1) * esp_p)) // 2
        for idx in range(len(MANOS_DEL_LIBRO)):
            self.rects_presets.append(pygame.Rect(x0_p + idx * (ancho_p + esp_p), 58, ancho_p, 36))

        # Botones inferiores de acción
        self.btn_vaciar = pygame.Rect(34, self.sh - 54, 230, 38)
        self.btn_completar = pygame.Rect(276, self.sh - 54, 230, 38)
        self.btn_jugar = pygame.Rect(self.sw - 510, self.sh - 56, 290, 42)
        self.btn_cerrar = pygame.Rect(self.sw - 206, self.sh - 54, 172, 38)

        # Cargar por defecto la Mano #1 del libro (Norma 7: 83 vs 44 tantos)
        self.cargar_preset(0)

    def abrir(self, hands_actuales: Optional[Tuple[int, int, int, int]] = None) -> None:
        self.activo = True
        self.arrastrando_tid = None
        if hands_actuales and sum(m.bit_count() for m in hands_actuales) == 28 and self.preset_activo_idx is None:
            self.cargar_desde_masks(hands_actuales)

    def cerrar(self) -> None:
        self.activo = False
        self.arrastrando_tid = None

    def cargar_desde_masks(self, hands: Tuple[int, int, int, int]) -> None:
        self.asignacion = {tid: None for tid in range(28)}
        for p in range(4):
            for tid in mask_to_list(hands[p]):
                self.asignacion[tid] = p

    def cargar_preset(self, idx: int) -> None:
        preset = MANOS_DEL_LIBRO[idx]
        self.preset_activo_idx = idx
        self.cargar_desde_masks(preset["hands"])
        self.mensaje_lab = f"{preset['titulo']} ({preset['pagina']}): {preset['descripcion']}"

    def vaciar_todo(self) -> None:
        self.preset_activo_idx = None
        self.asignacion = {tid: None for tid in range(28)}
        self.mensaje_lab = (
            "Bandeja reiniciada: arrastra libremente cada una de las 28 fichas visibles hacia J0, J1, J2 o J3."
        )

    def autocompletar_restantes(self) -> None:
        self.preset_activo_idx = None
        conteos = {p: sum(1 for v in self.asignacion.values() if v == p) for p in range(4)}
        libres = [tid for tid, prop in self.asignacion.items() if prop is None]
        for tid in libres:
            for p in range(4):
                if conteos[p] < 7:
                    self.asignacion[tid] = p
                    conteos[p] += 1
                    break
        self.mensaje_lab = "Fichas restantes completadas en los huecos disponibles (7 por jugador)."

    def obtener_masks_actuales(self) -> Tuple[int, int, int, int]:
        masks = [0, 0, 0, 0]
        for tid, prop in self.asignacion.items():
            if prop is not None:
                masks[prop] |= 1 << tid
        return (masks[0], masks[1], masks[2], masks[3])

    def esta_completo(self) -> bool:
        masks = self.obtener_masks_actuales()
        return all(m.bit_count() == 7 for m in masks)

    # ------------------------------------------------------------------
    # Posiciones de cada ficha (en cajas de jugadores y en bandeja central)
    # ------------------------------------------------------------------

    def _rects_fichas_jugador(self, jugador: int) -> List[Tuple[int, pygame.Rect]]:
        caja = self.cajas_jugadores[jugador]
        ids = [tid for tid in range(28) if self.asignacion[tid] == jugador]
        rects: List[Tuple[int, pygame.Rect]] = []
        esp = 10
        x0 = caja.x + 18
        y0 = caja.y + 92
        for i, tid in enumerate(ids):
            r = pygame.Rect(x0 + i * (self.TILE_W + esp), y0, self.TILE_W, self.TILE_H)
            rects.append((tid, r))
        return rects

    def _rects_fichas_bandeja(self) -> List[Tuple[int, pygame.Rect]]:
        # 14 columnas x 2 filas para mostrar las 28 fichas en orden canónico
        tw, th = 60, 34
        esp_x, esp_y = 32, 10
        ancho_fila = 14 * tw + 13 * esp_x
        x0 = (self.sw - ancho_fila) // 2
        y0 = self.rect_bandeja.y + 28
        rects: List[Tuple[int, pygame.Rect]] = []
        for tid in range(28):
            col = tid % 14
            fila = tid // 14
            r = pygame.Rect(x0 + col * (tw + esp_x), y0 + fila * (th + esp_y), tw, th)
            rects.append((tid, r))
        return rects

    # ------------------------------------------------------------------
    # Eventos de ratón y teclado en el Laboratorio
    # ------------------------------------------------------------------

    def manejar_evento(self, event: pygame.event.Event) -> Optional[Tuple[int, int, int, int]]:
        """
        Procesa eventos del Laboratorio. Si el usuario pulsa '¡Jugar esta Mano!' con las
        28 fichas asignadas (7 por jugador), devuelve la tupla `(h0, h1, h2, h3)`.
        """
        if event.type == pygame.KEYDOWN and event.key in (pygame.K_ESCAPE, pygame.K_l):
            self.cerrar()
            return None

        if event.type == pygame.MOUSEMOTION:
            self.pos_mouse = event.pos

        elif event.type == pygame.MOUSEBUTTONDOWN:
            pos = event.pos
            self.pos_mouse = pos

            # Clic derecho sobre una ficha asignada la devuelve rápido a la bandeja central
            if event.button == 3:
                for p in range(4):
                    for tid, r in self._rects_fichas_jugador(p):
                        if r.collidepoint(pos):
                            self.asignacion[tid] = None
                            self.preset_activo_idx = None
                            self.mensaje_lab = f"{format_tile(tid)} devuelta a la bandeja central."
                            return None
                return None

            if event.button != 1:
                return None

            # Botones de manos del libro
            for idx, rp in enumerate(self.rects_presets):
                if rp.collidepoint(pos):
                    self.cargar_preset(idx)
                    return None

            # Botones inferiores
            if self.btn_vaciar.collidepoint(pos):
                self.vaciar_todo()
                return None
            if self.btn_completar.collidepoint(pos):
                self.autocompletar_restantes()
                return None
            if self.btn_cerrar.collidepoint(pos):
                self.cerrar()
                return None
            if self.btn_jugar.collidepoint(pos):
                if self.esta_completo():
                    masks = self.obtener_masks_actuales()
                    self.cerrar()
                    return masks
                self.mensaje_lab = "Asigna exactamente 7 fichas a cada jugador (o pulsa 'Completar Restantes') antes de jugar."
                return None

            # Iniciar arrastre desde cualquiera de las 4 cajas de jugadores
            for p in range(4):
                for tid, r in self._rects_fichas_jugador(p):
                    if r.collidepoint(pos):
                        self.arrastrando_tid = tid
                        return None

            # Iniciar arrastre desde cualquiera de las 28 fichas visibles en la bandeja central
            for tid, r in self._rects_fichas_bandeja():
                if r.collidepoint(pos):
                    self.arrastrando_tid = tid
                    return None

        elif event.type == pygame.MOUSEBUTTONUP and event.button == 1:
            if self.arrastrando_tid is not None:
                tid = self.arrastrando_tid
                pos = event.pos
                self.arrastrando_tid = None
                origen = self.asignacion[tid]

                # ¿Soltó dentro de la caja de algún jugador?
                for p_dest, caja in self.cajas_jugadores.items():
                    if caja.collidepoint(pos):
                        if origen == p_dest:
                            return None
                        actuales_dest = [t for t in range(28) if self.asignacion[t] == p_dest]
                        # Si el jugador destino ya tiene 7 fichas, permitir intercambio directo al soltar sobre una ficha
                        ficha_sobre = next(
                            (t_d for t_d, r_d in self._rects_fichas_jugador(p_dest) if r_d.inflate(8, 8).collidepoint(pos)),
                            None,
                        )
                        if len(actuales_dest) >= 7:
                            target_swap = ficha_sobre if ficha_sobre is not None else actuales_dest[-1]
                            self.asignacion[target_swap] = origen
                            self.asignacion[tid] = p_dest
                            self.preset_activo_idx = None
                            self.mensaje_lab = (
                                f"Intercambiada {format_tile(tid)} -> {self.etiqueta_fn(p_dest)} "
                                f"por {format_tile(target_swap)}."
                            )
                        else:
                            self.asignacion[tid] = p_dest
                            self.preset_activo_idx = None
                            self.mensaje_lab = f"Asignada {format_tile(tid)} a {self.etiqueta_fn(p_dest)}."
                        return None

                # Si soltó en la bandeja central (o fuera de cajas), liberar ficha a la bandeja
                if self.rect_bandeja.collidepoint(pos) and origen is not None:
                    self.asignacion[tid] = None
                    self.preset_activo_idx = None
                    self.mensaje_lab = f"{format_tile(tid)} devuelta a la bandeja central."

        return None

    # ------------------------------------------------------------------
    # Renderizado completo del Laboratorio
    # ------------------------------------------------------------------

    def renderizar(
        self,
        screen: pygame.Surface,
        fonts: Tuple[pygame.font.Font, pygame.font.Font, pygame.font.Font],
    ) -> None:
        font_sm, font_md, font_lg = fonts
        mouse_pos = pygame.mouse.get_pos()

        fondo = pygame.Surface((self.sw, self.sh))
        fondo.fill((13, 18, 26))
        screen.blit(fondo, (0, 0))

        # Encabezado
        tit = font_lg.render(
            "LABORATORIO DE MANOS DEL LIBRO Y CONSTRUCTOR DRAG & DROP (28 FICHAS VISIBLES)",
            True,
            (56, 189, 248),
        )
        screen.blit(tit, tit.get_rect(center=(self.sw // 2, 28)))

        # 1. Fila de 5 presets de manos del libro
        for idx, rp in enumerate(self.rects_presets):
            activo = self.preset_activo_idx == idx
            hover = rp.collidepoint(mouse_pos)
            bg = (30, 88, 138) if activo else ((42, 54, 72) if hover else (26, 35, 48))
            pygame.draw.rect(screen, bg, rp, border_radius=7)
            pygame.draw.rect(
                screen,
                (56, 189, 248) if activo else (76, 90, 112),
                rp,
                width=2 if activo else 1,
                border_radius=7,
            )
            corto = MANOS_DEL_LIBRO[idx]["titulo"].split(":")[0] + ": " + MANOS_DEL_LIBRO[idx]["pagina"]
            lbl = font_sm.render(corto, True, (240, 244, 248))
            screen.blit(lbl, lbl.get_rect(center=rp.center))

        # Descripción / instrucciones activas
        barra_msg = pygame.Rect(34, 102, self.sw - 68, 40)
        pygame.draw.rect(screen, (22, 30, 42), barra_msg, border_radius=7)
        pygame.draw.rect(screen, (60, 74, 94), barra_msg, width=1, border_radius=7)
        msg_surf = font_sm.render(self.mensaje_lab, True, (230, 236, 244))
        screen.blit(msg_surf, msg_surf.get_rect(center=barra_msg.center))

        # 2. Cajas de los 4 jugadores con diagnóstico individual en vivo
        masks = self.obtener_masks_actuales()
        for p, caja in self.cajas_jugadores.items():
            col_p = self.player_colors[p]
            hover_caja = self.arrastrando_tid is not None and caja.collidepoint(mouse_pos)
            pygame.draw.rect(screen, (26, 36, 50) if hover_caja else (20, 27, 38), caja, border_radius=10)
            pygame.draw.rect(screen, col_p, caja, width=3 if hover_caja else 2, border_radius=10)

            info = analizar_mano_individual(masks[p], es_salidor=(p == 0))
            cal = info["calidad"]
            col_cal = CALIDAD_COLORS.get(cal, (200, 210, 224))

            pygame.draw.circle(screen, col_p, (caja.x + 20, caja.y + 22), 7)
            nom_s = font_md.render(
                f"{self.etiqueta_fn(p)} — {info['cantidad_fichas']}/7 fichas", True, (240, 244, 248)
            )
            screen.blit(nom_s, (caja.x + 34, caja.y + 11))

            cal_s = font_md.render(f"Juego: {cal}", True, col_cal)
            screen.blit(cal_s, (caja.right - cal_s.get_width() - 18, caja.y + 11))

            fallas_s = "ninguna" if not info["fallas"] else ",".join(map(str, info["fallas"]))
            dobles_s = "ninguno" if not info["dobles"] else ",".join(f"[{d}|{d}]" for d in info["dobles"])
            stats_txt = (
                f"Puntos: {info['puntos_totales']} pts   |   "
                f"Dobles ({len(info['dobles'])}): {dobles_s}   |   "
                f"Fallas ({len(info['fallas'])}): [{fallas_s}]"
            )
            screen.blit(font_sm.render(stats_txt, True, (196, 208, 224)), (caja.x + 18, caja.y + 44))
            screen.blit(font_sm.render(info["motivo"], True, (148, 163, 184)), (caja.x + 18, caja.y + 66))

            # Ranuras guía de las 7 fichas y fichas asignadas
            for slot in range(7):
                rx = caja.x + 18 + slot * (self.TILE_W + 10)
                ry = caja.y + 98
                slot_r = pygame.Rect(rx, ry, self.TILE_W, self.TILE_H)
                pygame.draw.rect(screen, (34, 44, 60), slot_r, width=1, border_radius=5)

            for tid, r_f in self._rects_fichas_jugador(p):
                if tid == self.arrastrando_tid:
                    continue
                r_f_adj = r_f.move(0, 6)
                surf = self.sprites.obtener_ficha(tid, self.TILE_W, self.TILE_H, 0)
                screen.blit(surf, r_f_adj)
                pygame.draw.rect(screen, col_p, r_f_adj.inflate(2, 2), width=2, border_radius=4)

        # 3. Bandeja central con las 28 fichas visibles
        pygame.draw.rect(screen, (18, 24, 34), self.rect_bandeja, border_radius=9)
        pygame.draw.rect(screen, (74, 88, 108), self.rect_bandeja, width=1, border_radius=9)
        libres_n = sum(1 for v in self.asignacion.values() if v is None)
        b_tit = font_sm.render(
            f"Mazo Completo Visible (28 fichas — {libres_n} sin asignar | Arrastra a cualquier jugador; clic derecho quita)",
            True,
            (176, 190, 208),
        )
        screen.blit(b_tit, (self.rect_bandeja.x + 16, self.rect_bandeja.y + 5))

        for tid, r_b in self._rects_fichas_bandeja():
            if tid == self.arrastrando_tid:
                continue
            prop = self.asignacion[tid]
            surf_b = self.sprites.obtener_ficha(tid, r_b.width, r_b.height, 0)
            if prop is not None:
                copia = surf_b.copy()
                copia.fill((110, 110, 110, 155), special_flags=pygame.BLEND_RGBA_MULT)
                screen.blit(copia, r_b)
                col_pr = self.player_colors[prop]
                pygame.draw.rect(screen, col_pr, r_b, width=2, border_radius=4)
                tag = font_sm.render(f"J{prop}", True, col_pr)
                screen.blit(tag, tag.get_rect(center=r_b.center))
            else:
                screen.blit(surf_b, r_b)
                pygame.draw.rect(screen, (220, 228, 238), r_b, width=1, border_radius=4)

        # 4. Resumen conjunto en vivo en la franja inferior
        conj_max = analizar_conjunto_pareja(masks[0], masks[2], "Nosotros J0+J2")
        conj_min = analizar_conjunto_pareja(masks[1], masks[3], "Rivales J1+J3")
        res_rect = pygame.Rect(34, 712, self.sw - 68, 56)
        pygame.draw.rect(screen, (20, 28, 40), res_rect, border_radius=8)
        pygame.draw.rect(screen, (62, 76, 96), res_rect, width=1, border_radius=8)
        screen.blit(
            font_sm.render(f"Conjunto Nosotros (J0+J2): {conj_max['resumen_corto']}", True, (134, 239, 172)),
            (res_rect.x + 16, res_rect.y + 7),
        )
        screen.blit(
            font_sm.render(f"Conjunto Rivales  (J1+J3): {conj_min['resumen_corto']}", True, (253, 164, 175)),
            (res_rect.x + 16, res_rect.y + 30),
        )

        # 5. Botones inferiores de acción
        self._dibujar_btn(screen, self.btn_vaciar, "Vaciar a Bandeja", (92, 42, 42), font_md, mouse_pos)
        self._dibujar_btn(screen, self.btn_completar, "Completar Restantes", (44, 68, 104), font_md, mouse_pos)
        completo = self.esta_completo()
        col_jugar = (22, 138, 72) if completo else (58, 66, 78)
        self._dibujar_btn(
            screen,
            self.btn_jugar,
            "¡Jugar esta Mano (Abierta)!" if completo else "Completa 7 fichas por jugador",
            col_jugar,
            font_md,
            mouse_pos,
        )
        self._dibujar_btn(screen, self.btn_cerrar, "Volver [Esc]", (48, 58, 72), font_md, mouse_pos)

        # 6. Ficha flotante bajo el cursor durante el arrastre
        if self.arrastrando_tid is not None:
            surf_d = self.sprites.obtener_ficha(self.arrastrando_tid, 84, 48, 0)
            rd = surf_d.get_rect(center=self.pos_mouse)
            screen.blit(surf_d, rd)
            pygame.draw.rect(screen, (56, 189, 248), rd.inflate(4, 4), width=2, border_radius=5)

    @staticmethod
    def _dibujar_btn(
        screen: pygame.Surface,
        rect: pygame.Rect,
        texto: str,
        bg: Tuple[int, int, int],
        font: pygame.font.Font,
        mouse_pos: Tuple[int, int],
    ) -> None:
        hover = rect.collidepoint(mouse_pos)
        col = tuple(min(255, c + 22) for c in bg) if hover else bg
        pygame.draw.rect(screen, col, rect, border_radius=8)
        pygame.draw.rect(screen, (120, 136, 158), rect, width=1, border_radius=8)
        lbl = font.render(texto, True, (244, 247, 250))
        screen.blit(lbl, lbl.get_rect(center=rect.center))
