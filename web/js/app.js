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
import { calcularLayoutMesa } from "./boardLayout.js";
import { sfx } from "./audio.js";
import { MultiplayerManager, seatRelationToHostLabel } from "./multiplayer.js";
import { statsStore } from "./stats.js";

// ======================================================================
// Constantes y Estado de Interfaz
// ======================================================================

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
  hintMove: null,
  lastPlacedEventIdx: -1,
  lastHumanEval: null,
  handGen: 0,
  openingMovesCache: null,
  aiBusy: false,
  aiTimer: null,
  passTimers: {},
  currentLayout: null,
  cameraTransform: { tx: 0, ty: 0, scale: 1 },

  // Pestañas y Chat
  activeSidebarTab: "coach", // "coach" | "chat"
  unreadChatCount: 0,

  // Laboratorio
  labHands: [0, 0, 0, 0],
  labActivePlayer: 0,

  // Salón Online
  inspectedTableSummary: null,
  guestWaitingSeat: null,
};

const game = new DominoGame({
  jugadorHumano: 0,
  jugadorNombre: statsStore.getPlayerName(),
  modoIa: "tigre",
  metaPuntos: 100,
});

// ======================================================================
// Helpers de Asientos y Perspectiva Rotada (mySeat siempre abajo)
// ======================================================================

function getMySeat() {
  return mp.isOnline ? mp.mySeat : 0;
}

function getRelativeSeats() {
  const me = getMySeat();
  return {
    bottom: me,
    right: (me + 1) & 3,
    top: (me + 2) & 3,
    left: (me + 3) & 3,
  };
}

function seatDisplayName(seatIdx) {
  const me = getMySeat();
  if (mp.isOnline) {
    const info = mp.seats?.[seatIdx];
    if (info && info.type === "human") {
      return seatIdx === me ? `${info.name} (Tú)` : info.name;
    }
    const relRole =
      seatIdx === ((me + 2) & 3)
        ? "IA Pareja"
        : seatIdx === ((me + 1) & 3)
        ? "IA Der."
        : "IA Izq.";
    return `🤖 ${relRole}`;
  }
  return {
    0: `${statsStore.getPlayerName()} (Tú)`,
    1: "Rival Der.",
    2: "Tu Pareja",
    3: "Rival Izq.",
  }[seatIdx];
}

function seatLabelWithId(seatIdx) {
  return `J${seatIdx} · ${seatDisplayName(seatIdx)}`;
}

// ======================================================================
// Instancia del Motor Multijugador WebRTC
// ======================================================================

