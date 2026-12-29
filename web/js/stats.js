const STORAGE_KEY = "domino_optimo_profile_v1";

const DEFAULT_PROFILE = {
  playerName: "",
  handsPlayed: 0,
  handsWon: 0,
  handsTied: 0,
  onlineHandsPlayed: 0,
  matchesPlayed: 0,
  matchesWon: 0,
  dominadas: 0,
  trancasWon: 0,
  totalPointsScored: 0,
  decisionsEvaluated: 0,
  optimalDecisions: 0,
  totalDelta: 0,
  lastRecordedKey: "",
};

export class PlayerStatsStore {
  constructor() {
    this.data = this._load();
  }

  _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_PROFILE };
      return { ...DEFAULT_PROFILE, ...JSON.parse(raw) };
    } catch (_) {
      return { ...DEFAULT_PROFILE };
    }
  }

  _save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (_) {
      // ignorar si el navegador bloquea almacenamiento
    }
  }

  getPlayerName() {
    if (!this.data.playerName) {
      const suffix = Math.floor(100 + Math.random() * 900);
      this.data.playerName = `Jugador_${suffix}`;
      this._save();
    }
    return this.data.playerName;
  }

  setPlayerName(name) {
    const clean = String(name || "").trim().slice(0, 22);
    if (!clean) return this.getPlayerName();
    this.data.playerName = clean;
    this._save();
    return clean;
  }

  recordHandFinished(resumen, { isOnline = false, mySeat = 0 } = {}) {
    const dedupKey = `${resumen.semilla}:${resumen.manosCompletadas}:${mySeat}`;
    if (this.data.lastRecordedKey === dedupKey) return;
    this.data.lastRecordedKey = dedupKey;

    this.data.handsPlayed += 1;
    if (isOnline) this.data.onlineHandsPlayed += 1;

    const pts = resumen.puntajeEquipoHumano || 0;
    if (pts > 0) {
      this.data.handsWon += 1;
      this.data.totalPointsScored += pts;
      if (resumen.motivoFin === "DOMINO" && resumen.ganadorJugador === mySeat) {
        this.data.dominadas += 1;
      } else if (resumen.motivoFin === "TRANCA") {
        this.data.trancasWon += 1;
      }
    } else if (pts === 0) {
      this.data.handsTied += 1;
    }

    if (resumen.turnosEvaluados > 0) {
      this.data.decisionsEvaluated += resumen.turnosEvaluados;
      this.data.optimalDecisions += resumen.aciertosOptimos;
      const sumDelta = (resumen.evaluacionesHumano || [])
        .filter((e) => e.opcionesLegales > 1)
        .reduce((s, e) => s + (e.delta || 0), 0);
      this.data.totalDelta += sumDelta;
    }

    if (resumen.partidoTerminado) {
      this.data.matchesPlayed += 1;
      if (resumen.sumaPuntosNosotros >= resumen.metaPuntos) {
        this.data.matchesWon += 1;
      }
    }

    this._save();
  }

  resetStats() {
    const keepName = this.data.playerName;
    this.data = { ...DEFAULT_PROFILE, playerName: keepName };
    this._save();
  }

  getSummary() {
    const d = this.data;
    const winPct = d.handsPlayed > 0 ? ((d.handsWon / d.handsPlayed) * 100).toFixed(1) : "0.0";
    const matchWinPct =
      d.matchesPlayed > 0 ? ((d.matchesWon / d.matchesPlayed) * 100).toFixed(1) : "0.0";
    const optPct =
      d.decisionsEvaluated > 0
        ? ((d.optimalDecisions / d.decisionsEvaluated) * 100).toFixed(1)
        : "100.0";
    const avgDelta =
      d.decisionsEvaluated > 0 ? (d.totalDelta / d.decisionsEvaluated).toFixed(1) : "0.0";

    return {
      ...d,
      winPct,
      matchWinPct,
      optPct,
      avgDelta,
    };
  }
}

export const statsStore = new PlayerStatsStore();
