/**
 * 自检页（开发清单「每阶段有可验证产出」的落地）
 * 跑法：npm run dev 后打开 http://127.0.0.1:5273/tests.html
 * 覆盖：判定四档、伤害/连击公式、4 种怪的击破机制、谱面数据、音频时钟换算、存档计数
 */
import * as THREE from 'three';
import { gradeHit } from '../core/GameCtx';
import { JUDGE_MULTIPLIER } from '../core/Types';
import { createEnemy } from '../enemies/Enemies';
import type { GameCtx } from '../core/GameCtx';
import type { JudgeTier } from '../core/Types';
import { Weapon } from '../combat/Weapon';
import { AudioClock } from '../core/AudioClock';
import { timeTier } from '../combat/BeatJudge';
import { ROOMS, TRACK_FIRST } from '../level/Rooms';
import { Room } from '../level/Room';
import { TUTORIAL_STEPS } from '../ui/Tutorial';
import { Save } from '../save/Save';
import { AI_SLOP_PATTERNS, allNarrationGroups, allNarrationLines, filterLines, isAiSlop } from '../narrative/Story';

const out: string[] = [];
let pass = 0;
let fail = 0;

function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++;
    out.push(`PASS  ${name}${detail ? '  ' + detail : ''}`);
  } else {
    fail++;
    out.push(`FAIL  ${name}${detail ? '  ' + detail : ''}`);
  }
}

// ---------- 判定四档 ----------
const center = new THREE.Vector3(0, 0, 0);
const at = (d: number): THREE.Vector3 => new THREE.Vector3(d, 0, 0);
check('判定 Perfect (d=0.2R)', gradeHit(at(0.2), center, 1) === 'Perfect');
check('判定 Great (d=0.5R)', gradeHit(at(0.5), center, 1) === 'Great');
check('判定 Good (d=0.8R)', gradeHit(at(0.8), center, 1) === 'Good');
check('判定 Miss (d=1.4R)', gradeHit(at(1.4), center, 1) === 'Miss');
check('伤害倍率表 1.2/1.0/0.7/0',
  JUDGE_MULTIPLIER.Perfect === 1.2 && JUDGE_MULTIPLIER.Great === 1 &&
  JUDGE_MULTIPLIER.Good === 0.7 && JUDGE_MULTIPLIER.Miss === 0);

// ---------- 射速冷却（间隔以秒计，不是 1/fireRate） ----------
{
  const w2 = new Weapon(new THREE.Scene());
  check('冷却：首枪可以开', w2.canFire(10) === true);
  w2.fire({
    sfx: { shoot: () => {}, judge: () => {} },
    player: { addRecoil: () => {}, eyePosition: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1) },
    clock: { secondsPerBeat: 0.5 },
    projectiles: { hitTargets: () => [], shoot: () => false },
    roomFlash: () => {},
    hud: { showJudge: () => {}, showJudgeNote: () => {} },
  } as unknown as GameCtx, [], 10);
  check('冷却：间隔 50ms 时第二枪被挡', w2.canFire(10.05) === false);
  check('冷却：间隔 120ms 时可以再开', w2.canFire(10.12) === true);
  check('冷却：9.5 秒一次是错的（回归项）', w2.canFire(10.5) === true);
}

// ---------- 连击倍率 / 伤害公式 ----------
const w = new Weapon(new THREE.Scene());
w.stats.combo = 0;
check('连击 0 → 倍率 1.0', w.comboMultiplier === 1);
w.stats.combo = 25;
check('连击 25 → 倍率 1.1', Math.abs(w.comboMultiplier - 1.1) < 1e-9);
w.stats.combo = 400;
check('连击封顶 +50%', Math.abs(w.comboMultiplier - 1.5) < 1e-9);
const dmgPerfect = 60 * JUDGE_MULTIPLIER.Perfect * 1;
check('武器基础 60 + Perfect = 72', Math.abs(dmgPerfect - 72) < 1e-9);

