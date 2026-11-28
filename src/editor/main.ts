/**
 * 地图编辑器（俯视图）
 *
 * 目标：不写代码就能搭房间 —— 画方块、拉坡道、点刷怪点、实时校验、一键试玩。
 * 数据模型就是游戏运行时用的 LevelPack，所见即所得，不存在"编辑器格式"和"游戏格式"两套。
 */
import { checkPackShape, checkWalkable, toRoomDef, type LevelPack, type PackIssue, type PackRoom } from '../level/LevelPack';
import { builtinAsPack, LOCAL_KEY } from '../level/CustomMaps';
import type { EnemyId, LayoutBlock, StairDef } from '../core/Types';
import { Timeline } from './Timeline';

type Tool = 'select' | 'cover' | 'wall' | 'platform' | 'stairs' | 'spawn';

const DRAFT_KEY = 'echo.editor.draft';
const ENEMIES: EnemyId[] = ['E1', 'E2', 'E3', 'E4'];
const ENEMY_NAME: Record<string, string> = { E1: '白', E2: '红', E3: '蓝', E4: '紫' };
const KIND_COLOR: Record<string, string> = { cover: '#3b4a5c', wall: '#232a35', platform: '#4a6076' };
const DEFAULT_H: Record<string, number> = { cover: 2.2, wall: 4, platform: 1.8 };

const el = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
};

const canvas = el<HTMLCanvasElement>('map');
const ctx = canvas.getContext('2d')!;

interface State {
  pack: LevelPack;
  room: number;
  tool: Tool;
  selected: number;
  wave: number;
  snap: number;
}

let timeline: Timeline | null = null;

const state: State = {
  pack: newPack(),
  room: 0,
  tool: 'select',
  selected: -1,
  wave: 0,
  snap: 1,
};

function newRoom(id: string): PackRoom {
  return {
    id,
    title: '新房间',
    kind: 'arena',
    size: [40, 12, 44],
    accent: '0x6ee7ff',
    chapter: 1,
    lockOnEnter: true,
    vista: 'ring',
    layout: [],
    stairs: [],
    waves: [{ spawns: [] }],
    narration: [],
    trackId: 'first',
  };
}

function newPack(): LevelPack {
  return { id: 'mypack', name: '我的关卡', sub: '自己搭的', trackId: 'first', rooms: [newRoom('r1')] };
}

function cur(): PackRoom {
  return state.pack.rooms[state.room];
}

function roomSize(r: PackRoom): [number, number, number] {
  return r.size as [number, number, number];
}

// ---------- 视图变换 ----------
const PAD = 40;
let view = { s: 10, cx: 0, cy: 0 };

function layoutView(): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const [rw, , rd] = roomSize(cur());
  view.s = Math.min((w - PAD * 2) / rw, (h - PAD * 2) / rd);
  view.cx = w / 2;
  view.cy = h / 2;
}

const toPx = (x: number): number => view.cx + x * view.s;
const toPy = (z: number): number => view.cy + z * view.s;
const toWx = (px: number): number => (px - view.cx) / view.s;
const toWz = (py: number): number => (py - view.cy) / view.s;
const snap = (v: number): number => Math.round(v / state.snap) * state.snap;

