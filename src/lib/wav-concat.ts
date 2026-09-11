/**
 * Concatenate multiple audio blobs into a single WAV blob.
 *
 * Used by the multi-voice feature: after every segment in a batch has been
 * generated and stored in IndexedDB, we load the individual blobs, decode
 * them with the Web Audio API, stitch them together (with a small silence
 * gap between segments for natural pacing), and save the result as ONE
 * combined history item.
 */
import { audioBufferToWav } from "./wav-encoder";

export interface ConcatOptions {
  /** Gap between segments in seconds. Default 0.3s. */
  gapSeconds?: number;
  /**
   * When true, each segment is RMS-normalized so every character speaks at
   * roughly the same perceived loudness. Default true. Especially important
   * for multi-voice generations where different voice models output very
   * different base amplitudes.
   */
  normalizeVolume?: boolean;
  /**
   * Target RMS amplitude in linear [0, 1], measured over voiced frames (see
   * computeRms). ~0.16 is about -16 dBFS of speech, which lands typical peaks
   * near 0.8 — loud enough to sound normal, with headroom before the limiter.
   * Lower = quieter.
   */
  targetRms?: number;
}

/**
 * Compute the RMS (root-mean-square) amplitude of the *voiced* part of a mono
 * buffer.
 *
 * Plain whole-buffer RMS is a poor loudness estimate for speech: it counts
 * pauses as signal, so a segment with more silence measures quieter and then
 * gets over-boosted by the normalizer. Chunks of one story routinely differ in
 * pause density, which is exactly when that error is audible. Instead we take
 * short frames, drop the ones that are clearly silence, and average what's
 * left — a much steadier estimate of how loud the speech actually sounds.
 */
function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;

  const WINDOW = 1024; // ~21 ms at 48 kHz — shorter than a syllable
  const frames: number[] = [];
  let peak = 0;
  for (let i = 0; i + WINDOW <= samples.length; i += WINDOW) {
    let sumSquares = 0;
    for (let j = i; j < i + WINDOW; j++) {
      const v = samples[j];
      sumSquares += v * v;
    }
    const rms = Math.sqrt(sumSquares / WINDOW);
    frames.push(rms);
    if (rms > peak) peak = rms;
  }
  if (frames.length === 0 || peak === 0) return 0;

  // Anything below 10% of the loudest frame is a pause or room tone, not speech.
  const floor = peak * 0.1;
  let sumSquares = 0;
  let counted = 0;
  for (const f of frames) {
    if (f < floor) continue;
    sumSquares += f * f;
    counted++;
  }
  if (counted === 0) return 0;
  return Math.sqrt(sumSquares / counted);
}

/** Scale a buffer in place by `gain`, then soft-clip to [-0.98, 0.98] to
 * guarantee no wrap-around in the int16 encoder. */
function applyGainWithLimiter(samples: Float32Array, gain: number): void {
  const ceiling = 0.98;
  for (let i = 0; i < samples.length; i++) {
    let v = samples[i] * gain;
    if (v > ceiling) v = ceiling;
    else if (v < -ceiling) v = -ceiling;
    samples[i] = v;
  }
}

/**
 * Decode each blob via AudioContext, resample (if needed) to a common sample
 * rate, concatenate into one Float32Array, then encode as WAV.
 */
export async function concatAudioBlobs(
  blobs: Blob[],
  options: ConcatOptions = {}
): Promise<Blob> {
  if (blobs.length === 0) {
    throw new Error("concatAudioBlobs: no blobs provided");
  }
  if (blobs.length === 1) {
    // Single blob — decode + re-encode so we always return a WAV
    return reencodeToWav(blobs[0]);
  }

  const gapSeconds = options.gapSeconds ?? 0.3;
  const ctx = new (window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext)();

  try {
    // Decode all blobs. Each result is an AudioBuffer with its own sample rate.
    const buffers = await Promise.all(
      blobs.map(async (b) => {
        const ab = await b.arrayBuffer();
        return ctx.decodeAudioData(ab.slice(0));
      })
    );

    // Pick the highest sample rate among the inputs so we never lose quality
    const targetSampleRate = Math.max(...buffers.map((b) => b.sampleRate));

    // Convert each buffer to mono at the target sample rate
    const monoFloats: Float32Array[] = buffers.map((buf) =>
      bufferToMonoAtRate(buf, targetSampleRate)
    );

    // Volume leveling: scale each segment toward a common RMS so no character
    // is dramatically louder/quieter than the others.
    const normalize = options.normalizeVolume ?? true;
    if (normalize) {
      const targetRms = options.targetRms ?? 0.16;
      for (const seg of monoFloats) {
        const rms = computeRms(seg);
        if (rms < 1e-5) continue; // near silence — skip
        const gain = targetRms / rms;
        // Cap gain to avoid blowing up near-silent inputs by 50x
        const safeGain = Math.min(gain, 4.0);
        applyGainWithLimiter(seg, safeGain);
      }
    }

    const gapSamples = Math.floor(gapSeconds * targetSampleRate);
    const totalLength = monoFloats.reduce(
      (sum, arr, i) => sum + arr.length + (i < monoFloats.length - 1 ? gapSamples : 0),
      0
    );

    const combined = new Float32Array(totalLength);
    let offset = 0;
    for (let i = 0; i < monoFloats.length; i++) {
      combined.set(monoFloats[i], offset);
      offset += monoFloats[i].length;
      if (i < monoFloats.length - 1) {
        // gap is zeroed by default
        offset += gapSamples;
      }
    }

    // Wrap in a synthetic AudioBuffer so we can pass it to the existing encoder
    const outBuffer = ctx.createBuffer(1, combined.length, targetSampleRate);
    outBuffer.copyToChannel(combined, 0);

    return audioBufferToWav(outBuffer);
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function reencodeToWav(blob: Blob): Promise<Blob> {
  const ctx = new (window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext)();
  try {
    const ab = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab.slice(0));
    return audioBufferToWav(decoded);
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * Convert an AudioBuffer (any channel count, any sample rate) to a mono
 * Float32Array at the target sample rate. Uses linear interpolation for
 * resampling — fast, acceptable quality for speech.
 */
function bufferToMonoAtRate(
  buffer: AudioBuffer,
  targetRate: number
): Float32Array {
  const srcChannels = buffer.numberOfChannels;
  const srcLen = buffer.length;

  // Mix down to mono
  const mono = new Float32Array(srcLen);
  if (srcChannels === 1) {
    mono.set(buffer.getChannelData(0));
  } else {
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0; i < srcLen; i++) {
      mono[i] = (left[i] + right[i]) * 0.5;
    }
  }

  if (buffer.sampleRate === targetRate) {
    return mono;
  }

  // Linear resample
  const ratio = targetRate / buffer.sampleRate;
  const outLen = Math.floor(srcLen * ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i / ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(i0 + 1, srcLen - 1);
    const frac = srcPos - i0;
    out[i] = mono[i0] * (1 - frac) + mono[i1] * frac;
  }
  return out;
}
