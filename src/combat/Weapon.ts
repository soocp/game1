/**
 * Weapon —— 判定 + 伤害结算
 *
 * 空间档（瞄准精度）× 时间档（卡拍精度）取较低档；两层都通过才有满伤。
 * 伤害 = 武器基础 × 判定倍率 × 连击倍率 × IN SYNC 加成
 *
 * 铁律：冷却、连击窗口、判定误差全部用音频秒（tAudio），不碰 dt。
 */
import * as THREE from 'three';
import type { GameCtx } from '../core/GameCtx';
import { gradeByDistance } from '../core/GameCtx';
import { JUDGE_MULTIPLIER, type JudgeTier } from '../core/Types';
import type { Enemy } from '../enemies/Enemy';
import { BeatAccuracy, minTier, timeTier } from './BeatJudge';

export interface CombatStats {
  score: number;
  combo: number;
  maxCombo: number;
  kills: number;
  shots: number;
  counted: number;
  offBeat: number;
  /** 抢拍（早于判定窗） */
  earlyShots: number;
  /** 同一格点重复开枪 */
  repeatShots: number;
  /** 空枪乱放（没打中且不在拍上） */
  strayShots: number;
  tiers: Record<JudgeTier, number>;
}

export class Weapon {
  baseDamage = 60;
  /** 射击间隔（秒/发）。0.105s ≈ 9.5 发/秒 */
  fireRate = 0.105;
  comboWindow = 4.0; // 音频秒：留出换房/走位的时间
  stats: CombatStats = {
    score: 0, combo: 0, maxCombo: 0, kills: 0, shots: 0, counted: 0, offBeat: 0,
    earlyShots: 0, repeatShots: 0, strayShots: 0,
    tiers: { Perfect: 0, Great: 0, Good: 0, Miss: 0 },
  };

  /** 节奏精度（结算页「节奏精度 ±XX ms」） */
  readonly accuracy = new BeatAccuracy();

  private lastShotAt = -Infinity;
  private lastHitAt = -Infinity;
  /** 当前歌曲时间（main 每帧写入，用来算连击窗口剩余） */
  songNow = 0;
  /** 最近一枪的调试信息（射线命中数 / 是否判空枪） */
  lastShotInfo: { hits: number; stray: boolean; dtMs: number; assist: number | null } = {
    hits: 0, stray: false, dtMs: 0, assist: null,
  };
  private perfectStreak = 0;
  inSync = false;

