/**
 * Story —— 旁白系统
 *
 * 人设（《史丹利的寓言》式）：一个第三人称的叙述者。
 * 他描述你正在做什么，像在念一份早写好的稿子；你偏离稿子时他会不高兴。
 * 语气是冷静的、略带官僚腔的，偶尔刻薄，但不抒情。
 *
 * 硬规则：
 * - 第三人称叙述行为：「你往前走了。」「你打碎了它。」不写内心、不写哲理。
 * - 承担玩法指引：每个机制第一次出现时，由叙述者用同一副腔调解说。
 * - 反 AI 味：句式归一，禁排比、禁对仗、禁金句收尾、禁「不是A而是B」。
 *   运行时用 isAiSlop() 过滤，未通过的一律不播（见 filterLines）。
 */
import type { RoomDef } from '../core/Types';
import type { Save, SaveData } from '../save/Save';
import type { HUD } from '../ui/HUD';

export type TriggerId =
  | 'wake'
  | 'firstMove'
  | 'firstKill'
  | 'roomClear'
  | 'lockedDoor'
  | 'lost'
  | 'idle'
  | 'jumpSpam'
  | 'dash'
  | 'death'
  | 'respawn'
  | 'repeatRoom'
  | 'supply'
  | 'endDoor'
  | 'doorOpen'
  | 'walkAway'
  | 'ending'
  | 'hintBeat'
  | 'hintDanger'
  | 'hintDash'
  | 'hintGraze'
  | 'hintOrb'
  | 'hintStrike';

interface Bank {
  variants: string[][];
  once?: boolean;
  cooldown?: number;
}

