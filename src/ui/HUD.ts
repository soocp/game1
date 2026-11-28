/**
 * HUD —— 全部 DOM 覆盖层（准星 / 血条 / 判定 / 旁白 / 菜单 / 终端）
 * 用 DOM 而不是 3D 文字，保证任何分辨率下清晰，也便于做层叠演出。
 */
import type { JudgeTier } from '../core/Types';

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing element #${id}`);
  return e as T;
}

export interface EndStats {
  score: number;
  kills: number;
  maxCombo: number;
  accuracy: number;
  deaths: number;
  time: string;
  /** 节奏精度（中位数 ±ms） */
  rhythmMs?: number;
}

export interface LevelItem {
  kind: 'heading' | 'item';
  /** 选关回调的键：内置用房间下标，自定义用关卡包 id */
  key?: string;
  no?: string;
  name?: string;
  sub?: string;
  tag?: string;
}

export interface MinimapData {
  roomW: number;
  roomD: number;
  player: { x: number; z: number; yaw: number };
  enemies: { x: number; z: number; boss?: boolean }[];
  doorOpen: boolean;
  cleared: boolean;
  supply?: [number, number][];
  terminal?: [number, number];
  /** 房间里的掩体轮廓（新关卡要用它读地形） */
  blocks?: { x: number; z: number; w: number; d: number }[];
}

export class HUD {
  private root = el('hud');
  private hpFill = el('hp-fill');
  private armFill = el('arm-fill');
  private hpNum = el('hp-num');
  private armNum = el('arm-num');
  private roomTitle = el('room-title');
  private roomSub = el('room-sub');
  private scoreEl = el('score');
  private comboPanel = el('comboPanel');
  private comboNum = el('comboNum');
  private comboBarFill = document.querySelector('#comboBar > i') as HTMLElement;
  private comboMult = el('comboMult');
  private clearFx = el('clearFx');
  private lastCombo = 0;
  private clearTimer = 0;
  private enemyEl = el('enemyCount');
  private judgeEl = el('judge');
  private objectiveEl = el('objective');
  private subtitleEl = el('subtitle');
  private toastEl = el('toast');
  private vignette = el('vignette');
  private hitmarker = el('hitmarker');
  private beatPulse = el('beatPulse');
  private dodgeBanner = el('dodgeBanner');
  private dodgeFlash = el('dodgeFlash');
  private beamFlash = el('beamFlash');
  private killFlashEl = el('killFlash');
  private parryFxEl = el('parryFx');
  private parryRaf = 0;
  private parryStart = 0;
  private parryStrong = false;
  private killTimer = 0;
  private threatEl = el('threat');
  private crosshair = el('crosshair');
  private dashBar = el('dashBar');
  private dashBarFill = el('dashBarFill');
  private parryBar = el('parryBar');
  private parryBarFill = el('parryBarFill');
  private minimap = el<HTMLCanvasElement>('minimap');
  private minimapCtx = this.minimap.getContext('2d');
  private beamTimer = 0;
  private grazeEl = el('grazeCount');
  private dodgeTimer = 0;
  private interactEl = el('interact');
  private titleScreen = el('titleScreen');
  private levelScreen = el('levelScreen');
  private levelList = el('levelList');
  private pauseScreen = el('pauseScreen');
  private terminalScreen = el('terminalScreen');
  private endScreen = el('endScreen');
  private nameInput = el<HTMLInputElement>('nameInput');
  private termNote = el('termNote');
  private lockHint = el('lockHint');
  private metaLine = el('metaLine');
  private judgeTime = el('judgeTime');
  private dashRing = el('dashRing');
  private syncBadge = el('syncBadge');
  private fatalBar = el('fatalBar');
  private tutCard = el('tutorialCard');
  private tutStep = el('tutStep');
  private tutKey = el('tutKey');
  private tutText = el('tutText');
  private tutDots = el('tutDots');
  private chapCard = el('chapterCard');
  private chapEyebrow = el('chapEyebrow');
  private chapTitle = el('chapTitle');
  private chapSub = el('chapSub');
  private chapTimer = 0;
  /** 当前的动态分辨率系数（只用于显示） */
  resNote = 1;
  // 每帧都会调用的几个 HUD 写入：值没变就别碰 DOM（低端机上这些都是白花的布局开销）
  private lastHp = -1;
  private lastArmor = -1;
  private lastRegen = false;
  private lastScore = -1;
  private lastCrossPhase = -1;
  private lastEnemies = '';

