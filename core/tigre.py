from __future__ import annotations

from typing import Any, Dict, List, Optional, Set, Tuple

from core.tiles import TILE_PIPS, TILES, format_tile, hand_pips, mask_to_list

# Mapa rápido (a, b) con a <= b -> tile_id
TILE_TO_ID: Dict[Tuple[int, int], int] = {
    (a, b): idx for idx, (a, b) in enumerate(TILES)
}
DOUBLE_IDS: Tuple[int, ...] = tuple(TILE_TO_ID[(p, p)] for p in range(7))


def crear_mascara(fichas: List[Tuple[int, int]]) -> int:
    """Convierte una lista de pares (a, b) en su bitmask de 28 bits."""
    mask = 0
    for a, b in fichas:
        par = (a, b) if a <= b else (b, a)
        mask |= 1 << TILE_TO_ID[par]
    return mask


# ======================================================================
# 1. Análisis de manos (Individual por jugador y En Conjunto por pareja)
# ======================================================================


def analizar_mano_individual(mask: int, es_salidor: bool = False) -> Dict[str, Any]:
    """
    Evalúa una mano según los criterios de 'Ciencia y Arte en el Dominó':
    puntos totales, dobles (en pelo y acompañados), fallas exactas (0..6),
    mayorías (>=4), violines (>=5) y clasificación BUENO / REGULAR / MALO.
    """
    ids = mask_to_list(mask)
    n_fichas = len(ids)
    puntos = hand_pips(mask)

    conteo_pintas = [0] * 7
    dobles: List[int] = []
    for tid in ids:
        a, b = TILES[tid]
        if a == b:
            conteo_pintas[a] += 1
            dobles.append(a)
        else:
            conteo_pintas[a] += 1
            conteo_pintas[b] += 1

    fallas = [p for p in range(7) if conteo_pintas[p] == 0]
    dobles_en_pelo = [d for d in dobles if conteo_pintas[d] == 1]
    dobles_acompanados = [d for d in dobles if conteo_pintas[d] >= 2]
    mayorias = [p for p in range(7) if conteo_pintas[p] >= 4]
    violines = [(p, conteo_pintas[p]) for p in range(7) if conteo_pintas[p] >= 5]

    n_dobles = len(dobles)
    n_fallas = len(fallas)

    if n_fichas < 7:
        calidad = "EN_ARMADO"
        motivo = f"{n_fichas}/7 fichas asignadas"
    elif n_dobles >= 3 or n_fallas >= 3 or (n_dobles >= 2 and n_fallas >= 2):
        calidad = "MALO"
        if n_dobles >= 3:
            motivo = f"Exceso de dobles ({n_dobles}) que obliga a jugar al sacrificio"
        elif n_fallas >= 3:
            motivo = f"Demasiadas fallas ({n_fallas} pintas ausentes)"
        else:
            motivo = f"Combinación pesada de {n_dobles} dobles y {n_fallas} fallas"
    elif n_dobles == 0 and n_fallas <= 1:
        calidad = "BUENO"
        motivo = "Mano corrida sin dobles" + (" y sin fallas" if n_fallas == 0 else f" (solo falla al {fallas[0]})")
    elif es_salidor and n_dobles == 1 and n_fallas == 0:
        calidad = "BUENO"
        motivo = f"Salidor con 1 único doble ([{dobles[0]}|{dobles[0]}]) y 0 fallas"
    elif violines and n_fallas <= 1 and n_dobles <= 1:
        p_v, c_v = violines[0]
        calidad = "BUENO"
        motivo = f"Violín de {c_v} fichas al {p_v} bien respaldado"
    else:
        calidad = "REGULAR"
        motivo = "Mano transformable en buena al colocar doble(s)"

    fallas_txt = "ninguna" if not fallas else ",".join(str(f) for f in fallas)
    resumen_corto = (
        f"{calidad} | {puntos} pts | {n_dobles} doble(s) | Fallas({n_fallas}): {fallas_txt}"
    )

    return {
        "cantidad_fichas": n_fichas,
        "puntos_totales": puntos,
        "conteo_pintas": tuple(conteo_pintas),
        "dobles": dobles,
        "dobles_en_pelo": dobles_en_pelo,
        "dobles_acompanados": dobles_acompanados,
        "fallas": fallas,
        "mayorias": mayorias,
        "violines": violines,
        "calidad": calidad,
        "motivo": motivo,
        "resumen_corto": resumen_corto,
    }


