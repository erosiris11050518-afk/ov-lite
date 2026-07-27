export type ReverbType = "off" | "plate" | "hall" | "chamber";

export type EqPeak = {
  on: boolean;
  frequency: number;
  gain: number;
  q: number;
};
export type ReverbSettings = {
  type: ReverbType;
  mix: number;
  gainDb: number;
  preDelayMs: number;
  decay: number;
  size: number;
  bass: number;
  eqOn: boolean;
  lowCutOn: boolean;
  lowCutHz: number;
  highCutOn: boolean;
  highCutHz: number;
  lowShelfOn: boolean;
  lowShelfHz: number;
  lowShelfDb: number;
  peaks: EqPeak[];
  highShelfOn: boolean;
  highShelfHz: number;
  highShelfDb: number;
};

export type MixerSettings = {
  eq: {
    on: boolean;
    lowCutOn: boolean;
    lowCutHz: number;
    highCutOn: boolean;
    highCutHz: number;
    lowShelfOn: boolean;
    lowShelfHz: number;
    lowShelfDb: number;
    highShelfOn: boolean;
    highShelfHz: number;
    highShelfDb: number;
    peaks: EqPeak[];
  };
  longReverb: ReverbSettings;
  shortReverb: ReverbSettings;
};

export const PROCESSING_CHAIN = [
  "trim",
  "loop",
  "eq",
  "longReverb",
  "shortReverb",
  "export",
] as const;

const audioEngineMetrics = {
  graphBuilds: 0,
  impulseBuilds: 0,
  offlineRenders: 0,
};
export const getAudioEngineMetrics = () => ({ ...audioEngineMetrics });
export const resetAudioEngineMetrics = () => {
  audioEngineMetrics.graphBuilds = 0;
  audioEngineMetrics.impulseBuilds = 0;
  audioEngineMetrics.offlineRenders = 0;
};
export const reverbImpulseSignature = (reverb: ReverbSettings) =>
  [
    reverb.type,
    reverb.decay.toFixed(2),
    reverb.size.toFixed(2),
    reverb.bass.toFixed(2),
  ].join(":");

export const DEFAULT_SETTINGS: MixerSettings = {
  eq: {
    on: true,
    lowCutOn: true,
    lowCutHz: 80,
    highCutOn: false,
    highCutHz: 18000,
    lowShelfOn: false,
    lowShelfHz: 180,
    lowShelfDb: 0,
    highShelfOn: false,
    highShelfHz: 9000,
    highShelfDb: 0,
    peaks: [
      { on: true, frequency: 280, gain: 0, q: 1.1 },
      { on: true, frequency: 1600, gain: 0, q: 1.2 },
      { on: true, frequency: 3600, gain: 0, q: 1.4 },
      { on: true, frequency: 7600, gain: 0, q: 1.1 },
    ],
  },
  longReverb: {
    type: "hall",
    mix: 10,
    gainDb: 0,
    preDelayMs: 69,
    decay: 1.3,
    size: 1,
    bass: 0.5,
    eqOn: true,
    lowCutOn: false,
    lowCutHz: 120,
    highCutOn: false,
    highCutHz: 16000,
    lowShelfOn: true,
    lowShelfHz: 450,
    lowShelfDb: -36,
    peaks: [
      { on: false, frequency: 1200, gain: 0, q: 1.2 },
      { on: false, frequency: 3600, gain: 0, q: 1.4 },
    ],
    highShelfOn: true,
    highShelfHz: 7500,
    highShelfDb: -36,
  },
  shortReverb: {
    type: "plate",
    mix: 10,
    gainDb: 0,
    preDelayMs: 24,
    decay: 0.72,
    size: 0.85,
    bass: 0.75,
    eqOn: true,
    lowCutOn: false,
    lowCutHz: 120,
    highCutOn: false,
    highCutHz: 16000,
    lowShelfOn: true,
    lowShelfHz: 260,
    lowShelfDb: -12,
    peaks: [
      { on: false, frequency: 1400, gain: 0, q: 1.2 },
      { on: false, frequency: 4200, gain: 0, q: 1.4 },
    ],
    highShelfOn: true,
    highShelfHz: 9200,
    highShelfDb: -12,
  },
};

