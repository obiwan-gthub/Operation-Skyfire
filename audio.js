const clamp = (value, min, max, fallback = min) => {
  const number = Number(value);
  return Math.min(max, Math.max(min, Number.isFinite(number) ? number : fallback));
};

const midiToFrequency = (note) => 440 * Math.pow(2, (note - 69) / 12);

/** Bus audio procédural, créé uniquement après un geste utilisateur. */
export class AudioBus {
  constructor() {
    this._ctx = null;
    this._master = null;
    this._sfx = null;
    this._music = null;
    this._compressor = null;
    this._noiseBuffer = null;
    this._engineNodes = null;
    this._voices = new Set();
    this._muted = false;
    this._destroyed = false;
    this._unavailable = false;
    this._engineState = { speed: 0, throttle: 0.7, boost: false, active: false };
    this._musicNext = 0;
    this._musicStep = 0;
    this._lastEffect = Object.create(null);
  }

  async unlock() {
    if (this._destroyed) return false;

    let building = false;
    try {
      if (!this._ctx) {
        const scope = typeof window !== "undefined" ? window : globalThis;
        const Context = scope.AudioContext || scope.webkitAudioContext;
        if (!Context) {
          this._unavailable = true;
          return false;
        }

        building = true;
        this._ctx = new Context();
        this._buildGraph();
        building = false;
      }

      const ctx = this._ctx;
      if (ctx.state === "suspended" || ctx.state === "interrupted") {
        await ctx.resume();
      }
      if (this._destroyed || ctx.state !== "running") return false;

      this._unavailable = false;
      this._musicNext = 0;
      this._applyMute();
      this._applyEngine();
      return true;
    } catch (_) {
      // Un nouvel appel à unlock peut être fait au prochain geste utilisateur.
      if (building) this._closeContext();
      return false;
    }
  }

  setMuted(muted) {
    this._muted = Boolean(muted);
    this._applyMute();
  }

  toggleMuted() {
    this.setMuted(!this._muted);
    return this._muted;
  }

  get muted() {
    return this._muted;
  }

  setEngine({ speed = 0, throttle = 0.7, boost = false, active = false } = {}) {
    this._engineState = {
      speed: clamp(Math.abs(Number(speed) || 0), 0, 1),
      throttle: clamp(throttle, 0, 1, 0.7),
      boost: Boolean(boost),
      active: Boolean(active),
    };
    this._applyEngine();
  }

  update({ running = false, danger = 0 } = {}) {
    if (!this._isRunning()) return;

    const ctx = this._ctx;
    const now = ctx.currentTime;
    const tension = clamp(danger, 0, 1);
    const playing = Boolean(running) && !this._muted;

    this._ramp(this._music.gain, playing ? 0.2 + tension * 0.035 : 0, 0.12);
    if (!playing) {
      this._musicNext = 0;
      return;
    }

    // Scheduler lookahead appelé par la boucle de jeu, sans minuterie.
    if (!this._musicNext || this._musicNext < now - 0.1 || this._musicNext > now + 1) {
      this._musicNext = now + 0.04;
    }

    const horizon = now + 0.14;
    let count = 0;
    while (this._musicNext < horizon && count < 4) {
      const stepDuration = 60 / 96 / 2 - tension * 0.025;
      this._scheduleMusicStep(this._musicStep, this._musicNext, stepDuration, tension);
      this._musicNext += stepDuration;
      this._musicStep += 1;
      count += 1;
    }
  }

  blip(freq, duration) {
    this._tone({
      frequency: clamp(freq, 40, 5000, 440),
      endFrequency: clamp(freq, 40, 5000, 440),
      duration: clamp(duration, 0.015, 1, 0.08),
      volume: 0.055,
      type: "square",
    });
  }

  boom(volume = 1) {
    if (!this._allowEffect("boom", 0.035)) return;
    const level = clamp(volume, 0, 1.5, 1);
    if (level <= 0) return;

    this._noise({
      duration: 0.8,
      volume: 0.3 * level,
      filterType: "lowpass",
      filterFrequency: 1000,
      endFilterFrequency: 90,
      attack: 0.004,
      playbackRate: 0.8 + Math.random() * 0.2,
    });
    this._tone({
      frequency: 72,
      endFrequency: 30,
      duration: 0.48,
      volume: 0.12 * level,
      type: "sine",
      attack: 0.006,
    });
  }

  launch() {
    if (!this._allowEffect("launch", 0.12)) return;
    this._noise({
      duration: 0.62,
      volume: 0.13,
      filterType: "bandpass",
      filterFrequency: 160,
      endFilterFrequency: 1900,
      attack: 0.035,
    });
    this._tone({
      frequency: 85,
      endFrequency: 410,
      duration: 0.46,
      volume: 0.065,
      type: "sawtooth",
      filterFrequency: 1200,
      attack: 0.025,
    });
  }

