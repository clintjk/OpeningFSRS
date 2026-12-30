let audioCtx: AudioContext | null = null;

export function playTone(freq: number, enabled: boolean, duration = 0.08): void {
  if (!enabled || typeof window === 'undefined' || !window.AudioContext) return;
  try {
    audioCtx = audioCtx ?? new AudioContext();
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const now = audioCtx.currentTime;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  } catch {
    // Ignore audio errors on restricted devices.
  }
}