// ---------- 绘制 ----------
function draw(): void {
  layoutView();
  const [rw, , rd] = roomSize(cur());
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h);

  // 地板
  ctx.fillStyle = '#0d1118';
  ctx.fillRect(toPx(-rw / 2), toPy(-rd / 2), rw * view.s, rd * view.s);

  // 网格
  ctx.lineWidth = 1;
  for (let gx = -Math.floor(rw / 2); gx <= rw / 2; gx++) {
    ctx.strokeStyle = gx % 5 === 0 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.moveTo(toPx(gx), toPy(-rd / 2));
    ctx.lineTo(toPx(gx), toPy(rd / 2));
    ctx.stroke();
  }
  for (let gz = -Math.floor(rd / 2); gz <= rd / 2; gz++) {
    ctx.strokeStyle = gz % 5 === 0 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.moveTo(toPx(-rw / 2), toPy(gz));
    ctx.lineTo(toPx(rw / 2), toPy(gz));
    ctx.stroke();
  }

  // 房间边框
  ctx.strokeStyle = accentCss();
  ctx.lineWidth = 1.5;
  ctx.strokeRect(toPx(-rw / 2), toPy(-rd / 2), rw * view.s, rd * view.s);

  // 门（-Z 边）与出生点
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(toPx(-1.8), toPy(-rd / 2) - 4, 3.6 * view.s, 6);
  ctx.font = '10px ui-monospace, monospace';
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillText('门', toPx(-1.8) + 4, toPy(-rd / 2) - 8);
  ctx.beginPath();
  ctx.arc(toPx(0), toPy(rd / 2 - 3), 4, 0, Math.PI * 2);
  ctx.fillStyle = '#9fe6ff';
  ctx.fill();
  ctx.fillText('出生', toPx(0) + 7, toPy(rd / 2 - 3) + 3);

  // 方块
  (cur().layout ?? []).forEach((b, i) => {
    const fill = KIND_COLOR[b.kind ?? 'cover'] ?? '#3b4a5c';
    const x0 = toPx(b.x - b.w / 2);
    const y0 = toPy(b.z - b.d / 2);
    ctx.fillStyle = fill;
    ctx.globalAlpha = 0.92;
    ctx.fillRect(x0, y0, b.w * view.s, b.d * view.s);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = i === state.selected ? '#ffd166' : 'rgba(255,255,255,0.28)';
    ctx.lineWidth = i === state.selected ? 2 : 1;
    ctx.strokeRect(x0, y0, b.w * view.s, b.d * view.s);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(`${b.h.toFixed(1)}m`, x0 + 4, y0 + 12);
    if (i === state.selected) {
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(x0 + b.w * view.s - 5, y0 + b.d * view.s - 5, 8, 8);
    }
  });

  // 坡道（画成一条带方向的斜面）
  for (const s of cur().stairs ?? []) {
    const rise = s.to - s.from;
    const steps = Math.max(1, Math.ceil(Math.abs(rise) / 0.4));
    const stepD = s.len / steps;
    const dx = s.dir === 'x-' ? -1 : s.dir === 'x+' ? 1 : 0;
    const dz = s.dir === 'z-' ? -1 : s.dir === 'z+' ? 1 : 0;
    for (let i = 0; i < steps; i++) {
      const off = stepD * (i + 0.5);
      const cx = s.x + dx * off;
      const cz = s.z + dz * off;
      const ww = dx === 0 ? s.w : stepD;
      const dd = dx === 0 ? stepD : s.w;
      const k = (i + 1) / steps;
      ctx.fillStyle = `rgba(150,190,220,${0.12 + 0.5 * k})`;
      ctx.fillRect(toPx(cx - ww / 2), toPy(cz - dd / 2), ww * view.s, dd * view.s);
    }
    ctx.strokeStyle = 'rgba(160,220,255,0.55)';
    ctx.strokeRect(
      toPx(s.x - (dx === 0 ? s.w : s.len) / 2),
      toPy(s.z - (dz === 0 ? s.w : s.len) / 2),
      (dx === 0 ? s.w : s.len) * view.s,
      (dz === 0 ? s.w : s.len) * view.s,
    );
  }

  // 刷怪点（当前波）
  const wave = cur().waves?.[state.wave];
  (wave?.spawns ?? []).forEach((sp) => {
    const [ax, az] = sp.anchor;
    const x = ax * rw * 0.32;
    const z = az * rd * 0.3 - 1;
    ctx.beginPath();
    ctx.arc(toPx(x), toPy(z), 7, 0, Math.PI * 2);
    ctx.fillStyle = sp.enemy === 'E4' ? '#c084fc' : sp.enemy === 'E3' ? '#7fb2ff' : sp.enemy === 'E2' ? '#ff8f8f' : '#ffffff';
    ctx.globalAlpha = 0.85;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#111';
    ctx.font = 'bold 9px ui-monospace, monospace';
    ctx.fillText(ENEMY_NAME[sp.enemy] ?? '?', toPx(x) - 4, toPy(z) + 3);
  });

  // 时间线里选中的刷怪节点：在地图上标出它的锚点
  const selNode = timeline?.selectedNode ?? null;
  if (selNode && selNode.kind === 'spawn' && selNode.anchor) {
    const [ax, az] = selNode.anchor;
    const x = ax * rw * 0.32;
    const z = az * rd * 0.3 - 1;
    ctx.beginPath();
    ctx.arc(toPx(x), toPy(z), 10, 0, Math.PI * 2);
    ctx.strokeStyle = '#6ee7ff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  if (draft) {
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#6ee7ff';
    ctx.lineWidth = 1.5;
    const x0 = toPx(Math.min(draft.x0, draft.x1));
    const y0 = toPy(Math.min(draft.z0, draft.z1));
    ctx.strokeRect(x0, y0, Math.abs(draft.x1 - draft.x0) * view.s, Math.abs(draft.z1 - draft.z0) * view.s);
    ctx.setLineDash([]);
  }
}

function accentCss(): string {
  const a = cur().accent;
  const n = typeof a === 'string' ? Number(a) : (a ?? 0x6ee7ff);
  return `#${Math.max(0, n).toString(16).padStart(6, '0')}`;
}

// ---------- 交互 ----------
interface Draft {
  tool: Tool;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
let draft: Draft | null = null;
let dragging: { mode: 'move' | 'resize'; startX: number; startZ: number; orig: LayoutBlock } | null = null;

function hitBlock(x: number, z: number): number {
  const list = cur().layout ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    if (Math.abs(x - b.x) <= b.w / 2 && Math.abs(z - b.z) <= b.d / 2) return i;
  }
  return -1;
}

