/**
 * chartlint —— 谱面网格校验（改造清单 G5）
 * 规则：所有事件必须落在小节/判定网格上，例外必须显式声明 onBeat:false。
 * 现在同一份脚本也校验"波次房"：每波人数、锚点范围、紫球上限。
 */
import { build } from 'esbuild';

const out = await build({
  entryPoints: ['src/level/Rooms.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'neutral',
  logLevel: 'silent',
});
const code = out.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const { ROOMS, TRACK } = mod;

let errors = 0;
const say = (ok, msg) => {
  if (!ok) errors++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
};

const BAR = 4;
for (const r of ROOMS) {
  const track = r.track ?? TRACK;
  const barSec = (track.beatsPerBar * 60) / track.bpm;
  const barErrMs = (sec) => {
    const rel = (sec - track.offsetSec) / barSec;
    return Math.abs(rel - Math.round(rel)) * barSec * 1000;
  };

  // ---------- 波次房 ----------
  if (r.waves?.length) {
    const total = r.waves.reduce((n, w) => n + w.spawns.length, 0);
    const purpleWaves = r.waves.filter((w) => w.spawns.filter((s) => s.enemy === 'E4').length > 2);
    say(purpleWaves.length === 0, `${r.id} 紫球同屏 ≤2（波次制保证）`);
    say(total >= 6 && total <= 26, `${r.id} 总刷怪 ${total}（6~26）`);
    say(!!r.layout?.length, `${r.id} 有地形布局（掩体 ${r.layout?.length ?? 0} 块）`);
    say(!!r.vista && r.vista !== 'none', `${r.id} 配了巨构背景（${r.vista}）`);
    say(Math.max(r.size[0], r.size[2]) >= 40, `${r.id} 房间够大 ${r.size[0]}x${r.size[2]}`);
    const badAnchor = r.waves.flatMap((w) => w.spawns).filter((s) => Math.abs(s.anchor[0]) > 1 || Math.abs(s.anchor[1]) > 1);
    say(badAnchor.length === 0, `${r.id} 刷怪锚点在 -1~1`);
    const off = r.musicAtSec ?? track.offsetSec;
    say(barErrMs(off) < 1, `${r.id} 音乐起点在小节线（误差 ${barErrMs(off).toFixed(2)}ms）`);
    continue;
  }

  const chart = r.chart;
  if (!chart) {
    // 非战斗房只校验音乐起点
    const off = r.musicAtSec ?? track.offsetSec;
    say(barErrMs(off) < 1, `${r.id} 音乐起点在小节线（误差 ${barErrMs(off).toFixed(2)}ms）`);
    continue;
  }
  const grid = chart.grid ?? 2;
  const step = BAR / grid;

  // 1. 网格合法性
  const badGrid = chart.spawns.filter((s) => Math.abs(s.beat / 0.25 - Math.round(s.beat / 0.25)) > 1e-6);
  say(badGrid.length === 0, `${r.id} 刷怪点都在 0.25 拍网格上`);

  // 2. 弱拍豁免
  const weak = chart.spawns.filter((s) => s.beat % BAR !== 0 && s.onBeat !== false);
  say(weak.length === 0, `${r.id} 刷怪点落在强拍${weak.length ? `（违规 ${weak.map((s) => s.beat).join(',')}）` : ''}`);

  // 3. 攻击点在判定网格上
  const badAtk = chart.attacks.filter((a) => Math.abs(a.beat % step) > 1e-6);
  say(badAtk.length === 0, `${r.id} 攻击点对齐 ${grid === 2 ? '8' : '16'} 分网格`);

  // 4. 段落
  const badSec = chart.sections.filter((s) => s.beat % BAR !== 0);
  say(badSec.length === 0, `${r.id} 段落切换在整小节`);

  // 5. 曲长
  say(chart.endBeat % BAR === 0, `${r.id} 曲长 ${chart.endBeat} 拍是整小节`);

  // 6. 攻击间隔只允许 2/4/8 拍
  const gaps = chart.attacks.slice(1).map((a, i) => a.beat - chart.attacks[i].beat);
  const badGap = gaps.filter((g) => ![2, 4, 8].includes(g));
  say(badGap.length === 0, `${r.id} 攻击间隔 ∈ {2,4,8}${badGap.length ? `（违规 ${badGap.join(',')}）` : `（实测 ${[...new Set(gaps)].join('/')}）`}`);

  // 7. 音乐起点
  const off = r.musicAtSec ?? track.offsetSec;
  say(barErrMs(off) < 1, `${r.id} 音乐起点在小节线（误差 ${barErrMs(off).toFixed(2)}ms）`);
}

console.log(errors === 0 ? `\nPASS ${ROOMS.length} 房 / 0 违规` : `\nFAIL ${errors} 项违规`);
process.exit(errors === 0 ? 0 : 1);
