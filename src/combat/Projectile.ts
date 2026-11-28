/**
 * Projectile —— 粉色小球（蓝球 E3 的攻击）
 *
 * 行为：从蓝球飞向玩家、速度慢、撞到玩家造成伤害并自毁；
 *       可以被子弹打碎（和方块一样），冲刺撞上去免疫。
 */
import * as THREE from 'three';
import { haloTexture } from '../enemies/Enemy';

interface Orb {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  dir: THREE.Vector3;
  speed: number;
  damage: number;
  dieAt: number;
  grazed: boolean;
  dead: boolean;
}

const RADIUS = 0.42;
const SPEED = 4.2;
const LIFETIME = 8;

export class ProjectileManager {
  private scene: THREE.Scene;
  private orbs: Orb[] = [];
  private geo = new THREE.IcosahedronGeometry(RADIUS, 1);
  /** 每帧算遮挡用的临时向量（避免每个球每帧 new 一个） */
  private tmpPrev = new THREE.Vector3();

  /** 累计命中玩家次数（调试用） */
  hitsOnPlayer = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  get count(): number {
    return this.orbs.filter((o) => !o.dead).length;
  }

  /** 从 from 朝 target 发射一颗（直线飞行，速度固定） */
  spawn(from: THREE.Vector3, target: THREE.Vector3, damage: number, now: number): void {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xff7ad9,
      emissive: 0xff3fbf,
      emissiveIntensity: 1.8,
      transparent: true,
      opacity: 0.95,
      roughness: 0.3,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.position.copy(from);
    mesh.userData.projectile = true;

    // 必须给 map：SpriteMaterial 没有贴图时 three 会画成一整个实心方块
    const haloMat = new THREE.SpriteMaterial({
      map: haloTexture(),
      color: 0xff7ad9,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(1.55, 1.55, 1);
    halo.raycast = () => undefined;
    mesh.add(halo);

    // 3D 方向：必须朝躯干飞，否则会从头顶飘过去打不到人
    const dir = target.clone().sub(from);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
    dir.normalize();

    this.scene.add(mesh);
    this.orbs.push({
      mesh, mat, halo, haloMat, dir,
      speed: SPEED,
      damage,
      dieAt: now + LIFETIME,
      grazed: false,
      dead: false,
    });
  }

  /** 视觉自检：halo 是否带贴图（没有贴图的 Sprite 会渲染成实心方块） */
  visualInfo(): { count: number; haloHasMap: boolean; haloScale: number } {
    const o = this.orbs.find((x) => !x.dead);
    if (!o) return { count: 0, haloHasMap: true, haloScale: 0 };
    return { count: this.count, haloHasMap: Boolean(o.haloMat.map), haloScale: o.halo.scale.x };
  }

  /** 可被子弹命中的目标 */
  hitTargets(): THREE.Object3D[] {
    return this.orbs.filter((o) => !o.dead).map((o) => o.mesh);
  }

  /** 被子弹打碎 */
  shoot(obj: THREE.Object3D): boolean {
    const orb = this.orbs.find((o) => o.mesh === obj);
    if (!orb || orb.dead) return false;
    this.destroy(orb);
    return true;
  }

  update(
    dt: number, now: number,
    playerPos: THREE.Vector3, invulnerable: boolean,
    onHit: (damage: number) => void,
    onDodge?: () => void,
    onGraze?: () => void,
    grazeMargin = 0.45,
    /** 掩体遮挡：从上一帧位置到这一帧位置之间撞到实体就炸掉 */
    blocked?: (a: THREE.Vector3, b: THREE.Vector3) => boolean,
  ): void {
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i];
      if (o.dead) {
        this.orbs.splice(i, 1);
        continue;
      }

      const prev = this.tmpPrev.copy(o.mesh.position);
      o.mesh.position.addScaledVector(o.dir, o.speed * dt);
      if (blocked && blocked(prev, o.mesh.position)) {
        this.destroy(o);
        continue;
      }
      o.mesh.rotation.x += dt * 3;
      o.mesh.rotation.y += dt * 2.4;
      // 飞行途中上下轻微浮动，读得出来是个"飞行物"
      o.mesh.position.y += Math.sin(now * 6) * dt * 0.12;

      const dx = o.mesh.position.x - playerPos.x;
      const dz = o.mesh.position.z - playerPos.z;
      const dy = o.mesh.position.y - (playerPos.y + 0.9);
      if (Math.hypot(dx, dz) < 0.8 && Math.abs(dy) < 1.4) {
        // 冲刺无敌：撞上也不掉血，直接把它撞碎 —— 算一次漂亮闪避
        if (invulnerable) {
          onDodge?.();
          this.destroy(o);
        } else {
          this.hitsOnPlayer++;
          onHit(o.damage);
          this.destroy(o);
        }
        continue;
      }

      // 擦弹：从小球旁边擦过去（没被撞到）
      if (!o.grazed) {
        const gx = o.mesh.position.x - playerPos.x;
        const gz = o.mesh.position.z - playerPos.z;
        const gy = o.mesh.position.y - (playerPos.y + 0.9);
        const gd = Math.hypot(gx, gz, gy);
        if (gd < 0.8 + grazeMargin) {
          o.grazed = true;
          onGraze?.();
        }
      }

      if (now > o.dieAt || o.mesh.position.y < -1) this.destroy(o);
    }
  }

  private destroy(o: Orb): void {
    o.dead = true;
    this.scene.remove(o.mesh);
    o.mat.dispose();
    o.haloMat.dispose();
  }

  clear(): void {
    for (const o of this.orbs) this.destroy(o);
    this.orbs.length = 0;
  }
}
