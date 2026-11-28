/**
 * 关卡数据（改造清单 G 阶段：所有事件落在小节网格上）
 *
 * 音乐换成实测的真实曲目：
 *   BPM 120.00 / 首拍 0.04s / 4-4 拍 / 小节 2.000s / 全长 133.54s
 *   前 16s 是安静引子，16s 后进鼓；循环区间 [16.04, 128.04] = 56 小节，整小节对齐。
 * 每房从音频的不同小节进入，因此"换房"= 换段落，而不是换曲子。
 */
import type { Chart, ChartAttack, ChartSection, ChartSpawn, EnemyId, RoomDef, TrackDef } from '../core/Types';

/**
 * 第一关的曲子 —— Echoes of Lumen · Techno Music Energetic Electro（免版税）
 * 实测：BPM 130.83 / 首拍 0.388s / 小节 1.8344s / 全长 149.78s
 * 从第 4 小节（7.726s）开始放，循环 48 小节（88s）。
 * 曲长 149.8s 偏短，循环段压到 48 小节（88s），避免 BPM 的微小误差在长循环里累积成错拍。
 */
export const TRACK_FIRST: TrackDef = {
  name: 'level 01 · lumen',
  bpm: 130.83,
  audioUrl: './audio/track2.mp3',
  offsetSec: 0.388,
  beatsPerBar: 4,
  loopStart: 7.726,
  loopEnd: 95.779,
};

/**
 * 第二关（环形城）的曲子：原来那首 120 BPM 合成器。
 * 换曲只发生在章节交界（气闸房），房间内部永远不重启音乐。
 */
export const TRACK_SECOND: TrackDef = {
  name: 'tutorial · synthwave',
  bpm: 120,
  audioUrl: './audio/track.mp3',
  offsetSec: 0.04,
  beatsPerBar: 4,
  loopStart: 16.04,
  loopEnd: 128.04,
};

/** 兼容旧名（脚本/心算还在用） */
export const TRACK = TRACK_SECOND;
export const TRACK2 = TRACK_FIRST;

const BAR = (TRACK.beatsPerBar * 60) / TRACK.bpm; // 2.000s

/** bar 对齐：把秒数吸附到最近的整小节（相对首拍） */
export function barAligned(sec: number): number {
  const k = Math.round((sec - TRACK.offsetSec) / BAR);
  return TRACK.offsetSec + k * BAR;
}

/** 任意曲目的 bar 对齐 */
export function barAlignedOn(sec: number, track: TrackDef): number {
  const bar = (track.beatsPerBar * 60) / track.bpm;
  const k = Math.round((sec - track.offsetSec) / bar);
  return track.offsetSec + k * bar;
}

interface ChartOpts {
  spawns: [number, EnemyId, number, number][]; // beat, id, x(-1..1), z(-1..1)
  /** 平均多少秒打一轮（默认 2s）；会吸附到 {2,4,8} 拍 */
  attackEverySec?: number;
  endBeat: number;
  grid?: 2 | 4;
  sections?: ChartSection[];
}

/** 攻击周期只允许 2/4/8 拍（小节整除），且尽量接近 2 秒 */
function pickEveryBeats(sec: number, bpm: number): number {
  const spb = 60 / bpm;
  const want = sec / spb;
  let best = 4;
  let bestErr = Infinity;
  for (const cand of [2, 4, 8]) {
    const err = Math.abs(cand - want);
    if (err < bestErr) {
      bestErr = err;
      best = cand;
    }
  }
  return best;
}

function chart(o: ChartOpts): Chart {
  const spawns: ChartSpawn[] = o.spawns.map(([beat, enemy, x, z]) => ({ beat, enemy, anchor: [x, z] }));

  const everyBeats = pickEveryBeats(o.attackEverySec ?? 2, TRACK.bpm);
  const firstSpawn = o.spawns.length ? Math.min(...o.spawns.map((x) => x[0])) : 0;
  const start = firstSpawn + everyBeats;

  const attacks: ChartAttack[] = [];
  for (let b = start; b < o.endBeat; b += everyBeats) attacks.push({ beat: b, beams: 1 });

  return {
    spawns,
    attacks,
    sections: o.sections ?? [{ beat: 0, name: 'MAIN' }],
    endBeat: o.endBeat,
    grid: o.grid ?? 2,
  };
}

