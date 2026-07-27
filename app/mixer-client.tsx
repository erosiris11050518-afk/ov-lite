"use client";

import {
  ChangeEvent,
  CSSProperties,
  PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  analyzeInputHeadroom,
  clamp,
  createEqResponseReader,
  createLiveMixerGraph,
  createReverbEqResponseReader,
  DEFAULT_SETTINGS,
  type LiveMixerGraph,
  mergeSettings,
  type MixerSettings,
  renderMix,
  type ReverbSettings,
  type ReverbType,
} from "./audio-engine";
import { getParameterTip, type ParameterTip } from "./parameter-guidance";
import {
  normalizeStoredPreset,
  parsePresetDocument,
  type Preset,
  type PresetScope,
  serializePresetDocument,
} from "./presets";
import { encodeMp3, encodeWavPcm } from "./export-codecs";

type Theme = "light" | "dark";
type ModuleKey =
  | "trim"
  | "loop"
  | "eq"
  | "longReverb"
  | "shortReverb"
  | "export";
type LoopPick = "start" | "end" | null;
type ExportProfile = "lossless" | "social";

const PRESET_KEY = "one-voice-lite.presets.v1";
const THEME_KEY = "one-voice-lite.theme.v1";
const GUIDE_TUTOR_MODE_KEY = "one-voice-lite.butterfly.tutor-mode.v1";
const UPDATE_GREETING_KEY = "one-voice-lite.update-greeting.dynamic-trim.v1";
const INPUT_TRIM_GUIDE_KEY = "one-voice-lite.guide.input-trim.v1";
const PARAMETER_HELP_EVENT = "onevoice-lite:parameter-help";
const BUTTERFLY_NOTICE_EVENT = "onevoice-lite:butterfly-notice";
const PLAYHEAD_EVENT = "onevoice-lite:playhead";
const BUTTERFLY_IMAGE = `${import.meta.env.BASE_URL || "/"}butterfly-guide.png`;
const MODULES: { key: ModuleKey; label: string; short: string }[] = [
  { key: "trim", label: "裁剪", short: "裁剪" },
  { key: "loop", label: "循环", short: "循环" },
  { key: "eq", label: "参数均衡器", short: "EQ" },
  { key: "longReverb", label: "长混响", short: "长混响" },
  { key: "shortReverb", label: "短混响", short: "短混响" },
  { key: "export", label: "导出混音", short: "导出" },
];

type SafariAudioWindow = Window &
  typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
  };

type SafariAudioNavigator = Navigator & {
  audioSession?: {
    type: string;
  };
};

const requestMediaPlaybackChannel = () => {
  const audioSession = (navigator as SafariAudioNavigator).audioSession;
  if (!audioSession) return;
  try {
    audioSession.type = "playback";
  } catch {}
};

const createBrowserAudioContext = () => {
  const AudioContextConstructor =
    window.AudioContext ||
    (window as SafariAudioWindow).webkitAudioContext;
  if (!AudioContextConstructor)
    throw new Error("This browser does not support Web Audio");
  try {
    return new AudioContextConstructor({ latencyHint: "interactive" });
  } catch {
    return new AudioContextConstructor();
  }
};

const isInterruptedAudioContext = (context: AudioContext) =>
  (context.state as string) === "interrupted";

const primeAudioOutput = (context: AudioContext) => {
  const oscillator = context.createOscillator(),
    silent = context.createGain();
  silent.gain.value = 0;
  oscillator.connect(silent).connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.001);
};

const formatTime = (seconds: number, precise = false) =>
  `${Math.floor(Math.max(0, seconds) / 60)}:${(Math.max(0, seconds) % 60).toFixed(precise ? 2 : 1).padStart(precise ? 5 : 4, "0")}`;
const requestParameterHelp = (label: string, module = "") =>
  window.dispatchEvent(
    new CustomEvent(PARAMETER_HELP_EVENT, { detail: { label, module } }),
  );
const requestButterflyNotice = (message: string) =>
  window.dispatchEvent(
    new CustomEvent(BUTTERFLY_NOTICE_EVENT, { detail: { message } }),
  );

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function AdvancedRange({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  module,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  module: string;
  onChange: (value: number) => void;
}) {
  const shown =
    step < 1 ? value.toFixed(step < 0.1 ? 2 : 1) : Math.round(value);
  const help = () => requestParameterHelp(label, module);
  const teachable = ["eq", "reverb", "longReverb", "shortReverb"].includes(
    module,
  );
  return (
    <div className="advanced-range">
      <span>
        <span>{label}</span>
        {teachable && (
          <button
            type="button"
            className="parameter-help-trigger"
            onClick={help}
            aria-label={`查看${label}教学`}
          >
            ?
          </button>
        )}
        <strong>
          {shown}
          {unit}
        </strong>
      </span>
      <div className="fine-control">
        <button
          type="button"
          onClick={() => onChange(clamp(value - step, min, max))}
        >
          −
        </button>
        <input
          type="range"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-label={label}
        />
        <button
          type="button"
          onClick={() => onChange(clamp(value + step, min, max))}
        >
          ＋
        </button>
      </div>
    </div>
  );
}

const INPUT_TRIM_MIN_DB = -18;
const INPUT_TRIM_MAX_DB = 12;
const INPUT_TRIM_STEP_DB = 0.5;

function InputTrimKnob({
  value,
  recommended,
  disabled,
  onChange,
  onFirstUse,
  onExplain,
}: {
  value: number;
  recommended: number;
  disabled: boolean;
  onChange: (value: number) => void;
  onFirstUse: () => void;
  onExplain: () => void;
}) {
  const dragRef = useRef<{ pointerId: number; y: number; value: number } | null>(
    null,
  );
  const normalized =
    (value - INPUT_TRIM_MIN_DB) / (INPUT_TRIM_MAX_DB - INPUT_TRIM_MIN_DB);
  const angle = -135 + normalized * 270;
  const commit = (next: number) =>
    onChange(
      Math.round(
        clamp(next, INPUT_TRIM_MIN_DB, INPUT_TRIM_MAX_DB) /
          INPUT_TRIM_STEP_DB,
      ) * INPUT_TRIM_STEP_DB,
    );
  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    onFirstUse();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, y: event.clientY, value };
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    commit(drag.value + (drag.y - event.clientY) * 0.12);
  };
  const pointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };
  const shown = `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`;
  return (
    <section className={`input-trim-control ${value > 0 ? "boosted" : ""}`}>
      <div className="input-trim-copy">
        <div>
          <strong>INPUT TRIM</strong>
          <button
            type="button"
            className="input-trim-help"
            onClick={onExplain}
            aria-label="请小蝶介绍 INPUT TRIM 与动态管理"
          >
            ?
          </button>
        </div>
        <span>输入音量 · 实时试听与导出同步</span>
        {value > 0 && <small>正增益会提高进入动态处理前的电平</small>}
      </div>
      <div
        className="input-trim-knob"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="输入音量 TRIM"
        aria-valuemin={INPUT_TRIM_MIN_DB}
        aria-valuemax={INPUT_TRIM_MAX_DB}
        aria-valuenow={value}
        aria-valuetext={shown}
        aria-disabled={disabled}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
        onDoubleClick={() => commit(recommended)}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowRight") {
            event.preventDefault();
            onFirstUse();
            commit(value + INPUT_TRIM_STEP_DB);
          } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
            event.preventDefault();
            onFirstUse();
            commit(value - INPUT_TRIM_STEP_DB);
          } else if (event.key === "Home") {
            event.preventDefault();
            commit(INPUT_TRIM_MIN_DB);
          } else if (event.key === "End") {
            event.preventDefault();
            commit(INPUT_TRIM_MAX_DB);
          }
        }}
        style={
          {
            "--trim-angle": `${angle}deg`,
            "--trim-progress": `${normalized * 75}%`,
          } as CSSProperties
        }
      >
        <i aria-hidden="true" />
        <output>{shown}</output>
      </div>
      <div className="input-trim-actions">
        <button type="button" disabled={disabled} onClick={() => { onFirstUse(); commit(value - INPUT_TRIM_STEP_DB); }} aria-label="输入音量降低 0.5 dB">−</button>
        <input type="range" min={INPUT_TRIM_MIN_DB} max={INPUT_TRIM_MAX_DB} step={INPUT_TRIM_STEP_DB} value={value} disabled={disabled} onChange={(event) => { onFirstUse(); commit(Number(event.target.value)); }} aria-label="输入音量精确调节" />
        <button type="button" disabled={disabled} onClick={() => { onFirstUse(); commit(value + INPUT_TRIM_STEP_DB); }} aria-label="输入音量提高 0.5 dB">+</button>
        <button type="button" className="input-trim-reset" disabled={disabled || Math.abs(value - recommended) < 0.01} onClick={() => { onFirstUse(); commit(recommended); }}>
          恢复自动建议 {recommended > 0 ? "+" : ""}{recommended.toFixed(1)} dB
        </button>
      </div>
    </section>
  );
}

function ButterflyGuide({
  module,
  onOpenOverview,
}: {
  module: ModuleKey;
  onOpenOverview: () => void;
}) {
  const guideRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false),
    [tip, setTip] = useState<ParameterTip | null>(null),
    [notice, setNotice] = useState(""),
    [tutorMode, setTutorMode] = useState(
      () =>
        typeof window !== "undefined" &&
        localStorage.getItem(GUIDE_TUTOR_MODE_KEY) === "on",
    ),
    [popoverBelow, setPopoverBelow] = useState(false),
    [popoverAlignLeft, setPopoverAlignLeft] = useState(false);
  const placePopover = useCallback(() => {
    const rect = guideRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPopoverBelow(rect.top < Math.min(430, window.innerHeight * 0.58));
    setPopoverAlignLeft(rect.left < Math.min(320, window.innerWidth * 0.62));
  }, []);
  useEffect(() => {
    document.documentElement.dataset.tutor = tutorMode ? "on" : "off";
  }, [tutorMode]);
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ label: string; module: string }>)
        .detail;
      if (
        !detail?.label ||
        !tutorMode ||
        !["eq", "reverb", "longReverb", "shortReverb"].includes(detail.module)
      )
        return;
      const guideModule =
        detail.module === "longReverb" || detail.module === "shortReverb"
          ? "reverb"
          : detail.module || module;
      setTip(getParameterTip(guideModule, detail.label));
      setOpen(true);
      requestAnimationFrame(placePopover);
    };
    window.addEventListener(PARAMETER_HELP_EVENT, listener);
    return () => window.removeEventListener(PARAMETER_HELP_EVENT, listener);
  }, [module, placePopover, tutorMode]);
  useEffect(() => {
    const listener = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string }>).detail?.message;
      if (!message) return;
      setTip(null);
      setNotice(message);
      setOpen(true);
      requestAnimationFrame(placePopover);
    };
    window.addEventListener(BUTTERFLY_NOTICE_EVENT, listener);
    return () => window.removeEventListener(BUTTERFLY_NOTICE_EVENT, listener);
  }, [placePopover]);
  const chooseTutorMode = (enabled: boolean) => {
    localStorage.setItem(GUIDE_TUTOR_MODE_KEY, enabled ? "on" : "off");
    setTutorMode(enabled);
    setTip(null);
    setNotice("");
  };
  const intro =
    module === "eq"
      ? {
          title: tutorMode ? "参数教学模式已打开" : "需要时再叫小蝶",
          line: tutorMode
            ? "点击参数旁的问号，我会解释听感和调节方向。"
            : "打开参数教学后，只讲 EQ 与混响参数。",
        }
      : module === "longReverb" || module === "shortReverb"
        ? {
            title: tutorMode ? "参数教学模式已打开" : "需要时再叫小蝶",
            line: tutorMode
              ? "点击参数旁的问号，我会解释听感方向；拖动参数不会打扰你。"
              : "打开参数教学后，只讲 EQ 与混响参数。",
          }
        : {
            title: "小蝶默认不会打扰你",
            line: "裁剪与循环不提供教学；需要处理器参数讲解时再打开教学模式。",
          };
  return (
    <aside
      ref={guideRef}
      className={`butterfly-guide prefer-blank-space ${popoverBelow ? "popover-below" : ""} ${popoverAlignLeft ? "popover-align-left" : ""}`}
      aria-label="小蝶参数引导"
    >
      {open && (
        <div className="butterfly-popover">
          <header>
            <b>小蝶引导</b>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭小蝶引导"
            >
              ×
            </button>
          </header>
          {notice ? (
            <div className="butterfly-notice">
              <strong>小蝶提醒</strong>
              <span>{notice}</span>
            </div>
          ) : tip ? (
            <div className="butterfly-tip">
              <strong>
                {tip.title}：{tip.summary}
              </strong>
              <span>
                <b>调大</b>
                {tip.bigger}
              </span>
              <span>
                <b>调小</b>
                {tip.smaller}
              </span>
              <span>
                <b>人声</b>
                {tip.vocal}
              </span>
            </div>
          ) : (
            <div className="butterfly-intro">
              <strong>{intro.title}</strong>
              <span>{intro.line}</span>
            </div>
          )}
          <div className="butterfly-tutor-mode">
            <span>
              <strong>处理器参数教学</strong>
              <small>
                {tutorMode
                  ? "已开启 · 点参数旁的 ? 查看"
                  : "仅 EQ、长混响、短混响"}
              </small>
            </span>
            <button
              type="button"
              className={tutorMode ? "active" : ""}
              aria-pressed={tutorMode}
              onClick={() => chooseTutorMode(!tutorMode)}
            >
              {tutorMode ? "关闭" : "打开"}
            </button>
          </div>
          <button
            type="button"
            className="butterfly-extension"
            onClick={() => {
              setOpen(false);
              onOpenOverview();
            }}
          >
            <span>处理链开关</span>
            <strong>到顶部快速跳转，并随时打开或关闭</strong>
            <i aria-hidden="true">→</i>
          </button>
        </div>
      )}
      <button
        className="butterfly-orb"
        type="button"
        onClick={() => {
          setTip(null);
          setNotice("");
          setOpen((value) => !value);
          requestAnimationFrame(placePopover);
        }}
        aria-label={open ? "收起小蝶" : "打开小蝶"}
      >
        <span
          aria-hidden="true"
          style={{ backgroundImage: `url('${BUTTERFLY_IMAGE}')` }}
        />
      </button>
    </aside>
  );
}

