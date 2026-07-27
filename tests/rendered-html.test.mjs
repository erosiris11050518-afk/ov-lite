import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { OfflineAudioContext as NodeOfflineAudioContext } from "node-web-audio-api";
import {
  analyzeInputHeadroom,
  createLiveMixerGraph,
  createReverbEqResponseReader,
  DEFAULT_SETTINGS,
  getAudioEngineMetrics,
  INPUT_HEADROOM_TARGET_DB,
  MASTER_CEILING_GAIN,
  mergeSettings,
  PROCESSING_CHAIN,
  renderMix,
  resetAudioEngineMetrics,
  sliceBuffer,
} from "../app/audio-engine.ts";
import {
  inferPresetScope,
  normalizeStoredPreset,
  parsePresetDocument,
  serializePresetDocument,
} from "../app/presets.ts";
import { encodeMp3, encodeWavPcm } from "../app/export-codecs.ts";

globalThis.OfflineAudioContext = NodeOfflineAudioContext;

const SAMPLE_RATE = 12000;
const cloneSettings = () => structuredClone(DEFAULT_SETTINGS);

function makeMonoBuffer(seconds, sampleAt) {
  const length = Math.max(1, Math.round(seconds * SAMPLE_RATE));
  const context = new NodeOfflineAudioContext(1, length, SAMPLE_RATE);
  const buffer = context.createBuffer(1, length, SAMPLE_RATE);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < length; index++)
    data[index] = sampleAt(index / SAMPLE_RATE, index);
  return buffer;
}

function energy(data, from = 0, to = data.length) {
  let total = 0;
  for (let index = from; index < Math.min(to, data.length); index++)
    total += data[index] ** 2;
  return total;
}

function rms(data, from, to) {
  return Math.sqrt(energy(data, from, to) / Math.max(1, to - from));
}

function bypassSettings() {
  const settings = cloneSettings();
  settings.eq.on = false;
  settings.longReverb.type = "off";
  settings.shortReverb.type = "off";
  return settings;
}

async function renderHome() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    {
      ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
    },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("home page exposes exactly import, preset and export in the reference three-card shell", async () => {
  const response = await renderHome();
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<title>ONE VOICE LITE · 人声极简混音<\/title>/);
  assert.equal(
    (html.match(/<[a-z]+[^>]+class="[^"]*\bminimal-action(?!-)\b/g) || [])
      .length,
    3,
  );
  assert.match(html, />导入音频</);
  assert.match(html, />选择整套预设</);
  assert.match(html, />导出混音</);
  assert.match(html, /aria-label="首页黑白主题切换"/);
  assert.doesNotMatch(html, /aria-label="首页导出音质"/);
  assert.doesNotMatch(html, /WAV · 24-bit 无损|MP3 · 192 kbps/);
  assert.match(html, /class="home-butterfly-settings"/);
  assert.match(html, /butterfly-guide\.png/);
  assert.doesNotMatch(
    html,
    /<h1>裁剪<\/h1>|<h1>EQ<\/h1>|处理器开关|教学|主题按钮/,
  );
});

