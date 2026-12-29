import {
  TILES,
  TILE_PIPS,
  formatTile,
  handPips,
  maskToList,
  popcount,
  shuffleInPlace,
} from "./tiles.js";
import { isMaxPlayer } from "./rules.js";
import { analizarManoIndividual, MANOS_DEL_LIBRO } from "./tigre.js";
import { DominoGame } from "./game.js";
import { calcularLayoutMesa, BOARD_LONG, BOARD_SHORT } from "./boardLayout.js";
import { sfx } from "./audio.js";

// ======================================================================
// Constantes y Estado Global de Interfaz
// ======================================================================

const PLAYER_LABELS = {
  0: "J0 (Tú)",
  1: "J1 (Rival Der.)",
  2: "J2 (Tu Pareja)",
  3: "J3 (Rival Izq.)",
};

const PLAYER_COLORS = {
  0: "#38bdf8",
  1: "#f43f5e",
  2: "#22c55e",
  3: "#f59e0b",
};

const CLASIF_LABELS = {
  OPTIMA: "ÓPTIMA",
  FORZADA: "FORZADA",
  BUENA: "BUENA",
  IMPRECISION: "IMPRECISIÓN",
  ERROR_GRAVE: "ERROR GRAVE",
};

const state = {
  assetBase: "./assets",
  darkTiles: localStorage.getItem("domino_tile_theme") === "dark",
  peekHands: false,
  selectedTileId: null,
  hintMove: null, // { tid, extremo, peso }
  lastPlacedEventIdx: -1,
  lastHumanEval: null,
  handGen: 0,
  openingMovesCache: null, // Array de { tid, extremo, peso } de la salida inicial
  aiBusy: false,
  aiTimer: null,
  passTimers: {},
  currentLayout: null,
  cameraTransform: { tx: 0, ty: 0, scale: 1 },

  // Estado del Laboratorio de 28 fichas
  labHands: [0, 0, 0, 0],
  labActivePlayer: 0,
};

const game = new DominoGame({
  jugadorHumano: 0,
  jugadorNombre: "Jugador",
  modoIa: "tigre",
  metaPuntos: 100,
});

// ======================================================================
// Web Worker del Oráculo Minimax
// ======================================================================

const worker = new Worker(new URL("./solver.worker.js", import.meta.url), {
  type: "module",
});

let nextReqId = 1;
const pendingWorkerReqs = new Map();

worker.onmessage = (e) => {
  const { type, reqId, frac, msg, result, moves, nodesVisited } = e.data;
  const entry = pendingWorkerReqs.get(reqId);
  if (!entry) return;

  if (type === "PROGRESS") {
    if (entry.onProgress) entry.onProgress(frac, msg);
    return;
  }

  pendingWorkerReqs.delete(reqId);
  if (type === "PRECALC_RESULT") {
    entry.resolve(result);
  } else if (type === "EVAL_RESULT") {
    entry.resolve({ moves, nodesVisited });
  } else {
    entry.resolve(true);
  }
};

function callWorker(type, payload = {}, onProgress = null) {
  const reqId = nextReqId++;
  return new Promise((resolve) => {
    pendingWorkerReqs.set(reqId, { resolve, onProgress });
    worker.postMessage({ type, reqId, payload });
  });
}

// ======================================================================
// Resolución automática de carpeta de recursos (local vs GitHub Pages)
// ======================================================================

async function resolveAssetBase() {
  for (const candidate of ["./assets", "../assets"]) {
    try {
      const fullTableroUrl = new URL(`${candidate}/tablero.png`, window.location.href).href;
      const res = await fetch(fullTableroUrl, { method: "HEAD" });
      if (res.ok) {
        state.assetBase = candidate;
        document.documentElement.style.setProperty(
          "--asset-tablero",
          `url("${fullTableroUrl}")`
        );
        return;
      }
    } catch (_) {
      // probar siguiente ruta
    }
  }
}

function tileImgUrl(tid) {
  const folder = state.darkTiles ? "dark" : "light";
  return `${state.assetBase}/tiles/${folder}/${tid + 1}.png`;
}

function preloadSprites() {
  for (const folder of ["light", "dark"]) {
    for (let i = 1; i <= 28; i++) {
      const img = new Image();
      img.src = `${state.assetBase}/tiles/${folder}/${i}.png`;
    }
  }
}

// ======================================================================
// Referencias DOM
// ======================================================================

const $ = (id) => document.getElementById(id);

const els = {
  workspace: document.querySelector(".workspace"),
  scoreUsVal: $("scoreUsVal"),
  scoreThemVal: $("scoreThemVal"),
  scoreUsBar: $("scoreUsBar"),
  scoreThemBar: $("scoreThemBar"),
  handCounter: $("handCounter"),

  btnNewHand: $("btnNewHand"),
  btnIaGlobal: $("btnIaGlobal"),
  iaGlobalLabel: $("iaGlobalLabel"),
  btnAnalysis: $("btnAnalysis"),
  btnLab: $("btnLab"),
  btnPeek: $("btnPeek"),
  btnTheme: $("btnTheme"),
  btnSound: $("btnSound"),
  soundIcon: $("soundIcon"),
  btnToggleDrawer: $("btnToggleDrawer"),
  btnCloseDrawer: $("btnCloseDrawer"),
  tacticalDrawer: $("tacticalDrawer"),
  drawerBackdrop: $("drawerBackdrop"),

  endsText: $("endsText"),
  precalcBanner: $("precalcBanner"),
  precalcText: $("precalcText"),
  precalcBar: $("precalcBar"),

  boardViewport: $("boardViewport"),
  boardCamera: $("boardCamera"),
  boardTilesLayer: $("boardTilesLayer"),
  boardDropsLayer: $("boardDropsLayer"),
  liveTicker: $("liveTicker"),
  turnDot: $("turnDot"),
  tickerText: $("tickerText"),

  humanDock: $("humanDock"),
  humanQualityChip: $("humanQualityChip"),
  ambiguousChoiceBar: $("ambiguousChoiceBar"),
  lblEndLeft: $("lblEndLeft"),
  lblEndRight: $("lblEndRight"),
  btnPlayLeft: $("btnPlayLeft"),
  btnPlayRight: $("btnPlayRight"),
  btnHint: $("btnHint"),
  btnPass: $("btnPass"),
  humanRack: $("humanRack"),
  dragGhost: $("dragGhost"),

  evalBadge: $("evalBadge"),
  evalBody: $("evalBody"),
  tablePointsBadge: $("tablePointsBadge"),
  cifraBaseVal: $("cifraBaseVal"),
  mediaTrancaVal: $("mediaTrancaVal"),
  publicFallasList: $("publicFallasList"),
  historyCount: $("historyCount"),
  historyFeed: $("historyFeed"),

  modalAnalysis: $("modalAnalysis"),
  analysisContent: $("analysisContent"),
  modalLab: $("modalLab"),
  labPresetsGrid: $("labPresetsGrid"),
  labTilesPool: $("labTilesPool"),
  labPlayersBuckets: $("labPlayersBuckets"),
  labStatusMsg: $("labStatusMsg"),
  btnLabLoadCurrent: $("btnLabLoadCurrent"),
  btnLabFillRandom: $("btnLabFillRandom"),
  btnLabClear: $("btnLabClear"),
  btnLabApply: $("btnLabApply"),

  modalEndHand: $("modalEndHand"),
  titleEndHand: $("titleEndHand"),
  subtitleEndHand: $("subtitleEndHand"),
  endHandContent: $("endHandContent"),
  btnEndOpenAnalysis: $("btnEndOpenAnalysis"),
  btnEndResetMatch: $("btnEndResetMatch"),
  btnEndNextHand: $("btnEndNextHand"),
};

// ======================================================================
// Inicio y Ciclo de Mano
// ======================================================================

