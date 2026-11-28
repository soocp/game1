/**
 * LevelPack —— 可外部编辑的关卡包
 *
 * 设计目标：让地图不再写死在 TypeScript 里。
 * - 内置战役仍走 `Rooms.ts`（保留章节/台词/谱面这些代码化的东西）
 * - 自定义关卡是 `public/maps/*.json`，可以在编辑器里搭、也可以手改 JSON，游戏运行时读
 * - 一套校验同时给编辑器、加载器和 CI 用（结构 + 波次规则 + 可走性）
 */
import type { EnemyId, LayoutBlock, RoomDef, StairDef, TrackDef, VistaKind, WaveDef } from '../core/Types';
import { Room } from './Room';
import { TRACK_FIRST, TRACK_SECOND } from './Rooms';

/** JSON 里的房间：曲目用 id 引用，不内嵌整首曲子的参数 */
export interface PackRoom extends Omit<RoomDef, 'track' | 'accent' | 'enemies' | 'waveMode'> {
  /** 只有 instant 模式才用得到，地图作者可以不填 */
  enemies?: EnemyId[];
  waveMode?: RoomDef['waveMode'];
  trackId?: 'first' | 'second';
  /** 颜色可写数字也可写 "0x6ee7ff" 字符串，方便手改 JSON */
  accent?: number | string;
}

/** 自定义曲目：编辑器里导入/检测出来的就是这几个数 */
export interface PackSoundtrack {
  url: string;
  bpm: number;
  offsetSec: number;
  loopStart?: number;
  loopEnd?: number;
  name?: string;
}

export interface LevelPack {
  /** 唯一 id，用作 ?map= 与存档键 */
  id: string;
  name: string;
  sub?: string;
  /** 整包的默认曲目（房间可单独覆盖） */
  trackId?: 'first' | 'second';
  /** 自带曲子：有它就覆盖 trackId */
  soundtrack?: PackSoundtrack;
  rooms: PackRoom[];
}

export interface PackIssue {
  level: 'error' | 'warn';
  where: string;
  message: string;
}

const TRACKS: Record<string, TrackDef> = { first: TRACK_FIRST, second: TRACK_SECOND };

/** 把 JSON 房间补成运行时可用的 RoomDef */
export function toRoomDef(r: PackRoom, packTrackId?: 'first' | 'second', soundtrack?: PackSoundtrack): RoomDef {
  const custom = soundtrack ? soundtrackToTrack(soundtrack, r.id) : null;
  const track = custom ?? TRACKS[r.trackId ?? packTrackId ?? 'first'] ?? TRACK_FIRST;
  return {
    ...r,
    kind: r.kind ?? 'arena',
    accent: typeof r.accent === 'string' ? Number(r.accent) : (r.accent ?? 0x6ee7ff),
    enemies: r.enemies ?? [],
    waveMode: r.waveMode ?? (r.waves?.length ? 'waves' : 'none'),
    track,
    chapter: r.chapter ?? 1,
    narration: r.narration ?? [],
    lockOnEnter: r.lockOnEnter ?? Boolean(r.waves?.length),
  } as RoomDef;
}

export function soundtrackToTrack(s: PackSoundtrack, key: string): TrackDef | null {
  if (!s || !s.url || !(s.bpm > 0)) return null;
  const bar = (4 * 60) / s.bpm;
  const offset = Math.max(0, s.offsetSec ?? 0);
  const loopStart = Math.max(offset, s.loopStart ?? offset);
  const loopEnd = s.loopEnd && s.loopEnd > loopStart + bar ? s.loopEnd : loopStart + bar * 64;
  return {
    name: s.name ?? `custom:${key}`,
    bpm: s.bpm,
    audioUrl: s.url,
    offsetSec: offset,
    beatsPerBar: 4,
    loopStart,
    loopEnd,
  };
}

export function packToRooms(pack: LevelPack): RoomDef[] {
  return pack.rooms.map((r) => toRoomDef(r, pack.trackId, pack.soundtrack));
}

