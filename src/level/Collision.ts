/**
 * Collision —— 轻量 AABB 碰撞（房间是轴对齐盒子，不需要物理引擎）
 * 只做三件事：XZ 平面把玩家推出实体；求脚下支撑高度（可站上矮台/斜坡）；给地图校验做"这里站得下吗"。
 *
 * 斜坡（ramp）不是 AABB：高度沿一个轴线性变化，走上去是平滑抬升，
 * 不会像台阶那样被第 N+1 级的侧面横向顶开（那就是"卡碰撞箱"的主因）。
 */
import * as THREE from 'three';

/** 斜坡：XZ 矩形范围内，高度沿 axis 从 lowY 线性升到 highY */
export interface RampInfo {
  minX: number; maxX: number; minZ: number; maxZ: number;
  axis: 'x' | 'z';
  /** 低端在轴的最小端（true）还是最大端（false） */
  lowAtMin: boolean;
  lowY: number;
  highY: number;
}

export interface Solid {
  box: THREE.Box3;
  /** 有它表示这是个斜面：按实际坡高判断，不用盒顶 */
  ramp?: RampInfo;
}

export function boxFromCenter(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): Solid {
  return {
    box: new THREE.Box3(
      new THREE.Vector3(cx - sx / 2, cy - sy / 2, cz - sz / 2),
      new THREE.Vector3(cx + sx / 2, cy + sy / 2, cz + sz / 2),
    ),
  };
}

/**
 * 由"低端坐标 + 走向 + 长度 + 起止高度"生成斜面实体。
 * 与 StairDef 语义一致：低端在 (x, z)，沿 dir 延伸 len 并升到 to。
 */
export function rampSolid(
  x: number, z: number, w: number,
  dir: 'z-' | 'x-' | 'x+' | 'z+',
  len: number, from: number, to: number,
): Solid {
  const half = w / 2;
  let minX: number; let maxX: number; let minZ: number; let maxZ: number;
  let axis: 'x' | 'z'; let lowAtMin: boolean;
  if (dir === 'z-' || dir === 'z+') {
    axis = 'z';
    minZ = dir === 'z-' ? z - len : z;
    maxZ = dir === 'z-' ? z : z + len;
    minX = x - half;
    maxX = x + half;
    // 'z-' 从 z 往 -z 升：低端在 z（最大端）
    lowAtMin = dir === 'z+';
  } else {
    axis = 'x';
    minX = dir === 'x-' ? x - len : x;
    maxX = dir === 'x-' ? x : x + len;
    minZ = z - half;
    maxZ = z + half;
    lowAtMin = dir === 'x+';
  }
  const lowY = Math.min(from, to);
  const highY = Math.max(from, to);
  return {
    box: new THREE.Box3(
      new THREE.Vector3(minX, lowY, minZ),
      new THREE.Vector3(maxX, highY, maxZ),
    ),
    ramp: { minX, maxX, minZ, maxZ, axis, lowAtMin, lowY, highY },
  };
}

/** 斜面在某个 XZ 处的高度 */
export function rampHeight(r: RampInfo, x: number, z: number): number {
  const span = r.axis === 'x' ? r.maxX - r.minX : r.maxZ - r.minZ;
  const t = span <= 1e-6 ? 1
    : (r.axis === 'x' ? x - r.minX : z - r.minZ) / span;
  const k = THREE.MathUtils.clamp(r.lowAtMin ? t : 1 - t, 0, 1);
  return r.lowY + (r.highY - r.lowY) * k;
}

export interface Bounds {
  minX: number; maxX: number; minZ: number; maxZ: number; maxY: number;
}

/** 一步能迈上去的高度 */
export const STEP_UP = 0.45;

export class CollisionWorld {
  solids: Solid[] = [];
  bounds: Bounds | null = null;

  add(s: Solid): void {
    this.solids.push(s);
  }

  setBounds(minX: number, maxX: number, minZ: number, maxZ: number, maxY: number): void {
    this.bounds = { minX, maxX, minZ, maxZ, maxY };
  }

  /**
   * 边界硬约束：位移子步进之外的最后一道保险。
   * 即使碰撞推出算错、或高速穿墙，也不会把玩家丢到房间外的虚空里（那会表现为黑屏+卡死）。
   */
  clampInside(pos: THREE.Vector3, r: number, height: number): boolean {
    const b = this.bounds;
    if (!b) return false;
    const x = THREE.MathUtils.clamp(pos.x, b.minX + r, b.maxX - r);
    const z = THREE.MathUtils.clamp(pos.z, b.minZ + r, b.maxZ - r);
    const moved = x !== pos.x || z !== pos.z;
    pos.x = x;
    pos.z = z;
    const maxY = b.maxY - height;
    if (pos.y > maxY) pos.y = maxY;
    if (pos.y < -1.5) pos.y = 0;
    return moved;
  }

