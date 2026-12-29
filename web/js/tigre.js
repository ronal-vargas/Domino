import {
  TILES,
  TILE_PIPS,
  DOUBLE_IDS,
  tileIdFromPair,
  crearMascara,
  formatTile,
  handPips,
  maskToList,
  popcount,
} from "./tiles.js";

// ======================================================================
// 1. Análisis de manos (Individual por jugador y En Conjunto por pareja)
// ======================================================================

export function analizarManoIndividual(mask, esSalidor = false) {
  const ids = maskToList(mask);
  const nFichas = ids.length;
  const puntos = handPips(mask);

  const conteoPintas = [0, 0, 0, 0, 0, 0, 0];
  const dobles = [];

  for (const tid of ids) {
    const [a, b] = TILES[tid];
    if (a === b) {
      conteoPintas[a] += 1;
      dobles.push(a);
    } else {
      conteoPintas[a] += 1;
      conteoPintas[b] += 1;
    }
  }

  const fallas = [];
  const mayorias = [];
  const violines = [];
  for (let p = 0; p < 7; p++) {
    if (conteoPintas[p] === 0) fallas.push(p);
    if (conteoPintas[p] >= 4) mayorias.push(p);
    if (conteoPintas[p] >= 5) violines.push([p, conteoPintas[p]]);
  }

  const doblesEnPelo = dobles.filter((d) => conteoPintas[d] === 1);
  const doblesAcompanados = dobles.filter((d) => conteoPintas[d] >= 2);

  const nDobles = dobles.length;
  const nFallas = fallas.length;

  let calidad = "REGULAR";
  let motivo = "Mano transformable en buena al colocar doble(s)";

  if (nFichas < 7) {
    calidad = "EN_ARMADO";
    motivo = `${nFichas}/7 fichas asignadas`;
  } else if (nDobles >= 3 || nFallas >= 3 || (nDobles >= 2 && nFallas >= 2)) {
    calidad = "MALO";
    if (nDobles >= 3) {
      motivo = `Exceso de dobles (${nDobles}) que obliga a jugar al sacrificio`;
    } else if (nFallas >= 3) {
      motivo = `Demasiadas fallas (${nFallas} pintas ausentes)`;
    } else {
      motivo = `Combinación pesada de ${nDobles} dobles y ${nFallas} fallas`;
    }
  } else if (nDobles === 0 && nFallas <= 1) {
    calidad = "BUENO";
    motivo =
      "Mano corrida sin dobles" +
      (nFallas === 0 ? " y sin fallas" : ` (solo falla al ${fallas[0]})`);
  } else if (esSalidor && nDobles === 1 && nFallas === 0) {
    calidad = "BUENO";
    motivo = `Salidor con 1 único doble ([${dobles[0]}|${dobles[0]}]) y 0 fallas`;
  } else if (violines.length > 0 && nFallas <= 1 && nDobles <= 1) {
    const [pV, cV] = violines[0];
    calidad = "BUENO";
    motivo = `Violín de ${cV} fichas al ${pV} bien respaldado`;
  }

  const fallasTxt = fallas.length === 0 ? "ninguna" : fallas.join(",");
  return {
    cantidadFichas: nFichas,
    puntosTotales: puntos,
    conteoPintas,
    dobles,
    doblesEnPelo,
    doblesAcompanados,
    fallas,
    mayorias,
    violines,
    calidad,
    motivo,
    resumenCorto: `${calidad} · ${puntos} pts · ${nDobles} doble(s) · Fallas(${nFallas}): ${fallasTxt}`,
  };
}

export function analizarConjuntoPareja(maskA, maskB, nombre = "Pareja") {
  const maskUnion = maskA | maskB;
  const nFichas = popcount(maskUnion);
  const puntos = handPips(maskA) + handPips(maskB);

  const conteo = [0, 0, 0, 0, 0, 0, 0];
  const dobles = [];
  for (const tid of maskToList(maskUnion)) {
    const [a, b] = TILES[tid];
    if (a === b) {
      conteo[a] += 1;
      dobles.push(a);
    } else {
      conteo[a] += 1;
      conteo[b] += 1;
    }
  }

  const fallasConjuntas = [];
  const pintasDominadas = [];
  for (let p = 0; p < 7; p++) {
    if (conteo[p] === 0) fallasConjuntas.push(p);
    if (conteo[p] >= 5) pintasDominadas.push([p, conteo[p]]);
  }

  let calidad = "REGULAR";
  if (nFichas < 14) {
    calidad = "EN_ARMADO";
  } else if (fallasConjuntas.length >= 1 && dobles.length >= 5) {
    calidad = "MALO";
  } else if (fallasConjuntas.length >= 2 || dobles.length >= 6) {
    calidad = "MALO";
  } else if (fallasConjuntas.length === 0 && dobles.length <= 4 && pintasDominadas.length >= 2) {
    calidad = "BUENO";
  } else if (fallasConjuntas.length === 0 && dobles.length <= 3) {
    calidad = "BUENO";
  }

  return {
    nombre,
    cantidadFichas: nFichas,
    puntosTotales: puntos,
    conteoPintas: conteo,
    dobles,
    fallasConjuntas,
    pintasDominadas,
    calidad,
  };
}