/** 结构校验：不碰画面，纯数据 */
export function checkPackShape(pack: unknown): { pack: LevelPack | null; issues: PackIssue[] } {
  const issues: PackIssue[] = [];
  const p = pack as LevelPack;
  if (!p || typeof p !== 'object') return { pack: null, issues: [{ level: 'error', where: '-', message: '不是一个关卡包对象' }] };
  if (!p.id || typeof p.id !== 'string') issues.push({ level: 'error', where: '-', message: '缺少 id' });
  if (!Array.isArray(p.rooms) || p.rooms.length === 0) {
    issues.push({ level: 'error', where: '-', message: 'rooms 为空' });
    return { pack: null, issues };
  }
  if (p.rooms.length > 12) issues.push({ level: 'error', where: '-', message: `房间数 ${p.rooms.length} 超过 12` });

  const seen = new Set<string>();
  p.rooms.forEach((r, i) => {
    const at = `房间 ${i + 1}${r?.id ? `(${r.id})` : ''}`;
    if (!r || typeof r !== 'object') {
      issues.push({ level: 'error', where: at, message: '不是对象' });
      return;
    }
    if (!r.id) issues.push({ level: 'error', where: at, message: '缺少 id' });
    else if (seen.has(r.id)) issues.push({ level: 'error', where: at, message: 'id 重复' });
    else seen.add(r.id);
    if (!r.title) issues.push({ level: 'warn', where: at, message: '没有标题（HUD 会显示空）' });

    const [w, h, d] = (r.size ?? []) as [number, number, number];
    if (!(w >= 12 && w <= 80)) issues.push({ level: 'error', where: at, message: `宽 ${w} 超出 12~80` });
    if (!(d >= 12 && d <= 80)) issues.push({ level: 'error', where: at, message: `深 ${d} 超出 12~80` });
    if (!(h >= 6 && h <= 30)) issues.push({ level: 'error', where: at, message: `高 ${h} 超出 6~30` });

    for (const b of r.layout ?? []) {
      const bb = b as LayoutBlock;
      const y0 = bb.y0 ?? 0;
      if (!(bb.w > 0 && bb.d > 0 && bb.h > 0)) issues.push({ level: 'error', where: at, message: '有尺寸为 0 的方块' });
      if (y0 + bb.h > (h ?? 0)) issues.push({ level: 'warn', where: at, message: `方块顶 ${(y0 + bb.h).toFixed(1)}m 穿出天花板` });
      if (Math.abs(bb.x) + bb.w / 2 > w / 2 - 0.2 || Math.abs(bb.z) + bb.d / 2 > d / 2 - 0.2) {
        issues.push({ level: 'warn', where: at, message: '方块顶到墙里了' });
      }
    }
    for (const s of r.stairs ?? []) {
      const st = s as StairDef;
      const rise = st.to - st.from;
      if (Math.abs(rise) < 0.05) {
        issues.push({ level: 'error', where: at, message: '坡道没有落差' });
        continue;
      }
      if (st.len < 1.2) issues.push({ level: 'error', where: at, message: `坡道只有 ${st.len}m 长，太短` });
      // 斜坡靠"每步抬升 ≤0.45m"走上去：坡度超过 45° 就会变成一堵墙
      const slope = Math.abs(rise) / Math.max(0.1, st.len);
      if (slope > 1.0) {
        issues.push({
          level: 'error',
          where: at,
          message: `坡道太陡：${(Math.atan(slope) * 180 / Math.PI).toFixed(0)}°（上限 45°，把长度加长或降低高度）`,
        });
      }
      if (st.to > (h ?? 0) - 0.5) issues.push({ level: 'warn', where: at, message: '坡道顶到天花板' });
    }

    // 有谱面的房间不校波次：两种模式二选一
    const hasChart = Boolean(r.chart && (r.chart.spawns?.length || r.chart.attacks?.length));
    const waves = hasChart ? [] : (r.waves ?? []);
    if (!hasChart && r.waveMode === 'waves' && waves.length === 0) {
      issues.push({ level: 'error', where: at, message: 'waveMode=waves 但没有波次' });
    }
    let total = 0;
    waves.forEach((wv: WaveDef, wi: number) => {
      const n = wv.spawns?.length ?? 0;
      total += n;
      if (n < 1) issues.push({ level: 'error', where: at, message: `第 ${wi + 1} 波没有怪` });
      if (n > 6) issues.push({ level: 'error', where: at, message: `第 ${wi + 1} 波 ${n} 只，超过 6` });
      const purple = (wv.spawns ?? []).filter((s) => s.enemy === 'E4').length;
      if (purple > 2) issues.push({ level: 'error', where: at, message: `第 ${wi + 1} 波紫球 ${purple} 只（上限 2）` });
      for (const s of wv.spawns ?? []) {
        if (Math.abs(s.anchor?.[0] ?? 0) > 1 || Math.abs(s.anchor?.[1] ?? 0) > 1) {
          issues.push({ level: 'warn', where: at, message: '刷怪锚点超出 -1~1（会被推进墙里）' });
        }
        if (!['E1', 'E2', 'E3', 'E4'].includes(s.enemy as EnemyId)) {
          issues.push({ level: 'error', where: at, message: `未知敌人 ${s.enemy}` });
        }
      }
    });
    if (total > 30) issues.push({ level: 'warn', where: at, message: `总刷怪 ${total} 只，偏多` });

    const chart = r.chart;
    if (chart) {
      if (!(chart.endBeat > 0)) issues.push({ level: 'error', where: at, message: '谱面没有长度（endBeat）' });
      if (chart.endBeat % 4 !== 0) issues.push({ level: 'error', where: at, message: `谱面长度 ${chart.endBeat} 拍不是整小节` });
      // 引擎是按"第几拍"派发的：半拍的事件永远不会触发
      const bad = [...chart.spawns, ...chart.attacks].filter((e) => Math.abs(e.beat - Math.round(e.beat)) > 1e-6);
      if (bad.length) issues.push({ level: 'error', where: at, message: `${bad.length} 个谱面事件没落在整拍上（半拍不会被触发）` });
      const over = [...chart.spawns, ...chart.attacks].filter((e) => e.beat >= chart.endBeat);
      if (over.length) issues.push({ level: 'warn', where: at, message: `${over.length} 个事件在曲末之后（不会触发）` });
      if (!chart.spawns.length) issues.push({ level: 'warn', where: at, message: '谱面没有刷怪点' });
    }
  });

  const hasError = issues.some((i) => i.level === 'error');
  return { pack: hasError ? null : (p as LevelPack), issues };
}