function iniciarMano({ semilla = null, handsPersonalizadas = null } = {}) {
  clearTimeout(state.aiTimer);
  state.handGen += 1;
  const gen = state.handGen;

  state.selectedTileId = null;
  state.hintMove = null;
  state.lastPlacedEventIdx = -1;
  state.lastHumanEval = null;
  state.openingMovesCache = null;
  state.aiBusy = false;

  closeAllModals();

  if (game.partidoTerminado && !handsPersonalizadas) {
    game.reiniciarPartido();
  }

  game.nuevaPartida({ semilla, hands: handsPersonalizadas });

  setTicker(
    game.esTurnoHumano
      ? "Nueva mano repartida. Tu turno: elige tu ficha de salida."
      : `Nueva mano repartida. Sale ${PLAYER_LABELS[game.turnoActual]}.`,
    PLAYER_COLORS[game.turnoActual]
  );

  resetEvalCard();
  renderAll();

  // Lanzar precálculo de probabilidades y aperturas en el Web Worker
  els.precalcBanner.classList.remove("hidden");
  els.precalcText.textContent = "Oráculo Minimax: analizando salidas...";
  els.precalcBar.style.width = "6%";

  callWorker(
    "PRECALC_HAND",
    {
      hands: [...game.manosIniciales],
      salidor: 0,
      nSimulacionesMc: 160,
    },
    (frac, msg) => {
      if (gen !== state.handGen) return;
      els.precalcText.textContent = msg;
      els.precalcBar.style.width = `${Math.round(frac * 100)}%`;
    }
  ).then((result) => {
    if (gen !== state.handGen || !result) return;
    game.probabilidadesIniciales = result;
    state.openingMovesCache = result.rawOpeningMoves;
    els.precalcBanner.classList.add("hidden");

    // Si el modal de análisis está abierto, refrescarlo en vivo
    if (!els.modalAnalysis.classList.contains("hidden")) {
      renderAnalysisModal();
    }
  });

  if (!game.esTurnoHumano) {
    scheduleNextAiTurn();
  }
}

function setTicker(msg, dotColor = PLAYER_COLORS[0]) {
  els.tickerText.textContent = msg;
  els.turnDot.style.background = dotColor;
  els.turnDot.style.boxShadow = `0 0 10px ${dotColor}`;
}

// ======================================================================
// Ejecución de Jugadas (Humano e IA)
// ======================================================================

function handleHumanTileAction(tid, preferredSide = null) {
  if (!game.enCurso || !game.esTurnoHumano || state.aiBusy) return;

  const candidatas = game.obtenerJugadasLegales(0).filter((j) => j.fichaId === tid);
  if (candidatas.length === 0) return;

  let chosen = null;
  if (preferredSide) {
    chosen = candidatas.find((j) => j.lado === preferredSide);
  } else {
    const extremosDistintos = new Set(candidatas.map((j) => j.extremoJugado));
    if (extremosDistintos.size === 1) {
      chosen = candidatas[0];
    } else {
      // Jugada ambigua: seleccionar ficha y mostrar botones/zonas de ambos extremos
      state.selectedTileId = state.selectedTileId === tid ? null : tid;
      sfx.playSelect();
      renderAll();
      return;
    }
  }

  if (!chosen) return;
  ejecutarJugadaHumana(chosen.fichaId, chosen.lado);
}

function ejecutarJugadaHumana(fichaId, lado) {
  const gen = state.handGen;
  const esApertura = game.extremoIzq === -1;
  const cachedMoves = esApertura ? state.openingMovesCache : null;

  const ev = game.jugarFicha(fichaId, {
    lado,
    pesosMinimax: cachedMoves,
  });

  const [a, b] = TILES[fichaId];
  sfx.playTileClack(a === b);

  state.selectedTileId = null;
  state.hintMove = null;
  state.lastPlacedEventIdx = ev.indiceEvento;

  const detalle = ev.enunciadoTactico ? ` — «${ev.enunciadoTactico}»` : "";
  setTicker(`Jugaste ${formatTile(fichaId)} (${ev.lado})${detalle}`, PLAYER_COLORS[0]);

  if (ev.evaluacion) {
    state.lastHumanEval = ev.evaluacion;
  } else if (ev.snapshotAntes) {
    // Evaluar en segundo plano con el Worker sin bloquear la animación ni a los robots
    const snap = ev.snapshotAntes;
    if (game.obtenerOpcionesUnicas(0).length === 0 && snap.left !== -1) {
      // seguir
    }
    callWorker("EVAL_MOVES", {
      hands: snap.hands,
      left: snap.left,
      right: snap.right,
      turn: snap.turn,
      passes: snap.passes,
    }).then(({ moves }) => {
      if (gen !== state.handGen || !moves || moves.length === 0) return;
      const evalObj = game.construirEvaluacionHumana(snap, moves, ev.explicacionHumana);
      ev.evaluacion = evalObj;
      game.evaluacionesHumano.push(evalObj);
      state.lastHumanEval = evalObj;
      renderEvalCard();
      renderHistory();
      if (game.terminada && !els.modalEndHand.classList.contains("hidden")) {
        renderEndHandModal();
      }
    });
  }

  renderAll();
  checkEndOrAdvance();
}

function ejecutarPasoHumano() {
  if (!game.enCurso || !game.esTurnoHumano || game.tieneJugadaLegal(0)) return;
  const ev = game.pasarTurno();
  sfx.playPassKnock();
  showPassFlash(0);
  setTicker("Pasaste turno (no llevas fichas de esas pintas).", PLAYER_COLORS[0]);
  renderAll();
  checkEndOrAdvance();
}

function scheduleNextAiTurn(delayMs = 560) {
  clearTimeout(state.aiTimer);
  if (!game.enCurso || game.esTurnoHumano) return;
  const gen = state.handGen;
  state.aiTimer = setTimeout(() => ejecutarTurnoIa(gen), delayMs);
}

async function ejecutarTurnoIa(gen) {
  if (gen !== state.handGen || !game.enCurso || game.esTurnoHumano || state.aiBusy) return;
  state.aiBusy = true;

  const p = game.turnoActual;
  const modo = game.obtenerModoIa(p);
  const tagModo = modo === "tigre" ? "Tigre" : "Minimax";
  const opciones = game.obtenerOpcionesUnicas(p);

  try {
    let ev;
    if (opciones.length === 0) {
      ev = game.pasarTurno();
      sfx.playPassKnock();
      showPassFlash(p);
      setTicker(`${PLAYER_LABELS[p]} [${tagModo}] pasa.`, PLAYER_COLORS[p]);
    } else if (opciones.length === 1) {
      const u = opciones[0];
      ev = game.jugarFicha(u.fichaId, { lado: u.lado, enunciadoIa: "Tiro único obligado" });
      const [a, b] = TILES[u.fichaId];
      sfx.playTileClack(a === b);
      state.lastPlacedEventIdx = ev.indiceEvento;
      setTicker(
        `${PLAYER_LABELS[p]} [${tagModo}] jugó ${formatTile(u.fichaId)} (${ev.lado}) — Tiro único`,
        PLAYER_COLORS[p]
      );
    } else if (modo === "tigre") {
      const dec = game.elegirJugadaRobotTigre();
      ev = game.jugarFicha(dec.fichaId, { lado: dec.lado, enunciadoIa: dec.enunciado });
      const [a, b] = TILES[dec.fichaId];
      sfx.playTileClack(a === b);
      state.lastPlacedEventIdx = ev.indiceEvento;
      setTicker(
        `${PLAYER_LABELS[p]} [Tigre] jugó ${formatTile(dec.fichaId)} (${ev.lado}) — «${dec.enunciado}»`,
        PLAYER_COLORS[p]
      );
    } else {
      // Minimax exacto en el Worker
      const [cLeft, cRight] = game.extremosCanonicos;
      setTicker(`${PLAYER_LABELS[p]} [Minimax] calculando variante exacta...`, PLAYER_COLORS[p]);
      const { moves } = await callWorker("EVAL_MOVES", {
        hands: [...game.hands],
        left: cLeft,
        right: cRight,
        turn: p,
        passes: game.pasesConsecutivos,
      });
      if (gen !== state.handGen || !game.enCurso) return;
      const dec = game.elegirJugadaRobotMinimax(moves);
      ev = game.jugarFicha(dec.fichaId, { extremo: dec.extremo, enunciadoIa: dec.enunciado });
      const [a, b] = TILES[dec.fichaId];
      sfx.playTileClack(a === b);
      state.lastPlacedEventIdx = ev.indiceEvento;
      setTicker(
        `${PLAYER_LABELS[p]} [Minimax] jugó ${formatTile(dec.fichaId)} (${ev.lado}) — ${dec.enunciado}`,
        PLAYER_COLORS[p]
      );
    }
  } finally {
    state.aiBusy = false;
  }

  renderAll();
  checkEndOrAdvance();
}

