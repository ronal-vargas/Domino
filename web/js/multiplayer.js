// Motor Multijugador P2P en Tiempo Real (WebRTC vía PeerJS)
// Soporta descubrimiento de mesas públicas (SALA-1..SALA-6), códigos directos,
// solicitud de asiento (Pareja / Derecha / Izquierda), aprobación por el anfitrión,
// reemplazo dinámico IA <-> Humano y chat en vivo.

const PEER_PREFIX = "domino-optimo-v1-";
export const PUBLIC_SLOTS = ["SALA-1", "SALA-2", "SALA-3", "SALA-4", "SALA-5", "SALA-6"];

let PeerClassPromise = null;

async function loadPeerClass() {
  if (!PeerClassPromise) {
    PeerClassPromise = import("https://esm.sh/peerjs@1.5.4")
      .then((m) => m.Peer || m.default)
      .catch(() =>
        import("https://cdn.jsdelivr.net/npm/peerjs@1.5.4/+esm").then((m) => m.Peer || m.default)
      );
  }
  return PeerClassPromise;
}

function nowTimeStr() {
  const d = new Date();
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function seatRelationToHostLabel(seat) {
  return {
    0: "Anfitrión (J0)",
    1: "Derecha del Anfitrión — Rival (J1)",
    2: "Compañero del Anfitrión — Pareja (J2)",
    3: "Izquierda del Anfitrión — Rival (J3)",
  }[seat];
}

export class MultiplayerManager {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.mode = "solo"; // "solo" | "host" | "guest"
    this.roomCode = null;
    this.peer = null;
    this.hostConn = null; // conexión del invitado hacia el anfitrión
    this.mySeat = 0;
    this.myName = "Jugador";

    // Solo en Host: estado de los 4 asientos absolutos (0 = Host, 1 = Der, 2 = Pareja, 3 = Izq)
    // type: "human" | "ai_open" | "ai_locked"
    this.seats = this._defaultSeats("Anfitrión");
    this.pendingRequests = []; // Array de { reqId, conn, playerName, desiredSeat, ts }
    this.chatMessages = [];
    this._reqSeq = 1;
  }

  _defaultSeats(hostName) {
    return {
      0: { seat: 0, type: "human", isHost: true, name: hostName, conn: null },
      1: { seat: 1, type: "ai_open", isHost: false, name: "IA", conn: null },
      2: { seat: 2, type: "ai_open", isHost: false, name: "IA", conn: null },
      3: { seat: 3, type: "ai_open", isHost: false, name: "IA", conn: null },
    };
  }

  get isOnline() {
    return this.mode === "host" || this.mode === "guest";
  }

  get isHost() {
    return this.mode === "host";
  }

  get isGuest() {
    return this.mode === "guest";
  }

  getPublicSeatsInfo() {
    const out = {};
    for (let s = 0; s < 4; s++) {
      const info = this.seats[s];
      out[s] = {
        seat: s,
        type: info.type,
        isHost: Boolean(info.isHost),
        name: info.name,
        available: info.type === "ai_open",
      };
    }
    return out;
  }

  getHumanSeatIndices() {
    const arr = [];
    for (let s = 0; s < 4; s++) {
      if (this.seats[s].type === "human") arr.push(s);
    }
    return arr;
  }

  getInviteUrl() {
    if (!this.roomCode) return window.location.href;
    const u = new URL(window.location.href);
    u.searchParams.set("mesa", this.roomCode);
    return u.toString();
  }

  // ====================================================================
  // 1. Crear Mesa como Anfitrión (auto-reclama SALA-1..SALA-6 o código)
  // ====================================================================

  async hostTable(hostName, preferredCode = null) {
    this.leaveRoom(false);
    this.myName = hostName;

    const Peer = await loadPeerClass();
    const candidates = preferredCode
      ? [preferredCode.toUpperCase()]
      : [
          ...PUBLIC_SLOTS,
          `M${Math.floor(100 + Math.random() * 900)}`,
          `M${Math.floor(100 + Math.random() * 900)}`,
        ];

    for (const code of candidates) {
      const claimed = await this._tryClaimHostId(Peer, code);
      if (claimed) {
        this.mode = "host";
        this.roomCode = code;
        this.mySeat = 0;
        this.seats = this._defaultSeats(hostName);
        this.pendingRequests = [];
        this.chatMessages = [];
        this._setupHostListeners();
        this.pushSystemChat(`Mesa ${code} abierta por ${hostName}. Puestos J1, J2 y J3 abiertos a invitados.`);
        if (this.cb.onRoomStateChange) this.cb.onRoomStateChange();
        return code;
      }
    }
    throw new Error("No se pudo registrar la sala en el servidor WebRTC. Intenta de nuevo.");
  }

  _tryClaimHostId(Peer, code) {
    return new Promise((resolve) => {
      const peerId = `${PEER_PREFIX}${code}`;
      const p = new Peer(peerId);
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { p.destroy(); } catch (_) {}
          resolve(false);
        }
      }, 4500);

      p.on("open", () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.peer = p;
          resolve(true);
        }
      });

      p.on("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          try { p.destroy(); } catch (_) {}
          if (err && err.type === "unavailable-id") {
            resolve(false);
          } else {
            resolve(false);
          }
        }
      });
    });
  }

  _setupHostListeners() {
    if (!this.peer) return;
    this.peer.on("connection", (conn) => {
      conn.on("data", (msg) => this._onHostReceiveData(conn, msg));
      conn.on("close", () => this._onHostConnClosed(conn));
      conn.on("error", () => this._onHostConnClosed(conn));
    });
  }

  _buildTableSummary() {
    const gameMeta = this.cb.getHostGameMeta ? this.cb.getHostGameMeta() : {};
    return {
      roomCode: this.roomCode,
      hostName: this.seats[0].name,
      seats: this.getPublicSeatsInfo(),
      openCount: [1, 2, 3].filter((s) => this.seats[s].type === "ai_open").length,
      humanCount: this.getHumanSeatIndices().length,
      ...gameMeta,
    };
  }

  _onHostReceiveData(conn, msg) {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "PROBE_TABLE") {
      conn.send({ type: "TABLE_SUMMARY", summary: this._buildTableSummary() });
      return;
    }

    if (msg.type === "JOIN_REQUEST") {
      const desiredSeat = Number(msg.desiredSeat);
      const guestName = String(msg.playerName || "Invitado").trim().slice(0, 22) || "Invitado";

      if (![1, 2, 3].includes(desiredSeat) || this.seats[desiredSeat].type !== "ai_open") {
        conn.send({
          type: "JOIN_REJECTED",
          reason: "Ese asiento ya no está disponible. Elige otro puesto libre.",
          summary: this._buildTableSummary(),
        });
        return;
      }

      // Evitar solicitudes duplicadas de la misma conexión
      this.pendingRequests = this.pendingRequests.filter((r) => r.conn !== conn);

      const reqObj = {
        reqId: this._reqSeq++,
        conn,
        playerName: guestName,
        desiredSeat,
        ts: Date.now(),
      };
      this.pendingRequests.push(reqObj);
      conn.send({ type: "JOIN_PENDING", desiredSeat, roomCode: this.roomCode });
      if (this.cb.onJoinRequestsChanged) this.cb.onJoinRequestsChanged([...this.pendingRequests]);
      return;
    }

    // Acciones de un jugador ya sentado
    const seatIdx = this._findSeatByConn(conn);
    if (seatIdx === -1) return;

    if (msg.type === "ACTION_PLAY") {
      if (this.cb.onGuestPlayMove) {
        this.cb.onGuestPlayMove(seatIdx, Number(msg.fichaId), msg.lado || null);
      }
    } else if (msg.type === "ACTION_PASS") {
      if (this.cb.onGuestPassTurn) {
        this.cb.onGuestPassTurn(seatIdx);
      }
    } else if (msg.type === "CHAT_SEND") {
      this._hostHandleChat(seatIdx, this.seats[seatIdx].name, msg.text);
    }
  }

  _findSeatByConn(conn) {
    for (const s of [1, 2, 3]) {
      if (this.seats[s].type === "human" && this.seats[s].conn === conn) return s;
    }
    return -1;
  }

  _onHostConnClosed(conn) {
    const beforeLen = this.pendingRequests.length;
    this.pendingRequests = this.pendingRequests.filter((r) => r.conn !== conn);
    if (this.pendingRequests.length !== beforeLen && this.cb.onJoinRequestsChanged) {
      this.cb.onJoinRequestsChanged([...this.pendingRequests]);
    }

    const seatIdx = this._findSeatByConn(conn);
    if (seatIdx !== -1) {
      const oldName = this.seats[seatIdx].name;
      this.seats[seatIdx] = { seat: seatIdx, type: "ai_open", isHost: false, name: "IA", conn: null };
      this.pushSystemChat(`${oldName} se desconectó. La IA retoma el asiento J${seatIdx}.`);
      this.broadcastSeatsAndState();
      if (this.cb.onSeatsChanged) this.cb.onSeatsChanged(this.getPublicSeatsInfo(), seatIdx);
    }
  }

  // Aprobación / Rechazo / Gestión de asientos por el Anfitrión
  approveJoinRequest(reqId) {
    if (!this.isHost) return;
    const idx = this.pendingRequests.findIndex((r) => r.reqId === reqId);
    if (idx === -1) return;
    const req = this.pendingRequests.splice(idx, 1)[0];

    if (this.seats[req.desiredSeat].type !== "ai_open") {
      try {
        req.conn.send({
          type: "JOIN_REJECTED",
          reason: "El asiento fue ocupado por otro jugador.",
          summary: this._buildTableSummary(),
        });
      } catch (_) {}
      if (this.cb.onJoinRequestsChanged) this.cb.onJoinRequestsChanged([...this.pendingRequests]);
      return;
    }

    this.seats[req.desiredSeat] = {
      seat: req.desiredSeat,
      type: "human",
      isHost: false,
      name: req.playerName,
      conn: req.conn,
    };

    // Rechazar otras solicitudes pendientes para el mismo asiento
    const othersSameSeat = this.pendingRequests.filter((r) => r.desiredSeat === req.desiredSeat);
    this.pendingRequests = this.pendingRequests.filter((r) => r.desiredSeat !== req.desiredSeat);
    for (const o of othersSameSeat) {
      try {
        o.conn.send({
          type: "JOIN_REJECTED",
          reason: "El anfitrión asignó ese asiento a otro invitado.",
          summary: this._buildTableSummary(),
        });
      } catch (_) {}
    }

    if (this.cb.onJoinRequestsChanged) this.cb.onJoinRequestsChanged([...this.pendingRequests]);
    if (this.cb.onSeatsChanged) this.cb.onSeatsChanged(this.getPublicSeatsInfo(), req.desiredSeat);

    const snapshot = this.cb.buildSnapshotForSeat
      ? this.cb.buildSnapshotForSeat(req.desiredSeat)
      : null;

    try {
      req.conn.send({
        type: "JOIN_ACCEPTED",
        roomCode: this.roomCode,
        assignedSeat: req.desiredSeat,
        seats: this.getPublicSeatsInfo(),
        snapshot,
        chatHistory: this.chatMessages,
      });
    } catch (_) {}

    this.pushSystemChat(`🎉 ${req.playerName} se sentó en J${req.desiredSeat} (${seatRelationToHostLabel(req.desiredSeat)}).`);
    this.broadcastSeatsAndState();
  }

  rejectJoinRequest(reqId) {
    if (!this.isHost) return;
    const idx = this.pendingRequests.findIndex((r) => r.reqId === reqId);
    if (idx === -1) return;
    const req = this.pendingRequests.splice(idx, 1)[0];
    try {
      req.conn.send({
        type: "JOIN_REJECTED",
        reason: "El anfitrión rechazó la solicitud.",
        summary: this._buildTableSummary(),
      });
    } catch (_) {}
    if (this.cb.onJoinRequestsChanged) this.cb.onJoinRequestsChanged([...this.pendingRequests]);
  }

  toggleSeatLock(seatIdx) {
    if (!this.isHost || ![1, 2, 3].includes(seatIdx)) return;
    const s = this.seats[seatIdx];
    if (s.type === "human") {
      // Devolver asiento a IA
      const kickedConn = s.conn;
      const oldName = s.name;
      this.seats[seatIdx] = { seat: seatIdx, type: "ai_open", isHost: false, name: "IA", conn: null };
      try {
        kickedConn.send({ type: "KICKED_TO_LOBBY", reason: "El anfitrión liberó el asiento a la IA." });
        kickedConn.close();
      } catch (_) {}
      this.pushSystemChat(`${oldName} dejó el asiento J${seatIdx} (reemplazado por IA).`);
    } else if (s.type === "ai_open") {
      s.type = "ai_locked";
    } else {
      s.type = "ai_open";
    }

    if (this.cb.onSeatsChanged) this.cb.onSeatsChanged(this.getPublicSeatsInfo(), seatIdx);
    this.broadcastSeatsAndState();
  }

  broadcastSeatsAndState(eventHint = null) {
    if (!this.isHost) return;
    const publicSeats = this.getPublicSeatsInfo();
    for (const s of [1, 2, 3]) {
      const info = this.seats[s];
      if (info.type === "human" && info.conn && info.conn.open) {
        const snapshot = this.cb.buildSnapshotForSeat ? this.cb.buildSnapshotForSeat(s) : null;
        try {
          info.conn.send({
            type: "GAME_STATE",
            seats: publicSeats,
            snapshot,
            eventHint,
          });
        } catch (_) {}
      }
    }
  }

  // ====================================================================
  // 2. Descubrimiento de Mesas Públicas e Ingreso como Invitado
  // ====================================================================

  async scanPublicTables(extraCodes = []) {
    const Peer = await loadPeerClass();
    const scanner = new Peer();

    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Tiempo agotado conectando a red WebRTC.")), 5000);
      scanner.on("open", () => {
        clearTimeout(t);
        resolve();
      });
      scanner.on("error", (err) => {
        clearTimeout(t);
        reject(err);
      });
    });

    const codesToProbe = [...new Set([...PUBLIC_SLOTS, ...extraCodes.map((c) => c.toUpperCase())])];
    const found = [];

    // Ignorar errores peer-unavailable de salas vacías durante el escaneo
    scanner.on("error", () => {});

    await Promise.all(
      codesToProbe.map(
        (code) =>
          new Promise((resolve) => {
            if (this.isHost && this.roomCode === code) {
              found.push(this._buildTableSummary());
              resolve();
              return;
            }
            const conn = scanner.connect(`${PEER_PREFIX}${code}`, { reliable: true });
            let done = false;
            const finish = () => {
              if (!done) {
                done = true;
                try { conn.close(); } catch (_) {}
                resolve();
              }
            };
            const timer = setTimeout(finish, 2100);

            conn.on("open", () => {
              conn.send({ type: "PROBE_TABLE" });
            });
            conn.on("data", (msg) => {
              if (msg && msg.type === "TABLE_SUMMARY" && msg.summary) {
                found.push(msg.summary);
                clearTimeout(timer);
                finish();
              }
            });
            conn.on("error", () => {
              clearTimeout(timer);
              finish();
            });
          })
      )
    );

    try { scanner.destroy(); } catch (_) {}
    found.sort((a, b) => a.roomCode.localeCompare(b.roomCode));
    return found;
  }

  async inspectSingleTable(roomCode) {
    const code = String(roomCode || "").trim().toUpperCase();
    if (!code) return null;
    const list = await this.scanPublicTables([code]);
    return list.find((t) => t.roomCode === code) || null;
  }

  async requestSeatAsGuest(roomCode, playerName, desiredSeat) {
    this.leaveRoom(false);
    const code = String(roomCode || "").trim().toUpperCase();
    this.myName = playerName;

    const Peer = await loadPeerClass();
    const peer = new Peer();

    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("No se pudo inicializar cliente WebRTC.")), 5000);
      peer.on("open", () => {
        clearTimeout(t);
        resolve();
      });
      peer.on("error", (e) => {
        clearTimeout(t);
        reject(e);
      });
    });

    this.peer = peer;

    return new Promise((resolve, reject) => {
      const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
      this.hostConn = conn;
      let handshakeDone = false;

      const timer = setTimeout(() => {
        if (!handshakeDone) {
          handshakeDone = true;
          this.leaveRoom(false);
          reject(new Error(`No se encontró ninguna mesa activa con código ${code}.`));
        }
      }, 6500);

      peer.on("error", (err) => {
        if (!handshakeDone && err && err.type === "peer-unavailable") {
          handshakeDone = true;
          clearTimeout(timer);
          this.leaveRoom(false);
          reject(new Error(`La mesa ${code} no está activa en este momento.`));
        }
      });

      conn.on("open", () => {
        conn.send({
          type: "JOIN_REQUEST",
          playerName,
          desiredSeat,
        });
      });

      conn.on("data", (msg) => {
        if (!msg || typeof msg !== "object") return;

        if (msg.type === "JOIN_PENDING") {
          clearTimeout(timer);
          handshakeDone = true;
          if (this.cb.onGuestWaitingApproval) {
            this.cb.onGuestWaitingApproval(code, desiredSeat);
          }
          resolve({ status: "pending" });
          return;
        }

        if (msg.type === "JOIN_REJECTED") {
          clearTimeout(timer);
          handshakeDone = true;
          const reason = msg.reason || "Solicitud rechazada.";
          this.leaveRoom(false);
          if (this.cb.onGuestRejected) this.cb.onGuestRejected(reason, msg.summary);
          resolve({ status: "rejected", reason });
          return;
        }

        if (msg.type === "JOIN_ACCEPTED") {
          this.mode = "guest";
          this.roomCode = msg.roomCode;
          this.mySeat = msg.assignedSeat;
          this.seats = msg.seats;
          this.chatMessages = msg.chatHistory || [];
          if (this.cb.onGuestAccepted) {
            this.cb.onGuestAccepted({
              roomCode: msg.roomCode,
              mySeat: msg.assignedSeat,
              seats: msg.seats,
              snapshot: msg.snapshot,
              chatHistory: this.chatMessages,
            });
          }
          return;
        }

        if (msg.type === "GAME_STATE") {
          this.seats = msg.seats;
          if (this.cb.onGuestStateUpdate) {
            this.cb.onGuestStateUpdate(msg.snapshot, msg.seats, msg.eventHint);
          }
          return;
        }

        if (msg.type === "CHAT_BROADCAST" && msg.message) {
          this.chatMessages.push(msg.message);
          if (this.chatMessages.length > 90) this.chatMessages.shift();
          if (this.cb.onChatMessage) this.cb.onChatMessage(msg.message);
          return;
        }

        if (msg.type === "KICKED_TO_LOBBY") {
          const reason = msg.reason || "La sesión en la mesa finalizó.";
          this.leaveRoom(true, reason);
        }
      });

      conn.on("close", () => {
        if (this.isGuest) {
          this.leaveRoom(true, "El anfitrión cerró la mesa o se perdió la conexión.");
        }
      });
    });
  }

  // Acciones enviadas por el invitado
  sendGuestPlay(fichaId, lado) {
    if (!this.isGuest || !this.hostConn || !this.hostConn.open) return;
    this.hostConn.send({ type: "ACTION_PLAY", fichaId, lado });
  }

  sendGuestPass() {
    if (!this.isGuest || !this.hostConn || !this.hostConn.open) return;
    this.hostConn.send({ type: "ACTION_PASS" });
  }

  // ====================================================================
  // 3. Chat en Vivo (Anfitrión + Invitados)
  // ====================================================================

  sendChat(text) {
    const clean = String(text || "").trim().slice(0, 240);
    if (!clean) return;

    if (this.mode === "solo") {
      const msg = {
        id: Date.now() + Math.random(),
        senderSeat: 0,
        senderName: this.myName,
        text: clean,
        time: nowTimeStr(),
        isSystem: false,
      };
      this.chatMessages.push(msg);
      if (this.cb.onChatMessage) this.cb.onChatMessage(msg);
      return;
    }

    if (this.isHost) {
      this._hostHandleChat(0, this.seats[0].name, clean);
    } else if (this.isGuest && this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: "CHAT_SEND", text: clean });
    }
  }

  pushSystemChat(text) {
    const msg = {
      id: Date.now() + Math.random(),
      senderSeat: -1,
      senderName: "Mesa",
      text,
      time: nowTimeStr(),
      isSystem: true,
    };
    this.chatMessages.push(msg);
    if (this.chatMessages.length > 90) this.chatMessages.shift();

    if (this.isHost) {
      this._broadcastChatMsg(msg);
    }
    if (this.cb.onChatMessage) this.cb.onChatMessage(msg);
  }

  _hostHandleChat(seatIdx, senderName, rawText) {
    const clean = String(rawText || "").trim().slice(0, 240);
    if (!clean) return;
    const msg = {
      id: Date.now() + Math.random(),
      senderSeat: seatIdx,
      senderName,
      text: clean,
      time: nowTimeStr(),
      isSystem: false,
    };
    this.chatMessages.push(msg);
    if (this.chatMessages.length > 90) this.chatMessages.shift();
    this._broadcastChatMsg(msg);
    if (this.cb.onChatMessage) this.cb.onChatMessage(msg);
  }

  _broadcastChatMsg(msg) {
    for (const s of [1, 2, 3]) {
      const info = this.seats[s];
      if (info.type === "human" && info.conn && info.conn.open) {
        try {
          info.conn.send({ type: "CHAT_BROADCAST", message: msg });
        } catch (_) {}
      }
    }
  }

  leaveRoom(notifyCallback = true, reason = null) {
    if (this.hostConn) {
      try { this.hostConn.close(); } catch (_) {}
      this.hostConn = null;
    }
    if (this.isHost) {
      for (const s of [1, 2, 3]) {
        if (this.seats[s]?.conn) {
          try { this.seats[s].conn.close(); } catch (_) {}
        }
      }
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch (_) {}
      this.peer = null;
    }
    this.mode = "solo";
    this.roomCode = null;
    this.mySeat = 0;
    this.pendingRequests = [];
    this.seats = this._defaultSeats(this.myName);

    if (notifyCallback && this.cb.onLeftRoom) {
      this.cb.onLeftRoom(reason);
    }
  }
}