export function analizarRepartoCompleto(hands, salidor = 0) {
  const individual = {};
  for (let p = 0; p < 4; p++) {
    individual[p] = analizarManoIndividual(hands[p], p === salidor);
  }
  return {
    individual,
    parejas: {
      MAX: analizarConjuntoPareja(hands[0], hands[2], "Nosotros (J0 + J2)"),
      MIN: analizarConjuntoPareja(hands[1], hands[3], "Rivales (J1 + J3)"),
    },
  };
}

// ======================================================================
// 2. Memoria pública de mesa e inferencia de fallas
// ======================================================================

function reconstruirLecturaMesa(historial) {
  let jugadasMask = 0;
  let puntosMesa = 0;
  const doblesJugados = new Set();
  const fallasConocidas = { 0: new Set(), 1: new Set(), 2: new Set(), 3: new Set() };
  const pintasIniciadas = { 0: [], 1: [], 2: [], 3: [] };
  let primerSalidor = null;
  let pintaSalidaMax = -1;

  let prevIzq = -1;
  let prevDer = -1;

  for (const ev of historial) {
    const p = ev.jugador;
    if (ev.esPaso) {
      if (prevIzq !== -1) fallasConocidas[p].add(prevIzq);
      if (prevDer !== -1) fallasConocidas[p].add(prevDer);
      continue;
    }

    const tid = ev.fichaId;
    jugadasMask |= 1 << tid;
    puntosMesa += TILE_PIPS[tid];
    const [a, b] = TILES[tid];
    if (a === b) doblesJugados.add(a);

    if (prevIzq === -1) {
      primerSalidor = p;
      pintaSalidaMax = Math.max(a, b);
      if (a === b) {
        pintasIniciadas[p].push(a);
      } else {
        pintasIniciadas[p].push(b, a);
      }
    } else {
      const nuevaPunta = ev.lado === "izquierda" ? ev.orientacion[0] : ev.orientacion[1];
      if (!pintasIniciadas[p].includes(nuevaPunta)) {
        pintasIniciadas[p].push(nuevaPunta);
      }
    }

    prevIzq = ev.extremoIzq;
    prevDer = ev.extremoDer;
  }

  const restantesPorPinta = [0, 0, 0, 0, 0, 0, 0];
  for (let tid = 0; tid < 28; tid++) {
    if (!(jugadasMask & (1 << tid))) {
      const [a, b] = TILES[tid];
      restantesPorPinta[a] += 1;
      if (a !== b) restantesPorPinta[b] += 1;
    }
  }

  return {
    jugadasMask,
    puntosMesa,
    doblesJugados,
    fallasConocidas,
    pintasIniciadas,
    primerSalidor,
    pintaSalidaMax,
    restantesPorPinta,
  };
}

function contarFichasJugadorEstimadas(jugador, historial) {
  let colocadas = 0;
  for (const ev of historial) {
    if (!ev.esPaso && ev.jugador === jugador) colocadas++;
  }
  return Math.max(0, 7 - colocadas);
}

function esTrancaAlJugar(fichaId, nuevoIzq, nuevoDer, jugadasMask) {
  if (nuevoIzq !== nuevoDer) return false;
  const p = nuevoIzq;
  const maskPost = jugadasMask | (1 << fichaId);
  for (let tid = 0; tid < 28; tid++) {
    if (!(maskPost & (1 << tid))) {
      const [a, b] = TILES[tid];
      if (a === p || b === p) return false;
    }
  }
  return true;
}

