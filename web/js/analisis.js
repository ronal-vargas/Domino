import { TILES, formatTile, maskToList, createRNG, shuffleInPlace } from "./tiles.js";
import { evaluateDomino, evaluateTranca, isMaxPlayer } from "./rules.js";
import { elegirJugadaTigre } from "./tigre.js";

function makeOption(fichaId, lado, extremoJugado, orientacion, nuevoIzq, nuevoDer) {
  return {
    fichaId,
    ficha: TILES[fichaId],
    lado,
    extremoJugado,
    orientacion,
    nuevoIzq,
    nuevoDer,
  };
}

export function simularManoRapidaTigre(handsIniciales, salidor = 0, fichaAperturaForzada = null) {
  const hands = [handsIniciales[0], handsIniciales[1], handsIniciales[2], handsIniciales[3]];
  let extremoIzq = -1;
  let extremoDer = -1;
  let turn = salidor;
  let passes = 0;
  let numTurno = 0;
  const historial = [];

  while (true) {
    const hand = hands[turn];
    const opciones = [];

    if (extremoIzq === -1) {
      if (fichaAperturaForzada !== null && turn === salidor) {
        const [a, b] = TILES[fichaAperturaForzada];
        opciones.push(makeOption(fichaAperturaForzada, "centro", -1, [a, b], a, b));
      } else {
        for (const tid of maskToList(hand)) {
          const [a, b] = TILES[tid];
          opciones.push(makeOption(tid, "centro", -1, [a, b], a, b));
        }
      }
    } else {
      const vistas = new Set();
      for (const tid of maskToList(hand)) {
        const [a, b] = TILES[tid];
        if (a === extremoIzq || b === extremoIzq) {
          const k = (tid << 4) | extremoIzq;
          if (!vistas.has(k)) {
            vistas.add(k);
            const ni = a === extremoIzq ? b : a;
            opciones.push(makeOption(tid, "izquierda", extremoIzq, [ni, extremoIzq], ni, extremoDer));
          }
        }
        if (a === extremoDer || b === extremoDer) {
          const k = (tid << 4) | extremoDer;
          if (!vistas.has(k)) {
            vistas.add(k);
            const nd = a === extremoDer ? b : a;
            opciones.push(makeOption(tid, "derecha", extremoDer, [extremoDer, nd], extremoIzq, nd));
          }
        }
      }
    }

    if (opciones.length === 0) {
      passes++;
      historial.push({
        jugador: turn,
        esPaso: true,
        fichaId: null,
        orientacion: null,
        lado: "paso",
        extremoJugado: null,
        extremoIzq,
        extremoDer,
      });
      if (passes === 4) {
        return evaluateTranca(hands);
      }
      turn = (turn + 1) & 3;
      continue;
    }

    const elegida =
      opciones.length === 1
        ? opciones[0]
        : elegirJugadaTigre(hand, turn, extremoIzq, extremoDer, historial, opciones)[0];

    numTurno++;
    hands[turn] ^= 1 << elegida.fichaId;
    extremoIzq = elegida.nuevoIzq;
    extremoDer = elegida.nuevoDer;
    passes = 0;

    historial.push({
      numeroTurno: numTurno,
      jugador: turn,
      esPaso: false,
      fichaId: elegida.fichaId,
      orientacion: elegida.orientacion,
      lado: elegida.lado,
      extremoJugado: elegida.extremoJugado,
      extremoIzq,
      extremoDer,
    });

    if (hands[turn] === 0) {
      return evaluateDomino(hands, turn);
    }
    turn = (turn + 1) & 3;
  }
}