// ---------- 桩 ctx ----------
const stubClock = { beat: 0, songTime: 0, secondsPerBeat: 0.5 } as unknown as AudioClock;
const judgeLog: JudgeTier[] = [];
const stubCtx = {
  scene: new THREE.Scene(),
  clock: stubClock,
  sfx: {
    kill: () => {}, warn: () => {}, spawn: () => {}, judge: () => {}, hurt: () => {},
    shoot: () => {}, dash: () => {}, jump: () => {}, door: () => {}, click: () => {},
    tone: () => {}, noise: () => {}, beam: () => {}, clear: () => {},
  },
  player: {
    eyePosition: new THREE.Vector3(0, 1.6, 8),
    pos: new THREE.Vector3(0, 0, 8),
    applyDamage: () => {},
  },
  hud: {
    showJudge: (t: JudgeTier) => judgeLog.push(t),
    toast: () => {}, setVitals: () => {}, setScore: () => {}, setEnemies: () => {},
    setObjective: () => {}, setRoom: () => {}, setAccent: () => {}, pulseBeat: () => {},
    narrate: async () => {}, damageFlash: () => {}, showInteract: () => {}, clearSubtitle: () => {},
    showJudgeNote: () => {},
  },
  lasers: { spawn: () => {}, count: 0, update: () => {}, clear: () => {} },
  difficulty: 'mid',
  warnTime: 0.5,
  beamDamage: 25,
  lastJudge: null,
  grid: 2,
  projectiles: { hitTargets: () => [], shoot: () => false },
  roomFlash: () => {},
  onEnemyKilled: () => {},
} as unknown as GameCtx;

// ---------- 掩体挡玩家子弹 ----------
{
  const w3 = new Weapon(new THREE.Scene());
  const target = createEnemy('E1', new THREE.Vector3(0, 2, -20));
  target.group.scale.setScalar(1);
  target.group.updateMatrixWorld(true);
  const cam = new THREE.PerspectiveCamera();
  const blockedCtx = {
    ...stubCtx,
    player: {
      eyePosition: new THREE.Vector3(0, 1.6, 8),
      pos: new THREE.Vector3(0, 0, 8),
      forward: new THREE.Vector3(0, 0, -1),
      viewCamera: cam,
      addRecoil: () => {},
      applyDamage: () => {},
    },
    freeDistance: () => 5,
  } as unknown as GameCtx;
  w3.fire(blockedCtx, [target], 10);
  check('掩体挡玩家子弹（血量不掉）', target.hp === 100, `hp=${target.hp}`);

  const w4 = new Weapon(new THREE.Scene());
  const target2 = createEnemy('E1', new THREE.Vector3(0, 2, -20));
  target2.group.scale.setScalar(1);
  target2.group.updateMatrixWorld(true);
  const openCtx = {
    ...blockedCtx,
    freeDistance: () => 90,
  } as unknown as GameCtx;
  w4.fire(openCtx, [target2], 10);
  check('没有遮挡时子弹能打到（一枪碎）', !target2.alive,
    `alive=${target2.alive} hp=${target2.hp} hits=${w4.lastShotInfo.hits} assist=${w4.lastShotInfo.assist}`);
}

// ---------- E1：单段血条，多次命中累计 ----------
{
  const e = createEnemy('E1', new THREE.Vector3(0, 2, 0));
  check('E1 初始 hp=100', e.hp === 100);
  e.onHit(e.center.clone(), 'Perfect', stubCtx, 72);
  check('E1 一枪即碎（demo 手感）', !e.alive);
}

// ---------- E2：移动期不可击碎 / 窗口期一击破 ----------
{
  const e = createEnemy('E2', new THREE.Vector3(0, 2, 0));
  (stubClock as unknown as { beat: number }).beat = 0.4; // 前 2 拍 = 移动期
  e.update(0.016, 0, stubCtx);
  const miss = e.onHit(e.center.clone(), 'Perfect', stubCtx, 72);
  check('E2 移动期命中无效', miss === false && e.alive);
  (stubClock as unknown as { beat: number }).beat = 2.6; // 后 2 拍 = 静止窗口
  e.update(0.016, 0, stubCtx);
  e.onHit(e.center.clone(), 'Perfect', stubCtx, 72);
  check('E2 窗口期一击破', !e.alive);
}