  private raycaster = new THREE.Raycaster();
  private scene: THREE.Scene;
  private tracerGroup = new THREE.Group();
  private tracers: { mesh: THREE.Mesh; life: number }[] = [];
  private muzzle: THREE.PointLight;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    scene.add(this.tracerGroup);
    this.muzzle = new THREE.PointLight(0xffffff, 0, 7);
    scene.add(this.muzzle);
  }

  /** 连击窗口剩余比例（1 = 刚到，0 = 快断） */
  get comboLeft(): number {
    if (this.stats.combo <= 0) return 0;
    const left = (this.lastHitAt + this.comboWindow - this.songNow) / this.comboWindow;
    return Math.max(0, Math.min(1, left));
  }

  get comboMultiplier(): number {
    const steps = Math.floor(this.stats.combo / 10);
    return 1 + Math.min(0.5, steps * 0.05);
  }

  get inSyncMultiplier(): number {
    return this.inSync ? 1.15 : 1;
  }

  /** 这一枪在音频时间轴上是否已经冷却完（间隔 = fireRate 秒，不是 1/fireRate） */
  canFire(tAudio: number): boolean {
    // 换曲/换关会把歌曲时间归零：时钟倒退时不能拿旧时间戳一直卡住射速
    // （否则从教程进第一关会出现"左键完全开不了枪"）
    if (tAudio < this.lastShotAt) this.lastShotAt = -Infinity;
    return tAudio - this.lastShotAt >= this.fireRate;
  }

  /** 仅测试用：清掉射速冷却 */
  resetCooldown(): void {
    this.lastShotAt = -Infinity;
  }

  update(dt: number): void {
    this.muzzle.intensity = Math.max(0, this.muzzle.intensity - dt * 40);
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      const m = t.mesh.material as THREE.MeshBasicMaterial;
      m.opacity = Math.max(0, t.life / 0.09) * 0.8;
      if (t.life <= 0) {
        this.tracerGroup.remove(t.mesh);
        t.mesh.geometry.dispose();
        m.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  /** 连击窗口按音频时间结算（每枪调用） */
  private tickCombo(tAudio: number): void {
    if (this.stats.combo > 0 && tAudio - this.lastHitAt > this.comboWindow) {
      this.stats.combo = 0;
      this.inSync = false;
      this.perfectStreak = 0;
    }
  }

  /**
   * 开一枪。tAudio = 这一枪"被听到"的歌曲时间（秒），由点击时刻反推。
   */
  fire(ctx: GameCtx, enemies: Enemy[], tAudio: number, grid: 2 | 4 = 2): boolean {
    if (!this.canFire(tAudio)) return false;
    this.lastShotAt = tAudio;
    this.tickCombo(tAudio);
    this.stats.shots++;
    ctx.sfx.shoot();
    ctx.player.addRecoil(0.018);

    const origin = ctx.player.eyePosition;
    const dir = ctx.player.forward;

    // 自瞄：准星离敌人中心在 hitRadius×ASSIST 以内时，把弹道拉向中心。
    // 只保证"打得中"，判定档位仍按玩家原本的准星精度算，不白送 Perfect。
    const origRay = new THREE.Ray(origin.clone(), dir.clone());
    const shotDir = this.assistDir(origin, dir, origRay, enemies);
    this.raycaster.set(origin, shotDir);
    this.raycaster.far = 90;
    // Sprite.raycast 需要 camera；不设置会在打到 billboard 时空指针崩溃
    this.raycaster.camera = ctx.player.viewCamera;

    const targets: THREE.Object3D[] = [];
    const owner = new Map<THREE.Object3D, Enemy>();
    for (const e of enemies) {
      if (!e.alive) continue;
      for (const t of e.hitTargets()) {
        targets.push(t);
        owner.set(t, e);
      }
    }

    // 粉色小球也能被打掉（和方块一样）
    for (const t of ctx.projectiles.hitTargets()) targets.push(t);

    const hits = this.raycaster.intersectObjects(targets, false);
    this.lastShotInfo = { hits: hits.length, stray: false, dtMs: 0, assist: this.lastShotInfo.assist };
    let endPoint = origin.clone().add(dir.clone().multiplyScalar(60));

    // 掩体也挡玩家的枪：射线先撞到箱子，就不该打穿它去伤到后面的怪
    const blockAt = ctx.freeDistance ? ctx.freeDistance(origin, shotDir, 90) : 90;
    if (hits.length > 0 && blockAt < hits[0].distance - 0.08) {
      endPoint = origin.clone().addScaledVector(shotDir, Math.max(0.6, blockAt));
      this.spark(endPoint, 0x8a93a3);
      this.tracer(origin.clone().add(dir.clone().multiplyScalar(0.7)), endPoint);
      return true;
    }
    if (hits.length === 0 && blockAt < 59) {
      endPoint = origin.clone().addScaledVector(shotDir, Math.max(0.6, blockAt));
      this.spark(endPoint, 0x8a93a3);
    }
    this.muzzle.position.copy(origin).add(dir.clone().multiplyScalar(0.8));
    this.muzzle.intensity = 6;

    if (hits.length > 0) {
      const hit = hits[0];
      endPoint = hit.point.clone();
      if (hit.object.userData.projectile) {
        if (ctx.projectiles.shoot(hit.object)) {
          this.stats.score += 25;
          ctx.roomFlash(0.5);
          ctx.sfx.judge('Good');
        }
        this.spark(hit.point, 0xff7ad9, 0.8);
        this.tracer(origin.clone().add(dir.clone().multiplyScalar(0.7)), endPoint);
        return true;
      }
      const enemy = owner.get(hit.object);
      if (enemy) {
        const idx = hit.object.userData.chainIndex as number | undefined;
        const center = idx !== undefined
          ? hit.object.getWorldPosition(new THREE.Vector3())
          : enemy.center;
        // 档位仍按原始准星精度算；但自瞄兜住的枪保底 Good —— 枪枪有伤害才够爽
        const rawSpatial = gradeByDistance(origRay.distanceToPoint(center), enemy.def.hitRadius);
        const assisted = this.lastShotInfo.assist !== null;
        const spatial = assisted && rawSpatial === 'Miss' ? 'Good' : rawSpatial;
        this.applyJudge(ctx, enemy, spatial, hit.point, tAudio, grid);
      }
      this.spark(hit.point, 0xffffff);
    } else {
      // 打空（墙/天花板）：不做时间判定，不断连（清单 J8）
      const wallHits = this.raycaster.intersectObjects(this.scene.children, true);
      for (const w of wallHits) {
        if ((w.object as THREE.Mesh).isMesh) {
          endPoint = w.point.clone();
          this.spark(w.point, 0x666666);
          break;
        }
      }
      // 空枪不惩罚：只给火花反馈，连击照常保留（爽感优先）
    }

    this.tracer(origin.clone().add(dir.clone().multiplyScalar(0.7)), endPoint);
    return true;
  }

  /**
   * 自瞄方向：准星偏离目标但在吸附半径内时，弹道改成直指目标中心。
   * 吸附半径 = 判定半径 × ASSIST（判定环收拢到最小时半径约 2.9R，取一半 ≈ 1.5R，
   * 这里放宽到 1.9R，手感更"粘"一点）。
   */
  private assistDir(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    ray: THREE.Ray,
    enemies: Enemy[],
  ): THREE.Vector3 {
    const ASSIST = 1.9;
    let best: Enemy | null = null;
    let bestPerp = Infinity;
    let bestDist = Infinity;

    for (const e of enemies) {
      if (!e.alive) continue;
      const toCenter = e.center.clone().sub(origin);
      const along = toCenter.dot(dir);
      if (along <= 0.2) continue; // 背后/贴脸不算
      const perp = ray.distanceToPoint(e.center);
      if (perp > e.def.hitRadius * ASSIST) continue;
      // 优先吸附"准星最近"的，其次距离近的
      if (perp < bestPerp - 1e-4 || (Math.abs(perp - bestPerp) < 1e-4 && along < bestDist)) {
        best = e;
        bestPerp = perp;
        bestDist = along;
      }
    }

    this.lastShotInfo.assist = best ? Number(bestPerp.toFixed(3)) : null;
    if (!best) return dir;
    return best.center.clone().sub(origin).normalize();
  }

  private applyJudge(
    ctx: GameCtx, enemy: Enemy, spatial: JudgeTier, point: THREE.Vector3,
    tAudio: number, grid: 2 | 4,
  ): void {
    const time = timeTier(ctx.clock, tAudio, grid);

    const tier = minTier(spatial, time.tier);

    ctx.lastJudge = { tier: time.tier, dtMs: time.dtMs };
    this.stats.tiers[tier]++;
    ctx.hud.showJudge(tier, time.dtMs, tier !== 'Perfect');

    if (tier === 'Miss') {
      // 命中敌人但脱拍：不扣血、断连、显示 OFF BEAT（清单 J8）
      if (time.tier === 'Miss') {
        this.stats.offBeat++;
        if (time.early) this.stats.earlyShots++;
        ctx.hud.showJudgeNote(time.early ? 'TOO EARLY' : 'OFF BEAT', time.dtMs);
      }
      this.stats.combo = 0;
      this.perfectStreak = 0;
      this.inSync = false;
      ctx.sfx.judge('Miss');
      this.spark(point, 0x888888);
      return;
    }

    const damage = this.baseDamage * JUDGE_MULTIPLIER[tier] * this.comboMultiplier * this.inSyncMultiplier;
    const valid = enemy.onHit(point, tier, ctx, damage);
    if (!valid) {
      this.stats.combo = 0;
      this.perfectStreak = 0;
      this.inSync = false;
      ctx.sfx.judge('Miss');
      return;
    }

    this.stats.counted++;
    this.stats.combo++;
    this.stats.maxCombo = Math.max(this.stats.maxCombo, this.stats.combo);
    this.lastHitAt = tAudio;
    this.stats.score += Math.round(10 * JUDGE_MULTIPLIER[tier] * (1 + this.stats.combo * 0.02));
    this.accuracy.add(time.dtMs);

    // IN SYNC：连续 8 次时间档 Perfect（清单 J7）
    if (time.tier === 'Perfect') {
      this.perfectStreak++;
      if (this.perfectStreak >= 8) this.inSync = true;
    } else {
      this.perfectStreak = 0;
      this.inSync = false;
    }

    ctx.sfx.judge(tier);
    ctx.roomFlash(tier === 'Perfect' ? 1 : tier === 'Great' ? 0.7 : 0.45);
    this.spark(point, 0xffffff, tier === 'Perfect' ? 1.5 : tier === 'Great' ? 1 : 0.6);
  }

  private tracer(a: THREE.Vector3, b: THREE.Vector3): void {
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 0.01) return;
    const geo = new THREE.CylinderGeometry(0.012, 0.012, len, 4, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(a).add(dir.clone().multiplyScalar(0.5));
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    this.tracerGroup.add(mesh);
    this.tracers.push({ mesh, life: 0.09 });
  }

  /** 命中火花：几片碎屑沿随机方向飞散 + 一圈冲击环（比单个球体有打击感） */
  private spark(p: THREE.Vector3, color: number, power = 1): void {
    const shards = 3 + Math.round(power * 3);
    const group = new THREE.Group();
    group.position.copy(p);
    const parts: { mesh: THREE.Mesh; vel: THREE.Vector3; mat: THREE.MeshBasicMaterial }[] = [];

    for (let i = 0; i < shards; i++) {
      const geo = new THREE.SphereGeometry(0.05 + Math.random() * 0.04, 6, 6);
      const mat = new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const m = new THREE.Mesh(geo, mat);
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.2, Math.random() - 0.5).normalize();
      m.position.copy(dir).multiplyScalar(0.06);
      parts.push({ mesh: m, vel: dir.multiplyScalar(2.6 + Math.random() * 2.4), mat });
      group.add(m);
    }

    // 冲击环
    const ringGeo = new THREE.RingGeometry(0.08, 0.13, 18);
    const ringMat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    group.add(ring);

    this.scene.add(group);
    const t0 = performance.now();
    const tick = (): void => {
      const t = (performance.now() - t0) / 1000;
      if (t > 0.18) {
        this.scene.remove(group);
        for (const q of parts) {
          q.mesh.geometry.dispose();
          q.mat.dispose();
        }
        ringGeo.dispose();
        ringMat.dispose();
        return;
      }
      for (const q of parts) {
        q.mesh.position.addScaledVector(q.vel, 0.016);
        q.vel.y -= 6 * 0.016;
        q.mat.opacity = Math.max(0, 0.95 - t * 5.2);
      }
      ring.scale.setScalar(1 + t * 12);
      ring.quaternion.copy(this.cameraQuat);
      ringMat.opacity = Math.max(0, 0.9 - t * 5.6);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** 冲击环朝向（由 GameCtx 每帧同步，避免火花环永远侧对相机） */
  cameraQuat = new THREE.Quaternion();


  reset(): void {
    this.stats = {
      score: 0, combo: 0, maxCombo: 0, kills: 0, shots: 0, counted: 0, offBeat: 0,
      earlyShots: 0, repeatShots: 0, strayShots: 0,
      tiers: { Perfect: 0, Great: 0, Good: 0, Miss: 0 },
    };
    this.lastShotAt = -Infinity;
    this.lastHitAt = -Infinity;
    this.perfectStreak = 0;
    this.inSync = false;
    this.accuracy.reset();
  }
}
