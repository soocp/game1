/**
 * Tutorial —— 第 0 关的新手教程
 *
 * 设计原则（v2）：
 * 1. **跟着房间走**：每一步只在"它对应的房间"里出现，不会出现"你在打第一间、卡片却在教你格挡"。
 * 2. **不卡人**：每一步都有 ttl，时间到了自动放行；玩家没做到也照样往下走。
 * 3. **不改操作**：不弹窗、不锁输入，只在左侧显示一张小卡片。
 */
import type { HUD } from './HUD';

export type TutorialEvent = 'move' | 'look' | 'shoot' | 'sync' | 'kill' | 'dash' | 'clear' | 'parry';

interface Step {
  id: TutorialEvent;
  /** 只在这些房间显示 */
  rooms: string[];
  key: string;
  text: string;
  /** 秒：到点自动过 */
  ttl: number;
}

const STEPS: Step[] = [
  { id: 'move', rooms: ['hub'], key: 'W A S D', text: '先往前走两步。', ttl: 10 },
  { id: 'look', rooms: ['hub'], key: '鼠标', text: '转个身。门在北边。', ttl: 10 },
  { id: 'shoot', rooms: ['A'], key: '左键', text: '白球出来了。对着它开枪。', ttl: 18 },
  { id: 'sync', rooms: ['A'], key: '拍点', text: '准星外的圈收到最小再开枪。', ttl: 20 },
  { id: 'kill', rooms: ['A'], key: '左键', text: '把它打碎。打碎才算数。', ttl: 20 },
  { id: 'dash', rooms: ['A', 'B', 'C'], key: 'Shift', text: '冲一段。冲刺时打不到你。', ttl: 18 },
  { id: 'clear', rooms: ['A'], key: '清场', text: '清完这一间，门才会开。', ttl: 40 },
  { id: 'parry', rooms: ['B', 'C', 'D'], key: '右键', text: '红线扫过来时格挡，能弹回最近那只。', ttl: 30 },
];

/** 给自检用的只读副本 */
export const TUTORIAL_STEPS: ReadonlyArray<Readonly<Step>> = STEPS;

export class Tutorial {
  private hud: HUD;
  private done = new Set<TutorialEvent>();
  private roomId = '';
  private shownId: TutorialEvent | null = null;
  private ttlLeft = 0;
  private finished = false;
  enabled = true;

  constructor(hud: HUD) {
    this.hud = hud;
  }

  reset(): void {
    this.done.clear();
    this.finished = false;
    this.shownId = null;
    this.ttlLeft = 0;
    this.hud.setTutorial(null);
  }

  setEnabled(v: boolean): void {
    this.enabled = v;
    if (!v) this.hud.setTutorial(null);
  }

  /** 换房间：重新决定这张卡片该不该出现 */
  enterRoom(id: string): void {
    this.roomId = id;
    this.shownId = null;
    this.render();
  }

  /** 每帧：显示中的那一步开始倒计时，到点自动过 */
  update(dt: number): void {
    if (!this.enabled || this.finished) return;
    const step = this.currentStep();
    if (!step) {
      if (this.shownId) {
        this.shownId = null;
        this.hud.setTutorial(null);
      }
      return;
    }
    if (this.shownId !== step.id) {
      this.shownId = step.id;
      this.ttlLeft = step.ttl;
      this.push(step);
      return;
    }
    this.ttlLeft -= dt;
    if (this.ttlLeft <= 0) {
      this.done.add(step.id);
      this.shownId = null;
    }
  }

  /** 当前该显示的步骤（按顺序取第一个"没做完且当前房间要教"的） */
  private currentStep(): Step | null {
    return STEPS.find((s) => !this.done.has(s.id) && s.rooms.includes(this.roomId)) ?? null;
  }

  get index(): number {
    return STEPS.findIndex((s) => !this.done.has(s.id));
  }

  get total(): number {
    return STEPS.length;
  }

  get complete(): boolean {
    return this.index < 0;
  }

  get doneCount(): number {
    return this.done.size;
  }

  notify(e: TutorialEvent): void {
    if (!this.enabled || this.finished) return;
    if (this.done.has(e)) return;
    if (!STEPS.some((s) => s.id === e)) return;
    this.done.add(e);
    this.shownId = null;
    this.render();
  }

  private render(): void {
    if (!this.enabled) {
      this.hud.setTutorial(null);
      return;
    }
    if (STEPS.every((s) => this.done.has(s.id))) {
      if (!this.finished) {
        this.finished = true;
        this.hud.setTutorial(null);
        this.hud.toast('教程结束 · 门口在等你', 2200);
      }
      return;
    }
    const step = this.currentStep();
    if (!step) {
      this.hud.setTutorial(null);
      return;
    }
    this.push(step);
  }

  private push(step: Step): void {
    // 编号用"第几课"，不是"做完几个"：跳过的步骤不会让编号错位
    this.hud.setTutorial({
      n: STEPS.indexOf(step) + 1,
      total: STEPS.length,
      key: step.key,
      text: step.text,
    });
  }
}