// ---------- E3：计数型血条，踩拍翻倍 ----------
{
  const e = createEnemy('E3', new THREE.Vector3(0, 2, 0));
  const c = stubCtx as unknown as { lastJudge: { tier: JudgeTier; dtMs: number } | null };
  c.lastJudge = { tier: 'Perfect', dtMs: 0 }; // 时间档 Perfect → 每次 -2
  const before = (e as unknown as { value: number }).value;
  check('E3 初始点击数 = 5', before === 5);
  e.onHit(e.center.clone(), 'Perfect', stubCtx, 0);
  const after1 = (e as unknown as { value: number }).value;
  check('E3 踩拍点击一次 -2', after1 === 3, `value=${after1}`);
  c.lastJudge = { tier: 'Great', dtMs: 60 }; // 未踩准 → -1
  e.onHit(e.center.clone(), 'Perfect', stubCtx, 0);
  const after2 = (e as unknown as { value: number }).value;
  check('E3 未踩准点击一次 -1', after2 === 2, `value=${after2}`);
  e.onHit(e.center.clone(), 'Perfect', stubCtx, 0);
  e.onHit(e.center.clone(), 'Perfect', stubCtx, 0);
  check('E3 归零击破', !e.alive);
}

// ---------- E4：顺序链式，错序无效 ----------
{
  const e = createEnemy('E4', new THREE.Vector3(0, 2, 0));
  e.group.updateMatrixWorld(true);
  e.group.scale.setScalar(1); // 跳过出生缩放，避免所有球挤在原点
  e.group.updateMatrixWorld(true);
  const targets = e.hitTargets();
  check('E4 球数量 = 4', targets.length === 4, `n=${targets.length}`);
  const wp = (i: number): THREE.Vector3 => targets[i].getWorldPosition(new THREE.Vector3());
  const wrong = e.onHit(wp(2), 'Perfect', stubCtx, 0);
  check('E4 跳打第 3 球无效', wrong === false && e.alive);
  const ok1 = e.onHit(wp(0), 'Perfect', stubCtx, 0);
  check('E4 命中首球推进', ok1 === true && (e as unknown as { activeIndex: number }).activeIndex === 1);
  for (let i = 1; i < 4; i++) e.onHit(wp(i), 'Perfect', stubCtx, 0);
  check('E4 依次 4 球击破', !e.alive);
}

// ---------- 时间判定矩阵（清单 J3 / T2） ----------
{
  const clock = { secondsPerBeat: 0.5 } as unknown as AudioClock; // 120 BPM
  const at = (dtMs: number): number => (4 + dtMs / 1000 / 0.5) * 0.5; // 第 4 拍为基准

  check('时间档 8 分 0ms = Perfect', timeTier(clock, at(0), 2).tier === 'Perfect');
  check('时间档 8 分 30ms = Perfect', timeTier(clock, at(30), 2).tier === 'Perfect');
  check('时间档 8 分 60ms = Great', timeTier(clock, at(60), 2).tier === 'Great');
  check('时间档 8 分 110ms = Good', timeTier(clock, at(110), 2).tier === 'Good');
  check('时间档 8 分 130ms = Miss', timeTier(clock, at(130), 2).tier === 'Miss');
  check('时间档 16 分 50ms = Great', timeTier(clock, at(50), 4).tier === 'Great');
  check('时间档 16 分 61ms = Miss（越过半格）', timeTier(clock, at(61), 4).tier === 'Miss');
  check('16 分网格 Good 不可达（半格 62.5ms < 85ms）',
    timeTier(clock, at(58), 4).tier === 'Miss' && timeTier(clock, at(55), 4).tier === 'Great');
  const early = timeTier(clock, at(-40), 2);
  check('早于格点 dt 为负', early.dtMs < 0, `${early.dtMs.toFixed(1)}ms`);
  const late = timeTier(clock, at(40), 2);
  check('晚于格点 dt 为正', late.dtMs > 0, `${late.dtMs.toFixed(1)}ms`);
}

