import {
  TILES,
  TILE_PIPS,
  FULL_DECK_MASK,
  formatTile,
  handPips,
  maskToList,
  popcount,
  createRNG,
  shuffleInPlace,
} from "./tiles.js";
import { clasificarJugada, evaluateDomino, evaluateTranca, isMaxPlayer } from "./rules.js";
import {
  analizarManoIndividual,
  analizarRepartoCompleto,
  describirManiobraHumana,
  elegirJugadaTigre,
} from "./tigre.js";

export class DominoGame {
  constructor({
    jugadorHumano = 0,
    jugadorNombre = "Jugador",
    modoIa = "tigre",
    metaPuntos = 100,
  } = {}) {
    this.jugadorHumano = jugadorHumano;
    this.jugadorNombre = jugadorNombre;
    this.humanSeats = new Set([jugadorHumano]);
    this.modoIa = modoIa;
    this.modosIa = { 0: modoIa, 1: modoIa, 2: modoIa, 3: modoIa };
    this.metaPuntos = metaPuntos;

    this.puntosPartidoMax = 0;
    this.puntosPartidoMin = 0;
    this.manosCompletadas = 0;
    this.salidorActual = null;
    this.origenSalida = "sorteo"; // "sorteo" | "rotacion" | "manual"

    this.semilla = null;
    this.manosIniciales = [0, 0, 0, 0];
    this.analisisInicial = null;
    this.probabilidadesIniciales = null;
    this.hands = [0, 0, 0, 0];
    this.handCounts = [7, 7, 7, 7]; // Usado por clientes invitados cuando las otras manos están ocultas
    this.isRemoteClient = false;

    this.cadenaMesa = [];
    this.extremoIzq = -1;
    this.extremoDer = -1;
    this.turnoActual = 0;
    this.pasesConsecutivos = 0;
    this.numeroTurno = 0;
    this.estado = "sin_iniciar"; // "sin_iniciar" | "en_curso" | "finalizada"
    this.motivoFin = null; // "DOMINO" | "TRANCA"
    this.ganadorJugador = null;
    this.equipoGanador = null; // "MAX" | "MIN" | "EMPATE"
    this.puntajeFinal = null;
    this.historial = [];
    this.evaluacionesHumano = [];
    this.evaluacionesPorJugador = { 0: [], 1: [], 2: [], 3: [] };
  }

  setHumanSeats(seatsIterable) {
    this.humanSeats = new Set(seatsIterable);
  }

  esAsientoHumano(seat) {
    return this.humanSeats.has(seat);
  }

  get enCurso() {
    return this.estado === "en_curso";
  }

  get terminada() {
    return this.estado === "finalizada";
  }

  get esTurnoHumano() {
    return this.estado === "en_curso" && this.humanSeats.has(this.turnoActual);
  }

  esMiTurno(mySeat = this.jugadorHumano) {
    return this.estado === "en_curso" && this.turnoActual === mySeat;
  }

  get partidoTerminado() {
    return (
      this.puntosPartidoMax >= this.metaPuntos || this.puntosPartidoMin >= this.metaPuntos
    );
  }

  get extremosCanonicos() {
    if (this.extremoIzq === -1) return [-1, -1];
    return this.extremoIzq <= this.extremoDer
      ? [this.extremoIzq, this.extremoDer]
      : [this.extremoDer, this.extremoIzq];
  }

  cantidadFichas(seat) {
    if (this.isRemoteClient && !this.terminada && seat !== this.jugadorHumano) {
      return this.handCounts[seat] ?? 0;
    }
    return popcount(this.hands[seat]);
  }

  obtenerModoIa(jugador) {
    return this.modosIa[jugador] || this.modoIa;
  }

  establecerModoIa(jugador, modo) {
    this.modosIa[jugador] = modo;
  }

  establecerModoIaGlobal(modo) {
    this.modoIa = modo;
    for (let p = 0; p < 4; p++) this.modosIa[p] = modo;
  }

  alternarModoRobot(jugador) {
    const nuevo = this.obtenerModoIa(jugador) === "tigre" ? "optima" : "tigre";
    this.establecerModoIa(jugador, nuevo);
    return nuevo;
  }

