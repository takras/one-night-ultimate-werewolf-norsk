// Finds where the actual sound starts and ends in a decoded clip, so clips
// that get spliced together can be played without their silent lead-in and
// tail (recordings often have a second or more of dead air at both ends).
// Non-destructive: the files stay as recorded, only the played slice changes.

const SILENCE_THRESHOLD = 0.01; // about -40 dB
const PADDING_SECONDS = 0.04; // keeps breaths/consonants from being clipped

export function trimBounds(buffer) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const length = buffer.length;
  const loud = (i) => channels.some(ch => Math.abs(ch[i]) > SILENCE_THRESHOLD);

  let first = 0;
  while (first < length && !loud(first)) first++;
  if (first >= length) return { start: 0, duration: buffer.duration }; // all silent: leave as is

  let last = length - 1;
  while (last > first && !loud(last)) last--;

  const pad = Math.round(PADDING_SECONDS * buffer.sampleRate);
  const startSample = Math.max(0, first - pad);
  const endSample = Math.min(length, last + 1 + pad);
  return {
    start: startSample / buffer.sampleRate,
    duration: (endSample - startSample) / buffer.sampleRate,
  };
}

// ---- Loudness normalisation ----
// Recordings come in at very different levels. Each clip is played with a
// gain that brings its speech (samples above the silence gate) to a common
// RMS level, capped so the peaks never clip. Non-destructive, like trimming.
const TARGET_RMS = 0.14; // about -17 dBFS
const MAX_GAIN = 8;
const PEAK_CEILING = 0.95;
const gainCache = new WeakMap();

export function loudnessGain(buffer) {
  if (gainCache.has(buffer)) return gainCache.get(buffer);
  let sumSquares = 0;
  let counted = 0;
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
      if (v > SILENCE_THRESHOLD) { sumSquares += v * v; counted++; }
    }
  }
  let gain = 1;
  if (counted > 0 && peak > 0) {
    const rms = Math.sqrt(sumSquares / counted);
    gain = Math.min(TARGET_RMS / rms, PEAK_CEILING / peak, MAX_GAIN);
  }
  gainCache.set(buffer, gain);
  return gain;
}
