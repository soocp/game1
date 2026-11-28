/**
 * 全局类型与数据契约
 * 对应《敌人机制设计.md》的统一判定框架：瞄准方式 × 血条规则拆成独立字段
 */

export type AimType = 'Single' | 'TrackAndStop' | 'RapidClick' | 'Chain';
export type HPType = 'Bar' | 'WindowBar' | 'Count' | 'Segmented';
export type JudgeTier = 'Perfect' | 'Great' | 'Good' | 'Miss';
export type EnemyId = 'E1' | 'E2' | 'E3' | 'E4';
export type Difficulty = 'low' | 'mid' | 'high';

/** 判定时间窗（毫秒），见改造清单 J-0 */
export const JUDGE_WIN = {
  /** 判定容差（早/晚对称：抢拍不再额外惩罚） */
  Perfect: 45, Great: 85, Good: 130,
} as const;

/** 判定精度四档伤害倍率（策划案 §4 / §9） */
export const JUDGE_MULTIPLIER: Record<JudgeTier, number> = {
  Perfect: 1.2,
  Great: 1.0,
  Good: 0.7,
  Miss: 0,
};

/** 敌人数据表一行（UDataTable 等价物） */
export interface EnemyDef {
  id: EnemyId;
  name: string;
  form: 'WhiteSphere' | 'RedSphere' | 'BlueSphere' | 'ChainSpheres';
  aimType: AimType;
  hpType: HPType;
  hitRadius: number; // 世界单位下的判定半径
  maxHp: number; // Bar / WindowBar 用
  stopWindow: number; // E2 静止可击碎时长（秒）
  clickCount: number; // E3 初始点击数
  chainLength: number; // E4 球数量
  chainWindow: number; // E4 连线窗口（秒）
  color: number; // 功能色
  label: string;
}

export const ENEMY_TABLE: Record<EnemyId, EnemyDef> = {
  E1: {
    id: 'E1', name: '白球型', form: 'WhiteSphere', aimType: 'Single', hpType: 'Bar',
    hitRadius: 0.74, maxHp: 100, stopWindow: 0, clickCount: 0, chainLength: 0, chainWindow: 0,
    color: 0xffffff, label: '定位 · 单发',
  },
  E2: {
    id: 'E2', name: '红圆球型', form: 'RedSphere', aimType: 'TrackAndStop', hpType: 'WindowBar',
    hitRadius: 0.62, maxHp: 100, stopWindow: 1.2, clickCount: 0, chainLength: 0, chainWindow: 0,
    color: 0xff3355, label: '追踪 · 时机',
  },
  E3: {
    id: 'E3', name: '蓝圆球型', form: 'BlueSphere', aimType: 'RapidClick', hpType: 'Count',
    hitRadius: 0.78, maxHp: 0, stopWindow: 0, clickCount: 5, chainLength: 0, chainWindow: 0,
    color: 0x35a7ff, label: '连点 · 读谱',
  },
  E4: {
    id: 'E4', name: '圆球长条型', form: 'ChainSpheres', aimType: 'Chain', hpType: 'Segmented',
    hitRadius: 0.6, maxHp: 0, stopWindow: 0, clickCount: 0, chainLength: 4, chainWindow: 2.0,
    color: 0xa855f7, label: '顺序 · 轨迹',
  },
};

/**
 * 谱面事件：所有刷怪点 / 攻击点都锚定 beat，禁止用 DeltaTime 累加（策划案最高优先级判据）
 */
export interface ChartSpawn {
  beat: number;
  enemy: EnemyId;
  /** 显式允许落在弱拍（默认 false，lint 会拦） */
  onBeat?: boolean;
  /** 谱面位置（-1~1 的归一化坐标，房间按尺寸换算） */
  anchor?: [number, number];
}
export interface ChartAttack {
  beat: number;
  /** 束数：高难度多束扇形扫射 */
  beams?: number;
}
export interface ChartSection {
  beat: number;
  name: string;
  /** 段落切换驱动灯条色 / 音乐层开关 */
  accent?: number;
}
export interface Chart {
  spawns: ChartSpawn[];
  attacks: ChartAttack[];
  sections: ChartSection[];
  endBeat: number;
  /** 判定网格：每拍几格（2 = 八分音符，4 = 十六分音符） */
  grid?: 2 | 4;
}

export interface TrackDef {
  name: string;
  bpm: number;
  /** 音频文件（public 下） */
  audioUrl: string;
  /** 第 0 拍在音频里的秒数（实测首拍） */
  offsetSec: number;
  /** 每小节拍数 */
  beatsPerBar: number;
  /** 循环区间（秒，必须 bar 对齐） */
  loopStart: number;
  loopEnd: number;
}

/**
 * 关卡布局块（声明式）：房间几何 = 外壳 + 一组轴对齐盒子 + 台阶
 * 掩体会同时注册为碰撞体与激光遮挡体，所以数值就是玩法。
 */
export interface LayoutBlock {
  x: number;
  z: number;
  w: number;
  d: number;
  /** 块高（从 y0 往上） */
  h: number;
  /** 底面高度，默认 0（0 = 从地板长出来） */
  y0?: number;
  /** cover = 掩体（矮墙/箱体）/ wall = 高墙隔断 / platform = 台面 */
  kind?: 'cover' | 'wall' | 'platform';
  /** 顶面灯条颜色（默认用房间 accent） */
  accent?: number;
}

/** 一段直跑台阶（每级 ≤0.42m，玩家 stepUp 0.45 上得去） */
export interface StairDef {
  x: number;
  z: number;
  w: number;
  /** 走向：从哪一头起步 */
  dir: 'z-' | 'z+' | 'x-' | 'x+';
  /** 长度（米） */
  len: number;
  from: number;
  to: number;
}

/**
 * Ultrakill 式波次：一波清完 → 下一波在下一小节刷。
 * 不写死 beat，节奏交给「你打得多快」；写死会让全场变成背谱。
 */
export interface WaveDef {
  spawns: { enemy: EnemyId; anchor: [number, number] }[];
  /** 波名（可选，刷出时飘一下） */
  label?: string;
}

/** 巨构背景样式（房间外壳之外，只做观感） */
export type VistaKind = 'ring' | 'spires' | 'city' | 'none';

export interface RoomDef {
  id: string;
  title: string;
  kind: 'hub' | 'arena' | 'supply' | 'corridor' | 'boss' | 'terminal' | 'gate';
  size: [number, number, number]; // 宽 x 高 x 深
  accent: number;
  enemies: EnemyId[];
  waveMode: 'chart' | 'instant' | 'none' | 'waves';
  track?: TrackDef;
  /** 本房从音频第几秒开始（bar 对齐） */
  musicAtSec?: number;
  /** 进房预卷小节数（默认 1；大厅 0） */
  preRollBars?: number;
  chart?: Chart;
  /** 波次（waveMode === 'waves'） */
  waves?: WaveDef[];
  /** 房间布局块 / 台阶 */
  layout?: LayoutBlock[];
  stairs?: StairDef[];
  /** 巨构背景 */
  vista?: VistaKind;
  /** 哪面墙开大口看风景（碰撞仍封闭） */
  openSide?: 'x-' | 'x+' | 'z+' | 'z-';
  /** 章节：0/undefined = 试玩教程，1 = 第一章「环形城」 */
  chapter?: number;
  narration: string[];
  /** 需要清场才开门 */
  lockOnEnter: boolean;
}