def analizar_conjunto_pareja(
    mask_a: int,
    mask_b: int,
    nombre: str = "Pareja",
) -> Dict[str, Any]:
    """
    Evalúa en conjunto las 14 fichas combinadas de una pareja:
    puntos totales combinados, dobles totales, fallas conjuntas (pintas donde
    ninguno de los dos lleva ficha) y pintas dominadas (>=5 de las 7 fichas).
    """
    mask_union = mask_a | mask_b
    n_fichas = mask_union.bit_count()
    puntos = hand_pips(mask_a) + hand_pips(mask_b)

    conteo = [0] * 7
    dobles: List[int] = []
    for tid in mask_to_list(mask_union):
        a, b = TILES[tid]
        if a == b:
            conteo[a] += 1
            dobles.append(a)
        else:
            conteo[a] += 1
            conteo[b] += 1

    fallas_conjuntas = [p for p in range(7) if conteo[p] == 0]
    pintas_dominadas = [(p, conteo[p]) for p in range(7) if conteo[p] >= 5]

    if n_fichas < 14:
        calidad = "EN_ARMADO"
    elif len(fallas_conjuntas) >= 1 and len(dobles) >= 5:
        calidad = "MALO"
    elif len(fallas_conjuntas) >= 2 or len(dobles) >= 6:
        calidad = "MALO"
    elif len(fallas_conjuntas) == 0 and len(dobles) <= 4 and len(pintas_dominadas) >= 2:
        calidad = "BUENO"
    elif len(fallas_conjuntas) == 0 and len(dobles) <= 3:
        calidad = "BUENO"
    else:
        calidad = "REGULAR"

    fallas_txt = "ninguna" if not fallas_conjuntas else ",".join(str(f) for f in fallas_conjuntas)
    dom_txt = (
        "ninguna"
        if not pintas_dominadas
        else ", ".join(f"{p}({c}/7)" for p, c in pintas_dominadas)
    )

    return {
        "nombre": nombre,
        "cantidad_fichas": n_fichas,
        "puntos_totales": puntos,
        "conteo_pintas": tuple(conteo),
        "dobles": dobles,
        "fallas_conjuntas": fallas_conjuntas,
        "pintas_dominadas": pintas_dominadas,
        "calidad": calidad,
        "resumen_corto": (
            f"{calidad} | {puntos} pts | {len(dobles)} dobles | "
            f"Falla conjunta: {fallas_txt} | Dominio: {dom_txt}"
        ),
    }


def analizar_reparto_completo(
    hands: Tuple[int, int, int, int],
    salidor: int = 0,
) -> Dict[str, Any]:
    """Devuelve el diagnóstico individual de J0..J3 y el análisis conjunto de ambas parejas."""
    individual = {
        p: analizar_mano_individual(hands[p], es_salidor=(p == salidor))
        for p in range(4)
    }
    pareja_max = analizar_conjunto_pareja(hands[0], hands[2], "Nosotros (J0 + J2)")
    pareja_min = analizar_conjunto_pareja(hands[1], hands[3], "Rivales (J1 + J3)")
    return {
        "individual": individual,
        "parejas": {
            "MAX": pareja_max,
            "MIN": pareja_min,
        },
    }


# ======================================================================
# 2. Memoria pública de mesa e inferencia de fallas (Información Imperfecta)
# ======================================================================


def _reconstruir_lectura_mesa(historial: List[Any]) -> Dict[str, Any]:
    """
    Extrae únicamente la información pública visible en la mesa hasta el momento:
    fichas jugadas, puntos en mesa, dobles ya salidos, fallas cantadas por paso
    y qué pintas inició cada jugador.
    """
    jugadas_mask = 0
    puntos_mesa = 0
    dobles_jugados: Set[int] = set()
    fallas_conocidas: Dict[int, Set[int]] = {0: set(), 1: set(), 2: set(), 3: set()}
    pintas_iniciadas: Dict[int, List[int]] = {0: [], 1: [], 2: [], 3: []}
    primer_salidor: Optional[int] = None
    pinta_salida_max: int = -1

    prev_izq, prev_der = -1, -1
    for ev in historial:
        p = ev.jugador
        if ev.es_paso:
            if prev_izq != -1:
                fallas_conocidas[p].add(prev_izq)
            if prev_der != -1:
                fallas_conocidas[p].add(prev_der)
            continue

        tid = ev.ficha_id
        jugadas_mask |= 1 << tid
        puntos_mesa += TILE_PIPS[tid]
        a, b = TILES[tid]
        if a == b:
            dobles_jugados.add(a)

        if prev_izq == -1:
            primer_salidor = p
            pinta_salida_max = max(a, b)
            if a == b:
                pintas_iniciadas[p].append(a)
            else:
                pintas_iniciadas[p].extend([b, a])
        else:
            # La punta nueva que dejó abierta este jugador es la pinta que inició/reprodujo
            nueva_punta = ev.orientacion[0] if ev.lado == "izquierda" else ev.orientacion[1]
            if nueva_punta not in pintas_iniciadas[p]:
                pintas_iniciadas[p].append(nueva_punta)

        prev_izq, prev_der = ev.extremo_izq, ev.extremo_der

    # Cuántas fichas de cada pinta quedan fuera de la mesa
    restantes_por_pinta = [0] * 7
    for tid in range(28):
        if not (jugadas_mask & (1 << tid)):
            a, b = TILES[tid]
            restantes_por_pinta[a] += 1
            if a != b:
                restantes_por_pinta[b] += 1

    return {
        "jugadas_mask": jugadas_mask,
        "puntos_mesa": puntos_mesa,
        "dobles_jugados": dobles_jugados,
        "fallas_conocidas": fallas_conocidas,
        "pintas_iniciadas": pintas_iniciadas,
        "primer_salidor": primer_salidor,
        "pinta_salida_max": pinta_salida_max,
        "restantes_por_pinta": restantes_por_pinta,
    }