function checkEndOrAdvance() {
  if (game.terminada) {
    const won = (game.puntajeFinal ?? 0) >= 0;
    setTimeout(() => {
      sfx.playHandEnd(won);
      openEndHandModal();
    }, 420);
    return;
  }

  if (!game.esTurnoHumano) {
    scheduleNextAiTurn(560);
  } else if (!game.tieneJugadaLegal(0)) {
    setTicker("No llevas fichas para estos extremos. Pulsa «Pasar Turno».", "#ef4444");
  }
}

function showPassFlash(player) {
  if (player === 0) return;
  const badge = $(`passBadge${player}`);
  if (!badge) return;
  badge.classList.remove("hidden");
  clearTimeout(state.passTimers[player]);
  state.passTimers[player] = setTimeout(() => {
    badge.classList.add("hidden");
  }, 1500);
}

// ======================================================================
// Pista IA (Oráculo Minimax)
// ======================================================================

async function solicitarPistaMinimax() {
  if (!game.enCurso || !game.esTurnoHumano || !game.tieneJugadaLegal(0) || state.aiBusy) return;
  const gen = state.handGen;
  const [cLeft, cRight] = game.extremosCanonicos;

  let moves = cLeft === -1 ? state.openingMovesCache : null;
  if (!moves) {
    setTicker("Consultando jugada óptima al Oráculo Minimax...", "#facc15");
    const res = await callWorker("EVAL_MOVES", {
      hands: [...game.hands],
      left: cLeft,
      right: cRight,
      turn: 0,
      passes: game.pasesConsecutivos,
    });
    if (gen !== state.handGen || !game.esTurnoHumano) return;
    moves = res.moves;
  }

  let best = moves[0];
  for (const m of moves) {
    if (m.peso > best.peso || (m.peso === best.peso && TILE_PIPS[m.tid] > TILE_PIPS[best.tid])) {
      best = m;
    }
  }

  state.hintMove = best;
  state.selectedTileId = best.tid;
  sfx.playSelect();

  const signStr = best.peso >= 0 ? `+${best.peso}` : `${best.peso}`;
  const extTxt = best.extremo === -1 ? "centro" : `extremo ${best.extremo}`;
  setTicker(
    `💡 Pista Minimax: juega ${formatTile(best.tid)} en ${extTxt} (resultado óptimo: ${signStr} pts).`,
    "#facc15"
  );
  renderAll();
}

// ======================================================================
// Renderizado General
// ======================================================================

function renderAll() {
  renderTopbarAndSeats();
  renderBoard();
  renderHumanDock();
  renderEvalCard();
  renderTableReading();
  renderHistory();
}

function renderTopbarAndSeats() {
  // Tantera
  const us = game.puntosPartidoMax;
  const them = game.puntosPartidoMin;
  els.scoreUsVal.textContent = us;
  els.scoreThemVal.textContent = them;
  els.scoreUsBar.style.width = `${Math.min(100, (us / game.metaPuntos) * 100)}%`;
  els.scoreThemBar.style.width = `${Math.min(100, (them / game.metaPuntos) * 100)}%`;
  els.handCounter.textContent = `Mano #${game.manosCompletadas + (game.terminada ? 0 : 1)}`;

  // Etiqueta IA Global
  const modosRobots = new Set([1, 2, 3].map((r) => game.obtenerModoIa(r)));
  els.btnIaGlobal.classList.remove("mode-minimax", "mode-mixta");
  if (modosRobots.size === 1 && modosRobots.has("tigre")) {
    els.iaGlobalLabel.textContent = "IA: Tigre";
    els.btnIaGlobal.querySelector(".btn-icon").textContent = "🐅";
  } else if (modosRobots.size === 1 && modosRobots.has("optima")) {
    els.iaGlobalLabel.textContent = "IA: Minimax";
    els.btnIaGlobal.querySelector(".btn-icon").textContent = "🧠";
    els.btnIaGlobal.classList.add("mode-minimax");
  } else {
    els.iaGlobalLabel.textContent = "IA: Mixta";
    els.btnIaGlobal.querySelector(".btn-icon").textContent = "⚡";
    els.btnIaGlobal.classList.add("mode-mixta");
  }

  els.btnPeek.classList.toggle("active-toggle", state.peekHands);
  els.soundIcon.textContent = sfx.enabled ? "🔊" : "🔇";

  // Extremos abiertos
  if (game.extremoIzq === -1) {
    els.endsText.textContent = "Salida libre";
  } else {
    els.endsText.textContent = `${game.extremoIzq}  |  ${game.extremoDer}`;
  }

  // Asientos J1, J2, J3
  for (const p of [1, 2, 3]) {
    const seatEl = $(`seat${p}`);
    const countEl = $(`countP${p}`);
    const rackEl = $(`rackP${p}`);
    const chipBtn = seatEl.querySelector("[data-toggle-ai]");

    const isTurn = game.enCurso && game.turnoActual === p;
    seatEl.classList.toggle("active-turn", isTurn);

    const ids = maskToList(game.hands[p]);
    countEl.textContent = `${ids.length}`;

    const modoR = game.obtenerModoIa(p);
    chipBtn.textContent = modoR === "tigre" ? "🐅 Tigre" : "🧠 Minimax";
    chipBtn.classList.toggle("chip-minimax", modoR !== "tigre");

    rackEl.innerHTML = "";
    if (state.peekHands || game.terminada) {
      for (const tid of ids) {
        const div = document.createElement("div");
        div.className = "mini-tile-open";
        div.title = formatTile(tid);
        const img = document.createElement("img");
        img.src = tileImgUrl(tid);
        img.alt = formatTile(tid);
        div.appendChild(img);
        rackEl.appendChild(div);
      }
    } else {
      for (let i = 0; i < ids.length; i++) {
        const back = document.createElement("div");
        back.className = "mini-tile-back";
        rackEl.appendChild(back);
      }
    }
  }
}

