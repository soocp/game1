import type * as THREE from 'three';
import type { AudioClock } from './AudioClock';
import type { Sfx } from './Sfx';
import type { Player } from '../player/Player';
import type { HUD } from '../ui/HUD';
import type { LaserManager } from '../combat/Laser';
import type { Difficulty, JudgeTier } from './Types';
import type { Enemy } from '../enemies/Enemy';

/** 系统间共享的运行时上下文（避免各模块互相直接 new 依赖） */
export interface GameCtx {
  scene: THREE.Scene;
  clock: AudioClock;
  sfx: Sfx;
  player: Player;
  hud: HUD;
  lasers: LaserManager;
  difficulty: Difficulty;
  warnTime: number;
  beamDamage: number;
  /** 最近一次开枪的时间判定（供 E3 等机制复用同一套判定） */
  lastJudge: { tier: JudgeTier; dtMs: number } | null;
  /** 本房判定网格：每拍几格 */
  grid: 2 | 4;
  /** 命中时让房间灯条跟一下（视觉反馈） */
  roomFlash: (intensity: number) => void;
  /** 粉色小球（可被子弹打碎） */
  projectiles: {
    hitTargets(): THREE.Object3D[];
    shoot(obj: THREE.Object3D): boolean;
  };
  onEnemyKilled(e: Enemy): void;
  /** 弹道遮挡：from 沿 dir 最多能走多远（被掩体挡住就变短）。不给则表示无遮挡 */
  freeDistance?: (from: THREE.Vector3, dir: THREE.Vector3, maxDist: number) => number;
}

/**
 * 判定四档：按「准星射线到判定中心的垂直距离」归一化（策划案 §3）
 * 用射线距离而不是命中表面点距离：方块的表面对角离中心本来就远，
 * 否则瞄准正中心也会被判 Good。
 */
export function gradeByDistance(distance: number, radius: number): JudgeTier {
  const d = distance / Math.max(0.001, radius);
  if (d <= 0.32) return 'Perfect';
  if (d <= 0.66) return 'Great';
  if (d <= 1.0) return 'Good';
  return 'Miss';
}

/** 兼容：按两点距离判定（自检/离线计算用） */
export function gradeHit(point: THREE.Vector3, center: THREE.Vector3, radius: number): JudgeTier {
  return gradeByDistance(point.distanceTo(center), radius);
}