  private toastTimer = 0;
  private judgeTimer = 0;
  private narrateToken = 0;
  private lastPulseBeat = -1;
  private pulseMs = 420;

  /** 运行错误条：把"莫名卡住"变成可见信息，而不是静默定格 */
  fatal(text: string): void {
    this.fatalBar.textContent = text;
    this.fatalBar.classList.add('on');
  }

  clearFatal(): void {
    this.fatalBar.classList.remove('on');
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  setRoom(title: string, sub: string): void {
    this.roomTitle.textContent = title;
    this.roomSub.textContent = sub;
  }

  setAccent(hex: number): void {
    const c = `#${hex.toString(16).padStart(6, '0')}`;
    document.documentElement.style.setProperty('--accent', c);
  }

  setVitals(hp: number, maxHp: number, armor: number, maxArmor: number, regen = false): void {
    const hpPct = Math.max(0, Math.min(1, hp / maxHp)) * 100;
    const armPct = Math.max(0, Math.min(1, armor / maxArmor)) * 100;
    this.hpFill.style.width = `${hpPct}%`;
    this.armFill.style.width = `${armPct}%`;
    const hpI = Math.ceil(hp);
    const armI = Math.ceil(armor);
    if (hpI !== this.lastHp) {
      this.lastHp = hpI;
      this.hpNum.textContent = String(hpI);
      this.hpFill.classList.toggle('low', hpPct < 35);
    }
    if (armI !== this.lastArmor) {
      this.lastArmor = armI;
      this.armNum.textContent = String(armI);
    }
    if (regen !== this.lastRegen) {
      this.lastRegen = regen;
      this.armFill.classList.toggle('regen', regen);
    }
  }

  setScore(score: number, combo: number, multiplier = 1, comboLeft = 0): void {
    if (score !== this.lastScore) {
      this.lastScore = score;
      this.scoreEl.textContent = String(score).padStart(5, '0');
    }

    const on = combo >= 2;
    this.comboPanel.classList.toggle('on', on);
    if (!on) {
      this.lastCombo = 0;
      this.comboPanel.classList.remove('hot', 'blaze');
      return;
    }

    this.comboNum.textContent = String(combo);
    this.comboMult.textContent = `×${multiplier.toFixed(2)}`;
    this.comboPanel.classList.toggle('hot', combo >= 20 && combo < 50);
    this.comboPanel.classList.toggle('blaze', combo >= 50);
    this.comboBarFill.style.transform = `scaleX(${comboLeft.toFixed(3)})`;

    // 每次连击数变化都弹一下，右侧扫一次光
    if (combo !== this.lastCombo) {
      this.lastCombo = combo;
      this.comboNum.classList.remove('pop');
      void this.comboNum.offsetWidth;
      this.comboNum.classList.add('pop');
      this.comboPanel.classList.add('flash');
      window.setTimeout(() => this.comboPanel.classList.remove('flash'), 130);
    }
  }

  /** 清场重击：屏幕轻微收紧 + 白闪（配合时间停顿） */
  clearBurst(): void {
    this.clearFx.classList.remove('on');
    void this.clearFx.offsetWidth;
    this.clearFx.classList.add('on');
    window.clearTimeout(this.clearTimer);
    this.clearTimer = window.setTimeout(() => this.clearFx.classList.remove('on'), 480);
  }

  setEnemies(n: number, total: number): void {
    const text = total > 0 ? `剩余 ${n} / ${total}` : '';
    if (text === this.lastEnemies) return;
    this.lastEnemies = text;
    this.enemyEl.textContent = text;
  }

  setObjective(text: string): void {
    this.objectiveEl.textContent = text;
  }

  showInteract(text: string | null): void {
    if (text) {
      this.interactEl.textContent = text;
      this.interactEl.classList.add('on');
    } else {
      this.interactEl.classList.remove('on');
    }
  }

  /** 由曲速决定脉冲时长（清单 V1）：固定 420ms 在快曲会重叠 */
  setTempo(bpm: number): void {
    const spb = 60 / Math.max(30, bpm);
    this.pulseMs = Math.round(spb * 0.85 * 1000);
  }

  pulseBeat(beat: number): void {
    const idx = Math.floor(beat);
    const phase = beat - idx;
    // 每拍触发一次扩散环
    if (idx !== this.lastPulseBeat) {
      this.lastPulseBeat = idx;
      this.beatPulse.style.transition = 'none';
      this.beatPulse.style.opacity = '0.5';
      this.beatPulse.style.transform = 'scale(0.72)';
      requestAnimationFrame(() => {
        this.beatPulse.style.transition = `opacity ${this.pulseMs}ms ease-out, transform ${this.pulseMs}ms ease-out`;
        this.beatPulse.style.opacity = '0';
        this.beatPulse.style.transform = 'scale(1.02)';
      });
    }
    // 准星呼吸用量化后的相位，避免每帧都写样式（视觉上看不出差别）
    const q = Math.round(phase * 12) / 12;
    if (q !== this.lastCrossPhase) {
      this.lastCrossPhase = q;
      this.hitmarker.style.transform = `scale(${1.1 + q * 0.05})`;
    }
  }

  /** 判定反馈：主档 + 第二行 Early/Late（清单 J4） */
  showJudge(tier: JudgeTier, dtMs = 0, showTime = false): void {
    this.judgeEl.className = '';
    void this.judgeEl.offsetWidth;
    this.judgeEl.textContent = tier.toUpperCase();
    this.judgeEl.classList.add(
      tier === 'Perfect' ? 'j-perfect' : tier === 'Great' ? 'j-great' : tier === 'Good' ? 'j-good' : 'j-miss',
    );
    this.judgeEl.classList.add('show');

    if (tier !== 'Miss') {
      this.hitmarker.classList.remove('on');
      void this.hitmarker.offsetWidth;
      this.hitmarker.classList.add('on');
    }

    if (showTime || Math.abs(dtMs) >= 1) {
      if (Math.abs(dtMs) > 0.5) {
        this.judgeTime.textContent = `${dtMs < 0 ? 'EARLY' : 'LATE'} ${Math.abs(Math.round(dtMs))}ms`;
      } else {
        this.judgeTime.textContent = 'ON BEAT';
      }
      this.judgeTime.classList.add('on');
    } else {
      this.judgeTime.classList.remove('on');
    }

    window.clearTimeout(this.judgeTimer);
    this.judgeTimer = window.setTimeout(() => {
      this.judgeEl.classList.remove('show');
      this.judgeTime.classList.remove('on');
    }, 620);
  }

  /** 惩罚类提示：抢拍 / 重复开枪 / 乱开枪（清单 J8 + 乱开枪惩罚） */
  showJudgeNote(label: string, dtMs: number): void {
    this.judgeEl.className = 'j-miss show';
    void this.judgeEl.offsetWidth;
    this.judgeEl.textContent = label;
    if (Math.abs(dtMs) >= 1) {
      this.judgeTime.textContent = `${dtMs < 0 ? 'EARLY ' : 'LATE '}${Math.abs(Math.round(dtMs))}ms`;
      this.judgeTime.classList.add('on');
    } else {
      this.judgeTime.classList.remove('on');
    }
    window.clearTimeout(this.judgeTimer);
    this.judgeTimer = window.setTimeout(() => {
      this.judgeEl.classList.remove('show');
      this.judgeTime.classList.remove('on');
    }, 700);
  }

  /** 兼容旧调用 */
  showOffBeat(dtMs: number): void {
    this.showJudgeNote('OFF BEAT', dtMs);
  }

  /** 冲刺无敌帧提示 */
  setInvulnerable(on: boolean): void {
    this.dashRing.classList.toggle('on', on);
  }

  /**
   * 危险提示（纯视觉，不做全屏遮罩）：
   * @param level 0..1 危险强度（越接近命中越高）
   * @param side -1..1 危险源在视野左/右的比例
   */
  /** 冲刺冷却：ratio 1 = 刚按下，0 = 可用 */
  setDashCd(ratio: number): void {
    const ready = ratio <= 0.02;
    this.dashBar.classList.toggle('ready', ready);
    this.dashBarFill.style.transform = `scaleX(${(1 - ratio).toFixed(3)})`;
  }

  /** 格挡冷却：ratio 1 = 刚挥过，0 = 可用 */
  setParryCd(ratio: number): void {
    this.parryBar.classList.toggle('ready', ratio <= 0.02);
    this.parryBarFill.style.transform = `scaleX(${(1 - ratio).toFixed(3)})`;
  }

  /** 格挡特效：金色冲击环 + 弧光 + 火花（strong = 真的挡下了激光） */
  parryFx(strong: boolean): void {
    this.parryStart = performance.now();
    this.parryStrong = strong;
    if (!this.parryRaf) this.parryRaf = requestAnimationFrame(this.tickParryFx);
  }

  /** 逐帧插值：不依赖 CSS 动画，低帧率下也能立刻看到 */
  private tickParryFx = (): void => {
    const DUR = 460;
    const t = (performance.now() - this.parryStart) / DUR;
    if (t >= 1) {
      this.parryFxEl.style.opacity = '0';
      this.parryRaf = 0;
      return;
    }
    const k = Math.max(0, t);
    // 前 15% 亮起，之后淡出
    const fade = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
    const alpha = Math.max(0, fade) * (this.parryStrong ? 1 : 0.7);
    this.parryFxEl.style.opacity = alpha.toFixed(3);

    const ring = this.parryFxEl.querySelector('.ring') as HTMLElement | null;
    if (ring) {
      ring.style.opacity = Math.max(0, 1 - k * 0.95).toFixed(3);
      ring.style.transform = `scale(${(0.3 + 1.5 * k).toFixed(3)}) rotate(${(-8 + 16 * k).toFixed(1)}deg)`;
    }
    const arc = this.parryFxEl.querySelector('.arc') as HTMLElement | null;
    if (arc) {
      arc.style.opacity = Math.max(0, 1 - k * 1.3).toFixed(3);
      arc.style.transform = `scaleY(${(0.25 + 0.85 * Math.min(1, k * 3)).toFixed(3)})`;
    }
    const sparks = this.parryFxEl.querySelectorAll('.spark');
    sparks.forEach((el, i) => {
      const s = el as HTMLElement;
      const own = Math.max(0, Math.min(1, (k - i * 0.07) * 3));
      s.style.opacity = (own * (1 - k)).toFixed(3);
      s.style.transform = `rotate(${i === 0 ? -38 : 32}deg) scaleX(${(0.2 + 1.4 * own).toFixed(3)})`;
    });

    this.parryRaf = requestAnimationFrame(this.tickParryFx);
  };

  /** 格挡成功：金色大字 */
  showParry(killed: boolean): void {
    this.popFx('gold', killed ? 'PARRY +50' : 'PARRY');
  }

  /**
   * 教程卡片：一张小卡，不挡视野（左侧、血条上方）。
   * step=null 时收起。
   */
  setTutorial(step: { n: number; total: number; key: string; text: string } | null): void {
    if (!step) {
      this.tutCard.classList.add('hidden');
      return;
    }
    this.tutCard.classList.remove('hidden');
    this.tutStep.textContent = `教程 ${step.n} / ${step.total}`;
    this.tutKey.textContent = step.key;
    this.tutText.textContent = step.text;
    if (this.tutDots.childElementCount !== step.total) {
      this.tutDots.textContent = '';
      for (let i = 0; i < step.total; i++) this.tutDots.appendChild(document.createElement('i'));
    }
    Array.from(this.tutDots.children).forEach((d, i) => {
      d.classList.toggle('on', i < step.n - 1);
      d.classList.toggle('cur', i === step.n - 1);
    });
  }

  /** 章节过场卡：跨章时中间压一下，三秒后自己走开 */
  chapterCard(eyebrow: string, title: string, sub: string): void {
    this.chapEyebrow.textContent = eyebrow;
    this.chapTitle.textContent = title;
    this.chapSub.textContent = sub;
    this.chapCard.classList.remove('hidden');
    this.chapCard.classList.remove('show');
    void this.chapCard.offsetWidth; // 强制回流，让动画能重播
    this.chapCard.classList.add('show');
    window.clearTimeout(this.chapTimer);
    this.chapTimer = window.setTimeout(() => {
      this.chapCard.classList.remove('show');
      this.chapCard.classList.add('hidden');
    }, 3200);
  }

  /** 小地图：俯视图（门在上边，入口在下边） */
  drawMinimap(m: MinimapData): void {    const c = this.minimapCtx;
    if (!c) return;
    const w = this.minimap.width;
    const h = this.minimap.height;
    c.clearRect(0, 0, w, h);

    const pad = 14;
    const sx = (w - pad * 2) / m.roomW;
    const sz = (h - pad * 2) / m.roomD;
    const clampX = (v: number): number => Math.min(w - pad, Math.max(pad, v));
    const clampY = (v: number): number => Math.min(h - pad, Math.max(pad, v));
    const toX = (x: number): number => clampX(pad + (x + m.roomW / 2) * sx);
    const toY = (z: number): number => clampY(pad + (z + m.roomD / 2) * sz);

    c.strokeStyle = 'rgba(255,255,255,0.55)';
    c.lineWidth = 1.5;
    c.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

    // 掩体：实心块 = 挡住激光的地方，读图就能规划站位
    if (m.blocks?.length) {
      c.fillStyle = 'rgba(150,175,210,0.30)';
      c.strokeStyle = 'rgba(190,215,255,0.42)';
      c.lineWidth = 1;
      for (const b of m.blocks) {
        const x0 = toX(b.x - b.w / 2);
        const y0 = toY(b.z - b.d / 2);
        const bw = Math.max(2, b.w * sx);
        const bh = Math.max(2, b.d * sz);
        c.fillRect(x0, y0, bw, bh);
        c.strokeRect(x0, y0, bw, bh);
      }
    }

    // 门：开=亮，锁=暗
    c.strokeStyle = m.doorOpen ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.26)';
    c.lineWidth = m.doorOpen ? 3 : 2;
    c.beginPath();
    c.moveTo(w / 2 - 16, pad);
    c.lineTo(w / 2 + 16, pad);
    c.stroke();

    if (m.supply) {
      c.fillStyle = 'rgba(127,211,255,0.85)';
      for (const p of m.supply) c.fillRect(toX(p[0]) - 3, toY(p[1]) - 3, 6, 6);
    }
    if (m.terminal) {
      c.fillStyle = 'rgba(255,255,255,0.9)';
      c.fillRect(toX(m.terminal[0]) - 4, toY(m.terminal[1]) - 4, 8, 8);
    }

    for (const e of m.enemies) {
      c.fillStyle = e.boss ? 'rgba(255,80,110,1)' : 'rgba(255,255,255,0.92)';
      c.beginPath();
      c.arc(toX(e.x), toY(e.z), e.boss ? 5 : 3.4, 0, Math.PI * 2);
      c.fill();
    }

    // 玩家箭头（yaw=0 朝 -Z，即地图上方）
    c.save();
    c.translate(toX(m.player.x), toY(m.player.z));
    c.rotate(-m.player.yaw);
    c.fillStyle = '#9fe6ff';
    c.beginPath();
    c.moveTo(0, -9);
    c.lineTo(6, 6);
    c.lineTo(0, 3);
    c.lineTo(-6, 6);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(159,230,255,0.6)';
    c.lineWidth = 1;
    c.stroke();
    c.restore();

    if (m.cleared) {
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.font = '9px ui-monospace, monospace';
      c.textAlign = 'right';
      c.fillText('CLEAR', w - pad - 2, h - pad - 4);
    }
  }