function hitHandle(x: number, z: number): boolean {
  const i = state.selected;
  const b = (cur().layout ?? [])[i];
  if (!b) return false;
  const hx = b.x + b.w / 2;
  const hz = b.z + b.d / 2;
  return Math.hypot(x - hx, z - hz) < 14 / view.s;
}

canvas.addEventListener('pointerdown', (e) => {
  const rect = canvas.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  const x = snap(toWx(px));
  const z = snap(toWz(py));

  if (state.tool === 'select') {
    if (state.selected >= 0 && hitHandle(x, z)) {
      dragging = { mode: 'resize', startX: x, startZ: z, orig: { ...(cur().layout ?? [])[state.selected] } };
      return;
    }
    const hit = hitBlock(x, z);
    state.selected = hit;
    if (hit >= 0) dragging = { mode: 'move', startX: x, startZ: z, orig: { ...(cur().layout ?? [])[hit] } };
    refreshPanels();
    draw();
    return;
  }

  if (state.tool === 'spawn') {
    const node = timeline?.selectedNode ?? null;
    if (node && node.kind === 'spawn') {
      const [rw, , rd] = roomSize(cur());
      timeline?.setSelectedAnchor([
        +Math.max(-1, Math.min(1, x / (rw * 0.32))).toFixed(2),
        +Math.max(-1, Math.min(1, (z + 1) / (rd * 0.3))).toFixed(2),
      ]);
      refreshNodeBar();
      draw();
      return;
    }
    addSpawn(x, z);
    return;
  }

  // 形状 / 坡道：拉一个框
  draft = { tool: state.tool, x0: x, z0: z, x1: x, z1: z };
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = snap(toWx(e.clientX - rect.left));
  const z = snap(toWz(e.clientY - rect.top));
  if (draft) {
    draft.x1 = x;
    draft.z1 = z;
    draw();
    return;
  }
  if (!dragging) return;
  const b = (cur().layout ?? [])[state.selected];
  if (!b) return;
  if (dragging.mode === 'move') {
    b.x = snap(dragging.orig.x + (x - dragging.startX));
    b.z = snap(dragging.orig.z + (z - dragging.startZ));
  } else {
    b.w = Math.max(0.5, snap(Math.abs(x - (b.x - b.w / 2))));
    b.d = Math.max(0.5, snap(Math.abs(z - (b.z - b.d / 2))));
    b.x = snap(b.x);
    b.z = snap(b.z);
    b.x = (b.x - b.w / 2) + b.w / 2;
    b.z = (b.z - b.d / 2) + b.d / 2;
  }
  refreshPanels();
  draw();
});

canvas.addEventListener('pointerup', () => {
  if (draft) {
    if (draft.tool === 'stairs') commitStair(draft);
    else commitBlock(draft);
    draft = null;
    scheduleValidate();
    autosave();
    draw();
  }
  if (dragging) {
    dragging = null;
    scheduleValidate();
    autosave();
    draw();
  }
});

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const i = hitBlock(toWx(e.clientX - rect.left), toWz(e.clientY - rect.top));
  if (i >= 0) {
    (cur().layout ?? []).splice(i, 1);
    state.selected = -1;
    refreshPanels();
    scheduleValidate();
    draw();
  }
});

function commitBlock(d: Draft): void {
  const w = Math.max(0.5, Math.abs(d.x1 - d.x0));
  const dep = Math.max(0.5, Math.abs(d.z1 - d.z0));
  if (w < 0.5 || dep < 0.5) return;
  const kind = d.tool as 'cover' | 'wall' | 'platform';
  const block: LayoutBlock = {
    x: (d.x0 + d.x1) / 2,
    z: (d.z0 + d.z1) / 2,
    w,
    d: dep,
    h: DEFAULT_H[kind],
    kind,
  };
  cur().layout = [...(cur().layout ?? []), block];
  state.selected = (cur().layout as LayoutBlock[]).length - 1;
  refreshPanels();
}