function Timeline({
  buffer,
  duration,
  trimStart,
  trimEnd,
  loopStart,
  loopEnd,
  loopEnabled,
  playhead,
  zoom,
  mode,
  loopPick,
  isPlaying,
  onSeek,
  onZoom,
  onLoopStart,
  onLoopEnd,
  onLoopPickDone,
  togglePlayback,
}: {
  buffer: AudioBuffer | null;
  duration: number;
  trimStart: number;
  trimEnd: number;
  loopStart: number;
  loopEnd: number;
  loopEnabled: boolean;
  playhead: number;
  zoom: number;
  mode: "trim" | "loop";
  loopPick: LoopPick;
  isPlaying: boolean;
  onSeek: (time: number) => void;
  onZoom: (zoom: number) => void;
  onLoopStart: (time: number) => void;
  onLoopEnd: (time: number) => void;
  onLoopPickDone: () => void;
  togglePlayback: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null),
    readoutRef = useRef<HTMLElement | null>(null),
    dragRef = useRef<"seek" | "loopStart" | "loopEnd" | null>(null),
    livePlayheadRef = useRef(playhead);
  const peaks = useMemo(() => {
    if (!buffer) return [] as number[];
    const data = buffer.getChannelData(0),
      result: number[] = [];
    for (let bucket = 0; bucket < 420; bucket++) {
      const from = Math.floor((bucket / 420) * data.length),
        to = Math.max(from + 1, Math.floor(((bucket + 1) / 420) * data.length));
      let peak = 0;
      for (let index = from; index < to; index++)
        peak = Math.max(peak, Math.abs(data[index]));
      result.push(peak);
    }
    return result;
  }, [buffer]);
  const viewDuration = duration ? duration / zoom : 1,
    center = clamp(
      playhead || duration / 2,
      viewDuration / 2,
      Math.max(viewDuration / 2, duration - viewDuration / 2),
    ),
    viewStart = clamp(
      center - viewDuration / 2,
      0,
      Math.max(0, duration - viewDuration),
    );
  const draw = useCallback(
    (position: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect(),
        dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      const c = canvas.getContext("2d");
      if (!c) return;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      const css = getComputedStyle(document.documentElement),
        fg = css.getPropertyValue("--text"),
        muted = css.getPropertyValue("--muted"),
        soft = css.getPropertyValue("--soft"),
        line = css.getPropertyValue("--line"),
        loopColor = css.getPropertyValue("--loop");
      c.fillStyle = soft;
      c.fillRect(0, 0, rect.width, rect.height);
      c.strokeStyle = line;
      for (let i = 0; i <= 4; i++) {
        const x = (i / 4) * rect.width;
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, rect.height);
        c.stroke();
        c.fillStyle = muted;
        c.font = "9px Arial";
        c.fillText(
          formatTime(viewStart + (viewDuration * i) / 4, true),
          x + 3,
          11,
        );
      }
      const xOf = (time: number) =>
        ((time - viewStart) / viewDuration) * rect.width;
      c.strokeStyle = fg;
      c.globalAlpha = 0.78;
      c.beginPath();
      peaks.forEach((peak, index) => {
        const time = (index / Math.max(1, peaks.length - 1)) * duration;
        if (time < viewStart || time > viewStart + viewDuration) return;
        const x = xOf(time),
          amplitude = peak * (rect.height - 28) * 0.45;
        c.moveTo(x, rect.height / 2 - amplitude + 6);
        c.lineTo(x, rect.height / 2 + amplitude + 6);
      });
      c.stroke();
      c.globalAlpha = 1;
      const selectedStart = mode === "trim" ? trimStart : loopStart,
        selectedEnd = mode === "trim" ? trimEnd : loopEnd,
        x1 = clamp(xOf(selectedStart), 0, rect.width),
        x2 = clamp(xOf(selectedEnd), 0, rect.width);
      if (mode === "trim") {
        c.globalAlpha = 0.24;
        c.fillStyle = muted;
        c.fillRect(0, 14, x1, rect.height - 14);
        c.fillRect(x2, 14, rect.width - x2, rect.height - 14);
        c.globalAlpha = 1;
        c.fillStyle = fg;
        c.fillRect(x1, 14, 2, rect.height - 14);
        c.fillRect(x2 - 2, 14, 2, rect.height - 14);
      }
      if (loopEnabled) {
        const lx1 = clamp(xOf(loopStart), 0, rect.width),
          lx2 = clamp(xOf(loopEnd), 0, rect.width);
        c.globalAlpha = 0.17;
        c.fillStyle = loopColor;
        c.fillRect(lx1, 14, lx2 - lx1, rect.height - 14);
        c.globalAlpha = 1;
        c.fillStyle = loopColor;
        c.fillRect(lx1, 14, 3, rect.height - 14);
        c.fillRect(lx2 - 3, 14, 3, rect.height - 14);
      }
      const px = xOf(position);
      if (px >= 0 && px <= rect.width) {
        c.fillStyle = fg;
        c.fillRect(px - 1, 0, 2, rect.height);
      }
    },
    [
      duration,
      loopEnabled,
      loopEnd,
      loopStart,
      mode,
      peaks,
      trimEnd,
      trimStart,
      viewDuration,
      viewStart,
    ],
  );
  useEffect(() => {
    livePlayheadRef.current = playhead;
    if (readoutRef.current)
      readoutRef.current.textContent = formatTime(playhead, true);
    draw(playhead);
  }, [draw, playhead]);
  useEffect(() => {
    const listener = (event: Event) => {
      const next = (event as CustomEvent<number>).detail;
      livePlayheadRef.current = next;
      if (readoutRef.current)
        readoutRef.current.textContent = formatTime(next, true);
      draw(next);
    };
    window.addEventListener(PLAYHEAD_EVENT, listener);
    return () => window.removeEventListener(PLAYHEAD_EVENT, listener);
  }, [draw]);
  const timeAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return clamp(
      viewStart + ((event.clientX - rect.left) / rect.width) * viewDuration,
      trimStart,
      trimEnd,
    );
  };
  const pointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = event.currentTarget.getBoundingClientRect(),
      x = event.clientX - rect.left,
      xOf = (time: number) => ((time - viewStart) / viewDuration) * rect.width;
    dragRef.current =
      loopPick === "start"
        ? "loopStart"
        : loopPick === "end"
          ? "loopEnd"
          : loopEnabled && Math.abs(x - xOf(loopStart)) < 24
            ? "loopStart"
            : loopEnabled && Math.abs(x - xOf(loopEnd)) < 24
              ? "loopEnd"
              : "seek";
    const time = timeAt(event);
    if (dragRef.current === "loopStart") onLoopStart(time);
    else if (dragRef.current === "loopEnd") onLoopEnd(time);
    else onSeek(time);
  };
  const pointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    event.preventDefault();
    const time = timeAt(event);
    if (dragRef.current === "loopStart") onLoopStart(time);
    else if (dragRef.current === "loopEnd") onLoopEnd(time);
    else onSeek(time);
  };
  const pointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    if (loopPick && dragRef.current !== "seek") onLoopPickDone();
    dragRef.current = null;
  };
  return (
    <div className="timeline-panel">
      <canvas
        ref={canvasRef}
        className="timeline-canvas"
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={pointerUp}
        aria-label={
          loopPick
            ? `拖动选择循环${loopPick === "start" ? "起点" : "终点"}`
            : "音频波形定位"
        }
      />
      <div className="timeline-readout">
        <button
          className="timeline-play"
          onClick={togglePlayback}
          disabled={!buffer}
          aria-label={isPlaying ? "暂停" : "播放"}
        >
          {isPlaying ? "Ⅱ" : "▶"}
        </button>
        <strong ref={readoutRef}>{formatTime(playhead, true)}</strong>
        <span>
          {mode === "trim" ? "裁剪" : "循环"}{" "}
          {formatTime(mode === "trim" ? trimStart : loopStart, true)} —{" "}
          {formatTime(mode === "trim" ? trimEnd : loopEnd, true)}
        </span>
      </div>
      <div className="timeline-tools">
        <label>
          <span>波形缩放 {zoom.toFixed(1)}× · 波形内拖动定位</span>
          <input
            type="range"
            min="1"
            max="16"
            step=".5"
            value={zoom}
            onChange={(event) => onZoom(Number(event.target.value))}
          />
        </label>
        <label>
          <span>定位标尺 {formatTime(playhead, true)}</span>
          <input
            type="range"
            min={trimStart}
            max={Math.max(trimStart + 0.001, trimEnd)}
            step=".001"
            value={playhead}
            onChange={(event) => onSeek(Number(event.target.value))}
            aria-label="拖动定位标尺"
          />
        </label>
      </div>
    </div>
  );
}

type EqFilterNode = "lowCut" | "lowShelf" | "highShelf" | "highCut";
type EqGraphNode = number | EqFilterNode;

