/* Offline Web Audio API sound effects + background quiz music synthesizer */

const AMBIENT_CHORDS = [
  [220.0, 261.63, 329.63, 440.0], // Am
  [174.61, 220.0, 261.63, 349.23], // F
  [261.63, 329.63, 392.0, 523.25], // C
  [196.0, 246.94, 293.66, 392.0], // G
];

const TENSION_NOTES = [110.0, 110.0, 130.81, 110.0, 146.83, 130.81, 110.0, 164.81];

class SoundFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.musicEnabled = false;
    this.musicMode = "ambient"; // 'ambient' | 'tension'
    this._musicTimer = null;
    this._step = 0;
    this._musicGain = null;
  }

  _ensureCtx(ignoreMute = false) {
    if (!ignoreMute && this.muted) return null;
    if (!this.ctx && typeof window !== "undefined") {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    if (this.ctx && !this._musicGain) {
      this._musicGain = this.ctx.createGain();
      this._musicGain.gain.value = 0.22;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 950;
      this._musicGain.connect(filter);
      filter.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  unlock() {
    const ctx = this._ensureCtx(true);
    return ctx && ctx.state === "running";
  }

  _tone(freq, duration, type = "sine", volume = 0.25, delay = 0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  _musicTone(freq, duration, type = "triangle", volume = 0.16, delay = 0) {
    if (!this.musicEnabled) return;
    const ctx = this._ensureCtx(true);
    if (!ctx || !this._musicGain) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this._musicGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  _tickStep() {
    if (!this.musicEnabled) return;
    const step = this._step;
    this._step += 1;

    if (this.musicMode === "tension") {
      // Exciting quiz countdown / buzzer open groove
      const bass = TENSION_NOTES[step % TENSION_NOTES.length];
      this._musicTone(bass, 0.22, "sawtooth", 0.15);
      if (step % 2 === 0) {
        this._musicTone(bass * 2, 0.12, "triangle", 0.12);
      } else {
        this._musicTone(660, 0.06, "sine", 0.08);
      }
      return;
    }

    // Calm pleasant game-show ambient groove (8 steps per chord bar)
    const bar = Math.floor(step / 8) % AMBIENT_CHORDS.length;
    const beat = step % 8;
    const chord = AMBIENT_CHORDS[bar];

    if (beat === 0) {
      // Warm chord pad
      this._musicTone(chord[0] / 2, 1.9, "sine", 0.22);
      this._musicTone(chord[1], 1.7, "triangle", 0.1);
      this._musicTone(chord[2], 1.7, "triangle", 0.09);
    }

    // Soft marimba-style arpeggio pluck
    const arpNote = chord[(beat % 3) + 1];
    this._musicTone(arpNote, 0.28, "triangle", beat % 2 === 0 ? 0.14 : 0.09);
    if (beat === 4) {
      this._musicTone(chord[0] / 2, 0.7, "sine", 0.15);
    }
  }

  startMusic() {
    this.musicEnabled = true;
    this._ensureCtx(true);
    if (this._musicTimer) return;
    this._tickStep();
    this._musicTimer = setInterval(() => this._tickStep(), 280);
  }

  stopMusic() {
    this.musicEnabled = false;
    if (this._musicTimer) {
      clearInterval(this._musicTimer);
      this._musicTimer = null;
    }
  }

  setMusicMode(mode) {
    this.musicMode = mode === "tension" ? "tension" : "ambient";
  }

  playBuzz() {
    this._tone(660, 0.14, "sawtooth", 0.26, 0);
    this._tone(880, 0.24, "triangle", 0.32, 0.06);
  }

  playCorrect() {
    // Celebratory KBC-style ascending fanfare + warm chord
    this._tone(523.25, 0.16, "triangle", 0.28, 0);
    this._tone(659.25, 0.16, "triangle", 0.28, 0.09);
    this._tone(783.99, 0.18, "triangle", 0.3, 0.18);
    this._tone(1046.5, 0.48, "triangle", 0.34, 0.27);
    this._tone(523.25, 0.48, "sine", 0.22, 0.27);
    this._tone(783.99, 0.48, "sine", 0.2, 0.27);
  }

  playWrong() {
    this._tone(220, 0.22, "sawtooth", 0.25, 0);
    this._tone(165, 0.34, "sawtooth", 0.26, 0.18);
  }

  playOpen() {
    this._tone(587.33, 0.12, "sine", 0.22, 0);
    this._tone(880, 0.16, "sine", 0.22, 0.09);
  }

  playTick() {
    this._tone(980, 0.05, "sine", 0.12, 0);
  }

  playTimeout() {
    this._tone(330, 0.2, "square", 0.2, 0);
    this._tone(262, 0.35, "square", 0.2, 0.2);
  }

  playScoreboardFanfare() {
    this._tone(392.0, 0.12, "triangle", 0.22, 0);
    this._tone(523.25, 0.12, "triangle", 0.22, 0.09);
    this._tone(659.25, 0.14, "triangle", 0.24, 0.18);
    this._tone(783.99, 0.32, "triangle", 0.26, 0.27);
  }
}

export const soundFX = new SoundFX();