function renderBoard() {
  const vw = els.boardViewport.clientWidth || 800;
  const vh = els.boardViewport.clientHeight || 420;
  const esVerticalMovil = vw < 560 && vh > vw * 0.82;

  const layout = calcularLayoutMesa(game.historial, esVerticalMovil);
  state.currentLayout = layout;

  // 1. Fichas colocadas
  els.boardTilesLayer.innerHTML = "";
  for (const f of layout.fichas) {
    const tileDiv = document.createElement("div");
    tileDiv.className = "board-tile";
    if (f.esCentral) tileDiv.classList.add("tile-central");
    if (f.indiceEvento === state.lastPlacedEventIdx) {
      tileDiv.classList.add("tile-just-placed");
    }
    tileDiv.style.left = `${f.rect.x}px`;
    tileDiv.style.top = `${f.rect.y}px`;
    tileDiv.style.width = `${f.rect.w}px`;
    tileDiv.style.height = `${f.rect.h}px`;
    tileDiv.style.setProperty("--rot", `${f.angulo}deg`);
    tileDiv.title = `${formatTile(f.fichaId)} — ${PLAYER_LABELS[f.jugador]}`;

    const img = document.createElement("img");
    img.className = "tile-sprite";
    img.src = tileImgUrl(f.fichaId);
    img.alt = formatTile(f.fichaId);
    tileDiv.appendChild(img);

    const ownerPip = document.createElement("span");
    ownerPip.className = `tile-owner-pip owner-${f.jugador}`;
    tileDiv.appendChild(ownerPip);

    els.boardTilesLayer.appendChild(tileDiv);
  }

  // 2. Zonas de destino activas (o emblema sutil de salida cuando la mesa está vacía)
  els.boardDropsLayer.innerHTML = "";
  if (layout.fichas.length === 0 && game.esTurnoHumano && state.selectedTileId == null) {
    const promptEl = document.createElement("div");
    promptEl.className = "empty-table-emblem";
    promptEl.innerHTML = `<span>🁣</span><small>Toca o arrastra una ficha para abrir</small>`;
    els.boardDropsLayer.appendChild(promptEl);
  }
  if (game.esTurnoHumano && state.selectedTileId != null) {
    const legales = game
      .obtenerJugadasLegales(0)
      .filter((j) => j.fichaId === state.selectedTileId);

    // Si ambos extremos son iguales, mostrar ambos destinos visuales para que suelte en cualquiera
    for (const j of legales) {
      const targetRect =
        j.lado === "centro"
          ? layout.rectCentro
          : j.lado === "izquierda"
          ? layout.rectIzq
          : layout.rectDer;
      if (!targetRect) continue;

      const dropEl = document.createElement("div");
      dropEl.className = "drop-target";
      dropEl.dataset.dropSide = j.lado;
      dropEl.style.left = `${targetRect.x}px`;
      dropEl.style.top = `${targetRect.y}px`;
      dropEl.style.width = `${targetRect.w}px`;
      dropEl.style.height = `${targetRect.h}px`;

      if (
        state.hintMove &&
        state.hintMove.tid === j.fichaId &&
        state.hintMove.extremo === j.extremoJugado
      ) {
        dropEl.classList.add("drop-hint-optimal");
      }

      dropEl.textContent =
        j.lado === "centro" ? "SALIR" : j.lado === "izquierda" ? `⬅ ${j.extremoJugado}` : `${j.extremoJugado} ➡`;

      dropEl.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ejecutarJugadaHumana(j.fichaId, j.lado);
      });

      els.boardDropsLayer.appendChild(dropEl);
    }
  }

  updateBoardCamera();
}

function updateBoardCamera() {
  const layout = state.currentLayout;
  if (!layout) return;

  const vw = els.boardViewport.clientWidth || 800;
  const vh = (els.boardViewport.clientHeight || 420) - 34; // reservar margen del ticker
  const padX = vw < 600 ? 22 : 48;
  const padY = vw < 600 ? 22 : 38;

  const availW = Math.max(160, vw - padX * 2);
  const availH = Math.max(130, vh - padY * 2);

  const maxScale = vw < 600 ? 1.08 : 1.24;
  const scale = Math.min(maxScale, availW / layout.bbox.width, availH / layout.bbox.height);

  const centerX = (layout.bbox.minX + layout.bbox.maxX) / 2;
  const centerY = (layout.bbox.minY + layout.bbox.maxY) / 2;

  const tx = -centerX * scale;
  const ty = -centerY * scale;

  state.cameraTransform = { tx, ty, scale };
  els.boardCamera.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
}

function renderHumanDock() {
  const isMyTurn = game.esTurnoHumano;
  els.humanDock.classList.toggle("my-turn-glow", isMyTurn);

  // Chip de calidad inicial de tu mano según El Tigre
  const info0 = game.analisisInicial?.individual?.[0];
  if (info0) {
    els.humanQualityChip.textContent = `Juego ${info0.calidad} · ${handPips(game.hands[0])} pts`;
    els.humanQualityChip.className = `quality-chip quality-${info0.calidad}`;
    els.humanQualityChip.title = info0.motivo;
  }

  const legales = isMyTurn ? game.obtenerJugadasLegales(0) : [];
  const playableIds = new Set(legales.map((j) => j.fichaId));
  const mustPass = isMyTurn && playableIds.size === 0;

  els.btnPass.classList.toggle("hidden", !mustPass);
  els.btnHint.disabled = !isMyTurn || mustPass;
  els.btnHint.style.opacity = !isMyTurn || mustPass ? "0.45" : "1";

  // Barra de desambiguación rápida si la ficha seleccionada sirve por ambos extremos distintos
  let showAmbig = false;
  if (isMyTurn && state.selectedTileId != null) {
    const cands = legales.filter((j) => j.fichaId === state.selectedTileId);
    const ends = new Set(cands.map((j) => j.extremoJugado));
    if (ends.size > 1) {
      showAmbig = true;
      els.lblEndLeft.textContent = game.extremoIzq;
      els.lblEndRight.textContent = game.extremoDer;
    }
  }
  els.ambiguousChoiceBar.classList.toggle("hidden", !showAmbig);

  // Renderizar fichas en mano
  const myIds = maskToList(game.hands[0]);
  els.humanRack.innerHTML = "";

  for (const tid of myIds) {
    const canPlay = playableIds.has(tid);
    const card = document.createElement("div");
    card.className = "hand-tile";
    if (isMyTurn) {
      card.classList.add(canPlay ? "playable" : "unplayable");
    }
    if (state.selectedTileId === tid) card.classList.add("selected");
    if (state.hintMove && state.hintMove.tid === tid) card.classList.add("hinted");

    card.dataset.tid = String(tid);
    card.title = formatTile(tid);

    const img = document.createElement("img");
    img.src = tileImgUrl(tid);
    img.alt = formatTile(tid);
    card.appendChild(img);

    if (state.hintMove && state.hintMove.tid === tid) {
      const tag = document.createElement("span");
      tag.className = "hint-weight-tag";
      const w = state.hintMove.peso;
      tag.textContent = w >= 0 ? `+${w}` : `${w}`;
      card.appendChild(tag);
    }

    attachTilePointerHandlers(card, tid, canPlay);
    els.humanRack.appendChild(card);
  }
}

// ======================================================================
// Drag & Drop Unificado (Mouse + Pantalla Táctil) y Clic Directo
// ======================================================================

function attachTilePointerHandlers(cardEl, tid, canPlay) {
  let startX = 0;
  let startY = 0;
  let dragging = false;
  let activePointerId = null;

  cardEl.addEventListener("pointerdown", (e) => {
    if (!game.esTurnoHumano || !canPlay || state.aiBusy) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;

    activePointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    dragging = false;
    cardEl.setPointerCapture(e.pointerId);
  });

  cardEl.addEventListener("pointermove", (e) => {
    if (activePointerId !== e.pointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!dragging && Math.hypot(dx, dy) > 11) {
      dragging = true;
      state.selectedTileId = tid;
      cardEl.classList.add("dragging-source");
      renderBoard(); // Mostrar zonas de destino en la mesa

      els.dragGhost.innerHTML = `<img src="${tileImgUrl(tid)}" alt="" />`;
      els.dragGhost.classList.remove("hidden");
    }

    if (dragging) {
      els.dragGhost.style.left = `${e.clientX}px`;
      els.dragGhost.style.top = `${e.clientY}px`;
      highlightClosestDropZone(e.clientX, e.clientY);
    }
  });

  const finishPointer = (e, cancelled = false) => {
    if (activePointerId !== e.pointerId) return;
    activePointerId = null;
    cardEl.classList.remove("dragging-source");
    els.dragGhost.classList.add("hidden");

    if (cancelled) {
      clearDropHighlights();
      return;
    }

    if (dragging) {
      const targetSide = findHoveredDropSide(e.clientX, e.clientY);
      clearDropHighlights();
      if (targetSide) {
        ejecutarJugadaHumana(tid, targetSide);
      } else {
        // Queda seleccionada para tocar el extremo deseado
        renderAll();
      }
    } else {
      handleHumanTileAction(tid);
    }
  };

  cardEl.addEventListener("pointerup", (e) => finishPointer(e, false));
  cardEl.addEventListener("pointercancel", (e) => finishPointer(e, true));
}

