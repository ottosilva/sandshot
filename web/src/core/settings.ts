import { DIFFICULTY_COUNT, Difficulty, GameMode } from "../game/types";

export interface KeyBindings {
  castQ: string;
  castE: string;
  castF: string;
  castR: string;
  stopMove: string;
  toggleMute: string;
}

export type QualityPreset = 0 | 1 | 2; // 0=Bajo (640x360), 1=Medio (960x540), 2=Alto (1280x720)

export interface UserSettings {
  gameMode: GameMode;
  difficulty: Difficulty;
  keys: KeyBindings;
  volume: number;
  hitmarkerVolume: number;
  ambientVolume: number;
  ambientEnabled: boolean;
  muted: boolean;
  quality: QualityPreset;
}

const STORAGE_KEY = "sandshot_web_settings_v1";

export function defaultKeyBindings(): KeyBindings {
  return {
    castQ: "KeyQ",
    castE: "KeyE",
    castF: "KeyF",
    castR: "KeyR",
    stopMove: "KeyX",
    toggleMute: "KeyM",
  };
}

export function defaultSettings(): UserSettings {
  return {
    gameMode: GameMode.Classic,
    difficulty: Difficulty.Medium,
    keys: defaultKeyBindings(),
    volume: 0.72,
    hitmarkerVolume: 1.0,
    ambientVolume: 0.28,
    ambientEnabled: true,
    muted: false,
    quality: 2,
  };
}

export function keyCodeLabel(code: string): string {
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code === "Space") return "SPC";
  if (code.startsWith("Shift")) return "SHF";
  if (code.startsWith("Control")) return "CTL";
  return code.slice(0, 4).toUpperCase();
}

export function loadSettings(): UserSettings {
  const base = defaultSettings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw) as Partial<UserSettings>;
    if (typeof p.gameMode === "number" && (p.gameMode === 0 || p.gameMode === 1)) {
      base.gameMode = p.gameMode as GameMode;
    }
    if (typeof p.difficulty === "number" && p.difficulty >= 0 && p.difficulty < DIFFICULTY_COUNT) {
      base.difficulty = p.difficulty as Difficulty;
    }
    if (typeof p.volume === "number") base.volume = Math.max(0, Math.min(1.3, p.volume));
    if (typeof p.hitmarkerVolume === "number") base.hitmarkerVolume = Math.max(0, Math.min(1.5, p.hitmarkerVolume));
    if (typeof p.ambientVolume === "number") base.ambientVolume = Math.max(0, Math.min(1.0, p.ambientVolume));
    if (typeof p.ambientEnabled === "boolean") base.ambientEnabled = p.ambientEnabled;
    if (typeof p.muted === "boolean") base.muted = p.muted;
    if (typeof p.quality === "number" && p.quality >= 0 && p.quality <= 2) {
      base.quality = p.quality as QualityPreset;
    }
    if (p.keys) {
      base.keys = { ...base.keys, ...p.keys };
    }
  } catch {
    // ignore storage errors
  }
  return base;
}

export function saveSettings(s: UserSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // ignore storage errors
  }
}