const mp = new MultiplayerManager({
  getHostGameMeta: () => ({
    scoreMax: game.puntosPartidoMax,
    scoreMin: game.puntosPartidoMin,
    manosCompletadas: game.manosCompletadas,
    estado: game.estado,
  }),

  buildSnapshotForSeat: (seatIdx) => game.exportSnapshotForSeat(seatIdx),

  onRoomStateChange: () => {
    renderOnlineModalState();
    renderAll();
  },

  onJoinRequestsChanged: (requests) => {
    if (requests.length > 0) sfx.playSelect();
    renderHostFloatingRequests(requests);
    renderOnlineModalState();
  },

  onSeatsChanged: (publicSeats, changedSeat) => {
    if (mp.isHost) {
      game.setHumanSeats(mp.getHumanSeatIndices());
      // Si el asiento que acaba de cambiar está en turno:
      if (game.enCurso && game.turnoActual === changedSeat) {
        if (game.esAsientoHumano(changedSeat)) {
          clearTimeout(state.aiTimer);
          setTicker(`Turno de ${seatLabelWithId(changedSeat)} (conectado en vivo).`, PLAYER_COLORS[changedSeat]);
        } else {
          scheduleNextAiTurn(650);
        }
      }
    }
    renderOnlineModalState();
    renderAll();
  },

  onGuestPlayMove: (seatIdx, fichaId, lado) => {
    if (!mp.isHost || !game.enCurso || game.turnoActual !== seatIdx) return;
    hostExecuteHumanMove(seatIdx, fichaId, lado);
  },

  onGuestPassTurn: (seatIdx) => {
    if (!mp.isHost || !game.enCurso || game.turnoActual !== seatIdx || game.tieneJugadaLegal(seatIdx)) return;
    hostExecuteHumanPass(seatIdx);
  },

  onGuestWaitingApproval: (roomCode, desiredSeat) => {
    state.guestWaitingSeat = { roomCode, desiredSeat };
    renderSeatPickerWaiting();
  },

  onGuestRejected: (reason, updatedSummary) => {
    state.guestWaitingSeat = null;
    if (updatedSummary) state.inspectedTableSummary = updatedSummary;
    renderSeatPickerBox(reason);
  },

  onGuestAccepted: ({ roomCode, mySeat, seats, snapshot }) => {
    state.guestWaitingSeat = null;
    state.peekHands = false;
    state.selectedTileId = null;
    state.hintMove = null;
    clearTimeout(state.aiTimer);

    if (snapshot) {
      game.applyRemoteSnapshot(snapshot);
    }
    els.modalOnline.classList.add("hidden");
    sfx.playHandEnd(true);
    renderChatAll();
    setTicker(
      `¡Conectado a ${roomCode} en el asiento J${mySeat}! ${
        game.esMiTurno(mySeat) ? "Es tu turno." : `Turno de ${seatLabelWithId(game.turnoActual)}.`
      }`,
      PLAYER_COLORS[mySeat]
    );
    renderAll();
  },

  onGuestStateUpdate: (snapshot, seats, eventHint) => {
    if (!snapshot) return;
    const prevLen = game.historial.length;
    const wasTerminada = game.terminada;
    game.applyRemoteSnapshot(snapshot);

    if (game.historial.length > prevLen) {
      const lastEv = game.historial[game.historial.length - 1];
      if (lastEv.esPaso) {
        sfx.playPassKnock();
        showPassFlashForSeat(lastEv.jugador);
        setTicker(`${seatLabelWithId(lastEv.jugador)} pasa.`, PLAYER_COLORS[lastEv.jugador]);
      } else {
        const [a, b] = TILES[lastEv.fichaId];
        sfx.playTileClack(a === b);
        state.lastPlacedEventIdx = lastEv.indiceEvento;
        const det = lastEv.enunciadoTactico ? ` — «${lastEv.enunciadoTactico}»` : "";
        setTicker(
          `${seatLabelWithId(lastEv.jugador)} jugó ${formatTile(lastEv.fichaId)} (${lastEv.lado})${det}`,
          PLAYER_COLORS[lastEv.jugador]
        );
        if (lastEv.jugador === mp.mySeat && lastEv.evaluacion) {
          state.lastHumanEval = lastEv.evaluacion;
        }
      }
    } else if (eventHint === "NEW_HAND") {
      state.selectedTileId = null;
      state.hintMove = null;
      state.lastPlacedEventIdx = -1;
      state.lastHumanEval = null;
      els.modalEndHand.classList.add("hidden");
      announceStarterOnTicker();
    }

    // Actualizar última evaluación propia si llegó asíncronamente
    const myEvals = game.evaluacionesPorJugador[mp.mySeat] || [];
    if (myEvals.length > 0) {
      state.lastHumanEval = myEvals[myEvals.length - 1];
    }

    renderAll();

    if (!wasTerminada && game.terminada) {
      const res = game.resumenPartida(mp.mySeat);
      statsStore.recordHandFinished(res, { isOnline: true, mySeat: mp.mySeat });
      setTimeout(() => {
        sfx.playHandEnd(res.puntajeEquipoHumano >= 0);
        openEndHandModal();
      }, 420);
    }
  },

  onChatMessage: (msg) => {
    appendChatMessageDom(msg);
    const drawerHiddenOnMobile =
      window.innerWidth <= 920 && !els.tacticalDrawer.classList.contains("drawer-open");
    if (state.activeSidebarTab !== "chat" || drawerHiddenOnMobile) {
      if (!msg.isSystem) {
        state.unreadChatCount += 1;
        sfx.playSelect();
        updateUnreadBadges();
      }
    }
  },

  onLeftRoom: (reason) => {
    game.isRemoteClient = false;
    game.jugadorHumano = 0;
    game.setHumanSeats([0]);
    renderHostFloatingRequests([]);
    renderOnlineModalState();
    if (reason) {
      setTicker(`Modo Solo activado (${reason})`, PLAYER_COLORS[0]);
    }
    iniciarMano();
  },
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
  if (type === "PRECALC_RESULT") entry.resolve(result);
  else if (type === "EVAL_RESULT") entry.resolve({ moves, nodesVisited });
  else entry.resolve(true);
};

function callWorker(type, payload = {}, onProgress = null) {
  const reqId = nextReqId++;
  return new Promise((resolve) => {
    pendingWorkerReqs.set(reqId, { resolve, onProgress });
    worker.postMessage({ type, reqId, payload });
  });
}

// ======================================================================
// Recursos Gráficos
// ======================================================================

async function resolveAssetBase() {
  for (const candidate of ["./assets", "../assets"]) {
    try {
      const fullTableroUrl = new URL(`${candidate}/tablero.png`, window.location.href).href;
      const res = await fetch(fullTableroUrl, { method: "HEAD" });
      if (res.ok) {
        state.assetBase = candidate;
        document.documentElement.style.setProperty("--asset-tablero", `url("${fullTableroUrl}")`);
        return;
      }
    } catch (_) {}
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

  btnOnline: $("btnOnline"),
  onlineBtnLabel: $("onlineBtnLabel"),
  btnNewHand: $("btnNewHand"),
  btnIaGlobal: $("btnIaGlobal"),
  iaGlobalLabel: $("iaGlobalLabel"),
  btnAnalysis: $("btnAnalysis"),
  btnLab: $("btnLab"),
  btnStats: $("btnStats"),
  btnPeek: $("btnPeek"),
  btnTheme: $("btnTheme"),
  btnSound: $("btnSound"),
  soundIcon: $("soundIcon"),
  btnToggleDrawer: $("btnToggleDrawer"),
  drawerUnreadBadge: $("drawerUnreadBadge"),
  btnCloseDrawer: $("btnCloseDrawer"),
  tacticalDrawer: $("tacticalDrawer"),
  drawerBackdrop: $("drawerBackdrop"),

  hostRequestsFloating: $("hostRequestsFloating"),

  endsText: $("endsText"),
  starterText: $("starterText"),
  precalcBanner: $("precalcBanner"),
  precalcText: $("precalcText"),
  precalcBar: $("precalcBar"),

  boardViewport: $("boardViewport"),
  boardCamera: $("boardCamera"),
  boardTilesLayer: $("boardTilesLayer"),
  boardDropsLayer: $("boardDropsLayer"),
  turnDot: $("turnDot"),
  tickerText: $("tickerText"),

  humanDock: $("humanDock"),
  mySeatBadge: $("mySeatBadge"),
  myDisplayName: $("myDisplayName"),
  salidorPosBottom: $("salidorPosBottom"),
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

  tabBtnCoach: $("tabBtnCoach"),
  tabBtnChat: $("tabBtnChat"),
  chatTabUnread: $("chatTabUnread"),
  tabPaneCoach: $("tabPaneCoach"),
  tabPaneChat: $("tabPaneChat"),

  evalBadge: $("evalBadge"),
  evalBody: $("evalBody"),
  tablePointsBadge: $("tablePointsBadge"),
  cifraBaseVal: $("cifraBaseVal"),
  mediaTrancaVal: $("mediaTrancaVal"),
  publicFallasList: $("publicFallasList"),
  historyCount: $("historyCount"),
  historyFeed: $("historyFeed"),

  chatRoomStatus: $("chatRoomStatus"),
  chatMessagesList: $("chatMessagesList"),
  chatForm: $("chatForm"),
  chatInput: $("chatInput"),

  modalOnline: $("modalOnline"),
  inputPlayerName: $("inputPlayerName"),
  btnSaveName: $("btnSaveName"),
  onlineLobbyView: $("onlineLobbyView"),
  onlineActiveRoomView: $("onlineActiveRoomView"),
  btnCreateTable: $("btnCreateTable"),
  inputJoinCode: $("inputJoinCode"),
  btnInspectCode: $("btnInspectCode"),
  btnRefreshLobby: $("btnRefreshLobby"),
  publicTablesList: $("publicTablesList"),
  guestSeatPickerBox: $("guestSeatPickerBox"),
  activeRoomTitle: $("activeRoomTitle"),
  btnCopyInviteLink: $("btnCopyInviteLink"),
  btnLeaveRoom: $("btnLeaveRoom"),
  activeRoomSeatsGrid: $("activeRoomSeatsGrid"),
  hostPendingInModal: $("hostPendingInModal"),
  hostPendingModalList: $("hostPendingModalList"),

  modalStats: $("modalStats"),
  statsContent: $("statsContent"),
  btnResetStats: $("btnResetStats"),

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
// Inicio y Ciclo de Mano (con Sorteo Inicial y Rotación a la Derecha)
// ======================================================================

function announceStarterOnTicker() {
  const sal = game.salidorActual ?? 0;
  const origenTxt =
    game.origenSalida === "sorteo"
      ? "🎲 Sorteo inicial del partido"
      : game.origenSalida === "rotacion"
      ? "↻ Rotación a la derecha"
      : "🧪 Salida definida";
  const turnMsg = game.esMiTurno(getMySeat()) ? "¡Es tu turno de salir!" : "Esperando su salida...";
  setTicker(`${origenTxt}: sale ${seatLabelWithId(sal)}. ${turnMsg}`, PLAYER_COLORS[sal]);
}

function iniciarMano({ semilla = null, handsPersonalizadas = null } = {}) {
  if (mp.isGuest) {
    setTicker("Solo el anfitrión de la mesa puede repartir una nueva mano.", "#f59e0b");
    return;
  }

  clearTimeout(state.aiTimer);
  state.handGen += 1;
  const gen = state.handGen;

  state.selectedTileId = null;
  state.hintMove = null;
  state.lastPlacedEventIdx = -1;
  state.lastHumanEval = null;
  state.openingMovesCache = null;
  state.aiBusy = false;

  if (mp.isHost) {
    state.peekHands = false;
    game.setHumanSeats(mp.getHumanSeatIndices());
  } else {
    game.setHumanSeats([0]);
  }

  closeAllModals();
  game.nuevaPartida({ semilla, hands: handsPersonalizadas });

  announceStarterOnTicker();
  if (mp.isHost) {
    const sal = game.salidorActual ?? 0;
    const modoTxt = game.origenSalida === "sorteo" ? "Sorteo inicial" : "Rotación a la derecha";
    mp.pushSystemChat(
      `Mano #${game.manosCompletadas + 1} (${modoTxt}): sale ${seatLabelWithId(sal)}.`
    );
    mp.broadcastSeatsAndState("NEW_HAND");
  }

  resetEvalCard();
  renderAll();

  // Lanzar precálculo de probabilidades en el Web Worker (en el Host o en Solo)
  els.precalcBanner.classList.remove("hidden");
  els.precalcText.textContent = "Oráculo Minimax: analizando salidas...";
  els.precalcBar.style.width = "6%";

  callWorker(
    "PRECALC_HAND",
    {
      hands: [...game.manosIniciales],
      salidor: game.salidorActual ?? 0,
      nSimulacionesMc: 140,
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
    if (!els.modalAnalysis.classList.contains("hidden")) {
      renderAnalysisModal();
    }
  });

  if (!game.esAsientoHumano(game.turnoActual)) {
    scheduleNextAiTurn(720);
  }
}

function setTicker(msg, dotColor = PLAYER_COLORS[0]) {
  els.tickerText.textContent = msg;
  els.turnDot.style.background = dotColor;
  els.turnDot.style.boxShadow = `0 0 10px ${dotColor}`;
}

// ======================================================================
// Ejecución de Jugadas (Solo, Anfitrión e Invitado Remoto)
// ======================================================================

function handleHumanTileAction(tid, preferredSide = null) {
  const me = getMySeat();
  if (!game.enCurso || !game.esMiTurno(me) || state.aiBusy) return;

  const candidatas = game.obtenerJugadasLegales(me).filter((j) => j.fichaId === tid);
  if (candidatas.length === 0) return;

  let chosen = null;
  if (preferredSide) {
    chosen = candidatas.find((j) => j.lado === preferredSide);
  } else {
    const extremosDistintos = new Set(candidatas.map((j) => j.extremoJugado));
    if (extremosDistintos.size === 1) {
      chosen = candidatas[0];
    } else {
      state.selectedTileId = state.selectedTileId === tid ? null : tid;
      sfx.playSelect();
      renderAll();
      return;
    }
  }

  if (!chosen) return;

  if (mp.isGuest) {
    state.selectedTileId = null;
    mp.sendGuestPlay(chosen.fichaId, chosen.lado);
    return;
  }

  hostExecuteHumanMove(0, chosen.fichaId, chosen.lado);
}

function hostExecuteHumanMove(seatIdx, fichaId, lado) {
  const gen = state.handGen;
  const esApertura = game.extremoIzq === -1;
  const cachedMoves =
    esApertura && game.salidorActual === seatIdx ? state.openingMovesCache : null;

  const ev = game.jugarFicha(fichaId, {
    lado,
    pesosMinimax: cachedMoves,
  });

  const [a, b] = TILES[fichaId];
  sfx.playTileClack(a === b);

  if (seatIdx === 0) {
    state.selectedTileId = null;
    state.hintMove = null;
  }
  state.lastPlacedEventIdx = ev.indiceEvento;

  const detalle = ev.enunciadoTactico ? ` — «${ev.enunciadoTactico}»` : "";
  const actorTxt = seatIdx === 0 ? "Jugaste" : `${seatLabelWithId(seatIdx)} jugó`;
  setTicker(`${actorTxt} ${formatTile(fichaId)} (${ev.lado})${detalle}`, PLAYER_COLORS[seatIdx]);

  if (seatIdx === 0 && ev.evaluacion) {
    state.lastHumanEval = ev.evaluacion;
  }

  if (!ev.evaluacion && ev.snapshotAntes) {
    const snap = ev.snapshotAntes;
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
      game.registrarEvaluacionJugador(seatIdx, evalObj);
      if (seatIdx === 0) {
        state.lastHumanEval = evalObj;
        renderEvalCard();
      }
      renderHistory();
      if (mp.isHost) mp.broadcastSeatsAndState("EVAL_READY");
      if (game.terminada && !els.modalEndHand.classList.contains("hidden")) {
        renderEndHandModal();
      }
    });
  }

  if (mp.isHost) mp.broadcastSeatsAndState("MOVE");
  renderAll();
  checkEndOrAdvanceHost();
}

function ejecutarPasoHumano() {
  const me = getMySeat();
  if (!game.enCurso || !game.esMiTurno(me) || game.tieneJugadaLegal(me)) return;
  if (mp.isGuest) {
    mp.sendGuestPass();
    return;
  }
  hostExecuteHumanPass(0);
}

function hostExecuteHumanPass(seatIdx) {
  game.pasarTurno();
  sfx.playPassKnock();
  showPassFlashForSeat(seatIdx);
  const txt =
    seatIdx === 0
      ? "Pasaste turno (no llevas fichas de esas pintas)."
      : `${seatLabelWithId(seatIdx)} pasa.`;
  setTicker(txt, PLAYER_COLORS[seatIdx]);
  if (mp.isHost) mp.broadcastSeatsAndState("PASS");
  renderAll();
  checkEndOrAdvanceHost();
}

function scheduleNextAiTurn(delayMs = 580) {
  if (mp.isGuest) return;
  clearTimeout(state.aiTimer);
  if (!game.enCurso || game.esAsientoHumano(game.turnoActual)) return;
  const gen = state.handGen;
  state.aiTimer = setTimeout(() => ejecutarTurnoIa(gen), delayMs);
}

async function ejecutarTurnoIa(gen) {
  if (
    mp.isGuest ||
    gen !== state.handGen ||
    !game.enCurso ||
    game.esAsientoHumano(game.turnoActual) ||
    state.aiBusy
  ) {
    return;
  }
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
      showPassFlashForSeat(p);
      setTicker(`${seatLabelWithId(p)} [${tagModo}] pasa.`, PLAYER_COLORS[p]);
    } else if (opciones.length === 1) {
      const u = opciones[0];
      ev = game.jugarFicha(u.fichaId, { lado: u.lado, enunciadoIa: "Tiro único obligado" });
      const [a, b] = TILES[u.fichaId];
      sfx.playTileClack(a === b);
      state.lastPlacedEventIdx = ev.indiceEvento;
      setTicker(
        `${seatLabelWithId(p)} [${tagModo}] jugó ${formatTile(u.fichaId)} (${ev.lado}) — Tiro único`,
        PLAYER_COLORS[p]
      );
    } else if (modo === "tigre") {
      const dec = game.elegirJugadaRobotTigre();
      ev = game.jugarFicha(dec.fichaId, { lado: dec.lado, enunciadoIa: dec.enunciado });
      const [a, b] = TILES[dec.fichaId];
      sfx.playTileClack(a === b);
      state.lastPlacedEventIdx = ev.indiceEvento;
      setTicker(
        `${seatLabelWithId(p)} [Tigre] jugó ${formatTile(dec.fichaId)} (${ev.lado}) — «${dec.enunciado}»`,
        PLAYER_COLORS[p]
      );
    } else {
      const [cLeft, cRight] = game.extremosCanonicos;
      setTicker(`${seatLabelWithId(p)} [Minimax] calculando variante exacta...`, PLAYER_COLORS[p]);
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
        `${seatLabelWithId(p)} [Minimax] jugó ${formatTile(dec.fichaId)} (${ev.lado}) — ${dec.enunciado}`,
        PLAYER_COLORS[p]
      );
    }
  } finally {
    state.aiBusy = false;
  }

  if (mp.isHost) mp.broadcastSeatsAndState("AI_MOVE");
  renderAll();
  checkEndOrAdvanceHost();
}