  reiniciarPartido() {
    this.puntosPartidoMax = 0;
    this.puntosPartidoMin = 0;
    this.manosCompletadas = 0;
    this.salidorActual = null;
    this.origenSalida = "sorteo";
  }

  nuevaPartida({ semilla = null, hands = null, turnoInicial = null } = {}) {
    this.isRemoteClient = false;
    if (this.partidoTerminado && !hands) {
      this.reiniciarPartido();
    }

    const actualSeed =
      semilla != null ? semilla : Math.floor(Math.random() * 900000) + 100000;
    this.semilla = actualSeed;
    const rng = createRNG(actualSeed);

    let reparto;
    if (hands) {
      let acum = 0;
      for (let p = 0; p < 4; p++) {
        if (hands[p] < 0 || (hands[p] & ~FULL_DECK_MASK) || (acum & hands[p])) {
          throw new Error("Reparto personalizado inválido o con fichas duplicadas.");
        }
        acum |= hands[p];
      }
      reparto = [hands[0], hands[1], hands[2], hands[3]];
    } else {
      const mazo = Array.from({ length: 28 }, (_, i) => i);
      shuffleInPlace(mazo, rng);
      reparto = [0, 0, 0, 0];
      for (let i = 0; i < 28; i++) {
        reparto[Math.floor(i / 7)] |= 1 << mazo[i];
      }
    }

    let salidor;
    if (turnoInicial != null) {
      salidor = turnoInicial & 3;
      this.origenSalida = "manual";
    } else if (hands) {
      salidor = this.jugadorHumano;
      this.origenSalida = "manual";
    } else if (this.salidorActual == null) {
      // Inicio de un juego de 100 puntos: sorteo libre entre los 4 jugadores
      salidor = Math.floor(rng() * 4) & 3;
      this.origenSalida = "sorteo";
    } else {
      // Siguientes manos hasta 100 puntos: rota al jugador de la derecha ((salidor + 1) % 4)
      salidor = (this.salidorActual + 1) & 3;
      this.origenSalida = "rotacion";
    }

    this.salidorActual = salidor;
    this.manosIniciales = [...reparto];
    this.hands = [...reparto];
    this.handCounts = reparto.map((m) => popcount(m));
    this.analisisInicial = analizarRepartoCompleto(reparto, salidor);
    this.probabilidadesIniciales = null;
    this.cadenaMesa = [];
    this.extremoIzq = -1;
    this.extremoDer = -1;
    this.turnoActual = salidor;
    this.pasesConsecutivos = 0;
    this.numeroTurno = 0;
    this.estado = "en_curso";
    this.motivoFin = null;
    this.ganadorJugador = null;
    this.equipoGanador = null;
    this.puntajeFinal = null;
    this.historial = [];
    this.evaluacionesHumano = [];
    this.evaluacionesPorJugador = { 0: [], 1: [], 2: [], 3: [] };
  }

  obtenerJugadasLegales(jugador = null) {
    if (!this.enCurso) return [];
    const p = jugador == null ? this.turnoActual : jugador;
    const hand = this.hands[p];
    const jugadas = [];

    if (this.extremoIzq === -1) {
      for (const tid of maskToList(hand)) {
        const [a, b] = TILES[tid];
        jugadas.push({
          fichaId: tid,
          ficha: [a, b],
          lado: "centro",
          extremoJugado: -1,
          orientacion: [a, b],
          nuevoIzq: a,
          nuevoDer: b,
        });
      }
      return jugadas;
    }

    for (const tid of maskToList(hand)) {
      const [a, b] = TILES[tid];
      if (a === this.extremoIzq || b === this.extremoIzq) {
        const nuevoIzq = a === this.extremoIzq ? b : a;
        jugadas.push({
          fichaId: tid,
          ficha: [a, b],
          lado: "izquierda",
          extremoJugado: this.extremoIzq,
          orientacion: [nuevoIzq, this.extremoIzq],
          nuevoIzq,
          nuevoDer: this.extremoDer,
        });
      }
      if (a === this.extremoDer || b === this.extremoDer) {
        const nuevoDer = a === this.extremoDer ? b : a;
        jugadas.push({
          fichaId: tid,
          ficha: [a, b],
          lado: "derecha",
          extremoJugado: this.extremoDer,
          orientacion: [this.extremoDer, nuevoDer],
          nuevoIzq: this.extremoIzq,
          nuevoDer,
        });
      }
    }
    return jugadas;
  }