function evaluarTrancaCifraBase(handPropiaPost, parejaId, fichaCierreId, lectura, historial) {
  const puntosMesaPost = lectura.puntosMesa + TILE_PIPS[fichaCierreId];
  const cifraBase = 168 - puntosMesaPost;
  const media = Math.floor(cifraBase / 2);

  const ptsMios = handPips(handPropiaPost);
  const nCartasPareja = contarFichasJugadorEstimadas(parejaId, historial);
  const fallasPareja = lectura.fallasConocidas[parejaId];
  const usadasOMias = lectura.jugadasMask | (1 << fichaCierreId) | handPropiaPost;

  const posiblesPips = [];
  for (let tid = 0; tid < 28; tid++) {
    if (usadasOMias & (1 << tid)) continue;
    const [a, b] = TILES[tid];
    if (fallasPareja.has(a) || fallasPareja.has(b)) continue;
    posiblesPips.push(TILE_PIPS[tid]);
  }

  posiblesPips.sort((x, y) => y - x);
  let ptsParejaEst = 0;
  if (posiblesPips.length > 0 && nCartasPareja > 0) {
    const topK = posiblesPips.slice(0, nCartasPareja).reduce((s, v) => s + v, 0);
    const sumAll = posiblesPips.reduce((s, v) => s + v, 0);
    const promK = Math.round((sumAll / posiblesPips.length) * nCartasPareja);
    ptsParejaEst = Math.floor((topK + promK) / 2);
  }

  const totalEst = ptsMios + ptsParejaEst;
  return { esSegura: totalEst <= media, totalEst, media };
}

function maxByPips(arr) {
  let best = arr[0];
  let bestVal = TILE_PIPS[best.fichaId];
  for (let i = 1; i < arr.length; i++) {
    const v = TILE_PIPS[arr[i].fichaId];
    if (v > bestVal || (v === bestVal && arr[i].fichaId > best.fichaId)) {
      best = arr[i];
      bestVal = v;
    }
  }
  return best;
}

// ======================================================================
// 3. Selección de jugada "Modo Tigre de Carayaca"
// ======================================================================

