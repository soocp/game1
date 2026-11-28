/** 编辑器内部用的最小房间形状（避免和 LevelPack 互相 import 成环） */
export type { Chart, EnemyId } from '../core/Types';

export interface PackRoomLike {
  chart?: import('../core/Types').Chart;
  waveMode?: 'chart' | 'waves' | 'instant' | 'none';
  waves?: { spawns: unknown[] }[];
}