  obtenerOpcionesUnicas(jugador = null) {
    const vistas = new Set();
    const unicas = [];
    for (const j of this.obtenerJugadasLegales(jugador)) {
      const k = `${j.fichaId}:${j.extremoJugado}`;
      if (!vistas.has(k)) {
        vistas.add(k);
        unicas.push(j);
      }
    }
    return unicas;
  }

  tieneJugadaLegal(jugador = null) {
    return this.obtenerJugadasLegales(jugador).length > 0;
  }

  pasarTurno() {
    if (!this.enCurso) throw new Error("La partida no está en curso.");
    if (this.tieneJugadaLegal(this.turnoActual)) {
      throw new Error("El jugador tiene jugadas legales y no puede pasar.");
    }

    const jugador = this.turnoActual;
    this.pasesConsecutivos += 1;

    const evento = {
      indiceEvento: this.historial.length + 1,
      numeroTurno: null,
      jugador,
      esPaso: true,
      fichaId: null,
      orientacion: null,
      lado: "paso",
      extremoJugado: null,
      extremoIzq: this.extremoIzq,
      extremoDer: this.extremoDer,
      evaluacion: null,
      enunciadoTactico: "Paso forzoso",
    };
    this.historial.push(evento);

    if (this.pasesConsecutivos === 4) {
      const puntaje = evaluateTranca(this.hands);
      this._cerrarPartida("TRANCA", null, puntaje);
    } else {
      this.turnoActual = (this.turnoActual + 1) & 3;
    }

    return evento;
  }

  resolverJugadaLegal(fichaId, lado = null, extremo = null) {
    let candidatas = this.obtenerJugadasLegales().filter((j) => j.fichaId === fichaId);
    if (candidatas.length === 0) {
      throw new Error(`La ficha ${formatTile(fichaId)} no es jugable.`);
    }
    if (lado != null) {
      candidatas = candidatas.filter((j) => j.lado === lado);
    }
    if (extremo != null) {
      candidatas = candidatas.filter((j) => j.extremoJugado === extremo);
    }
    if (candidatas.length === 0) {
      throw new Error(`Jugada inválida para ${formatTile(fichaId)}.`);
    }
    return candidatas[0];
  }