def _contar_fichas_jugador_estimadas(jugador: int, historial: List[Any]) -> int:
    colocadas = sum(1 for ev in historial if not ev.es_paso and ev.jugador == jugador)
    return max(0, 7 - colocadas)


def _es_tranca_al_jugar(
    ficha_id: int,
    nuevo_izq: int,
    nuevo_der: int,
    jugadas_mask: int,
) -> bool:
    """Verifica si tras colocar `ficha_id` quedan ambos extremos iguales sin más fichas vivas de ese palo."""
    if nuevo_izq != nuevo_der:
        return False
    p = nuevo_izq
    mask_post = jugadas_mask | (1 << ficha_id)
    for tid in range(28):
        if not (mask_post & (1 << tid)):
            a, b = TILES[tid]
            if a == p or b == p:
                return False
    return True


def _evaluar_tranca_cifra_base(
    hand_propia_post: int,
    pareja_id: int,
    ficha_cierre_id: int,
    lectura: Dict[str, Any],
    historial: List[Any],
) -> Tuple[bool, int, int]:
    """
    Aplica la fórmula de La Tranca del Tigre de Carayaca (págs. 103-110):
      Cifra-Base = 168 - puntos_en_mesa_tras_cierre.
      Estima los puntos máximos probables del compañero excluyendo sus fallas conocidas.
      Devuelve (es_segura, puntos_estimados_pareja, media_cifra_base).
    """
    puntos_mesa_post = lectura["puntos_mesa"] + TILE_PIPS[ficha_cierre_id]
    cifra_base = 168 - puntos_mesa_post
    media = cifra_base // 2

    pts_mios = hand_pips(hand_propia_post)
    n_cartas_pareja = _contar_fichas_jugador_estimadas(pareja_id, historial)
    fallas_pareja = lectura["fallas_conocidas"][pareja_id]
    usadas_o_mias = lectura["jugadas_mask"] | (1 << ficha_cierre_id) | hand_propia_post

    posibles_pips_pareja: List[int] = []
    for tid in range(28):
        if usadas_o_mias & (1 << tid):
            continue
        a, b = TILES[tid]
        if a in fallas_pareja or b in fallas_pareja:
            continue
        posibles_pips_pareja.append(TILE_PIPS[tid])

    posibles_pips_pareja.sort(reverse=True)
    # Cota prudente (promedio entre las mayores posibles y la media restante)
    if not posibles_pips_pareja or n_cartas_pareja == 0:
        pts_pareja_est = 0
    else:
        top_k = sum(posibles_pips_pareja[:n_cartas_pareja])
        prom_k = round((sum(posibles_pips_pareja) / len(posibles_pips_pareja)) * n_cartas_pareja)
        pts_pareja_est = (top_k + prom_k) // 2

    total_est = pts_mios + pts_pareja_est
    return (total_est <= media), total_est, media


# ======================================================================
# 3. Selección de jugada "Modo Tigre de Carayaca" (Información Imperfecta)
# ======================================================================