function findHoveredDropSide(clientX, clientY) {
  const targets = els.boardDropsLayer.querySelectorAll(".drop-target");
  let bestSide = null;
  let bestDist = 92; // Radio magnético cómodo en móvil y escritorio

  targets.forEach((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const dist = Math.hypot(clientX - cx, clientY - cy);
    if (dist < bestDist) {
      bestDist = dist;
      bestSide = el.dataset.dropSide;
    }
  });
  return bestSide;
}

function highlightClosestDropZone(clientX, clientY) {
  const side = findHoveredDropSide(clientX, clientY);
  els.boardDropsLayer.querySelectorAll(".drop-target").forEach((el) => {
    el.classList.toggle("drop-hover", el.dataset.dropSide === side);
  });
}

function clearDropHighlights() {
  els.boardDropsLayer.querySelectorAll(".drop-target").forEach((el) => {
    el.classList.remove("drop-hover");
  });
}

// ======================================================================
// Panel Lateral: Coach Táctico, Lectura Pública e Historial
// ======================================================================

function resetEvalCard() {
  els.evalBadge.className = "eval-badge eval-neutral";
  els.evalBadge.textContent = "Esperando tiro";
  els.evalBody.innerHTML = `
    <p class="muted-note">
      Realiza una jugada para recibir la calificación exacta del <strong>Oráculo Minimax</strong> y la lectura táctica de la <strong>Escuela del Tigre de Carayaca</strong>.
    </p>
  `;
}

function renderEvalCard() {
  const ev = state.lastHumanEval;
  if (!ev) return;

  els.evalBadge.className = `eval-badge eval-${ev.clasificacion}`;
  els.evalBadge.textContent = CLASIF_LABELS[ev.clasificacion] || ev.clasificacion;

  const fmtW = (v) => (v >= 0 ? `+${v}` : `${v}`);
  const optExt = ev.extremoOptimo === -1 ? "centro" : `punta ${ev.extremoOptimo}`;

  els.evalBody.innerHTML = `
    <div>
      <strong>Tu jugada:</strong> ${formatTile(ev.fichaHumana)} → <strong>${fmtW(ev.pesoHumano)} pts</strong>
      ${ev.delta > 0 ? `<span style="color:#f87171"> (perdiste ${ev.delta} pts)</span>` : `<span style="color:#4ade80"> (¡exacta!)</span>`}
    </div>
    <div class="eval-metrics-row">
      <span>Óptima Minimax: <strong>${formatTile(ev.fichaOptima)}</strong> (${optExt})</span>
      <span><strong>${fmtW(ev.pesoOptimo)} pts</strong></span>
    </div>
    <div class="coach-box">
      <div><strong>Tu maniobra:</strong> ${ev.maniobraHumana}</div>
      <div style="margin-top:3px;color:#fde68a"><strong>🐅 El Tigre jugaría:</strong> ${ev.jugadaTigre} — <em>${ev.consejoTigre}</em></div>
    </div>
  `;
}

function renderTableReading() {
  let ptsMesa = 0;
  const fallas = { 0: new Set(), 1: new Set(), 2: new Set(), 3: new Set() };
  let prevIzq = -1;
  let prevDer = -1;

  for (const ev of game.historial) {
    if (ev.esPaso) {
      if (prevIzq !== -1) fallas[ev.jugador].add(prevIzq);
      if (prevDer !== -1) fallas[ev.jugador].add(prevDer);
    } else {
      ptsMesa += TILE_PIPS[ev.fichaId];
      prevIzq = ev.extremoIzq;
      prevDer = ev.extremoDer;
    }
  }

  const cifraBase = 168 - ptsMesa;
  const media = Math.floor(cifraBase / 2);

  els.tablePointsBadge.textContent = `${ptsMesa} / 168 pts`;
  els.cifraBaseVal.textContent = `${cifraBase} pts`;
  els.mediaTrancaVal.textContent = `≤ ${media} pts`;

  els.publicFallasList.innerHTML = "";
  for (let p = 0; p < 4; p++) {
    const arr = [...fallas[p]].sort((a, b) => a - b);
    const row = document.createElement("div");
    row.className = "falla-row";
    row.innerHTML = `
      <span style="color:${PLAYER_COLORS[p]};font-weight:700">${PLAYER_LABELS[p]}</span>
      <span style="font-family:'JetBrains Mono',monospace;color:${arr.length ? "#fca5a5" : "var(--txt-muted)"}">
        ${arr.length ? `Fallo a: ${arr.join(", ")}` : "Sin fallas cantadas"}
      </span>
    `;
    els.publicFallasList.appendChild(row);
  }
}

function renderHistory() {
  const placedCount = game.historial.filter((e) => !e.esPaso).length;
  els.historyCount.textContent = `${placedCount} fichas`;
  els.historyFeed.innerHTML = "";

  for (let i = game.historial.length - 1; i >= 0; i--) {
    const ev = game.historial[i];
    const item = document.createElement("div");
    item.className = `history-item ${ev.esPaso ? "is-pass" : ""}`;

    const badgeBg = PLAYER_COLORS[ev.jugador];
    const txtCol = ev.jugador === 1 ? "#fff" : "#061019";

    if (ev.esPaso) {
      item.innerHTML = `
        <span class="hist-badge" style="background:${badgeBg};color:${txtCol}">J${ev.jugador}</span>
        <div>
          <strong>PASÓ</strong> con extremos <code>${ev.extremoIzq}|${ev.extremoDer}</code>
        </div>
      `;
    } else {
      const evalChip = ev.evaluacion
        ? `<span class="eval-badge eval-${ev.evaluacion.clasificacion}" style="font-size:9.5px;padding:1px 6px;margin-left:4px">${CLASIF_LABELS[ev.evaluacion.clasificacion]}</span>`
        : "";
      item.innerHTML = `
        <span class="hist-badge" style="background:${badgeBg};color:${txtCol}">#${ev.numeroTurno}</span>
        <div>
          <strong>J${ev.jugador}</strong> jugó <strong>${formatTile(ev.fichaId)}</strong> (${ev.lado}) → <code>${ev.extremoIzq}|${ev.extremoDer}</code>${evalChip}
          ${ev.enunciadoTactico ? `<span class="hist-detail">${ev.enunciadoTactico}</span>` : ""}
        </div>
      `;
    }
    els.historyFeed.appendChild(item);
  }
}

// ======================================================================
// Modal 1: Análisis Estratégico Inicial (Tigre + Minimax + Monte Carlo)
// ======================================================================

function openAnalysisModal() {
  renderAnalysisModal();
  els.modalAnalysis.classList.remove("hidden");
}

function renderProbBar(pctWin, pctTie, pctLoss) {
  return `
    <div class="prob-bar-track">
      <div class="prob-seg-win" style="width:${pctWin}%"></div>
      <div class="prob-seg-tie" style="width:${pctTie}%"></div>
      <div class="prob-seg-loss" style="width:${pctLoss}%"></div>
    </div>
  `;
}

