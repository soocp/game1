/**
 * Save —— 存档即记忆（meta 落点之一）
 * 记录：进房次数 / 死亡数 / 清场数 / 通关者名字 / 结局，用于「系统点破你不要删档」。
 */
const KEY = 'echo-terminus.save.v1';

export interface SaveData {
  version: number;
  sessions: number;
  deaths: number;
  totalKills: number;
  cleared: string[];
  builders: string[];
  name: string | null;
  ending: 'left' | 'loop' | null;
  firstOpen: number;
  lastOpen: number;
  bestScore: number;
  playSeconds: number;
  currentRoom: number;
}

function fresh(): SaveData {
  const now = Date.now();
  return {
    version: 1,
    sessions: 0,
    deaths: 0,
    totalKills: 0,
    cleared: [],
    builders: [],
    name: null,
    ending: null,
    firstOpen: now,
    lastOpen: now,
    bestScore: 0,
    playSeconds: 0,
    currentRoom: 0,
  };
}

export class Save {
  data: SaveData;

  constructor() {
    this.data = this.read();
  }

  private read(): SaveData {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return fresh();
      const parsed = JSON.parse(raw) as Partial<SaveData>;
      return { ...fresh(), ...parsed, version: 1 };
    } catch {
      return fresh();
    }
  }

  write(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* 隐私模式下忽略 */
    }
  }

  /** 开场即记一次 session（meta：你上次没听完） */
  beginSession(): void {
    this.data.sessions++;
    this.data.lastOpen = Date.now();
    this.write();
  }

  advance(roomIndex: number): void {
    this.data.currentRoom = roomIndex;
    this.write();
  }

  addDeath(): void {
    this.data.deaths++;
    this.write();
  }

  addKill(n = 1): void {
    this.data.totalKills += n;
    this.write();
  }

  clearRoom(id: string): void {
    if (!this.data.cleared.includes(id)) this.data.cleared.push(id);
    this.write();
  }

  recordScore(score: number, seconds: number): void {
    this.data.bestScore = Math.max(this.data.bestScore, score);
    this.data.playSeconds += Math.round(seconds);
    this.write();
  }

  addBuilder(name: string): void {
    this.data.builders.push(name);
    this.data.name = name;
    this.data.ending = 'left';
    this.write();
  }

  markLoop(): void {
    this.data.ending = 'loop';
    this.write();
  }

  reset(): void {
    const keepFirst = this.data.firstOpen;
    this.data = fresh();
    this.data.firstOpen = keepFirst;
    this.data.sessions = 1;
    this.write();
  }

  /** 计数剧情用：清场数 + 死亡数组合出的「第 N 个」 */
  countDigits(): number[] {
    const c = this.data.cleared.length;
    const d = this.data.deaths;
    return [c + d + 2, c * 2 + d + 5, (c + 1) * 3 + d + 7];
  }

  /** 真实系统用户名（Electron 注入优先，浏览器只能退回占位） */
  static systemUser(): string {
    const injected = (window as unknown as { __ECHO_OS_USER?: string }).__ECHO_OS_USER;
    if (injected && injected.length) return injected;
    const q = new URLSearchParams(location.search).get('osuser');
    if (q) return q;
    return 'UNKNOWN';
  }
}
