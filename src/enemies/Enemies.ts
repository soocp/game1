/**
 * 四种敌人（敌人机制设计 §2）
 * E1 Block   —— Single + Bar         定位单发，血条累计
 * E2 RedSphere —— TrackAndStop + WindowBar  移动→静止窗口内一击破
 * E3 BlueSphere —— RapidClick + Count      连点数字归零
 * E4 ChainSpheres —— Chain + Segmented     顺序沿连线击破
 *
 * 【节拍表现原则】本文件所有律动都读基类算好的 beat / phase / pulse，
 * 不允许再用 now 做 sin 漂浮——那样看起来"在动"，但听不出是踩着拍。
 *   整拍 = 落底 / 高亮 / 换位，拍中 = 抬起 / 收缩 / 淡出。
 */
import * as THREE from 'three';
import { Enemy, TextSprite, makeRingSprite } from './Enemy';
import type { GameCtx } from '../core/GameCtx';
import { ENEMY_TABLE, JUDGE_MULTIPLIER, type EnemyDef, type EnemyId, type JudgeTier } from '../core/Types';

const WEAPON_BASE = 60;

export class E1Block extends Enemy {
  private origin: THREE.Vector3;
  private spin: number;

  constructor(def: EnemyDef, pos: THREE.Vector3, seed = 0) {
    super(def, pos);
    this.origin = pos.clone();
    this.spin = (seed % 3) * 0.18;
    // 教学怪：一枪就该碎，不放血条
  }

  protected animate(dt: number, _now: number, _ctx: GameCtx): void {
    void dt; void _now; void _ctx;
    // 竖直：整拍落到最低点，拍中被顶起 —— 玩家一眼看出它在踩拍
    this.group.position.y = this.origin.y + this.bob(0.26);

    // 自转：每拍"啪"地翻 45°（90° 对立方体是自映射、看不出来），翻完停住
    const step = Math.PI / 4;
    const base = Math.floor(this.beat) * step;
    const k = Math.min(1, this.phase / 0.2);
    const snap = 1 - Math.pow(1 - k, 3);
    this.body.rotation.y = base + step * snap + this.spin;

    // 点头：小节头压得更狠，弱拍几乎不动 —— 4/4 的强弱拍分层
    const accent = this.barPhase < 0.25 ? 1 : 0.35;
    this.body.rotation.x = 0.16 * Math.sin(this.phase * Math.PI * 2) * accent;

    this.scaleK = 1 + 0.04 * this.pulse;
  }

  onHit(_point: THREE.Vector3, tier: JudgeTier, ctx: GameCtx, damage: number): boolean {
    if (tier === 'Miss') return false;
    // 方块一枪碎（demo 手感优先）：任何有效命中都直接击破
    this.hurt(Math.max(damage, this.hp));
    this.die(ctx);
    return true;
  }
}

export class E2RedSphere extends Enemy {
  private origin: THREE.Vector3;
  private label: TextSprite;
  private lastLabel = '';
  private ring: THREE.Sprite;
  private ringMat: THREE.SpriteMaterial;
  private inWindow = false;
  private windowHits = 0;

  /** 随机游走的目标点（不是固定轨迹） */
  private target = new THREE.Vector3();
  private wanderSeed = 0;

  constructor(def: EnemyDef, pos: THREE.Vector3, seed = 0) {
    super(def, pos);
    this.origin = pos.clone();
    this.wanderSeed = seed * 977 + 13;
    this.target.copy(pos);
    this.pickTarget();

    const ring = makeRingSprite(def.color);
    ring.sprite.raycast = () => undefined;
    this.ring = ring.sprite;
    this.ringMat = ring.mat;
    this.group.add(this.ring);
    this.extras.push(() => this.ringMat.dispose());

    this.label = new TextSprite(448, 128, 2.8, 0.8);
    this.label.sprite.position.set(0, def.hitRadius + 1.1, 0);
    this.group.add(this.label.sprite);
    this.extras.push(() => this.label.dispose());
    this.drawLabel('等 2 拍');
    this.lastLabel = '等 2 拍';
  }

  private drawLabel(text: string): void {
    const c = this.label.ctx;
    const w = this.label.canvas.width;
    const h = this.label.canvas.height;
    c.clearRect(0, 0, w, h);
    c.font = 'bold 58px ui-monospace, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = this.inWindow ? 'rgba(255,255,255,0.98)' : 'rgba(255,110,140,0.9)';
    c.fillText(text, w / 2, h / 2);
    this.label.flush();
  }