// ---------- 谱面数据 ----------
for (const r of ROOMS) {
  if (r.waves?.length) {
    const total = r.waves.reduce((n, w) => n + w.spawns.length, 0);
    check(`波次 ${r.id} 有 4~5 波`, r.waves.length >= 4 && r.waves.length <= 5, `n=${r.waves.length}`);
    check(`波次 ${r.id} 每波 2~5 只`, r.waves.every((w) => w.spawns.length >= 2 && w.spawns.length <= 5));
    check(`波次 ${r.id} 紫球同屏 ≤2`, r.waves.every((w) => w.spawns.filter((s) => s.enemy === 'E4').length <= 2));
    check(`波次 ${r.id} 总人数 8~22`, total >= 8 && total <= 22, `n=${total}`);
    check(`波次 ${r.id} 有掩体`, (r.layout ?? []).filter((b) => b.kind !== 'wall').length >= 4, `${(r.layout ?? []).length} 块`);
    check(`波次 ${r.id} 有巨构`, Boolean(r.vista && r.vista !== 'none'), String(r.vista));
    check(`波次 ${r.id} 用第一关的曲子`, r.track?.bpm === 130.83, `${r.track?.bpm}`);
    continue;
  }
  if (r.kind !== 'arena' && r.kind !== 'boss') continue;
  const c = r.chart;
  if (!c) continue;
  check(`谱面 ${r.id} 有刷怪点`, c.spawns.length > 0, `n=${c.spawns.length}`);
  const sorted = c.attacks.every((a, i) => i === 0 || a.beat >= c.attacks[i - 1].beat);
  check(`谱面 ${r.id} 攻击点按 beat 有序`, sorted);
  const inRange = c.spawns.every((s) => s.beat >= 0 && s.beat < c.endBeat);
  check(`谱面 ${r.id} 事件在曲长内`, inRange);
  check(`谱面 ${r.id} 配了曲子`, Boolean(r.track));
  check(`谱面 ${r.id} 刷怪点全在强拍`, c.spawns.every((sp) => sp.beat % 4 === 0 || sp.onBeat === false));
  check(`谱面 ${r.id} 有判定网格`, c.grid === 2 || c.grid === 4);
  const gapsBt = c.attacks.slice(1).map((a, i) => a.beat - c.attacks[i].beat);
  check(`谱面 ${r.id} 攻击间隔 ∈ {2,4,8}`, gapsBt.every((g) => [2, 4, 8].includes(g)), [...new Set(gapsBt)].join('/'));
  const tr = r.track!;
  const barSec = (tr.beatsPerBar * 60) / tr.bpm;
  const musicAt = r.musicAtSec ?? tr.offsetSec;
  const rel = (musicAt - tr.offsetSec) / barSec;
  check(`音乐 ${r.id} 起点在小节线`, Math.abs(rel - Math.round(rel)) * barSec < 0.001, `${musicAt}s`);

  // 攻击节奏：约每 2 秒一轮，且全部落在拍上
  const spb = 60 / tr.bpm;
  const gaps = c.attacks.slice(1).map((a, i) => (a.beat - c.attacks[i].beat) * spb);
  const avg = gaps.length ? gaps.reduce((x, y) => x + y, 0) / gaps.length : 0;
  const uniform = gaps.every((g) => Math.abs(g - avg) < 1e-6);
  // BOSS 是压轴房，故意加密到 1 秒一轮（每 2 拍）
  const wantMin = r.kind === 'boss' ? 0.8 : 1.6;
  const wantMax = r.kind === 'boss' ? 1.2 : 2.6;
  check(`攻击节奏 ${r.id} 约 ${r.kind === 'boss' ? '1' : '2'} 秒一轮`, avg >= wantMin && avg <= wantMax, `平均 ${avg.toFixed(2)}s / ${gaps.length + 1} 轮`);
  check(`攻击节奏 ${r.id} 均匀（全落拍上）`, uniform && gaps.every((g) => Math.abs(g / spb - Math.round(g / spb)) < 1e-6));
  check(`攻击轮次 ${r.id} 足够密集`, c.attacks.length >= 6, `n=${c.attacks.length}`);
}