function renderAnalysisModal() {
  const an = game.analisisInicial;
  const prob = game.probabilidadesIniciales;
  if (!an) return;

  // 1. Diagnóstico individual J0..J3
  let indivHtml = `<div class="diag-cards-grid">`;
  for (let p = 0; p < 4; p++) {
    const info = an.individual[p];
    const doblesTxt =
      info.dobles.length === 0
        ? "Ninguno"
        : info.dobles
            .map((d) => `[${d}|${d}]${info.doblesEnPelo.includes(d) ? " (pelo)" : ""}`)
            .join(" ");
    const fallasTxt = info.fallas.length === 0 ? "0 fallas" : info.fallas.join(", ");
    const mayTxt = info.mayorias.length === 0 ? "—" : info.mayorias.map((m) => `${m} (${info.conteoPintas[m]})`).join(", ");

    indivHtml += `
      <div class="diag-card" style="border-top:3px solid ${PLAYER_COLORS[p]}">
        <div class="diag-card-top">
          <strong style="color:${PLAYER_COLORS[p]}">${PLAYER_LABELS[p]}</strong>
          <span class="quality-chip quality-${info.calidad}">${info.calidad}</span>
        </div>
        <div><strong>Puntos:</strong> ${info.puntosTotales} pts · <strong>Fallas:</strong> ${fallasTxt}</div>
        <div><strong>Dobles:</strong> ${doblesTxt}</div>
        <div><strong>Mayorías (≥4):</strong> ${mayTxt}</div>
        <div style="color:var(--txt-secondary);font-size:11px;margin-top:2px"><em>${info.motivo}</em></div>
      </div>
    `;
  }
  indivHtml += `</div>`;

  // 2. Diagnóstico conjunto de parejas
  const pMax = an.parejas.MAX;
  const pMin = an.parejas.MIN;
  const pairCard = (pair, color) => {
    const fc = pair.fallasConjuntas.length === 0 ? "Ninguna" : pair.fallasConjuntas.join(", ");
    const dom =
      pair.pintasDominadas.length === 0
        ? "Ninguna"
        : pair.pintasDominadas.map(([pt, c]) => `${pt} (${c}/7)`).join(", ");
    return `
      <div class="diag-card" style="border-left:4px solid ${color}">
        <div class="diag-card-top">
          <strong>${pair.nombre}</strong>
          <span class="quality-chip quality-${pair.calidad}">${pair.calidad}</span>
        </div>
        <div><strong>Fuerza combinada:</strong> ${pair.puntosTotales} / 168 pts · <strong>${pair.dobles.length} dobles</strong></div>
        <div><strong>Falla conjunta (peligro):</strong> ${fc} · <strong>Dominio (≥5/7):</strong> ${dom}</div>
      </div>
    `;
  };

  // 3. Probabilidades y tabla de las 7 salidas
  let probHtml = "";
  if (!prob) {
    probHtml = `
      <div class="diag-card">
        <strong>⏳ Calculando árbol exacto Minimax y simulaciones Monte Carlo en segundo plano...</strong>
        <p class="muted-note">Los resultados aparecerán automáticamente aquí en un instante.</p>
      </div>
    `;
  } else {
    const mm = prob.minimax;
    const tg = prob.tigreMesa;
    const mc = prob.tigreMontecarlo;
    const fmt = (v) => (v >= 0 ? `+${v}` : `${v}`);

    const rowsHtml = prob.comparativaSalidas
      .map(
        (r) => `
        <tr>
          <td>
            <strong>${r.fichaTxt}</strong>
            ${r.esOptimaMinimax ? `<span class="eval-badge eval-OPTIMA" style="margin-left:6px;font-size:10px">★ Óptima Minimax</span>` : ""}
            ${r.esSalidaTigre ? `<span class="ai-chip" style="margin-left:6px">🐅 Salida Tigre</span>` : ""}
          </td>
          <td style="font-family:'JetBrains Mono',monospace;color:${r.pesoMinimax >= 0 ? "#4ade80" : "#f87171"}">
            <strong>${fmt(r.pesoMinimax)} pts</strong>
          </td>
          <td style="font-family:'JetBrains Mono',monospace;color:${r.pesoTigre >= 0 ? "#4ade80" : "#f87171"}">
            ${fmt(r.pesoTigre)} pts
          </td>
        </tr>
      `
      )
      .join("");

    probHtml = `
      <div class="diag-cards-grid">
        <div class="diag-card">
          <div class="diag-card-top">
            <strong>🧠 Oráculo Minimax (Cartas Vistas)</strong>
            <strong style="color:${mm.mejorPeso >= 0 ? "#4ade80" : "#f87171"}">${mm.veredicto}</strong>
          </div>
          ${renderProbBar(mm.pctGanarSalidas, mm.pctEmpateSalidas, mm.pctPerderSalidas)}
          <div>Salidas ganadoras: <strong>${mm.salidasGanadoras}/${mm.totalSalidas}</strong> (${mm.pctGanarSalidas}%)</div>
          <div>Mejor salida: <strong>${mm.mejorFichaTxt} (${fmt(mm.mejorPeso)} pts)</strong> · Peor: ${mm.peorFichaTxt} (${fmt(mm.peorPeso)})</div>
        </div>

        <div class="diag-card">
          <div class="diag-card-top">
            <strong>🐅 Escuela del Tigre (En esta mesa)</strong>
            <strong style="color:${tg.pesoSalidaElegida >= 0 ? "#4ade80" : "#f87171"}">${tg.veredicto}</strong>
          </div>
          ${renderProbBar(tg.pctGanarSalidas, tg.pctEmpateSalidas, tg.pctPerderSalidas)}
          <div>Salida recomendada: <strong>${tg.salidaFichaTxt}</strong></div>
          <div style="font-size:11px;color:#fde68a"><em>${tg.razonSalida}</em></div>
        </div>

        <div class="diag-card">
          <div class="diag-card-top">
            <strong>🎲 Probabilidad Real (Monte Carlo ${mc.simulaciones}x)</strong>
            <strong>${mc.pctGanar}% Victoria</strong>
          </div>
          ${renderProbBar(mc.pctGanar, mc.pctEmpate, mc.pctPerder)}
          <div>Gana: <strong style="color:#4ade80">${mc.pctGanar}%</strong> · Pierde: <strong style="color:#f87171">${mc.pctPerder}%</strong> · Empate: ${mc.pctEmpate}%</div>
          <div>Valor esperado de tu mano: <strong>${fmt(mc.promedioPts)} pts/mano</strong></div>
        </div>
      </div>

      <div style="margin-top:12px">
        <div class="analysis-section-title">Comparativa Exacta de tus 7 Salidas Posibles</div>
        <div style="overflow-x:auto">
          <table class="openings-table">
            <thead>
              <tr>
                <th>Ficha de Salida</th>
                <th>Resultado Exacto Minimax</th>
                <th>Resultado Simulado Tigre</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  els.analysisContent.innerHTML = `
    <div>
      <div class="analysis-section-title">1. Diagnóstico Individual (Manos Iniciales · Semilla #${game.semilla})</div>
      ${indivHtml}
    </div>
    <div>
      <div class="analysis-section-title">2. Sinergia en Pareja (14 vs 14 Fichas)</div>
      <div class="diag-cards-grid">
        ${pairCard(pMax, PLAYER_COLORS[0])}
        ${pairCard(pMin, PLAYER_COLORS[1])}
      </div>
    </div>
    <div>
      <div class="analysis-section-title">3. Probabilidad de Victoria y Evaluación de Salidas</div>
      ${probHtml}
    </div>
  `;
}

// ======================================================================
// Modal 2: Laboratorio de Manos (28 Fichas + Manos del Libro)
// ======================================================================

function openLabModal() {
  state.labHands = [...game.manosIniciales];
  state.labActivePlayer = 0;
  renderLabPresets();
  renderLabBuilder();
  els.modalLab.classList.remove("hidden");
}

function renderLabPresets() {
  els.labPresetsGrid.innerHTML = "";
  for (const item of MANOS_DEL_LIBRO) {
    const btn = document.createElement("button");
    btn.className = "preset-card";
    btn.innerHTML = `
      <span class="preset-title">${item.titulo}</span>
      <span class="preset-page">${item.pagina}</span>
      <p class="preset-desc">${item.descripcion}</p>
    `;
    btn.addEventListener("click", () => {
      state.labHands = [...item.hands];
      sfx.playSelect();
      renderLabBuilder();
    });
    els.labPresetsGrid.appendChild(btn);
  }
}

function ownerOfTileInLab(tid) {
  const bit = 1 << tid;
  for (let p = 0; p < 4; p++) {
    if (state.labHands[p] & bit) return p;
  }
  return -1;
}

function toggleLabTile(tid) {
  const bit = 1 << tid;
  const currentOwner = ownerOfTileInLab(tid);

  if (currentOwner === state.labActivePlayer) {
    // Quitar de este jugador
    state.labHands[currentOwner] ^= bit;
    sfx.playSelect();
    renderLabBuilder();
    return;
  }

  // Si el jugador activo ya tiene 7 fichas, avanzar automáticamente al siguiente con hueco
  if (popcount(state.labHands[state.labActivePlayer]) >= 7) {
    const nextWithRoom = [0, 1, 2, 3].find((p) => popcount(state.labHands[p]) < 7);
    if (nextWithRoom == null) return;
    state.labActivePlayer = nextWithRoom;
  }

  if (currentOwner !== -1) {
    state.labHands[currentOwner] ^= bit;
  }
  state.labHands[state.labActivePlayer] |= bit;
  sfx.playSelect();
  renderLabBuilder();
}

function renderLabBuilder() {
  // 1. Bóveda de 28 fichas
  els.labTilesPool.innerHTML = "";
  for (let tid = 0; tid < 28; tid++) {
    const owner = ownerOfTileInLab(tid);
    const btn = document.createElement("button");
    btn.className = `lab-tile-btn ${owner !== -1 ? "assigned" : ""}`;
    btn.title = `${formatTile(tid)} ${owner !== -1 ? `→ J${owner}` : "(sin asignar)"}`;

    let tagHtml = "";
    if (owner !== -1) {
      const txtCol = owner === 1 ? "#fff" : "#061019";
      tagHtml = `<span class="lab-owner-tag" style="background:${PLAYER_COLORS[owner]};color:${txtCol}">J${owner}</span>`;
    }

    btn.innerHTML = `<img src="${tileImgUrl(tid)}" alt="${formatTile(tid)}" />${tagHtml}`;
    btn.addEventListener("click", () => toggleLabTile(tid));
    els.labTilesPool.appendChild(btn);
  }

  // 2. Cajones de los 4 jugadores
  els.labPlayersBuckets.innerHTML = "";
  let totalAssigned = 0;

  for (let p = 0; p < 4; p++) {
    const mask = state.labHands[p];
    const ids = maskToList(mask);
    totalAssigned += ids.length;
    const info = analizarManoIndividual(mask, p === 0);

    const bucket = document.createElement("div");
    bucket.className = `lab-bucket ${state.labActivePlayer === p ? "active-bucket" : ""}`;
    bucket.addEventListener("click", () => {
      state.labActivePlayer = p;
      renderLabBuilder();
    });

    const tilesHtml = ids
      .map(
        (tid) => `
        <div class="mini-tile-open" data-remove-tid="${tid}" title="Quitar ${formatTile(tid)}">
          <img src="${tileImgUrl(tid)}" alt="${formatTile(tid)}" />
        </div>
      `
      )
      .join("");

    bucket.innerHTML = `
      <div class="diag-card-top">
        <strong style="color:${PLAYER_COLORS[p]}">${PLAYER_LABELS[p]} (${ids.length}/7)</strong>
        <span class="quality-chip quality-${info.calidad}">${info.calidad}</span>
      </div>
      <div style="font-size:11px;color:var(--txt-secondary)">${info.puntosTotales} pts · ${info.dobles.length} dobles · ${info.fallas.length} fallas</div>
      <div class="lab-bucket-tiles">${tilesHtml}</div>
    `;

    bucket.querySelectorAll("[data-remove-tid]").forEach((el) => {
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const tid = Number(el.dataset.removeTid);
        state.labHands[p] ^= 1 << tid;
        state.labActivePlayer = p;
        sfx.playSelect();
        renderLabBuilder();
      });
    });

    els.labPlayersBuckets.appendChild(bucket);
  }

  const complete = [0, 1, 2, 3].every((p) => popcount(state.labHands[p]) === 7);
  els.btnLabApply.disabled = !complete;
  els.btnLabApply.style.opacity = complete ? "1" : "0.45";
  els.labStatusMsg.textContent = complete
    ? "✅ Reparto completo (28/28 fichas). Listo para jugar."
    : `Asignadas ${totalAssigned}/28 fichas. Selecciona un jugador o usa «Completar azar».`;
}

// ======================================================================
// Modal 3: Fin de Mano y Tantera
// ======================================================================

function openEndHandModal() {
  renderEndHandModal();
  els.modalEndHand.classList.remove("hidden");
}

function renderEndHandModal() {
  const res = game.resumenPartida();
  const pts = res.puntajeEquipoHumano;
  const wonHand = pts > 0;
  const tieHand = pts === 0;

  let headline = tieHand
    ? "¡TRANCA EMPATADA! (0 pts)"
    : wonHand
    ? `¡MANO GANADA POR ${res.motivoFin}! (+${pts} pts)`
    : `MANO PERDIDA POR ${res.motivoFin} (${pts} pts)`;

  if (res.partidoTerminado) {
    const wonMatch = res.sumaPuntosNosotros >= res.metaPuntos;
    headline = wonMatch
      ? `🏆 ¡PARTIDO GANADO! (${res.sumaPuntosNosotros} a ${res.sumaPuntosEllos})`
      : `PARTIDO FINALIZADO (${res.sumaPuntosNosotros} a ${res.sumaPuntosEllos})`;
  }

  els.titleEndHand.textContent = res.partidoTerminado ? "Fin del Partido (Meta 100 pts)" : "Resumen de Fin de Mano";
  els.subtitleEndHand.textContent = `Mano #${res.manosCompletadas} · Semilla #${res.semilla}`;
  els.btnEndNextHand.textContent = res.partidoTerminado ? "Nuevo Partido (0-0) ↻" : "Siguiente Mano ↻";

  const remainingHtml = [0, 1, 2, 3]
    .map((p) => {
      const ids = maskToList(game.hands[p]);
      return `
        <div class="diag-card" style="border-left:3px solid ${PLAYER_COLORS[p]}">
          <div class="diag-card-top">
            <strong style="color:${PLAYER_COLORS[p]}">${PLAYER_LABELS[p]}</strong>
            <strong>${res.tantosRestantes[p]} pts</strong>
          </div>
          <div style="font-family:'JetBrains Mono',monospace;font-size:12px;color:var(--txt-secondary)">
            ${ids.length === 0 ? "🁣 ¡DOMINÓ! (0 fichas)" : ids.map(formatTile).join(" ")}
          </div>
        </div>
      `;
    })
    .join("");

  const evalRows = res.evaluacionesHumano
    .map((e) => {
      const fmt = (v) => (v >= 0 ? `+${v}` : `${v}`);
      return `
        <tr>
          <td>#${e.turno}</td>
          <td><strong>${formatTile(e.fichaHumana)}</strong> (${fmt(e.pesoHumano)})</td>
          <td>${formatTile(e.fichaOptima)} (${fmt(e.pesoOptimo)})</td>
          <td>${e.delta} pts</td>
          <td><span class="eval-badge eval-${e.clasificacion}">${CLASIF_LABELS[e.clasificacion]}</span></td>
        </tr>
      `;
    })
    .join("");

  els.endHandContent.innerHTML = `
    <div class="end-hero ${tieHand ? "" : wonHand ? "hero-win" : "hero-loss"}">
      <h3>${headline}</h3>
      <p style="margin-top:6px;color:var(--txt-secondary)">
        Tantera acumulada: <strong style="color:var(--p0-color)">Nosotros ${res.sumaPuntosNosotros}</strong> —
        <strong style="color:var(--p1-color)">${res.sumaPuntosEllos} Rivales</strong> (Meta: ${res.metaPuntos} pts)
      </p>
    </div>

    <div class="end-stats-row">
      <div class="reading-stat">
        <span class="stat-lbl">Precisión Exacta Minimax</span>
        <strong class="stat-val" style="color:#4ade80">${res.precisionSimple}% (${res.aciertosOptimos}/${res.turnosEvaluados})</strong>
      </div>
      <div class="reading-stat">
        <span class="stat-lbl">Pérdida Promedio (Delta)</span>
        <strong class="stat-val">${res.deltaPromedio} pts/decisión</strong>
      </div>
    </div>

    <div>
      <div class="analysis-section-title">Fichas Restantes al Cierre</div>
      <div class="diag-cards-grid">${remainingHtml}</div>
    </div>

    ${
      evalRows
        ? `
      <div>
        <div class="analysis-section-title">Auditoría de tus Decisiones en la Mano</div>
        <div style="overflow-x:auto">
          <table class="openings-table">
            <thead>
              <tr><th>Turno</th><th>Tu Jugada</th><th>Óptima Minimax</th><th>Delta</th><th>Calificación</th></tr>
            </thead>
            <tbody>${evalRows}</tbody>
          </table>
        </div>
      </div>`
        : ""
    }
  `;
}

// ======================================================================
// Eventos de Interfaz y Atajos de Teclado
// ======================================================================

function closeAllModals() {
  els.modalAnalysis.classList.add("hidden");
  els.modalLab.classList.add("hidden");
  els.modalEndHand.classList.add("hidden");
}

function toggleDrawer(forceOpen = null) {
  const isMobile = window.innerWidth <= 920;
  if (isMobile) {
    const open = forceOpen != null ? forceOpen : !els.tacticalDrawer.classList.contains("drawer-open");
    els.tacticalDrawer.classList.toggle("drawer-open", open);
    els.drawerBackdrop.classList.toggle("hidden", !open);
  } else {
    els.workspace.classList.toggle("sidebar-collapsed");
    setTimeout(updateBoardCamera, 60);
  }
}

function toggleGlobalIa() {
  const modos = new Set([1, 2, 3].map((r) => game.obtenerModoIa(r)));
  const nuevo = modos.size === 1 && modos.has("tigre") ? "optima" : "tigre";
  game.establecerModoIaGlobal(nuevo);
  sfx.playSelect();
  setTicker(
    nuevo === "tigre"
      ? "Robots configurados en Escuela del Tigre de Carayaca (información imperfecta)."
      : "Robots configurados en Oráculo Minimax (juego perfecto omnisciente).",
    "#fbbf24"
  );
  renderTopbarAndSeats();
}

function bindEvents() {
  els.btnNewHand.addEventListener("click", () => iniciarMano());
  els.btnIaGlobal.addEventListener("click", toggleGlobalIa);
  els.btnAnalysis.addEventListener("click", openAnalysisModal);
  els.btnLab.addEventListener("click", openLabModal);

  els.btnPeek.addEventListener("click", () => {
    state.peekHands = !state.peekHands;
    sfx.playSelect();
    renderTopbarAndSeats();
  });

  els.btnTheme.addEventListener("click", () => {
    state.darkTiles = !state.darkTiles;
    localStorage.setItem("domino_tile_theme", state.darkTiles ? "dark" : "light");
    sfx.playSelect();
    renderAll();
  });

  els.btnSound.addEventListener("click", () => {
    sfx.toggle();
    renderTopbarAndSeats();
  });

  els.btnToggleDrawer.addEventListener("click", () => toggleDrawer());
  els.btnCloseDrawer.addEventListener("click", () => toggleDrawer(false));
  els.drawerBackdrop.addEventListener("click", () => toggleDrawer(false));

  // Interruptores individuales de IA por robot
  document.querySelectorAll("[data-toggle-ai]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const p = Number(btn.dataset.toggleAi);
      const nuevo = game.alternarModoRobot(p);
      sfx.playSelect();
      setTicker(
        `${PLAYER_LABELS[p]} ahora usa IA ${nuevo === "tigre" ? "Tigre de Carayaca" : "Minimax"}.`,
        PLAYER_COLORS[p]
      );
      renderTopbarAndSeats();
    });
  });

  // Botones de acción humana
  els.btnHint.addEventListener("click", solicitarPistaMinimax);
  els.btnPass.addEventListener("click", ejecutarPasoHumano);
  els.btnPlayLeft.addEventListener("click", () => {
    if (state.selectedTileId != null) handleHumanTileAction(state.selectedTileId, "izquierda");
  });
  els.btnPlayRight.addEventListener("click", () => {
    if (state.selectedTileId != null) handleHumanTileAction(state.selectedTileId, "derecha");
  });

  // Deseleccionar al tocar el tapete vacío
  els.boardViewport.addEventListener("click", () => {
    if (state.selectedTileId != null) {
      state.selectedTileId = null;
      renderAll();
    }
  });

  // Botones del Laboratorio
  els.btnLabLoadCurrent.addEventListener("click", () => {
    state.labHands = [...game.manosIniciales];
    sfx.playSelect();
    renderLabBuilder();
  });

  els.btnLabClear.addEventListener("click", () => {
    state.labHands = [0, 0, 0, 0];
    state.labActivePlayer = 0;
    sfx.playSelect();
    renderLabBuilder();
  });

  els.btnLabFillRandom.addEventListener("click", () => {
    const libres = [];
    for (let tid = 0; tid < 28; tid++) {
      if (ownerOfTileInLab(tid) === -1) libres.push(tid);
    }
    shuffleInPlace(libres);
    let idx = 0;
    for (let p = 0; p < 4; p++) {
      while (popcount(state.labHands[p]) < 7 && idx < libres.length) {
        state.labHands[p] |= 1 << libres[idx++];
      }
    }
    sfx.playSelect();
    renderLabBuilder();
  });

  els.btnLabApply.addEventListener("click", () => {
    const ok = [0, 1, 2, 3].every((p) => popcount(state.labHands[p]) === 7);
    if (!ok) return;
    iniciarMano({ handsPersonalizadas: [...state.labHands] });
  });

  // Botones Fin de Mano
  els.btnEndNextHand.addEventListener("click", () => iniciarMano());
  els.btnEndOpenAnalysis.addEventListener("click", () => {
    els.modalEndHand.classList.add("hidden");
    openAnalysisModal();
  });
  els.btnEndResetMatch.addEventListener("click", () => {
    game.reiniciarPartido();
    iniciarMano();
  });

  // Cerrar modales
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $(btn.dataset.closeModal).classList.add("hidden");
    });
  });
  document.querySelectorAll(".modal-overlay").forEach((ov) => {
    ov.addEventListener("click", (e) => {
      if (e.target === ov) ov.classList.add("hidden");
    });
  });

  // Atajos de teclado de escritorio
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    const k = e.key.toLowerCase();

    if (k === "escape") {
      closeAllModals();
      state.selectedTileId = null;
      renderAll();
    } else if (k === "n" || (k === "enter" && game.terminada && !els.modalEndHand.classList.contains("hidden"))) {
      iniciarMano();
    } else if (k === "m") {
      toggleGlobalIa();
    } else if (k === "a") {
      if (els.modalAnalysis.classList.contains("hidden")) openAnalysisModal();
      else els.modalAnalysis.classList.add("hidden");
    } else if (k === "l") {
      if (els.modalLab.classList.contains("hidden")) openLabModal();
      else els.modalLab.classList.add("hidden");
    } else if (k === "v") {
      state.peekHands = !state.peekHands;
      renderTopbarAndSeats();
    } else if (k === "t") {
      els.btnTheme.click();
    } else if (k === "s") {
      els.btnSound.click();
    } else if (k === "h") {
      solicitarPistaMinimax();
    } else if (k === " ") {
      if (game.esTurnoHumano && !game.tieneJugadaLegal(0)) {
        e.preventDefault();
        ejecutarPasoHumano();
      }
    } else if (k === "1" || k === "2" || k === "3") {
      const p = Number(k);
      game.alternarModoRobot(p);
      renderTopbarAndSeats();
    }
  });

  // Reajuste automático de cámara al cambiar tamaño o rotar pantalla móvil
  const ro = new ResizeObserver(() => {
    renderBoard();
  });
  ro.observe(els.boardViewport);
}

// ======================================================================
// Arranque
// ======================================================================

(async function boot() {
  await resolveAssetBase();
  preloadSprites();
  bindEvents();
  iniciarMano();
})();
