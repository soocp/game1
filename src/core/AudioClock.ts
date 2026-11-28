/**
 * AudioClock —— 全项目唯一时间源（改造清单 C 阶段）
 *
 * 铁律 1：只有一个第 0 拍。音乐、谱面、判定、视觉全部从 beatZero 推导，
 *         任何模块不得自己写 `ctx.currentTime + 常量`。
 * 铁律 2：判定用"玩家听到的时间"（earsTime），要扣掉输出延迟与人工校准。
 * 铁律 4：帧率不得进入任何与节拍有关的量。
 *
 * 时间轴：audioStart（音乐开始播放）→ beatZero = audioStart + preRoll（第 0 拍）
 * 预卷（preRoll）默认一小节：玩家先在音乐里听到一小节，第 0 拍正好落在小节头。
 */

export type BeatHandler = (beatIndex: number, beatTime: number, missed: number) => void;

export class AudioClock {
  readonly ctx: AudioContext;
  readonly musicBus: GainNode;
  readonly sfxBus: GainNode;

  private audioStartAt = 0; // 音乐开始播放的 ctx 时间
  private beatZeroAt = 0; // 第 0 拍的 ctx 时间
  private _bpm = 120;
  private preRoll = 0;
  private lastBeatIndex = -1;
  private running = false;
  private beatHandlers: BeatHandler[] = [];
  private suspended = false;

  /** 人工校准偏移（毫秒）：正值 = 玩家听到的声音比 ctx 时钟晚 */
  calibMs = 0;

  constructor() {
    const Ctor: typeof AudioContext = (window as unknown as { AudioContext: typeof AudioContext }).AudioContext
      ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctor({ latencyHint: 'interactive' });

    const master = this.ctx.createGain();
    master.gain.value = 0.85;
    master.connect(this.ctx.destination);

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = 0.7;
    this.musicBus.connect(master);

    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.value = 0.55;
    this.sfxBus.connect(master);

    const saved = Number(localStorage.getItem('echo.calibMs') ?? 'NaN');
    if (Number.isFinite(saved)) this.calibMs = saved;
  }

  get bpm(): number {
    return this._bpm;
  }

  get secondsPerBeat(): number {
    return 60 / this._bpm;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get isSuspended(): boolean {
    return this.suspended;
  }

  get isContextRunning(): boolean {
    return this.ctx.state === 'running';
  }

  /** 音乐开始播放的时间（MusicPlayer 用） */
  get audioStart(): number {
    return this.audioStartAt;
  }

  /** 第 0 拍的时间 */
  get startTime(): number {
    return this.beatZeroAt;
  }

  get preRollSec(): number {
    return this.preRoll;
  }

  /** 输出链路延迟（秒）：硬件基础延迟 + 输出延迟 */
  get outputLatency(): number {
    const c = this.ctx as AudioContext & { outputLatency?: number };
    return (c.baseLatency ?? 0) + (c.outputLatency ?? 0);
  }

  /** 玩家此刻"听到"的歌曲时间（秒，可为负=预卷内） */
  get earsTime(): number {
    return this.ctx.currentTime - this.beatZeroAt - this.outputLatency - this.calibMs / 1000;
  }

  /** 歌曲时间（未扣延迟，仅供 HUD/日志） */
  get songTime(): number {
    return this.ctx.currentTime - this.beatZeroAt;
  }

  /** 理论拍号（不含延迟），用于表现层脉冲 */
  get beat(): number {
    return this.songTime / this.secondsPerBeat;
  }

  get beatPhase(): number {
    const b = this.beat;
    return b - Math.floor(b);
  }

  timeOfBeat(beat: number): number {
    return this.beatZeroAt + beat * this.secondsPerBeat;
  }

  beatAt(ctxTime: number): number {
    return (ctxTime - this.beatZeroAt) / this.secondsPerBeat;
  }

  /** 玩家听到的时间对应的拍（判定用） */
  beatFromEars(earsTime: number): number {
    return earsTime / this.secondsPerBeat;
  }

  onBeat(h: BeatHandler): () => void {
    this.beatHandlers.push(h);
    return () => {
      const i = this.beatHandlers.indexOf(h);
      if (i >= 0) this.beatHandlers.splice(i, 1);
    };
  }

  /** 启动时钟。preRollSec 是音乐开始到第 0 拍之间的预卷（默认一小节）。 */
  start(bpm: number, preRollSec?: number): void {
    this._bpm = bpm;
    this.preRoll = preRollSec ?? 4 * (60 / bpm);
    this.audioStartAt = this.ctx.currentTime + 0.06;
    this.beatZeroAt = this.audioStartAt + this.preRoll;
    this.lastBeatIndex = -1;
    this.running = true;
  }

  stop(): void {
    this.running = false;
    this.lastBeatIndex = -1;
  }

  /**
   * 每帧调用：把跨过的 beat 精确派发（以音频时间反推，不受帧率影响）。
   * missed = 这一帧补了几拍（>1 表示掉帧），供调用方做补拍限流。
   */
  update(): void {
    if (!this.running) return;
    const b = this.beat;
    const idx = Math.floor(b);
    if (idx <= this.lastBeatIndex) return;
    const from = this.lastBeatIndex + 1;
    this.lastBeatIndex = idx;
    const missed = idx - from + 1;
    for (let i = from; i <= idx; i++) {
      const t = this.timeOfBeat(i);
      for (const h of this.beatHandlers.slice()) h(i, t, missed);
    }
  }

  async pause(): Promise<void> {
    if (this.suspended) return;
    this.suspended = true;
    try {
      await this.ctx.suspend();
    } catch {
      this.suspended = false;
    }
  }

  async resume(): Promise<void> {
    if (!this.suspended) {
      if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => undefined);
      return;
    }
    this.suspended = false;
    try {
      await this.ctx.resume();
    } catch {
      this.suspended = true;
    }
  }

  async unlock(): Promise<void> {
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  setCalibMs(ms: number): void {
    this.calibMs = ms;
    localStorage.setItem('echo.calibMs', String(ms));
  }
}