function elegirSalidaTigre(handMask, infoMano, opciones) {
  const porId = new Map();
  for (const op of opciones) porId.set(op.fichaId, op);

  const conteo = infoMano.conteoPintas;
  const dobles = infoMano.dobles;
  const enPelo = infoMano.doblesEnPelo;
  const acomp = infoMano.doblesAcompanados;
  const violines = infoMano.violines;
  const fallas = infoMano.fallas;

  if (violines.length > 0) {
    let bestV = violines[0];
    for (const v of violines) {
      if (v[1] > bestV[1] || (v[1] === bestV[1] && v[0] > bestV[0])) bestV = v;
    }
    const [pV, cantV] = bestV;
    const tieneDobleV = dobles.includes(pV);
    const doblesAjenos = dobles.filter((d) => d !== pV);

    if (cantV === 7) {
      const tid = DOUBLE_IDS[pV];
      return [porId.get(tid), "Salida por doble de violín de 7 piezas (Caso 12)"];
    }

    if (cantV === 6) {
      const ajenas = opciones.filter((op) => op.ficha[0] !== pV && op.ficha[1] !== pV);
      if (tieneDobleV && ajenas.length > 0) {
        return [ajenas[0], "Salida por ficha ajena al violín de 6 con doble (Caso 10)"];
      }
      if (doblesAjenos.length > 0) {
        const dMay = Math.max(...doblesAjenos);
        return [porId.get(DOUBLE_IDS[dMay]), "Salida por doble ajeno a violín de 6 (Caso 11)"];
      }
      const mixtasApoyo = opciones.filter(
        (op) =>
          op.ficha[0] !== op.ficha[1] &&
          conteo[op.ficha[1] === pV ? op.ficha[0] : op.ficha[1]] >= 2
      );
      const elegida = maxByPips(mixtasApoyo.length > 0 ? mixtasApoyo : opciones);
      return [elegida, "Salida mixta apoyada de violín de 6 sin doble (Caso 11)"];
    }

    // Violín de 5 piezas (Casos 6, 7, 8, 9)
    if (doblesAjenos.length > 0) {
      const dMay = Math.max(...doblesAjenos);
      return [
        porId.get(DOUBLE_IDS[dMay]),
        `Salida por doble ajeno [${dMay}|${dMay}] para transformar mano (Caso 6/8)`,
      ];
    }

    if (tieneDobleV && (fallas.length > 0 || pV >= 3)) {
      const casoTxt = fallas.length > 0 ? "Caso 9: violín con fallas" : "Caso 7: violín grande";
      return [porId.get(DOUBLE_IDS[pV]), `Salida por doble del violín [${pV}|${pV}] (${casoTxt})`];
    }

    if (pV <= 2) {
      const ajenasGrandes = opciones.filter(
        (op) =>
          op.ficha[0] !== pV &&
          op.ficha[1] !== pV &&
          op.ficha[0] >= 3 &&
          op.ficha[1] >= 3 &&
          conteo[op.ficha[0]] >= 2 &&
          conteo[op.ficha[1]] >= 2
      );
      if (ajenasGrandes.length > 0) {
        const elegida = maxByPips(ajenasGrandes);
        return [elegida, "Salida Mata-Doble con ficha grande apoyada por el violín (Caso 6)"];
      }
    }

    const mixtasV = opciones.filter(
      (op) => (op.ficha[0] === pV || op.ficha[1] === pV) && op.ficha[0] !== op.ficha[1]
    );
    const conApoyo = mixtasV.filter(
      (op) => conteo[op.ficha[1] === pV ? op.ficha[0] : op.ficha[1]] >= 2
    );
    const pool = conApoyo.length > 0 ? conApoyo : mixtasV.length > 0 ? mixtasV : opciones;
    const elegida = maxByPips(pool);
    return [elegida, `Salida mixta por ficha alta del violín al ${pV} (Caso 6/8)`];
  }

  if (acomp.length > 0) {
    const dMay = Math.max(...acomp);
    const caso =
      dobles.length === 1 ? "Caso 3: único doble acompañado" : "Caso 4/5: doble mayor acompañado";
    return [porId.get(DOUBLE_IDS[dMay]), `Salida clásica con [${dMay}|${dMay}] (${caso})`];
  }

  if (enPelo.length > 0) {
    const dMay = Math.max(...enPelo);
    const caso =
      enPelo.length === 1 ? "Caso 1: único doble en pelo" : "Caso 2: mayor de los dobles en pelo";
    return [
      porId.get(DOUBLE_IDS[dMay]),
      `Salida con [${dMay}|${dMay}] para transformar juego (${caso})`,
    ];
  }

  // Sin dobles: Salida Mata-Doble
  const respaldadas = opciones.filter(
    (op) => conteo[op.ficha[0]] >= 2 && conteo[op.ficha[1]] >= 2
  );
  const elegida = maxByPips(respaldadas.length > 0 ? respaldadas : opciones);
  return [elegida, `Salida Mata-Doble con ${formatTile(elegida.fichaId)} (mano sin dobles)`];
}