  /**
   * 玩家（半径 r 的圆柱）与实体的 XZ 推出。
   *
   * 三条关键规则（"卡碰撞箱"全出在这）：
   * 1. 已经踩在顶上、或一步就能迈上去的盒子不参与水平推出 —— 否则站在掩体顶上会被脚下的箱子挤出去，
   *    上小台阶/爬坡时也会被前缘顶回来；
   * 2. 站在斜面上、坡高不超过 stepUp 时不挡路 —— 否则上坡会被坡面前缘顶回来；
   * 3. 多盒重叠只推最深的那一个，并迭代两次：被两个箱子夹住时不会左右互推抖动。
   */
  resolveXZ(pos: THREE.Vector3, r: number, feetY: number, height: number): void {
    const headY = feetY + height;
    for (let pass = 0; pass < 2; pass++) {
      let bestDepth = 0;
      let pushX = 0;
      let pushZ = 0;

      for (const s of this.solids) {
        const b = s.box;
        // 已经站上去、或者一步就能迈上去的，都不该横向推人
        if (headY <= b.min.y || feetY + STEP_UP >= b.max.y) continue;

        const nx = THREE.MathUtils.clamp(pos.x, b.min.x, b.max.x);
        const nz = THREE.MathUtils.clamp(pos.z, b.min.z, b.max.z);
        const dx = pos.x - nx;
        const dz = pos.z - nz;
        const d2 = dx * dx + dz * dz;

        // 能走上去的坡面不挡人；只有从高处侧面撞过来才算墙
        if (s.ramp && rampHeight(s.ramp, nx, nz) <= feetY + STEP_UP) continue;
        if (d2 > r * r) continue;

        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const depth = r - d;
          if (depth > bestDepth) {
            bestDepth = depth;
            pushX = (dx / d) * depth;
            pushZ = (dz / d) * depth;
          }
        } else {
          // 圆心落在盒内：沿最小穿透轴推出
          const pxMin = pos.x - b.min.x;
          const pxMax = b.max.x - pos.x;
          const pzMin = pos.z - b.min.z;
          const pzMax = b.max.z - pos.z;
          const m = Math.min(pxMin, pxMax, pzMin, pzMax);
          const depth = m + r;
          if (depth > bestDepth) {
            bestDepth = depth;
            pushX = m === pxMin ? -depth : m === pxMax ? depth : 0;
            pushZ = m === pzMin ? -depth : m === pzMax ? depth : 0;
          }
        }
      }

      if (bestDepth <= 0) break;
      pos.x += pushX;
      pos.z += pushZ;
    }
  }

  /**
   * 脚下支撑高度：所有"压在脚下"的实体里取最高。
   * - 普通盒子：顶面不高于 feetY+stepUp 才算支撑；
   * - 斜面：取该点实际坡高（上坡因此是平滑的，不会一格一格跳）。
   */
  supportHeight(pos: THREE.Vector3, r: number, feetY: number, stepUp = STEP_UP): number {
    let h = 0;
    for (const s of this.solids) {
      const b = s.box;
      const nx = THREE.MathUtils.clamp(pos.x, b.min.x, b.max.x);
      const nz = THREE.MathUtils.clamp(pos.z, b.min.z, b.max.z);
      const dx = pos.x - nx;
      const dz = pos.z - nz;
      if (dx * dx + dz * dz > r * r) continue;
      const top = s.ramp ? rampHeight(s.ramp, nx, nz) : b.max.y;
      if (top > feetY + stepUp) continue;
      if (top > h) h = top;
    }
    return h;
  }

  /** 这个位置放得下半径 r、高 height 的圆柱吗（地图校验 / 通道宽度用） */
  isBlocked(x: number, z: number, r: number, feetY: number, height: number): boolean {
    const headY = feetY + height;
    for (const s of this.solids) {
      const b = s.box;
      if (headY <= b.min.y || feetY + STEP_UP >= b.max.y) continue;
      const nx = THREE.MathUtils.clamp(x, b.min.x, b.max.x);
      const nz = THREE.MathUtils.clamp(z, b.min.z, b.max.z);
      const dx = x - nx;
      const dz = z - nz;
      if (dx * dx + dz * dz > r * r) continue;
      if (s.ramp && rampHeight(s.ramp, nx, nz) <= feetY + STEP_UP) continue;
      return true;
    }
    return false;
  }

  /**
   * 弹道遮挡：从 from 沿 dir 走多远会撞到实体（掩体/墙）。
   * 激光、粉球都用它——掩体真能挡枪，才叫掩体。
   */
  freeDistance(from: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number {
    const ray = new THREE.Ray(from.clone(), dir.clone().normalize());
    const hit = new THREE.Vector3();
    let best = maxDist;
    for (const s of this.solids) {
      if (ray.intersectBox(s.box, hit)) {
        const d = hit.distanceTo(from);
        if (d > 0.05 && d < best) best = d;
      }
    }
    return best;
  }

  /** 某个点是否落在实体内部（刷怪点避让用） */
  insideSolid(x: number, y: number, z: number, pad = 0): boolean {
    for (const s of this.solids) {
      const b = s.box;
      if (x > b.min.x - pad && x < b.max.x + pad
        && z > b.min.z - pad && z < b.max.z + pad
        && y > b.min.y - pad && y < b.max.y + pad) return true;
    }
    return false;
  }
}