function commitStair(d: Draft): void {
  const dx = d.x1 - d.x0;
  const dz = d.z1 - d.z0;
  if (Math.abs(dx) < 0.5 && Math.abs(dz) < 0.5) return;
  const horizontal = Math.abs(dx) > Math.abs(dz);
  const len = Math.abs(horizontal ? dx : dz);
  const stair: StairDef = {
    x: horizontal ? d.x0 : (d.x0 + d.x1) / 2,
    z: horizontal ? (d.z0 + d.z1) / 2 : d.z0,
    w: 3.6,
    dir: horizontal ? (dx > 0 ? 'x+' : 'x-') : (dz > 0 ? 'z+' : 'z-'),
    len,
    from: 0,
    to: 2.0,
  };

  // 自动接台：拖到高台旁边就把坡道对齐到台边、顶面设成台高（手算最容易错的就是这个）
  const dirX = stair.dir === 'x-' ? -1 : stair.dir === 'x+' ? 1 : 0;
  const dirZ = stair.dir === 'z-' ? -1 : stair.dir === 'z+' ? 1 : 0;
  for (const b of cur().layout ?? []) {
    if (b.kind !== 'platform') continue;
    const top = (b.y0 ?? 0) + b.h;
    const edgeX = dirX !== 0 ? (b.x - (dirX * b.w) / 2) : b.x;
    const edgeZ = dirZ !== 0 ? (b.z - (dirZ * b.d) / 2) : b.z;
    // 坡道中轴是否落在台的宽度范围内
    const across = dirX !== 0 ? Math.abs(stair.z - b.z) <= b.d / 2 + 0.6 : Math.abs(stair.x - b.x) <= b.w / 2 + 0.6;
    if (!across) continue;
    const startCoord = dirX !== 0 ? stair.x : stair.z;
    const edgeAt = dirX !== 0 ? edgeX : edgeZ;
    const ahead = dirX !== 0 ? dirX : dirZ;
    // 从起点沿行进方向到台边的距离（正的 = 台在正前方）
    const gap = (edgeAt - startCoord) * ahead;
    if (gap >= 2 && gap < (dirX !== 0 ? b.w : b.d) + 6) {
      // 太短会太陡：至少留出 top*1.1 的进深（约 42°，上限 45°），不够就把起点往后拉
      const run = Math.max(gap, top * 1.1);
      stair.len = +run.toFixed(2);
      stair.to = top;
      if (run > gap + 0.01) {
        const startAt = edgeAt - ahead * run;
        if (dirX !== 0) stair.x = +startAt.toFixed(2);
        else stair.z = +startAt.toFixed(2);
      }
      break;
    }
  }

  cur().stairs = [...(cur().stairs ?? []), stair];
}

function addSpawn(x: number, z: number): void {
  const r = cur();
  const [rw, , rd] = roomSize(r);
  if (!r.waves?.length) r.waves = [{ spawns: [] }];
  const wave = r.waves[Math.min(state.wave, r.waves.length - 1)];
  const ax = Math.max(-1, Math.min(1, x / (rw * 0.32)));
  const az = Math.max(-1, Math.min(1, (z + 1) / (rd * 0.3)));
  wave.spawns.push({ enemy: 'E1', anchor: [+ax.toFixed(2), +az.toFixed(2)] });
  refreshPanels();
  scheduleValidate();
  autosave();
  draw();
}