export function elegirJugadaTigre(handMask, jugador, extremoIzq, extremoDer, historial, opciones) {
  if (opciones.length === 1) {
    const unica = opciones[0];
    return [unica, `Jugada única forzada ${formatTile(unica.fichaId)}`];
  }

  const infoMano = analizarManoIndividual(handMask, extremoIzq === -1);
  if (extremoIzq === -1) {
    return elegirSalidaTigre(handMask, infoMano, opciones);
  }

  const lectura = reconstruirLecturaMesa(historial);
  const pareja = (jugador + 2) & 3;
  const rivalDer = (jugador + 1) & 3;
  const rivalIzq = (jugador + 3) & 3;

  const pintasPareja = new Set(lectura.pintasIniciadas[pareja]);
  const pintasRivales = new Set([
    ...lectura.pintasIniciadas[rivalDer],
    ...lectura.pintasIniciadas[rivalIzq],
  ]);
  const pintasRivalIzq = new Set(lectura.pintasIniciadas[rivalIzq]);
  const doblesMios = new Set(infoMano.dobles);
  const conteoMio = infoMano.conteoPintas;

  let mejorOp = opciones[0];
  let mejorScore = -10000;
  let mejorEnunciado = "Jugada de desarrollo";

  for (const op of opciones) {
    const tid = op.fichaId;
    const [a, b] = TILES[tid];
    const esDoble = a === b;
    const puntaTapada = op.extremoJugado;
    const puntaNueva = op.lado === "izquierda" ? op.nuevoIzq : op.nuevoDer;
    const otraPuntaMesa = op.lado === "izquierda" ? op.nuevoDer : op.nuevoIzq;
    const esCuadro = op.nuevoIzq === op.nuevoDer;
    const handPost = handMask ^ (1 << tid);

    if (handPost === 0) {
      return [op, `¡Dominada directa con ${formatTile(tid)}!`];
    }

    let score = 0;
    const etiquetas = [];

    // 1. Tranca por cifra-base
    if (esTrancaAlJugar(tid, op.nuevoIzq, op.nuevoDer, lectura.jugadasMask)) {
      const { esSegura, totalEst, media } = evaluarTrancaCifraBase(
        handPost,
        pareja,
        tid,
        lectura,
        historial
      );
      if (esSegura) {
        score += 180;
        etiquetas.push([180, `Tranca segura por cifra-base (~${totalEst} ≤ ${media} pts)`]);
      } else {
        score -= 160;
        etiquetas.push([-160, "Evitar tranca insegura según cifra-base"]);
      }
    }

    // 2. Acostar doble (Norma 4)
    if (esDoble) {
      score += 62 + a * 3;
      etiquetas.push([70, `Acostar doble ${formatTile(tid)} para transformar juego (Norma 4)`]);
    }

    // 3. Evitar cuadrar con 4 y doble en pinta grande rival izq
    if (
      esCuadro &&
      !esDoble &&
      puntaNueva >= 3 &&
      pintasRivalIzq.has(puntaNueva) &&
      doblesMios.has(puntaNueva) &&
      conteoMio[puntaNueva] >= 4
    ) {
      score -= 55;
      etiquetas.push([-55, "Diferir cuadro con 4 y doble para no confundir pareja"]);
    }

    // 4. Cuadro Mata-Doble
    if (
      esCuadro &&
      !esDoble &&
      puntaNueva >= 3 &&
      pintasRivalIzq.has(puntaNueva) &&
      !lectura.doblesJugados.has(puntaNueva) &&
      !doblesMios.has(puntaNueva) &&
      conteoMio[puntaNueva] === 2
    ) {
      score += 58;
      etiquetas.push([58, `Cuadro Mata-Doble a ${puntaNueva} contra el rival izquierdo`]);
    }

    // 5. Reproducir juego de la pareja (Norma 5)
    if (!esDoble && pintasPareja.has(puntaNueva)) {
      score += 52;
      etiquetas.push([52, `Reproducir juego al ${puntaNueva} iniciado por la pareja (Norma 5)`]);
    }

    // 6. No repetir pinta del contrario (Norma 6)
    if (!esDoble && pintasRivales.has(puntaNueva) && !pintasPareja.has(puntaNueva)) {
      if (conteoMio[puntaNueva] >= 4 || (doblesMios.has(puntaNueva) && puntaNueva >= 4)) {
        score += 18;
        etiquetas.push([18, `Contraatacar en ${puntaNueva} con mayoría/doble propio`]);
      } else {
        score -= 48;
        etiquetas.push([-48, `Evitar repetir pinta ${puntaNueva} del contrario (Norma 6)`]);
      }
    }

    // 7. Castigar punta rival antes que tapar pareja
    if (extremoIzq !== extremoDer) {
      if (pintasRivales.has(puntaTapada) && !pintasPareja.has(puntaTapada)) {
        score += 24;
        etiquetas.push([24, `Castigar punta ${puntaTapada} del contrario`]);
      } else if (pintasPareja.has(puntaTapada) && !pintasRivales.has(puntaTapada)) {
        score -= 22;
      }
    }

    // 8. Pegar con llave
    if (!esDoble && !esCuadro) {
      const tidLlave = tileIdFromPair(otraPuntaMesa, puntaNueva);
      if (handPost & (1 << tidLlave)) {
        const bonoLlave = puntaNueva <= 3 || conteoMio[puntaNueva] >= 3 ? 36 : 18;
        score += bonoLlave;
        etiquetas.push([
          bonoLlave,
          `Pegar con llave (retiene ${formatTile(tidLlave)} contra cuadro)`,
        ]);
      }
    }

    // 9. Norma 9: cuadrar sobre puntas rivales distintas
    if (
      esCuadro &&
      extremoIzq !== extremoDer &&
      pintasRivales.has(extremoIzq) &&
      pintasRivales.has(extremoDer)
    ) {
      if (lectura.doblesJugados.has(puntaNueva)) {
        score += 28;
        etiquetas.push([28, `Cuadrar al ${puntaNueva} con doble ya jugado (Norma 9)`]);
      } else if (puntaNueva === Math.min(extremoIzq, extremoDer)) {
        score += 20;
        etiquetas.push([20, `Cuadrar a favor de la pinta menor ${puntaNueva} (Norma 9)`]);
      }
    }

    // 10. Norma 10: cuadro rival con doble vivo -> abrir otro doble vivo ajeno
    if (
      extremoIzq === extremoDer &&
      pintasRivales.has(extremoIzq) &&
      !lectura.doblesJugados.has(extremoIzq) &&
      !esDoble &&
      !lectura.doblesJugados.has(puntaNueva) &&
      !doblesMios.has(puntaNueva)
    ) {
      score += 30 + puntaNueva * 1.5;
      etiquetas.push([32, `Castigar cuadro rival iniciando doble vivo al ${puntaNueva} (Norma 10)`]);
    }

    // 11. Norma 2: no iniciar pintas grandes sin doble ni mayoría
    if (
      !esDoble &&
      puntaNueva >= 3 &&
      !pintasPareja.has(puntaNueva) &&
      !lectura.doblesJugados.has(puntaNueva) &&
      !doblesMios.has(puntaNueva) &&
      conteoMio[puntaNueva] < 4
    ) {
      score -= 20;
    }

    // 12. Norma 1 y 7: anunciar doble propio o mayoría
    if (!esDoble && doblesMios.has(puntaNueva)) {
      score += 34 + puntaNueva * 2;
      etiquetas.push([38, `Iniciar pinta ${puntaNueva} para dar entrada a doble propio (Norma 1)`]);
    } else if (!esDoble && conteoMio[puntaNueva] >= 4) {
      const bonoMay = 30 + (!lectura.doblesJugados.has(puntaNueva) ? 8 : 0);
      score += bonoMay;
      etiquetas.push([bonoMay, `Desarrollar mayoría propia al ${puntaNueva} (Norma 7)`]);
    }

    // 13. Pegar con falla
    if (conteoMio[puntaTapada] === 1 && !esDoble) {
      const salidorMano = lectura.primerSalidor;
      const pintaRef = lectura.pintaSalidaMax;
      if (salidorMano === rivalDer && puntaNueva > pintaRef) {
        score += 16;
        etiquetas.push([16, `Pegar con falla iniciando pinta mayor (${puntaNueva})`]);
      } else if ((salidorMano === pareja || salidorMano === rivalIzq) && puntaNueva < pintaRef) {
        score += 16;
        etiquetas.push([16, `Pegar con falla iniciando pinta menor (${puntaNueva})`]);
      } else {
        etiquetas.push([8, `Pegar con falla quedando fallo al ${puntaTapada}`]);
      }
    }

    // 14. Forzar paso conocido al rival derecho
    if (lectura.fallasConocidas[rivalDer].has(puntaNueva)) {
      score += 22;
      etiquetas.push([22, `Forzar paso al rival derecho fallo en ${puntaNueva}`]);
    }

    score += TILE_PIPS[tid] * 0.6;

    if (score > mejorScore) {
      mejorScore = score;
      mejorOp = op;
      etiquetas.sort((x, y) => y[0] - x[0]);
      const pos = etiquetas.find((e) => e[0] > 0);
      mejorEnunciado = pos ? pos[1] : `Jugar ${formatTile(tid)} cuidando estructura`;
    }
  }

  return [mejorOp, mejorEnunciado];
}