function EqGraph({
  settings,
  selected,
  onSelect,
  onPeak,
  onFilter,
  className = "eq-response-canvas",
}: {
  settings: MixerSettings;
  selected: number;
  onSelect: (index: number) => void;
  onPeak: (index: number, frequency: number, gain: number) => void;
  onFilter: (band: EqFilterNode, frequency: number, gain: number) => void;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null),
    dragRef = useRef<EqGraphNode | null>(null),
    rafRef = useRef(0),
    pendingRef = useRef<{
      band: EqGraphNode;
      frequency: number;
      gain: number;
    } | null>(null);
  const xFor = (frequency: number, width: number) =>
      38 + (Math.log10(frequency / 20) / 3) * (width - 54),
    yFor = (gain: number, height: number) =>
      18 + ((36 - gain) / 72) * (height - 48);
  const frequencyFor = (x: number, width: number) =>
      clamp(20 * 10 ** (clamp((x - 38) / (width - 54), 0, 1) * 3), 20, 20000),
    gainFor = (y: number, height: number) =>
      clamp(36 - ((y - 18) / (height - 48)) * 72, -36, 36);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1),
      width = canvas.clientWidth * ratio,
      height = canvas.clientHeight * ratio;
    canvas.width = width;
    canvas.height = height;
    const c = canvas.getContext("2d");
    if (!c) return;
    const css = getComputedStyle(document.documentElement),
      line = css.getPropertyValue("--line"),
      text = css.getPropertyValue("--text"),
      muted = css.getPropertyValue("--muted");
    c.clearRect(0, 0, width, height);
    c.strokeStyle = line;
    c.lineWidth = ratio;
    [20, 100, 500, 1000, 3000, 10000, 20000].forEach((f) => {
      const x = xFor(f, width);
      c.beginPath();
      c.moveTo(x, 18);
      c.lineTo(x, height - 30);
      c.stroke();
      c.fillStyle = muted;
      c.font = `${8 * ratio}px Arial`;
      c.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 2, height - 10);
    });
    [-36, -18, 0, 18, 36].forEach((g) => {
      const y = yFor(g, height);
      c.beginPath();
      c.moveTo(38, y);
      c.lineTo(width - 16, y);
      c.stroke();
      c.fillStyle = muted;
      c.fillText(`${g}`, 4, y + 3);
    });
    const responseAt = createEqResponseReader(settings);
    c.strokeStyle = text;
    c.lineWidth = 2.4 * ratio;
    c.beginPath();
    for (let i = 0; i < 300; i++) {
      const f = 20 * 10 ** ((i / 299) * 3),
        x = xFor(f, width),
        y = yFor(responseAt(f), height);
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.stroke();
    const colors = ["#f59e0b", "#f06445", "#db3da8", "#7957d5"],
      filterNodes: Array<{
        band: EqFilterNode;
        on: boolean;
        frequency: number;
        gain: number;
        color: string;
        label: string;
      }> = [
        {
          band: "lowCut",
          on: settings.eq.lowCutOn,
          frequency: settings.eq.lowCutHz,
          gain: responseAt(settings.eq.lowCutHz),
          color: css.getPropertyValue("--low-cut-color").trim() || "#2d8cff",
          label: "LC",
        },
        {
          band: "lowShelf",
          on: settings.eq.lowShelfOn,
          frequency: settings.eq.lowShelfHz,
          gain: settings.eq.lowShelfDb,
          color: css.getPropertyValue("--low-shelf-color").trim() || "#22a06b",
          label: "LS",
        },
        {
          band: "highShelf",
          on: settings.eq.highShelfOn,
          frequency: settings.eq.highShelfHz,
          gain: settings.eq.highShelfDb,
          color: css.getPropertyValue("--high-shelf-color").trim() || "#8b5cf6",
          label: "HS",
        },
        {
          band: "highCut",
          on: settings.eq.highCutOn,
          frequency: settings.eq.highCutHz,
          gain: responseAt(settings.eq.highCutHz),
          color: css.getPropertyValue("--high-cut-color").trim() || "#e34d59",
          label: "HC",
        },
      ];
    filterNodes.forEach((node) => {
      const x = xFor(node.frequency, width),
        y = yFor(node.gain, height),
        radius = 10 * ratio;
      c.save();
      c.globalAlpha = node.on ? 1 : 0.48;
      c.beginPath();
      c.arc(x, y, radius, 0, Math.PI * 2);
      c.fillStyle = node.on ? node.color : css.getPropertyValue("--panel");
      c.fill();
      c.strokeStyle = node.color;
      c.lineWidth = 2 * ratio;
      c.stroke();
      c.fillStyle = node.on ? "#fff" : node.color;
      c.font = `bold ${6 * ratio}px Arial`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(node.label, x, y);
      c.restore();
    });
    settings.eq.peaks.forEach((peak, index) => {
      const x = xFor(peak.frequency, width),
        y = yFor(peak.gain, height);
      c.save();
      c.globalAlpha = peak.on ? 1 : 0.42;
      c.beginPath();
      c.arc(x, y, (selected === index ? 13 : 10) * ratio, 0, Math.PI * 2);
      c.fillStyle = peak.on ? colors[index] : css.getPropertyValue("--panel");
      c.fill();
      c.strokeStyle = colors[index];
      c.lineWidth = 2 * ratio;
      c.stroke();
      c.fillStyle = peak.on ? "#fff" : colors[index];
      c.font = `${9 * ratio}px Arial`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(String(index + 1), x, y);
      c.restore();
    });
  }, [selected, settings]);
  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);
  const pointer = (event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    event.preventDefault();
    const rect = canvas.getBoundingClientRect(),
      x = ((event.clientX - rect.left) / rect.width) * canvas.width,
      y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    if (dragRef.current === null) {
      const responseAt = createEqResponseReader(settings),
        nodes: Array<{
          band: EqGraphNode;
          frequency: number;
          gain: number;
        }> = [
          {
            band: "lowCut",
            frequency: settings.eq.lowCutHz,
            gain: responseAt(settings.eq.lowCutHz),
          },
          {
            band: "lowShelf",
            frequency: settings.eq.lowShelfHz,
            gain: settings.eq.lowShelfDb,
          },
          ...settings.eq.peaks.map((peak, index) => ({
            band: index,
            frequency: peak.frequency,
            gain: peak.gain,
          })),
          {
            band: "highShelf",
            frequency: settings.eq.highShelfHz,
            gain: settings.eq.highShelfDb,
          },
          {
            band: "highCut",
            frequency: settings.eq.highCutHz,
            gain: responseAt(settings.eq.highCutHz),
          },
        ];
      let nearest: EqGraphNode = selected,
        distance = Infinity;
      nodes.forEach((node) => {
        const d = Math.hypot(
          x - xFor(node.frequency, canvas.width),
          y - yFor(node.gain, canvas.height),
        );
        if (d < distance) {
          distance = d;
          nearest = node.band;
        }
      });
      if (distance > 32 * Math.min(2, window.devicePixelRatio || 1))
        nearest = selected;
      dragRef.current = nearest;
      if (typeof nearest === "number") onSelect(nearest);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    pendingRef.current = {
      band: dragRef.current,
      frequency: frequencyFor(x, canvas.width),
      gain: gainFor(y, canvas.height),
    };
    if (!rafRef.current)
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const pending = pendingRef.current;
        if (!pending) return;
        if (typeof pending.band === "number")
          onPeak(pending.band, pending.frequency, pending.gain);
        else onFilter(pending.band, pending.frequency, pending.gain);
      });
  };
  return (
    <canvas
      ref={canvasRef}
      className={className}
      onPointerDown={pointer}
      onPointerMove={(event) => {
        if (dragRef.current !== null) pointer(event);
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      aria-label="EQ 可拖动频率响应图"
    />
  );
}

function RtaCanvas({
  analyser,
  isPlaying,
}: {
  analyser: AnalyserNode | null;
  isPlaying: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null),
    dataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1),
        width = canvas.clientWidth * ratio,
        height = canvas.clientHeight * ratio;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const c = canvas.getContext("2d");
      if (!c) return;
      c.clearRect(0, 0, width, height);
      if (analyser) {
        if (!dataRef.current || dataRef.current.length !== analyser.frequencyBinCount)
          dataRef.current = new Uint8Array(analyser.frequencyBinCount);
        const data = dataRef.current,
          left = 38,
          right = 16,
          top = 18,
          bottom = 30,
          graphWidth = width - left - right,
          graphHeight = height - top - bottom;
        analyser.getByteFrequencyData(data);
        c.beginPath();
        c.moveTo(left, top + graphHeight);
        for (let index = 1; index < data.length; index++) {
          const frequency =
            (index * analyser.context.sampleRate) / analyser.fftSize;
          if (frequency > 20000) break;
          const x =
              left +
              (Math.log10(Math.max(20, frequency) / 20) / 3) * graphWidth,
            y =
              top +
              graphHeight -
              Math.pow(data[index] / 255, 1.8) * graphHeight * 0.88;
          c.lineTo(x, y);
        }
        c.lineTo(left + graphWidth, top + graphHeight);
        c.closePath();
        const color = getComputedStyle(
          document.documentElement,
        ).getPropertyValue("--text");
        c.globalAlpha = 0.18;
        c.fillStyle = color;
        c.fill();
        c.globalAlpha = 0.42;
        c.strokeStyle = color;
        c.lineWidth = 1.2 * ratio;
        c.stroke();
        c.globalAlpha = 1;
      }
      if (isPlaying) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [analyser, isPlaying]);
  return (
    <canvas ref={canvasRef} className="eq-rta-canvas" aria-label="实时频谱 RTA" />
  );
}

function EqDisplay({
  settings,
  selected,
  onSelect,
  onPeak,
  onFilter,
  onQ,
  analyser,
  isPlaying,
  qVisible,
  className = "module-visual interactive",
}: {
  settings: MixerSettings;
  selected: number;
  onSelect: (index: number) => void;
  onPeak: (index: number, frequency: number, gain: number) => void;
  onFilter: (band: EqFilterNode, frequency: number, gain: number) => void;
  onQ: (value: number) => void;
  analyser: AnalyserNode | null;
  isPlaying: boolean;
  qVisible: boolean;
  className?: string;
}) {
  return (
    <div className={`eq-visual-stack ${className}`}>
      <RtaCanvas analyser={analyser} isPlaying={isPlaying} />
      <EqGraph
        settings={settings}
        selected={selected}
        onSelect={onSelect}
        onPeak={onPeak}
        onFilter={onFilter}
      />
      {qVisible && <div className="eq-graph-q">
        <span>Peak {selected + 1}</span>
        <strong>Q {settings.eq.peaks[selected].q.toFixed(1)}</strong>
        <button
          type="button"
          className="parameter-help-trigger"
          onClick={() => requestParameterHelp("Q 快速调节", "eq")}
          aria-label="查看 Q 参数教学"
        >
          ?
        </button>
        <input
          type="range"
          min="0.2"
          max="12"
          step="0.1"
          value={settings.eq.peaks[selected].q}
          onChange={(event) => onQ(Number(event.target.value))}
          aria-label={`Peak ${selected + 1} Q 值`}
        />
      </div>}
      <span className={`eq-rta-badge ${isPlaying ? "active" : ""}`}>
        RTA {isPlaying ? "实时" : "待播放"}
      </span>
    </div>
  );
}

type ReverbEqBand = "lowCut" | "lowShelf" | 0 | 1 | "highShelf" | "highCut";