// ---------- 面板 ----------
function refreshPanels(): void {
  el<HTMLInputElement>('packName').value = state.pack.name;
  const r = cur();
  el<HTMLInputElement>('roomTitle').value = r.title ?? '';
  const [rw, rh, rd] = roomSize(r);
  el<HTMLInputElement>('roomW').value = String(rw);
  el<HTMLInputElement>('roomH').value = String(rh);
  el<HTMLInputElement>('roomD').value = String(rd);
  el<HTMLInputElement>('roomAccent').value = accentCss();
  el<HTMLSelectElement>('roomVista').value = r.vista ?? 'none';
  el<HTMLSelectElement>('roomOpen').value = r.openSide ?? '';
  el<HTMLSelectElement>('roomTrack').value = r.trackId ?? 'first';
  el<HTMLInputElement>('roomLock').checked = Boolean(r.lockOnEnter);

  // 房间 tabs
  const tabs = el('roomTabs');
  tabs.textContent = '';
  state.pack.rooms.forEach((room, i) => {
    const b = document.createElement('button');
    b.className = `tab${i === state.room ? ' on' : ''}`;
    b.textContent = `${i + 1}. ${room.title || room.id}`;
    b.onclick = () => {
      state.room = i;
      state.selected = -1;
      state.wave = 0;
      refreshPanels();
      timeline?.draw();
      refreshNodeBar();
      scheduleValidate();
      draw();
    };
    tabs.appendChild(b);
  });

  // 选中方块
  const b = (r.layout ?? [])[state.selected];
  el('blockEmpty').classList.toggle('hidden', Boolean(b));
  el('blockProps').classList.toggle('hidden', !b);
  if (b) {
    el<HTMLInputElement>('bx').value = String(b.x);
    el<HTMLInputElement>('bz').value = String(b.z);
    el<HTMLInputElement>('bw').value = String(b.w);
    el<HTMLInputElement>('bd').value = String(b.d);
    el<HTMLInputElement>('bh').value = String(b.h);
    el<HTMLInputElement>('by').value = String(b.y0 ?? 0);
    el<HTMLSelectElement>('bkind').value = b.kind ?? 'cover';
  }

  // 波次
  const waves = el('waves');
  waves.textContent = '';
  (r.waves ?? []).forEach((wv, wi) => {
    const box = document.createElement('div');
    box.className = `wave${wi === state.wave ? ' on' : ''}`;
    const head = document.createElement('div');
    head.className = 'waveHead';
    const purple = wv.spawns.filter((s) => s.enemy === 'E4').length;
    head.innerHTML = `<span>第 ${wi + 1} 波 · ${wv.spawns.length} 只${purple ? ` · 紫 ${purple}` : ''}</span>`;
    head.onclick = () => {
      state.wave = wi;
      refreshPanels();
      draw();
    };
    box.appendChild(head);
    const chips = document.createElement('div');
    chips.className = 'enemies';
    wv.spawns.forEach((sp, si) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      const sel = document.createElement('select');
      ENEMIES.forEach((id) => {
        const o = document.createElement('option');
        o.value = id;
        o.textContent = ENEMY_NAME[id];
        o.selected = id === sp.enemy;
        sel.appendChild(o);
      });
      sel.onchange = () => {
        sp.enemy = sel.value as EnemyId;
        scheduleValidate();
        refreshPanels();
      };
      const del = document.createElement('button');
      del.textContent = '×';
      del.onclick = () => {
        wv.spawns.splice(si, 1);
        refreshPanels();
        scheduleValidate();
        draw();
      };
      chip.append(sel, del);
      chips.appendChild(chip);
    });
    box.appendChild(chips);
    const row = document.createElement('div');
    row.className = 'row tight';
    const add = document.createElement('button');
    add.className = 'mini';
    add.textContent = '+ 怪';
    add.onclick = () => {
      const [rw2, , rd2] = roomSize(r);
      void rw2;
      void rd2;
      wv.spawns.push({ enemy: 'E1', anchor: [0, -0.4] });
      refreshPanels();
      scheduleValidate();
      draw();
    };
    const rm = document.createElement('button');
    rm.className = 'mini danger';
    rm.textContent = '删这一波';
    rm.onclick = () => {
      (r.waves as unknown[]).splice(wi, 1);
      state.wave = 0;
      refreshPanels();
      scheduleValidate();
      draw();
    };
    row.append(add, rm);
    box.appendChild(row);
    waves.appendChild(box);
  });
  const hasChart = Boolean(r.chart && (r.chart.spawns?.length || r.chart.attacks?.length));
  el('chartMode').classList.toggle('hidden', !hasChart);
  el('waveTotal').textContent = hasChart
    ? `谱面 ${r.chart?.spawns?.length ?? 0} 刷怪 / ${r.chart?.attacks?.length ?? 0} 攻击`
    : `${(r.waves ?? []).length} 波 / ${(r.waves ?? []).reduce((n, w) => n + w.spawns.length, 0)} 只`;
  el('hud').textContent = `房间 ${state.room + 1}/${state.pack.rooms.length} · ${rw}×${rd} · 缩放 ${view.s.toFixed(1)}px/m`;
}

// ---------- 校验 ----------
let validateTimer = 0;
function scheduleValidate(): void {
  window.clearTimeout(validateTimer);
  el('issues').innerHTML = '<div class="empty">校验中…</div>';
  validateTimer = window.setTimeout(runValidate, 400);
}

function runValidate(): void {
  const issues: PackIssue[] = [];
  const shape = checkPackShape(state.pack);
  issues.push(...shape.issues);
  try {
    issues.push(...checkWalkable(toRoomDef(cur(), state.pack.trackId)));
  } catch (e) {
    issues.push({ level: 'error', where: '当前房间', message: `构建失败：${String(e)}` });
  }
  const box = el('issues');
  box.textContent = '';
  const mine = issues.filter((i) => i.level === 'error');
  if (!issues.length) {
    box.innerHTML = '<div class="ok">没有发现问题</div>';
    return;
  }
  for (const it of issues) {
    const div = document.createElement('div');
    div.className = `issue ${it.level}`;
    div.textContent = `${it.where}：${it.message}`;
    box.appendChild(div);
  }
  if (!mine.length) {
    const ok = document.createElement('div');
    ok.className = 'ok';
    ok.textContent = '只有警告，可以跑';
    box.appendChild(ok);
  }
}

// ---------- 顶栏动作 ----------
el('packName').addEventListener('input', (e) => {
  state.pack.name = (e.target as HTMLInputElement).value || '我的关卡';
  autosave();
});

function bindNum(id: string, apply: (v: number) => void): void {
  el<HTMLInputElement>(id).addEventListener('change', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(v)) return;
    apply(v);
    refreshPanels();
    scheduleValidate();
    draw();
    autosave();
  });
}