  jugarFicha(fichaId, { lado = null, extremo = null, enunciadoIa = null, pesosMinimax = null } = {}) {
    if (!this.enCurso) throw new Error("La partida no está en curso.");
    const jugada = this.resolverJugadaLegal(fichaId, lado, extremo);

    const jugador = this.turnoActual;
    const proximoNumeroTurno = this.numeroTurno + 1;
    let evaluacion = null;
    let enunciadoTactico = enunciadoIa;
    let explicacionHumana = null;

    const snapshotAntes = {
      hands: [...this.hands],
      left: this.extremosCanonicos[0],
      right: this.extremosCanonicos[1],
      turn: jugador,
      passes: this.pasesConsecutivos,
      numeroTurno: proximoNumeroTurno,
      fichaHumana: jugada.fichaId,
      extremoHumano: jugada.extremoJugado,
    };

    if (this.humanSeats.has(jugador)) {
      const opcionesUnicasH = this.obtenerOpcionesUnicas(jugador);
      explicacionHumana = describirManiobraHumana(
        this.hands[jugador],
        jugador,
        jugada,
        this.extremoIzq,
        this.extremoDer,
        this.historial,
        opcionesUnicasH
      );
      enunciadoTactico = explicacionHumana.maniobraHumana;

      if (pesosMinimax) {
        evaluacion = this.construirEvaluacionHumana(snapshotAntes, pesosMinimax, explicacionHumana);
        this.registrarEvaluacionJugador(jugador, evaluacion);
      }
    }

    this.numeroTurno = proximoNumeroTurno;
    this.hands[jugador] ^= 1 << jugada.fichaId;
    this.handCounts = this.hands.map((m) => popcount(m));

    if (jugada.lado === "centro") {
      this.cadenaMesa = [jugada.orientacion];
    } else if (jugada.lado === "izquierda") {
      this.cadenaMesa.unshift(jugada.orientacion);
    } else {
      this.cadenaMesa.push(jugada.orientacion);
    }

    this.extremoIzq = jugada.nuevoIzq;
    this.extremoDer = jugada.nuevoDer;
    this.pasesConsecutivos = 0;

    const evento = {
      indiceEvento: this.historial.length + 1,
      numeroTurno: this.numeroTurno,
      jugador,
      esPaso: false,
      fichaId: jugada.fichaId,
      orientacion: jugada.orientacion,
      lado: jugada.lado,
      extremoJugado: jugada.extremoJugado,
      extremoIzq: this.extremoIzq,
      extremoDer: this.extremoDer,
      evaluacion,
      enunciadoTactico,
      explicacionHumana,
      snapshotAntes,
    };
    this.historial.push(evento);

    if (this.hands[jugador] === 0) {
      const puntaje = evaluateDomino(this.hands, jugador);
      this._cerrarPartida("DOMINO", jugador, puntaje);
    } else {
      this.turnoActual = (this.turnoActual + 1) & 3;
    }

    return evento;
  }

  registrarEvaluacionJugador(jugador, evalObj) {
    if (!this.evaluacionesPorJugador[jugador]) {
      this.evaluacionesPorJugador[jugador] = [];
    }
    this.evaluacionesPorJugador[jugador].push(evalObj);
    if (jugador === this.jugadorHumano) {
      this.evaluacionesHumano = this.evaluacionesPorJugador[jugador];
    }
  }

  construirEvaluacionHumana(snapshot, pesosMoves, explicacion) {
    const maximizing = isMaxPlayer(snapshot.turn);
    let best = pesosMoves[0];
    let humanMove = null;

    for (const m of pesosMoves) {
      if (maximizing ? m.peso > best.peso : m.peso < best.peso) {
        best = m;
      }
      if (m.tid === snapshot.fichaHumana && m.extremo === snapshot.extremoHumano) {
        humanMove = m;
      }
    }
    if (!humanMove) {
      humanMove = pesosMoves.find((m) => m.tid === snapshot.fichaHumana) || best;
    }

    const delta = Math.abs(best.peso - humanMove.peso);
    const opcionesLegales = pesosMoves.length;
    const clasificacion = clasificarJugada(delta, opcionesLegales);

    return {
      jugador: snapshot.turn,
      turno: snapshot.numeroTurno,
      opcionesLegales,
      fichaOptima: best.tid,
      extremoOptimo: best.extremo,
      pesoOptimo: best.peso,
      fichaHumana: snapshot.fichaHumana,
      extremoHumano: snapshot.extremoHumano,
      pesoHumano: humanMove.peso,
      delta,
      esOptima: delta === 0,
      clasificacion,
      maniobraHumana: explicacion?.maniobraHumana || "",
      jugadaTigre: explicacion?.jugadaTigre || "",
      consejoTigre: explicacion?.consejoTigre || "",
    };
  }

  elegirJugadaRobotTigre() {
    const jugador = this.turnoActual;
    const opciones = this.obtenerOpcionesUnicas(jugador);
    if (opciones.length === 0) return null;
    const [elegida, enunciado] = elegirJugadaTigre(
      this.hands[jugador],
      jugador,
      this.extremoIzq,
      this.extremoDer,
      this.historial,
      opciones
    );
    return { fichaId: elegida.fichaId, lado: elegida.lado, extremo: null, enunciado };
  }