function ReverbEqGraph({
  value,
  selected,
  onSelect,
  onChange,
}: {
  value: ReverbSettings;
  selected: ReverbEqBand;
  onSelect: (band: ReverbEqBand) => void;
  onChange: (value: ReverbSettings) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null),
    dragRef = useRef<ReverbEqBand | null>(null),
    rafRef = useRef(0),
    pendingRef = useRef<{
      band: ReverbEqBand;
      frequency: number;
      gain: number;
    } | null>(null);
  const xFor = (frequency: number, width: number) =>
      38 + (Math.log10(frequency / 20) / 3) * (width - 54),
    yFor = (gain: number, height: number) =>
      18 + ((36 - gain) / 72) * (height - 48);
  const frequencyFor = (x: number, width: number) =>
      clamp(20 * 10 ** (clamp((x - 38) / (width - 54), 0, 1) * 3), 20, 20000),
    gainFor = (y: number, height: number) =>
      clamp(36 - ((y - 18) / (height - 48)) * 72, -36, 36);
  const bands = useMemo(
    () => [
      {
        key: "lowCut" as const,
        on: value.lowCutOn,
        frequency: value.lowCutHz,
        gain: 0,
        label: "LC",
        color: "#4b8df8",
      },
      {
        key: "lowShelf" as const,
        on: value.lowShelfOn,
        frequency: value.lowShelfHz,
        gain: value.lowShelfDb,
        label: "LS",
        color: "#27a86b",
      },
      ...value.peaks.map((peak, index) => ({
        key: index as 0 | 1,
        on: peak.on,
        frequency: peak.frequency,
        gain: peak.gain,
        label: String(index + 1),
        color: index ? "#db3da8" : "#f06445",
      })),
      {
        key: "highShelf" as const,
        on: value.highShelfOn,
        frequency: value.highShelfHz,
        gain: value.highShelfDb,
        label: "HS",
        color: "#7957d5",
      },
      {
        key: "highCut" as const,
        on: value.highCutOn,
        frequency: value.highCutHz,
        gain: 0,
        label: "HC",
        color: "#8794a8",
      },
    ],
    [value],
  );
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1),
      width = canvas.clientWidth * ratio,
      height = canvas.clientHeight * ratio;
    canvas.width = width;
    canvas.height = height;
    const c = canvas.getContext("2d");
    if (!c) return;
    const css = getComputedStyle(document.documentElement),
      soft = css.getPropertyValue("--soft"),
      line = css.getPropertyValue("--line"),
      text = css.getPropertyValue("--text"),
      muted = css.getPropertyValue("--muted");
    c.clearRect(0, 0, width, height);
    c.strokeStyle = line;
    c.lineWidth = ratio;
    c.font = `${8 * ratio}px Arial`;
    [20, 100, 500, 1000, 3000, 10000, 20000].forEach((frequency) => {
      const x = xFor(frequency, width);
      c.beginPath();
      c.moveTo(x, 18);
      c.lineTo(x, height - 30);
      c.stroke();
      c.fillStyle = muted;
      c.fillText(
        frequency >= 1000 ? `${frequency / 1000}k` : String(frequency),
        x + 2,
        height - 10,
      );
    });
    [-36, -18, 0, 18, 36].forEach((gain) => {
      const y = yFor(gain, height);
      c.beginPath();
      c.moveTo(38, y);
      c.lineTo(width - 16, y);
      c.stroke();
      c.fillStyle = muted;
      c.fillText(String(gain), 4, y + 3);
    });
    const responseAt = createReverbEqResponseReader(value);
    c.beginPath();
    for (let index = 0; index < 300; index++) {
      const frequency = 20 * 10 ** ((index / 299) * 3),
        x = xFor(frequency, width),
        y = yFor(responseAt(frequency), height);
      if (index) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.strokeStyle = text;
    c.lineWidth = 2.4 * ratio;
    c.stroke();
    bands.forEach((band) => {
      const x = xFor(band.frequency, width),
        y = yFor(band.gain, height);
      c.save();
      c.globalAlpha = band.on ? 1 : 0.45;
      c.beginPath();
      c.arc(x, y, (selected === band.key ? 12 : 9) * ratio, 0, Math.PI * 2);
      c.fillStyle = band.on ? band.color : soft;
      c.fill();
      c.strokeStyle = band.on ? soft : band.color;
      c.lineWidth = 2 * ratio;
      c.stroke();
      c.fillStyle = band.on ? "#fff" : band.color;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = `${7 * ratio}px Arial`;
      c.fillText(band.label, x, y);
      c.restore();
    });
  }, [bands, selected, value]);
  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);
  const commit = (band: ReverbEqBand, frequency: number, gain: number) => {
    if (band === "lowCut")
      onChange({ ...value, lowCutOn: true, lowCutHz: frequency });
    else if (band === "highCut")
      onChange({ ...value, highCutOn: true, highCutHz: frequency });
    else if (band === "lowShelf")
      onChange({
        ...value,
        lowShelfOn: true,
        lowShelfHz: frequency,
        lowShelfDb: gain,
      });
    else if (band === "highShelf")
      onChange({
        ...value,
        highShelfOn: true,
        highShelfHz: frequency,
        highShelfDb: gain,
      });
    else
      onChange({
        ...value,
        peaks: value.peaks.map((peak, index) =>
          index === band ? { ...peak, on: true, frequency, gain } : peak,
        ),
      });
  };
  const pointer = (event: PointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect(),
      x = ((event.clientX - rect.left) / rect.width) * canvas.width,
      y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    if (dragRef.current === null) {
      let nearest = selected,
        distance = Infinity;
      bands.forEach((band) => {
        const next = Math.hypot(
          x - xFor(band.frequency, canvas.width),
          y - yFor(band.gain, canvas.height),
        );
        if (next < distance) {
          distance = next;
          nearest = band.key;
        }
      });
      if (distance > 32 * Math.min(2, window.devicePixelRatio || 1))
        nearest = selected;
      dragRef.current = nearest;
      onSelect(nearest);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const band = dragRef.current,
      isCut = band === "lowCut" || band === "highCut";
    pendingRef.current = {
      band,
      frequency: frequencyFor(x, canvas.width),
      gain: isCut ? 0 : gainFor(y, canvas.height),
    };
    if (!rafRef.current)
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const pending = pendingRef.current;
        if (pending) commit(pending.band, pending.frequency, pending.gain);
      });
  };
  return (
    <canvas
      ref={canvasRef}
      className="reverb-eq-canvas"
      onPointerDown={pointer}
      onPointerMove={(event) => {
        if (dragRef.current !== null) pointer(event);
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      aria-label="混响 EQ 可拖动频率响应图"
    />
  );
}

function ReverbEditor({
  module,
  value,
  onChange,
  analyser,
  isPlaying,
}: {
  module: "longReverb" | "shortReverb";
  value: ReverbSettings;
  onChange: (value: ReverbSettings) => void;
  analyser: AnalyserNode | null;
  isPlaying: boolean;
}) {
  const [page, setPage] = useState<"eq" | "parameters">("eq"),
    [eqBand, setEqBand] = useState<ReverbEqBand>(0),
    [peakSelected, setPeakSelected] = useState(false);
  const set = <K extends keyof ReverbSettings>(
    key: K,
    next: ReverbSettings[K],
  ) => onChange({ ...value, [key]: next });
  const selectedFrequency =
      eqBand === "lowCut"
        ? value.lowCutHz
        : eqBand === "highCut"
          ? value.highCutHz
          : eqBand === "lowShelf"
            ? value.lowShelfHz
            : eqBand === "highShelf"
              ? value.highShelfHz
              : value.peaks[eqBand].frequency,
    selectedGain =
      eqBand === "lowCut" || eqBand === "highCut"
        ? 0
        : eqBand === "lowShelf"
          ? value.lowShelfDb
          : eqBand === "highShelf"
            ? value.highShelfDb
            : value.peaks[eqBand].gain,
    quick =
      typeof eqBand === "number"
        ? {
            title: `Peak ${eqBand + 1}`,
            prefix: "Q",
            value: value.peaks[eqBand].q,
            min: 0.2,
            max: 12,
            step: 0.1,
            unit: "",
          }
        : eqBand === "lowCut" || eqBand === "highCut"
          ? {
              title: eqBand === "lowCut" ? "低切" : "高切",
              prefix: "F",
              value: selectedFrequency,
              min: eqBand === "lowCut" ? 20 : 1000,
              max: eqBand === "lowCut" ? 2000 : 20000,
              step: 1,
              unit: " Hz",
            }
          : {
              title: eqBand === "lowShelf" ? "低搁架" : "高搁架",
              prefix: "G",
              value: selectedGain,
              min: -36,
              max: 36,
              step: 0.1,
              unit: " dB",
            };
  const updateQuick = (next: number) => {
    if (typeof eqBand === "number")
      onChange({
        ...value,
        peaks: value.peaks.map((peak, index) =>
          index === eqBand ? { ...peak, q: next } : peak,
        ),
      });
    else
      set(
        eqBand === "lowCut"
          ? "lowCutHz"
          : eqBand === "highCut"
            ? "highCutHz"
            : eqBand === "lowShelf"
              ? "lowShelfDb"
              : "highShelfDb",
        next,
      );
  };
  return (
    <div className="reverb-inline-editor">
      <nav className="reverb-inner-tabs" aria-label="混响内部页面">
        <button
          type="button"
          className={page === "eq" ? "active" : ""}
          onClick={() => setPage("eq")}
        >
          混响 EQ
        </button>
        <button
          type="button"
          className={page === "parameters" ? "active" : ""}
          onClick={() => setPage("parameters")}
        >
          混响参数
        </button>
      </nav>
      {page === "parameters" && (
        <div className="module-controls reverb-quick-summary">
          <div className="reverb-compact-row">
            <label className="reverb-compact-control reverb-type-control">
              <span>混响类型</span>
              <select
                value={value.type}
                onChange={(event) =>
                  set("type", event.target.value as ReverbType)
                }
                aria-label="选择混响类型"
              >
                <option value="off">关闭</option>
                <option value="chamber">房间室</option>
                <option value="hall">大厅</option>
                <option value="plate">板式</option>
              </select>
            </label>
            <label className="reverb-compact-control reverb-mix-control">
              <span>
                干湿比 <strong>{value.mix}%</strong>
              </span>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={value.mix}
                onChange={(event) => set("mix", Number(event.target.value))}
                aria-label="调节混响干湿比"
              />
              <small>
                DRY {100 - value.mix}% · WET {value.mix}%
              </small>
            </label>
            <label className="reverb-compact-control reverb-gain-control">
              <span>
                补偿增益 <strong>{value.gainDb >= 0 ? "+" : ""}{value.gainDb.toFixed(1)} dB</strong>
              </span>
              <input
                type="range"
                min="-12"
                max="12"
                step="0.5"
                value={value.gainDb}
                onChange={(event) => set("gainDb", Number(event.target.value))}
                aria-label="调节混响补偿增益"
              />
              <small>混响变大后补回整体响度</small>
            </label>
          </div>
          <div className="reverb-space-grid">
            <AdvancedRange
              label="预延迟 · Pre-Delay"
              value={value.preDelayMs}
              min={0}
              max={250}
              unit=" ms"
              module={module}
              onChange={(next) => set("preDelayMs", next)}
            />
            <AdvancedRange
              label="衰减时间 · Decay"
              value={value.decay}
              min={0.2}
              max={6}
              step={0.05}
              unit=" s"
              module={module}
              onChange={(next) => set("decay", next)}
            />
            <AdvancedRange
              label="空间尺寸 · Size"
              value={value.size}
              min={0.5}
              max={1.8}
              step={0.01}
              module={module}
              onChange={(next) => set("size", next)}
            />
            <AdvancedRange
              label="低频衰减 · Bass Multi"
              value={value.bass}
              min={0.3}
              max={2}
              step={0.05}
              unit="×"
              module={module}
              onChange={(next) => set("bass", next)}
            />
          </div>
        </div>
      )}
      {page === "eq" && (
        <section className="module-controls reverb-inline-eq">
          <label className="reverb-eq-master">
            <span>
              <strong>混响 EQ</strong>
              <small>只整理混响湿声 · 节点可直接拖动</small>
            </span>
            <input
              type="checkbox"
              checked={value.eqOn}
              onChange={(event) => set("eqOn", event.target.checked)}
            />
          </label>
          <div
            className="eq-focus-filter-strip"
            aria-label="混响 EQ 高低切与高低搁架快速开关"
          >
            {(
              [
                ["lowCut", "低切", value.lowCutOn, value.lowCutHz],
                ["highCut", "高切", value.highCutOn, value.highCutHz],
                ["lowShelf", "低搁架", value.lowShelfOn, value.lowShelfDb],
                ["highShelf", "高搁架", value.highShelfOn, value.highShelfDb],
              ] as const
            ).map(([band, label, enabled, readout]) => (
              <button
                type="button"
                key={band}
                className={`${enabled ? "enabled" : ""} ${band === "lowCut" ? "low-cut" : band === "highCut" ? "high-cut" : band === "lowShelf" ? "low-shelf" : "high-shelf"}`}
                onClick={() => {
                  setEqBand(band);
                  setPeakSelected(false);
                  set(`${band}On`, !enabled);
                }}
              >
                <i />
                {label}
                <small>
                  {band === "lowCut" || band === "highCut"
                    ? `${Math.round(readout)} Hz`
                    : enabled
                      ? `${readout.toFixed(1)} dB`
                      : "点亮"}
                </small>
              </button>
            ))}
          </div>
          <div
            className="eq-focus-peak-slots reverb-eq-peak-slots"
            aria-label="混响 EQ Peak 频段选择"
          >
            {value.peaks.map((peak, index) => (
              <button
                type="button"
                key={index}
                className={`peak-${index + 1} ${peak.on ? "enabled" : "available"} ${eqBand === index ? "selected" : ""}`}
                onClick={() => {
                  setEqBand(index as 0 | 1);
                  setPeakSelected(true);
                  onChange({
                    ...value,
                    peaks: value.peaks.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, on: !item.on } : item,
                    ),
                  });
                }}
              >
                <i />
                <strong>Peak {index + 1}</strong>
                <small>{peak.on ? "开 · 再点关闭" : "+ 打开"}</small>
              </button>
            ))}
          </div>
          <div className="eq-focus-selected-band">
            <button type="button" className="enabled">
              {quick.title}
            </button>
            <span>
              F <strong>{Math.round(selectedFrequency)} Hz</strong>
            </span>
            <span>
              G <strong>{selectedGain.toFixed(1)} dB</strong>
            </span>
          </div>
          <div className="reverb-inline-eq-graph">
            <RtaCanvas analyser={analyser} isPlaying={isPlaying} />
            <ReverbEqGraph
              value={value}
              selected={eqBand}
              onSelect={(band) => {
                setEqBand(band);
                setPeakSelected(typeof band === "number");
              }}
              onChange={onChange}
            />
            {(typeof eqBand !== "number" || peakSelected) && <div className="eq-graph-q reverb-eq-quick">
              <span>{quick.title}</span>
              <strong>
                {quick.prefix} {quick.value.toFixed(quick.step < 1 ? 1 : 0)}
                {quick.unit}
              </strong>
              <button
                type="button"
                className="parameter-help-trigger"
                onClick={() =>
                  requestParameterHelp(
                    `${quick.prefix} 快速调节 · ${quick.title}`,
                    module,
                  )
                }
                aria-label={`查看${quick.title}${quick.prefix}参数教学`}
              >
                ?
              </button>
              <input
                type="range"
                min={quick.min}
                max={quick.max}
                step={quick.step}
                value={quick.value}
                onChange={(event) => updateQuick(Number(event.target.value))}
                aria-label={`${quick.title} ${quick.prefix} 快速调节`}
              />
            </div>}
            <span className={`eq-rta-badge ${analyser ? "active" : ""}`}>
              WET RTA {analyser ? `已开启 · ${isPlaying ? "实时" : "待播放"}` : "等待音频"}
            </span>
          </div>
        </section>
      )}
    </div>
  );
}