const BANK: Record<TriggerId, Bank> = {
  wake: {
    once: true,
    variants: [
      ['你站在大厅中央。', '灯全亮着。', '说明有人比你先到，或者灯根本没关过。'],
      ['你醒了。', '严格说你没睡过。', '但写“醒了”比较省纸。'],
      ['游戏开始了。', '你还没动。', '我不催。我只是把这句话记下来。'],
    ],
  },

  firstMove: {
    once: true,
    variants: [
      ['你往前走了。', '这个动作接下来会重复很多次。'],
      ['你开始移动。', '地板是干净的。', '楼里别的地方不一定。'],
    ],
  },

  firstKill: {
    once: true,
    variants: [
      ['你打碎了第一只白球。', '它没有躲。', '它被造出来就是为了被打碎。'],
      ['第一只没了。', '分数涨了一点。', '你以后不会记得这个数字。'],
    ],
  },

  roomClear: {
    cooldown: 5000,
    variants: [
      ['这一层空了。', '门开了。', '你可以走，也可以再站一会儿。'],
      ['清完了。', '灯还亮着。', '灯不负责评价你。'],
      ['你清完了。', '一只不剩。', '我数东西一向很准。'],
    ],
  },

  lockedDoor: {
    cooldown: 12000,
    variants: [
      ['你推了门。', '门是关的。', '门后面还有活的东西，清完它才开。'],
      ['你踹了门。', '门不动。', '这不是那种能被踹开的门。'],
      ['先别管门。', '你还有活要干。', '我在这儿等。'],
    ],
  },

  lost: {
    cooldown: 22000,
    variants: [
      ['你在原地转了三圈。', '门在你背后。', '现在还在你背后。'],
      ['这间屋子不大。', '你已经从东边走到西边两次。', '我没意见，只是记录。'],
      ['你停下来了。', '我以为你要想清楚。', '你没有。'],
    ],
  },

  idle: {
    cooldown: 26000,
    variants: [
      ['你站着没动。', '已经一会儿了。', '我数了灯。七根。'],
      ['你没动。', '音乐还在放。', '它在等下一个拍子，不是在等你。'],
    ],
  },

  jumpSpam: {
    cooldown: 24000,
    variants: [
      ['你跳了。', '上面没有东西。', '我确认过天花板。'],
      ['又跳。', '这不会让你更快。', '但它确实让你看起来忙。'],
    ],
  },

  dash: {
    cooldown: 20000,
    variants: [
      ['你冲了一段。', '地板没意见。'],
      ['你冲过去了。', '冲刺时你不会被打中。', '这个设定帮过很多人，也害过很多人。'],
    ],
  },

  death: {
    cooldown: 3000,
    variants: [
      ['你死了。', '这一发你没躲。', '我们重来。'],
      ['你倒下了。', '我提前喊过。', '喊得不够早。'],
      ['你结束了。', '暂时的。', '这一层会重新排一遍。'],
    ],
  },

  respawn: {
    cooldown: 3000,
    variants: [
      ['你回来了。', '刚才那段当没发生。', '记录上也没有。'],
      ['你站起来了。', '位置退回到门口。', '这是规则，不是我小气。'],
    ],
  },

  repeatRoom: {
    cooldown: 20000,
    variants: [
      ['这间你来过。', '我没记错。', '你也没记错，你只是回来了。'],
      ['你又回到这里。', '我不问原因。', '问了也不会有好答案。'],
    ],
  },

  supply: {
    cooldown: 15000,
    variants: [
      ['你进了补给房。', '这里的灯不打人。', '踩蓝色那块，护盾补满。'],
      ['你进了补给房。', '护盾停五秒没挨打会自己回。', '现在你可以站着不动，这是允许的。'],
    ],
  },

  endDoor: {
    cooldown: 30000,
    variants: [
      ['前面那扇门。', '门后面是最后一间。', '我建议你先把子弹装满。'],
      ['你快到了。', '我不打算在这时候说重话。', '这不代表我没有。'],
    ],
  },

  doorOpen: {
    cooldown: 8000,
    variants: [
      ['门开了。', '你可以进去了。'],
      ['开了。', '你走进去，或者回头。', '两种我都见过。'],
    ],
  },

  walkAway: {
    cooldown: 25000,
    variants: [
      ['你往回走了。', '门在你身后开着。', '它会一直开着，这不消耗什么。'],
      ['你决定不走。', '行。', '我在这儿，反正也没别的地方去。'],
    ],
  },

  ending: {
    once: true,
    variants: [
      ['你走到了终端前面。', '它只连一样东西。', '你按的键。'],
    ],
  },

  // ---------- 玩法指引（每个机制第一次出现时播一次） ----------
  hintBeat: {
    once: true,
    variants: [
      ['先教你开枪。', '准星外面那个圈在往回收。', '收到最小的时候开枪，判定最好。'],
      ['你开枪要看拍子。', '圈合拢就是拍点。', '提前开枪算脱拍，那枪不算。'],
    ],
  },

  hintDanger: {
    once: true,
    variants: [
      ['注意屏幕。', '红线是敌人要打的方向。', '你站在线上，屏幕四边会变红。'],
      ['地上那个圈是天基光线。', '圈亮到底就砸下来。', '屏幕红了你就在里面。'],
    ],
  },

  hintDash: {
    once: true,
    variants: [
      ['冲刺的时候你不会被打中。', '不到半秒。', '刚好够穿过一条弹道。'],
      ['按 Shift 你会冲出去。', '冲的途中免疫伤害。', '这不是漏洞，是设计。'],
    ],
  },

  hintGraze: {
    once: true,
    variants: [
      ['刚才那发擦着你过去了。', '子弹没碰到你。', '贴着走比躲远拿得多。'],
      ['你擦弹了。', '离得越近，分越高。', '离得太近就成命中了。'],
    ],
  },

  hintOrb: {
    once: true,
    variants: [
      ['你看见粉球了。', '那是蓝球吐的。', '它每吐一次，自己少一点。'],
      ['它朝你吐了个粉球。', '打掉，或者冲上去撞碎。', '别站着让它撞。'],
    ],
  },

  hintStrike: {
    once: true,
    variants: [
      ['你遇到紫球了。', '它不放激光。', '地上亮圈，圈里就是落点。'],
      ['你脚下亮圈了。', '两拍之后砸下来。', '圈出现就往外走。'],
    ],
  },
};

/** 每个房间进门时的叙述（描述这间房，顺带交代打法） */
const ROOM_LINES: Record<string, string[][]> = {
  hub: [
    ['你在大厅。', '四面墙，四条灯。', '门在北边，锁着。'],
    ['你在大厅里。', '灯光是暖白的。', '设计这栋楼的人喜欢暖白。'],
  ],
  A: [
    ['你进了第一间。', '三只白球，一枪一只。', '打之前看一眼圈。'],
    ['你进了第一间房。', '这里的敌人不会还手。', '它们只是站在那里挨打。'],
  ],
  corridor1: [
    ['走廊。', '没有东西会在这里打你。', '走到头是下一间。'],
  ],
  B: [
    ['你要打红球。', '它会跑。', '停下来那两拍才能打碎。'],
    ['你进第二间了。', '红的在动。', '等它停。别追。'],
  ],
  C: [
    ['你打蓝球。', '它身上有数字。', '点到零就碎。'],
    ['这一间考你数数。', '踩在拍子上点，一次减二。', '不踩拍子只减一。'],
  ],
  D: [
    ['你面前四个紫球。', '从一号打到四号。', '跳着打会退回一号。'],
    ['你要按顺序打。', '顺序不能换。', '两拍不打会重置。'],
  ],
  supply: [
    ['你到了补给房。', '蓝灯下面能回护盾。'],
  ],
  boss: [
    ['最后一间。', '四种都在里面。', '它们会一起打你。'],
  ],
  terminal: [
    ['你到头了。', '只有一台终端。', '走过去，按 E。'],
  ],
};

