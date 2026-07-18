import { mergeSettings, type MixerSettings } from "./audio-engine.ts";

export const PRESET_FORMAT = "one-voice-lite-preset";
export const PRESET_VERSION = 1;

export type PresetScope = "overall" | "eq" | "longReverb" | "shortReverb";

export type Preset = {
  id: string;
  name: string;
  scope: PresetScope;
  settings: MixerSettings;
  createdAt: number;
};

const PRESET_SCOPES: PresetScope[] = ["overall", "eq", "longReverb", "shortReverb"];

export function inferPresetScope(item: Partial<Preset>): PresetScope {
  if (item.scope && PRESET_SCOPES.includes(item.scope)) return item.scope;
  const name = item.name?.trim().toLowerCase() || "";
  if (name === "混响" || name.includes("混响eq") || name.includes("混响 eq")) return "longReverb";
  const raw = item.settings as Partial<MixerSettings> | undefined;
  if (raw) {
    const present = (["eq", "longReverb", "shortReverb"] as const).filter(key => raw[key] !== undefined);
    if (present.length === 1) return present[0];
  }
  return "overall";
}

export function normalizeStoredPreset(item: Partial<Preset>, index = 0): Preset | null {
  if (typeof item.name !== "string" || !item.name.trim() || !item.settings) return null;
  return {
    id: typeof item.id === "string" && item.id ? item.id : `stored-${Date.now()}-${index}`,
    name: item.name.trim(),
    scope: inferPresetScope(item),
    settings: mergeSettings(item.settings),
    createdAt: typeof item.createdAt === "number" ? item.createdAt : Date.now(),
  };
}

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
      scope: inferPresetScope(item),
      settings: mergeSettings(item.settings),
      createdAt: timestamp,
    } satisfies Preset];
  });
}
