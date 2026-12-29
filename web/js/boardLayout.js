import { TILES } from "./tiles.js";

export const BOARD_LONG = 76;
export const BOARD_SHORT = 42;
export const BOARD_GAP = 5;

/**
 * Calcula el ángulo CSS (sentido horario) para el sprite horizontal base [a|b] (a izquierda, b derecha).
 * - Horizontal (puntaIzq, puntaDer): (a,b) -> 0deg, (b,a) -> 180deg
 * - Vertical   (puntaArr, puntaAba): (a,b) -> 90deg, (b,a) -> -90deg
 */
export function calcularAnguloCss(fichaId, esHorizontal, puntaPrimera, puntaSegunda) {
  const [a, b] = TILES[fichaId];
  if (esHorizontal) {
    return puntaPrimera === a && puntaSegunda === b ? 0 : 180;
  }
  return puntaPrimera === a && puntaSegunda === b ? 90 : -90;
}

function makeRect(x, y, w, h) {
  return {
    x,
    y,
    w,
    h,
    left: x,
    top: y,
    right: x + w,
    bottom: y + h,
    cx: x + w / 2,
    cy: y + h / 2,
  };
}

function avanzarBrazo(estado, fichaId, jugador, inPip, outPip, tipoBrazo, leftLim, rightLim, indiceEvento = 0) {
  const L = BOARD_LONG;
  const S = BOARD_SHORT;
  const G = BOARD_GAP;
  const esDoble = inPip === outPip;
  const prev = estado.rectPrev;
  const dirActual = estado.direccion;

  // 1. Cerrar giro en U tras ficha vertical de esquina
  if (estado.pendienteSalidaEsquina) {
    let nuevaDir;
    if (estado.girosRealizados % 2 === 1 && tipoBrazo === "DER") nuevaDir = "LEFT";
    else if (estado.girosRealizados % 2 === 1 && tipoBrazo === "IZQ") nuevaDir = "RIGHT";
    else nuevaDir = tipoBrazo === "DER" ? "RIGHT" : "LEFT";

    let rect;
    let ang;
    if (dirActual === "DOWN") {
      if (nuevaDir === "LEFT") {
        rect = makeRect(prev.right - L, prev.bottom + G, L, S);
        ang = calcularAnguloCss(fichaId, true, outPip, inPip);
      } else {
        rect = makeRect(prev.left, prev.bottom + G, L, S);
        ang = calcularAnguloCss(fichaId, true, inPip, outPip);
      }
    } else {
      // UP
      if (nuevaDir === "RIGHT") {
        rect = makeRect(prev.left, prev.top - G - S, L, S);
        ang = calcularAnguloCss(fichaId, true, inPip, outPip);
      } else {
        rect = makeRect(prev.right - L, prev.top - G - S, L, S);
        ang = calcularAnguloCss(fichaId, true, outPip, inPip);
      }
    }

    const nuevoEstado = {
      rectPrev: rect,
      direccion: nuevaDir,
      laneY: rect.cy,
      girosRealizados: estado.girosRealizados,
      pendienteSalidaEsquina: false,
    };
    return [
      { fichaId, jugador, rect, angulo: ang, esHorizontal: true, orientacion: [inPip, outPip], indiceEvento },
      nuevoEstado,
    ];
  }

  // 2. Iniciar giro vertical al llegar al borde lateral
  const necesitaGiro =
    (dirActual === "RIGHT" && prev.right + G + L > rightLim) ||
    (dirActual === "LEFT" && prev.left - G - L < leftLim);

  if (necesitaGiro) {
    const dirVertical = tipoBrazo === "DER" ? "DOWN" : "UP";
    let rect;
    let ang;
    if (dirVertical === "DOWN") {
      const xCol = dirActual === "RIGHT" ? prev.right - S : prev.left;
      rect = makeRect(xCol, prev.bottom + G, S, L);
      ang = calcularAnguloCss(fichaId, false, inPip, outPip);
    } else {
      const xCol = dirActual === "LEFT" ? prev.left : prev.right - S;
      rect = makeRect(xCol, prev.top - G - L, S, L);
      ang = calcularAnguloCss(fichaId, false, outPip, inPip);
    }

    const nuevoEstado = {
      rectPrev: rect,
      direccion: dirVertical,
      laneY: estado.laneY,
      girosRealizados: estado.girosRealizados + 1,
      pendienteSalidaEsquina: true,
    };
    return [
      { fichaId, jugador, rect, angulo: ang, esHorizontal: false, orientacion: [inPip, outPip], indiceEvento },
      nuevoEstado,
    ];
  }

  // 3. Avance recto horizontal (atravesando dobles si hay margen antes de la curva)
  const margenDobleOk =
    (dirActual === "RIGHT" && prev.right + G + S + L <= rightLim) ||
    (dirActual === "LEFT" && prev.left - G - S - L >= leftLim);
  const usarDobleAtravesado = esDoble && margenDobleOk;

  let rect;
  let ang;
  let esHoriz;
  if (dirActual === "RIGHT") {
    if (usarDobleAtravesado) {
      rect = makeRect(prev.right + G, estado.laneY - L / 2, S, L);
      ang = calcularAnguloCss(fichaId, false, inPip, outPip);
      esHoriz = false;
    } else {
      rect = makeRect(prev.right + G, estado.laneY - S / 2, L, S);
      ang = calcularAnguloCss(fichaId, true, inPip, outPip);
      esHoriz = true;
    }
  } else {
    if (usarDobleAtravesado) {
      rect = makeRect(prev.left - G - S, estado.laneY - L / 2, S, L);
      ang = calcularAnguloCss(fichaId, false, outPip, inPip);
      esHoriz = false;
    } else {
      rect = makeRect(prev.left - G - L, estado.laneY - S / 2, L, S);
      ang = calcularAnguloCss(fichaId, true, outPip, inPip);
      esHoriz = true;
    }
  }

  const nuevoEstado = {
    rectPrev: rect,
    direccion: dirActual,
    laneY: estado.laneY,
    girosRealizados: estado.girosRealizados,
    pendienteSalidaEsquina: false,
  };
  return [
    { fichaId, jugador, rect, angulo: ang, esHorizontal: esHoriz, orientacion: [inPip, outPip], indiceEvento },
    nuevoEstado,
  ];
}

