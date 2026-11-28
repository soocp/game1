/**
 * Settings —— 本地设置（音量 / 灵敏度 / 画质 / 旁白 / 震动）
 * 存 localStorage，开局读一次，改了就写。
 */

export interface SettingsData {
  /** 音乐音量 0..1 */
  music: number;
  /** 音效音量 0..1 */
  sfx: number;
  /** 鼠标灵敏度倍率 0.4..2.4 */
  sensitivity: number;
  /** 泛光 */
  bloom: boolean;
  /** 画质档位：决定渲染分辨率上限（auto 会自己往下调） */
  quality: 'low' | 'mid' | 'high';
  /** 屏幕震动 */
  shake: boolean;
  /** 旁白开关 */
  narration: boolean;
}

export const DEFAULT_SETTINGS: SettingsData = {
  music: 0.8,
  sfx: 0.9,
  sensitivity: 1,
  bloom: true,
  quality: 'mid',
  shake: true,
  narration: true,
};

const KEY = 'echo.settings.v1';

export class Settings {
  data: SettingsData = { ...DEFAULT_SETTINGS };
  /** 每次变更后触发（main 用来即时生效） */
  onChange: ((d: SettingsData) => void) | null = null;

  load(): SettingsData {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SettingsData>;
        this.data = { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch {
      this.data = { ...DEFAULT_SETTINGS };
    }
    // 字段防御：坏值一律回默认
    this.data.music = clamp01(this.data.music, DEFAULT_SETTINGS.music);
    this.data.sfx = clamp01(this.data.sfx, DEFAULT_SETTINGS.sfx);
    this.data.sensitivity = clampNum(this.data.sensitivity, 0.4, 2.4, 1);
    this.data.bloom = Boolean(this.data.bloom);
    if (this.data.quality !== 'low' && this.data.quality !== 'mid' && this.data.quality !== 'high') {
      this.data.quality = DEFAULT_SETTINGS.quality;
    }
    this.data.shake = Boolean(this.data.shake);
    this.data.narration = Boolean(this.data.narration);
    return this.data;
  }

  set(patch: Partial<SettingsData>): void {
    this.data = { ...this.data, ...patch };
    this.save();
    this.onChange?.(this.data);
  }

  reset(): void {
    this.data = { ...DEFAULT_SETTINGS };
    this.save();
    this.onChange?.(this.data);
  }

  save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* 隐私模式下写不进去，忽略 */
    }
  }
}

function clamp01(v: unknown, d: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(1, Math.max(0, n));
}

function clampNum(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
}