  /** 在初始位置附近随机取一个新点（不出战斗区，也不贴墙） */
  private pickTarget(): void {
    this.wanderSeed = (this.wanderSeed * 1103515245 + 12345) & 0x7fffffff;
    const rnd = (): number => {
      this.wanderSeed = (this.wanderSeed * 1103515245 + 12345) & 0x7fffffff;
      return this.wanderSeed / 0x7fffffff;
    };
    const angle = rnd() * Math.PI * 2;
    const radius = 1.6 + rnd() * 3.4;
    this.target.set(
      THREE.MathUtils.clamp(this.origin.x + Math.cos(angle) * radius, -7, 7),
      this.origin.y + (rnd() - 0.5) * 1.4,
      THREE.MathUtils.clamp(this.origin.z + Math.sin(angle) * radius * 0.7 + 1.0, this.origin.z - 2.5, this.origin.z + 2.5),
    );
  }

  protected animate(dt: number, _now: number, ctx: GameCtx): void {
    void _now;
    // 4 拍一循环，整体锚在整拍：前 2 拍随机游走，后 2 拍静止（静止才可击碎）
    const cycle = ((ctx.clock.beat % 4) + 4) % 4;
    const wasInWindow = this.inWindow;
    this.inWindow = cycle >= 2;

    if (!this.inWindow) {
      // 随机游走：每拍换一个目标点，方向不重复，玩家没法背路线
      if (this.beatFired || this.group.position.distanceTo(this.target) < 0.45) {
        this.target.copy(this.group.position);
        this.pickTarget();
      }
      const dir = this.target.clone().sub(this.group.position);
      const dist = dir.length();
      if (dist > 1e-4) {
        const speed = 4.6; // 米/秒
        const step = Math.min(dist, speed * dt);
        this.group.position.addScaledVector(dir.normalize(), step);
      }
      this.group.position.y = Math.max(this.origin.y - 1.2, this.group.position.y);
    } else {
      // 静止期：钉住不动，靠"停住"本身给出打击时机
      this.group.position.y += (this.origin.y + this.bob(0.1) - this.group.position.y) * Math.min(1, dt * 10);
    }

    this.scaleK = this.inWindow ? 1.02 : 0.9;
    this.baseEmissive = this.inWindow ? 2.6 : 1.05;

    // 节拍环 = 读谱器：移动期收缩代表"还有几拍"，窗口期逐拍脉动代表"就打现在"
    if (this.inWindow) {
      const k = 1 - (cycle - 2) / 2;
      this.ring.scale.setScalar(this.def.hitRadius * (2.2 + 1.2 * k));
      this.ringMat.opacity = 0.55 + 0.4 * this.pulse;
    } else {
      const remain = 2 - cycle;
      this.ring.scale.setScalar(this.def.hitRadius * (3.0 + 1.6 * (remain / 2)));
      this.ringMat.opacity = 0.24 + 0.3 * (1 - remain / 2);
    }

    // 窗口开启的那一拍：一次强脉冲＋一声轻提示音，把"可以打了"钉在拍上
    if (!wasInWindow && this.inWindow) {
      this.flash = 1;
      ctx.sfx.tone(880, 0.07, 0.16, 'triangle');
    }

    const label = this.inWindow ? '击碎！' : `等 ${Math.max(1, Math.ceil(2 - cycle))} 拍`;
    if (label !== this.lastLabel) {
      this.lastLabel = label;
      this.drawLabel(label);
      if (this.inWindow) this.windowHits = 0;
    }
  }

  onHit(point: THREE.Vector3, tier: JudgeTier, ctx: GameCtx, damage: number): boolean {
    void point;
    if (tier === 'Miss') return false;
    if (!this.inWindow) {
      // 移动期命中无效：不扣血，给「太早了」的负反馈
      ctx.hud.showJudge('Miss');
      return false;
    }
    this.windowHits++;
    this.hurt(damage);
    // WindowBar：窗口内命中即击碎（N=1 教学档）
    this.die(ctx);
    return true;
  }
}

export class E3BlueSphere extends Enemy {
  private origin: THREE.Vector3;
  private value: number;
  private numSprite: TextSprite;
  private hint: TextSprite;
  private ring: THREE.Sprite;
  private ringMat: THREE.SpriteMaterial;
  private hintText = '';
  private hintUntilBeat = -1;