bindNum('roomW', (v) => { (cur().size as number[])[0] = Math.max(12, Math.min(80, v)); });
bindNum('roomH', (v) => { (cur().size as number[])[1] = Math.max(6, Math.min(30, v)); });
bindNum('roomD', (v) => { (cur().size as number[])[2] = Math.max(12, Math.min(80, v)); });
bindNum('bx', (v) => { const b = (cur().layout ?? [])[state.selected]; if (b) b.x = v; });
bindNum('bz', (v) => { const b = (cur().layout ?? [])[state.selected]; if (b) b.z = v; });
bindNum('bw', (v) => { const b = (cur().layout ?? [])[state.selected]; if (b) b.w = Math.max(0.5, v); });
bindNum('bd', (v) => { const b = (cur().layout ?? [])[state.selected]; if (b) b.d = Math.max(0.5, v); });
bindNum('bh', (v) => { const b = (cur().layout ?? [])[state.selected]; if (b) b.h = Math.max(0.2, v); });
bindNum('by', (v) => { const b = (cur().layout ?? [])[state.selected]; if (b) b.y0 = Math.max(0, v); });

el<HTMLInputElement>('roomTitle').addEventListener('input', (e) => {
  cur().title = (e.target as HTMLInputElement).value;
  refreshPanels();
  autosave();
});
el<HTMLSelectElement>('roomVista').addEventListener('change', (e) => {
  cur().vista = (e.target as HTMLSelectElement).value as PackRoom['vista'];
  scheduleValidate();
  autosave();
});
el<HTMLSelectElement>('roomOpen').addEventListener('change', (e) => {
  const v = (e.target as HTMLSelectElement).value;
  cur().openSide = (v || undefined) as PackRoom['openSide'];
  scheduleValidate();
  autosave();
});
el<HTMLSelectElement>('roomTrack').addEventListener('change', (e) => {
  cur().trackId = (e.target as HTMLSelectElement).value as 'first' | 'second';
  autosave();
});
el<HTMLInputElement>('roomLock').addEventListener('change', (e) => {
  cur().lockOnEnter = (e.target as HTMLInputElement).checked;
  autosave();
});
el<HTMLInputElement>('roomAccent').addEventListener('input', (e) => {
  cur().accent = Number(`0x${(e.target as HTMLInputElement).value.replace('#', '')}`);
  draw();
  autosave();
});
el<HTMLSelectElement>('bkind').addEventListener('change', (e) => {
  const b = (cur().layout ?? [])[state.selected];
  if (!b) return;
  b.kind = (e.target as HTMLSelectElement).value as LayoutBlock['kind'];
  scheduleValidate();
  draw();
  autosave();
});
el<HTMLSelectElement>('snap').addEventListener('change', (e) => {
  state.snap = Number((e.target as HTMLSelectElement).value) || 1;
});

el('delBlockBtn').addEventListener('click', () => {
  if (state.selected >= 0) {
    (cur().layout ?? []).splice(state.selected, 1);
    state.selected = -1;
    refreshPanels();
    scheduleValidate();
    draw();
    autosave();
  }
});

el('addRoomBtn').addEventListener('click', () => {
  const id = `r${state.pack.rooms.length + 1}`;
  state.pack.rooms.push(newRoom(id));
  state.room = state.pack.rooms.length - 1;
  state.selected = -1;
  state.wave = 0;
  refreshPanels();
  scheduleValidate();
  draw();
  autosave();
});

el('delRoomBtn').addEventListener('click', () => {
  if (state.pack.rooms.length <= 1) return;
  state.pack.rooms.splice(state.room, 1);
  state.room = Math.max(0, state.room - 1);
  state.selected = -1;
  refreshPanels();
  scheduleValidate();
  draw();
  autosave();
});

el('addWaveBtn').addEventListener('click', () => {
  if (!cur().waves) cur().waves = [];
  (cur().waves as { spawns: { enemy: EnemyId; anchor: [number, number] }[] }[]).push({ spawns: [] });
  state.wave = (cur().waves as unknown[]).length - 1;
  refreshPanels();
  scheduleValidate();
  draw();
  autosave();
});

el('newBtn').addEventListener('click', () => {
  state.pack = newPack();
  state.room = 0;
  state.selected = -1;
  state.wave = 0;
  refreshPanels();
  scheduleValidate();
  draw();
  autosave();
});

el('builtinBtn').addEventListener('click', () => {
  state.pack = builtinAsPack();
  state.room = 0;
  state.selected = -1;
  state.wave = 0;
  refreshPanels();
  runValidate();
  draw();
  autosave();
});

