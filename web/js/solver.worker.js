import { DominoSolver } from "./solver.js";
import { calcularProbabilidadesMano } from "./analisis.js";

const solver = new DominoSolver();

self.onmessage = (e) => {
  const { type, reqId, payload } = e.data;

  if (type === "RESET_TT") {
    solver.clear();
    self.postMessage({ type: "RESET_DONE", reqId });
    return;
  }

  if (type === "PRECALC_HAND") {
    solver.clear();
    const { hands, salidor, nSimulacionesMc } = payload;
    const result = calcularProbabilidadesMano(
      hands,
      salidor,
      solver,
      nSimulacionesMc ?? 160,
      (frac, msg) => {
        self.postMessage({ type: "PROGRESS", reqId, frac, msg });
      }
    );
    self.postMessage({ type: "PRECALC_RESULT", reqId, result });
    return;
  }

  if (type === "EVAL_MOVES") {
    const { hands, left, right, turn, passes } = payload;
    const moves = solver.evaluateMoves(hands, left, right, turn, passes);
    self.postMessage({
      type: "EVAL_RESULT",
      reqId,
      moves,
      nodesVisited: solver.nodesVisited,
    });
  }
};