  constructor(def: EnemyDef, pos: THREE.Vector3, seed = 0) {
    super(def, pos);
    this.origin = pos.clone();
    this.value = def.clickCount;

    const ring = makeRingSprite(def.color);
    ring.sprite.raycast = () => undefined;
    this.ring = ring.sprite;
    this.ringMat = ring.mat;
    this.group.add(this.ring);
    this.extras.push(() => this.ringMat.dispose());

    this.numSprite = new TextSprite(256, 256, 1.9, 1.9);
    this.numSprite.sprite.position.set(0, 0.05, 0);
    this.group.add(this.numSprite.sprite);
    this.extras.push(() => this.numSprite.dispose());

    this.hint = new TextSprite(560, 128, 3.4, 0.8);
    this.hint.sprite.position.set(0, def.hitRadius + 1.05, 0);
    this.group.add(this.hint.sprite);
    this.extras.push(() => this.hint.dispose());

    this.drawNumber();
    this.drawHint('等环合拢再点');
    void seed;
  }

  private drawNumber(): void {
    const c = this.numSprite.ctx;
    const w = this.numSprite.canvas.width;
    const h = this.numSprite.canvas.height;
    c.clearRect(0, 0, w, h);
    c.font = 'bold 170px ui-monospace, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(255,255,255,0.96)';
    c.fillText(String(this.value), w / 2, h / 2);
    this.numSprite.flush();
  }

  private drawHint(text: string): void {
    if (text === this.hintText) return;
    this.hintText = text;
    const c = this.hint.ctx;
    const w = this.hint.canvas.width;
    const h = this.hint.canvas.height;
    c.clearRect(0, 0, w, h);
    c.font = 'bold 52px ui-monospace, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(140,210,255,0.92)';
    c.fillText(text, w / 2, h / 2);
    this.hint.flush();
  }

  protected animate(_dt: number, _now: number, _ctx: GameCtx): void {
    void _dt; void _now; void _ctx;
    this.group.position.y = this.origin.y + this.bob(0.16);

    // 节拍环：每拍从外圈收紧到球体边缘并变亮，合拢的那一瞬就是可点的拍点
    const size = this.def.hitRadius * (3.3 - 1.2 * this.phase);
    this.ring.scale.setScalar(size);
    this.ringMat.opacity = 0.22 + 0.62 * this.phase;

    // 数字随拍轻轻跳一下，和小节头对齐时最亮
    this.numSprite.sprite.position.y = 0.05 + this.bob(0.07);
    this.baseEmissive = 1.0 + 0.7 * this.pulse;

    if (this.hintUntilBeat >= 0 && this.beat > this.hintUntilBeat) {
      this.hintUntilBeat = -1;
      this.drawHint('等环合拢再点');
    }
  }

  /** 当前剩余点数 */
  get points(): number {
    return this.value;
  }

  /**
   * 发一颗小球：自己减 1（"发射一个粉小球，同时自己减 1"）。
   * 减到 0 会自己碎掉。
   */
  spendPoint(ctx: GameCtx): boolean {
    if (!this.alive) return false;
    this.value = Math.max(0, this.value - 1);
    this.flash = 1;
    this.drawNumber();
    if (this.value <= 0) {
      this.die(ctx);
      return false;
    }
    return true;
  }

  /** 踩在拍点上的点击（视觉环合拢附近）额外 -1 */
  onHit(_point: THREE.Vector3, tier: JudgeTier, ctx: GameCtx, _damage: number): boolean {
    void _damage;
    if (tier === 'Miss') return false;
    // 复用开枪那套时间判定（清单 G4）：只有时间档 Perfect 才算踩拍
    const onBeat = ctx.lastJudge?.tier === 'Perfect';
    const dec = onBeat ? 2 : 1;
    this.value = Math.max(0, this.value - dec);
    this.flash = 1;
    this.drawNumber();
    this.hintUntilBeat = ctx.clock.beat + 1;
    this.drawHint(onBeat ? 'PERFECT BEAT' : '错过拍点 · 只算 1');
    if (this.value <= 0) this.die(ctx);
    return true;
  }
}

interface ChainNode {
  mesh: THREE.Mesh;
  center: THREE.Vector3;
  ring: THREE.Mesh;
}