  elegirJugadaRobotMinimax(pesosMoves) {
    const jugador = this.turnoActual;
    const maximizing = isMaxPlayer(jugador);
    let best = pesosMoves[0];
    for (let i = 1; i < pesosMoves.length; i++) {
      const cand = pesosMoves[i];
      if (maximizing) {
        if (
          cand.peso > best.peso ||
          (cand.peso === best.peso && TILE_PIPS[cand.tid] > TILE_PIPS[best.tid])
        ) {
          best = cand;
        }
      } else {
        if (
          cand.peso < best.peso ||
          (cand.peso === best.peso && TILE_PIPS[cand.tid] > TILE_PIPS[best.tid])
        ) {
          best = cand;
        }
      }
    }
    const signStr = best.peso >= 0 ? `+${best.peso}` : `${best.peso}`;
    return {
      fichaId: best.tid,
      lado: null,
      extremo: best.extremo,
      enunciado: `Minimax óptimo (${signStr} pts)`,
    };
  }

  _cerrarPartida(motivo, ganadorJugador, puntajeFinal) {
    this.estado = "finalizada";
    this.motivoFin = motivo;
    this.ganadorJugador = ganadorJugador;
    this.puntajeFinal = puntajeFinal;

    if (puntajeFinal > 0) {
      this.equipoGanador = "MAX";
      this.puntosPartidoMax += puntajeFinal;
    } else if (puntajeFinal < 0) {
      this.equipoGanador = "MIN";
      this.puntosPartidoMin += Math.abs(puntajeFinal);
    } else {
      this.equipoGanador = "EMPATE";
    }
    this.manosCompletadas += 1;
  }

  resumenPartida(perspectiveSeat = this.jugadorHumano) {
    const evals = this.evaluacionesPorJugador[perspectiveSeat] || [];
    const noForzados = evals.filter((e) => e.opcionesLegales > 1);
    const evaluados = noForzados.length;
    const aciertos = noForzados.filter((e) => e.esOptima).length;
    const precision = evaluados > 0 ? Number(((aciertos / evaluados) * 100).toFixed(1)) : 100.0;
    const deltaProm =
      evaluados > 0
        ? Number((noForzados.reduce((s, e) => s + e.delta, 0) / evaluados).toFixed(1))
        : 0.0;

    const viewerEsMax = isMaxPlayer(perspectiveSeat);
    const puntajeEquipoHumano =
      this.puntajeFinal == null ? 0 : viewerEsMax ? this.puntajeFinal : -this.puntajeFinal;

    return {
      semilla: this.semilla,
      motivoFin: this.motivoFin,
      ganadorJugador: this.ganadorJugador,
      equipoGanador: this.equipoGanador,
      puntajeFinal: this.puntajeFinal,
      puntajeEquipoHumano,
      sumaPuntosNosotros: viewerEsMax ? this.puntosPartidoMax : this.puntosPartidoMin,
      sumaPuntosEllos: viewerEsMax ? this.puntosPartidoMin : this.puntosPartidoMax,
      manosCompletadas: this.manosCompletadas,
      metaPuntos: this.metaPuntos,
      partidoTerminado: this.partidoTerminado,
      turnosEvaluados: evaluados,
      aciertosOptimos: aciertos,
      precisionSimple: precision,
      deltaPromedio: deltaProm,
      fichasRestantes: this.hands.map((m) => popcount(m)),
      tantosRestantes: this.hands.map((m) => handPips(m)),
      evaluacionesHumano: [...evals],
    };
  }