export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
export const dbToGain = (db: number) => 10 ** (db / 20);

export const MASTER_CEILING_DB = -1;
export const MASTER_CEILING_GAIN = dbToGain(MASTER_CEILING_DB);
export const INPUT_HEADROOM_TARGET_DB = -3;
const MASTER_PROTECTION_MAKEUP_DB = -0.57;
const MASTER_OVERSAMPLING_MARGIN_DB = 0.1;

export type InputHeadroomAnalysis = {
  samplePeak: number;
  samplePeakDb: number;
  estimatedTruePeak: number;
  estimatedTruePeakDb: number;
  inputTrimDb: number;
  clipped: boolean;
};

const gainToDb = (gain: number) => 20 * Math.log10(Math.max(1e-8, gain));
const cubicSample = (
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  position: number,
) => {
  const squared = position * position,
    cubed = squared * position;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * position +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * squared +
      (-p0 + 3 * p1 - 3 * p2 + p3) * cubed)
  );
};

export function analyzeInputHeadroom(
  buffer: AudioBuffer,
): InputHeadroomAnalysis {
  let samplePeak = 0,
    clipped = false;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    let clippedRun = 0,
      previousAbsolute = 0;
    for (let index = 0; index < data.length; index++) {
      const absolute = Math.abs(data[index]);
      if (absolute > samplePeak) samplePeak = absolute;
      clippedRun =
        absolute >= 0.999 && Math.abs(absolute - previousAbsolute) <= 0.00005
          ? clippedRun + 1
          : absolute >= 0.999
            ? 1
            : 0;
      if (clippedRun >= 4) clipped = true;
      previousAbsolute = absolute;
    }
  }

  let estimatedTruePeak = samplePeak;
  if (samplePeak > dbToGain(-4)) {
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel),
        last = data.length - 1;
      for (let index = 0; index < last; index++) {
        const p0 = data[Math.max(0, index - 1)],
          p1 = data[index],
          p2 = data[index + 1],
          p3 = data[Math.min(last, index + 2)];
        estimatedTruePeak = Math.max(
          estimatedTruePeak,
          Math.abs(cubicSample(p0, p1, p2, p3, 0.25)),
          Math.abs(cubicSample(p0, p1, p2, p3, 0.5)),
          Math.abs(cubicSample(p0, p1, p2, p3, 0.75)),
        );
      }
    }
  }
  const samplePeakDb = gainToDb(samplePeak),
    estimatedTruePeakDb = gainToDb(estimatedTruePeak),
    inputTrimDb = clamp(
      Math.min(0, INPUT_HEADROOM_TARGET_DB - estimatedTruePeakDb),
      -18,
      0,
    );
  return {
    samplePeak,
    samplePeakDb,
    estimatedTruePeak,
    estimatedTruePeakDb,
    inputTrimDb,
    clipped,
  };
}

const createMasterCeilingCurve = () => {
  const curve = new Float32Array(65_537);
  const ceiling = dbToGain(
    MASTER_CEILING_DB - MASTER_OVERSAMPLING_MARGIN_DB,
  );
  for (let index = 0; index < curve.length; index++) {
    const sample = (index / (curve.length - 1)) * 2 - 1;
    curve[index] = clamp(sample, -ceiling, ceiling);
  }
  return curve;
};

const MASTER_CEILING_CURVE = createMasterCeilingCurve();

