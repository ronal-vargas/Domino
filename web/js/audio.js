// Sintetizador procedural Web Audio para efectos de sonido realistas sin archivos externos

class SoundFX {
  constructor() {
    this.ctx = null;
    this.enabled = localStorage.getItem("domino_sfx") !== "off";
  }

  _ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggle() {
    this.enabled = !this.enabled;
    localStorage.setItem("domino_sfx", this.enabled ? "on" : "off");
    if (this.enabled) this.playSelect();
    return this.enabled;
  }

  /** Sonido seco de ficha de marfil/madera golpeando la mesa */
  playTileClack(isDouble = false) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Ruido corto filtrado (impacto físico)
    const bufferSize = Math.floor(ctx.sampleRate * 0.045);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const out = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      out[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.22));
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(isDouble ? 1350 : 1650, now);
    filter.Q.setValueAtTime(2.6, now);

    const gainNoise = ctx.createGain();
    gainNoise.gain.setValueAtTime(isDouble ? 0.42 : 0.32, now);
    gainNoise.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    noise.connect(filter);
    filter.connect(gainNoise);
    gainNoise.connect(ctx.destination);
    noise.start(now);

    // Cuerpo resonante de madera
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(isDouble ? 240 : 295, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.055);

    const gainOsc = ctx.createGain();
    gainOsc.gain.setValueAtTime(isDouble ? 0.34 : 0.24, now);
    gainOsc.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    osc.connect(gainOsc);
    gainOsc.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  /** Toque suave al seleccionar ficha */
  playSelect() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.03);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  /** Doble toque en la madera cuando un jugador pasa */
  playPassKnock() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    [0, 0.11].forEach((offset) => {
      const t = ctx.currentTime + offset;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(175, t);
      osc.frequency.exponentialRampToValueAtTime(75, t + 0.065);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.22, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.075);
    });
  }

  /** Acorde corto de cierre de mano (victoria o derrota) */
  playHandEnd(won = true) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const notes = won ? [523.25, 659.25, 783.99, 1046.5] : [392.0, 349.23, 311.13];
    notes.forEach((freq, idx) => {
      const t = ctx.currentTime + idx * 0.075;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }
}

export const sfx = new SoundFX();