def elegir_jugada_tigre(
    hand_mask: int,
    jugador: int,
    extremo_izq: int,
    extremo_der: int,
    historial: List[Any],
    opciones: List[Any],
) -> Tuple[Any, str]:
    """
    Selecciona una jugada usando ÚNICAMENTE la mano del propio jugador y el historial público,
    aplicando los 12 casos de salida, la teoría de cuadros/trancas y el Decálogo de Simosa.
    Devuelve `(JugadaLegal, enunciado_del_libro)`.
    """
    if len(opciones) == 1:
        unica = opciones[0]
        return unica, f"Jugada única forzada {format_tile(unica.ficha_id)}"

    info_mano = analizar_mano_individual(hand_mask, es_salidor=(extremo_izq == -1))

    # --- A. Mesa vacía: aplicar los 12 Casos de Salida + Salida Mata-Doble ---
    if extremo_izq == -1:
        return _elegir_salida_tigre(hand_mask, info_mano, opciones)

    # --- B. Desarrollo de la mano ---
    lectura = _reconstruir_lectura_mesa(historial)
    pareja = (jugador + 2) & 3
    rival_der = (jugador + 1) & 3
    rival_izq = (jugador + 3) & 3

    pintas_pareja = set(lectura["pintas_iniciadas"][pareja])
    pintas_rivales = set(lectura["pintas_iniciadas"][rival_der]) | set(
        lectura["pintas_iniciadas"][rival_izq]
    )
    dobles_mios = set(info_mano["dobles"])
    conteo_mio = info_mano["conteo_pintas"]

    mejor_op = opciones[0]
    mejor_score = -10_000.0
    mejor_enunciado = "Jugada de desarrollo"

    for op in opciones:
        tid = op.ficha_id
        a, b = TILES[tid]
        es_doble = a == b
        punta_tapada = op.extremo_jugado
        punta_nueva = op.nuevo_izq if op.lado == "izquierda" else op.nuevo_der
        es_cuadro = op.nuevo_izq == op.nuevo_der
        hand_post = hand_mask ^ (1 << tid)

        # 0. Dominada inmediata
        if hand_post == 0:
            return op, f"¡Dominada directa con {format_tile(tid)}!"

        score = 0.0
        etiquetas: List[Tuple[float, str]] = []

        # 1. Evaluación de Tranca por Cifra-Base (págs. 103-110)
        if _es_tranca_al_jugar(tid, op.nuevo_izq, op.nuevo_der, lectura["jugadas_mask"]):
            segura, est_pts, media_cb = _evaluar_tranca_cifra_base(
                hand_post, pareja, tid, lectura, historial
            )
            if segura:
                score += 180.0
                etiquetas.append(
                    (180.0, f"Tranca segura por cifra-base (~{est_pts} <= {media_cb} pts)")
                )
            else:
                score -= 160.0
                etiquetas.append((-160.0, "Evitar tranca insegura según cifra-base"))

        # 2. Acostar doble incómodo (Norma 4, con excepción del Caso 10 de cuadrar vs acostar)
        if es_doble:
            score += 62.0 + a * 3.0
            etiquetas.append(
                (70.0, f"Acostar doble {format_tile(tid)} para transformar juego (Norma 4)")
            )

        # 3. Evitar cuadrar en pinta grande iniciada por rival izq. llevando 4 con el doble (pág. 161)
        if (
            es_cuadro
            and not es_doble
            and punta_nueva >= 3
            and punta_nueva in lectura["pintas_iniciadas"][rival_izq]
            and punta_nueva in dobles_mios
            and conteo_mio[punta_nueva] >= 4
        ):
            score -= 55.0
            etiquetas.append((-55.0, "Diferir cuadro con 4 y doble para no confundir pareja (pág. 161)"))

        # 4. Cuadro Mata-Doble ("cuadro a muerte", pág. 129 y Norma 8)
        if (
            es_cuadro
            and not es_doble
            and punta_nueva >= 3
            and punta_nueva in lectura["pintas_iniciadas"][rival_izq]
            and punta_nueva not in lectura["dobles_jugados"]
            and punta_nueva not in dobles_mios
            and conteo_mio[punta_nueva] == 2
        ):
            score += 58.0
            etiquetas.append(
                (58.0, f"Cuadro Mata-Doble a {punta_nueva} contra el rival izquierdo")
            )

        # 5. Reproducir el juego iniciado por la pareja (Norma 5 — La segunda piedra)
        if not es_doble and punta_nueva in pintas_pareja:
            score += 52.0
            etiquetas.append(
                (52.0, f"Reproducir juego al {punta_nueva} iniciado por la pareja (Norma 5)")
            )

        # 6. No repetir juego del contrario (Norma 6), salvo mayoría propia o doble grande propio
        if not es_doble and punta_nueva in pintas_rivales and punta_nueva not in pintas_pareja:
            if conteo_mio[punta_nueva] >= 4 or (punta_nueva in dobles_mios and punta_nueva >= 4):
                score += 18.0
                etiquetas.append((18.0, f"Contraatacar en {punta_nueva} con mayoría/doble propio"))
            else:
                score -= 48.0
                etiquetas.append((-48.0, f"Evitar repetir pinta {punta_nueva} del contrario (Norma 6)"))

        # 7. Castigar punta del contrario antes que tapar la de nuestra pareja
        if extremo_izq != extremo_der:
            if punta_tapada in pintas_rivales and punta_tapada not in pintas_pareja:
                score += 24.0
                etiquetas.append((24.0, f"Castigar punta {punta_tapada} del contrario"))
            elif punta_tapada in pintas_pareja and punta_tapada not in pintas_rivales:
                score -= 22.0

        # 8. Pegar con llave (pág. 147): en mesa X|Y, jugamos por X dejando Z y retenemos Y|Z en mano
        otra_punta_mesa = op.nuevo_der if op.lado == "izquierda" else op.nuevo_izq
        if not es_doble and not es_cuadro:
            par_llave = (
                (otra_punta_mesa, punta_nueva)
                if otra_punta_mesa <= punta_nueva
                else (punta_nueva, otra_punta_mesa)
            )
            tid_llave = TILE_TO_ID[par_llave]
            if hand_post & (1 << tid_llave):
                # Simosa pág. 149: excelente al iniciar juegos pequeños o respaldados
                bono_llave = 36.0 if punta_nueva <= 3 or conteo_mio[punta_nueva] >= 3 else 18.0
                score += bono_llave
                etiquetas.append(
                    (bono_llave, f"Pegar con llave (retiene {format_tile(tid_llave)} contra cuadro)")
                )

        # 9. Norma 9: ambas puntas rivales distintas y tenemos la piedra del cuadro
        if (
            es_cuadro
            and extremo_izq != extremo_der
            and extremo_izq in pintas_rivales
            and extremo_der in pintas_rivales
        ):
            if punta_nueva in lectura["dobles_jugados"]:
                score += 28.0
                etiquetas.append((28.0, f"Cuadrar al {punta_nueva} con doble ya jugado (Norma 9)"))
            elif punta_nueva == min(extremo_izq, extremo_der):
                score += 20.0
                etiquetas.append((20.0, f"Cuadrar a favor de la pinta menor {punta_nueva} (Norma 9)"))

        # 10. Norma 10: puntas iguales del contrario con doble vivo -> iniciar otro doble vivo ajeno
        if (
            extremo_izq == extremo_der
            and extremo_izq in pintas_rivales
            and extremo_izq not in lectura["dobles_jugados"]
            and not es_doble
            and punta_nueva not in lectura["dobles_jugados"]
            and punta_nueva not in dobles_mios
        ):
            score += 30.0 + punta_nueva * 1.5
            etiquetas.append(
                (32.0, f"Castigar cuadro rival iniciando doble vivo al {punta_nueva} (Norma 10)")
            )

        # 11. Norma 2: no iniciar pintas grandes (3..6) sin su doble ni mayoría (>=4)
        if (
            not es_doble
            and punta_nueva >= 3
            and punta_nueva not in pintas_pareja
            and punta_nueva not in lectura["dobles_jugados"]
            and punta_nueva not in dobles_mios
            and conteo_mio[punta_nueva] < 4
        ):
            score -= 20.0

        # 12. Norma 1 y 7: anunciar doble propio que incomoda / preferir juego cuyo doble falta
        if not es_doble and punta_nueva in dobles_mios:
            score += 34.0 + punta_nueva * 2.0
            etiquetas.append(
                (38.0, f"Iniciar pinta {punta_nueva} para dar entrada a doble propio (Norma 1)")
            )
        elif not es_doble and conteo_mio[punta_nueva] >= 4:
            bono_may = 30.0 + (8.0 if punta_nueva not in lectura["dobles_jugados"] else 0.0)
            score += bono_may
            etiquetas.append((bono_may, f"Desarrollar mayoría propia al {punta_nueva} (Norma 7)"))

        # 13. Pegar con falla ("irse de la falla", pág. 153)
        queda_fallo_tapada = (conteo_mio[punta_tapada] == 1) and not es_doble
        if queda_fallo_tapada:
            salidor_mano = lectura["primer_salidor"]
            pinta_ref = lectura["pinta_salida_max"]
            if salidor_mano == rival_der and punta_nueva > pinta_ref:
                score += 16.0
                etiquetas.append((16.0, f"Pegar con falla iniciando pinta mayor ({punta_nueva})"))
            elif salidor_mano in (pareja, rival_izq) and punta_nueva < pinta_ref:
                score += 16.0
                etiquetas.append((16.0, f"Pegar con falla iniciando pinta menor ({punta_nueva})"))
            else:
                etiquetas.append((8.0, f"Pegar con falla quedando fallo al {punta_tapada}"))

        # 14. Provocar paso conocido al rival derecho que nos sigue
        if punta_nueva in lectura["fallas_conocidas"][rival_der]:
            score += 22.0
            etiquetas.append((22.0, f"Forzar paso al rival derecho fallo en {punta_nueva}"))

        # Desempate suave por descarga de tantos ("fichas no puestas" altas primero)
        score += TILE_PIPS[tid] * 0.6

        if score > mejor_score:
            mejor_score = score
            mejor_op = op
            positivas = [txt for peso, txt in sorted(etiquetas, key=lambda x: x[0], reverse=True) if peso > 0]
            mejor_enunciado = positivas[0] if positivas else f"Jugar {format_tile(tid)} cuidando estructura"

    return mejor_op, mejor_enunciado