  setThreat(level: number, side: number): void {
    if (level <= 0.02) {
      this.threatEl.classList.remove('on');
      this.threatEl.style.opacity = '0';
      this.crosshair.classList.remove('threat');
      this.threatEl.style.setProperty('--left', '0');
      this.threatEl.style.setProperty('--right', '0');
      return;
    }
    this.threatEl.classList.add('on');
    // 直接写内联透明度：CSS transition 会被逐帧反复的 class 切换打断，导致一直停在 0
    this.threatEl.style.transition = 'none';
    this.threatEl.style.opacity = '1';
    this.crosshair.classList.add('threat');
    this.threatEl.style.setProperty('--threat', level.toFixed(3));
    this.threatEl.style.setProperty('--pulse', `${(0.66 - 0.42 * level).toFixed(2)}s`);
    // 危险在正前方时两侧同时亮（给"整条弹道都压过来"的压迫感），在侧面就只亮一侧
    const ahead = Math.abs(side) < 0.22 ? 0.34 + 0.3 * level : 0;
    this.threatEl.style.setProperty('--left', Math.max(0, -side, ahead).toFixed(2));
    this.threatEl.style.setProperty('--right', Math.max(0, side, ahead).toFixed(2));
    // 准星环随危险收缩：越危险圈越小
    this.crosshair.style.setProperty('--ring', (1.35 - 0.65 * level).toFixed(2));
  }