// ---------- 章节结构 / 教程 ----------
{
  const chapters = new Set(ROOMS.map((r) => r.chapter ?? 0));
  check('关卡分两章', chapters.has(0) && chapters.has(1), [...chapters].join(','));
  const demo = ROOMS.filter((r) => (r.chapter ?? 0) === 0);
  const extra = ROOMS.filter((r) => (r.chapter ?? 0) === 1);
  check('试玩段至少 6 房（含教程）', demo.length >= 6, `n=${demo.length}`);
  check('教程段沿用原曲（120 BPM）', demo.every((r) => (r.track ?? TRACK_FIRST).bpm === 120));
  check('第一关用用户提供的曲子', ROOMS.filter((r) => (r.chapter ?? 0) === 1).every((r) => (r.track ?? TRACK_FIRST).bpm === 130.83));
  check('第一关 4 个战斗房 + 衔接', extra.filter((r) => r.waves?.length).length === 4, `n=${extra.filter((r) => r.waves?.length).length}`);
  check('第一关不配台词', extra.every((r) => r.narration.length === 0));
  check('章节顺序：气闸在 BOSS 之后、新关卡之前',
    ROOMS.findIndex((r) => r.id === 'gate') > ROOMS.findIndex((r) => r.id === 'boss')
    && ROOMS.findIndex((r) => r.id === 'n1') > ROOMS.findIndex((r) => r.id === 'gate'));
  check('终端在最后一间', ROOMS[ROOMS.length - 1].kind === 'terminal');

  check('教程步骤 ≥ 6', TUTORIAL_STEPS.length >= 6, `n=${TUTORIAL_STEPS.length}`);
  check('教程步骤 id 不重复', new Set(TUTORIAL_STEPS.map((s) => s.id)).size === TUTORIAL_STEPS.length);
  const roomIds = new Set(ROOMS.map((r) => r.id));
  check('教程步骤都挂在真实存在的房间上', TUTORIAL_STEPS.every((s) => s.rooms.every((id) => roomIds.has(id))),
    TUTORIAL_STEPS.flatMap((s) => s.rooms.filter((id) => !roomIds.has(id))).join(','));
  check('教程每步都有 ttl（不会卡住流程）', TUTORIAL_STEPS.every((s) => s.ttl > 0));
  check('教程文案简短（≤18 字）', TUTORIAL_STEPS.every((s) => s.text.length <= 18));
  check('教程文案通过 AI 味过滤', TUTORIAL_STEPS.every((s) => !isAiSlop(s.text)));
}

// ---------- 掩体：真的能挡激光 ----------
{
  const n1 = ROOMS.find((r) => r.id === 'n1')!;
  const room = new Room(n1);
  // 穿过中央掩体
  const through = room.world.freeDistance(
    new THREE.Vector3(0, 2.2, 12), new THREE.Vector3(0, 0, -1), 30,
  );
  check('掩体挡弹道：中央大箱后面打不到', through < 17, `${through.toFixed(1)}m`);
  // 空档能通
  const clear = room.world.freeDistance(
    new THREE.Vector3(13, 2.2, 12), new THREE.Vector3(0, 0, -1), 30,
  );
  check('掩体档之间的空档能打穿', clear > 25, `${clear.toFixed(1)}m`);
  check('掩体登记进小地图', room.coverRects.length >= 4, `n=${room.coverRects.length}`);
  room.dispose();
}

// ---------- 音频时钟换算 ----------
{
  const clock = new AudioClock();
  clock.start(120, 2);
  // 第 0 拍 = audioStart + preRoll；第 4 拍 = 第 0 拍 + 4 * 0.5s
  const t0 = clock.timeOfBeat(0);
  const t4 = clock.timeOfBeat(4);
  check('timeOfBeat 4 拍 = 2.000s @120BPM', Math.abs((t4 - t0) - 2) < 1e-9, `${(t4 - t0).toFixed(4)}s`);
  check('预卷把第 0 拍推到 audioStart 之后', t0 - clock.audioStart > 1.9);
}

// ---------- 存档计数 ----------
{
  const s = new Save();
  s.data.cleared = ['A', 'B'];
  s.data.deaths = 3;
  const d = s.countDigits();
  check('计数随进度递增', d[0] < d[1] && d[1] < d[2], d.join(','));
}

