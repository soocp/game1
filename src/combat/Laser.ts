/**
 * 激光（战斗系统设计 §3）
 * 流程：预判线（T_warn，可视化瞄准提示）→ 沿预判线发射激光 → 玩家进入路径扣血。
 * 计时全部用音频时钟 songTime（秒），不用 DeltaTime。
 */
import * as THREE from 'three';

const BEAM_LENGTH = 70;

export interface LaserOpts {
  warn: number;
  fire: number;
  damage: number;
  color: number;
  /** 预警线长度（默认贯穿整条弹道）。传玩家距离-1.1 可让线停在身前，不横穿屏幕 */
  warnLength?: number;
  /** 弹道有效长度：被掩体挡住时由调用方传"到掩体表面"的距离 */
  length?: number;
}

interface Laser {
  from: THREE.Vector3;
  to: THREE.Vector3;
  warnLine: THREE.Mesh;
  beam: THREE.Mesh;
  startAt: number;
  fireAt: number;
  endAt: number;
  damage: number;
  hit: boolean;
  grazed: boolean;
  fired: boolean;
}

export class LaserManager {
  private scene: THREE.Scene;
  private lasers: Laser[] = [];
  private geo: THREE.CylinderGeometry;
  // 每帧都要算的弹道距离：复用临时向量，别每条激光都 new 三个
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    // 默认圆柱沿 Y 轴，通过 quaternion 对齐到任意方向
    this.geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  }

  get count(): number {
    return this.lasers.length;
  }

  spawn(from: THREE.Vector3, dir: THREE.Vector3, opts: LaserOpts, now: number): void {
    const dirN = dir.clone().normalize();
    const len = Math.max(0.4, Math.min(BEAM_LENGTH, opts.length ?? BEAM_LENGTH));
    const to = from.clone().add(dirN.clone().multiplyScalar(len));
    const warnTo = from.clone().add(dirN.clone().multiplyScalar(Math.min(opts.warnLength ?? len, len)));

    const warnMat = new THREE.MeshBasicMaterial({
      color: opts.color,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const warnLine = this.makeSegment(from, warnTo, warnMat, 0.032);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beam = this.makeSegment(from, to, beamMat, 0.1);
    beam.visible = false;

    this.scene.add(warnLine);
    this.scene.add(beam);

    this.lasers.push({
      from: from.clone(),
      to,
      warnLine,
      beam,
      startAt: now,
      fireAt: now + opts.warn,
      endAt: now + opts.warn + opts.fire,
      damage: opts.damage,
      hit: false,
      grazed: false,
      fired: false,
    });
  }

  private makeSegment(a: THREE.Vector3, b: THREE.Vector3, mat: THREE.Material, radius: number): THREE.Mesh {
    const m = new THREE.Mesh(this.geo, mat);
    const dir = b.clone().sub(a);
    const len = dir.length();
    m.position.copy(a).add(dir.clone().multiplyScalar(0.5));
    m.scale.set(radius, len, radius);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    m.renderOrder = 20;
    return m;
  }

  /**
   * @param torso 玩家躯干中心（用于命中判定）
   */
  update(
    now: number, torso: THREE.Vector3, playerRadius: number,
    onHit: (dmg: number, hitInfo: { from: THREE.Vector3; dir: THREE.Vector3 }) => void, beat = 0,
    onGraze?: () => void,
    grazeMargin = 0.5,
  ): void {
    for (let i = this.lasers.length - 1; i >= 0; i--) {
      const l = this.lasers[i];

      if (now < l.fireAt) {
        // 预判线：随发射临近变亮并高频闪烁（读谱窗口的视觉强度）
        const p = THREE.MathUtils.clamp((now - l.startAt) / Math.max(0.001, l.fireAt - l.startAt), 0, 1);
        // 闪烁周期 = 半拍（清单 V3）：不再用 7.3Hz 的固定正弦
        const beatPhase = beat - Math.floor(beat);
        const flicker = 0.82 + 0.18 * Math.sin(Math.PI * 2 * beatPhase * 2);
        (l.warnLine.material as THREE.MeshBasicMaterial).opacity = (0.32 + 0.6 * p) * flicker;
      } else if (now < l.endAt) {
        if (!l.fired) {
          l.fired = true;
          l.warnLine.visible = false;
          l.beam.visible = true;
        }
        const k = 1 - (now - l.fireAt) / Math.max(0.001, l.endAt - l.fireAt);
        (l.beam.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.55 * k;
        l.beam.scale.x = l.beam.scale.z = 0.1 + 0.09 * k;

        if (!l.hit) {
          const d = this.pointSegmentDistance(torso, l.from, l.to);
          if (d < playerRadius) {
            l.hit = true;
            // 把来源方向一起给出去：格挡需要知道从哪弹回
            onHit(l.damage, { from: l.from.clone(), dir: l.to.clone().sub(l.from).normalize() });
          } else if (!l.grazed && d < playerRadius + grazeMargin) {
            // 东方式擦弹：弹道擦身而过（没被打中）就算一次
            l.grazed = true;
            onGraze?.();
          }
        }
      } else {
        // 掉帧跳过了整个开火窗口（低端机 / 软件渲染）：
        // 不能因为没采样到那一帧就让激光"穿人而过"，按弹道补算一次命中
        if (!l.fired) {
          l.fired = true;
          const d = this.pointSegmentDistance(torso, l.from, l.to);
          if (d < playerRadius) {
            l.hit = true;
            onHit(l.damage, { from: l.from.clone(), dir: l.to.clone().sub(l.from).normalize() });
          } else if (!l.grazed && d < playerRadius + grazeMargin) {
            l.grazed = true;
            onGraze?.();
          }
        }
        this.scene.remove(l.warnLine);
        this.scene.remove(l.beam);
        (l.warnLine.material as THREE.Material).dispose();
        (l.beam.material as THREE.Material).dispose();
        this.lasers.splice(i, 1);
      }
    }
  }

  /**
   * 威胁判定：玩家是否站在还没发射的弹道上。
   * @returns level 0..1（越接近发射越危）、at 弹道上离玩家最近的点
   */
  threat(torso: THREE.Vector3, hitRadius: number, now: number, margin = 0.62): { level: number; at: THREE.Vector3 } | null {
    let best: { level: number; at: THREE.Vector3 } | null = null;
    for (const l of this.lasers) {
      if (l.fired || now >= l.fireAt) continue;
      const d = this.pointSegmentDistance(torso, l.from, l.to);
      const danger = hitRadius + margin;
      if (d > danger) continue;
      const proximity = 1 - d / danger;
      const warn = Math.max(0.06, l.fireAt - l.startAt);
      const urgency = THREE.MathUtils.clamp(1 - Math.max(0, l.fireAt - now) / warn, 0, 1);
      const level = Math.min(1, 0.32 + 0.5 * proximity + 0.4 * urgency);
      if (!best || level > best.level) best = { level, at: this.closestPoint(torso, l.from, l.to) };
    }
    return best;
  }

  private closestPoint(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3 {
    const ab = b.clone().sub(a);
    const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
    return a.clone().add(ab.multiplyScalar(t));
  }

  private pointSegmentDistance(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
    const ab = this.tmpA.subVectors(b, a);
    const t = THREE.MathUtils.clamp(this.tmpB.subVectors(p, a).dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
    return p.distanceTo(this.tmpC.copy(a).addScaledVector(ab, t));
  }

  clear(): void {
    for (const l of this.lasers) {
      this.scene.remove(l.warnLine);
      this.scene.remove(l.beam);
      (l.warnLine.material as THREE.Material).dispose();
      (l.beam.material as THREE.Material).dispose();
    }
    this.lasers.length = 0;
  }
}
