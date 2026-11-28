/**
 * Sfx —— 判定反馈音（Perfect/Great/Good/Miss 音效是节奏游戏的核心手感）
 * 全部程序化合成，无外部资产。
 */
import type { AudioClock } from './AudioClock';

export class Sfx {
  /** 音效总音量（设置里调） */
  volume = 1;
  private clock: AudioClock;

  constructor(clock: AudioClock) {
    this.clock = clock;
  }

  private env(gain: number, t: number, attack: number, decay: number): GainNode {
    const g = this.clock.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(this.clock.sfxBus);
    return g;
  }

  tone(freq: number, dur: number, gain = 0.3, type: OscillatorType = 'sine', slideTo?: number): void {
    const ctx = this.clock.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = this.env(gain * this.volume, t, 0.004, dur);
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    o.connect(g);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  noise(dur: number, gain = 0.25, hp = 1200, lp = 9000): void {
    const ctx = this.clock.ctx;
    const t = ctx.currentTime;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = hp;
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = lp;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(hpf).connect(lpf).connect(g).connect(this.clock.sfxBus);
    src.start(t);
  }

  shoot(): void {
    this.noise(0.09, 0.2, 900, 7000);
    this.tone(320, 0.07, 0.16, 'square', 120);
  }

  judge(tier: 'Perfect' | 'Great' | 'Good' | 'Miss'): void {
    switch (tier) {
      case 'Perfect':
        this.tone(1320, 0.16, 0.3, 'triangle');
        this.tone(1980, 0.12, 0.16, 'sine');
        break;
      case 'Great':
        this.tone(990, 0.13, 0.24, 'triangle');
        break;
      case 'Good':
        this.tone(660, 0.11, 0.2, 'triangle');
        break;
      case 'Miss':
        this.tone(120, 0.16, 0.18, 'sawtooth', 70);
        break;
    }
  }

  /** 破碎：低频冲击 + 金属噪声 + 尾音，音量比原来大一倍 */
  kill(): void {
    // 低频"砸下去"
    this.tone(96, 0.42, 0.5, 'sine', 32);
    // 中频碎裂
    this.noise(0.3, 0.5, 260, 6200);
    // 高频玻璃渣
    window.setTimeout(() => this.noise(0.16, 0.26, 3200, 12000), 12);
    // 尾音：一声短的金属回响
    this.tone(1180, 0.18, 0.14, 'triangle', 620);
  }

  /** 格挡：金属撞击 + 短促上扬 */
  parry(): void {
    this.tone(1760, 0.12, 0.3, 'square', 2480);
    this.tone(520, 0.16, 0.22, 'triangle', 900);
    this.noise(0.12, 0.28, 2400, 12000);
  }

  /** 清场重音：低频轰鸣 + 上升音，配合时间停顿 */
  clearBoom(): void {
    this.tone(58, 0.7, 0.42, 'sine', 28);
    this.noise(0.5, 0.24, 120, 2600);
    this.tone(220, 0.5, 0.16, 'triangle', 880);
  }

  hurt(): void {
    this.tone(90, 0.3, 0.42, 'sawtooth', 45);
    this.noise(0.2, 0.2, 200, 1600);
  }

  /** 危险心跳：低频"咚"，level 越高越硬 */
  threatPulse(level = 0.5): void {
    this.tone(74 + 26 * level, 0.11, 0.16 + 0.1 * level, 'sine', 58);
    this.noise(0.05, 0.05, 200, 900);
  }

  /** 擦弹：短促高频提示（不刺耳，密集触发也不烦） */
  graze(): void {
    this.tone(2100, 0.045, 0.1, 'sine', 2600);
  }

  /** 闪避：一小段上行扫频，明显比擦弹"重" */
  dodge(): void {
    this.tone(520, 0.16, 0.22, 'triangle', 1180);
    this.tone(1560, 0.1, 0.12, 'sine', 2100);
  }

  dash(): void {
    this.noise(0.22, 0.22, 600, 4800);
  }

  jump(): void {
    this.tone(440, 0.09, 0.12, 'sine', 700);
  }

  /** 二段跳：比第一段亮一档，听得出"又蹬了一脚" */
  doubleJump(): void {
    this.tone(660, 0.1, 0.1, 'triangle', 1180);
    this.noise(0.1, 0.05, 1400, 6200);
  }

  door(open: boolean): void {
    if (open) {
      this.tone(180, 0.5, 0.24, 'sine', 520);
      this.noise(0.4, 0.12, 400, 3000);
    } else {
      this.tone(220, 0.34, 0.28, 'sawtooth', 80);
    }
  }

  /** 在指定 ctx 时间点响一下（校准节拍器用） */
  clickAt(t: number, freq = 1200, gain = 0.5): void {
    const ctx = this.clock.ctx;
    const o = ctx.createOscillator();
    const g = this.env(gain * this.volume, t, 0.003, 0.06);
    o.type = 'square';
    o.frequency.setValueAtTime(freq, t);
    o.connect(g);
    o.start(t);
    o.stop(t + 0.08);
  }

  click(): void {
    this.tone(880, 0.05, 0.14, 'square');
  }

  warn(): void {
    this.tone(1500, 0.08, 0.1, 'square');
  }

  spawn(): void {
    this.tone(300, 0.16, 0.16, 'triangle', 600);
  }

  beam(): void {
    this.noise(0.28, 0.32, 700, 12000);
    this.tone(1400, 0.22, 0.2, 'sawtooth', 120);
  }

  clear(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => {
      window.setTimeout(() => this.tone(n, 0.28, 0.2, 'triangle'), i * 110);
    });
  }
}