  /**
   * Exporta una instantánea segura para un invitado online en `viewerSeat`
   * (oculta las fichas de los demás asientos mientras la mano está en curso).
   */
  exportSnapshotForSeat(viewerSeat) {
    const revealAll = this.estado === "finalizada";
    const safeHistory = this.historial.map((ev) => ({
      indiceEvento: ev.indiceEvento,
      numeroTurno: ev.numeroTurno,
      jugador: ev.jugador,
      esPaso: ev.esPaso,
      fichaId: ev.fichaId,
      orientacion: ev.orientacion,
      lado: ev.lado,
      extremoJugado: ev.extremoJugado,
      extremoIzq: ev.extremoIzq,
      extremoDer: ev.extremoDer,
      enunciadoTactico: ev.enunciadoTactico,
      // Mostrar evaluación numérica al autor del movimiento o a todos al finalizar la mano
      evaluacion: revealAll || ev.jugador === viewerSeat ? ev.evaluacion : null,
    }));

    return {
      semilla: this.semilla,
      puntosPartidoMax: this.puntosPartidoMax,
      puntosPartidoMin: this.puntosPartidoMin,
      manosCompletadas: this.manosCompletadas,
      metaPuntos: this.metaPuntos,
      salidorActual: this.salidorActual,
      origenSalida: this.origenSalida,
      modosIa: { ...this.modosIa },
      cadenaMesa: [...this.cadenaMesa],
      extremoIzq: this.extremoIzq,
      extremoDer: this.extremoDer,
      turnoActual: this.turnoActual,
      pasesConsecutivos: this.pasesConsecutivos,
      numeroTurno: this.numeroTurno,
      estado: this.estado,
      motivoFin: this.motivoFin,
      ganadorJugador: this.ganadorJugador,
      equipoGanador: this.equipoGanador,
      puntajeFinal: this.puntajeFinal,
      mySeat: viewerSeat,
      myHandMask: this.hands[viewerSeat],
      myInitialHandMask: this.manosIniciales[viewerSeat],
      handCounts: this.hands.map((m) => popcount(m)),
      revealedHands: revealAll ? [...this.hands] : null,
      revealedInitialHands: revealAll ? [...this.manosIniciales] : null,
      analisisInicialFull: revealAll ? this.analisisInicial : null,
      probabilidadesIniciales: revealAll ? this.probabilidadesIniciales : null,
      historial: safeHistory,
      myEvaluations: this.evaluacionesPorJugador[viewerSeat] || [],
    };
  }

  applyRemoteSnapshot(snap) {
    this.isRemoteClient = true;
    this.jugadorHumano = snap.mySeat;
    this.humanSeats = new Set([snap.mySeat]);
    this.semilla = snap.semilla;
    this.puntosPartidoMax = snap.puntosPartidoMax;
    this.puntosPartidoMin = snap.puntosPartidoMin;
    this.manosCompletadas = snap.manosCompletadas;
    this.metaPuntos = snap.metaPuntos;
    this.salidorActual = snap.salidorActual;
    this.origenSalida = snap.origenSalida;
    this.modosIa = { ...snap.modosIa };
    this.cadenaMesa = [...snap.cadenaMesa];
    this.extremoIzq = snap.extremoIzq;
    this.extremoDer = snap.extremoDer;
    this.turnoActual = snap.turnoActual;
    this.pasesConsecutivos = snap.pasesConsecutivos;
    this.numeroTurno = snap.numeroTurno;
    this.estado = snap.estado;
    this.motivoFin = snap.motivoFin;
    this.ganadorJugador = snap.ganadorJugador;
    this.equipoGanador = snap.equipoGanador;
    this.puntajeFinal = snap.puntajeFinal;
    this.handCounts = [...snap.handCounts];

    if (snap.revealedHands) {
      this.hands = [...snap.revealedHands];
      this.manosIniciales = [...snap.revealedInitialHands];
      this.analisisInicial = snap.analisisInicialFull;
      this.probabilidadesIniciales = snap.probabilidadesIniciales;
    } else {
      this.hands = [0, 0, 0, 0];
      this.hands[snap.mySeat] = snap.myHandMask;
      this.manosIniciales = [0, 0, 0, 0];
      this.manosIniciales[snap.mySeat] = snap.myInitialHandMask;
      this.analisisInicial = {
        individual: {
          [snap.mySeat]: analizarManoIndividual(
            snap.myInitialHandMask,
            snap.salidorActual === snap.mySeat
          ),
        },
        parejas: null,
      };
      this.probabilidadesIniciales = null;
    }

    this.historial = snap.historial;
    this.evaluacionesPorJugador[snap.mySeat] = snap.myEvaluations || [];
    this.evaluacionesHumano = this.evaluacionesPorJugador[snap.mySeat];
  }
}