  shot() {
    if (!this._allowEffect("shot", 0.025)) return;
    this._tone({
      frequency: 760,
      endFrequency: 125,
      duration: 0.115,
      volume: 0.09,
      type: "sawtooth",
      filterFrequency: 2400,
      attack: 0.002,
    });
    this._noise({
      duration: 0.075,
      volume: 0.065,
      filterType: "highpass",
      filterFrequency: 1300,
      endFilterFrequency: 650,
      attack: 0.002,
    });
  }

  lock() {
    if (!this._allowEffect("lock", 0.08)) return;
    const now = this._ctx.currentTime;
    this._tone({ frequency: 880, duration: 0.075, volume: 0.05, type: "sine", when: now });
    this._tone({ frequency: 1320, duration: 0.1, volume: 0.05, type: "sine", when: now + 0.085 });
  }

  warning() {
    if (!this._allowEffect("warning", 0.3)) return;
    const now = this._ctx.currentTime;
    this._tone({ frequency: 620, duration: 0.12, volume: 0.06, type: "square", when: now });
    this._tone({ frequency: 440, duration: 0.14, volume: 0.055, type: "square", when: now + 0.15 });
  }

  wave() {
    if (!this._allowEffect("wave", 0.12)) return;
    const now = this._ctx.currentTime;
    [330, 440, 660].forEach((frequency, index) => {
      this._tone({
        frequency,
        endFrequency: frequency * 1.04,
        duration: 0.18,
        volume: 0.045,
        type: "triangle",
        when: now + index * 0.09,
      });
    });
  }

  ui() {
    if (!this._allowEffect("ui", 0.025)) return;
    this._tone({
      frequency: 520,
      endFrequency: 680,
      duration: 0.045,
      volume: 0.035,
      type: "sine",
      attack: 0.003,
    });
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._closeContext();
    this._lastEffect = Object.create(null);
  }

  _buildGraph() {
    const ctx = this._ctx;
    const master = ctx.createGain();
    const sfx = ctx.createGain();
    const music = ctx.createGain();
    const compressor = ctx.createDynamicsCompressor();

    master.gain.value = 0;
    sfx.gain.value = 0.8;
    music.gain.value = 0;
    compressor.threshold.value = -18;
    compressor.knee.value = 16;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.2;

    sfx.connect(compressor);
    music.connect(compressor);
    compressor.connect(master);
    master.connect(ctx.destination);

    this._master = master;
    this._sfx = sfx;
    this._music = music;
    this._compressor = compressor;
    this._noiseBuffer = this._makeNoiseBuffer();
    this._buildEngine();
  }

