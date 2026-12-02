/**
 * Most workout alerts stay vibration-only so audiobooks keep playing.
 * Stretch interval cues also play a short beep so hold timing is obvious.
 */

let audioCtx = null;

function getAudioContext() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  return audioCtx;
}

/** Resume audio after a user gesture (call from stretch start / finish). */
export function unlockWorkoutAudio() {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
}

function playBeep({
  frequency = 880,
  durationMs = 140,
  volume = 0.18,
  type = "sine",
} = {}) {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.02);
    return true;
  } catch {
    return false;
  }
}

export function vibrateAlert(pattern = [180, 80, 180]) {
  try {
    if (typeof navigator === "undefined" || !navigator.vibrate) return false;
    return Boolean(navigator.vibrate(pattern));
  } catch {
    return false;
  }
}

/** Warm up AudioContext when the stretch screen opens. */
export function preloadWorkoutSounds() {
  unlockWorkoutAudio();
}

/** Start / resume / finish cue. */
export function playFootballWhistle() {
  vibrateAlert([120, 60, 120]);
}

/** Rest / timer-complete cue. */
export function playTimerAlert() {
  vibrateAlert([220, 100, 220, 100, 220]);
}

/** Stretch hold interval: short beep + vibration every 30s. */
export function playStretchCue() {
  unlockWorkoutAudio();
  playBeep({ frequency: 740, durationMs: 160, volume: 0.22, type: "sine" });
  // Soft second tick so it reads as a clear interval mark.
  setTimeout(() => {
    playBeep({ frequency: 990, durationMs: 110, volume: 0.16, type: "sine" });
  }, 120);
  vibrateAlert([160, 70, 160]);
}

/** @deprecated Prefer playTimerAlert() */
export function playRestBeep() {
  playTimerAlert();
}