function checkEndOrAdvanceHost() {
  if (game.terminada) {
    const res = game.resumenPartida(0);
    statsStore.recordHandFinished(res, { isOnline: mp.isOnline, mySeat: 0 });
    if (mp.isHost) mp.broadcastSeatsAndState("HAND_END");
    setTimeout(() => {
      sfx.playHandEnd(res.puntajeEquipoHumano >= 0);
      openEndHandModal();
    }, 420);
    return;
  }

  if (!game.esAsientoHumano(game.turnoActual)) {
    scheduleNextAiTurn(580);
  } else if (game.turnoActual === 0 && !game.tieneJugadaLegal(0)) {
    setTicker("No llevas fichas para estos extremos. Pulsa «Pasar Turno».", "#ef4444");
  } else if (game.turnoActual !== 0) {
    setTicker(
      `Esperando jugada online de ${seatLabelWithId(game.turnoActual)}...`,
      PLAYER_COLORS[game.turnoActual]
    );
  }
}

function showPassFlashForSeat(seatIdx) {
  const rel = getRelativeSeats();
  let posKey = null;
  if (seatIdx === rel.left) posKey = "Left";
  else if (seatIdx === rel.top) posKey = "Top";
  else if (seatIdx === rel.right) posKey = "Right";
  if (!posKey) return;

  const badge = $(`passPos${posKey}`);
  if (!badge) return;
  badge.classList.remove("hidden");
  clearTimeout(state.passTimers[posKey]);
  state.passTimers[posKey] = setTimeout(() => {
    badge.classList.add("hidden");
  }, 1550);
}

// ======================================================================
// Pista IA (Modo Solo)
// ======================================================================

