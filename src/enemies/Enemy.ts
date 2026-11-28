/**
 * 敌人基类（开发清单 P3）
 * 数据驱动：形态/瞄准方式/血条规则来自 ENEMY_TABLE，子类只实现「怎么动、怎么被击破」。
 */
import * as THREE from 'three';
import type { GameCtx } from '../core/GameCtx';
import type { EnemyDef, JudgeTier } from '../core/Types';

/** 生成一个画布贴图精灵（用于血条 / 数字 / 提示），避免依赖外部 UI 资源 */
export class TextSprite {
  readonly sprite: THREE.Sprite;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;

  constructor(width = 256, height = 96, worldWidth = 1.6, worldHeight = 0.6) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    const c = this.canvas.getContext('2d');
    if (!c) throw new Error('canvas 2d context unavailable');
    this.ctx = c;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, depthTest: false });
    this.sprite = new THREE.Sprite(mat);
    this.sprite.raycast = () => undefined; // 装饰性文字/血条不挡子弹
    this.sprite.scale.set(worldWidth, worldHeight, 1);
    this.sprite.renderOrder = 12;
  }

  flush(): void {
    this.tex.needsUpdate = true;
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  dispose(): void {
    this.tex.dispose();
    (this.sprite.material as THREE.SpriteMaterial).dispose();
  }
}

export abstract class Enemy {
  readonly def: EnemyDef;
  readonly group = new THREE.Group();
  body: THREE.Mesh;
  hp: number;
  alive = true;
  protected age = 0;
  protected flash = 0;
  protected windupT = 0;
  /** 下一次可用天基光线的时间（ctx 秒）；初始 0 = 第一发无冷却 */
  nextStrikeAt = 0;
  protected spawnTime = 0;
  private hpBar: TextSprite | null = null;
  private halo: THREE.Sprite;
  private haloMat: THREE.SpriteMaterial;
  private judgeRing: THREE.Sprite;
  private judgeRingMat: THREE.SpriteMaterial;
  private useJudgeRing: boolean;
  private ringFlash = 0;
  protected baseEmissive: number;

  // ---------- 节拍驱动（全部从音频时钟派生，禁止用 now/dt 做律动） ----------
  /** 当前拍（浮点，来自 clock.beat） */
  protected beat = 0;
  /** 拍内相位 0~1 */
  protected phase = 0;
  /** 小节相位 0~1（4/4） */
  protected barPhase = 0;
  /** 每拍衰减脉冲：整拍 =1，拍尾 →0 */
  protected pulse = 0;
  /** 每小节衰减脉冲：小节头 =1 */
  protected barPulse = 0;
  /** 本帧是否跨过整拍（一次性事件的触发条件） */
  protected beatFired = false;
  /** 子类给自己的缩放系数，基类在 animate 之后统一乘上去 */
  protected scaleK = 1;
  /** 需要在 dispose 时额外清理的资源 */
  protected extras: Array<() => void> = [];
  private beatIndex = -1;

