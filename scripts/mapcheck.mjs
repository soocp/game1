/**
 * mapcheck —— 房间可走性检查（找出"走不过去 / 跳不上去"的地方）
 *
 * 做法：把房间地板切成 0.35m 的格子，每格取脚下支撑高度并检查玩家身位放不放得下；
 *       相邻格高度差 ≤0.45m（玩家 stepUp / 斜坡抬升）且身位放得下才算连通，然后从出生点洪泛，
 *       检查：① 能不能走到门前 ② 每个高台能不能从地面走上去 ③ 有没有孤岛区域。
 *
 * 用法：node scripts/mapcheck.mjs [roomId...]（默认检查所有 chapter>=1 的房间）
 */
import { chromium } from 'playwright-core';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.env.ECHO_URL || 'http://127.0.0.1:5274/';

const browser = await chromium.launch({
  executablePath: EDGE, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__ECHO__), null, { timeout: 20000 });

const res = await page.evaluate(async (only) => {
  const { Room } = await import('/src/level/Room.ts');
  const { ROOMS } = await import('/src/level/Rooms.ts');
  const out = [];
  const STEP = 0.45;
  const CELL = 0.35;

  for (const def of ROOMS) {
    if ((def.chapter ?? 0) < 1) continue;
    if (only.length && !only.includes(def.id)) continue;
    const room = new Room(def);
    const [w, h, d] = def.size;

    const nx = Math.floor(w / CELL);
    const nz = Math.floor(d / CELL);
    const heights = new Float32Array(nx * nz);
    const solidTop = new Float32Array(nx * nz); // 用于判定"这格是不是实心柱"
    const idx = (ix, iz) => iz * nx + ix;
    const px = (ix) => -w / 2 + (ix + 0.5) * CELL;
    const pz = (iz) => -d / 2 + (iz + 0.5) * CELL;

    // supportHeight 只用到 x/z，传个鸭子类型对象即可（避免在浏览器里解析裸 'three' 说明符）
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const p = { x: px(ix), z: pz(iz) };
        // feetY 给个够大的值：取这一格的"最高可站面"（掩体顶 = 2.2、墙顶 = 6…）
        const top = room.world.supportHeight(p, 0.3, 99, 0);
        heights[idx(ix, iz)] = top;
        solidTop[idx(ix, iz)] = top;
      }
    }

    // 每格再查一次"玩家这个身位放得下吗"：只比高度会把 0.5m 窄缝当成能过，
    // 实际走进去会被两侧掩体夹住（就是"卡碰撞箱"）
    const R = 0.42;
    const blocked = new Uint8Array(nx * nz);
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const id = idx(ix, iz);
        if (room.world.isBlocked(px(ix), pz(iz), R, heights[id], 1.72)) blocked[id] = 1;
      }
    }

    // 从出生点洪泛（高度差 ≤ STEP 且身位放得下才算能走）
    const start = { ix: Math.round((0 + w / 2) / CELL - 0.5), iz: Math.round((d / 2 - 3 + d / 2) / CELL - 0.5) };
    const seen = new Uint8Array(nx * nz);
    const q = [start];
    if (!blocked[idx(start.ix, start.iz)]) seen[idx(start.ix, start.iz)] = 1;
    while (q.length) {
      const c = q.pop();
      const hc = heights[idx(c.ix, c.iz)];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nxI = c.ix + dx;
        const nzI = c.iz + dz;
        if (nxI < 0 || nzI < 0 || nxI >= nx || nzI >= nz) continue;
        const id = idx(nxI, nzI);
        if (seen[id]) continue;
        if (blocked[id]) continue;
        const hn = heights[id];
        if (Math.abs(hn - hc) > STEP) continue;
        seen[id] = 1;
        q.push({ ix: nxI, iz: nzI });
      }
    }

    // 门格
    const doorIx = Math.round((0 + w / 2) / CELL - 0.5);
    const doorIz = Math.round((0.8) / CELL - 0.5);
    const doorOk = Boolean(seen[idx(doorIx, doorIz)]);

    // 高台（layout 里 kind=platform）能不能走上去
    const platforms = (def.layout ?? []).filter((b) => b.kind === 'platform');
    const unreachable = [];
    for (const p of platforms) {
      const cx = Math.round((p.x + w / 2) / CELL - 0.5);
      const cz = Math.round((p.z + d / 2) / CELL - 0.5);
      const topY = (p.y0 ?? 0) + p.h;
      // 台面足迹里任意一格可达即算能上去（中间可能压着更高的墙，不能只看中心）
      let ok = false;
      const x0 = Math.ceil((p.x - p.w / 2 + 0.3 + w / 2) / CELL - 0.5);
      const x1 = Math.floor((p.x + p.w / 2 - 0.3 + w / 2) / CELL - 0.5);
      const z0 = Math.ceil((p.z - p.d / 2 + 0.3 + d / 2) / CELL - 0.5);
      const z1 = Math.floor((p.z + p.d / 2 - 0.3 + d / 2) / CELL - 0.5);
      for (let iz = Math.max(0, z0); iz <= Math.min(nz - 1, z1) && !ok; iz++) {
        for (let ix = Math.max(0, x0); ix <= Math.min(nx - 1, x1) && !ok; ix++) {
          const id = idx(ix, iz);
          if (seen[id] && Math.abs(heights[id] - topY) < 0.2) ok = true;
        }
      }
      void cx; void cz;
      if (!ok) unreachable.push([p.x, p.z, topY]);
    }

    // 被掩体压住的可行走地面：地面高度 < 0.05 且不可达
    let blockedFloor = 0;
    for (let i = 0; i < seen.length; i++) if (!seen[i] && heights[i] < 0.05) blockedFloor++;

    // 门前方 6m 的通路（宽 3.6m）是否可达
    let doorPath = 0;
    for (let iz = 0; iz < Math.round(6 / CELL); iz++) {
      for (let ix = doorIx - 5; ix <= doorIx + 5; ix++) {
        if (ix < 0 || ix >= nx) continue;
        if (seen[idx(ix, iz)]) doorPath++;
      }
    }

    out.push({
      id: def.id,
      size: [w, h, d],
      doorOk,
      doorPath,
      platforms: platforms.length,
      unreachable,
      blockedFloor,
      blockedRatio: +(blockedFloor / (nx * nz)).toFixed(3),
      maxHeight: +Math.max(...heights).toFixed(2),
    });
    room.dispose();
  }
  return out;
}, process.argv.slice(2));

let fail = 0;
for (const r of res) {
  const okDoor = r.doorOk && r.doorPath > 40;
  const okPlat = r.unreachable.length === 0;
  if (!okDoor || !okPlat) fail++;
  console.log(`${okDoor && okPlat ? 'PASS' : 'FAIL'}  ${r.id}  门可走=${r.doorOk} 门前通路=${r.doorPath} 高台=${r.platforms} 上不去=${JSON.stringify(r.unreachable)} 最高支撑=${r.maxHeight}`);
}
console.log(fail === 0 ? `\nPASS ${res.length} 房可走` : `\nFAIL ${fail} 房有走不通的地方`);
await browser.close();
process.exit(fail === 0 ? 0 : 1);