/**
 * Calcula las posiciones de todas las fichas colocadas y las zonas de destino (centro, izquierda, derecha)
 * en coordenadas centradas en (0, 0), adaptando el ancho del serpentín a pantallas verticales u horizontales.
 */
export function calcularLayoutMesa(historial, esVerticalMovil = false) {
  const L = BOARD_LONG;
  const S = BOARD_SHORT;
  const halfSpan = esVerticalMovil ? 195 : 390;
  const leftLim = -halfSpan;
  const rightLim = halfSpan;

  const jugadasColocadas = historial.filter((ev) => !ev.esPaso && ev.fichaId != null);
  const rectCentro = makeRect(-L / 2, -L / 2, L, L);

  if (jugadasColocadas.length === 0) {
    return {
      fichas: [],
      rectCentro,
      rectIzq: null,
      rectDer: null,
      bbox: { minX: -L, minY: -L, maxX: L, maxY: L, width: L * 2, height: L * 2 },
    };
  }

  const apertura = jugadasColocadas[0];
  const tid0 = apertura.fichaId;
  const [a0, b0] = apertura.orientacion;
  let rect0;
  let ang0;
  let esHoriz0;

  if (a0 === b0) {
    rect0 = makeRect(-S / 2, -L / 2, S, L);
    ang0 = calcularAnguloCss(tid0, false, a0, b0);
    esHoriz0 = false;
  } else {
    rect0 = makeRect(-L / 2, -S / 2, L, S);
    ang0 = calcularAnguloCss(tid0, true, a0, b0);
    esHoriz0 = true;
  }

  const fichaCentral = {
    fichaId: tid0,
    jugador: apertura.jugador,
    rect: rect0,
    angulo: ang0,
    esHorizontal: esHoriz0,
    orientacion: [a0, b0],
    indiceEvento: apertura.indiceEvento,
    esCentral: true,
  };

  let estadoIzq = {
    rectPrev: rect0,
    direccion: "LEFT",
    laneY: 0,
    girosRealizados: 0,
    pendienteSalidaEsquina: false,
  };
  let estadoDer = {
    rectPrev: rect0,
    direccion: "RIGHT",
    laneY: 0,
    girosRealizados: 0,
    pendienteSalidaEsquina: false,
  };

  const renderIzq = [];
  const renderDer = [];

  for (let i = 1; i < jugadasColocadas.length; i++) {
    const ev = jugadasColocadas[i];
    const [pIzq, pDer] = ev.orientacion;
    if (ev.lado === "izquierda") {
      const [fr, nextState] = avanzarBrazo(
        estadoIzq,
        ev.fichaId,
        ev.jugador,
        pDer,
        pIzq,
        "IZQ",
        leftLim,
        rightLim,
        ev.indiceEvento
      );
      estadoIzq = nextState;
      renderIzq.push(fr);
    } else {
      const [fr, nextState] = avanzarBrazo(
        estadoDer,
        ev.fichaId,
        ev.jugador,
        pIzq,
        pDer,
        "DER",
        leftLim,
        rightLim,
        ev.indiceEvento
      );
      estadoDer = nextState;
      renderDer.push(fr);
    }
  }

  const [fantasmaIzq] = avanzarBrazo(estadoIzq, 1, 0, 0, 1, "IZQ", leftLim, rightLim);
  const [fantasmaDer] = avanzarBrazo(estadoDer, 1, 0, 0, 1, "DER", leftLim, rightLim);

  const todas = [...renderIzq.reverse(), fichaCentral, ...renderDer];

  // Bounding box incluyendo zonas fantasma para encuadre automático de cámara
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (r) => {
    if (!r) return;
    if (r.left < minX) minX = r.left;
    if (r.top < minY) minY = r.top;
    if (r.right > maxX) maxX = r.right;
    if (r.bottom > maxY) maxY = r.bottom;
  };

  for (const f of todas) expand(f.rect);
  expand(fantasmaIzq.rect);
  expand(fantasmaDer.rect);

  const pad = 26;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;

  return {
    fichas: todas,
    rectCentro,
    rectIzq: fantasmaIzq.rect,
    rectDer: fantasmaDer.rect,
    bbox: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(180, maxX - minX),
      height: Math.max(140, maxY - minY),
    },
  };
}