  /** 击杀瞬间的白闪（不盖画面，峰值很低，只做"打中了"的确认） */
  killFlash(): void {
    this.killFlashEl.classList.remove('on');
    void this.killFlashEl.offsetWidth;
    this.killFlashEl.style.opacity = '1';
    this.killFlashEl.classList.add('on');
    window.clearTimeout(this.killTimer);
    this.killTimer = window.setTimeout(() => {
      this.killFlashEl.style.opacity = '0';
    }, 120);
  }

  /** 天基光柱落地：屏幕被光柱罩住的一瞬间（站得越近越明显） */
  showBeamFlash(strength = 1): void {
    this.beamFlash.style.opacity = '';
    this.beamFlash.style.setProperty('--beam-strength', String(strength));
    this.beamFlash.classList.remove('on');
    void this.beamFlash.offsetWidth;
    this.beamFlash.classList.add('on');
    window.clearTimeout(this.beamTimer);
    this.beamTimer = window.setTimeout(() => this.beamFlash.classList.remove('on'), 640);
  }

  /** 冲刺闪避：大字 + 金色描边闪光 */
  showDodge(score: number, heal: number): void {
    this.popFx('gold', `DODGE +${score}  HP+${heal}`);
  }

  /** 东方式擦弹：小字青色提示，不抢闪避的风头 */
  showGraze(score: number): void {
    this.popFx('', `GRAZE +${score}`);
  }