/**
 * AI 味黑名单（正则）。
 * 命中任意一条的句子不播，也不会进测试。
 */
export const AI_SLOP_PATTERNS: RegExp[] = [
  /不是.{1,12}而是/,          // 不是A，而是B
  /不仅.{1,12}而且/,
  /仿佛|似乎|宛如|犹如|像是/,   // 比喻腔
  /每一次.{1,14}都是/,
  /注定|宿命|救赎|深渊|永恒|终究|灵魂/,  // 廉价宏大词
  /让我们一起|或许|也许|大概吧/,        // 软塌塌的抒情
  /这，?就是/,
  /说到底|归根结底|换句话说/,
  /(.{2,6})，\1/,             // 复读式对仗
  /[，、].*[，、].*[，、]/,     // 一句话三个逗号以上，书面语
];

/** 单句长度上限：超过就不像"念稿子"，像写文章 */
const MAX_LINE_LEN = 32;

export function isAiSlop(line: string): boolean {
  const t = line.trim();
  if (!t) return true;
  if (t.length > MAX_LINE_LEN) return true;
  if ((t.match(/，/g) ?? []).length > 1) return true;
  return AI_SLOP_PATTERNS.some((re) => re.test(t));
}

/** 过滤一段台词：逐句剔除，全被剔完就返回空数组（Narrator 会跳过） */
export function filterLines(lines: string[]): string[] {
  return lines.map((l) => l.trim()).filter((l) => !isAiSlop(l));
}

/** 给自检用：按"段"分组（每段 = 一次播放） */
export function allNarrationGroups(): string[][] {
  const out: string[][] = [];
  for (const bank of Object.values(BANK)) for (const v of bank.variants) out.push([...v]);
  for (const pool of Object.values(ROOM_LINES)) for (const v of pool) out.push([...v]);
  return out;
}

/** 给自检用的台词全集 */
export function allNarrationLines(): string[] {
  const out: string[] = [];
  for (const bank of Object.values(BANK)) for (const v of bank.variants) out.push(...v);
  for (const pool of Object.values(ROOM_LINES)) for (const v of pool) out.push(...v);
  out.push(...META_TRUTH);
  out.push(...ENDING_LINES);
  return out;
}

/** 开局第一句（当作进入首个房间的入场词） */
export function wakeNarration(): string[] {
  const v = BANK.wake.variants;
  return filterLines(v[Math.floor(Math.random() * v.length)]);
}

export function titleMeta(save: SaveData): string {
  if (save.ending === 'left' && save.name) return `记录里有个名字：${save.name}。你还没走出去。`;
  if (save.ending === 'loop') return '上一次你没写下名字。';
  if (save.sessions > 1) return `第 ${save.sessions} 次进来。上一次到一半。`;
  return '没有存档。';
}

export function roomNarration(def: RoomDef, save: Save): string[] {
  const pool = ROOM_LINES[def.id];
  const base = pool ? pool[Math.floor(Math.random() * pool.length)] : [...def.narration];
  const lines = [...base];

  // 只用具体的小事提一嘴，不说破
  const digits = save.countDigits();
  if (def.id === 'C') lines.push(`你打碎的第十九只就记在这间。现在是 ${digits[0]}。`);
  if (def.id === 'D') {
    const d = new Date(save.data.firstOpen);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    lines.push(`墙上那道划痕写着 ${mm}${dd}。跟你鞋底沾的灰一样。`);
  }
  if (def.id === 'boss') lines.push(`第 ${save.data.deaths + 1} 次走到这儿。`);
  return filterLines(lines);
}

export function terminalNote(save: SaveData): string {
  return `读到键盘了。名字栏：${save.name ?? '（空）'} · 第 ${save.sessions} 次`;
}

export interface EndingDef {
  eyebrow: string;
  title: string;
  body: string;
}

