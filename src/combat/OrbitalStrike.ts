/**
 * OrbitalStrike —— 天基光线（紫色怪 E4 的专属攻击）
 *
 * 与激光的区别：
 *   - 不是从怪身上射出，而是从天花板垂直砸下来（AOE）
 *   - 有**地面预判圈**：圈亮到最亮的那一刻落地
 *   - 伤害显著高于激光，必须靠走位离开圈
 *   - 仍然卡在拍点上：baseTime + warn 正好是下一拍
 *
 * 光束必须 DoubleSide：玩家就站在光柱里面，单面材质会被背面剔除 → 什么都看不见。
 */
import * as THREE from 'three';

interface Strike {
  center: THREE.Vector3;
  radius: number;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  disc: THREE.Mesh;
  discMat: THREE.MeshBasicMaterial;
  beam: THREE.Group;
  beamMat: THREE.MeshBasicMaterial;
  core: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  shock: THREE.Mesh;
  shockMat: THREE.MeshBasicMaterial;
  startAt: number;
  fireAt: number;
  endAt: number;
  damage: number;
  hit: boolean;
  grazed: boolean;
  fired: boolean;
}

const CEIL = 14;
/** 落地后光束停留时长（秒）—— 太短会像"闪一下就没有" */
const BEAM_HOLD = 0.55;