def _elegir_salida_tigre(
    hand_mask: int,
    info_mano: Dict[str, Any],
    opciones: List[Any],
) -> Tuple[Any, str]:
    """Implementa el árbol completo de los 12 casos de salida + Salida Mata-Doble (págs. 63-91)."""
    por_id = {op.ficha_id: op for op in opciones}
    conteo = info_mano["conteo_pintas"]
    dobles = info_mano["dobles"]
    en_pelo = info_mano["dobles_en_pelo"]
    acomp = info_mano["dobles_acompanados"]
    violines = info_mano["violines"]
    fallas = info_mano["fallas"]

    # Casos 6 al 12: presencia de violín (5, 6 o 7 piezas de una misma pinta)
    if violines:
        p_v, cant_v = max(violines, key=lambda x: (x[1], x[0]))
        tiene_doble_v = p_v in dobles
        dobles_ajenos = [d for d in dobles if d != p_v]

        # Caso 12: Violín de 7 piezas -> salir por el doble
        if cant_v == 7:
            tid = DOUBLE_IDS[p_v]
            return por_id[tid], f"Salida por doble de violín de 7 piezas (Caso 12)"

        # Caso 10 y 11: Violín de 6 piezas
        if cant_v == 6:
            ajenas = [op for op in opciones if p_v not in op.ficha]
            if tiene_doble_v and ajenas:
                elegida = ajenas[0]
                return elegida, f"Salida por ficha ajena al violín de 6 con doble (Caso 10)"
            if dobles_ajenos:
                d_may = max(dobles_ajenos)
                return por_id[DOUBLE_IDS[d_may]], "Salida por doble ajeno a violín de 6 (Caso 11)"
            mixtas_apoyo = [
                op for op in opciones
                if op.ficha[0] != op.ficha[1]
                and (conteo[op.ficha[0] if op.ficha[1] == p_v else op.ficha[1]] >= 2)
            ]
            elegida = max(mixtas_apoyo or opciones, key=lambda o: TILE_PIPS[o.ficha_id])
            return elegida, f"Salida mixta apoyada de violín de 6 sin doble (Caso 11)"

        # Casos 6, 7, 8 y 9: Violín de 5 piezas
        if dobles_ajenos:
            d_may = max(dobles_ajenos)
            return por_id[DOUBLE_IDS[d_may]], f"Salida por doble ajeno [{d_may}|{d_may}] para transformar mano (Caso 6/8)"

        if tiene_doble_v and (fallas or p_v >= 3):
            caso_txt = "Caso 9: violín con fallas" if fallas else "Caso 7: violín de pinta grande"
            return por_id[DOUBLE_IDS[p_v]], f"Salida por doble del violín [{p_v}|{p_v}] ({caso_txt})"

        if p_v <= 2:
            # Caso 6: violín pequeño (0, 1 o 2) -> buscar ficha grande ajena apoyada por ambas puntas o mixta más alta del violín
            ajenas_grandes = [
                op for op in opciones
                if p_v not in op.ficha
                and op.ficha[0] >= 3 and op.ficha[1] >= 3
                and conteo[op.ficha[0]] >= 2 and conteo[op.ficha[1]] >= 2
            ]
            if ajenas_grandes:
                elegida = max(ajenas_grandes, key=lambda o: TILE_PIPS[o.ficha_id])
                return elegida, f"Salida Mata-Doble con ficha grande apoyada por el violín (Caso 6)"

        mixtas_v = [op for op in opciones if (p_v in op.ficha and op.ficha[0] != op.ficha[1])]
        con_apoyo = [
            op for op in mixtas_v
            if conteo[op.ficha[0] if op.ficha[1] == p_v else op.ficha[1]] >= 2
        ]
        elegida = max(con_apoyo or mixtas_v or opciones, key=lambda o: TILE_PIPS[o.ficha_id])
        return elegida, f"Salida mixta por ficha alta del violín al {p_v} (Caso 6/8)"

    # Casos 3, 4 y 5: Dobles acompañados tienen prioridad sobre dobles en pelo
    if acomp:
        d_may = max(acomp)
        caso = "Caso 3: único doble acompañado" if len(dobles) == 1 else "Caso 4/5: doble mayor acompañado"
        return por_id[DOUBLE_IDS[d_may]], f"Salida clásica con [{d_may}|{d_may}] ({caso})"

    # Casos 1 y 2: Solo dobles en pelo
    if en_pelo:
        d_may = max(en_pelo)
        caso = "Caso 1: único doble en pelo" if len(en_pelo) == 1 else "Caso 2: mayor de los dobles en pelo"
        return por_id[DOUBLE_IDS[d_may]], f"Salida con [{d_may}|{d_may}] para transformar juego ({caso})"

    # Sin dobles: Salida Mata-Doble (págs. 87-91)
    # Preferir piedra mixta alta cuyas dos pintas tengan respaldo en nuestra mano
    respaldadas = [
        op for op in opciones if conteo[op.ficha[0]] >= 2 and conteo[op.ficha[1]] >= 2
    ]
    elegida = max(respaldadas or opciones, key=lambda o: TILE_PIPS[o.ficha_id])
    return elegida, f"Salida Mata-Doble con {format_tile(elegida.ficha_id)} (mano sin dobles)"