// ======================================================================
// 4. Explicador Táctico ("Coach Tigre")
// ======================================================================

export function describirManiobraHumana(
  handAntes,
  jugador,
  jugadaElegida,
  extremoIzqAntes,
  extremoDerAntes,
  historialAntes,
  opcionesDisponibles
) {
  const [opTigre, razonTigre] = elegirJugadaTigre(
    handAntes,
    jugador,
    extremoIzqAntes,
    extremoDerAntes,
    historialAntes,
    opcionesDisponibles
  );

  const tid = jugadaElegida.fichaId;
  const [a, b] = TILES[tid];
  const esDoble = a === b;

  if (opcionesDisponibles.length <= 1) {
    return {
      maniobraHumana: "Tiro único obligado",
      jugadaTigre: formatTile(opTigre.fichaId),
      consejoTigre: razonTigre,
    };
  }

  if (extremoIzqAntes === -1) {
    let maniobra;
    if (tid === opTigre.fichaId) {
      maniobra = razonTigre;
    } else if (esDoble) {
      maniobra = `Salida por doble ${formatTile(tid)}`;
    } else {
      const info = analizarManoIndividual(handAntes, true);
      maniobra =
        info.dobles.length === 0
          ? `Salida Mata-Doble con ${formatTile(tid)}`
          : `Salida mixta con ${formatTile(tid)} reteniendo doble(s)`;
    }
    return {
      maniobraHumana: maniobra,
      jugadaTigre: formatTile(opTigre.fichaId),
      consejoTigre: razonTigre,
    };
  }

  const lectura = reconstruirLecturaMesa(historialAntes);
  const info = analizarManoIndividual(handAntes);
  const conteo = info.conteoPintas;
  const pareja = (jugador + 2) & 3;
  const rivalDer = (jugador + 1) & 3;
  const rivalIzq = (jugador + 3) & 3;
  const pintasPareja = new Set(lectura.pintasIniciadas[pareja]);
  const pintasRivales = new Set([
    ...lectura.pintasIniciadas[rivalDer],
    ...lectura.pintasIniciadas[rivalIzq],
  ]);

  const puntaTapada = jugadaElegida.extremoJugado;
  const puntaNueva =
    jugadaElegida.lado === "izquierda" ? jugadaElegida.nuevoIzq : jugadaElegida.nuevoDer;
  const otraPunta =
    jugadaElegida.lado === "izquierda" ? jugadaElegida.nuevoDer : jugadaElegida.nuevoIzq;
  const esCuadro = jugadaElegida.nuevoIzq === jugadaElegida.nuevoDer;
  const handPost = handAntes ^ (1 << tid);

  const rasgos = [];

  if (handPost === 0) {
    rasgos.push("Dominada directa");
  } else if (esTrancaAlJugar(tid, jugadaElegida.nuevoIzq, jugadaElegida.nuevoDer, lectura.jugadasMask)) {
    const { esSegura } = evaluarTrancaCifraBase(handPost, pareja, tid, lectura, historialAntes);
    rasgos.push(esSegura ? "Tranca segura (cifra-base)" : "¡Alerta!: Tranca riesgosa según cifra-base");
  }

  if (esDoble) {
    rasgos.push(`Acostada de doble ${formatTile(tid)} (Norma 4)`);
  } else {
    const tidLlave = tileIdFromPair(otraPunta, puntaNueva);
    if (!esCuadro && (handPost & (1 << tidLlave))) {
      rasgos.push(`Pegar con llave (guardas ${formatTile(tidLlave)})`);
    }
    if (conteo[puntaTapada] === 1) {
      rasgos.push(`Pegar con falla (quedas fallo al ${puntaTapada})`);
    }
    if (esCuadro) {
      if (
        puntaNueva >= 3 &&
        lectura.pintasIniciadas[rivalIzq].includes(puntaNueva) &&
        !lectura.doblesJugados.has(puntaNueva) &&
        !info.dobles.includes(puntaNueva) &&
        conteo[puntaNueva] === 2
      ) {
        rasgos.push(`Cuadro Mata-Doble al ${puntaNueva}`);
      } else {
        rasgos.push(`Cuadro a ${puntaNueva}s`);
      }
    }
    if (pintasPareja.has(puntaNueva)) {
      rasgos.push(`Reproduces juego de tu pareja al ${puntaNueva} (Norma 5)`);
    } else if (
      pintasRivales.has(puntaNueva) &&
      conteo[puntaNueva] < 4 &&
      !info.dobles.includes(puntaNueva)
    ) {
      rasgos.push(`¡Ojo Norma 6!: repites pinta ${puntaNueva} del rival`);
    }
  }

  const maniobraStr = rasgos.length > 0 ? rasgos.slice(0, 2).join(" · ") : `Desarrollo por ${jugadaElegida.lado}`;
  return {
    maniobraHumana: maniobraStr,
    jugadaTigre: `${formatTile(opTigre.fichaId)} (${opTigre.lado})`,
    consejoTigre: razonTigre,
  };
}