export class E4ChainSpheres extends Enemy {
  private origin: THREE.Vector3;
  private nodes: ChainNode[] = [];
  private activeIndex = 0;
  private lineMats: THREE.LineBasicMaterial[] = [];
  private basePath: THREE.Vector3[];
  private flow: THREE.Sprite;
  private flowMat: THREE.SpriteMaterial;
  /** 链超时改成"第几拍"，用拍计时而不是 dt 累加 */
  private chainDeadlineBeat = 0;

  constructor(def: EnemyDef, pos: THREE.Vector3, seed = 0) {
    super(def, pos);
    this.origin = pos.clone();
    const n = def.chainLength;
    this.basePath = [];
    const r = def.hitRadius;
    for (let i = 0; i < n; i++) {
      const t = i / Math.max(1, n - 1);
      // 横向弧线并朝玩家方向微微前探，避免和门/墙重叠
      const p = new THREE.Vector3(
        (t - 0.5) * 5.4 + (seed % 2 ? 0.4 : -0.4),
        Math.sin(t * Math.PI) * 0.9,
        Math.sin(t * Math.PI * 1.4) * 0.9 + 1.1,
      );
      this.basePath.push(p);
    }
    // 首球就是 body（保持 Raycaster 兼容），其余球单独挂
    this.body.position.copy(this.basePath[0]);
    this.body.userData.chainIndex = 0;
    this.body.scale.setScalar(1.15);

    for (let i = 1; i < n; i++) {
      const geo = new THREE.IcosahedronGeometry(r, 1);
      const mat = new THREE.MeshStandardMaterial({
        color: def.color,
        emissive: def.color,
        emissiveIntensity: 1.0,
        transparent: true,
        opacity: 0.5,
        roughness: 0.4,
        flatShading: true,
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(this.basePath[i]);
      m.userData.enemy = this;
      m.userData.chainIndex = i;
      this.group.add(m);
    }

    // 连线（轨迹可视化）
    for (let i = 0; i < n - 1; i++) {
      const g = new THREE.BufferGeometry().setFromPoints([this.basePath[i], this.basePath[i + 1]]);
      const mat = new THREE.LineBasicMaterial({ color: def.color, transparent: true, opacity: 0.22 });
      this.lineMats.push(mat);
      const line = new THREE.Line(g, mat);
      this.group.add(line);
    }

    this.nodes.push({ mesh: this.body, center: new THREE.Vector3(), ring: this.makeRing(0) });
    this.group.children.forEach((ch) => {
      if ((ch as THREE.Mesh).isMesh && ch !== this.body && ch.userData.chainIndex !== undefined) {
        const idx = ch.userData.chainIndex as number;
        this.nodes.push({ mesh: ch as THREE.Mesh, center: new THREE.Vector3(), ring: this.makeRing(idx) });
      }
    });

    // 沿链流动的节拍光点：告诉玩家"下一拍该打这个"
    const flow = makeRingSprite(0xffffff);
    this.flow = flow.sprite;
    this.flowMat = flow.mat;
    this.flow.scale.setScalar(r * 1.1);
    this.flow.visible = false;
    this.group.add(this.flow);
    this.extras.push(() => this.flowMat.dispose());

    this.refreshRings();
    this.showHpBar(`E4 链 0/${n}`);
  }

  private makeRing(idx: number): THREE.Mesh {
    const geo = new THREE.RingGeometry(this.def.hitRadius * 1.35, this.def.hitRadius * 1.5, 24);
    const mat = new THREE.MeshBasicMaterial({
      color: this.def.color,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.name = `ring-${idx}`;
    this.group.add(ring);
    return ring;
  }

  hitTargets(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [this.body];
    for (const ch of this.group.children) {
      if ((ch as THREE.Mesh).isMesh && ch.userData.chainIndex !== undefined && ch !== this.body) out.push(ch);
    }
    return out;
  }

  private refreshRings(): void {
    this.nodes.forEach((n, i) => {
      const m = n.ring.material as THREE.MeshBasicMaterial;
      m.opacity = i === this.activeIndex ? 0.9 : 0;
      const mat = n.mesh.material as THREE.MeshStandardMaterial;
      const done = i < this.activeIndex;
      const emissive = i === this.activeIndex ? 2.4 : done ? 0.15 : 0.8;
      mat.opacity = done ? 0.08 : i === this.activeIndex ? 0.95 : 0.42;
      // 0 号球是 body，它的自发光由基类每帧统一写入，这里只改"基准值"
      if (i === 0) this.baseEmissive = emissive;
      else mat.emissiveIntensity = emissive;
      n.mesh.scale.setScalar(i === this.activeIndex ? 1.15 : 0.9);
    });
    this.lineMats.forEach((m, i) => {
      m.opacity = i < this.activeIndex ? 0.08 : 0.3;
    });
    this.updateHpBar(`E4 链 ${this.activeIndex}/${this.nodes.length}`);
  }

  /** 链窗口（秒）换算成拍，保证超时判定也落在拍上 */
  private beatsFor(ctx: GameCtx): number {
    const spb = (ctx.clock as unknown as { secondsPerBeat?: number }).secondsPerBeat;
    const spbSafe = spb && spb > 0 ? spb : 0.5; // 兜底 120BPM
    return Math.max(2, Math.round(this.def.chainWindow / spbSafe));
  }

  protected animate(_dt: number, _now: number, ctx: GameCtx): void {
    void _dt; void _now;
    this.group.position.y = this.origin.y + this.bob(0.2);
    // 左右摆：每小节摆一个来回，避免"随时都在乱转"的失拍感
    this.group.rotation.y = Math.sin(this.barPhase * Math.PI * 2) * 0.1;

    for (const n of this.nodes) n.ring.position.copy(n.mesh.position);

    // 当前可打的球：环按拍脉动
    const cur = this.nodes[this.activeIndex];
    if (cur) {
      const m = cur.ring.material as THREE.MeshBasicMaterial;
      m.opacity = 0.5 + 0.45 * this.pulse;
      const s = 1 + 0.12 * this.pulse;
      cur.ring.scale.setScalar(s);
      const meshMat = cur.mesh.material as THREE.MeshStandardMaterial;
      if (this.activeIndex !== 0) meshMat.emissiveIntensity = 1.8 + 1.0 * this.pulse;
      else this.baseEmissive = 1.8 + 1.0 * this.pulse;
    }

    // 流动光点：一拍从当前球走到下一个球（这就是"节拍流"）
    const next = this.nodes[this.activeIndex + 1];
    if (next && this.activeIndex >= 0) {
      const a = cur.mesh.position;
      const b = next.mesh.position;
      this.flow.visible = true;
      this.flow.position.set(
        a.x + (b.x - a.x) * this.phase,
        a.y + (b.y - a.y) * this.phase,
        a.z + (b.z - a.z) * this.phase,
      );
      this.flowMat.opacity = 0.35 + 0.5 * (1 - this.phase);
    } else {
      this.flow.visible = false;
    }

    // 超时用拍判定：到点就回退，回退时刻也落在整拍上
    if (this.activeIndex > 0 && ctx.clock.beat >= this.chainDeadlineBeat) {
      this.activeIndex = 0;
      this.refreshRings();
    }
  }

  onHit(point: THREE.Vector3, tier: JudgeTier, ctx: GameCtx, _damage: number): boolean {
    void _damage;
    if (tier === 'Miss') return false;
    // 找到命中的是第几个球（用世界坐标，考虑 group 的位移/旋转/缩放）
    let best = 0;
    let bestD = Infinity;
    const tmp = new THREE.Vector3();
    this.nodes.forEach((n, i) => {
      n.mesh.getWorldPosition(tmp);
      const d = tmp.distanceTo(point);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best !== this.activeIndex) {
      ctx.hud.showJudge('Miss');
      ctx.hud.toast('顺序错了：必须先打标号 1');
      return false;
    }
    this.activeIndex++;
    this.flash = 1;
    this.chainDeadlineBeat = ctx.clock.beat + this.beatsFor(ctx);
    if (this.activeIndex >= this.nodes.length) {
      this.die(ctx);
    } else {
      this.refreshRings();
    }
    return true;
  }
}

export function createEnemy(id: EnemyId, pos: THREE.Vector3, seed = 0): Enemy {
  const def = ENEMY_TABLE[id];
  switch (id) {
    case 'E1':
      return new E1Block(def, pos, seed);
    case 'E2':
      return new E2RedSphere(def, pos, seed);
    case 'E3':
      return new E3BlueSphere(def, pos, seed);
    case 'E4':
      return new E4ChainSpheres(def, pos, seed);
  }
}

export { WEAPON_BASE, JUDGE_MULTIPLIER };
