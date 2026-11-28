/**
 * CustomMaps —— 运行时加载 `public/maps/*.json`
 *
 * 约定的目录结构：
 *   public/maps/index.json   { "packs": [{ "id", "name", "sub", "file" }] }
 *   public/maps/<file>       一个 LevelPack
 *
 * 玩家/作者只要把 JSON 丢进这个目录、在 index.json 里登记一行，游戏里就能在「自定义关卡」里看到。
 * 不需要重新构建（开发服会热更，打包版直接读文件）。
 */
import { ROOMS } from './Rooms';
import { validatePack, type LevelPack, type PackIssue, type PackRoom } from './LevelPack';

export interface PackEntry {
  id: string;
  name: string;
  sub?: string;
  file: string;
}

const BASE = 'maps/';

let cache: PackEntry[] | null = null;

export async function listCustomPacks(): Promise<PackEntry[]> {
  if (cache) return cache;
  try {
    const res = await fetch(`${BASE}index.json`, { cache: 'no-cache' });
    if (!res.ok) return [];
    const raw = (await res.json()) as { packs?: PackEntry[] };
    cache = (raw.packs ?? []).filter((p) => p && p.id && p.file);
    return cache;
  } catch {
    return [];
  }
}

export function invalidatePackList(): void {
  cache = null;
}

/** 编辑器"试玩"：地图先写进 localStorage，游戏端用 ?map=local 直接读 */
export const LOCAL_KEY = 'echo.editor.pack';

export async function loadCustomPack(id: string): Promise<{ pack: LevelPack | null; issues: PackIssue[]; error?: string }> {
  if (id === 'local') {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return { pack: null, issues: [], error: '编辑器还没有把地图送过来' };
      const { pack, issues } = validatePack(JSON.parse(raw));
      return pack ? { pack, issues } : { pack: null, issues, error: '编辑器里的地图还没通过校验' };
    } catch (e) {
      return { pack: null, issues: [], error: `本地地图解析失败：${String(e)}` };
    }
  }
  const list = await listCustomPacks();
  const entry = list.find((p) => p.id === id);
  if (!entry) return { pack: null, issues: [], error: `没有找到关卡包 ${id}` };
  try {
    const res = await fetch(`${BASE}${entry.file}`, { cache: 'no-cache' });
    if (!res.ok) return { pack: null, issues: [], error: `读取 ${entry.file} 失败（HTTP ${res.status}）` };
    const raw = await res.json();
    const { pack, issues } = validatePack(raw);
    if (!pack) return { pack: null, issues, error: '关卡包校验没通过' };
    // 文件里的 id 允许省略，用目录里的 id 兜底
    return { pack: { ...pack, id: pack.id ?? entry.id, name: pack.name ?? entry.name }, issues };
  } catch (e) {
    return { pack: null, issues: [], error: `JSON 解析失败：${String(e)}` };
  }
}

/** 把内置战役导成可编辑的 pack（编辑器里「导入内置关卡」用） */
export function builtinAsPack(): LevelPack {
  const rooms: PackRoom[] = ROOMS.map((r) => {
    const { track, ...rest } = r;
    return {
      ...rest,
      trackId: track && track.audioUrl.includes('track2') ? 'first' : 'second',
    } as PackRoom;
  });
  return {
    id: 'builtin',
    name: '内置战役（只读副本）',
    sub: `${rooms.length} 间房 · 含教程与谱面`,
    trackId: 'second',
    rooms,
  };
}