/**
 * 可走性校验：把地板切成 0.35m 格子，相邻格高差 ≤0.45m 才连通。
 * 用真实的 Room 碰撞体，所以和游戏里走起来一模一样。
 */
export function checkWalkable(def: RoomDef): PackIssue[] {
  const issues: PackIssue[] = [];
  const at = `房间(${def.id})`;
  // size 是 [宽, 高, 深]：这里只要宽和深（写成 [w, d] 会把高度当深度用）
  const [w, , d] = def.size;
  const room = new Room(def);
  try {
    const CELL = 0.35;
    const STEP = 0.45;
    const nx = Math.floor(w / CELL);
    const nz = Math.floor(d / CELL);
    const heights = new Float32Array(nx * nz);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const p = { x: -w / 2 + (ix + 0.5) * CELL, z: -d / 2 + (iz + 0.5) * CELL };
        heights[iz * nx + ix] = room.world.supportHeight(p as never, 0.3, 99, 0);
      }
    }
    const startIx = Math.round((0 + w / 2) / CELL - 0.5);
    const startIz = Math.round((d / 2 - 3 + d / 2) / CELL - 0.5);
    const seen = new Uint8Array(nx * nz);
    const q: number[] = [startIz * nx + startIx];
    seen[q[0]] = 1;
    while (q.length) {
      const id = q.pop() as number;
      const ix = id % nx;
      const iz = (id - ix) / nx;
      const hc = heights[id];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const jx = ix + dx;
        const jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= nx || jz >= nz) continue;
        const jd = jz * nx + jx;
        if (seen[jd]) continue;
        if (Math.abs(heights[jd] - hc) > STEP) continue;
        seen[jd] = 1;
        q.push(jd);
      }
    }
    const doorIx = startIx;
    const doorIz = Math.round(0.8 / CELL - 0.5);
    if (!seen[doorIz * nx + doorIx]) {
      let farZ = Infinity;
      for (let iz = 0; iz < nz; iz++) {
        for (let ix = 0; ix < nx; ix++) {
          if (seen[iz * nx + ix]) { farZ = Math.min(farZ, -d / 2 + (iz + 0.5) * CELL); break; }
        }
      }
      issues.push({
        level: 'error',
        where: at,
        message: `出生点走不到门：最远只到 z=${Number.isFinite(farZ) ? farZ.toFixed(1) : '?'}（门在 z=${(-d / 2 + 0.8).toFixed(1)}）`,
      });
    }

    // 坡面是否被别的方块压住（最常见：坡道穿进掩体或台体里）
    for (const st of def.stairs ?? []) {
      const rise = st.to - st.from;
      if (Math.abs(rise) < 0.05) continue;
      const dx = st.dir === 'x-' ? -1 : st.dir === 'x+' ? 1 : 0;
      const dz = st.dir === 'z-' ? -1 : st.dir === 'z+' ? 1 : 0;
      for (const k of [0.25, 0.5, 0.75]) {
        const off = st.len * k;
        const x = st.x + dx * off;
        const z = st.z + dz * off;
        const expect = st.from + rise * k;
        const got = room.world.supportHeight({ x, z } as never, 0.2, 99, 0);
        if (got > expect + 0.5) {
          issues.push({
            level: 'error',
            where: at,
            message: `坡面 (${x.toFixed(1)}, ${z.toFixed(1)}) 被别的东西压住了（那里高 ${got.toFixed(1)}m）`,
          });
          break;
        }
      }
    }

    for (const b of def.layout ?? []) {
      if (b.kind !== 'platform') continue;
      const topY = (b.y0 ?? 0) + b.h;
      let ok = false;
      const x0 = Math.ceil((b.x - b.w / 2 + 0.3 + w / 2) / CELL - 0.5);
      const x1 = Math.floor((b.x + b.w / 2 - 0.3 + w / 2) / CELL - 0.5);
      const z0 = Math.ceil((b.z - b.d / 2 + 0.3 + d / 2) / CELL - 0.5);
      const z1 = Math.floor((b.z + b.d / 2 - 0.3 + d / 2) / CELL - 0.5);
      for (let iz = Math.max(0, z0); iz <= Math.min(nz - 1, z1) && !ok; iz++) {
        for (let ix = Math.max(0, x0); ix <= Math.min(nx - 1, x1) && !ok; ix++) {
          const id = iz * nx + ix;
          if (seen[id] && Math.abs(heights[id] - topY) < 0.2) ok = true;
        }
      }
      if (!ok) {
        issues.push({
          level: 'error',
          where: at,
          message: `高台 (${b.x}, ${b.z}) 顶面 ${topY.toFixed(1)}m 上不去：检查楼梯是否贴着台边、是否被别的方块挡住`,
        });
      }
    }
  } finally {
    room.dispose();
  }
  return issues;
}

/** 完整校验：结构 + 可走性 */
export function validatePack(pack: unknown): { pack: LevelPack | null; issues: PackIssue[] } {
  const shape = checkPackShape(pack);
  if (!shape.pack) return shape;
  const issues = [...shape.issues];
  for (const r of shape.pack.rooms) {
    try {
      issues.push(...checkWalkable(toRoomDef(r, shape.pack.trackId, shape.pack.soundtrack)));
    } catch (e) {
      issues.push({ level: 'error', where: `房间(${r.id})`, message: `无法构建：${String(e)}` });
    }
  }
  const hasError = issues.some((i) => i.level === 'error');
  return { pack: hasError ? null : shape.pack, issues };
}

export const ENEMY_LABEL: Record<string, string> = {
  E1: '白球 · 一枪碎',
  E2: '红球 · 停下才可打',
  E3: '蓝球 · 点半拍',
  E4: '紫球 · 四球链',
};

export const VISTA_LABEL: Record<VistaKind, string> = {
  ring: '巨环',
  spires: '塔林',
  city: '城市',
  none: '无',
};