test("detailed UI keeps the mature mobile operation shell and butterfly guidance", async () => {
  const [client, css] = await Promise.all([
    readFile(new URL("../app/mixer-client.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);
  for (const className of [
    "module-screen",
    "module-tabs",
    "processor-preset-bar",
    "eq-focus-editor",
    "reverb-inline-editor",
    "butterfly-guide",
    "butterfly-popover",
  ]) {
    assert.match(client, new RegExp(className));
    assert.match(css, new RegExp(`\\.${className}`));
  }
  assert.match(client, /aria-label="小蝶参数引导"/);
  assert.doesNotMatch(client, /className="butterfly-theme"/);
  assert.match(client, /className="home-theme-switch"/);
  assert.match(client, /homePanel === "preset" &&/);
  assert.match(client, /homePanel === "export" &&/);
  assert.match(client, /aria-label="首页直接选择导出音质"/);
  assert.match(client, /onClick=\{\(\) => void exportMix\("lossless"\)\}/);
  assert.match(client, /onClick=\{\(\) => void exportMix\("social"\)\}/);
  assert.match(client, /24-bit 无损/);
  assert.match(client, /192 kbps/);
  const homeSource = client.slice(
    client.indexOf("!advancedOpen &&"),
    client.indexOf("{advancedOpen &&"),
  );
  assert.doesNotMatch(homeSource, /<select/);
  assert.match(client, /处理器参数教学/);
  assert.match(client, /className="parameter-help-trigger"/);
  assert.match(css, /html\[data-tutor="on"\] \.parameter-help-trigger/);
  assert.doesNotMatch(client, /GUIDE_TRIAL_COUNT_KEY|showTutorPrompt/);
  assert.match(client, /智能动态管理与 INPUT TRIM 旋钮/);
  assert.match(client, /}, 900\);/);
  assert.match(client, /网页版建议导出预设，再次打开可能会消失喔/);
  assert.match(client, /是否保存现在这一整套预设？/);
  assert.match(client, /className="home-preset-delete"/);
  assert.match(client, /preset\.scope === "overall"/);
  assert.match(client, /presets\.filter\(\(preset\) => preset\.scope === activePresetScope\)/);
  assert.doesNotMatch(client, /window\.prompt|\.prompt\(/);
  assert.doesNotMatch(client, /onPointerDownCapture=\{help\}/);
  assert.equal((client.match(/requestParameterHelp\(/g) || []).length, 3);
  assert.match(client, /裁剪与循环不提供教学/);
  assert.match(client, /onClick=\{saveCurrentPresetAndGoHome\}/);
  assert.match(client, /className="module-play"/);
  assert.match(client, /className=\{`tab-node-switch/);
  assert.match(client, /处理器可开关 · 实时试听/);
  assert.doesNotMatch(client, /fixed-lite-chain|这条处理链已经固定好/);
  assert.match(client, /RTA \{isPlaying \? "实时" : "待播放"\}/);
  assert.match(client, /className="eq-graph-q"/);
  assert.match(
    client,
    /<strong>Q \{settings\.eq\.peaks\[selected\]\.q\.toFixed\(1\)\}/,
  );
  assert.match(client, /label: "LC"/);
  assert.match(client, /label: "LS"/);
  assert.match(client, /label: "HS"/);
  assert.match(client, /label: "HC"/);
  assert.doesNotMatch(client, /label="低切频率 · Low Cut Frequency"/);
  assert.doesNotMatch(
    client,
    /label=\{`Q 快速调节 · Peak \$\{eqBand \+ 1\}`\}/,
  );
  assert.match(client, /混响 EQ 可拖动频率响应图/);
  assert.match(client, /className="reverb-eq-canvas"/);
  assert.doesNotMatch(client, /className="module-visual focus-edit reverb-eq-canvas"/);
  assert.match(client, /className="eq-graph-q reverb-eq-quick"/);
  assert.doesNotMatch(client, /进入\{title\}专注调节|reverb-focus-editor/);
  assert.match(client, /useState<"eq" \| "parameters">\("eq"\)/);
  assert.match(client, /className="reverb-inner-tabs"/);
  assert.match(
    client,
    /className=\{page === "eq"[\s\S]*混响 EQ[\s\S]*className=\{page === "parameters"[\s\S]*混响参数/,
  );
  assert.match(
    client,
    /itemIndex === index \? \{ \.\.\.item, on: !item\.on \}/,
  );
  assert.match(client, /开 · 再点关闭/);
  assert.match(client, /className="reverb-compact-row"/);
  assert.match(client, /aria-label="选择混响类型"/);
  assert.match(client, /aria-label="调节混响干湿比"/);
  assert.match(client, /aria-label="调节混响补偿增益"/);
  assert.match(client, /WET RTA \{analyser \? `已开启 · \$\{isPlaying \? "实时" : "待播放"\}` : "等待音频"\}/);
  assert.match(client, /reverbAnalysers\?\.long/);
  assert.match(client, /reverbAnalysers\?\.short/);
  assert.doesNotMatch(
    client,
    /reverb-quick-identity|reverb-dry-wet|compact-types/,
  );
  assert.doesNotMatch(client, /发送量 · CH1 → BUS|返回推子 · BUS/);
  assert.match(client, /className="export-profile lossless"/);
  assert.match(client, /录音无损级/);
  assert.match(client, /24-bit PCM · 保留原始采样率/);
  assert.match(client, /className="export-profile social"/);
  assert.match(client, /自媒体宣发够用/);
  assert.match(client, /192 kbps · 保留监听采样率 · 文件更小/);
  assert.match(
    client,
    /const MODULES[\s\S]*裁剪[\s\S]*循环[\s\S]*参数均衡器[\s\S]*长混响[\s\S]*短混响[\s\S]*导出混音/,
  );
  const modules = client.slice(
    client.indexOf("const MODULES"),
    client.indexOf("];", client.indexOf("const MODULES")) + 2,
  );
  assert.doesNotMatch(modules, /overview|预设与链路|short: "预设"/);
  assert.doesNotMatch(
    modules,
    /\bGate\b|去齿音|压缩器|\bDelay\b|Limiter|录唱|耳返监听|伴奏/,
  );
});

test("processing order is fixed from trim through dual reverb to export", () => {
  assert.deepEqual(PROCESSING_CHAIN, [
    "trim",
    "loop",
    "eq",
    "longReverb",
    "shortReverb",
    "export",
  ]);
});

test("processor switches preserve the required default dual-reverb types", () => {
  assert.equal(DEFAULT_SETTINGS.longReverb.type, "hall");
  assert.equal(DEFAULT_SETTINGS.shortReverb.type, "plate");
  assert.equal(DEFAULT_SETTINGS.longReverb.gainDb, 0);
  assert.equal(DEFAULT_SETTINGS.shortReverb.gainDb, 0);
});

test("export profiles provide real 24-bit WAV and 192 kbps MP3 codecs", async () => {
  const source = makeMonoBuffer(
      0.08,
      (time) => 0.1 * Math.sin(2 * Math.PI * 440 * time),
    ),
    wav = encodeWavPcm(source, 24),
    wavBytes = new DataView(await wav.arrayBuffer());
  assert.equal(wav.type, "audio/wav");
  assert.equal(wavBytes.getUint16(34, true), 24);
  assert.equal(wavBytes.getUint32(24, true), SAMPLE_RATE);
  const delivery = source,
    mp3 = await encodeMp3(delivery, 192),
    mp3Bytes = new Uint8Array(await mp3.arrayBuffer());
  assert.equal(delivery.sampleRate, SAMPLE_RATE);
  assert.equal(mp3.type, "audio/mpeg");
  assert.ok(mp3Bytes.length > 100);
  assert.equal(mp3Bytes[0], 0xff);
  assert.equal(mp3Bytes[1] & 0xe0, 0xe0);
});

test("shared master output protects realtime and offline paths from clipping", async () => {
  const loud = makeMonoBuffer(
      0.25,
      (time) => 2.5 * Math.sin(2 * Math.PI * 440 * time),
    ),
    settings = bypassSettings(),
    rendered = await renderMix(loud, settings);
  let peak = 0;
  for (let channel = 0; channel < rendered.numberOfChannels; channel++)
    for (const sample of rendered.getChannelData(channel))
      peak = Math.max(peak, Math.abs(sample));
  assert.ok(peak <= MASTER_CEILING_GAIN + 1e-5);
  assert.ok(peak > MASTER_CEILING_GAIN - 0.02);
});

test("import analysis leaves safe audio alone and reserves headroom for hot audio", () => {
  const safe = analyzeInputHeadroom(
      makeMonoBuffer(0.1, (time) => 0.1 * Math.sin(2 * Math.PI * 440 * time)),
    ),
    hot = analyzeInputHeadroom(
      makeMonoBuffer(0.1, (time) => 1.2 * Math.sin(2 * Math.PI * 997 * time)),
    );
  assert.equal(safe.inputTrimDb, 0);
  assert.equal(safe.clipped, false);
  assert.ok(hot.inputTrimDb < 0);
  assert.ok(
    hot.estimatedTruePeakDb + hot.inputTrimDb <=
      INPUT_HEADROOM_TARGET_DB + 1e-6,
  );
});

test("import analysis detects already clipped sample runs", () => {
  const clipped = makeMonoBuffer(0.1, (_time, index) =>
    index >= 20 && index < 30 ? 1 : 0,
  );
  assert.equal(analyzeInputHeadroom(clipped).clipped, true);
});

test("audio-specific input trim is identical in offline rendering", async () => {
  const source = makeMonoBuffer(
      0.25,
      (time) => 0.08 * Math.sin(2 * Math.PI * 440 * time),
    ),
    [normal, trimmed] = await Promise.all([
      renderMix(source, bypassSettings()),
      renderMix(source, bypassSettings(), {
        start: 0,
        end: source.duration,
        inputTrimDb: -6,
      }),
    ]),
    from = Math.round(0.03 * SAMPLE_RATE),
    normalRms = rms(normal.getChannelData(0), from, source.length),
    trimmedRms = rms(trimmed.getChannelData(0), from, source.length);
  assert.ok(Math.abs(trimmedRms / normalRms - 10 ** (-6 / 20)) < 0.002);
});

test("positive input trim uses the same dB law without rebuilding processing", async () => {
  resetAudioEngineMetrics();
  const source = makeMonoBuffer(
      0.25,
      (time) => 0.02 * Math.sin(2 * Math.PI * 440 * time),
    ),
    [normal, boosted] = await Promise.all([
      renderMix(source, bypassSettings()),
      renderMix(source, bypassSettings(), {
        start: 0,
        end: source.duration,
        inputTrimDb: 6,
      }),
    ]),
    from = Math.round(0.03 * SAMPLE_RATE),
    normalRms = rms(normal.getChannelData(0), from, source.length),
    boostedRms = rms(boosted.getChannelData(0), from, source.length);
  assert.ok(Math.abs(boostedRms / normalRms - 10 ** (6 / 20)) < 0.004);
});

test("shared master output leaves safe monitoring levels unchanged", async () => {
  const source = makeMonoBuffer(
      0.25,
      (time) => 0.1 * Math.sin(2 * Math.PI * 440 * time),
    ),
    rendered = await renderMix(source, bypassSettings()),
    from = Math.round(0.02 * SAMPLE_RATE),
    inputRms = rms(source.getChannelData(0), from, source.length),
    outputRms = rms(rendered.getChannelData(0), from, source.length);
  assert.ok(Math.abs(outputRms / inputRms - 1) < 0.005);
});

test("offline EQ audibly changes a tone at the selected peak frequency", async () => {
  const tone = makeMonoBuffer(
    0.3,
    (time) => 0.08 * Math.sin(2 * Math.PI * 1000 * time),
  );
  const flat = bypassSettings();
  flat.eq.on = true;
  flat.eq.lowCutOn = false;
  flat.eq.peaks.forEach((peak) => {
    peak.on = false;
  });
  const boosted = structuredClone(flat);
  boosted.eq.peaks[0] = { on: true, frequency: 1000, gain: 12, q: 2 };
  const [dry, wet] = await Promise.all([
    renderMix(tone, flat),
    renderMix(tone, boosted),
  ]);
  const from = Math.round(0.08 * SAMPLE_RATE),
    to = tone.length;
  assert.ok(
    rms(wet.getChannelData(0), from, to) >
      rms(dry.getChannelData(0), from, to) * 2.5,
  );
});

test("long and short reverbs each create a real tail after the source ends", async () => {
  const impulse = makeMonoBuffer(0.04, (_time, index) =>
    index === 0 ? 0.8 : 0,
  );
  const makeReverbCase = (slot) => {
    const settings = bypassSettings();
    const reverb = settings[slot];
    reverb.type = slot === "longReverb" ? "hall" : "plate";
    reverb.mix = 100;
    reverb.preDelayMs = 0;
    reverb.decay = 0.35;
    reverb.size = 1;
    reverb.lowShelfDb = 0;
    reverb.highShelfDb = 0;
    return settings;
  };
  const [long, short] = await Promise.all([
    renderMix(impulse, makeReverbCase("longReverb")),
    renderMix(impulse, makeReverbCase("shortReverb")),
  ]);
  assert.ok(energy(long.getChannelData(0), impulse.length) > 1e-7);
  assert.ok(energy(short.getChannelData(0), impulse.length) > 1e-7);
});

test("reverb EQ response and rendered tail both react to the full wet-EQ settings", async () => {
  const impulse = makeMonoBuffer(0.04, (_time, index) =>
    index === 0 ? 0.8 : 0,
  );
  const open = bypassSettings();
  open.longReverb.type = "hall";
  open.longReverb.mix = 100;
  open.longReverb.preDelayMs = 0;
  open.longReverb.decay = 0.35;
  open.longReverb.size = 1;
  open.longReverb.eqOn = false;
  const shaped = structuredClone(open);
  shaped.longReverb.eqOn = true;
  shaped.longReverb.lowCutOn = true;
  shaped.longReverb.lowCutHz = 700;
  shaped.longReverb.highCutOn = true;
  shaped.longReverb.highCutHz = 1600;
  shaped.longReverb.lowShelfOn = true;
  shaped.longReverb.lowShelfDb = -36;
  shaped.longReverb.highShelfOn = true;
  shaped.longReverb.highShelfDb = -36;
  shaped.longReverb.peaks[0] = { on: true, frequency: 1100, gain: 12, q: 2 };
  const response = createReverbEqResponseReader(shaped.longReverb);
  assert.ok(response(1100) > response(200));
  const [wide, filtered] = await Promise.all([
    renderMix(impulse, open),
    renderMix(impulse, shaped),
  ]);
  assert.ok(
    Math.abs(
      energy(wide.getChannelData(0), impulse.length) -
        energy(filtered.getChannelData(0), impulse.length),
    ) > 1e-6,
  );
});

test("reverb compensation gain changes realtime and offline stage level", async () => {
  const tone = makeMonoBuffer(
    0.12,
    (time) => 0.05 * Math.sin(2 * Math.PI * 440 * time),
  );
  const base = bypassSettings();
  base.longReverb.type = "hall";
  base.longReverb.mix = 0;
  base.longReverb.gainDb = 0;
  const boosted = structuredClone(base);
  boosted.longReverb.gainDb = 6;
  const [plain, louder] = await Promise.all([
    renderMix(tone, base),
    renderMix(tone, boosted),
  ]);
  assert.ok(
    rms(louder.getChannelData(0), 0, tone.length) >
      rms(plain.getChannelData(0), 0, tone.length) * 1.9,
  );
});

test("legacy send and return presets migrate into one dry-wet value", () => {
  const legacy = structuredClone(DEFAULT_SETTINGS);
  delete legacy.longReverb.mix;
  legacy.longReverb.send = 40;
  legacy.longReverb.returnDb = -6.0206;
  const migrated = mergeSettings(legacy);
  assert.ok(Math.abs(migrated.longReverb.mix - 20) < 0.01);
  assert.equal("send" in migrated.longReverb, false);
  assert.equal("returnDb" in migrated.longReverb, false);
});

test("preset JSON round-trip preserves every EQ and dual-reverb parameter", () => {
  const preset = {
    id: "custom",
    name: "测试人声",
    scope: "overall",
    settings: cloneSettings(),
    createdAt: 42,
  };
  preset.settings.eq.peaks[2].gain = 7.5;
  preset.settings.longReverb.decay = 2.35;
  preset.settings.shortReverb.highShelfDb = -18;
  const json = serializePresetDocument(preset);
  const [restored] = parsePresetDocument(json, 1000);
  assert.equal(restored.name, preset.name);
  assert.equal(restored.scope, "overall");
  assert.deepEqual(restored.settings, preset.settings);
  assert.throws(
    () => parsePresetDocument(json.replace('"version": 1', '"version": 99')),
    /PRESET_VERSION_UNSUPPORTED/,
  );
});

test("legacy and imported presets migrate into the correct overall or processor scope", () => {
  assert.equal(inferPresetScope({ name: "混响", settings: cloneSettings() }), "longReverb");
  assert.equal(inferPresetScope({ name: "人声整套", settings: cloneSettings() }), "overall");
  assert.equal(
    normalizeStoredPreset({
      id: "eq-only",
      name: "我的 EQ",
      settings: { eq: cloneSettings().eq },
      createdAt: 1,
    })?.scope,
    "eq",
  );
});

test("trim slicing and offline range rendering use the exact requested sample range", async () => {
  const input = makeMonoBuffer(1, (_time, index) => index / SAMPLE_RATE);
  const context = new NodeOfflineAudioContext(1, input.length, SAMPLE_RATE);
  const sliced = sliceBuffer(context, input, 0.2, 0.7);
  assert.equal(
    sliced.length,
    Math.ceil(0.7 * SAMPLE_RATE) - Math.floor(0.2 * SAMPLE_RATE),
  );
  assert.equal(
    sliced.getChannelData(0)[0],
    input.getChannelData(0)[Math.floor(0.2 * SAMPLE_RATE)],
  );
  const rendered = await renderMix(input, bypassSettings(), {
    start: 0.2,
    end: 0.7,
  });
  assert.equal(rendered.length, Math.ceil(0.5 * SAMPLE_RATE));
});

test("100 EQ changes reuse one live graph without IR or offline work", () => {
  const settings = bypassSettings();
  settings.eq.on = true;
  const context = new NodeOfflineAudioContext(2, SAMPLE_RATE, SAMPLE_RATE);
  resetAudioEngineMetrics();
  const graph = createLiveMixerGraph(context, context.destination, settings);
  assert.equal(graph.analyser.fftSize, 4096);
  assert.equal(graph.reverbAnalysers.long.fftSize, 4096);
  assert.equal(graph.reverbAnalysers.short.fftSize, 4096);
  const started = performance.now();
  for (let index = 0; index < 100; index++) {
    settings.eq.peaks[0].gain = (index % 25) - 12;
    graph.apply(settings);
  }
  const elapsed = performance.now() - started;
  assert.deepEqual(getAudioEngineMetrics(), {
    graphBuilds: 1,
    impulseBuilds: 0,
    offlineRenders: 0,
  });
  assert.ok(elapsed < 200, `100 live EQ updates took ${elapsed.toFixed(1)} ms`);
  graph.disconnect();
});

test("reverb IR refresh is cached and isolated per bus", () => {
  const settings = cloneSettings();
  settings.shortReverb.type = "off";
  const context = new NodeOfflineAudioContext(2, SAMPLE_RATE, SAMPLE_RATE);
  resetAudioEngineMetrics();
  const graph = createLiveMixerGraph(context, context.destination, settings);
  assert.deepEqual(getAudioEngineMetrics(), {
    graphBuilds: 1,
    impulseBuilds: 1,
    offlineRenders: 0,
  });

  settings.eq.peaks[0].gain = 6;
  settings.longReverb.mix = 18;
  graph.apply(settings);
  assert.equal(
    getAudioEngineMetrics().impulseBuilds,
    1,
    "EQ、Dry/Wet 不应重算 IR",
  );

  settings.longReverb.decay = 1.8;
  graph.refreshImpulse("long", settings.longReverb);
  graph.refreshImpulse("long", settings.longReverb);
  graph.refreshImpulse("short", settings.shortReverb);
  assert.equal(
    getAudioEngineMetrics().impulseBuilds,
    2,
    "长混响只生成一次新 IR，关闭的短混响不生成",
  );
  graph.disconnect();
});

test("parameter effects never rebuild Source or start offline rendering", async () => {
  const client = await readFile(
    new URL("../app/mixer-client.tsx", import.meta.url),
    "utf8",
  );
  assert.equal((client.match(/renderMix\(/g) || []).length, 1);
  assert.equal((client.match(/createBufferSource\(/g) || []).length, 1);
  assert.match(client, /graphRef\.current\?\.apply\(settings\)/);
  assert.match(
    client,
    /graph\.refreshImpulse\("long", settingsRef\.current\.longReverb\)/,
  );
  assert.match(
    client,
    /graph\.refreshImpulse\("short", settingsRef\.current\.shortReverb\)/,
  );
  assert.equal((client.match(/\n\s*220,/g) || []).length, 2);
  assert.doesNotMatch(client, /OfflineAudioContext/);
});

test("loop boundaries update the active Source without restarting playback", async () => {
  const client = await readFile(
    new URL("../app/mixer-client.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    client,
    /source\.loop = validLoop;[\s\S]*source\.loopStart = transport\.loopStart;[\s\S]*source\.loopEnd = transport\.loopEnd;/,
  );
  const [loopEffect = ""] =
    client.match(
      /useEffect\(\(\) => \{\s*const source = sourceRef\.current;[\s\S]*?\}, \[loopEnabled, loopEnd, loopStart\]\);/,
    ) || [];
  assert.match(loopEffect, /source\.loop = loopEnabled/);
  assert.match(
    loopEffect,
    /source\.loopStart = loopStart;\s*source\.loopEnd = loopEnd/,
  );
  assert.doesNotMatch(
    loopEffect,
    /stopPlayback|startPlayback|createBufferSource/,
  );
});

test("playhead animation avoids full React renders and pause resumes from its live position", async () => {
  const client = await readFile(
    new URL("../app/mixer-client.tsx", import.meta.url),
    "utf8",
  );
  assert.match(client, /dispatchEvent\(new CustomEvent\(PLAYHEAD_EVENT/);
  assert.doesNotMatch(
    client,
    /playheadRef\.current = next; setPlayhead\(next\)/,
  );
  assert.match(
    client,
    /startPlayback\([\s\S]*playheadRef\.current >= \(trimEnabled \? trimEnd : duration\)[\s\S]*\? trimStart[\s\S]*: 0[\s\S]*: playheadRef\.current,[\s\S]*\)/,
  );
  assert.match(
    client,
    /source\.onended = \(\) => \{[\s\S]*playheadRef\.current = liveEnd;[\s\S]*stopPlayback\(\);/,
  );
});

test("RTA is prepared on import and Q quick controls wait for a Peak selection", async () => {
  const client = await readFile(
    new URL("../app/mixer-client.tsx", import.meta.url),
    "utf8",
  );
  const importSection = client.slice(
    client.indexOf("const importAudio"),
    client.indexOf("const persistPresets"),
  );
  assert.match(
    importSection,
    /createLiveMixerGraph\(context, context\.destination, settingsRef\.current\)/,
  );
  assert.match(
    importSection,
    /contextNeedsUserActivationRef\.current = true/,
  );
  assert.match(importSection, /setReverbAnalysers\(graph\.reverbAnalysers\)/);
  assert.match(importSection, /analyzeInputHeadroom\(decoded\)/);
  assert.match(importSection, /graph\.setInputTrim\(headroom\.inputTrimDb\)/);
  assert.match(client, /qVisible && <div className="eq-graph-q">/);
  assert.match(client, /typeof eqBand !== "number" \|\| peakSelected/);
  assert.match(client, /WET RTA[\s\S]*已开启/);
});

test("the detected input trim feeds both realtime playback and offline export", async () => {
  const client = await readFile(
    new URL("../app/mixer-client.tsx", import.meta.url),
    "utf8",
  );
  const playbackSection = client.slice(
      client.indexOf("const startPlayback"),
      client.indexOf("const togglePlayback"),
    ),
    exportSection = client.slice(
      client.indexOf("const exportMix"),
      client.indexOf("const seek"),
    );
  assert.match(
    playbackSection,
    /graph\.setInputTrim\(inputTrimDbRef\.current\)/,
  );
  assert.match(exportSection, /inputTrimDb: inputTrimDbRef\.current/);
  assert.match(client, /graphRef\.current\?\.setInputTrim\(next\)/);
  assert.match(client, /<InputTrimKnob[\s\S]*onChange={updateInputTrim}/);
  assert.match(client, /INPUT_TRIM_GUIDE_KEY[\s\S]*localStorage\.setItem\(INPUT_TRIM_GUIDE_KEY, "seen"\)/);
  assert.match(client, /onExplain={explainInputTrim}/);
  assert.match(client, /实时试听和导出使用同一个数值/);
});

test("the butterfly presents the dynamic-trim update greeting only once", async () => {
  const client = await readFile(
    new URL("../app/mixer-client.tsx", import.meta.url),
    "utf8",
  );
  assert.match(client, /UPDATE_GREETING_KEY = "one-voice-lite\.update-greeting\.dynamic-trim\.v1"/);
  assert.match(client, /localStorage\.getItem\(UPDATE_GREETING_KEY\) === "seen"/);
  assert.match(client, /智能动态管理与 INPUT TRIM 旋钮/);
  assert.match(client, /localStorage\.setItem\(UPDATE_GREETING_KEY, "seen"\)/);
});

test("iOS playback rebuilds the context created after the file picker", async () => {
  const client = await readFile(
    new URL("../app/mixer-client.tsx", import.meta.url),
    "utf8",
  );
  const playbackSection = client.slice(
    client.indexOf("const startPlayback"),
    client.indexOf("const togglePlayback"),
  );
  assert.match(
    playbackSection,
    /contextNeedsUserActivationRef\.current \|\|[\s\S]*isInterruptedAudioContext\(context\)/,
  );
  assert.match(
    playbackSection,
    /requestMediaPlaybackChannel\(\);[\s\S]*stopPlayback\(\)/,
  );
  assert.match(playbackSection, /context = createBrowserAudioContext\(\)/);
  assert.match(
    playbackSection,
    /const resume = context\.resume\(\);[\s\S]*primeAudioOutput\(context\);[\s\S]*await resume/,
  );
  assert.match(
    playbackSection,
    /if \(isInterruptedAudioContext\(context\)\) await context\.resume\(\)/,
  );
});