export const ENDING_LINES = [
  '你写下了名字。',
  '机器记下来了。',
  '门开了。',
  '灯我关。',
  '你没写。',
  '那就不算数。',
  '再来一遍。',
  '你每回都在这儿停一下。',
];

export function endingLeft(name: string): EndingDef {
  return {
    eyebrow: 'ENDING 01 / 破墙',
    title: '你写下了名字',
    body: `行吧。写上了。\n「${name}」。我念一遍。怕念错。\n你走吧。灯我关。`,
  };
}

export function endingLoop(): EndingDef {
  return {
    eyebrow: 'ENDING 02 / 循环',
    title: '那再听一遍',
    body: '你没写。\n也行。那就不算数。\n再来一遍。我少说两句。',
  };
}

export function endingReturn(sessions: number): EndingDef {
  return {
    eyebrow: 'ENDING 03 / 回来',
    title: '你上次没听完',
    body: `第 ${sessions} 次了。\n你每回都在这儿停一下。\n我不问。我记着。`,
  };
}

export const META_TRUTH = [
  '这机器只连一样东西。你按的键。',
  '它记的不是名字。是你电脑上那个名字。',
];

/**
 * Narrator —— 触发式旁白
 * 规则：同一时刻只说一段（防抢话）；每个触发点有冷却；部分只讲一次；
 *       每段播出前过一遍 AI 味过滤器。
 */
export class Narrator {
  private hud: HUD;
  private used = new Map<TriggerId, Set<number>>();
  private lastAt = new Map<TriggerId, number>();
  private doneOnce = new Set<TriggerId>();
  private busyUntil = 0;
  private queue: string[][] = [];
  private flushTimer = 0;
  /** 被过滤掉的句子数（调试/自检用） */
  droppedLines = 0;
  enabled = true;
  /** 新关卡不配台词：静音但保留触发点，回到试玩段还能说话 */
  muted = false;

  constructor(hud: HUD) {
    this.hud = hud;
  }

  get busy(): boolean {
    return performance.now() < this.busyUntil;
  }

  reset(): void {
    this.used.clear();
    this.lastAt.clear();
    this.doneOnce.clear();
    this.queue.length = 0;
    this.busyUntil = 0;
    window.clearTimeout(this.flushTimer);
  }

  get remainingMs(): number {
    return Math.max(0, this.busyUntil - performance.now());
  }

  fire(id: TriggerId, ignoreBusy = false): boolean {
    if (!this.enabled || this.muted) return false;
    const bank = BANK[id];
    if (!bank) return false;
    if (bank.once && this.doneOnce.has(id)) return false;
    if (!ignoreBusy && (this.busy || this.queue.length > 0)) return false;

    const now = performance.now();
    const last = this.lastAt.get(id) ?? -Infinity;
    if (now - last < (bank.cooldown ?? 18000)) return false;

    let pool = this.used.get(id);
    if (!pool) {
      pool = new Set();
      this.used.set(id, pool);
    }
    const fresh = bank.variants.map((_, i) => i).filter((i) => !pool!.has(i));
    const idx = fresh.length
      ? fresh[Math.floor(Math.random() * fresh.length)]
      : Math.floor(Math.random() * bank.variants.length);
    pool.add(idx);

    this.lastAt.set(id, now);
    if (bank.once) this.doneOnce.add(id);
    this.say(bank.variants[idx]);
    return true;
  }

  /** 换房间/换场景：打断当前这句，直接说新的 */
  interrupt(lines: string[]): void {
    this.queue.length = 0;
    this.busyUntil = 0;
    window.clearTimeout(this.flushTimer);
    if (this.muted || !lines.length) return;
    this.startSpeaking(lines);
  }

  say(lines: string[]): void {
    if (this.muted) return;
    // AI 味过滤：逐句剔除，剔空了就不播（宁可不说话，也不播假味）
    const clean = filterLines(lines);
    this.droppedLines += lines.length - clean.length;
    if (!clean.length) return;

    if (this.busy) {
      if (this.queue.length < 2) this.queue.push(clean);
      return;
    }
    this.startSpeaking(clean);
  }

  private startSpeaking(lines: string[]): void {
    const dur = this.hud.estimateNarrationMs(lines);
    this.busyUntil = performance.now() + dur + 350;
    window.clearTimeout(this.flushTimer);
    this.flushTimer = window.setTimeout(() => this.flush(), dur + 400);
    void this.hud.narrate(lines);
  }

  private flush(): void {
    const next = this.queue.shift();
    if (next) this.startSpeaking(next);
    else this.busyUntil = 0;
  }
}