export function mergeSettings(raw?: Partial<MixerSettings>): MixerSettings {
  const eq = raw?.eq;
  const normalizeReverb = (
    incoming:
      | (Partial<ReverbSettings> & { send?: number; returnDb?: number })
      | undefined,
    fallback: ReverbSettings,
  ): ReverbSettings => {
    const { send, returnDb, ...current } = incoming || {};
    return {
      ...fallback,
      ...current,
      mix: clamp(
        current.mix ??
          (send === undefined ? fallback.mix : send * dbToGain(returnDb ?? 0)),
        0,
        100,
      ),
      gainDb: clamp(current.gainDb ?? fallback.gainDb, -12, 12),
      peaks: fallback.peaks.map((peak, index) => ({
        ...peak,
        ...(current.peaks?.[index] || {}),
      })),
    };
  };
  return {
    eq: {
      ...DEFAULT_SETTINGS.eq,
      ...eq,
      peaks: DEFAULT_SETTINGS.eq.peaks.map((peak, index) => ({
        ...peak,
        ...(eq?.peaks?.[index] || {}),
      })),
    },
    longReverb: normalizeReverb(raw?.longReverb, DEFAULT_SETTINGS.longReverb),
    shortReverb: normalizeReverb(
      raw?.shortReverb,
      DEFAULT_SETTINGS.shortReverb,
    ),
  };
}

const impulseCaches = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

const impulseKey = (context: BaseAudioContext, reverb: ReverbSettings) =>
  [
    reverb.type,
    reverb.decay.toFixed(2),
    reverb.size.toFixed(2),
    reverb.bass.toFixed(2),
    context.sampleRate,
  ].join(":");

function impulse(context: BaseAudioContext, reverb: ReverbSettings) {
  let cache = impulseCaches.get(context);
  if (!cache) {
    cache = new Map();
    impulseCaches.set(context, cache);
  }
  const key = impulseKey(context, reverb);
  const cached = cache.get(key);
  if (cached) return cached;
  audioEngineMetrics.impulseBuilds++;
  const seconds = clamp(reverb.decay * reverb.size, 0.2, 6);
  const length = Math.max(256, Math.round(seconds * context.sampleRate));
  const buffer = context.createBuffer(2, length, context.sampleRate);
  const plate = reverb.type === "plate",
    chamber = reverb.type === "chamber";
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let seed =
      (((channel + 1) * 0x9e3779b9) ^ (plate ? 31 : chamber ? 73 : 127)) | 0;
    let low = 0,
      envelope = 1;
    const envelopeStep = Math.exp(
      -6.91 / Math.max(1, seconds * context.sampleRate),
    );
    for (let index = 0; index < length; index++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const noise = (seed >>> 0) / 2147483648 - 1;
      low += 0.025 * (noise - low);
      const density = plate ? 0.86 : chamber ? 0.7 : 0.62;
      data[index] = (noise * density + low * reverb.bass) * envelope * 0.18;
      envelope *= envelopeStep;
    }
  }
  cache.set(key, buffer);
  if (cache.size > 8) cache.delete(cache.keys().next().value!);
  return buffer;
}

type ReverbNodes = {
  dry: GainNode;
  wet: GainNode;
  preDelay: DelayNode;
  convolver: ConvolverNode;
  lowCut: BiquadFilterNode;
  highCut: BiquadFilterNode;
  lowShelf: BiquadFilterNode;
  peaks: BiquadFilterNode[];
  highShelf: BiquadFilterNode;
  output: GainNode;
  analyser: AnalyserNode;
  impulseKey: string;
};

export type LiveMixerGraph = {
  input: GainNode;
  output: GainNode;
  analyser: AnalyserNode;
  reverbAnalysers: {
    long: AnalyserNode;
    short: AnalyserNode;
  };
  setInputTrim: (db: number) => void;
  apply: (settings: MixerSettings) => void;
  refreshImpulse: (bus: "long" | "short", reverb: ReverbSettings) => void;
  disconnect: () => void;
};