# ======================================================================
# 4. Explicador Táctico para el Jugador Humano ("Coach Tigre")
# ======================================================================


def describir_maniobra_humana(
    hand_antes: int,
    jugador: int,
    jugada_elegida: Any,
    extremo_izq_antes: int,
    extremo_der_antes: int,
    historial_antes: List[Any],
    opciones_disponibles: List[Any],
) -> Dict[str, str]:
    """
    Analiza qué concepto del libro ejecutó el jugador humano y qué habría jugado El Tigre.
    """
    op_tigre, razon_tigre = elegir_jugada_tigre(
        hand_antes,
        jugador,
        extremo_izq_antes,
        extremo_der_antes,
        historial_antes,
        opciones_disponibles,
    )

    tid = jugada_elegida.ficha_id
    a, b = TILES[tid]
    es_doble = a == b

    if len(opciones_disponibles) <= 1:
        return {
            "maniobra_humana": "Tiro único obligado",
            "jugada_tigre": format_tile(op_tigre.ficha_id),
            "consejo_tigre": razon_tigre,
        }

    # Caso de apertura
    if extremo_izq_antes == -1:
        if tid == op_tigre.ficha_id:
            maniobra = razon_tigre
        elif es_doble:
            maniobra = f"Salida por doble {format_tile(tid)}"
        else:
            info = analizar_mano_individual(hand_antes, es_salidor=True)
            if not info["dobles"]:
                maniobra = f"Salida Mata-Doble con {format_tile(tid)}"
            else:
                maniobra = f"Salida mixta con {format_tile(tid)} reteniendo doble(s) en mano"
        return {
            "maniobra_humana": maniobra,
            "jugada_tigre": format_tile(op_tigre.ficha_id),
            "consejo_tigre": razon_tigre,
        }

    lectura = _reconstruir_lectura_mesa(historial_antes)
    info = analizar_mano_individual(hand_antes)
    conteo = info["conteo_pintas"]
    pareja = (jugador + 2) & 3
    rival_der = (jugador + 1) & 3
    rival_izq = (jugador + 3) & 3
    pintas_pareja = set(lectura["pintas_iniciadas"][pareja])
    pintas_rivales = set(lectura["pintas_iniciadas"][rival_der]) | set(
        lectura["pintas_iniciadas"][rival_izq]
    )

    punta_tapada = jugada_elegida.extremo_jugado
    punta_nueva = (
        jugada_elegida.nuevo_izq
        if jugada_elegida.lado == "izquierda"
        else jugada_elegida.nuevo_der
    )
    otra_punta = (
        jugada_elegida.nuevo_der
        if jugada_elegida.lado == "izquierda"
        else jugada_elegida.nuevo_izq
    )
    es_cuadro = jugada_elegida.nuevo_izq == jugada_elegida.nuevo_der
    hand_post = hand_antes ^ (1 << tid)

    rasgos: List[str] = []

    if hand_post == 0:
        rasgos.append("Dominada directa")
    elif _es_tranca_al_jugar(tid, jugada_elegida.nuevo_izq, jugada_elegida.nuevo_der, lectura["jugadas_mask"]):
        segura, _, _ = _evaluar_tranca_cifra_base(hand_post, pareja, tid, lectura, historial_antes)
        rasgos.append("Tranca segura (cifra-base)" if segura else "¡Alerta!: Tranca riesgosa según cifra-base")

    if es_doble:
        rasgos.append(f"Acostada de doble {format_tile(tid)} (Norma 4)")
    else:
        par_llave = (otra_punta, punta_nueva) if otra_punta <= punta_nueva else (punta_nueva, otra_punta)
        if not es_cuadro and (hand_post & (1 << TILE_TO_ID[par_llave])):
            rasgos.append(f"Pegar con llave (guardas {format_tile(TILE_TO_ID[par_llave])})")

        if conteo[punta_tapada] == 1:
            rasgos.append(f"Pegar con falla (quedas fallo al {punta_tapada})")

        if es_cuadro:
            if (
                punta_nueva >= 3
                and punta_nueva in lectura["pintas_iniciadas"][rival_izq]
                and punta_nueva not in lectura["dobles_jugados"]
                and punta_nueva not in info["dobles"]
                and conteo[punta_nueva] == 2
            ):
                rasgos.append(f"Cuadro Mata-Doble al {punta_nueva}")
            else:
                rasgos.append(f"Cuadro a {punta_nueva}s")

        if punta_nueva in pintas_pareja:
            rasgos.append(f"Reproduces juego de tu pareja al {punta_nueva} (Norma 5)")
        elif (
            punta_nueva in pintas_rivales
            and conteo[punta_nueva] < 4
            and punta_nueva not in info["dobles"]
        ):
            rasgos.append(f"¡Ojo Norma 6!: repites pinta {punta_nueva} del rival")

    maniobra_str = " · ".join(rasgos[:2]) if rasgos else f"Desarrollo por {jugada_elegida.lado}"
    return {
        "maniobra_humana": maniobra_str,
        "jugada_tigre": f"{format_tile(op_tigre.ficha_id)} ({op_tigre.lado})",
        "consejo_tigre": razon_tigre,
    }