export function calcularProbabilidadesMano(
  hands,
  salidor = 0,
  solver,
  nSimulacionesMc = 160,
  onProgress = null
) {
  const t0 = performance.now();
  const signo = isMaxPlayer(salidor) ? 1 : -1;
  const fichasSalidor = maskToList(hands[salidor]);
  const nSalidas = Math.max(1, fichasSalidor.length);

  const report = (frac, msg) => {
    if (onProgress) onProgress(Math.max(0, Math.min(1, frac)), msg);
  };

  report(0.05, "Oráculo Minimax: calculando árbol exacto de las 7 salidas...");
  const rawMoves = solver.evaluateMoves(hands, -1, -1, salidor, 0, (idx, total, tid, val) => {
    const valH = val * signo;
    const signStr = valH >= 0 ? `+${valH}` : `${valH}`;
    report(
      0.05 + (idx / Math.max(1, total)) * 0.65,
      `Minimax: salida ${formatTile(tid)} → ${signStr} pts (${idx}/${total})`
    );
  });

  // Fase 2: Tigre en esta repartición
  report(0.74, "Tigre de Carayaca: simulando salidas en esta mesa...");
  const opsApertura = fichasSalidor.map((tid) =>
    makeOption(tid, "centro", -1, TILES[tid], TILES[tid][0], TILES[tid][1])
  );
  const [opTigrePref, razonSalidaTigre] = elegirJugadaTigre(
    hands[salidor],
    salidor,
    -1,
    -1,
    [],
    opsApertura
  );

  const resultadosTigreMesa = new Map();
  fichasSalidor.forEach((tid, i) => {
    const resMax = simularManoRapidaTigre(hands, salidor, tid);
    resultadosTigreMesa.set(tid, resMax * signo);
    if ((i + 1) % 3 === 0 || i + 1 === nSalidas) {
      report(0.74 + ((i + 1) / nSalidas) * 0.09, `Tigre en mesa: ${i + 1}/${nSalidas} salidas...`);
    }
  });

  // Fase 3: Monte Carlo con las 7 fichas del salidor fijas
  report(0.84, `Monte Carlo (0/${nSimulacionesMc}): estimando probabilidad real...`);
  const otras21 = [];
  for (let tid = 0; tid < 28; tid++) {
    if (!(hands[salidor] & (1 << tid))) otras21.push(tid);
  }
  const rng = createRNG(hands[salidor] ^ 0x5a3c9);
  const otrosJugadores = [0, 1, 2, 3].filter((p) => p !== salidor);

  let mcGanadas = 0;
  let mcPerdidas = 0;
  let mcEmpates = 0;
  let mcSumaPts = 0;

  for (let sim = 1; sim <= nSimulacionesMc; sim++) {
    shuffleInPlace(otras21, rng);
    const hSim = [0, 0, 0, 0];
    hSim[salidor] = hands[salidor];
    for (let k = 0; k < 21; k++) {
      hSim[otrosJugadores[Math.floor(k / 7)]] |= 1 << otras21[k];
    }
    const ptsH = simularManoRapidaTigre(hSim, salidor) * signo;
    mcSumaPts += ptsH;
    if (ptsH > 0) mcGanadas++;
    else if (ptsH < 0) mcPerdidas++;
    else mcEmpates++;
  }

  // Consolidación
  const pesosMmH = new Map();
  for (const m of rawMoves) {
    pesosMmH.set(m.tid, m.peso * signo);
  }

  let mejorTidMm = fichasSalidor[0];
  let mejorPesoMm = -9999;
  let peorTidMm = fichasSalidor[0];
  let peorPesoMm = 9999;
  let gananMm = 0;
  let pierdenMm = 0;
  let empatanMm = 0;
  let sumMm = 0;

  for (const [tid, w] of pesosMmH.entries()) {
    sumMm += w;
    if (w > mejorPesoMm) {
      mejorPesoMm = w;
      mejorTidMm = tid;
    }
    if (w < peorPesoMm) {
      peorPesoMm = w;
      peorTidMm = tid;
    }
    if (w > 0) gananMm++;
    else if (w < 0) pierdenMm++;
    else empatanMm++;
  }

  let gananTg = 0;
  let pierdenTg = 0;
  let empatanTg = 0;
  let sumTg = 0;
  for (const v of resultadosTigreMesa.values()) {
    sumTg += v;
    if (v > 0) gananTg++;
    else if (v < 0) pierdenTg++;
    else empatanTg++;
  }

  const pesoSalidaTigre = resultadosTigreMesa.get(opTigrePref.fichaId) ?? 0;

  const comparativaSalidas = [...pesosMmH.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([tid, wMm]) => ({
      fichaId: tid,
      fichaTxt: formatTile(tid),
      pesoMinimax: wMm,
      pesoTigre: resultadosTigreMesa.get(tid) ?? 0,
      esOptimaMinimax: wMm === mejorPesoMm,
      esSalidaTigre: tid === opTigrePref.fichaId,
    }));

  const elapsed = Number(((performance.now() - t0) / 1000).toFixed(2));
  report(1.0, `Análisis completado en ${elapsed}s`);

  const fmtSigned = (v) => (v > 0 ? `+${v}` : `${v}`);

  return {
    salidor,
    rawOpeningMoves: rawMoves,
    nodesVisited: solver.nodesVisited,
    tiempoCalculoS: elapsed,
    minimax: {
      mejorFichaId: mejorTidMm,
      mejorFichaTxt: formatTile(mejorTidMm),
      mejorPeso: mejorPesoMm,
      peorFichaTxt: formatTile(peorTidMm),
      peorPeso: peorPesoMm,
      promedioSalidas: Number((sumMm / nSalidas).toFixed(1)),
      salidasGanadoras: gananMm,
      salidasPerdedoras: pierdenMm,
      salidasEmpate: empatanMm,
      totalSalidas: nSalidas,
      pctGanarSalidas: Number(((gananMm / nSalidas) * 100).toFixed(1)),
      pctPerderSalidas: Number(((pierdenMm / nSalidas) * 100).toFixed(1)),
      pctEmpateSalidas: Number(((empatanMm / nSalidas) * 100).toFixed(1)),
      veredicto:
        mejorPesoMm > 0
          ? `GANABLE (${fmtSigned(mejorPesoMm)} pts)`
          : mejorPesoMm < 0
          ? `PERDIDA (${fmtSigned(mejorPesoMm)} pts)`
          : "EMPATE (0 pts)",
    },
    tigreMesa: {
      salidaFichaId: opTigrePref.fichaId,
      salidaFichaTxt: formatTile(opTigrePref.fichaId),
      razonSalida: razonSalidaTigre,
      pesoSalidaElegida: pesoSalidaTigre,
      promedioSalidas: Number((sumTg / nSalidas).toFixed(1)),
      salidasGanadoras: gananTg,
      salidasPerdedoras: pierdenTg,
      salidasEmpate: empatanTg,
      totalSalidas: nSalidas,
      pctGanarSalidas: Number(((gananTg / nSalidas) * 100).toFixed(1)),
      pctPerderSalidas: Number(((pierdenTg / nSalidas) * 100).toFixed(1)),
      pctEmpateSalidas: Number(((empatanTg / nSalidas) * 100).toFixed(1)),
      veredicto:
        pesoSalidaTigre > 0
          ? `GANA (${fmtSigned(pesoSalidaTigre)} pts)`
          : pesoSalidaTigre < 0
          ? `PIERDE (${fmtSigned(pesoSalidaTigre)} pts)`
          : "EMPATE (0 pts)",
    },
    tigreMontecarlo: {
      simulaciones: nSimulacionesMc,
      ganadas: mcGanadas,
      perdidas: mcPerdidas,
      empates: mcEmpates,
      pctGanar: Number(((mcGanadas / nSimulacionesMc) * 100).toFixed(1)),
      pctPerder: Number(((mcPerdidas / nSimulacionesMc) * 100).toFixed(1)),
      pctEmpate: Number(((mcEmpates / nSimulacionesMc) * 100).toFixed(1)),
      promedioPts: Number((mcSumaPts / nSimulacionesMc).toFixed(1)),
    },
    comparativaSalidas,
  };
}