// ======================================================================
// 5. Catálogo de Manos Históricas del Libro para el Laboratorio
// ======================================================================

export const MANOS_DEL_LIBRO = [
  {
    id: "norma_7_torneo",
    titulo: "1) Norma 7: Cuadrar al doble vivo",
    pagina: "Págs. 300–304",
    descripcion:
      "Torneo real: J0 tiene 3 dobles y falla al 6; J2 lleva 4 blancos con [0|0]. Cuadrar a blancos rinde 83 tantos vs 44 a doses.",
    hands: [
      crearMascara([[2, 2], [2, 4], [2, 5], [0, 2], [1, 5], [1, 1], [3, 3]]),
      crearMascara([[2, 6], [6, 6], [1, 6], [1, 2], [4, 4], [3, 5], [0, 3]]),
      crearMascara([[0, 6], [0, 5], [0, 1], [0, 0], [2, 3], [1, 3], [1, 4]]),
      crearMascara([[0, 4], [5, 5], [4, 5], [5, 6], [4, 6], [3, 4], [3, 6]]),
    ],
  },
  {
    id: "ciencia_suerte_1",
    titulo: "2) Ciencia vs Suerte I: Salida Mata-Doble [3|6]",
    pagina: "Págs. 193–203",
    descripcion:
      "J0 levanta Juego Bueno (0 dobles). Salir con [3|6] persigue ambos dobles rivales; salir con [3|4] sólo persigue uno porque [4|4] está en garantía.",
    hands: [
      crearMascara([[0, 1], [1, 5], [1, 4], [2, 4], [3, 4], [4, 6], [3, 6]]),
      crearMascara([[0, 3], [0, 4], [0, 5], [3, 5], [5, 6], [6, 6], [2, 2]]),
      crearMascara([[1, 3], [1, 6], [1, 2], [0, 2], [2, 3], [2, 5], [2, 6]]),
      crearMascara([[4, 4], [4, 5], [5, 5], [0, 0], [0, 6], [1, 1], [3, 3]]),
    ],
  },
  {
    id: "ciencia_suerte_2",
    titulo: "3) Ciencia vs Suerte II: Mano de 59 tantos",
    pagina: "Págs. 205–211",
    descripcion:
      "J0 sale con Juego Bueno (4 blancos con [0|0] y 0 fallas) mientras J3 sufre un Juego Malo con los 3 dobles grandes ([4|4], [5|5], [6|6]) y falla al blanco.",
    hands: [
      crearMascara([[3, 5], [0, 3], [0, 0], [0, 4], [0, 2], [2, 6], [1, 2]]),
      crearMascara([[3, 6], [3, 4], [4, 5], [0, 5], [0, 6], [0, 1], [2, 2]]),
      crearMascara([[4, 6], [1, 6], [1, 1], [1, 4], [2, 4], [2, 5], [3, 3]]),
      crearMascara([[4, 4], [6, 6], [5, 6], [5, 5], [1, 5], [1, 3], [2, 3]]),
    ],
  },
  {
    id: "ciencia_suerte_3",
    titulo: "4) Ciencia vs Suerte III: Sacrificio con 4 dobles",
    pagina: "Págs. 213–221",
    descripcion:
      "Inter-Clubes: J0 abre con [5|5] sin fallas; J3 levanta 4 dobles y debe jugar al sacrificio evitando la tranca rival hasta voltear el cierre 10 x 8.",
    hands: [
      crearMascara([[5, 5], [2, 5], [1, 2], [4, 6], [0, 6], [0, 3], [3, 4]]),
      crearMascara([[3, 6], [5, 6], [4, 5], [1, 4], [2, 4], [0, 4], [0, 0]]),
      crearMascara([[6, 6], [2, 6], [2, 3], [0, 2], [0, 1], [1, 3], [1, 5]]),
      crearMascara([[3, 3], [3, 5], [0, 5], [2, 2], [1, 1], [1, 6], [4, 4]]),
    ],
  },
  {
    id: "ciencia_suerte_4",
    titulo: "5) Ciencia vs Suerte IV: Violín de 5 unos + [2|2] en pelo",
    pagina: "Págs. 223–231",
    descripcion:
      "Caso 8 clásico: J0 tiene violín de 5 unos sin [1|1] acompañado de [2|2] en pelo; sale por [2|2] transformando su mano en Juego Bueno sin fallas.",
    hands: [
      crearMascara([[2, 2], [0, 1], [1, 3], [1, 4], [1, 5], [1, 6], [4, 5]]),
      crearMascara([[0, 3], [2, 3], [3, 3], [3, 5], [5, 5], [6, 6], [2, 6]]),
      crearMascara([[1, 2], [1, 1], [0, 2], [2, 5], [0, 4], [4, 4], [3, 4]]),
      crearMascara([[0, 0], [0, 5], [0, 6], [3, 6], [4, 6], [5, 6], [2, 4]]),
    ],
  },
];