export function createLiveMixerGraph(
  context: BaseAudioContext,
  destination: AudioNode,
  initial: MixerSettings,
): LiveMixerGraph {
  audioEngineMetrics.graphBuilds++;
  const input = context.createGain(),
    lowCut = context.createBiquadFilter(),
    highCut = context.createBiquadFilter(),
    lowShelf = context.createBiquadFilter(),
    highShelf = context.createBiquadFilter();
  lowCut.type = "highpass";
  highCut.type = "lowpass";
  lowShelf.type = "lowshelf";
  highShelf.type = "highshelf";
  const peaks = initial.eq.peaks.map(() => {
    const node = context.createBiquadFilter();
    node.type = "peaking";
    return node;
  });
  let cursor: AudioNode = input;
  for (const node of [lowCut, highCut, lowShelf, ...peaks, highShelf]) {
    cursor.connect(node);
    cursor = node;
  }
  const makeReverb = (source: AudioNode, peakCount: number): ReverbNodes => {
    const dry = context.createGain(),
      wet = context.createGain(),
      preDelay = context.createDelay(0.5),
      convolver = context.createConvolver(),
      lowCut = context.createBiquadFilter(),
      highCut = context.createBiquadFilter(),
      returnLow = context.createBiquadFilter(),
      returnHigh = context.createBiquadFilter(),
      stageOutput = context.createGain(),
      analyser = context.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0.76;
    analyser.minDecibels = -120;
    analyser.maxDecibels = 12;
    lowCut.type = "highpass";
    highCut.type = "lowpass";
    returnLow.type = "lowshelf";
    returnHigh.type = "highshelf";
    const returnPeaks = Array.from({ length: peakCount }, () => {
      const node = context.createBiquadFilter();
      node.type = "peaking";
      return node;
    });
    source.connect(dry).connect(stageOutput);
    let wetCursor: AudioNode = source;
    for (const node of [
      preDelay,
      convolver,
      lowCut,
      highCut,
      returnLow,
      ...returnPeaks,
      returnHigh,
      wet,
    ]) {
      wetCursor.connect(node);
      wetCursor = node;
    }
    wetCursor.connect(analyser).connect(stageOutput);
    return {
      dry,
      wet,
      preDelay,
      convolver,
      lowCut,
      highCut,
      lowShelf: returnLow,
      peaks: returnPeaks,
      highShelf: returnHigh,
      output: stageOutput,
      analyser,
      impulseKey: "",
    };
  };
  const long = makeReverb(cursor, initial.longReverb.peaks.length),
    short = makeReverb(long.output, initial.shortReverb.peaks.length),
    masterProtection = context.createDynamicsCompressor(),
    masterMakeup = context.createGain(),
    masterCeiling = context.createWaveShaper(),
    output = context.createGain(),
    analyser = context.createAnalyser();
  masterProtection.threshold.value = MASTER_CEILING_DB;
  masterProtection.knee.value = 0;
  masterProtection.ratio.value = 20;
  masterProtection.attack.value = 0;
  masterProtection.release.value = 0.08;
  masterMakeup.gain.value = dbToGain(MASTER_PROTECTION_MAKEUP_DB);
  masterCeiling.curve = MASTER_CEILING_CURVE;
  masterCeiling.oversample = "4x";
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0.76;
  analyser.minDecibels = -120;
  analyser.maxDecibels = 12;
  short.output
    .connect(masterProtection)
    .connect(masterMakeup)
    .connect(masterCeiling)
    .connect(output)
    .connect(analyser)
    .connect(destination);
  const isRealtime =
    typeof AudioContext !== "undefined" && context instanceof AudioContext;
  const set = (parameter: AudioParam, value: number) => {
    parameter.cancelScheduledValues(context.currentTime);
    if (isRealtime)
      parameter.setTargetAtTime(value, context.currentTime, 0.008);
    else parameter.setValueAtTime(value, context.currentTime);
  };
  const applyReverb = (nodes: ReverbNodes, reverb: ReverbSettings) => {
    const ratio = reverb.type === "off" ? 0 : clamp(reverb.mix, 0, 100) / 100;
    set(nodes.dry.gain, Math.cos((ratio * Math.PI) / 2));
    set(nodes.wet.gain, Math.sin((ratio * Math.PI) / 2));
    set(nodes.preDelay.delayTime, clamp(reverb.preDelayMs, 0, 300) / 1000);
    set(
      nodes.output.gain,
      reverb.type === "off"
        ? 1
        : dbToGain(clamp(reverb.gainDb, -12, 12)),
    );
    const enabled = reverb.eqOn,
      nyquist = context.sampleRate * 0.49;
    set(
      nodes.lowCut.frequency,
      enabled && reverb.lowCutOn ? reverb.lowCutHz : 10,
    );
    set(nodes.lowCut.Q, 0.707);
    set(
      nodes.highCut.frequency,
      enabled && reverb.highCutOn ? reverb.highCutHz : nyquist,
    );
    set(nodes.highCut.Q, 0.707);
    set(nodes.lowShelf.frequency, reverb.lowShelfHz);
    set(
      nodes.lowShelf.gain,
      enabled && reverb.lowShelfOn ? reverb.lowShelfDb : 0,
    );
    reverb.peaks.forEach((peak, index) => {
      set(nodes.peaks[index].frequency, peak.frequency);
      set(nodes.peaks[index].Q, peak.q);
      set(nodes.peaks[index].gain, enabled && peak.on ? peak.gain : 0);
    });
    set(nodes.highShelf.frequency, reverb.highShelfHz);
    set(
      nodes.highShelf.gain,
      enabled && reverb.highShelfOn ? reverb.highShelfDb : 0,
    );
  };
  const setInputTrim = (db: number) =>
    set(input.gain, dbToGain(clamp(db, -18, 12)));
  const updateImpulse = (nodes: ReverbNodes, reverb: ReverbSettings) => {
    const key = impulseKey(context, reverb);
    if (reverb.type !== "off" && nodes.impulseKey !== key) {
      nodes.convolver.buffer = impulse(context, reverb);
      nodes.impulseKey = key;
    }
  };
  const apply = (settings: MixerSettings) => {
    const enabled = settings.eq.on,
      nyquist = context.sampleRate * 0.49;
    set(
      lowCut.frequency,
      enabled && settings.eq.lowCutOn ? settings.eq.lowCutHz : 10,
    );
    set(lowCut.Q, 0.707);
    set(
      highCut.frequency,
      enabled && settings.eq.highCutOn ? settings.eq.highCutHz : nyquist,
    );
    set(highCut.Q, 0.707);
    set(lowShelf.frequency, settings.eq.lowShelfHz);
    set(
      lowShelf.gain,
      enabled && settings.eq.lowShelfOn ? settings.eq.lowShelfDb : 0,
    );
    settings.eq.peaks.forEach((peak, index) => {
      set(peaks[index].frequency, peak.frequency);
      set(peaks[index].Q, peak.q);
      set(peaks[index].gain, enabled && peak.on ? peak.gain : 0);
    });
    set(highShelf.frequency, settings.eq.highShelfHz);
    set(
      highShelf.gain,
      enabled && settings.eq.highShelfOn ? settings.eq.highShelfDb : 0,
    );
    applyReverb(long, settings.longReverb);
    applyReverb(short, settings.shortReverb);
  };
  const refreshImpulse = (bus: "long" | "short", reverb: ReverbSettings) =>
    updateImpulse(bus === "long" ? long : short, reverb);
  apply(initial);
  updateImpulse(long, initial.longReverb);
  updateImpulse(short, initial.shortReverb);
  return {
    input,
    output,
    analyser,
    reverbAnalysers: { long: long.analyser, short: short.analyser },
    setInputTrim,
    apply,
    refreshImpulse,
    disconnect: () => {
      try {
        input.disconnect();
        output.disconnect();
        analyser.disconnect();
        long.analyser.disconnect();
        short.analyser.disconnect();
        masterProtection.disconnect();
        masterMakeup.disconnect();
        masterCeiling.disconnect();
      } catch {}
    },
  };
}