el('exportBtn').addEventListener('click', () => {
  const { pack, issues } = checkPackShape(state.pack);
  if (!pack) {
    const first = issues.find((i) => i.level === 'error');
    alert(`还有错误，先修掉：\n${first?.where ?? ''} ${first?.message ?? ''}`);
    return;
  }
  const blob = new Blob([JSON.stringify(state.pack, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${state.pack.id || 'mypack'}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

el('importBtn').addEventListener('click', () => el<HTMLInputElement>('fileInput').click());
el<HTMLInputElement>('fileInput').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    const { pack, issues } = checkPackShape(raw);
    if (!pack) {
      alert(`导入失败：\n${issues.filter((i) => i.level === 'error').map((i) => `${i.where} ${i.message}`).join('\n')}`);
      return;
    }
    state.pack = pack;
    state.room = 0;
    state.selected = -1;
    state.wave = 0;
    refreshPanels();
    runValidate();
    draw();
    autosave();
  } catch (err) {
    alert(`JSON 解析失败：${String(err)}`);
  }
});

el('playBtn').addEventListener('click', () => {
  const { pack, issues } = checkPackShape(state.pack);
  if (!pack) {
    const first = issues.find((i) => i.level === 'error');
    alert(`还不能试玩：\n${first?.where ?? ''} ${first?.message ?? ''}`);
    return;
  }
  localStorage.setItem(LOCAL_KEY, JSON.stringify(state.pack));
  window.open(`./?map=local`, '_blank');
});

// ---------- 时间线 ----------
const tlCanvas = el<HTMLCanvasElement>('timeline');

async function loadSongList(): Promise<{ name: string; url: string }[]> {
  let songs: { name: string; url: string }[] = [];
  try {
    const res = await fetch('audio/index.json');
    if (res.ok) songs = ((await res.json()) as { songs?: { name: string; url: string }[] }).songs ?? [];
  } catch {
    /* 没有清单就用内置两首 */
  }
  if (!songs.length) {
    songs = [
      { name: 'Techno（第一关）', url: 'audio/track2.mp3' },
      { name: '合成器（教程）', url: 'audio/track.mp3' },
    ];
  }
  const sel = el<HTMLSelectElement>('songSelect');
  sel.innerHTML = songs.map((s) => `<option value="${s.url}">${s.name}</option>`).join('');
  const want = state.pack.soundtrack?.url;
  if (want && songs.some((s) => s.url === want)) sel.value = want;
  return songs;
}

function writeSoundtrack(): void {
  const song = timeline?.song;
  if (!song) return;
  const bar = (60 * 4) / song.bpm;
  const localName = song.url.startsWith('local:') ? song.url.slice(6) : '';
  state.pack.soundtrack = {
    // 本地文件只用来对齐：导出时改成 audio/<文件名>，把文件放进 audio/ 目录即可
    url: localName ? `audio/${localName}` : song.url,
    name: song.name,
    bpm: song.bpm,
    offsetSec: song.offsetSec,
    loopStart: song.offsetSec,
    loopEnd: song.offsetSec + Math.floor((song.duration - song.offsetSec) / bar) * bar,
  };
  el('tlInfo').textContent = `${song.name} · ${song.bpm.toFixed(2)} BPM · 首拍 ${song.offsetSec.toFixed(2)}s · ${Math.round(song.duration)}s`
    + (localName ? ` · 记得把 ${localName} 放进 audio/ 目录` : '');
  el<HTMLInputElement>('songBpm').value = song.bpm.toFixed(2);
  el<HTMLInputElement>('songOffset').value = song.offsetSec.toFixed(3);
}

function refreshNodeBar(): void {
  const node = timeline?.selectedNode ?? null;
  // 这根条永远保留高度：一隐藏就会把时间线画布顶上/推下，点击坐标全错位
  if (!node) {
    el('nodeWhat').textContent = '未选中节点（点时间线上的圆点/菱形）';
    el('nodeEnemyWrap').classList.add('hidden');
    el('nodeAnchorWrap').classList.add('hidden');
    el('nodeBeamsWrap').classList.add('hidden');
    el('nodeHint').classList.add('hidden');
    return;
  }
  el('nodeWhat').textContent = `${node.kind === 'spawn' ? '刷怪' : '攻击'} · 第 ${node.beat} 拍（第 ${Math.floor(node.beat / 4) + 1} 小节）`;
  el('nodeEnemyWrap').classList.toggle('hidden', node.kind !== 'spawn');
  el('nodeAnchorWrap').classList.toggle('hidden', node.kind !== 'spawn');
  el('nodeBeamsWrap').classList.toggle('hidden', node.kind !== 'attack');
  el('nodeHint').classList.toggle('hidden', node.kind !== 'spawn');
  if (node.kind === 'spawn') {
    el<HTMLSelectElement>('nodeEnemy').value = node.enemy ?? 'E1';
    el<HTMLInputElement>('nodeAx').value = String(node.anchor?.[0] ?? 0);
    el<HTMLInputElement>('nodeAz').value = String(node.anchor?.[1] ?? 0);
  } else {
    el<HTMLInputElement>('nodeBeams').value = String(node.beams ?? 1);
  }
}

async function bootTimeline(): Promise<void> {
  timeline = new Timeline({
    canvas: tlCanvas,
    getRoom: () => cur(),
    onChange: () => {
      refreshNodeBar();
      writeSoundtrack();
      autosave();
      scheduleValidate();
    },
  });

  const songs = await loadSongList();
  // 自动加载：有自带曲子就放它，否则先放清单第一首，省得空着
  const auto = state.pack.soundtrack?.url ?? songs[0]?.url;
  if (auto) {
    el('tlInfo').textContent = '解码 + 测速中…';
    await timeline.setSongUrl(auto).catch(() => { el('tlInfo').textContent = '曲子加载失败'; });
  }

  el<HTMLSelectElement>('songSelect').addEventListener('change', (e) => {
    const url = (e.target as HTMLSelectElement).value;
    void timeline?.setSongUrl(url).then(() => {
      writeSoundtrack();
      refreshNodeBar();
    });
  });

  el('songImportBtn').addEventListener('click', () => el<HTMLInputElement>('songFile').click());
  el<HTMLInputElement>('songFile').addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    el('tlInfo').textContent = '解码 + 测速中…';
    await timeline?.setSongFile(file);
    writeSoundtrack();
  });

  el('detectBtn').addEventListener('click', () => {
    timeline?.retryDetect();
    writeSoundtrack();
  });

  el<HTMLInputElement>('songBpm').addEventListener('change', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(v) || !timeline?.song) return;
    timeline.setTempo(v, timeline.song.offsetSec);
    writeSoundtrack();
  });
  el<HTMLInputElement>('songOffset').addEventListener('change', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(v) || !timeline?.song) return;
    timeline.setTempo(timeline.song.bpm, v);
    writeSoundtrack();
  });

  el('tlPlayBtn').addEventListener('click', () => {
    timeline?.toggle();
    el('tlPlayBtn').textContent = timeline?.isPlaying ? '暂停' : '播放';
  });
  el<HTMLInputElement>('tlZoom').addEventListener('input', (e) => {
    if (!timeline) return;
    timeline.pxPerBeat = Number((e.target as HTMLInputElement).value) || 56;
    timeline.draw();
  });
  el('tlClearBtn').addEventListener('click', () => {
    timeline?.clearChart();
    refreshNodeBar();
    autosave();
    scheduleValidate();
  });

  // 节点属性
  el<HTMLSelectElement>('nodeEnemy').addEventListener('change', (e) => {
    timeline?.setSelectedEnemy((e.target as HTMLSelectElement).value as EnemyId);
    draw();
  });
  el<HTMLInputElement>('nodeBeams').addEventListener('change', (e) => {
    timeline?.setSelectedBeams(Number((e.target as HTMLInputElement).value));
  });
  const applyAnchor = (): void => {
    const ax = Number(el<HTMLInputElement>('nodeAx').value);
    const az = Number(el<HTMLInputElement>('nodeAz').value);
    if (!Number.isFinite(ax) || !Number.isFinite(az)) return;
    timeline?.setSelectedAnchor([ax, az]);
    draw();
  };
  el<HTMLInputElement>('nodeAx').addEventListener('change', applyAnchor);
  el<HTMLInputElement>('nodeAz').addEventListener('change', applyAnchor);

  // 切房间要重画节点（每个房间一套谱面）
  timeline.draw();
}