export default function MixerClient() {
  const [theme, setTheme] = useState<Theme>(() =>
      typeof window === "undefined"
        ? "light"
        : (localStorage.getItem(THEME_KEY) as Theme | null) || "light",
    ),
    [file, setFile] = useState<File | null>(null),
    [original, setOriginal] = useState<AudioBuffer | null>(null);
  const [settings, setSettings] = useState<MixerSettings>(DEFAULT_SETTINGS),
    [presets, setPresets] = useState<Preset[]>([]),
    [selectedPreset, setSelectedPreset] = useState("default"),
    [selectedModulePresets, setSelectedModulePresets] = useState<
      Record<"eq" | "longReverb" | "shortReverb", string>
    >({ eq: "default", longReverb: "default", shortReverb: "default" }),
    [homePanel, setHomePanel] = useState<"preset" | "export" | null>(null),
    [homeInteracted, setHomeInteracted] = useState(false),
    [showHomeButterflyHint, setShowHomeButterflyHint] = useState(false),
    [homeButterflyNotice, setHomeButterflyNotice] = useState(""),
    [askSaveAfterExport, setAskSaveAfterExport] = useState(false),
    [pendingPresetScope, setPendingPresetScope] = useState<PresetScope | null>(null),
    [presetNameDraft, setPresetNameDraft] = useState(""),
    [advancedOpen, setAdvancedOpen] = useState(false),
    [module, setModuleState] = useState<ModuleKey>("trim"),
    [moduleHistory, setModuleHistory] = useState<ModuleKey[]>([]),
    [toast, setToast] = useState(""),
    [exporting, setExporting] = useState(false),
    [isPlaying, setIsPlaying] = useState(false),
    [analyser, setAnalyser] = useState<AnalyserNode | null>(null),
    [reverbAnalysers, setReverbAnalysers] = useState<{
      long: AnalyserNode;
      short: AnalyserNode;
    } | null>(null),
    [eqFocusOpen, setEqFocusOpen] = useState(false),
    [eqBand, setEqBand] = useState(0),
    [eqPeakSelected, setEqPeakSelected] = useState(false);
  const [trimEnabled, setTrimEnabled] = useState(true),
    [inputTrimDb, setInputTrimDb] = useState(0),
    [recommendedInputTrimDb, setRecommendedInputTrimDb] = useState(0),
    [trimStart, setTrimStart] = useState(0),
    [trimEnd, setTrimEnd] = useState(0),
    [loopStart, setLoopStart] = useState(0),
    [loopEnd, setLoopEnd] = useState(0),
    [loopEnabled, setLoopEnabled] = useState(false),
    [loopPick, setLoopPick] = useState<LoopPick>(null),
    [playhead, setPlayhead] = useState(0),
    [zoom, setZoom] = useState(1);
  const contextRef = useRef<AudioContext | null>(null),
    sourceRef = useRef<AudioBufferSourceNode | null>(null),
    graphRef = useRef<LiveMixerGraph | null>(null),
    contextNeedsUserActivationRef = useRef(false),
    moduleBodyRef = useRef<HTMLDivElement | null>(null),
    rafRef = useRef(0),
    startedAtRef = useRef(0),
    startPositionRef = useRef(0),
    playheadRef = useRef(0),
    longTimerRef = useRef(0),
    shortTimerRef = useRef(0),
    reverbTypeRef = useRef<{
      longReverb: Exclude<ReverbType, "off">;
      shortReverb: Exclude<ReverbType, "off">;
    }>({ longReverb: "hall", shortReverb: "plate" });
  const originalRef = useRef<AudioBuffer | null>(null),
    inputTrimDbRef = useRef(0),
    settingsRef = useRef(settings),
    transportRef = useRef({
      trimEnabled,
      trimStart,
      trimEnd,
      loopStart,
      loopEnd,
      loopEnabled,
    });
  const duration = original?.duration || 0;
  const updateInputTrim = useCallback((value: number) => {
    const next = clamp(value, INPUT_TRIM_MIN_DB, INPUT_TRIM_MAX_DB);
    inputTrimDbRef.current = next;
    setInputTrimDb(next);
    graphRef.current?.setInputTrim(next);
  }, []);
  const explainInputTrim = useCallback(() => {
    requestButterflyNotice(
      "INPUT TRIM 调整进入处理链前的音量，智能动态管理会继续整理过高峰值。先让输入保持安全，再让动态保护轻轻工作；实时试听和导出使用同一个数值。",
    );
  }, []);
  const introduceInputTrimOnce = useCallback(() => {
    if (localStorage.getItem(INPUT_TRIM_GUIDE_KEY) === "seen") return;
    localStorage.setItem(INPUT_TRIM_GUIDE_KEY, "seen");
    explainInputTrim();
  }, [explainInputTrim]);
  const activePresetScope: PresetScope =
    module === "eq" || module === "longReverb" || module === "shortReverb"
      ? module
      : "overall";
  const activePresetId =
    activePresetScope === "overall"
      ? selectedPreset
      : selectedModulePresets[activePresetScope];
  const scopedPresets = useMemo(
    () => presets.filter((preset) => preset.scope === activePresetScope),
    [activePresetScope, presets],
  );
  const activePresetLabel =
    activePresetScope === "overall"
      ? "整套"
      : activePresetScope === "eq"
        ? "EQ"
        : activePresetScope === "longReverb"
          ? "长混响"
          : "短混响";
  const homePresets = useMemo(
    () =>
      presets.filter(
        (preset, index, list) =>
          preset.scope === "overall" &&
          list.findIndex(
            (item) => item.scope === "overall" && item.name === preset.name,
          ) === index,
      ),
    [presets],
  );
  useEffect(() => {
    originalRef.current = original;
    settingsRef.current = settings;
    transportRef.current = {
      trimEnabled,
      trimStart,
      trimEnd,
      loopStart,
      loopEnd,
      loopEnabled,
    };
  }, [
    loopEnabled,
    loopEnd,
    loopStart,
    original,
    settings,
    trimEnabled,
    trimEnd,
    trimStart,
  ]);
  useEffect(() => {
    playheadRef.current = playhead;
  }, [playhead]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = JSON.parse(localStorage.getItem(PRESET_KEY) || "[]"),
          normalized = Array.isArray(stored)
            ? stored
                .map((item, index) => normalizeStoredPreset(item, index))
                .filter((item): item is Preset => Boolean(item))
            : [];
        setPresets(normalized);
        localStorage.setItem(PRESET_KEY, JSON.stringify(normalized));
      } catch {
        setPresets([]);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (advancedOpen || homeInteracted) return;
    if (localStorage.getItem(UPDATE_GREETING_KEY) === "seen") return;
    const timer = window.setTimeout(() => {
      setHomeButterflyNotice(
        "你好呀，新版本已经加入智能动态管理与 INPUT TRIM 旋钮。现在可以先调整输入音量，再由小蝶陪你安全地完成后续处理。",
      );
      setShowHomeButterflyHint(true);
      localStorage.setItem(UPDATE_GREETING_KEY, "seen");
    }, 900);
    return () => window.clearTimeout(timer);
  }, [advancedOpen, homeInteracted]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 1800);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (moduleBodyRef.current) moduleBodyRef.current.scrollTop = 0;
  }, [module]);
  const setModule = (next: ModuleKey) => {
    if (next !== module) setModuleHistory((current) => [...current, module]);
    setModuleState(next);
  };
  const goBack = () =>
    setModuleHistory((current) => {
      const next = [...current],
        previous = next.pop() || "trim";
      setModuleState(previous);
      return next;
    });
  const stopPlayback = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    if (sourceRef.current) {
      sourceRef.current.onended = null;
      try {
        sourceRef.current.stop();
      } catch {}
    }
    sourceRef.current = null;
    setPlayhead(playheadRef.current);
    setIsPlaying(false);
  }, []);
  const startPlayback = useCallback(
    async (requested = playheadRef.current) => {
      const buffer = originalRef.current,
        transport = transportRef.current;
      if (!buffer) return;
      const rangeStart = transport.trimEnabled ? transport.trimStart : 0,
        rangeEnd = transport.trimEnabled ? transport.trimEnd : buffer.duration;
      if (rangeEnd <= rangeStart) return;
      requestMediaPlaybackChannel();
      stopPlayback();
      let context = contextRef.current;
      if (
        !context ||
        contextNeedsUserActivationRef.current ||
        context.state === "closed" ||
        isInterruptedAudioContext(context)
      ) {
        graphRef.current?.disconnect();
        graphRef.current = null;
        setAnalyser(null);
        setReverbAnalysers(null);
        if (context && context.state !== "closed") void context.close();
        context = createBrowserAudioContext();
      }
      contextRef.current = context;
      contextNeedsUserActivationRef.current = false;
      const resume = context.resume();
      primeAudioOutput(context);
      await resume;
      if (isInterruptedAudioContext(context)) await context.resume();
      if (context.state !== "running") {
        setToast("苹果系统暂停了音频，请再点一次播放");
        return;
      }
      const graph =
        graphRef.current ||
        createLiveMixerGraph(context, context.destination, settingsRef.current);
      graphRef.current = graph;
      setAnalyser(graph.analyser);
      setReverbAnalysers(graph.reverbAnalysers);
      graph.apply(settingsRef.current);
      graph.setInputTrim(inputTrimDbRef.current);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(graph.input);
      const validLoop =
          transport.loopEnabled &&
          transport.loopEnd > transport.loopStart + 0.03,
        position = clamp(
          validLoop &&
            (requested < transport.loopStart || requested >= transport.loopEnd)
            ? transport.loopStart
            : requested,
          rangeStart,
          Math.max(rangeStart, rangeEnd - 0.01),
        );
      source.loop = validLoop;
      source.loopStart = transport.loopStart;
      source.loopEnd = transport.loopEnd;
      source.start(0, position);
      sourceRef.current = source;
      startedAtRef.current = context.currentTime;
      startPositionRef.current = position;
      playheadRef.current = position;
      setPlayhead(position);
      setIsPlaying(true);
      const frame = () => {
        if (sourceRef.current !== source || !contextRef.current) return;
        const live = transportRef.current,
          looping = live.loopEnabled && live.loopEnd > live.loopStart + 0.03;
        let next =
          startPositionRef.current +
          contextRef.current.currentTime -
          startedAtRef.current;
        if (looping && next >= live.loopEnd) {
          next =
            live.loopStart +
            ((next - live.loopStart) % (live.loopEnd - live.loopStart));
          startPositionRef.current = next;
          startedAtRef.current = contextRef.current.currentTime;
        }
        const liveEnd = live.trimEnabled
          ? live.trimEnd
          : originalRef.current?.duration || live.trimEnd;
        if (!looping && next >= liveEnd) {
          playheadRef.current = liveEnd;
          window.dispatchEvent(
            new CustomEvent(PLAYHEAD_EVENT, { detail: liveEnd }),
          );
          stopPlayback();
          return;
        }
        playheadRef.current = next;
        window.dispatchEvent(new CustomEvent(PLAYHEAD_EVENT, { detail: next }));
        rafRef.current = requestAnimationFrame(frame);
      };
      rafRef.current = requestAnimationFrame(frame);
      source.onended = () => {
        if (sourceRef.current !== source || source.loop) return;
        const live = transportRef.current,
          liveEnd = live.trimEnabled
            ? live.trimEnd
            : originalRef.current?.duration || live.trimEnd;
        playheadRef.current = liveEnd;
        window.dispatchEvent(
          new CustomEvent(PLAYHEAD_EVENT, { detail: liveEnd }),
        );
        stopPlayback();
      };
    },
    [stopPlayback],
  );
  const togglePlayback = () =>
    isPlaying
      ? stopPlayback()
      : void startPlayback(
          playheadRef.current >= (trimEnabled ? trimEnd : duration)
            ? trimEnabled
              ? trimStart
              : 0
            : playheadRef.current,
        );
  useEffect(() => {
    graphRef.current?.apply(settings);
  }, [settings]);
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    clearTimeout(longTimerRef.current);
    longTimerRef.current = window.setTimeout(
      () => graph.refreshImpulse("long", settingsRef.current.longReverb),
      220,
    );
    return () => clearTimeout(longTimerRef.current);
  }, [
    settings.longReverb.type,
    settings.longReverb.decay,
    settings.longReverb.size,
    settings.longReverb.bass,
  ]);
  useEffect(() => {
    const graph = graphRef.current;
    if (!graph) return;
    clearTimeout(shortTimerRef.current);
    shortTimerRef.current = window.setTimeout(
      () => graph.refreshImpulse("short", settingsRef.current.shortReverb),
      220,
    );
    return () => clearTimeout(shortTimerRef.current);
  }, [
    settings.shortReverb.type,
    settings.shortReverb.decay,
    settings.shortReverb.size,
    settings.shortReverb.bass,
  ]);
  useEffect(() => {
    const source = sourceRef.current;
    if (!source) return;
    source.loop = loopEnabled && loopEnd > loopStart + 0.03;
    source.loopStart = loopStart;
    source.loopEnd = loopEnd;
  }, [loopEnabled, loopEnd, loopStart]);
  useEffect(
    () => () => {
      stopPlayback();
      graphRef.current?.disconnect();
      contextRef.current?.close();
    },
    [stopPlayback],
  );
  const importAudio = async (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!next) return;
    stopPlayback();
    try {
      const context =
        contextRef.current || createBrowserAudioContext();
      contextRef.current = context;
      const decoded = await context.decodeAudioData(await next.arrayBuffer());
      const headroom = analyzeInputHeadroom(decoded);
      const graph =
        graphRef.current ||
        createLiveMixerGraph(context, context.destination, settingsRef.current);
      graphRef.current = graph;
      setAnalyser(graph.analyser);
      setReverbAnalysers(graph.reverbAnalysers);
      graph.apply(settingsRef.current);
      graph.setInputTrim(headroom.inputTrimDb);
      inputTrimDbRef.current = headroom.inputTrimDb;
      setInputTrimDb(headroom.inputTrimDb);
      setRecommendedInputTrimDb(headroom.inputTrimDb);
      setFile(next);
      setOriginal(decoded);
      originalRef.current = decoded;
      setTrimEnabled(true);
      setTrimStart(0);
      setTrimEnd(decoded.duration);
      setLoopStart(0);
      setLoopEnd(Math.min(decoded.duration, 4));
      setPlayhead(0);
      playheadRef.current = 0;
      contextNeedsUserActivationRef.current = true;
      setToast(
        headroom.clipped
          ? `原音频已有削波，已自动预留 ${Math.abs(headroom.inputTrimDb).toFixed(1)} dB`
          : headroom.inputTrimDb < -0.05
            ? `原音频电平偏高，已自动预留 ${Math.abs(headroom.inputTrimDb).toFixed(1)} dB`
            : "音频已载入",
      );
    } catch {
      setToast("音频无法解析，请转换为 WAV");
    }
  };
  const persistPresets = (next: Preset[]) => {
    setPresets(next);
    localStorage.setItem(PRESET_KEY, JSON.stringify(next));
  };
  const setSelectedPresetForScope = (scope: PresetScope, id: string) => {
    if (scope === "overall") setSelectedPreset(id);
    else
      setSelectedModulePresets((current) => ({
        ...current,
        [scope]: id,
      }));
  };
  const settingsForScope = (
    scope: PresetScope,
    source: MixerSettings,
    current = settingsRef.current,
  ): MixerSettings => {
    const merged = mergeSettings(source);
    if (scope === "eq") return { ...current, eq: merged.eq };
    if (scope === "longReverb")
      return { ...current, longReverb: merged.longReverb };
    if (scope === "shortReverb")
      return { ...current, shortReverb: merged.shortReverb };
    return merged;
  };
  const applyPreset = (id: string, scope: PresetScope = activePresetScope) => {
    const preset = presets.find(
        (item) => item.id === id && item.scope === scope,
      ),
      source = id === "default" ? DEFAULT_SETTINGS : preset?.settings;
    if (!source) return setToast("这个预设已经不存在了");
    const next = settingsForScope(scope, source);
    setSelectedPresetForScope(scope, id);
    setSettings(next);
    settingsRef.current = next;
    setToast(
      id === "default"
        ? `已恢复${scope === "overall" ? "整套" : activePresetLabel}默认参数`
        : `已调用预设“${preset?.name}”`,
    );
  };
  const showPresetStorageNotice = () => {
    const message = "网页版建议导出预设，再次打开可能会消失喔";
    if (advancedOpen) requestButterflyNotice(message);
    else {
      setHomeButterflyNotice(message);
      setShowHomeButterflyHint(true);
    }
  };
  const presetScopeLabel = (scope: PresetScope) =>
    scope === "overall"
      ? "整套"
      : scope === "eq"
        ? "EQ"
        : scope === "longReverb"
          ? "长混响"
          : "短混响";
  const openPresetSave = (scope: PresetScope = activePresetScope) => {
    const label = presetScopeLabel(scope),
      number = presets.filter((item) => item.scope === scope).length + 1;
    setPresetNameDraft(`${label}预设 ${number}`);
    setPendingPresetScope(scope);
  };
  const savePreset = (scope: PresetScope, draft: string) => {
    const label =
        presetScopeLabel(scope),
      name = draft.trim();
    if (!name) return false;
    const existing = presets.find(
        (item) => item.scope === scope && item.name === name,
      ),
      preset: Preset = {
        id: existing?.id || `preset-${Date.now()}`,
        name,
        scope,
        settings,
        createdAt: Date.now(),
      },
      next = existing
        ? presets.map((item) => (item.id === existing.id ? preset : item))
        : [preset, ...presets];
    persistPresets(next);
    setSelectedPresetForScope(scope, preset.id);
    setToast(`${label}预设已保存`);
    showPresetStorageNotice();
    return true;
  };
  const saveCurrentPresetAndGoHome = () => {
    const preset: Preset = {
        id: "auto-current",
        name: "自动保存 · 当前参数",
        scope: "overall",
        settings,
        createdAt: Date.now(),
      },
      next = [preset, ...presets.filter((item) => item.id !== preset.id)];
    persistPresets(next);
    setSelectedPreset(preset.id);
    setAdvancedOpen(false);
    setModuleHistory([]);
    setToast("当前参数已自动保存");
  };
  const exportPreset = () => {
    const preset = presets.find(
      (item) => item.id === activePresetId && item.scope === activePresetScope,
    ) || {
      id: "default",
      name: `${activePresetLabel}默认参数`,
      scope: activePresetScope,
      settings,
      createdAt: Date.now(),
    };
    download(
      new Blob([serializePresetDocument(preset)], { type: "application/json" }),
      `ONE-VOICE-LITE-${preset.name}.json`,
    );
  };
  const importPreset = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.currentTarget.files || [])];
    event.currentTarget.value = "";
    const imported: Preset[] = [];
    for (const next of files)
      try {
        imported.push(
          ...parsePresetDocument(
            await next.text(),
            Date.now() + imported.length,
          ),
        );
      } catch {}
    if (!imported.length) return setToast("没找到可用的预设，小蝶也翻了个空");
    persistPresets([...imported, ...presets]);
    const first = imported[0],
      next = settingsForScope(first.scope, first.settings);
    setSelectedPresetForScope(first.scope, first.id);
    setSettings(next);
    settingsRef.current = next;
    setToast(`小蝶已收好 ${imported.length} 个预设`);
  };
  const deletePreset = (id: string, scope: PresetScope) => {
    if (id === "default") return;
    const preset = presets.find(
      (item) => item.id === id && item.scope === scope,
    );
    if (!preset) return;
    persistPresets(presets.filter((item) => item.id !== id));
    setSelectedPresetForScope(scope, "default");
    setToast(`已删除预设“${preset.name}”`);
  };
  const exportMix = async (profile: ExportProfile = "lossless") => {
    if (!original || exporting) return;
    setExporting(true);
    stopPlayback();
    try {
      const rendered = await renderMix(original, settings, {
        start: trimEnabled ? trimStart : 0,
        end: trimEnabled ? trimEnd : original.duration,
        inputTrimDb: inputTrimDbRef.current,
      });
      const baseName = `${file?.name.replace(/\.[^.]+$/, "") || "人声"}-ONE-VOICE-LITE`;
      if (profile === "social") {
        download(await encodeMp3(rendered, 192), `${baseName}.mp3`);
        setToast("MP3 192 kbps 已生成");
      } else {
        download(encodeWavPcm(rendered, 24), `${baseName}.wav`);
        setToast("WAV 24-bit 已生成");
      }
      setAskSaveAfterExport(true);
    } catch {
      setToast("导出失败，请重试");
    } finally {
      setExporting(false);
    }
  };
  const seek = (time: number) => {
    const next = clamp(
      time,
      trimEnabled ? trimStart : 0,
      trimEnabled ? trimEnd : duration,
    );
    playheadRef.current = next;
    setPlayhead(next);
    if (isPlaying) void startPlayback(next);
  };
  const timeline = (
    <Timeline
      buffer={original}
      duration={duration}
      trimStart={trimStart}
      trimEnd={trimEnd}
      loopStart={loopStart}
      loopEnd={loopEnd}
      loopEnabled={loopEnabled}
      playhead={playhead}
      zoom={zoom}
      mode={module === "loop" ? "loop" : "trim"}
      loopPick={loopPick}
      isPlaying={isPlaying}
      onSeek={seek}
      onZoom={setZoom}
      onLoopStart={(time) =>
        setLoopStart(
          clamp(time, trimStart, Math.max(trimStart, loopEnd - 0.03)),
        )
      }
      onLoopEnd={(time) =>
        setLoopEnd(clamp(time, Math.min(trimEnd, loopStart + 0.03), trimEnd))
      }
      onLoopPickDone={() => setLoopPick(null)}
      togglePlayback={togglePlayback}
    />
  );
  const updatePeak = (index: number, frequency: number, gain: number) =>
    setSettings((current) => ({
      ...current,
      eq: {
        ...current.eq,
        peaks: current.eq.peaks.map((peak, peakIndex) =>
          peakIndex === index ? { ...peak, on: true, frequency, gain } : peak,
        ),
      },
    }));
  const updateEqFilterNode = (
    band: EqFilterNode,
    frequency: number,
    gain: number,
  ) =>
    setSettings((current) => {
      const ranges: Record<EqFilterNode, [number, number]> = {
          lowCut: [20, 2000],
          lowShelf: [20, 2000],
          highShelf: [1000, 20000],
          highCut: [1000, 20000],
        },
        nextFrequency = clamp(frequency, ...ranges[band]);
      if (band === "lowCut")
        return {
          ...current,
          eq: { ...current.eq, lowCutOn: true, lowCutHz: nextFrequency },
        };
      if (band === "highCut")
        return {
          ...current,
          eq: { ...current.eq, highCutOn: true, highCutHz: nextFrequency },
        };
      if (band === "lowShelf")
        return {
          ...current,
          eq: {
            ...current.eq,
            lowShelfOn: true,
            lowShelfHz: nextFrequency,
            lowShelfDb: gain,
          },
        };
      return {
        ...current,
        eq: {
          ...current.eq,
          highShelfOn: true,
          highShelfHz: nextFrequency,
          highShelfDb: gain,
        },
      };
    });
  const updateSelectedQ = (value: number) =>
    setSettings((current) => ({
      ...current,
      eq: {
        ...current.eq,
        peaks: current.eq.peaks.map((peak, index) =>
          index === eqBand ? { ...peak, q: value } : peak,
        ),
      },
    }));
  const updateEq = <K extends keyof MixerSettings["eq"]>(
    key: K,
    value: MixerSettings["eq"][K],
  ) =>
    setSettings((current) => ({
      ...current,
      eq: { ...current.eq, [key]: value },
    }));
  const eqTop = (
    <div className="eq-focus-top-controls">
      <div
        className="eq-focus-filter-strip"
        aria-label="高低切与高低搁架快速开关"
      >
        <button
          className={settings.eq.lowCutOn ? "enabled low-cut" : "low-cut"}
          onClick={() => updateEq("lowCutOn", !settings.eq.lowCutOn)}
        >
          <i />
          低切<small>{settings.eq.lowCutHz} Hz</small>
        </button>
        <button
          className={settings.eq.highCutOn ? "enabled high-cut" : "high-cut"}
          onClick={() => updateEq("highCutOn", !settings.eq.highCutOn)}
        >
          <i />
          高切<small>{settings.eq.highCutHz / 1000}k Hz</small>
        </button>
        <button
          className={settings.eq.lowShelfOn ? "enabled low-shelf" : "low-shelf"}
          onClick={() => updateEq("lowShelfOn", !settings.eq.lowShelfOn)}
        >
          <i />
          低搁架
          <small>
            {settings.eq.lowShelfOn
              ? `${settings.eq.lowShelfDb.toFixed(1)} dB`
              : "点亮"}
          </small>
        </button>
        <button
          className={
            settings.eq.highShelfOn ? "enabled high-shelf" : "high-shelf"
          }
          onClick={() => updateEq("highShelfOn", !settings.eq.highShelfOn)}
        >
          <i />
          高搁架
          <small>
            {settings.eq.highShelfOn
              ? `${settings.eq.highShelfDb.toFixed(1)} dB`
              : "点亮"}
          </small>
        </button>
      </div>
      <div className="eq-focus-peak-slots lite" aria-label="Peak 频段选择">
        {settings.eq.peaks.map((peak, index) => (
          <button
            type="button"
            key={index}
            className={`peak-${index + 1} ${peak.on ? "enabled" : "available"} ${eqBand === index ? "selected" : ""}`}
            onClick={() => {
              setEqBand(index);
              setEqPeakSelected(true);
              if (!peak.on) updatePeak(index, peak.frequency, peak.gain);
            }}
          >
            <i />
            <strong>Peak {index + 1}</strong>
            <small>{peak.on ? "开" : "+ 加入"}</small>
          </button>
        ))}
      </div>
      <div className="eq-focus-selected-band">
        <button
          type="button"
          className={settings.eq.peaks[eqBand].on ? "enabled" : ""}
          onClick={() =>
            setSettings((current) => ({
              ...current,
              eq: {
                ...current.eq,
                peaks: current.eq.peaks.map((peak, index) =>
                  index === eqBand ? { ...peak, on: !peak.on } : peak,
                ),
              },
            }))
          }
        >
          {settings.eq.peaks[eqBand].on
            ? `点灭 Peak ${eqBand + 1}`
            : `加入 Peak ${eqBand + 1}`}
        </button>
        <span>
          F{" "}
          <strong>{Math.round(settings.eq.peaks[eqBand].frequency)} Hz</strong>
        </span>
        <span>
          G <strong>{settings.eq.peaks[eqBand].gain.toFixed(1)} dB</strong>
        </span>
      </div>
    </div>
  );
  const moduleIsEnabled = (key: ModuleKey) => {
    if (key === "trim") return trimEnabled;
    if (key === "loop") return loopEnabled;
    if (key === "eq") return settings.eq.on;
    if (key === "longReverb") return settings.longReverb.type !== "off";
    if (key === "shortReverb") return settings.shortReverb.type !== "off";
    return true;
  };
  const toggleModuleEnabled = (key: ModuleKey) => {
    if (key === "trim") return setTrimEnabled((current) => !current);
    if (key === "loop") return setLoopEnabled((current) => !current);
    if (key === "eq")
      return setSettings((current) => ({
        ...current,
        eq: { ...current.eq, on: !current.eq.on },
      }));
    if (key === "longReverb" || key === "shortReverb")
      return setSettings((current) => {
        const reverb = current[key];
        if (reverb.type !== "off") {
          reverbTypeRef.current[key] = reverb.type;
          return { ...current, [key]: { ...reverb, type: "off" } };
        }
        return {
          ...current,
          [key]: { ...reverb, type: reverbTypeRef.current[key] },
        };
      });
  };
  const currentIndex = MODULES.findIndex((item) => item.key === module),
    nextModule = MODULES[Math.min(MODULES.length - 1, currentIndex + 1)]?.key;
  return (
    <main className="app-shell minimal-home">
      {!advancedOpen && (
        <>
          <div className="home-theme-switch" aria-label="首页黑白主题切换">
            <button
              type="button"
              className={theme === "dark" ? "active" : ""}
              onClick={() => {
                setTheme("dark");
                setHomeInteracted(true);
              }}
            >
              黑
            </button>
            <button
              type="button"
              className={theme === "light" ? "active" : ""}
              onClick={() => {
                setTheme("light");
                setHomeInteracted(true);
              }}
            >
              白
            </button>
          </div>
          <button
            type="button"
            className="home-butterfly-settings"
            onClick={() => {
              setHomeInteracted(true);
              setShowHomeButterflyHint(false);
              setAdvancedOpen(true);
              setModuleState("trim");
              setModuleHistory([]);
            }}
            aria-label="进入具体预设设置"
          >
            <span
              aria-hidden="true"
              style={{ backgroundImage: `url('${BUTTERFLY_IMAGE}')` }}
            />
          </button>
          {showHomeButterflyHint && (
            <div className="home-butterfly-hint" role="status">
              {homeButterflyNotice || "可以点击我进入喔"}
            </div>
          )}
          <div
            className="minimal-action-stack"
            aria-label="ONE VOICE 一键处理"
            onPointerDown={() => {
              setHomeInteracted(true);
              setShowHomeButterflyHint(false);
            }}
          >
            <label
              className={`minimal-action import-action ${file ? "ready" : ""}`}
            >
              <input
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.aac,.flac,.aif,.aiff"
                onChange={importAudio}
              />
              <strong>导入音频</strong>
              {file && <small>{file.name}</small>}
            </label>
            <section className={`minimal-action home-disclosure home-preset-action ${homePanel === "preset" ? "expanded" : ""}`}>
              <button
                type="button"
                className="home-disclosure-trigger"
                aria-expanded={homePanel === "preset"}
                onClick={() =>
                  setHomePanel((current) =>
                    current === "preset" ? null : "preset",
                  )
                }
              >
                <strong>选择整套预设</strong>
              </button>
              {homePanel === "preset" && (
                <div className="home-disclosure-content home-preset-options" aria-label="首页直接选择整套预设">
                  <button
                    type="button"
                    className={selectedPreset === "default" ? "active" : ""}
                    onClick={() => {
                      applyPreset("default", "overall");
                      setHomePanel(null);
                    }}
                  >
                    <b>默认</b>
                    <span>
                      <strong>默认整套参数</strong>
                      <small>EQ＋长混响＋短混响</small>
                    </span>
                    <i>→</i>
                  </button>
                  {homePresets.map((preset) => (
                    <div
                      key={preset.id}
                      className={`home-preset-row ${selectedPreset === preset.id ? "active" : ""}`}
                    >
                      <button
                        type="button"
                        className="home-preset-apply"
                        onClick={() => {
                          applyPreset(preset.id, "overall");
                          setHomePanel(null);
                        }}
                      >
                        <b>预设</b>
                        <span>
                          <strong>{preset.name}</strong>
                          <small>整套处理链</small>
                        </span>
                        <i>→</i>
                      </button>
                      <button
                        type="button"
                        className="home-preset-delete"
                        onClick={() => deletePreset(preset.id, "overall")}
                        aria-label={`删除整套预设${preset.name}`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className={`minimal-action export-action home-export-action home-disclosure ${homePanel === "export" ? "expanded" : ""}`}>
              <button
                type="button"
                className="home-disclosure-trigger"
                aria-expanded={homePanel === "export"}
                onClick={() =>
                  setHomePanel((current) =>
                    current === "export" ? null : "export",
                  )
                }
              >
                <strong>导出混音</strong>
              </button>
              {homePanel === "export" && (
                <div className="home-disclosure-content home-export-options" aria-label="首页直接选择导出音质">
                  <button
                    type="button"
                    className="lossless"
                    onClick={() => void exportMix("lossless")}
                    disabled={!original || exporting}
                  >
                    <b>WAV</b>
                    <span><strong>{exporting ? "正在导出…" : "24-bit 无损"}</strong><small>保留原始采样率</small></span>
                    <i>→</i>
                  </button>
                  <button
                    type="button"
                    className="social"
                    onClick={() => void exportMix("social")}
                    disabled={!original || exporting}
                  >
                    <b>MP3</b>
                    <span><strong>{exporting ? "正在导出…" : "192 kbps"}</strong><small>自媒体发布</small></span>
                    <i>→</i>
                  </button>
                </div>
              )}
            </section>
          </div>
        </>
      )}
      {advancedOpen && (
        <section
          className={`module-screen ${module === "eq" ? "eq-summary" : ""}`}
        >
          <header className="module-header">
            <button
              type="button"
              onClick={goBack}
              disabled={!moduleHistory.length}
              aria-label="返回上一个界面"
            >
              ←
            </button>
            <div>
              <strong>
                {MODULES.find((item) => item.key === module)?.label}
              </strong>
              <small>处理器可开关 · 实时试听</small>
            </div>
            <button
              type="button"
              className="module-play"
              onClick={togglePlayback}
              disabled={!original}
              aria-label={isPlaying ? "暂停" : "播放"}
            >
              {isPlaying ? "Ⅱ" : "▶"}
            </button>
            <button
              type="button"
              className="module-home"
              onClick={saveCurrentPresetAndGoHome}
              aria-label="自动保存当前预设并返回首页"
            >
              <span aria-hidden="true">⌂</span>
              <small>HOME</small>
            </button>
          </header>
          <nav className="module-tabs" aria-label="处理链快速跳转">
            {MODULES.map((item) => (
              <div
                key={item.key}
                className={`module-tab-item ${module === item.key ? "selected" : ""}`}
              >
                <button
                  type="button"
                  className="module-tab-open"
                  onClick={() => setModule(item.key)}
                >
                  {item.short}
                </button>
                {item.key === "export" ? (
                  <span className="tab-node-status enabled">
                    <i />
                    就绪
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`tab-node-switch ${moduleIsEnabled(item.key) ? "enabled" : "bypassed"}`}
                    onClick={() => toggleModuleEnabled(item.key)}
                    aria-pressed={moduleIsEnabled(item.key)}
                    aria-label={`${item.label}${moduleIsEnabled(item.key) ? "关闭" : "打开"}`}
                  >
                    <i />
                    {moduleIsEnabled(item.key) ? "打开" : "关闭"}
                  </button>
                )}
              </div>
            ))}
          </nav>
          <div className="processor-preset-bar">
            <select
              value={activePresetId}
              onChange={(event) =>
                applyPreset(event.target.value, activePresetScope)
              }
              aria-label={`${activePresetLabel}预设选择`}
            >
              <option value="default">{activePresetLabel} / 默认参数</option>
              {scopedPresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => openPresetSave(activePresetScope)}
              aria-label={`保存${activePresetLabel}预设`}
            >
              保存
            </button>
            <label aria-label={`导入${activePresetLabel}预设`}>
              <input
                type="file"
                accept=".json,application/json"
                multiple
                onChange={importPreset}
              />
              导入
            </label>
            <button type="button" onClick={exportPreset} aria-label={`导出${activePresetLabel}预设`}>
              导出
            </button>
            <button
              type="button"
              disabled={activePresetId === "default"}
              onClick={() => deletePreset(activePresetId, activePresetScope)}
              aria-label={`删除${activePresetLabel}预设`}
            >
              删除
            </button>
          </div>
          <div className="node-switch-slot empty" />
          <div ref={moduleBodyRef} className="module-body">
            {(module === "trim" || module === "loop") && (
              <div
                className={`progressive-page ${module === "loop" ? "loop-step-page" : ""}`}
              >
                <div className="visual-sticky">
                  {timeline}
                  {module === "loop" && (
                    <div className="loop-toolbar">
                      <button
                        type="button"
                        className={loopEnabled ? "active" : ""}
                        onClick={() => setLoopEnabled((value) => !value)}
                      >
                        {loopEnabled ? "循环已打开" : "打开循环"}
                      </button>
                      <button
                        type="button"
                        className={`loop-start ${loopPick === "start" ? "active" : ""}`}
                        onClick={() =>
                          setLoopPick(loopPick === "start" ? null : "start")
                        }
                      >
                        选择循环起点
                      </button>
                      <button
                        type="button"
                        className={`loop-end ${loopPick === "end" ? "active" : ""}`}
                        onClick={() =>
                          setLoopPick(loopPick === "end" ? null : "end")
                        }
                      >
                        选择循环终点
                      </button>
                    </div>
                  )}
                </div>
                <div className="module-controls">
                  <div className="control-grid">
                    {module === "trim" ? (
                      <>
                        <InputTrimKnob
                          value={inputTrimDb}
                          recommended={recommendedInputTrimDb}
                          disabled={!original}
                          onChange={updateInputTrim}
                          onFirstUse={introduceInputTrimOnce}
                          onExplain={explainInputTrim}
                        />
                        <AdvancedRange
                          label="裁剪起点"
                          value={trimStart}
                          min={0}
                          max={Math.max(0, trimEnd - 0.01)}
                          step={0.01}
                          unit=" s"
                          module="trim"
                          onChange={(value) => {
                            setTrimStart(value);
                            if (playheadRef.current < value) seek(value);
                            setLoopStart((current) => Math.max(current, value));
                          }}
                        />
                        <AdvancedRange
                          label="裁剪终点"
                          value={trimEnd}
                          min={Math.min(duration, trimStart + 0.01)}
                          max={duration}
                          step={0.01}
                          unit=" s"
                          module="trim"
                          onChange={(value) => {
                            setTrimEnd(value);
                            if (playheadRef.current > value) seek(value);
                            setLoopEnd((current) => Math.min(current, value));
                          }}
                        />
                      </>
                    ) : (
                      <>
                        <AdvancedRange
                          label="循环起点"
                          value={loopStart}
                          min={trimStart}
                          max={Math.max(trimStart, loopEnd - 0.03)}
                          step={0.01}
                          unit=" s"
                          module="trim"
                          onChange={setLoopStart}
                        />
                        <AdvancedRange
                          label="循环终点"
                          value={loopEnd}
                          min={Math.min(trimEnd, loopStart + 0.03)}
                          max={trimEnd}
                          step={0.01}
                          unit=" s"
                          module="trim"
                          onChange={setLoopEnd}
                        />
                      </>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  className="progressive-next"
                  onClick={() => setModule(nextModule)}
                >
                  下一步：
                  {MODULES.find((item) => item.key === nextModule)?.label}{" "}
                  <span>→</span>
                </button>
              </div>
            )}
            {module === "eq" && (
              <div className="progressive-page">
                <div className="visual-sticky">
                  <EqDisplay
                    settings={settings}
                    selected={eqBand}
                    onSelect={(index) => {
                      setEqBand(index);
                      setEqPeakSelected(true);
                    }}
                    onPeak={updatePeak}
                    onFilter={updateEqFilterNode}
                    onQ={updateSelectedQ}
                    analyser={analyser}
                    isPlaying={isPlaying}
                    qVisible={eqPeakSelected}
                  />
                  <button
                    type="button"
                    className="progressive-next"
                    onClick={() => setEqFocusOpen(true)}
                  >
                    进入 EQ 专注调节 <span>→</span>
                  </button>
                </div>
                <div className="module-controls">{eqTop}</div>
                <button
                  type="button"
                  className="progressive-next"
                  onClick={() => setModule("longReverb")}
                >
                  下一步：长混响 <span>→</span>
                </button>
              </div>
            )}
            {module === "longReverb" && (
              <div className="progressive-page">
                <ReverbEditor
                  module="longReverb"
                  value={settings.longReverb}
                  analyser={reverbAnalysers?.long || null}
                  isPlaying={isPlaying}
                  onChange={(value) =>
                    setSettings((current) => ({
                      ...current,
                      longReverb: value,
                    }))
                  }
                />
                <button
                  type="button"
                  className="progressive-next"
                  onClick={() => setModule("shortReverb")}
                >
                  下一步：短混响 <span>→</span>
                </button>
              </div>
            )}
            {module === "shortReverb" && (
              <div className="progressive-page">
                <ReverbEditor
                  module="shortReverb"
                  value={settings.shortReverb}
                  analyser={reverbAnalysers?.short || null}
                  isPlaying={isPlaying}
                  onChange={(value) =>
                    setSettings((current) => ({
                      ...current,
                      shortReverb: value,
                    }))
                  }
                />
                <button
                  type="button"
                  className="progressive-next"
                  onClick={() => setModule("export")}
                >
                  下一步：导出 <span>→</span>
                </button>
              </div>
            )}
            {module === "export" && (
              <div className="progressive-page export-lite-page">
                <div className="export-lite-summary">
                  <span>
                    裁剪
                    <strong>
                      {trimEnabled
                        ? `${formatTime(trimStart, true)} — ${formatTime(trimEnd, true)}`
                        : "关闭 · 导出全长"}
                    </strong>
                  </span>
                  <span>
                    EQ<strong>{settings.eq.on ? "开启" : "关闭"}</strong>
                  </span>
                  <span>
                    长混响
                    <strong>
                      {settings.longReverb.type === "off"
                        ? "关闭"
                        : `${settings.longReverb.type.toUpperCase()} · WET ${settings.longReverb.mix}%`}
                    </strong>
                  </span>
                  <span>
                    短混响
                    <strong>
                      {settings.shortReverb.type === "off"
                        ? "关闭"
                        : `${settings.shortReverb.type.toUpperCase()} · WET ${settings.shortReverb.mix}%`}
                    </strong>
                  </span>
                </div>
                <div className="export-profile-grid" aria-label="导出质量选择">
                  <button
                    type="button"
                    className="export-profile lossless"
                    disabled={!original || exporting}
                    onClick={() => void exportMix("lossless")}
                  >
                    <b>WAV</b>
                    <span>
                      <strong>录音无损级</strong>
                      <small>24-bit PCM · 保留原始采样率</small>
                    </span>
                    <i>→</i>
                  </button>
                  <button
                    type="button"
                    className="export-profile social"
                    disabled={!original || exporting}
                    onClick={() => void exportMix("social")}
                  >
                    <b>MP3</b>
                    <span>
                      <strong>自媒体宣发够用</strong>
                      <small>192 kbps · 保留监听采样率 · 文件更小</small>
                    </span>
                    <i>→</i>
                  </button>
                </div>
                {exporting && (
                  <div className="exporting-status">正在完成整段混音…</div>
                )}
              </div>
            )}
          </div>
          {eqFocusOpen && (
            <section
              className="eq-focus-editor"
              role="dialog"
              aria-modal="true"
              aria-label="EQ 专注调节画面"
            >
              <header className="eq-focus-header">
                <button
                  type="button"
                  onClick={() => setEqFocusOpen(false)}
                  aria-label="退出 EQ 专注调节"
                >
                  ←
                </button>
                <div>
                  <strong>EQ 专注调节</strong>
                  <small>拖图只调 EQ，不会带动页面</small>
                </div>
                <button
                  type="button"
                  className="eq-focus-play"
                  onClick={togglePlayback}
                  disabled={!original}
                  aria-label={isPlaying ? "暂停" : "播放"}
                >
                  {isPlaying ? "Ⅱ" : "▶"}
                </button>
              </header>
              {eqTop}
              <div className="eq-focus-graph">
                <EqDisplay
                  settings={settings}
                  selected={eqBand}
                  onSelect={(index) => {
                    setEqBand(index);
                    setEqPeakSelected(true);
                  }}
                  onPeak={updatePeak}
                  onFilter={updateEqFilterNode}
                  onQ={updateSelectedQ}
                  analyser={analyser}
                  isPlaying={isPlaying}
                  qVisible={eqPeakSelected}
                  className="module-visual focus-edit"
                />
              </div>
              <button
                type="button"
                className="eq-focus-done"
                onClick={() => setEqFocusOpen(false)}
              >
                完成 EQ 调节
              </button>
            </section>
          )}
          <ButterflyGuide
            module={module}
            onOpenOverview={() => setModule("trim")}
          />
        </section>
      )}
      {askSaveAfterExport && (
        <div className="save-preset-prompt" role="dialog" aria-modal="true" aria-label="导出后保存整套预设">
          <div>
            <strong>混音已经导出</strong>
            <span>是否保存现在这一整套预设？</span>
            <div>
              <button type="button" onClick={() => setAskSaveAfterExport(false)}>
                暂不保存
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setAskSaveAfterExport(false);
                  openPresetSave("overall");
                }}
              >
                保存整套预设
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingPresetScope && (
        <div className="preset-name-prompt" role="dialog" aria-modal="true" aria-label={`保存${presetScopeLabel(pendingPresetScope)}预设`}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (savePreset(pendingPresetScope, presetNameDraft))
                setPendingPresetScope(null);
            }}
          >
            <strong>保存{presetScopeLabel(pendingPresetScope)}预设</strong>
            <span>给这组参数起一个容易记住的名字</span>
            <input
              autoFocus
              value={presetNameDraft}
              onChange={(event) => setPresetNameDraft(event.target.value)}
              aria-label="预设名称"
              maxLength={40}
            />
            <div>
              <button type="button" onClick={() => setPendingPresetScope(null)}>
                取消
              </button>
              <button type="submit" className="primary" disabled={!presetNameDraft.trim()}>
                保存
              </button>
            </div>
          </form>
        </div>
      )}
      {toast && (
        <div className="toast" role="alert">
          {toast}
        </div>
      )}
    </main>
  );
}