export function connectMixerGraph(
  context: BaseAudioContext,
  source: AudioNode,
  destination: AudioNode,
  settings: MixerSettings,
) {
  const graph = createLiveMixerGraph(context, destination, settings);
  source.connect(graph.input);
  return graph;
}

export function sliceBuffer(
  context: BaseAudioContext,
  input: AudioBuffer,
  start: number,
  end: number,
) {
  const from = Math.floor(clamp(start, 0, input.duration) * input.sampleRate);
  const to = Math.max(
    from + 1,
    Math.ceil(clamp(end, 0, input.duration) * input.sampleRate),
  );
  const result = context.createBuffer(
    input.numberOfChannels,
    to - from,
    input.sampleRate,
  );
  for (let channel = 0; channel < input.numberOfChannels; channel++)
    result.copyToChannel(
      input.getChannelData(channel).subarray(from, to),
      channel,
    );
  return result;
}

export async function renderMix(
  input: AudioBuffer,
  settings: MixerSettings,
  range?: { start: number; end: number; inputTrimDb?: number },
) {
  audioEngineMetrics.offlineRenders++;
  const reverbTail = (reverb: ReverbSettings) =>
    reverb.type === "off" || reverb.mix <= 0
      ? 0
      : reverb.decay * reverb.size + reverb.preDelayMs / 1000 + 0.25;
  const tail = Math.max(
    reverbTail(settings.longReverb),
    reverbTail(settings.shortReverb),
  );
  const start = clamp(range?.start ?? 0, 0, input.duration),
    end = clamp(range?.end ?? input.duration, start, input.duration),
    duration = end - start;
  const Offline =
    globalThis.OfflineAudioContext ||
    (
      globalThis as typeof globalThis & {
        webkitOfflineAudioContext?: typeof OfflineAudioContext;
      }
    ).webkitOfflineAudioContext;
  if (!Offline) throw new Error("OFFLINE_AUDIO_UNAVAILABLE");
  const context = new Offline(
    Math.max(2, input.numberOfChannels),
    Math.max(1, Math.ceil((duration + tail) * input.sampleRate)),
    input.sampleRate,
  );
  const source = context.createBufferSource();
  source.buffer = input;
  const graph = connectMixerGraph(
    context,
    source,
    context.destination,
    settings,
  );
  graph.setInputTrim(range?.inputTrimDb ?? 0);
  source.start(0, start, duration);
  return context.startRendering();
}