// ---------- 旁白语感（口语转录，不许写成书面句） ----------
{
  const lines = allNarrationLines();
  check('旁白：台词库里所有行非空', lines.every((l) => l.trim().length > 0), `n=${lines.length}`);

  // 逗号是书面语的指纹：一句里超过 1 个逗号就不像人说话
  const commaCounts = lines.map((l) => (l.match(/，/g) ?? []).length);
  const maxComma = Math.max(...commaCounts);
  const avgComma = commaCounts.reduce((a, b) => a + b, 0) / lines.length;
  const worst = lines[commaCounts.indexOf(maxComma)];
  check('旁白：单句逗号 ≤1', maxComma <= 1, `最多 ${maxComma} 个「${worst}」`);
  check('旁白：逗号密度低（平均 <0.35）', avgComma < 0.35, `平均 ${avgComma.toFixed(2)}`);

  const tooLong = lines.filter((l) => l.length > 30);
  check('旁白：单句不超过 30 字', tooLong.length === 0, tooLong.slice(0, 2).join(' / '));

  const banned = lines.filter((l) => /循环|建造者|系统|亲爱的|玩家|勇敢的/.test(l));
  check('旁白：不说破设定（无禁用词）', banned.length === 0, banned.slice(0, 2).join(' / '));

  const parallel = lines.filter((l) => /每一次.*都是|都是.*每一次|；/.test(l));
  check('旁白：无排比/分号', parallel.length === 0, parallel.slice(0, 2).join(' / '));

  // 新增：整库必须通过 AI 味过滤器（否则运行时会静音，等于哑巴旁白）
  const slop = lines.filter((l) => isAiSlop(l));
  check('旁白：全库通过 AI 味过滤', slop.length === 0, slop.slice(0, 3).join(' / '));

  // 第三人称叙述：必须有足够多"你+动作"的句子（不要求每句都以你开头，承接句可以省主语）
  const third = lines.filter((l) => /^你/.test(l.trim()));
  check('旁白：有足够多以"你"开头的动作句', third.length >= 35, `${third.length} 句`);
  const groups = allNarrationGroups();
  const talkAboutPlayer = groups.filter((g) => g.some((l) => l.includes('你')));
  check('旁白：绝大多数段落都在讲玩家', talkAboutPlayer.length / groups.length > 0.8,
    `${talkAboutPlayer.length}/${groups.length} 段`);

  // 新增：不能出现"我"当主角的抒情（叙述者可以自称，但不能变成内心独白式抒情）
  const lyric = lines.filter((l) => /我感到|我想起|我的心/.test(l));
  check('旁白：无内心独白式抒情', lyric.length === 0, lyric.slice(0, 2).join(' / '));
}

// ---------- AI 味过滤器本身 ----------
{
  check('过滤：识别"不是A而是B"', isAiSlop('这不是恐惧，而是习惯。'));
  check('过滤：识别比喻腔', isAiSlop('灯光仿佛在呼吸。'));
  check('过滤：识别廉价宏大词', isAiSlop('这是你注定的宿命。'));
  check('过滤：识别多逗号书面句', isAiSlop('门开了，灯灭了，你走了。'));
  check('过滤：放行正常叙述', !isAiSlop('你打碎了第一只白球。'));
  const kept = filterLines(['你往前走了。', '这不是恐惧，而是习惯。']);
  check('过滤：逐句剔除，保留干净的', kept.length === 1 && kept[0] === '你往前走了。', kept.join('/'));
  check('过滤：黑名单条目数合理', AI_SLOP_PATTERNS.length >= 8, `${AI_SLOP_PATTERNS.length} 条`);
}

// ---------- 输出 ----------
const box = document.getElementById('out')!;
box.textContent = out.join('\n');
const summary = `${pass} passed, ${fail} failed`;
const head = document.getElementById('summary')!;
head.textContent = summary;
head.className = fail === 0 ? 'ok' : 'bad';
(window as unknown as { __TEST__: unknown }).__TEST__ = { pass, fail, out };