// ---------- 存档 ----------
let saveTimer = 0;
function autosave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(state.pack));
    } catch {
      /* 满了就算了 */
    }
  }, 300);
}

function boot(): void {
  const raw = localStorage.getItem(DRAFT_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.rooms?.length) state.pack = parsed;
    } catch {
      /* 坏档忽略 */
    }
  }
  document.querySelectorAll<HTMLButtonElement>('.tool').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tool = btn.dataset.tool as Tool;
      document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('on', b === btn));
      el('toolTip').textContent = state.tool === 'select'
        ? '点选方块可拖动 / 右下角拖拽改大小 / 右键删除'
        : state.tool === 'spawn'
          ? '在画布上点一下，就在当前波里放一只怪'
          : state.tool === 'stairs'
            ? '从一个方向拖到另一个方向：起点是低的这头'
            : `拖一个矩形放下${state.tool === 'cover' ? '掩体' : state.tool === 'wall' ? '隔断墙' : '高台'}`;
      draw();
    });
  });
  document.querySelector<HTMLButtonElement>('.tool')?.classList.add('on');
  refreshPanels();
  runValidate();
  draw();
  void bootTimeline();
}

window.addEventListener('resize', () => {
  draw();
  timeline?.resize();
});
boot();

// 调试/自动化测试入口
(window as unknown as { __EDITOR__: unknown }).__EDITOR__ = {
  state,
  draw,
  refreshPanels,
  runValidate,
  get __timeline() {
    return timeline;
  },
};