type Coefficients = {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  sampleRate: number;
};
function biquadCoefficients(
  type: BiquadFilterType,
  frequency: number,
  q: number,
  gain: number,
  sampleRate: number,
): Coefficients {
  const f0 = clamp(frequency, 1, sampleRate * 0.49),
    w0 = (2 * Math.PI * f0) / sampleRate,
    cos = Math.cos(w0),
    sin = Math.sin(w0),
    safeQ = Math.max(0.001, q),
    alpha = sin / (2 * safeQ),
    A = 10 ** (gain / 40);
  let b0 = 1,
    b1 = 0,
    b2 = 0,
    a0 = 1,
    a1 = 0,
    a2 = 0;
  if (type === "lowpass") {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = b0;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (type === "highpass") {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = b0;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (type === "peaking") {
    b0 = 1 + alpha * A;
    b1 = -2 * cos;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cos;
    a2 = 1 - alpha / A;
  } else {
    const shelfAlpha = (sin / 2) * Math.SQRT2,
      beta = 2 * Math.sqrt(A) * shelfAlpha;
    if (type === "lowshelf") {
      b0 = A * (A + 1 - (A - 1) * cos + beta);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - beta);
      a0 = A + 1 + (A - 1) * cos + beta;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - beta;
    } else if (type === "highshelf") {
      b0 = A * (A + 1 + (A - 1) * cos + beta);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - beta);
      a0 = A + 1 - (A - 1) * cos + beta;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - beta;
    }
  }
  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
    sampleRate,
  };
}
function coefficientDbAt(coefficient: Coefficients, frequency: number) {
  const w =
      (2 * Math.PI * clamp(frequency, 1, coefficient.sampleRate * 0.49)) /
      coefficient.sampleRate,
    cos1 = Math.cos(w),
    sin1 = Math.sin(w),
    cos2 = Math.cos(2 * w),
    sin2 = Math.sin(2 * w);
  const br = coefficient.b0 + coefficient.b1 * cos1 + coefficient.b2 * cos2,
    bi = -coefficient.b1 * sin1 - coefficient.b2 * sin2,
    ar = 1 + coefficient.a1 * cos1 + coefficient.a2 * cos2,
    ai = -coefficient.a1 * sin1 - coefficient.a2 * sin2;
  return (
    20 *
    Math.log10(
      Math.max(
        1e-8,
        Math.sqrt((br * br + bi * bi) / Math.max(1e-12, ar * ar + ai * ai)),
      ),
    )
  );
}
export function createEqResponseReader(
  settings: MixerSettings,
  sampleRate = 48000,
) {
  if (!settings.eq.on) return () => 0;
  const coefficients: Coefficients[] = [];
  if (settings.eq.lowCutOn)
    coefficients.push(
      biquadCoefficients(
        "highpass",
        settings.eq.lowCutHz,
        0.707,
        0,
        sampleRate,
      ),
    );
  if (settings.eq.highCutOn)
    coefficients.push(
      biquadCoefficients(
        "lowpass",
        settings.eq.highCutHz,
        0.707,
        0,
        sampleRate,
      ),
    );
  if (settings.eq.lowShelfOn)
    coefficients.push(
      biquadCoefficients(
        "lowshelf",
        settings.eq.lowShelfHz,
        0.7,
        settings.eq.lowShelfDb,
        sampleRate,
      ),
    );
  for (const peak of settings.eq.peaks)
    if (peak.on)
      coefficients.push(
        biquadCoefficients(
          "peaking",
          peak.frequency,
          peak.q,
          peak.gain,
          sampleRate,
        ),
      );
  if (settings.eq.highShelfOn)
    coefficients.push(
      biquadCoefficients(
        "highshelf",
        settings.eq.highShelfHz,
        0.7,
        settings.eq.highShelfDb,
        sampleRate,
      ),
    );
  return (frequency: number) =>
    clamp(
      coefficients.reduce(
        (sum, coefficient) => sum + coefficientDbAt(coefficient, frequency),
        0,
      ),
      -36,
      36,
    );
}