  setGraze(total: number): void {
    this.grazeEl.textContent = total > 0 ? `GRAZE ×${total}` : '';
    this.grazeEl.classList.toggle('on', total > 0);
  }

  private popFx(kind: 'gold' | '', text: string): void {
    this.dodgeBanner.textContent = text;
    this.dodgeBanner.className = kind;
    void this.dodgeBanner.offsetWidth;
    this.dodgeBanner.classList.add('on');
    this.dodgeFlash.className = kind;
    this.dodgeFlash.classList.add('on');
    window.clearTimeout(this.dodgeTimer);
    this.dodgeTimer = window.setTimeout(() => {
      this.dodgeBanner.className = kind;
      this.dodgeFlash.className = kind;
    }, 660);
  }

  setSync(on: boolean): void {
    this.syncBadge.classList.toggle('on', on);
  }

  toast(text: string, ms = 2200): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }

  damageFlash(): void {
    this.vignette.classList.add('hurt');
    window.setTimeout(() => this.vignette.classList.remove('hurt'), 170);
  }

  /** 单行停留时长：话越长停越久（旁白是碎嘴，不是字幕条） */
  private lineHoldMs(line: string): number {
    return Math.min(4600, Math.max(1300, 780 + line.length * 62));
  }

  /** 估算整段旁白耗时（给 Narrator 做"防抢话"占用） */
  estimateNarrationMs(lines: string[]): number {
    return lines.reduce((sum, l) => sum + this.lineHoldMs(l) + l.length * 34, 0);
  }

  /** 逐行旁白（打字机效果）。新调用会中断上一段。holdMs 可强制固定停留时长。 */
  async narrate(lines: string[], holdMs?: number): Promise<void> {
    const token = ++this.narrateToken;
    for (const line of lines) {
      if (token !== this.narrateToken) return;
      await this.typeLine(line, token);
      if (token !== this.narrateToken) return;
      await this.wait(holdMs ?? this.lineHoldMs(line));
    }
    if (token === this.narrateToken) this.subtitleEl.textContent = '';
  }

  private typeLine(line: string, token: number): Promise<void> {
    return new Promise((resolve) => {
      let i = 0;
      this.subtitleEl.textContent = '';
      const timer = window.setInterval(() => {
        // 被打断（换房/静音）时立刻停手，否则会把上一句打字打回来
        if (token !== this.narrateToken) {
          window.clearInterval(timer);
          resolve();
          return;
        }
        i++;
        this.subtitleEl.textContent = line.slice(0, i);
        if (i >= line.length) {
          window.clearInterval(timer);
          resolve();
        }
      }, 34);
    });
  }

  private wait(ms: number): Promise<void> {
    return new Promise((r) => window.setTimeout(r, ms));
  }

  clearSubtitle(): void {
    this.narrateToken++;
    this.subtitleEl.textContent = '';
  }

  showTitle(meta: string): void {
    this.titleScreen.classList.remove('hidden');
    this.metaLine.textContent = meta;
    // 标题界面上不能露战斗 HUD（血条/小地图/教程卡会跟菜单文字叠在一起）
    this.setVisible(false);
  }

  hideTitle(): void {
    this.titleScreen.classList.add('hidden');
  }

  /** 设置页里的帧率读数 */
  setFps(fps: number): void {
    const el = document.getElementById('setFps');
    if (el) el.textContent = `帧率 ${fps.toFixed(0)} · 分辨率缩放 ${(this.resNote * 100).toFixed(0)}%`;
  }

  /** 选关页：列表由 Game 提供（每关的起点房间索引） */
  showLevelSelect(v: boolean): void {
    this.levelScreen.classList.toggle('hidden', !v);
    if (v) this.setVisible(false);
  }

  renderLevels(
    items: LevelItem[],
    onPick: (key: string) => void,
  ): void {
    this.levelList.textContent = '';
    for (const it of items) {
      if (it.kind === 'heading') {
        const h = document.createElement('div');
        h.className = 'levelHead';
        h.textContent = it.name ?? '';
        this.levelList.appendChild(h);
        continue;
      }
      const btn = document.createElement('button');
      btn.className = 'levelItem';
      btn.type = 'button';
      btn.innerHTML = `<span class="lv-no">${it.no ?? ''}</span>`
        + `<span class="lv-body"><span class="lv-name">${it.name ?? ''}</span><span class="lv-sub">${it.sub ?? ''}</span></span>`
        + `<span class="lv-tag">${it.tag ?? ''}</span>`;
      btn.addEventListener('click', () => onPick(it.key ?? ''));
      this.levelList.appendChild(btn);
    }
  }

  showPause(v: boolean): void {
    this.pauseScreen.classList.toggle('hidden', !v);
    // 暂停层是半透明的：战斗 HUD 留着就会跟"暂停/继续/设置"叠成一团
    this.setVisible(!v);
  }

  showLockHint(v: boolean): void {
    this.lockHint.classList.toggle('hidden', !v);
  }

  /** 终端输入：返回用户输入的名字（null = 拒绝输入） */
  askName(note: string): Promise<string | null> {
    this.terminalScreen.classList.remove('hidden');
    this.termNote.textContent = note;
    this.nameInput.value = '';
    this.nameInput.focus();
    return new Promise((resolve) => {
      const done = (v: string | null): void => {
        this.nameInput.removeEventListener('keydown', onKey);
        this.terminalScreen.classList.add('hidden');
        resolve(v);
      };
      const onKey = (e: KeyboardEvent): void => {
        e.stopPropagation();
        if (e.code === 'Enter') {
          const v = this.nameInput.value.trim();
          done(v.length ? v : null);
        } else if (e.code === 'Escape') {
          done(null);
        }
      };
      this.nameInput.addEventListener('keydown', onKey);
    });
  }

  showEnding(eyebrow: string, title: string, body: string, stats: EndStats | null): void {
    el('endEyebrow').textContent = eyebrow;
    el('endTitle').textContent = title;
    el('endBody').textContent = body;
    const box = el('endStats');
    if (stats) {
      box.innerHTML = [
        `得分 ${stats.score}`,
        `击杀 ${stats.kills} · 最高连击 ${stats.maxCombo}`,
        `命中率 ${stats.accuracy.toFixed(1)}% · 死亡 ${stats.deaths}`,
        `用时 ${stats.time}`,
        ...(stats.rhythmMs !== undefined ? [`节奏精度 ±${stats.rhythmMs.toFixed(0)} ms`] : []),
      ].map((s) => `<div>${s}</div>`).join('');
    } else {
      box.innerHTML = '';
    }
    this.endScreen.classList.remove('hidden');
  }

  hideEnding(): void {
    this.endScreen.classList.add('hidden');
  }
}
