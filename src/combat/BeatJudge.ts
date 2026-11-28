/**
 * BeatJudge —— 时间维度判定（改造清单 J-0 / J3）
 *
 * 最终档 = min(空间档, 时间档)：保留原有瞄准手感，只叠加"卡不卡拍"。
 * 网格默认八分音符（每 0.5 拍一格）；Miss 阈值同时受半格间距约束，
 * 快曲自动收紧，避免"随便点都是 Good"。
 */
import type { AudioClock } from '../core/AudioClock';
import { JUDGE_WIN, type JudgeTier } from '../core/Types';

const RANK: Record<JudgeTier, number> = { Miss: 0, Good: 1, Great: 2, Perfect: 3 };

export function minTier(a: JudgeTier, b: JudgeTier): JudgeTier {
  return RANK[a] <= RANK[b] ? a : b;
}

export interface TimeTierResult {
  tier: JudgeTier;
  /** 相对最近格点的时间偏差（毫秒）；负 = 早，正 = 晚 */
  dtMs: number;
  /** 最近格点的拍号 */
  beat: number;
  /** 本次 Miss 判定的临界值（毫秒，晚侧） */
  limitMs: number;
  /** 是否提前开枪（负偏差） */
  early: boolean;
}

export function timeTier(clock: AudioClock, tAudio: number, gridPerBeat: 2 | 4 = 2): TimeTierResult {
  const spb = clock.secondsPerBeat;
  const beatF = tAudio / spb;
  const step = 1 / gridPerBeat;
  const nearest = Math.round(beatF / step) * step;
  const dtMs = (beatF - nearest) * spb * 1000;
  const half = (step * spb * 1000) / 2;
  // 半格间距决定 Good 的上限，保证相邻格点不互相抢判定
  const limit = Math.min(JUDGE_WIN.Good, half * 0.9);
  const early = dtMs < 0;
  const a = Math.abs(dtMs);

  // 早/晚同一套窗口：抢拍只是"偏一点"，不再比打慢更严
  const perfectLim = Math.min(JUDGE_WIN.Perfect, limit);
  const greatLim = Math.min(JUDGE_WIN.Great, limit);

  const tier: JudgeTier = a <= perfectLim
    ? 'Perfect'
    : a <= greatLim
      ? 'Great'
      : a <= limit
        ? 'Good'
        : 'Miss';
  return { tier, dtMs, beat: nearest, limitMs: limit, early };
}

/** 节奏精度统计：中位数 + P90（结算页展示） */
export class BeatAccuracy {
  private samples: number[] = [];

  add(dtMs: number): void {
    this.samples.push(dtMs);
    if (this.samples.length > 512) this.samples.shift();
  }

  get count(): number {
    return this.samples.length;
  }

  get median(): number {
    if (!this.samples.length) return 0;
    const s = [...this.samples].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  get p90(): number {
    if (!this.samples.length) return 0;
    const s = [...this.samples].sort((a, b) => Math.abs(a) - Math.abs(b));
    return Math.abs(s[Math.floor(s.length * 0.9)]);
  }

  reset(): void {
    this.samples.length = 0;
  }
}