export const ROOMS: RoomDef[] = [
  {
    id: 'hub',
    title: '入口大厅',
    kind: 'hub',
    size: [20, 9, 28],
    accent: 0xffffff,
    enemies: [],
    waveMode: 'none',
    track: TRACK_SECOND,
    musicAtSec: TRACK_SECOND.loopStart,
    preRollBars: 0,
    lockOnEnter: false,
    narration: ['这地方我熟。', '你别乱摸。摸了也没事。就是脏。'],
  },
  {
    id: 'A',
    title: '竞技场 A · 白球',
    kind: 'arena',
    size: [26, 10, 26],
    accent: 0xffffff,
    enemies: ['E1'],
    waveMode: 'chart',
    track: TRACK_SECOND,
    musicAtSec: 16.04,
    lockOnEnter: true,
    chart: chart({
      spawns: [[8, 'E1', -0.45, -0.5], [20, 'E1', 0.45, -0.55], [32, 'E1', 0, -0.2]],
      endBeat: 64,
      sections: [{ beat: 0, name: 'TEACH' }],
    }),
    narration: ['先来软的。', '那只白的。瞄中间。'],
  },
  {
    id: 'corridor1',
    title: '通道',
    kind: 'corridor',
    size: [8, 6, 34],
    accent: 0xffffff,
    enemies: [],
    waveMode: 'none',
    track: TRACK_SECOND,
    musicAtSec: 24.04,
    lockOnEnter: false,
    narration: ['走到头就是下一间。', '别停太久。我不爱这儿。'],
  },
  {
    id: 'B',
    title: '竞技场 B · 红球',
    kind: 'arena',
    size: [26, 10, 26],
    accent: 0xff3355,
    enemies: ['E2'],
    waveMode: 'chart',
    track: TRACK_SECOND,
    musicAtSec: 32.04,
    lockOnEnter: true,
    chart: chart({
      spawns: [[8, 'E2', -0.5, -0.35], [20, 'E2', 0.5, -0.3], [36, 'E2', 0, -0.6]],
      endBeat: 72,
      sections: [{ beat: 0, name: 'TRACK' }],
    }),
    narration: ['红的那只。它跑。', '等它停住再打。'],
  },
  {
    id: 'C',
    title: '竞技场 C · 蓝球',
    kind: 'arena',
    size: [26, 10, 26],
    accent: 0x35a7ff,
    enemies: ['E3'],
    waveMode: 'chart',
    track: TRACK_SECOND,
    musicAtSec: 40.04,
    lockOnEnter: true,
    chart: chart({
      spawns: [[8, 'E3', -0.45, -0.4], [24, 'E3', 0.45, -0.5], [40, 'E3', 0, -0.25]],
      endBeat: 80,
      sections: [{ beat: 0, name: 'COUNT' }],
    }),
    narration: ['蓝的。身上有数。', '点它。点到零。'],
  },
  {
    id: 'D',
    title: '竞技场 D · 链球',
    kind: 'arena',
    size: [28, 10, 28],
    accent: 0xa855f7,
    enemies: ['E4'],
    waveMode: 'chart',
    track: TRACK_SECOND,
    musicAtSec: 48.04,
    lockOnEnter: true,
    chart: chart({
      spawns: [[8, 'E4', -0.3, -0.45], [28, 'E4', 0.35, -0.4]],
      endBeat: 88,
      sections: [{ beat: 0, name: 'CHAIN' }],
    }),
    narration: ['这一串。', '从一打到最后一个。不能跳。'],
  },
  {
    id: 'supply',
    title: '补给房',
    kind: 'supply',
    size: [16, 8, 16],
    accent: 0x35a7ff,
    enemies: [],
    waveMode: 'none',
    track: TRACK_SECOND,
    musicAtSec: 56.04,
    lockOnEnter: false,
    narration: ['到了。别急。'],
  },
  {
    id: 'boss',
    title: 'BOSS · 最后一间',
    kind: 'boss',
    size: [34, 12, 34],
    accent: 0xffffff,
    enemies: ['E1', 'E2', 'E3', 'E4'],
    waveMode: 'chart',
    track: TRACK_SECOND,
    musicAtSec: 64.04,
    lockOnEnter: true,
    chart: chart({
      // 压轴：每 2 拍一轮（1 秒）
      attackEverySec: 1,
      // 四种怪按节奏交替进场（不是 1→2→3→4 分段），句法上每 2 小节一组
      spawns: [
        [8, 'E1', -0.5, -0.45], [8, 'E2', 0.5, -0.45],
        [16, 'E3', 0.35, -0.6], [16, 'E1', -0.35, -0.3],
        [24, 'E4', 0, -0.5], [24, 'E2', -0.55, -0.25],
        [32, 'E1', 0.55, -0.3], [32, 'E3', -0.45, -0.6],
        [40, 'E2', 0.3, -0.5], [40, 'E4', -0.3, -0.7],
        [48, 'E3', 0, -0.35], [48, 'E1', 0.5, -0.55],
      ],
      endBeat: 160,
      grid: 4,
      sections: [
        { beat: 0, name: 'PHASE I', accent: 0xffffff },
        { beat: 40, name: 'PHASE II', accent: 0xff3355 },
        { beat: 72, name: 'PHASE III', accent: 0x35a7ff },
        { beat: 104, name: 'PHASE IV', accent: 0xa855f7 },
        { beat: 144, name: 'FINAL', accent: 0xffffff },
      ],
    }),
    narration: ['四个都在里头。', '打完这间。就剩一扇门。'],
  },
  // ---------- 衔接：气闸（教程结束 → 第一关） ----------
  {
    id: 'gate',
    title: '气闸 · 下行',
    kind: 'gate',
    size: [24, 13, 46],
    accent: 0x9fb6ff,
    chapter: 1,
    enemies: [],
    waveMode: 'none',
    track: TRACK_FIRST,
    musicAtSec: 7.726,
    preRollBars: 1,
    lockOnEnter: false,
    openSide: 'x-',
    vista: 'spires',
    layout: [
      { x: 0, z: 6, w: 10, d: 1.4, h: 1.1, kind: 'cover' },
      { x: -7, z: -2, w: 2.2, d: 8, h: 2.2, kind: 'cover' },
      { x: 7, z: -2, w: 2.2, d: 8, h: 2.2, kind: 'cover' },
      { x: 0, z: -14, w: 12, d: 1.4, h: 1.0, kind: 'cover' },
    ],
    narration: [],
  },

  // ---------- 第一关：环形城（4 房） ----------
  {
    id: 'n1',
    title: '第一关 1/4 · 外环落点',
    kind: 'arena',
    size: [46, 15, 52],
    accent: 0x6ee7ff,
    chapter: 1,
    enemies: ['E1', 'E2', 'E3'],
    waveMode: 'waves',
    track: TRACK_FIRST,
    musicAtSec: 9.5604,
    lockOnEnter: true,
    openSide: 'x-',
    vista: 'ring',
    layout: [
      // 中央大箱：最稳的一块掩体，但只有一面能躲
      { x: 0, z: -3, w: 7, d: 3.2, h: 2.4, kind: 'cover' },
      // 两侧长掩体，逼玩家在两条道之间切
      { x: -9, z: 3, w: 2.6, d: 13, h: 2.0, kind: 'cover' },
      { x: 9, z: 3, w: 2.6, d: 13, h: 2.0, kind: 'cover' },
      // 前沿掩体（挡住正面直射，但侧翼还是空的）
      { x: -5, z: -15, w: 5, d: 2.2, h: 2.2, kind: 'cover' },
      { x: 6, z: -17, w: 4, d: 2.2, h: 2.6, kind: 'cover' },
      // 两侧高台（上台后视野好，但没有掩体）
      { x: -15, z: -8, w: 9, d: 16, h: 1.6, kind: 'platform' },
      { x: 15, z: -8, w: 9, d: 16, h: 1.6, kind: 'platform' },
      // 高台上的小挡墙
      { x: -15, z: -15, w: 8, d: 1.2, h: 1.0, kind: 'cover', y0: 1.6 },
      { x: 15, z: -15, w: 8, d: 1.2, h: 1.0, kind: 'cover', y0: 1.6 },
    ],
    stairs: [
      { x: -15, z: 5.5, w: 4.4, dir: 'z-', len: 5.5, from: 0, to: 1.6 },
      { x: 15, z: 5.5, w: 4.4, dir: 'z-', len: 5.5, from: 0, to: 1.6 },
    ],
    waves: [
      {
        spawns: [
          { enemy: 'E1', anchor: [-0.5, -0.4] },
          { enemy: 'E1', anchor: [0.5, -0.4] },
          { enemy: 'E2', anchor: [0, -0.7] },
        ],
      },
      {
        spawns: [
          { enemy: 'E1', anchor: [-0.75, 0.35] },
          { enemy: 'E1', anchor: [0.75, 0.35] },
          { enemy: 'E2', anchor: [-0.3, -0.5] },
          { enemy: 'E3', anchor: [0.3, -0.2] },
        ],
      },
      {
        spawns: [
          { enemy: 'E2', anchor: [-0.55, -0.2] },
          { enemy: 'E1', anchor: [0.55, -0.6] },
          { enemy: 'E3', anchor: [0, 0.45] },
        ],
      },
      {
        spawns: [
          { enemy: 'E1', anchor: [-0.6, 0.45] },
          { enemy: 'E1', anchor: [0.6, 0.45] },
          { enemy: 'E2', anchor: [0.05, -0.85] },
          { enemy: 'E3', anchor: [-0.2, -0.3] },
        ],
      },
    ],
    narration: [],
  },
  {
    id: 'n2',
    title: '第一关 2/4 · 掩体阵列',
    kind: 'arena',
    size: [50, 16, 54],
    accent: 0xffb454,
    chapter: 1,
    enemies: ['E1', 'E2', 'E3'],
    waveMode: 'waves',
    track: TRACK_FIRST,
    musicAtSec: 11.3949,
    lockOnEnter: true,
    openSide: 'z+',
    vista: 'spires',
    layout: [
      // 一道半场隔断：把房间切成"里面"和"外面"
      { x: -3, z: -6, w: 26, d: 1.3, h: 3.8, kind: 'wall' },
      { x: 16, z: -6, w: 10, d: 1.3, h: 3.8, kind: 'wall' },
      // 隔断两侧各一堆箱体
      { x: -8, z: 6, w: 3.4, d: 3.4, h: 2.2, kind: 'cover' },
      { x: -8, z: -12, w: 3.4, d: 3.4, h: 2.2, kind: 'cover' },
      { x: 8, z: 6, w: 3.4, d: 3.4, h: 2.2, kind: 'cover' },
      { x: 8, z: -12, w: 3.4, d: 3.4, h: 2.2, kind: 'cover' },
      { x: 0, z: 0, w: 2.6, d: 2.6, h: 2.8, kind: 'cover' },
      // 左右高台 + 台上挡墙
      { x: -20, z: 2, w: 7, d: 18, h: 2.2, kind: 'platform' },
      { x: 20, z: 2, w: 7, d: 18, h: 2.2, kind: 'platform' },
      { x: -20, z: -4, w: 6, d: 1.2, h: 1.0, kind: 'cover', y0: 2.2 },
      { x: 20, z: -4, w: 6, d: 1.2, h: 1.0, kind: 'cover', y0: 2.2 },
    ],
    stairs: [
      { x: -20, z: 17.5, w: 4.2, dir: 'z-', len: 6.5, from: 0, to: 2.2 },
      { x: 20, z: 17.5, w: 4.2, dir: 'z-', len: 6.5, from: 0, to: 2.2 },
    ],
    waves: [
      {
        spawns: [
          { enemy: 'E1', anchor: [-0.6, -0.5] },
          { enemy: 'E1', anchor: [0.6, -0.5] },
          { enemy: 'E2', anchor: [0, -0.8] },
        ],
      },
      {
        spawns: [
          { enemy: 'E1', anchor: [-0.8, 0.25] },
          { enemy: 'E2', anchor: [0.3, -0.3] },
          { enemy: 'E2', anchor: [-0.3, -0.3] },
          { enemy: 'E1', anchor: [0.8, 0.25] },
        ],
      },
      {
        spawns: [
          { enemy: 'E3', anchor: [-0.4, -0.6] },
          { enemy: 'E1', anchor: [0.4, 0.4] },
          { enemy: 'E2', anchor: [0.1, -0.1] },
        ],
      },
      {
        spawns: [
          { enemy: 'E2', anchor: [0.65, 0.4] },
          { enemy: 'E3', anchor: [-0.3, -0.7] },
          { enemy: 'E1', anchor: [0.15, -0.15] },
          { enemy: 'E1', anchor: [-0.65, 0.4] },
        ],
      },
    ],
    narration: [],
  },
  {
    id: 'n3',
    title: '第一关 3/4 · 折线深井',
    kind: 'arena',
    size: [32, 17, 64],
    accent: 0x62e0a0,
    chapter: 1,
    enemies: ['E1', 'E2', 'E3', 'E4'],
    waveMode: 'waves',
    track: TRACK_FIRST,
    musicAtSec: 13.2293,
    lockOnEnter: true,
    openSide: 'x+',
    vista: 'city',
    layout: [
      // 交错隔断：一路之字形绕进去，不是直线走廊
      { x: -6, z: 10, w: 19, d: 1.3, h: 6, kind: 'wall' },
      { x: 6, z: -4, w: 19, d: 1.3, h: 6, kind: 'wall' },
      { x: -6, z: -18, w: 19, d: 1.3, h: 6, kind: 'wall' },
      { x: 6, z: -30, w: 17, d: 1.3, h: 5, kind: 'wall' },
      // 每个拐角给一块掩体，绕的时候有东西可躲
      { x: 11, z: 15, w: 3, d: 3, h: 2.2, kind: 'cover' },
      { x: -11, z: 2, w: 3, d: 3, h: 2.2, kind: 'cover' },
      { x: 11, z: -12, w: 3, d: 3, h: 2.2, kind: 'cover' },
      { x: -11, z: -24, w: 3, d: 3, h: 2.2, kind: 'cover' },
      // 侧边平台：站高了能跨过矮墙看，但也更显眼
      { x: -13, z: -8, w: 4, d: 10, h: 1.4, kind: 'platform' },
      { x: 13, z: -24, w: 4, d: 10, h: 1.4, kind: 'platform' },
    ],
    stairs: [
      { x: -13, z: 1, w: 3.6, dir: 'z-', len: 4, from: 0, to: 1.4 },
      { x: 13, z: -15, w: 3.6, dir: 'z-', len: 4, from: 0, to: 1.4 },
    ],
    waves: [
      {
        spawns: [
          { enemy: 'E2', anchor: [-0.5, 0.35] },
          { enemy: 'E1', anchor: [0.6, -0.35] },
          { enemy: 'E1', anchor: [-0.8, 0.1] },
        ],
      },
      {
        spawns: [
          { enemy: 'E3', anchor: [0.05, -0.6] },
          { enemy: 'E1', anchor: [-0.8, 0.15] },
          { enemy: 'E1', anchor: [0.8, 0.15] },
          { enemy: 'E2', anchor: [0.2, 0.45] },
        ],
      },
      {
        spawns: [
          { enemy: 'E4', anchor: [0, -0.75] },
          { enemy: 'E1', anchor: [-0.6, 0.45] },
          { enemy: 'E2', anchor: [0.5, -0.2] },
        ],
      },
      {
        spawns: [
          { enemy: 'E4', anchor: [0.3, 0.2] },
          { enemy: 'E3', anchor: [-0.5, 0.6] },
          { enemy: 'E2', anchor: [0.1, -0.5] },
          { enemy: 'E1', anchor: [0, -0.9] },
        ],
      },
    ],
    narration: [],
  },
  {
    id: 'n4',
    title: '第一关 4/4 · 核心井',
    kind: 'arena',
    size: [56, 20, 56],
    accent: 0xffffff,
    chapter: 1,
    enemies: ['E1', 'E2', 'E3', 'E4'],
    waveMode: 'waves',
    track: TRACK_FIRST,
    musicAtSec: 15.0637,
    lockOnEnter: true,
    openSide: 'x+',
    vista: 'ring',
    layout: [
      // 中心方尖碑：绕它打，视线永远被切一半
      { x: 0, z: -8, w: 9, d: 9, h: 7, kind: 'wall' },
      { x: 0, z: -8, w: 11, d: 11, h: 0.8, kind: 'platform' },
      // 四角巨柱（同时是掩体）
      { x: -17, z: 4, w: 2.6, d: 2.6, h: 3.2, kind: 'cover' },
      { x: 17, z: 4, w: 2.6, d: 2.6, h: 3.2, kind: 'cover' },
      { x: -17, z: -20, w: 2.6, d: 2.6, h: 3.2, kind: 'cover' },
      { x: 17, z: -20, w: 2.6, d: 2.6, h: 3.2, kind: 'cover' },
      // 环心一圈矮掩体
      { x: -13, z: -8, w: 2.2, d: 6, h: 2.0, kind: 'cover' },
      { x: 13, z: -8, w: 2.2, d: 6, h: 2.0, kind: 'cover' },
      { x: 0, z: 2, w: 8, d: 2.2, h: 2.0, kind: 'cover' },
      // 两侧台地：绕场追击用
      { x: -22, z: -8, w: 8, d: 22, h: 2.6, kind: 'platform' },
      { x: 22, z: -8, w: 8, d: 22, h: 2.6, kind: 'platform' },
    ],
    stairs: [
      { x: -22, z: 10.5, w: 4.6, dir: 'z-', len: 7.5, from: 0, to: 2.6 },
      { x: 22, z: 10.5, w: 4.6, dir: 'z-', len: 7.5, from: 0, to: 2.6 },
      { x: 0, z: 0.1, w: 5, dir: 'z-', len: 2.6, from: 0, to: 0.8 },
    ],
    waves: [
      {
        spawns: [
          { enemy: 'E1', anchor: [-0.6, -0.3] },
          { enemy: 'E1', anchor: [0.6, -0.3] },
          { enemy: 'E2', anchor: [0, -0.7] },
        ],
      },
      {
        spawns: [
          { enemy: 'E3', anchor: [-0.7, 0.35] },
          { enemy: 'E2', anchor: [0.7, 0.35] },
          { enemy: 'E1', anchor: [0.2, -0.2] },
          { enemy: 'E1', anchor: [-0.2, -0.2] },
        ],
      },
      {
        spawns: [
          { enemy: 'E1', anchor: [-0.4, -0.6] },
          { enemy: 'E1', anchor: [0.4, -0.6] },
          { enemy: 'E3', anchor: [0, 0.55] },
          { enemy: 'E2', anchor: [0.7, -0.2] },
        ],
      },
      {
        spawns: [
          { enemy: 'E4', anchor: [-0.5, -0.45] },
          { enemy: 'E2', anchor: [0.5, -0.45] },
          { enemy: 'E1', anchor: [0, 0.65] },
          { enemy: 'E1', anchor: [-0.7, 0.4] },
        ],
      },
      {
        spawns: [
          { enemy: 'E4', anchor: [0.55, 0.2] },
          { enemy: 'E4', anchor: [-0.55, 0.2] },
          { enemy: 'E1', anchor: [0, -0.85] },
          { enemy: 'E2', anchor: [0.2, 0.6] },
          { enemy: 'E3', anchor: [-0.3, -0.2] },
        ],
      },
    ],
    narration: [],
  },

  {
    id: 'terminal',
    title: '空房间',
    kind: 'terminal',
    size: [18, 8, 24],
    accent: 0xffffff,
    chapter: 1,
    enemies: [],
    waveMode: 'none',
    track: TRACK_FIRST,
    musicAtSec: 16.8982,
    preRollBars: 0,
    lockOnEnter: false,
    narration: [],
  },
];

/** 章节标题（过场卡） */
export const CHAPTER_TITLES: Record<number, { eyebrow: string; title: string; sub: string }> = {
  0: { eyebrow: 'LEVEL 00 · 教程', title: '回声终点', sub: '四个房间 · 一套节拍 · 先学再打' },
  1: { eyebrow: 'LEVEL 01', title: '环形城', sub: '四层 · 掩体 · 深井' },
};

export function roomIndexById(id: string): number {
  return ROOMS.findIndex((r) => r.id === id);
}