export function createReverbEqResponseReader(
  reverb: ReverbSettings,
  sampleRate = 48000,
) {
  if (!reverb.eqOn) return () => 0;
  const coefficients: Coefficients[] = [];
  if (reverb.lowCutOn)
    coefficients.push(
      biquadCoefficients("highpass", reverb.lowCutHz, 0.707, 0, sampleRate),
    );
  if (reverb.highCutOn)
    coefficients.push(
      biquadCoefficients("lowpass", reverb.highCutHz, 0.707, 0, sampleRate),
    );
  if (reverb.lowShelfOn)
    coefficients.push(
      biquadCoefficients(
        "lowshelf",
        reverb.lowShelfHz,
        0.7,
        reverb.lowShelfDb,
        sampleRate,
      ),
    );
  for (const peak of reverb.peaks)
    if (peak.on)
      coefficients.push(
        biquadCoefficients(
          "peaking",
          peak.frequency,
          peak.q,
          peak.gain,
          sampleRate,
        ),
      );
  if (reverb.highShelfOn)
    coefficients.push(
      biquadCoefficients(
        "highshelf",
        reverb.highShelfHz,
        0.7,
        reverb.highShelfDb,
        sampleRate,
      ),
    );
  return (frequency: number) =>
    clamp(
      coefficients.reduce(
        (sum, coefficient) => sum + coefficientDbAt(coefficient, frequency),
        0,
      ),
      -36,
      36,
    );
}
