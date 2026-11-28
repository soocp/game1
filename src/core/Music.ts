/**
 * MusicPlayer —— 真实音频播放（改造清单 C2 / V4 / V5）
 *
 * 与 AudioClock 的关系：音乐不再自己算起点，一律由 clock.audioStart 决定；
 * 起点、循环点都必须落在小节线上（barSec 的整数倍），否则 beat 网格会与音乐错位。
 */
import type { AudioClock } from './AudioClock';

export const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
} as const;

export interface MusicStart {
  /** 播放开始的 ctx 时间（= clock.audioStart） */
  at: number;
  /** 从音频的第几秒开始（bar 对齐） */
  offsetSec: number;
  /** 循环区间（bar 对齐）。0/0 表示不循环 */
  loopStart: number;
  loopEnd: number;
  /** 淡入时长（默认一小节） */
  fadeIn: number;
}

export class MusicPlayer {
  private clock: AudioClock;
  private buffer: AudioBuffer | null = null;
  private src: AudioBufferSourceNode | null = null;
  private gain: GainNode;
  private active = false;
  /** 本次播放的起点（音频秒）与 ctx 起始时刻，用来算"现在放到哪" */
  private startOffset = 0;
  private startedAt = 0;
  private loopStartSec = 0;
  private loopEndSec = 0;
  /** 目标音量 0..1（设置里调，fadeIn 用） */
  volume = 0.9;

  constructor(clock: AudioClock) {
    this.clock = clock;
    this.gain = clock.ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(clock.musicBus);
  }

  get loaded(): boolean {
    return this.buffer !== null;
  }

  get duration(): number {
    return this.buffer?.duration ?? 0;
  }

  async load(url: string): Promise<void> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`音乐加载失败 ${res.status}`);
    const buf = await res.arrayBuffer();
    this.buffer = await this.clock.ctx.decodeAudioData(buf);
  }

  /** 开始播放（必须在 clock.start 之后调用，用 clock.audioStart 作为起点） */
  start(opts: MusicStart): void {
    if (!this.buffer) return;
    this.stop(true);

    const ctx = this.clock.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;

    let offset = opts.offsetSec;
    const looped = opts.loopEnd > opts.loopStart;
    if (looped) {
      const span = opts.loopEnd - opts.loopStart;
      // 起点落在循环区之后时折回循环区（span 是整小节倍数，折回后仍对齐）
      if (offset >= opts.loopEnd) {
        offset = opts.loopStart + ((offset - opts.loopStart) % span);
      }
      src.loop = true;
      src.loopStart = opts.loopStart;
      src.loopEnd = opts.loopEnd;
    }

    src.connect(this.gain);
    const t0 = Math.max(ctx.currentTime, opts.at);
    const fade = Math.max(0.05, opts.fadeIn);

    this.gain.gain.cancelScheduledValues(t0);
    this.gain.gain.setValueAtTime(0.0001, t0);
    this.gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, this.volume), t0 + fade);

    src.start(t0, offset);
    this.startOffset = offset;
    this.startedAt = t0;
    this.loopStartSec = looped ? opts.loopStart : 0;
    this.loopEndSec = looped ? opts.loopEnd : 0;
    this.src = src;
    this.active = true;
  }

  /** 当前播放到音频的第几秒（循环已折回）。用来"下次接着放" */
  get position(): number {
    if (!this.active) return this.startOffset;
    let p = this.startOffset + Math.max(0, this.clock.ctx.currentTime - this.startedAt);
    if (this.loopEndSec > this.loopStartSec && p >= this.loopEndSec) {
      const span = this.loopEndSec - this.loopStartSec;
      p = this.loopStartSec + ((p - this.loopStartSec) % span);
    }
    return p;
  }

  /** 设置里改音量（立即生效，不打断播放） */
  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (!this.active) return;
    const t = this.clock.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setTargetAtTime(Math.max(0.0002, this.volume), t, 0.08);
  }

  /** 清场淡出 */
  fadeOut(seconds = 1.2): void {
    if (!this.active) return;
    const t = this.clock.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setValueAtTime(Math.max(0.0001, this.gain.gain.value), t);
    this.gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    window.setTimeout(() => this.stop(true), seconds * 1000 + 60);
  }

  stop(immediate = false): void {
    if (this.src) {
      try {
        this.src.stop(immediate ? 0 : this.clock.ctx.currentTime + 0.02);
      } catch {
        /* 已经停了 */
      }
      this.src.disconnect();
      this.src = null;
    }
    this.active = false;
    if (immediate) {
      const t = this.clock.ctx.currentTime;
      this.gain.gain.cancelScheduledValues(t);
      this.gain.gain.setValueAtTime(0.0001, t);
    }
  }

}