  constructor(def: EnemyDef, pos: THREE.Vector3) {
    this.def = def;
    this.hp = def.maxHp;
    this.group.position.copy(pos);

    const geo = this.buildGeometry(def);
    const solidGlow = def.id === 'E1';
    const mat = new THREE.MeshStandardMaterial({
      color: solidGlow ? 0xd8dde6 : def.color,
      emissive: solidGlow ? 0xaebfd6 : def.color,
      emissiveIntensity: solidGlow ? 1.15 : 1.0,
      transparent: true,
      opacity: 0.82,
      roughness: 0.35,
      metalness: 0.15,
      flatShading: true,
    });
    this.body = new THREE.Mesh(geo, mat);
    this.body.userData.enemy = this;
    this.group.add(this.body);

    // 硬边描边（低多边形风格）
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 25),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: solidGlow ? 0.95 : 0.5 }),
    );
    this.body.add(edges);

    this.haloMat = new THREE.SpriteMaterial({
      map: haloTexture(),
      color: def.color,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.halo = new THREE.Sprite(this.haloMat);
    this.halo.raycast = () => undefined;
    const s = Math.max(2.2, def.hitRadius * 4.2);
    this.halo.scale.set(s, s, 1);
    this.group.add(this.halo);

    // 判定参考环：每拍从大收到小，收到最小的那一刻就是拍点
    // E2/E3 自带更贴合的节拍环，这里只给 E1/E4 加通用判定环，避免双环
    this.useJudgeRing = def.id === 'E1' || def.form === 'ChainSpheres';
    this.judgeRingMat = new THREE.SpriteMaterial({
      map: ringTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    this.judgeRing = new THREE.Sprite(this.judgeRingMat);
    this.judgeRing.raycast = () => undefined;
    this.judgeRing.renderOrder = 11;
    this.judgeRing.visible = this.useJudgeRing;
    this.group.add(this.judgeRing);

    this.baseEmissive = solidGlow ? 1.15 : 1.0;
    this.spawnTime = 0.001;
    this.group.scale.setScalar(0.001);
  }

  protected buildGeometry(def: EnemyDef): THREE.BufferGeometry {
    // 全部敌人都是圆球：判定半径 = 视觉半径，玩家看得多宽就能打多宽
    return new THREE.IcosahedronGeometry(def.hitRadius, def.id === 'E1' ? 2 : 1);
  }

  get position(): THREE.Vector3 {
    return this.group.position;
  }

  /** 判定中心 */
  get center(): THREE.Vector3 {
    return this.group.position;
  }

  hitTargets(): THREE.Object3D[] {
    return [this.body];
  }

  /** 血条（Bar / WindowBar 才显示） */
  protected showHpBar(label = ''): void {
    if (this.hpBar) return;
    this.hpBar = new TextSprite(384, 96, 2.2, 0.55);
    this.hpBar.sprite.position.set(0, this.def.hitRadius + 1.15, 0);
    this.group.add(this.hpBar.sprite);
    this.updateHpBar(label);
  }

  protected updateHpBar(label = ''): void {
    if (!this.hpBar) return;
    const w = this.hpBar.canvas.width;
    const h = this.hpBar.canvas.height;
    const c = this.hpBar.ctx;
    c.clearRect(0, 0, w, h);
    const ratio = THREE.MathUtils.clamp(this.hp / Math.max(1, this.def.maxHp), 0, 1);
    c.fillStyle = 'rgba(10,10,14,0.85)';
    c.fillRect(4, 46, w - 8, 18);
    c.fillStyle = '#ffffff';
    c.fillRect(6, 48, (w - 12) * ratio, 14);
    c.font = 'bold 30px ui-monospace, monospace';
    c.fillStyle = 'rgba(255,255,255,0.9)';
    c.textAlign = 'center';
    c.fillText(label || this.def.name, w / 2, 36);
    this.hpBar.flush();
  }

  update(dt: number, now: number, ctx: GameCtx): void {
    if (!this.alive) return;
    this.age += dt;
    this.flash = Math.max(0, this.flash - dt * 3.5);
    this.windupT = Math.max(0, this.windupT - dt);

    // 节拍状态：所有律动都从这里取，动画不再依赖自由流逝的 now
    const beat = ctx.clock.beat;
    const idx = Math.floor(beat);
    this.beat = beat;
    this.phase = beat - idx;
    this.barPhase = (((beat % 4) + 4) % 4) / 4;
    this.pulse = Math.pow(1 - this.phase, 2.6);
    this.barPulse = Math.pow(1 - this.barPhase, 3.2);
    this.beatFired = idx !== this.beatIndex;
    this.beatIndex = idx;

    const mat = this.body.material as THREE.MeshStandardMaterial;
    mat.emissiveIntensity = this.baseEmissive + this.flash * 3.5;
    // 光晕按拍呼吸：弱拍轻、小节头重
    this.haloMat.opacity = 0.22 + 0.16 * this.pulse + 0.2 * this.barPulse + this.flash * 0.55;

    this.animate(dt, now, ctx);
    this.applyScale();
    this.updateJudgeRing(dt);
  }

  /** 拍内起落：整拍落底、拍中最高（用来看出"它在踩着拍跳"） */
  protected bob(amp: number): number {
    return Math.sin(this.phase * Math.PI) * amp;
  }

  /** 出生弹出（带过冲）＋ 蓄力鼓胀 ＋ 节拍脉冲 ＋ 子类系数，统一在这里合成 */
  private applyScale(): void {
    const s = Math.min(1, this.age / 0.28);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    const grow = Math.max(0.02, 1 + c3 * Math.pow(s - 1, 3) + c1 * Math.pow(s - 1, 2));
    const windup = 1 + 0.22 * (this.windupT / 0.3);
    const pop = 1 + 0.08 * this.pulse + 0.07 * this.barPulse;
    this.group.scale.setScalar(grow * windup * pop * this.scaleK);
  }

  /** 收缩呼吸环：相位 0 最大、相位 1（拍点）最小；收到最小 = 该开枪了 */
  private updateJudgeRing(dt: number): void {
    if (!this.useJudgeRing) return;
    const k = 1.95 - 1.05 * Math.pow(this.phase, 0.8);
    const size = this.def.hitRadius * 3.2 * k;
    this.judgeRing.scale.set(size, size, 1);
    this.ringFlash = Math.max(0, this.ringFlash - dt * 3.5);
    this.judgeRingMat.opacity = Math.min(1, 0.3 + 0.55 * this.phase + this.ringFlash);
    const tint = this.phase > 0.86 || this.ringFlash > 0.3 ? 0xffffff : this.def.color;
    this.judgeRingMat.color.setHex(tint);
  }

  /** 命中时让判定环闪一下（Perfect 最明显） */
  pulseRing(intensity = 1): void {
    this.ringFlash = Math.min(1.2, this.ringFlash + intensity);
  }

  protected abstract animate(dt: number, now: number, ctx: GameCtx): void;

  /**
   * 被射线命中。返回 true 表示这次命中「有效」（扣血/推进），false 表示机制上无效（如 E2 移动期）。
   * @param tier 判定档位（已按距离算好）
   * @param damage 已算好的最终伤害（武器基础 × 判定倍率 × 连击倍率）
   */
  abstract onHit(point: THREE.Vector3, tier: JudgeTier, ctx: GameCtx, damage: number): boolean;

  /** 通用攻击：从自身指向玩家，先预判线后激光 */
  attack(ctx: GameCtx, now: number): void {
    if (!this.alive) return;
    const from = this.center.clone();
    const dir = ctx.player.eyePosition.clone().sub(from).normalize();
    ctx.lasers.spawn(from, dir, {
      warn: ctx.warnTime,
      fire: 0.22,
      damage: ctx.beamDamage,
      color: this.def.color,
    }, now);
    ctx.sfx.warn();
    this.onAttackWindup();
  }

  protected onAttackWindup(): void {
    this.flash = Math.max(this.flash, 0.35);
  }

  /** 蓄力表现：播放一次鼓胀动画（激光发射前给玩家的额外读拍线索） */
  windup(duration = 0.3): void {
    this.windupT = duration;
    this.flash = Math.max(this.flash, 0.25);
  }

  hurt(amount: number): void {
    this.hp = Math.max(0, this.hp - amount);
    this.flash = 1;
    this.pulseRing(0.9);
    if (this.def.hpType === 'Bar') this.updateHpBar();
  }

  die(ctx: GameCtx): void {
    if (!this.alive) return;
    this.alive = false;
    ctx.sfx.kill();
    ctx.onEnemyKilled(this);
    this.dispose();
  }

  dispose(): void {
    this.group.parent?.remove(this.group);
    for (const fn of this.extras) {
      try { fn(); } catch { /* 清理失败不影响主流程 */ }
    }
    this.extras.length = 0;
    this.body.geometry.dispose();
    (this.body.material as THREE.Material).dispose();
    this.body.children.forEach((ch) => {
      const m = ch as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) (m.material as THREE.Material).dispose();
    });
    this.haloMat.dispose();
    this.judgeRingMat.dispose();
    this.hpBar?.dispose();
  }
}

let haloTex: THREE.Texture | null = null;
export function haloTexture(): THREE.Texture {
  if (haloTex) return haloTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.75)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.25)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  haloTex = new THREE.CanvasTexture(c);
  return haloTex;
}

let ringTex: THREE.Texture | null = null;
/** 圆环贴图：给「节拍环」用（Sprite 永远面向摄像机，不需要算朝向） */
export function ringTexture(): THREE.Texture {
  if (ringTex) return ringTex;
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2 - 10;
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 18;
  g.beginPath();
  g.arc(size / 2, size / 2, r, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,1)';
  g.lineWidth = 8;
  g.beginPath();
  g.arc(size / 2, size / 2, r, 0, Math.PI * 2);
  g.stroke();
  ringTex = new THREE.CanvasTexture(c);
  return ringTex;
}

/** 建一个节拍环 Sprite（加色混合，不写深度）。
 *  环色统一向白色提亮：否则蓝环叠在蓝球上根本看不见。 */
export function makeRingSprite(color: number): { sprite: THREE.Sprite; mat: THREE.SpriteMaterial } {
  const tint = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.62);
  const mat = new THREE.SpriteMaterial({
    map: ringTexture(),
    color: tint,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 11;
  return { sprite, mat };
}