async function solicitarPistaMinimax() {
  if (mp.isOnline) {
    setTicker("🔒 Las pistas del Oráculo Minimax están desactivadas en partidas Online.", "#f59e0b");
    return;
  }
  if (!game.enCurso || !game.esMiTurno(0) || !game.tieneJugadaLegal(0) || state.aiBusy) return;
  const gen = state.handGen;
  const [cLeft, cRight] = game.extremosCanonicos;

  let moves = cLeft === -1 && game.salidorActual === 0 ? state.openingMovesCache : null;
  if (!moves) {
    setTicker("Consultando jugada óptima al Oráculo Minimax...", "#facc15");
    const res = await callWorker("EVAL_MOVES", {
      hands: [...game.hands],
      left: cLeft,
      right: cRight,
      turn: 0,
      passes: game.pasesConsecutivos,
    });
    if (gen !== state.handGen || !game.esMiTurno(0)) return;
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
// Renderizado General con Rotación de Perspectiva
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
  const me = getMySeat();
  const meIsMax = isMaxPlayer(me);
  const us = meIsMax ? game.puntosPartidoMax : game.puntosPartidoMin;
  const them = meIsMax ? game.puntosPartidoMin : game.puntosPartidoMax;

  els.scoreUsVal.textContent = us;
  els.scoreThemVal.textContent = them;
  els.scoreUsBar.style.width = `${Math.min(100, (us / game.metaPuntos) * 100)}%`;
  els.scoreThemBar.style.width = `${Math.min(100, (them / game.metaPuntos) * 100)}%`;
  els.handCounter.textContent = `Mano #${game.manosCompletadas + (game.terminada ? 0 : 1)}`;

  // Botón Online
  els.btnOnline.classList.toggle("is-live", mp.isOnline);
  if (mp.isOnline) {
    const hCount = Object.values(mp.seats || {}).filter((s) => s.type === "human").length;
    els.onlineBtnLabel.textContent = `${mp.roomCode} (${hCount}/4)`;
    els.chatRoomStatus.textContent = `🟢 Conectado a ${mp.roomCode} como J${me} (${statsStore.getPlayerName()})`;
  } else {
    els.onlineBtnLabel.textContent = "Online";
    els.chatRoomStatus.textContent = "Modo Solo (abre 🌐 Online para invitar amigos a la mesa)";
  }

  // Botones restringidos para invitados online
  els.btnNewHand.disabled = mp.isGuest;
  els.btnNewHand.style.opacity = mp.isGuest ? "0.45" : "1";
  els.btnLab.disabled = mp.isOnline;
  els.btnLab.style.opacity = mp.isOnline ? "0.45" : "1";
  els.btnPeek.disabled = mp.isOnline;
  els.btnPeek.style.opacity = mp.isOnline ? "0.35" : "1";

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

  els.btnPeek.classList.toggle("active-toggle", state.peekHands && !mp.isOnline);
  els.soundIcon.textContent = sfx.enabled ? "🔊" : "🔇";

  // Extremos y Salidor
  els.endsText.textContent =
    game.extremoIzq === -1 ? "Salida libre" : `${game.extremoIzq}  |  ${game.extremoDer}`;

  const sal = game.salidorActual ?? 0;
  const salIcon = game.origenSalida === "sorteo" ? "🎲" : "↻";
  els.starterText.textContent = `${salIcon} J${sal}`;

  // Renderizar los 3 asientos visibles arriba (Left, Top/Pareja, Right)
  const rel = getRelativeSeats();
  const seatPositions = [
    { pos: "Left", seat: rel.left },
    { pos: "Top", seat: rel.top },
    { pos: "Right", seat: rel.right },
  ];

  for (const { pos, seat } of seatPositions) {
    const cardEl = $(`seatPos${pos}`);
    const badgeEl = $(`badgePos${pos}`);
    const nameEl = $(`namePos${pos}`);
    const salidorEl = $(`salidorPos${pos}`);
    const chipEl = $(`chipPos${pos}`);
    const countEl = $(`countPos${pos}`);
    const rackEl = $(`rackPos${pos}`);

    const isTurn = game.enCurso && game.turnoActual === seat;
    cardEl.classList.toggle("active-turn", isTurn);
    cardEl.style.setProperty("--seat-accent", PLAYER_COLORS[seat]);

    badgeEl.className = `player-badge badge-p${seat}`;
    badgeEl.textContent = `J${seat}`;
    nameEl.textContent = seatDisplayName(seat);
    salidorEl.classList.toggle("hidden", game.salidorActual !== seat);

    const isHumanSeat = mp.isOnline && mp.seats?.[seat]?.type === "human";
    if (isHumanSeat) {
      chipEl.textContent = seat === 0 ? "👑 Anfitrión" : "🧑 Humano Online";
      chipEl.classList.remove("chip-minimax");
      chipEl.onclick = null;
    } else {
      const modoR = game.obtenerModoIa(seat);
      const openTag = mp.isOnline && mp.seats?.[seat]?.type === "ai_open" ? " · Libre" : "";
      chipEl.textContent = (modoR === "tigre" ? "🐅 Tigre" : "🧠 Minimax") + openTag;
      chipEl.classList.toggle("chip-minimax", modoR !== "tigre");
      chipEl.onclick = () => {
        if (mp.isGuest) return;
        game.alternarModoRobot(seat);
        sfx.playSelect();
        if (mp.isHost) mp.broadcastSeatsAndState();
        renderTopbarAndSeats();
      };
    }

    const nTiles = game.cantidadFichas(seat);
    countEl.textContent = `${nTiles}`;

    rackEl.innerHTML = "";
    const canReveal = (!mp.isOnline && state.peekHands) || game.terminada;
    if (canReveal && game.hands[seat] > 0) {
      for (const tid of maskToList(game.hands[seat])) {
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
      for (let i = 0; i < nTiles; i++) {
        const back = document.createElement("div");
        back.className = "mini-tile-back";
        rackEl.appendChild(back);
      }
    }
  }
}

function renderBoard() {
  const me = getMySeat();
  const vw = els.boardViewport.clientWidth || 800;
  const vh = els.boardViewport.clientHeight || 420;
  const esVerticalMovil = vw < 560 && vh > vw * 0.82;

  const layout = calcularLayoutMesa(game.historial, esVerticalMovil);
  state.currentLayout = layout;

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
    tileDiv.title = `${formatTile(f.fichaId)} — ${seatLabelWithId(f.jugador)}`;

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

  els.boardDropsLayer.innerHTML = "";
  if (layout.fichas.length === 0 && game.esMiTurno(me) && state.selectedTileId == null) {
    const promptEl = document.createElement("div");
    promptEl.className = "empty-table-emblem";
    promptEl.innerHTML = `<span>🁣</span><small>Tienes la salida: toca o arrastra una ficha</small>`;
    els.boardDropsLayer.appendChild(promptEl);
  }

  if (game.esMiTurno(me) && state.selectedTileId != null) {
    const legales = game
      .obtenerJugadasLegales(me)
      .filter((j) => j.fichaId === state.selectedTileId);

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
        j.lado === "centro"
          ? "SALIR"
          : j.lado === "izquierda"
          ? `⬅ ${j.extremoJugado}`
          : `${j.extremoJugado} ➡`;

      dropEl.addEventListener("click", (ev) => {
        ev.stopPropagation();
        handleHumanTileAction(j.fichaId, j.lado);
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
  const vh = (els.boardViewport.clientHeight || 420) - 34;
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
  const me = getMySeat();
  const isMyTurn = game.esMiTurno(me);
  els.humanDock.classList.toggle("my-turn-glow", isMyTurn);

  els.mySeatBadge.className = `player-badge badge-p${me}`;
  els.mySeatBadge.textContent = `J${me}`;
  els.myDisplayName.textContent = statsStore.getPlayerName();
  els.salidorPosBottom.classList.toggle("hidden", game.salidorActual !== me);

  const infoMe = game.analisisInicial?.individual?.[me];
  if (infoMe) {
    els.humanQualityChip.textContent = `Juego ${infoMe.calidad} · ${handPips(game.hands[me])} pts`;
    els.humanQualityChip.className = `quality-chip quality-${infoMe.calidad}`;
    els.humanQualityChip.title = infoMe.motivo;
  }

  const legales = isMyTurn ? game.obtenerJugadasLegales(me) : [];
  const playableIds = new Set(legales.map((j) => j.fichaId));
  const mustPass = isMyTurn && playableIds.size === 0;

  els.btnPass.classList.toggle("hidden", !mustPass);
  els.btnHint.disabled = !isMyTurn || mustPass || mp.isOnline;
  els.btnHint.style.opacity = !isMyTurn || mustPass || mp.isOnline ? "0.4" : "1";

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

  const myIds = maskToList(game.hands[me]);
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
// Drag & Drop Unificado + Toque Directo
// ======================================================================

function attachTilePointerHandlers(cardEl, tid, canPlay) {
  let startX = 0;
  let startY = 0;
  let dragging = false;
  let activePointerId = null;

  cardEl.addEventListener("pointerdown", (e) => {
    if (!game.esMiTurno(getMySeat()) || !canPlay || state.aiBusy) return;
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
      renderBoard();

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
        handleHumanTileAction(tid, targetSide);
      } else {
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
  let bestDist = 92;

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
// Panel Lateral: Coach, Lectura, Historial y Chat en Vivo
// ======================================================================

function switchSidebarTab(tabName) {
  state.activeSidebarTab = tabName;
  const isChat = tabName === "chat";
  els.tabBtnCoach.classList.toggle("active", !isChat);
  els.tabBtnChat.classList.toggle("active", isChat);
  els.tabPaneCoach.classList.toggle("hidden", isChat);
  els.tabPaneChat.classList.toggle("hidden", !isChat);

  if (isChat) {
    state.unreadChatCount = 0;
    updateUnreadBadges();
    els.chatMessagesList.scrollTop = els.chatMessagesList.scrollHeight;
  }
}

function updateUnreadBadges() {
  const n = state.unreadChatCount;
  els.chatTabUnread.textContent = String(n);
  els.drawerUnreadBadge.textContent = String(n);
  els.chatTabUnread.classList.toggle("hidden", n === 0);
  els.drawerUnreadBadge.classList.toggle("hidden", n === 0);
}

function renderChatAll() {
  els.chatMessagesList.innerHTML = "";
  for (const m of mp.chatMessages) {
    appendChatMessageDom(m);
  }
}

function appendChatMessageDom(msg) {
  const div = document.createElement("div");
  div.className = `chat-msg ${msg.isSystem ? "chat-system" : ""}`;

  if (msg.isSystem) {
    div.textContent = `ℹ️ ${msg.text}`;
  } else {
    const head = document.createElement("div");
    head.className = "chat-msg-head";

    const author = document.createElement("strong");
    author.style.color = PLAYER_COLORS[msg.senderSeat] || "#38bdf8";
    author.textContent = `J${msg.senderSeat} · ${msg.senderName}`;

    const time = document.createElement("span");
    time.className = "chat-time";
    time.textContent = msg.time || "";

    head.appendChild(author);
    head.appendChild(time);

    const body = document.createElement("div");
    body.textContent = msg.text;

    div.appendChild(head);
    div.appendChild(body);
  }

  els.chatMessagesList.appendChild(div);
  els.chatMessagesList.scrollTop = els.chatMessagesList.scrollHeight;
}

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

  const sign = isMaxPlayer(getMySeat()) ? 1 : -1;
  const wHum = ev.pesoHumano * sign;
  const wOpt = ev.pesoOptimo * sign;
  const fmtW = (v) => (v >= 0 ? `+${v}` : `${v}`);
  const optExt = ev.extremoOptimo === -1 ? "centro" : `punta ${ev.extremoOptimo}`;

  els.evalBody.innerHTML = `
    <div>
      <strong>Tu jugada:</strong> ${formatTile(ev.fichaHumana)} → <strong>${fmtW(wHum)} pts</strong>
      ${ev.delta > 0 ? `<span style="color:#f87171"> (perdiste ${ev.delta} pts)</span>` : `<span style="color:#4ade80"> (¡exacta!)</span>`}
    </div>
    <div class="eval-metrics-row">
      <span>Óptima Minimax: <strong>${formatTile(ev.fichaOptima)}</strong> (${optExt})</span>
      <span><strong>${fmtW(wOpt)} pts</strong></span>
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
      <span style="color:${PLAYER_COLORS[p]};font-weight:700">${seatLabelWithId(p)}</span>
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
          <strong>${seatDisplayName(ev.jugador)} PASÓ</strong> con <code>${ev.extremoIzq}|${ev.extremoDer}</code>
        </div>
      `;
    } else {
      const evalChip = ev.evaluacion
        ? `<span class="eval-badge eval-${ev.evaluacion.clasificacion}" style="font-size:9.5px;padding:1px 6px;margin-left:4px">${CLASIF_LABELS[ev.evaluacion.clasificacion]}</span>`
        : "";
      item.innerHTML = `
        <span class="hist-badge" style="background:${badgeBg};color:${txtCol}">#${ev.numeroTurno}</span>
        <div>
          <strong>${seatDisplayName(ev.jugador)}</strong> jugó <strong>${formatTile(ev.fichaId)}</strong> (${ev.lado}) → <code>${ev.extremoIzq}|${ev.extremoDer}</code>${evalChip}
          ${ev.enunciadoTactico ? `<span class="hist-detail">${ev.enunciadoTactico}</span>` : ""}
        </div>
      `;
    }
    els.historyFeed.appendChild(item);
  }
}

// ======================================================================
// Salón Multijugador Online y Notificaciones de Aprobación
// ======================================================================

function openOnlineModal(autoScan = true) {
  els.inputPlayerName.value = statsStore.getPlayerName();
  renderOnlineModalState();
  els.modalOnline.classList.remove("hidden");
  if (!mp.isOnline && autoScan) {
    refreshPublicTablesList();
  }
}

function renderHostFloatingRequests(requests) {
  els.hostRequestsFloating.innerHTML = "";
  if (!mp.isHost || requests.length === 0) return;

  for (const req of requests) {
    const toast = document.createElement("div");
    toast.className = "join-req-toast";

    const desc = document.createElement("div");
    const strongName = document.createElement("strong");
    strongName.style.color = "#38bdf8";
    strongName.textContent = req.playerName;
    desc.append("🙋‍♂️ ", strongName, ` solicita el puesto: ${seatRelationToHostLabel(req.desiredSeat)}`);

    const actions = document.createElement("div");
    actions.className = "join-req-actions";

    const btnOk = document.createElement("button");
    btnOk.className = "btn btn-primary btn-xs";
    btnOk.textContent = "✓ Aceptar";
    btnOk.addEventListener("click", () => mp.approveJoinRequest(req.reqId));

    const btnNo = document.createElement("button");
    btnNo.className = "btn btn-danger-outline btn-xs";
    btnNo.textContent = "✕ Rechazar";
    btnNo.addEventListener("click", () => mp.rejectJoinRequest(req.reqId));

    actions.append(btnNo, btnOk);
    toast.append(desc, actions);
    els.hostRequestsFloating.appendChild(toast);
  }
}

function renderOnlineModalState() {
  const active = mp.isOnline;
  els.onlineLobbyView.classList.toggle("hidden", active);
  els.onlineActiveRoomView.classList.toggle("hidden", !active);

  if (!active) return;

  els.activeRoomTitle.textContent = `${mp.roomCode} (${mp.isHost ? "Eres el Anfitrión" : `Invitado en J${mp.mySeat}`})`;

  els.activeRoomSeatsGrid.innerHTML = "";
  const seatsInfo = mp.getPublicSeatsInfo();
  for (let s = 0; s < 4; s++) {
    const info = seatsInfo[s];
    const card = document.createElement("div");
    card.className = "diag-card";
    card.style.borderTop = `3px solid ${PLAYER_COLORS[s]}`;

    const statusTxt =
      info.type === "human"
        ? `🧑 ${info.name}${info.isHost ? " (Anfitrión)" : ""}`
        : info.type === "ai_open"
        ? "🤖 IA jugando (Abierto a invitados)"
        : "🔒 Solo IA (Cerrado)";

    card.innerHTML = `
      <div class="diag-card-top">
        <strong style="color:${PLAYER_COLORS[s]}">${seatRelationToHostLabel(s)}</strong>
      </div>
      <div style="margin:4px 0">${statusTxt}</div>
    `;

    if (mp.isHost && s !== 0) {
      const btnToggle = document.createElement("button");
      btnToggle.className = "btn btn-glass btn-xs";
      btnToggle.textContent =
        info.type === "human"
          ? "Pasar asiento a IA"
          : info.type === "ai_open"
          ? "Bloquear como Solo IA"
          : "Abrir puesto a invitados";
      btnToggle.addEventListener("click", () => mp.toggleSeatLock(s));
      card.appendChild(btnToggle);
    }

    els.activeRoomSeatsGrid.appendChild(card);
  }

  // Solicitudes pendientes dentro del modal del anfitrión
  const reqs = mp.pendingRequests || [];
  els.hostPendingInModal.classList.toggle("hidden", !mp.isHost || reqs.length === 0);
  els.hostPendingModalList.innerHTML = "";
  for (const r of reqs) {
    const row = document.createElement("div");
    row.className = "lobby-table-row";
    const lbl = document.createElement("span");
    lbl.textContent = `${r.playerName} → ${seatRelationToHostLabel(r.desiredSeat)}`;

    const btns = document.createElement("div");
    btns.style.display = "flex";
    btns.style.gap = "6px";

    const bOk = document.createElement("button");
    bOk.className = "btn btn-primary btn-xs";
    bOk.textContent = "✓ Aceptar";
    bOk.onclick = () => mp.approveJoinRequest(r.reqId);

    const bNo = document.createElement("button");
    bNo.className = "btn btn-danger-outline btn-xs";
    bNo.textContent = "✕ Rechazar";
    bNo.onclick = () => mp.rejectJoinRequest(r.reqId);

    btns.append(bNo, bOk);
    row.append(lbl, btns);
    els.hostPendingModalList.appendChild(row);
  }
}

async function refreshPublicTablesList() {
  els.publicTablesList.innerHTML = `<p class="muted-note">🔍 Buscando mesas públicas activas en tiempo real...</p>`;
  try {
    const tables = await mp.scanPublicTables();
    if (tables.length === 0) {
      els.publicTablesList.innerHTML = `<p class="muted-note">No hay mesas públicas abiertas en este instante. ¡Crea la primera arriba!</p>`;
      return;
    }

    els.publicTablesList.innerHTML = "";
    for (const t of tables) {
      const row = document.createElement("div");
      row.className = "lobby-table-row";

      const infoDiv = document.createElement("div");
      const title = document.createElement("strong");
      title.style.color = "#38bdf8";
      title.textContent = `${t.roomCode} · Mesa de ${t.hostName}`;

      const meta = document.createElement("div");
      meta.className = "muted-note";
      meta.textContent = `Humanos: ${t.humanCount}/4 · Puestos libres: ${t.openCount} · Marcador: ${t.scoreMax ?? 0}-${t.scoreMin ?? 0}`;

      infoDiv.append(title, meta);

      const btnPick = document.createElement("button");
      btnPick.className = "btn btn-primary btn-xs";
      btnPick.textContent = t.openCount > 0 ? "Elegir Asiento →" : "Mesa Llena";
      btnPick.disabled = t.openCount === 0;
      btnPick.addEventListener("click", () => {
        state.inspectedTableSummary = t;
        renderSeatPickerBox();
      });

      row.append(infoDiv, btnPick);
      els.publicTablesList.appendChild(row);
    }
  } catch (err) {
    els.publicTablesList.innerHTML = `<p class="muted-note" style="color:#fca5a5">Error explorando salas: ${err.message}</p>`;
  }
}

function renderSeatPickerWaiting() {
  const w = state.guestWaitingSeat;
  if (!w) return;
  els.guestSeatPickerBox.classList.remove("hidden");
  els.guestSeatPickerBox.innerHTML = `
    <strong>⏳ Solicitud enviada a la mesa ${w.roomCode}</strong>
    <p class="muted-note">Esperando a que el anfitrión acepte tu ingreso en <strong>${seatRelationToHostLabel(w.desiredSeat)}</strong>...</p>
  `;
}

function renderSeatPickerBox(errorNotice = null) {
  const sum = state.inspectedTableSummary;
  if (!sum) {
    els.guestSeatPickerBox.classList.add("hidden");
    return;
  }

  els.guestSeatPickerBox.classList.remove("hidden");
  els.guestSeatPickerBox.innerHTML = "";

  const head = document.createElement("div");
  head.innerHTML = `<strong>Selecciona tu lugar en ${sum.roomCode} (Anfitrión: ${sum.hostName}):</strong>`;
  els.guestSeatPickerBox.appendChild(head);

  if (errorNotice) {
    const alertP = document.createElement("p");
    alertP.style.color = "#fca5a5";
    alertP.style.fontSize = "12px";
    alertP.textContent = `⚠️ ${errorNotice}`;
    els.guestSeatPickerBox.appendChild(alertP);
  }

  const grid = document.createElement("div");
  grid.className = "seat-choice-grid";

  // Orden amigable: Compañero (2), Derecha (1), Izquierda (3)
  const choices = [
    { seat: 2, title: "🤝 Compañero (Pareja)", desc: "Frente al anfitrión (J2)" },
    { seat: 1, title: "➡️ Derecha (Rival)", desc: "A la derecha del anfitrión (J1)" },
    { seat: 3, title: "⬅️ Izquierda (Rival)", desc: "A la izquierda del anfitrión (J3)" },
  ];

  for (const c of choices) {
    const sInfo = sum.seats?.[c.seat];
    const isFree = sInfo && sInfo.available;

    const card = document.createElement("div");
    card.className = "diag-card";
    card.style.borderTop = `3px solid ${PLAYER_COLORS[c.seat]}`;
    card.innerHTML = `
      <strong>${c.title}</strong>
      <span class="muted-note">${c.desc}</span>
      <span style="font-size:11px;color:${isFree ? "#4ade80" : "#94a3b8"}">
        ${isFree ? "Disponible (IA jugando)" : `Ocupado (${sInfo?.name || "Cerrado"})`}
      </span>
    `;

    const btnReq = document.createElement("button");
    btnReq.className = "btn btn-primary btn-xs";
    btnReq.style.marginTop = "6px";
    btnReq.disabled = !isFree;
    btnReq.style.opacity = isFree ? "1" : "0.4";
    btnReq.textContent = isFree ? "Solicitar Asiento" : "No disponible";
    btnReq.addEventListener("click", async () => {
      const pName = statsStore.setPlayerName(els.inputPlayerName.value);
      btnReq.disabled = true;
      btnReq.textContent = "Conectando...";
      try {
        await mp.requestSeatAsGuest(sum.roomCode, pName, c.seat);
      } catch (err) {
        renderSeatPickerBox(err.message);
      }
    });

    card.appendChild(btnReq);
    grid.appendChild(card);
  }

  els.guestSeatPickerBox.appendChild(grid);
}

// ======================================================================
// Modal de Perfil y Estadísticas Locales
// ======================================================================

function openStatsModal() {
  renderStatsModal();
  els.modalStats.classList.remove("hidden");
}

function renderStatsModal() {
  const s = statsStore.getSummary();
  els.statsContent.innerHTML = `
    <div class="end-hero">
      <h3>${s.playerName}</h3>
      <p class="muted-note" style="margin-top:4px">
        Estadísticas acumuladas en este dispositivo (${s.onlineHandsPlayed} manos jugadas Online)
      </p>
    </div>

    <div class="diag-cards-grid">
      <div class="reading-stat">
        <span class="stat-lbl">Manos Ganadas / Jugadas</span>
        <strong class="stat-val" style="color:#4ade80">${s.handsWon} / ${s.handsPlayed} (${s.winPct}%)</strong>
      </div>
      <div class="reading-stat">
        <span class="stat-lbl">Partidos (100 pts) Ganados</span>
        <strong class="stat-val" style="color:#38bdf8">${s.matchesWon} / ${s.matchesPlayed} (${s.matchWinPct}%)</strong>
      </div>
      <div class="reading-stat">
        <span class="stat-lbl">Dominadas · Trancas Ganadas</span>
        <strong class="stat-val">${s.dominadas} dom. · ${s.trancasWon} trancas</strong>
      </div>
      <div class="reading-stat">
        <span class="stat-lbl">Puntos Totales Anotados</span>
        <strong class="stat-val">${s.totalPointsScored} pts</strong>
      </div>
      <div class="reading-stat">
        <span class="stat-lbl">Precisión Exacta Minimax</span>
        <strong class="stat-val" style="color:#fbbf24">${s.optPct}% (${s.optimalDecisions}/${s.decisionsEvaluated})</strong>
      </div>
      <div class="reading-stat">
        <span class="stat-lbl">Delta Promedio Histórico</span>
        <strong class="stat-val">${s.avgDelta} pts/decisión</strong>
      </div>
    </div>
  `;
}

// ======================================================================
// Modal 1: Análisis Estratégico Inicial
// ======================================================================

function openAnalysisModal() {
  if (mp.isOnline && !game.terminada) {
    setTicker("🔒 En partidas Online el análisis completo de las 4 manos se habilita al cerrar la mano.", "#f59e0b");
    return;
  }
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
  if (!an || !an.parejas) return;

  const sal = game.salidorActual ?? 0;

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
    const mayTxt =
      info.mayorias.length === 0
        ? "—"
        : info.mayorias.map((m) => `${m} (${info.conteoPintas[m]})`).join(", ");

    indivHtml += `
      <div class="diag-card" style="border-top:3px solid ${PLAYER_COLORS[p]}">
        <div class="diag-card-top">
          <strong style="color:${PLAYER_COLORS[p]}">${seatLabelWithId(p)}${p === sal ? " 🎲" : ""}</strong>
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
        <div><strong>Falla conjunta:</strong> ${fc} · <strong>Dominio (≥5/7):</strong> ${dom}</div>
      </div>
    `;
  };

  let probHtml = "";
  if (!prob) {
    probHtml = `
      <div class="diag-card">
        <strong>⏳ Calculando árbol exacto Minimax y simulaciones Monte Carlo...</strong>
      </div>
    `;
  } else {
    const mm = prob.minimax;
    const tg = prob.tigreMesa;
    const mc = prob.tigreMontecarlo;
    const fmt = (v) => (v >= 0 ? `+${v}` : `${v}`);
    const salLabel = seatLabelWithId(prob.salidor ?? sal);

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
            <strong>🧠 Oráculo Minimax (${salLabel})</strong>
            <strong style="color:${mm.mejorPeso >= 0 ? "#4ade80" : "#f87171"}">${mm.veredicto}</strong>
          </div>
          ${renderProbBar(mm.pctGanarSalidas, mm.pctEmpateSalidas, mm.pctPerderSalidas)}
          <div>Salidas ganadoras para su pareja: <strong>${mm.salidasGanadoras}/${mm.totalSalidas}</strong> (${mm.pctGanarSalidas}%)</div>
          <div>Mejor salida: <strong>${mm.mejorFichaTxt} (${fmt(mm.mejorPeso)} pts)</strong></div>
        </div>

        <div class="diag-card">
          <div class="diag-card-top">
            <strong>🐅 Escuela del Tigre (En mesa)</strong>
            <strong style="color:${tg.pesoSalidaElegida >= 0 ? "#4ade80" : "#f87171"}">${tg.veredicto}</strong>
          </div>
          ${renderProbBar(tg.pctGanarSalidas, tg.pctEmpateSalidas, tg.pctPerderSalidas)}
          <div>Salida recomendada: <strong>${tg.salidaFichaTxt}</strong></div>
          <div style="font-size:11px;color:#fde68a"><em>${tg.razonSalida}</em></div>
        </div>

        <div class="diag-card">
          <div class="diag-card-top">
            <strong>🎲 Monte Carlo (${mc.simulaciones}x)</strong>
            <strong>${mc.pctGanar}% Victoria</strong>
          </div>
          ${renderProbBar(mc.pctGanar, mc.pctEmpate, mc.pctPerder)}
          <div>Gana pareja salidora: <strong style="color:#4ade80">${mc.pctGanar}%</strong> · Pierde: <strong style="color:#f87171">${mc.pctPerder}%</strong></div>
          <div>Valor esperado: <strong>${fmt(mc.promedioPts)} pts/mano</strong></div>
        </div>
      </div>

      <div style="margin-top:12px">
        <div class="analysis-section-title">Comparativa de las 7 Salidas de ${salLabel} (perspectiva de su pareja)</div>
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
      <div class="analysis-section-title">1. Diagnóstico Individual (Semilla #${game.semilla} · Sale ${seatLabelWithId(sal)})</div>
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
// Modal 2: Laboratorio de Manos
// ======================================================================

function openLabModal() {
  if (mp.isOnline) {
    setTicker("Sal de la mesa Online a Modo Solo para usar el Laboratorio de Manos.", "#f59e0b");
    return;
  }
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
    state.labHands[currentOwner] ^= bit;
    sfx.playSelect();
    renderLabBuilder();
    return;
  }

  if (popcount(state.labHands[state.labActivePlayer]) >= 7) {
    const nextWithRoom = [0, 1, 2, 3].find((p) => popcount(state.labHands[p]) < 7);
    if (nextWithRoom == null) return;
    state.labActivePlayer = nextWithRoom;
  }

  if (currentOwner !== -1) state.labHands[currentOwner] ^= bit;
  state.labHands[state.labActivePlayer] |= bit;
  sfx.playSelect();
  renderLabBuilder();
}

function renderLabBuilder() {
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
        <strong style="color:${PLAYER_COLORS[p]}">${seatLabelWithId(p)} (${ids.length}/7)</strong>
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
// Modal 3: Fin de Mano y Rotación de Próxima Salida
// ======================================================================

function openEndHandModal() {
  renderEndHandModal();
  els.modalEndHand.classList.remove("hidden");
}

function renderEndHandModal() {
  const me = getMySeat();
  const res = game.resumenPartida(me);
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
      ? `🏆 ¡PARTIDO A 100 GANADO! (${res.sumaPuntosNosotros} a ${res.sumaPuntosEllos})`
      : `PARTIDO FINALIZADO (${res.sumaPuntosNosotros} a ${res.sumaPuntosEllos})`;
  }

  const nextStarter = ((game.salidorActual ?? 0) + 1) & 3;
  const nextStarterNote = res.partidoTerminado
    ? "Próximo partido: se sorteará nuevamente la salida entre los 4 jugadores."
    : `Próxima salida (rota a la derecha): ${seatLabelWithId(nextStarter)}`;

  els.titleEndHand.textContent = res.partidoTerminado ? "Fin del Partido (Meta 100 pts)" : "Resumen de Fin de Mano";
  els.subtitleEndHand.textContent = `Mano #${res.manosCompletadas} · ${nextStarterNote}`;

  els.btnEndNextHand.disabled = mp.isGuest;
  els.btnEndNextHand.style.opacity = mp.isGuest ? "0.5" : "1";
  els.btnEndNextHand.textContent = mp.isGuest
    ? "Esperando al anfitrión..."
    : res.partidoTerminado
    ? "Nuevo Partido (Sortear Salida) 🎲"
    : `Siguiente Mano (Sale J${nextStarter}) ↻`;

  els.btnEndResetMatch.classList.toggle("hidden", mp.isGuest);

  const remainingHtml = [0, 1, 2, 3]
    .map((p) => {
      const ids = maskToList(game.hands[p]);
      return `
        <div class="diag-card" style="border-left:3px solid ${PLAYER_COLORS[p]}">
          <div class="diag-card-top">
            <strong style="color:${PLAYER_COLORS[p]}">${seatLabelWithId(p)}</strong>
            <strong>${res.tantosRestantes[p]} pts</strong>
          </div>
          <div style="font-family:'JetBrains Mono',monospace;font-size:12px;color:var(--txt-secondary)">
            ${ids.length === 0 ? "🁣 ¡DOMINÓ! (0 fichas)" : ids.map(formatTile).join(" ")}
          </div>
        </div>
      `;
    })
    .join("");

  const sign = isMaxPlayer(me) ? 1 : -1;
  const evalRows = res.evaluacionesHumano
    .map((e) => {
      const fmt = (v) => (v >= 0 ? `+${v}` : `${v}`);
      return `
        <tr>
          <td>#${e.turno}</td>
          <td><strong>${formatTile(e.fichaHumana)}</strong> (${fmt(e.pesoHumano * sign)})</td>
          <td>${formatTile(e.fichaOptima)} (${fmt(e.pesoOptimo * sign)})</td>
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
        Tantera: <strong style="color:var(--p0-color)">Nosotros ${res.sumaPuntosNosotros}</strong> —
        <strong style="color:var(--p1-color)">${res.sumaPuntosEllos} Rivales</strong> (Meta: ${res.metaPuntos} pts)
      </p>
      <p style="margin-top:4px;font-size:12px;color:#fde68a">${nextStarterNote}</p>
    </div>

    <div class="end-stats-row">
      <div class="reading-stat">
        <span class="stat-lbl">Tu Precisión Minimax</span>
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
        <div class="analysis-section-title">Auditoría de tus Decisiones</div>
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
// Eventos de Interfaz
// ======================================================================

function closeAllModals() {
  els.modalOnline.classList.add("hidden");
  els.modalStats.classList.add("hidden");
  els.modalAnalysis.classList.add("hidden");
  els.modalLab.classList.add("hidden");
  els.modalEndHand.classList.add("hidden");
}

function toggleDrawer(forceOpen = null) {
  const isMobile = window.innerWidth <= 920;
  if (isMobile) {
    const open =
      forceOpen != null ? forceOpen : !els.tacticalDrawer.classList.contains("drawer-open");
    els.tacticalDrawer.classList.toggle("drawer-open", open);
    els.drawerBackdrop.classList.toggle("hidden", !open);
    if (open && state.unreadChatCount > 0) {
      switchSidebarTab("chat");
    }
  } else {
    els.workspace.classList.toggle("sidebar-collapsed");
    setTimeout(updateBoardCamera, 60);
  }
}

function toggleGlobalIa() {
  if (mp.isGuest) return;
  const modos = new Set([1, 2, 3].map((r) => game.obtenerModoIa(r)));
  const nuevo = modos.size === 1 && modos.has("tigre") ? "optima" : "tigre";
  game.establecerModoIaGlobal(nuevo);
  sfx.playSelect();
  if (mp.isHost) mp.broadcastSeatsAndState();
  setTicker(
    nuevo === "tigre"
      ? "Asientos de IA configurados en Escuela del Tigre de Carayaca."
      : "Asientos de IA configurados en Oráculo Minimax.",
    "#fbbf24"
  );
  renderTopbarAndSeats();
}

function bindEvents() {
  els.btnOnline.addEventListener("click", () => openOnlineModal(true));
  els.btnNewHand.addEventListener("click", () => iniciarMano());
  els.btnIaGlobal.addEventListener("click", toggleGlobalIa);
  els.btnAnalysis.addEventListener("click", openAnalysisModal);
  els.btnLab.addEventListener("click", openLabModal);
  els.btnStats.addEventListener("click", openStatsModal);

  els.btnPeek.addEventListener("click", () => {
    if (mp.isOnline) return;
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

  // Pestañas Coach vs Chat
  els.tabBtnCoach.addEventListener("click", () => switchSidebarTab("coach"));
  els.tabBtnChat.addEventListener("click", () => switchSidebarTab("chat"));

  // Envío de Chat
  els.chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const txt = els.chatInput.value.trim();
    if (!txt) return;
    mp.myName = statsStore.getPlayerName();
    mp.sendChat(txt);
    els.chatInput.value = "";
  });

  document.querySelectorAll(".quick-phrase-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      mp.myName = statsStore.getPlayerName();
      mp.sendChat(btn.dataset.phrase);
    });
  });

  // Eventos del Salón Multijugador Online
  els.btnSaveName.addEventListener("click", () => {
    const saved = statsStore.setPlayerName(els.inputPlayerName.value);
    els.inputPlayerName.value = saved;
    game.jugadorNombre = saved;
    if (mp.isHost) {
      mp.seats[0].name = saved;
      mp.broadcastSeatsAndState();
    }
    sfx.playSelect();
    renderAll();
  });

  els.btnCreateTable.addEventListener("click", async () => {
    const pName = statsStore.setPlayerName(els.inputPlayerName.value);
    els.btnCreateTable.disabled = true;
    els.btnCreateTable.textContent = "Abriendo sala WebRTC...";
    try {
      const code = await mp.hostTable(pName);
      state.peekHands = false;
      renderChatAll();
      renderOnlineModalState();
      renderAll();
      setTicker(`🌐 Mesa pública ${code} activa. Los invitados ya pueden solicitar puesto.`, "#34d399");
    } catch (err) {
      alert(err.message);
    } finally {
      els.btnCreateTable.disabled = false;
      els.btnCreateTable.textContent = "✨ Crear Mesa Pública Online";
    }
  });

  els.btnRefreshLobby.addEventListener("click", refreshPublicTablesList);

  els.btnInspectCode.addEventListener("click", async () => {
    const code = els.inputJoinCode.value.trim().toUpperCase();
    if (!code) return;
    els.btnInspectCode.disabled = true;
    els.btnInspectCode.textContent = "Buscando...";
    try {
      const sum = await mp.inspectSingleTable(code);
      if (!sum) {
        state.inspectedTableSummary = null;
        els.guestSeatPickerBox.classList.remove("hidden");
        els.guestSeatPickerBox.innerHTML = `<p style="color:#fca5a5">No se encontró ninguna mesa activa con código <strong>${code}</strong>.</p>`;
      } else {
        state.inspectedTableSummary = sum;
        renderSeatPickerBox();
      }
    } finally {
      els.btnInspectCode.disabled = false;
      els.btnInspectCode.textContent = "Ver Puestos";
    }
  });

  els.btnCopyInviteLink.addEventListener("click", async () => {
    const url = mp.getInviteUrl();
    try {
      await navigator.clipboard.writeText(url);
      els.btnCopyInviteLink.textContent = "✅ ¡Enlace copiado!";
      setTimeout(() => {
        els.btnCopyInviteLink.textContent = "🔗 Copiar enlace de invitación";
      }, 2000);
    } catch (_) {
      prompt("Copia este enlace para invitar jugadores:", url);
    }
  });

  els.btnLeaveRoom.addEventListener("click", () => {
    mp.leaveRoom(true, "Saliste de la sala");
  });

  // Estadísticas
  els.btnResetStats.addEventListener("click", () => {
    if (confirm("¿Seguro que deseas reiniciar tus estadísticas locales a cero?")) {
      statsStore.resetStats();
      renderStatsModal();
    }
  });

  // Acciones humanas en mesa
  els.btnHint.addEventListener("click", solicitarPistaMinimax);
  els.btnPass.addEventListener("click", ejecutarPasoHumano);
  els.btnPlayLeft.addEventListener("click", () => {
    if (state.selectedTileId != null) handleHumanTileAction(state.selectedTileId, "izquierda");
  });
  els.btnPlayRight.addEventListener("click", () => {
    if (state.selectedTileId != null) handleHumanTileAction(state.selectedTileId, "derecha");
  });

  els.boardViewport.addEventListener("click", () => {
    if (state.selectedTileId != null) {
      state.selectedTileId = null;
      renderAll();
    }
  });

  // Laboratorio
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

  // Fin de Mano
  els.btnEndNextHand.addEventListener("click", () => {
    if (!mp.isGuest) iniciarMano();
  });
  els.btnEndOpenAnalysis.addEventListener("click", () => {
    els.modalEndHand.classList.add("hidden");
    openAnalysisModal();
  });
  els.btnEndResetMatch.addEventListener("click", () => {
    if (mp.isGuest) return;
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

  // Atajos de teclado
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    const k = e.key.toLowerCase();

    if (k === "escape") {
      closeAllModals();
      state.selectedTileId = null;
      renderAll();
    } else if (
      k === "n" ||
      (k === "enter" && game.terminada && !els.modalEndHand.classList.contains("hidden"))
    ) {
      if (!mp.isGuest) iniciarMano();
    } else if (k === "m") {
      toggleGlobalIa();
    } else if (k === "a") {
      if (els.modalAnalysis.classList.contains("hidden")) openAnalysisModal();
      else els.modalAnalysis.classList.add("hidden");
    } else if (k === "l") {
      if (els.modalLab.classList.contains("hidden")) openLabModal();
      else els.modalLab.classList.add("hidden");
    } else if (k === "v") {
      if (!mp.isOnline) {
        state.peekHands = !state.peekHands;
        renderTopbarAndSeats();
      }
    } else if (k === "t") {
      els.btnTheme.click();
    } else if (k === "s") {
      els.btnSound.click();
    } else if (k === "h") {
      solicitarPistaMinimax();
    } else if (k === " ") {
      const me = getMySeat();
      if (game.esMiTurno(me) && !game.tieneJugadaLegal(me)) {
        e.preventDefault();
        ejecutarPasoHumano();
      }
    }
  });

  const ro = new ResizeObserver(() => renderBoard());
  ro.observe(els.boardViewport);
}

// ======================================================================
// Arranque + Detección automática de invitación URL (?mesa=SALA-1)
// ======================================================================

(async function boot() {
  await resolveAssetBase();
  preloadSprites();
  bindEvents();
  mp.myName = statsStore.getPlayerName();
  iniciarMano();

  const params = new URLSearchParams(window.location.search);
  const invitedRoom = params.get("mesa");
  if (invitedRoom) {
    openOnlineModal(false);
    els.inputJoinCode.value = invitedRoom.toUpperCase();
    els.btnInspectCode.click();
  }
})();