export class OrbitalStrikeManager {
  private scene: THREE.Scene;
  private strikes: Strike[] = [];
  private ringGeo: THREE.RingGeometry;
  private discGeo: THREE.CircleGeometry;
  private beamGeo: THREE.PlaneGeometry;
  private coreGeo: THREE.PlaneGeometry;
  private shockGeo: THREE.RingGeometry;
  /** 累计落地次数（调试/测试用） */
  firedCount = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.ringGeo = new THREE.RingGeometry(0.9, 1, 48);
    this.discGeo = new THREE.CircleGeometry(1, 40);
    // 十字面片：外面看是一道光柱，站进柱子里也只有两条亮边，不会刷白整屏
    this.beamGeo = new THREE.PlaneGeometry(1, CEIL);
    this.coreGeo = new THREE.PlaneGeometry(1, CEIL);
    this.shockGeo = new THREE.RingGeometry(0.82, 1, 48);
  }

  get count(): number {
    return this.strikes.length;
  }

  spawn(center: THREE.Vector3, radius: number, damage: number, warn: number, baseTime: number): void {
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(center.x, 0.04, center.z);
    ring.scale.setScalar(radius);

    const discMat = new THREE.MeshBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const disc = new THREE.Mesh(this.discGeo, discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(center.x, 0.03, center.z);
    disc.scale.setScalar(radius);

    // 外层光柱：DoubleSide 才能从柱子内部看到壁面
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xd9b3ff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const beam = new THREE.Group();
    const slabA = new THREE.Mesh(this.beamGeo, beamMat);
    const slabB = new THREE.Mesh(this.beamGeo, beamMat);
    slabB.rotation.y = Math.PI / 2;
    beam.add(slabA, slabB);
    beam.position.set(center.x, CEIL / 2, center.z);
    beam.scale.set(radius * 1.15, 1, radius * 1.15);
    beam.visible = false;
    slabA.renderOrder = 15;
    slabB.renderOrder = 15;

    // 内芯：纯白细柱，给"能量柱"的实心感
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Group();
    const coreA = new THREE.Mesh(this.coreGeo, coreMat);
    const coreB = new THREE.Mesh(this.coreGeo, coreMat);
    coreB.rotation.y = Math.PI / 2;
    core.add(coreA, coreB);
    core.position.set(center.x, CEIL / 2, center.z);
    core.scale.set(radius * 0.3, 1, radius * 0.3);
    core.visible = false;
    coreA.renderOrder = 16;
    coreB.renderOrder = 16;

    // 落地冲击环：从圈边向外炸开
    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const shock = new THREE.Mesh(this.shockGeo, shockMat);
    shock.rotation.x = -Math.PI / 2;
    shock.position.set(center.x, 0.05, center.z);
    shock.scale.setScalar(radius);
    shock.visible = false;
    shock.renderOrder = 14;

    this.scene.add(ring);
    this.scene.add(disc);
    this.scene.add(beam);
    this.scene.add(core);
    this.scene.add(shock);

    this.strikes.push({
      center: center.clone(),
      radius,
      ring,
      ringMat,
      disc,
      discMat,
      beam,
      beamMat,
      core,
      coreMat,
      shock,
      shockMat,
      startAt: baseTime,
      fireAt: baseTime + warn,
      endAt: baseTime + warn + BEAM_HOLD,
      damage,
      hit: false,
      grazed: false,
      fired: false,
    });
  }

  /** 威胁判定：玩家是否站在还没落地的光圈里 */
  threat(playerPos: THREE.Vector3, now: number, margin = 1.0): { level: number; at: THREE.Vector3 } | null {
    let best: { level: number; at: THREE.Vector3 } | null = null;
    for (const s of this.strikes) {
      if (s.fired || now >= s.fireAt) continue;
      const d = Math.hypot(playerPos.x - s.center.x, playerPos.z - s.center.z);
      const danger = s.radius + margin;
      if (d > danger) continue;
      const inside = d < s.radius;
      const proximity = inside
        ? 1 - (d / s.radius) * 0.35 // 圈内：至少 0.65，越靠中心越高
        : 1 - (d - s.radius) / margin;
      const warn = Math.max(0.06, s.fireAt - s.startAt);
      const urgency = THREE.MathUtils.clamp(1 - Math.max(0, s.fireAt - now) / warn, 0, 1);
      const level = Math.min(1, 0.35 + 0.45 * proximity + 0.35 * urgency);
      const at = new THREE.Vector3(s.center.x, 0, s.center.z);
      if (!best || level > best.level) best = { level, at };
    }
    return best;
  }

  update(
    now: number,
    playerPos: THREE.Vector3,
    onHit: (dmg: number) => void,
    onGraze?: () => void,
    onFire?: (distToPlayer: number) => void,
  ): void {
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const s = this.strikes[i];

      if (now < s.fireAt) {
        // 预判圈：越接近落地越亮，圈边同时向内收
        const p = THREE.MathUtils.clamp((now - s.startAt) / Math.max(0.001, s.fireAt - s.startAt), 0, 1);
        s.ringMat.opacity = 0.25 + 0.65 * p;
        s.discMat.opacity = 0.05 + 0.22 * p;
        const shrink = 1 - 0.1 * p;
        s.ring.scale.setScalar(s.radius * shrink);
      } else if (now < s.endAt) {
        if (!s.fired) {
          s.fired = true;
          this.firedCount++;
          s.beam.visible = true;
          s.core.visible = true;
          s.shock.visible = true;
          s.discMat.opacity = 0.55;
          onFire?.(Math.hypot(playerPos.x - s.center.x, playerPos.z - s.center.z));
        }
        const k = 1 - (now - s.fireAt) / Math.max(0.001, s.endAt - s.fireAt);
        s.beamMat.opacity = 0.5 + 0.35 * k;
        s.coreMat.opacity = 0.7 + 0.3 * k;
        const w = s.radius * (1.05 + 0.25 * k);
        s.beam.scale.x = s.beam.scale.z = w;
        s.core.scale.x = s.core.scale.z = s.radius * (0.26 + 0.1 * k);
        s.ringMat.opacity = 0.9 * k;
        // 冲击环：1 → 2.4 倍半径扩散并淡出
        const grow = 1 + 1.4 * (1 - k);
        s.shock.scale.setScalar(s.radius * grow);
        s.shockMat.opacity = 0.55 * k;

        const d = Math.hypot(playerPos.x - s.center.x, playerPos.z - s.center.z);
        if (!s.hit) {
          if (d < s.radius) {
            s.hit = true;
            onHit(s.damage);
          } else if (!s.grazed && d < s.radius + 1.15) {
            // 东方式擦弹：擦着圈边过去也算
            s.grazed = true;
            onGraze?.();
          }
        }
      } else {
        this.dispose(s);
        this.strikes.splice(i, 1);
      }
    }
  }

  private dispose(s: Strike): void {
    this.scene.remove(s.ring);
    this.scene.remove(s.disc);
    this.scene.remove(s.beam);
    this.scene.remove(s.core);
    this.scene.remove(s.shock);
    s.ringMat.dispose();
    s.discMat.dispose();
    s.beamMat.dispose();
    s.coreMat.dispose();
    s.shockMat.dispose();
  }

  clear(): void {
    for (const s of this.strikes) this.dispose(s);
    this.strikes.length = 0;
  }
}