  _makeNoiseBuffer() {
    const ctx = this._ctx;
    const length = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  _buildEngine() {
    const ctx = this._ctx;
    const now = ctx.currentTime;
    const out = ctx.createGain();
    const toneFilter = ctx.createBiquadFilter();
    const oscillatorA = ctx.createOscillator();
    const oscillatorB = ctx.createOscillator();
    const gainA = ctx.createGain();
    const gainB = ctx.createGain();
    const noise = ctx.createBufferSource();
    const noiseFilter = ctx.createBiquadFilter();
    const noiseGain = ctx.createGain();

    out.gain.value = 0;
    toneFilter.type = "lowpass";
    toneFilter.frequency.value = 300;
    toneFilter.Q.value = 0.7;
    oscillatorA.type = "sawtooth";
    oscillatorB.type = "triangle";
    oscillatorA.frequency.value = 48;
    oscillatorB.frequency.value = 96;
    oscillatorB.detune.value = 5;
    gainA.gain.value = 0.32;
    gainB.gain.value = 0.28;

    noise.buffer = this._noiseBuffer;
    noise.loop = true;
    noiseFilter.type = "bandpass";
    noiseFilter.frequency.value = 220;
    noiseFilter.Q.value = 0.6;
    noiseGain.gain.value = 0.14;

    oscillatorA.connect(gainA).connect(toneFilter);
    oscillatorB.connect(gainB).connect(toneFilter);
    toneFilter.connect(out);
    noise.connect(noiseFilter).connect(noiseGain).connect(out);
    out.connect(this._sfx);

    oscillatorA.start(now);
    oscillatorB.start(now);
    noise.start(now, Math.random() * this._noiseBuffer.duration);

    this._engineNodes = {
      sources: [oscillatorA, oscillatorB, noise],
      nodes: [oscillatorA, oscillatorB, gainA, gainB, toneFilter, noise, noiseFilter, noiseGain, out],
      oscillatorA,
      oscillatorB,
      toneFilter,
      noiseFilter,
      noiseGain,
      out,
    };
  }

  _applyEngine() {
    if (!this._isRunning() || !this._engineNodes) return;
    const nodes = this._engineNodes;
    const { speed, throttle, boost, active } = this._engineState;
    const extra = boost ? 1 : 0;
    const base = 42 + speed * 55 + throttle * 28 + extra * 22;

    this._ramp(nodes.oscillatorA.frequency, base, 0.08);
    this._ramp(nodes.oscillatorB.frequency, base * 2.02, 0.08);
    this._ramp(nodes.toneFilter.frequency, 260 + speed * 900 + throttle * 420 + extra * 500, 0.1);
    this._ramp(nodes.noiseFilter.frequency, 150 + speed * 750 + throttle * 280 + extra * 400, 0.1);
    this._ramp(nodes.noiseGain.gain, 0.1 + throttle * 0.1 + extra * 0.06, 0.1);
    this._ramp(nodes.out.gain, active ? 0.055 + throttle * 0.025 + extra * 0.015 : 0, active ? 0.08 : 0.04);
  }

  _applyMute() {
    if (!this._ctx || !this._master || this._ctx.state === "closed") return;
    this._ramp(this._master.gain, this._muted ? 0 : 0.72, 0.035);
  }

  _scheduleMusicStep(step, when, stepDuration, danger) {
    const bus = this._music;
    const bassNotes = [33, 33, 36, 31, 29, 29, 32, 31];
    const bass = midiToFrequency(bassNotes[step % bassNotes.length]);

    this._tone({
      frequency: bass,
      endFrequency: bass * 0.995,
      duration: stepDuration * 0.86,
      volume: 0.075,
      type: "sawtooth",
      filterFrequency: 250 + danger * 180,
      when,
      attack: 0.008,
      bus,
    });

    if (step % 4 === 0) {
      this._tone({
        frequency: 108,
        endFrequency: 42,
        duration: 0.16,
        volume: 0.13,
        type: "sine",
        when,
        attack: 0.003,
        bus,
      });
    }

    if (step % 2 === 1) {
      this._noise({
        duration: 0.045,
        volume: 0.032,
        filterType: "highpass",
        filterFrequency: 4800,
        when,
        attack: 0.002,
        playbackRate: 1.4,
        bus,
      });
    }

    if (step % 8 === 0) {
      const chords = [
        [57, 60, 64],
        [53, 57, 60],
        [55, 59, 62],
        [52, 55, 59],
      ];
      const chord = chords[Math.floor(step / 8) % chords.length];
      chord.forEach((note) => {
        this._tone({
          frequency: midiToFrequency(note),
          duration: stepDuration * 7.4,
          volume: 0.022,
          type: "triangle",
          filterFrequency: 1050,
          when,
          attack: 0.12,
          bus,
        });
      });
    }
  }

  _tone({
    frequency = 440,
    endFrequency = frequency,
    duration = 0.1,
    volume = 0.05,
    type = "sine",
    when,
    attack = 0.005,
    filterFrequency = 0,
    bus = this._sfx,
  } = {}) {
    if (!this._isRunning() || !bus || this._voices.size >= 48 || volume <= 0) return;

    const ctx = this._ctx;
    const start = Math.max(ctx.currentTime, Number.isFinite(when) ? when : ctx.currentTime);
    const length = clamp(duration, 0.01, 4, 0.1);
    const end = start + length;
    let oscillator;
    let gain;
    let filter;
    let voice;

    try {
      oscillator = ctx.createOscillator();
      gain = ctx.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(clamp(frequency, 20, 12000, 440), start);
      oscillator.frequency.exponentialRampToValueAtTime(clamp(endFrequency, 20, 12000, 440), end);

      if (filterFrequency > 0) {
        filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = clamp(filterFrequency, 30, ctx.sampleRate * 0.45, 1000);
        oscillator.connect(filter).connect(gain);
      } else {
        oscillator.connect(gain);
      }
      gain.connect(bus);
      this._setEnvelope(gain.gain, start, end, attack, clamp(volume, 0, 0.35));

      const nodes = filter ? [oscillator, filter, gain] : [oscillator, gain];
      voice = this._trackVoice(oscillator, nodes);
      oscillator.start(start);
      oscillator.stop(end + 0.025);
    } catch (_) {
      if (voice) this._releaseVoice(voice);
      else [oscillator, filter, gain].forEach((node) => this._disconnect(node));
    }
  }

  _noise({
    duration = 0.1,
    volume = 0.05,
    filterType = "lowpass",
    filterFrequency = 1000,
    endFilterFrequency = filterFrequency,
    when,
    attack = 0.005,
    playbackRate = 1,
    bus = this._sfx,
  } = {}) {
    if (!this._isRunning() || !this._noiseBuffer || !bus || this._voices.size >= 48 || volume <= 0) return;

    const ctx = this._ctx;
    const start = Math.max(ctx.currentTime, Number.isFinite(when) ? when : ctx.currentTime);
    const length = clamp(duration, 0.01, 1.8, 0.1);
    const end = start + length;
    let source;
    let filter;
    let gain;
    let voice;

    try {
      source = ctx.createBufferSource();
      filter = ctx.createBiquadFilter();
      gain = ctx.createGain();
      source.buffer = this._noiseBuffer;
      source.playbackRate.value = clamp(playbackRate, 0.25, 3, 1);
      filter.type = filterType;
      filter.frequency.setValueAtTime(clamp(filterFrequency, 30, ctx.sampleRate * 0.45, 1000), start);
      filter.frequency.exponentialRampToValueAtTime(
        clamp(endFilterFrequency, 30, ctx.sampleRate * 0.45, 1000),
        end,
      );
      filter.Q.value = filterType === "bandpass" ? 0.8 : 0.5;

      source.connect(filter).connect(gain).connect(bus);
      this._setEnvelope(gain.gain, start, end, attack, clamp(volume, 0, 0.45));

      voice = this._trackVoice(source, [source, filter, gain]);
      const consumed = Math.min(this._noiseBuffer.duration, length * source.playbackRate.value);
      const maxOffset = Math.max(0, this._noiseBuffer.duration - consumed - 0.01);
      source.start(start, Math.random() * maxOffset);
      source.stop(end + 0.025);
    } catch (_) {
      if (voice) this._releaseVoice(voice);
      else [source, filter, gain].forEach((node) => this._disconnect(node));
    }
  }

  _setEnvelope(param, start, end, attack, peak) {
    const attackEnd = Math.min(end, start + clamp(attack, 0.001, 0.3, 0.005));
    param.setValueAtTime(0, start);
    param.linearRampToValueAtTime(Math.max(0.0001, peak), attackEnd);
    param.exponentialRampToValueAtTime(0.0001, end);
  }

  _trackVoice(source, nodes) {
    const voice = { source, nodes };
    this._voices.add(voice);
    source.onended = () => this._releaseVoice(voice);
    return voice;
  }

  _releaseVoice(voice) {
    if (!this._voices.has(voice)) return;
    this._voices.delete(voice);
    voice.source.onended = null;
    voice.nodes.forEach((node) => this._disconnect(node));
  }

  _allowEffect(name, cooldown) {
    if (!this._isRunning()) return false;
    const now = this._ctx.currentTime;
    if (now - (this._lastEffect[name] ?? -Infinity) < cooldown) return false;
    this._lastEffect[name] = now;
    return true;
  }

  _ramp(param, value, duration = 0.03) {
    if (!param || !this._ctx || this._ctx.state === "closed") return;
    try {
      const now = this._ctx.currentTime;
      const target = Number.isFinite(value) ? value : 0;
      if (typeof param.cancelAndHoldAtTime === "function") {
        param.cancelAndHoldAtTime(now);
      } else {
        const current = param.value;
        param.cancelScheduledValues(now);
        param.setValueAtTime(current, now);
      }
      param.linearRampToValueAtTime(target, now + Math.max(0.005, duration));
    } catch (_) {
      // Les changements de contexte ne doivent jamais interrompre le jeu.
    }
  }

  _isRunning() {
    return Boolean(
      !this._destroyed && this._ctx && this._master && this._ctx.state === "running",
    );
  }

  _disconnect(node) {
    if (!node) return;
    try {
      node.disconnect();
    } catch (_) {
      // Un nœud peut déjà être déconnecté.
    }
  }

  _closeContext() {
    const ctx = this._ctx;

    Array.from(this._voices).forEach((voice) => {
      try {
        voice.source.stop();
      } catch (_) {
        // La source peut déjà être terminée.
      }
      this._releaseVoice(voice);
    });

    if (this._engineNodes) {
      this._engineNodes.sources.forEach((source) => {
        try {
          source.stop();
        } catch (_) {
          // La source peut déjà être arrêtée.
        }
      });
      this._engineNodes.nodes.forEach((node) => this._disconnect(node));
    }

    [this._sfx, this._music, this._compressor, this._master].forEach((node) => this._disconnect(node));
    if (ctx && ctx.state !== "closed") {
      try {
        const closing = ctx.close();
        if (closing && typeof closing.catch === "function") closing.catch(() => {});
      } catch (_) {
        // Rien à faire si le navigateur refuse la fermeture.
      }
    }

    this._ctx = null;
    this._master = null;
    this._sfx = null;
    this._music = null;
    this._compressor = null;
    this._noiseBuffer = null;
    this._engineNodes = null;
    this._musicNext = 0;
  }
}

export default AudioBus;