# ======================================================================
# 5. Catálogo de Manos Históricas del Libro para el Laboratorio
# ======================================================================


MANOS_DEL_LIBRO: List[Dict[str, Any]] = [
    {
        "id": "norma_7_torneo",
        "titulo": "1) Norma 7: Cuadrar al doble vivo",
        "pagina": "Págs. 300–304",
        "descripcion": (
            "Torneo real: J0 tiene 3 dobles y falla al 6; J2 lleva 4 blancos con [0|0]. "
            "Cuadrar a blancos rinde 83 tantos vs 44 a doses."
        ),
        "hands": (
            crear_mascara([(2, 2), (2, 4), (2, 5), (0, 2), (1, 5), (1, 1), (3, 3)]),
            crear_mascara([(2, 6), (6, 6), (1, 6), (1, 2), (4, 4), (3, 5), (0, 3)]),
            crear_mascara([(0, 6), (0, 5), (0, 1), (0, 0), (2, 3), (1, 3), (1, 4)]),
            crear_mascara([(0, 4), (5, 5), (4, 5), (5, 6), (4, 6), (3, 4), (3, 6)]),
        ),
    },
    {
        "id": "ciencia_suerte_1",
        "titulo": "2) Ciencia vs Suerte I: Salida Mata-Doble [3|6]",
        "pagina": "Págs. 193–203",
        "descripcion": (
            "J0 levanta Juego Bueno (0 dobles). Salir con [3|6] persigue ambos dobles rivales; "
            "salir con [3|4] sólo persigue uno porque [4|4] está en garantía."
        ),
        "hands": (
            crear_mascara([(0, 1), (1, 5), (1, 4), (2, 4), (3, 4), (4, 6), (3, 6)]),
            crear_mascara([(0, 3), (0, 4), (0, 5), (3, 5), (5, 6), (6, 6), (2, 2)]),
            crear_mascara([(1, 3), (1, 6), (1, 2), (0, 2), (2, 3), (2, 5), (2, 6)]),
            crear_mascara([(4, 4), (4, 5), (5, 5), (0, 0), (0, 6), (1, 1), (3, 3)]),
        ),
    },
    {
        "id": "ciencia_suerte_2",
        "titulo": "3) Ciencia vs Suerte II: Mano de 59 tantos",
        "pagina": "Págs. 205–211",
        "descripcion": (
            "J0 sale con Juego Bueno (4 blancos con [0|0] y 0 fallas) mientras J3 sufre un Juego Malo "
            "con los 3 dobles grandes ([4|4], [5|5], [6|6]) y falla al blanco."
        ),
        "hands": (
            crear_mascara([(3, 5), (0, 3), (0, 0), (0, 4), (0, 2), (2, 6), (1, 2)]),
            crear_mascara([(3, 6), (3, 4), (4, 5), (0, 5), (0, 6), (0, 1), (2, 2)]),
            crear_mascara([(4, 6), (1, 6), (1, 1), (1, 4), (2, 4), (2, 5), (3, 3)]),
            crear_mascara([(4, 4), (6, 6), (5, 6), (5, 5), (1, 5), (1, 3), (2, 3)]),
        ),
    },
    {
        "id": "ciencia_suerte_3",
        "titulo": "4) Ciencia vs Suerte III: Sacrificio con 4 dobles",
        "pagina": "Págs. 213–221",
        "descripcion": (
            "Inter-Clubes: J0 abre con [5|5] sin fallas; J3 levanta 4 dobles y debe jugar al sacrificio "
            "evitando la tranca rival hasta voltear el cierre 10 x 8."
        ),
        "hands": (
            crear_mascara([(5, 5), (2, 5), (1, 2), (4, 6), (0, 6), (0, 3), (3, 4)]),
            crear_mascara([(3, 6), (5, 6), (4, 5), (1, 4), (2, 4), (0, 4), (0, 0)]),
            crear_mascara([(6, 6), (2, 6), (2, 3), (0, 2), (0, 1), (1, 3), (1, 5)]),
            crear_mascara([(3, 3), (3, 5), (0, 5), (2, 2), (1, 1), (1, 6), (4, 4)]),
        ),
    },
    {
        "id": "ciencia_suerte_4",
        "titulo": "5) Ciencia vs Suerte IV: Violín de 5 unos + [2|2] en pelo",
        "pagina": "Págs. 223–231",
        "descripcion": (
            "Caso 8 clásico: J0 tiene violín de 5 unos sin [1|1] acompañado de [2|2] en pelo; "
            "sale por [2|2] transformando de inmediato su mano en Juego Bueno sin fallas."
        ),
        "hands": (
            crear_mascara([(2, 2), (0, 1), (1, 3), (1, 4), (1, 5), (1, 6), (4, 5)]),
            crear_mascara([(0, 3), (2, 3), (3, 3), (3, 5), (5, 5), (6, 6), (2, 6)]),
            crear_mascara([(1, 2), (1, 1), (0, 2), (2, 5), (0, 4), (4, 4), (3, 4)]),
            crear_mascara([(0, 0), (0, 5), (0, 6), (3, 6), (4, 6), (5, 6), (2, 4)]),
        ),
    },
]
