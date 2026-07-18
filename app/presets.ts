import { mergeSettings, type MixerSettings } from "./audio-engine.ts";

export const PRESET_FORMAT = "one-voice-lite-preset";
export const PRESET_VERSION = 1;

export type Preset = {
  id: string;
  name: string;
  settings: MixerSettings;
  createdAt: number;
};

export function serializePresetDocument(preset: Preset) {
  return JSON.stringify({
    format: PRESET_FORMAT,
    version: PRESET_VERSION,
    presets: [preset],
  }, null, 2);
}

export function parsePresetDocument(text: string, timestamp = Date.now()) {
  const raw = JSON.parse(text) as { format?: unknown; version?: unknown; presets?: unknown } | Preset;
  if ("format" in raw && raw.format !== PRESET_FORMAT) throw new Error("PRESET_FORMAT_UNSUPPORTED");
  if ("version" in raw && raw.version !== PRESET_VERSION) throw new Error("PRESET_VERSION_UNSUPPORTED");
  const candidates = "presets" in raw && Array.isArray(raw.presets) ? raw.presets : [raw];
  return candidates.flatMap((candidate, index) => {
    if (!candidate || typeof candidate !== "object") return [];
    const item = candidate as Partial<Preset>;
    if (typeof item.name !== "string" || !item.name.trim() || !item.settings) return [];
    return [{
      id: `preset-${timestamp}-${index}`,
      name: item.name.trim(),
      settings: mergeSettings(item.settings),
      createdAt: timestamp,
    } satisfies Preset];
  });
}
