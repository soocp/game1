/**
 * main —— 《回声终点 Echo Terminus》主循环
 * 流程：大厅 → A(E1) → 通道 → B(E2) → C(E3) → D(E4) → 补给 → BOSS → 终端
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

import { AudioClock } from './core/AudioClock';
import { MusicPlayer } from './core/Music';
import { Sfx } from './core/Sfx';
import { Input } from './core/Input';
import type { GameCtx } from './core/GameCtx';
import { JUDGE_MULTIPLIER, type Difficulty, type EnemyId, type JudgeTier, type RoomDef, type WaveDef } from './core/Types';

import { Player } from './player/Player';
import { Weapon } from './combat/Weapon';
import { LaserManager } from './combat/Laser';
import { OrbitalStrikeManager } from './combat/OrbitalStrike';
import { ProjectileManager } from './combat/Projectile';
import { createEnemy, E3BlueSphere } from './enemies/Enemies';
import type { Enemy } from './enemies/Enemy';

import { Room } from './level/Room';
import { CollisionWorld } from './level/Collision';
import { CHAPTER_TITLES, ROOMS, TRACK, TRACK2, TRACK_FIRST } from './level/Rooms';
import { packToRooms } from './level/LevelPack';
import { listCustomPacks, loadCustomPack, type PackEntry } from './level/CustomMaps';
import type { TrackDef } from './core/Types';

import { HUD, type EndStats, type LevelItem } from './ui/HUD';
import { Tutorial } from './ui/Tutorial';

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing element #${id}`);
  return e as T;
}
import { Settings, type SettingsData } from './ui/Settings';
import { SettingsPanel } from './ui/SettingsPanel';
import { Save } from './save/Save';
import { endingLeft, endingLoop, endingReturn, META_TRUTH, Narrator, roomNarration, terminalNote, titleMeta, wakeNarration } from './narrative/Story';

type State = 'title' | 'playing' | 'paused' | 'terminal' | 'ending';

const DIFF: Record<Difficulty, { warn: number; dmg: number; beams: number }> = {
  low: { warn: 0.8, dmg: 15, beams: 1 },
  mid: { warn: 0.5, dmg: 25, beams: 1 },
  high: { warn: 0.3, dmg: 40, beams: 3 },
};

/** 选关表：只暴露两关的入口房（0 = 教程大厅，9 = 第一关第一房） */
const LEVELS = [
  { no: '00', name: '教程 · 回声终点', sub: '四间教学 + BOSS · 八步上手', tag: 'LEVEL 00', room: 0 },
  { no: '01', name: '第一关 · 环形城', sub: '4 房 · 掩体 · 深井 · 巨构', tag: 'LEVEL 01', room: 9 },
];

function pickDifficulty(): Difficulty {
  const q = new URLSearchParams(location.search).get('diff');
  if (q === 'low' || q === 'mid' || q === 'high') return q;
  return 'mid';
}

class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloomPass!: UnrealBloomPass;
  private settings = new Settings();
  private settingsPanel!: SettingsPanel;
  private hud = new HUD();
  private save = new Save();
  private clockAudio = new AudioClock();
  private music: MusicPlayer;
  private musicReady: Promise<void> | null = null;
  /** 第一关的曲子：单独一个播放器，换关只换"谁在放" */
  private musicB: MusicPlayer;
  /** 自定义关卡的曲子（一首一份，按需加载） */
  private musicC: MusicPlayer;
  private musicCUrl = '';
  private musicBReady: Promise<void> | null = null;
  private trackBAvailable = true;
  private activeTrack: TrackDef = TRACK_FIRST;
  private calibMode = new URLSearchParams(location.search).get('calib') === '1';
  private sfx: Sfx;
  private input: Input;
  private player: Player;
  private weapon: Weapon;
  private lasers: LaserManager;
  private strikes: OrbitalStrikeManager;
  private projectiles: ProjectileManager;
  private ctx: GameCtx;

  private state: State = 'title';
  private room: Room | null = null;
  private roomIndex = 0;
  private enemies: Enemy[] = [];
  private totalSpawns = 0;
  private spawnedCount = 0;
  private killedCount = 0;
  private unbindBeat: (() => void) | null = null;
  private spawnMap = new Map<number, { enemy: EnemyId; anchor: [number, number] }[]>();
  private windupMap = new Map<number, number>();
  private sectionMap = new Map<number, { name: string; accent?: number }>();
  /** 波次（Ultrakill 式：清完一波，下一波在下一小节刷） */
  private waves: WaveDef[] = [];
  private waveIndex = -1;
  private nextWaveBeat = 0;
  private chapter = 0;
  private chapterShown = -1;
  /** 选关页是从标题还是从暂停进的：返回时要回对地方 */
  private levelReturn: 'title' | 'pause' = 'title';
  /** 当前在跑的房间表：内置战役，或者一个自定义关卡包 */
  private rooms: RoomDef[] = ROOMS;
  private packId = 'builtin';
  /** ?map= 只处理一次：startGame 会被 startCustomPack 再调用，不设标志会无限递归 */
  private mapParamHandled = false;
  private packName = '内置战役';
  private customPacks: PackEntry[] = [];
  private tutorial!: Tutorial;
  private difficulty = pickDifficulty();
  private lastTime = 0;
  private playSeconds = 0;
  private respawnTimer = 0;
  private clearTimer = 0;
  private cleared = false;
  private terminalTriggered = false;
  private attackIndex = 0;
  private frameSeq = 0;
  private minimapAt = 0;
  private musicSaveAt = 0;
  private parryTotal = 0;
  /** 顿帧剩余时间（清场等重击时用，只影响画面/物理，不影响音频时钟） */
  private hitStop = 0;
  private calibReturn: 'title' | 'pause' = 'title';
  /** 动态分辨率：帧率顶不住就往下调渲染分辨率 */
  private resScale = 1;
  private frameMs = 16.7;
  private resAdjustAt = 0;
  /** 校准节拍基准（调试/测试用） */
  calibInfo: { t0: number; beatMs: number; beats: number } | null = null;
  private attackFrameSeq = -1;
  private skippedAttackRounds = 0;
  private rawCursor = 0;
  private roomBeat0 = 0;
  private grazeTotal = 0;
  private dodgeTotal = 0;
  private grazeSfxAt = 0;
  private threatTimer = 0;
  private lastSpreadAngles: number[] = [];
  private beamsFired = 0;
  private autoAttack = true;
  private analyser: AnalyserNode | null = null;
  private lastMusicStart: {
    offsetSec: number; at: number; loopStart: number; loopEnd: number; fadeIn?: number;
  } | null = null;
  private laserLog: { fireAt: number; devMs: number }[] = [];
  private roundTimes: number[] = [];
  private spawnLog: { id: string; beat: number; chartBeat: number }[] = [];
  private narrator!: Narrator;
  private prevPos = new THREE.Vector3();
  /** 每帧复用的躯干点（激光命中/威胁判定都要） */
  private torso = new THREE.Vector3();
  private lastYaw = 0;
  /** 本房累计转过多少弧度（教程"转身"用，走动不影响） */
  private yawTotal = 0;
  private movedTotal = 0;
  private jumpTimes: number[] = [];
  private turnAccum = 0;
  private turnAnchor = new THREE.Vector3();
  private turnAnchorAt = 0;
  private lockedDoorSaid = false;
  private walkAwayTime = 0;
  private doorOpenSaid = false;
  private errorStreak = 0;
  private lastBeatSeen = -1;
  private beatStall = 0;
  crashOnce = false;

  constructor() {
    if (new URLSearchParams(location.search).get('fresh') === '1') this.save.reset();

    const canvas = document.getElementById('scene') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    // 初始分辨率交给 applyResolution（分辨率上限由设置里的画质档决定）
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene.background = new THREE.Color(0x040406);
    this.scene.fog = new THREE.Fog(0x040406, 26, 78);

    this.camera = new THREE.PerspectiveCamera(80, window.innerWidth / window.innerHeight, 0.06, 220);
    // 第一人称光剑挂在相机下，相机必须在场景里才会被渲染
    this.scene.add(this.camera);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      // 泛光按半分辨率算：视觉上几乎看不出差别，开销只有 1/4
      new THREE.Vector2(window.innerWidth / 2, window.innerHeight / 2), 0.62, 0.55, 0.74,
    );
    this.composer.addPass(this.bloomPass);

    this.music = new MusicPlayer(this.clockAudio);
    this.musicReady = this.music
      .load(TRACK.audioUrl)
      .catch((err: Error) => this.hud.fatal(`音乐加载失败：${err.message}`));
    // 第一关的曲子放后台预载：加载不到就退回教程曲，不让整局卡在加载上
    this.musicC = new MusicPlayer(this.clockAudio);
    this.musicB = new MusicPlayer(this.clockAudio);
    this.musicBReady = this.musicB
      .load(TRACK2.audioUrl)
      .catch(() => { this.trackBAvailable = false; });
    void this.musicBReady;
    this.sfx = new Sfx(this.clockAudio);
    this.input = new Input(canvas);
    this.lasers = new LaserManager(this.scene);
    this.strikes = new OrbitalStrikeManager(this.scene);
    this.projectiles = new ProjectileManager(this.scene);
    this.weapon = new Weapon(this.scene);
    this.player = new Player(this.camera, this.input, new CollisionWorld());

    this.ctx = {
      scene: this.scene,
      clock: this.clockAudio,
      sfx: this.sfx,
      player: this.player,
      hud: this.hud,
      lasers: this.lasers,
      difficulty: this.difficulty,
      warnTime: DIFF[this.difficulty].warn,
      beamDamage: DIFF[this.difficulty].dmg,
      lastJudge: null,
      grid: 2,
      projectiles: this.projectiles,
      roomFlash: (v: number) => this.room?.flash(v),
      onEnemyKilled: (e) => this.onEnemyKilled(e),
      freeDistance: (from, dir, maxDist) => (
        this.room ? this.room.world.freeDistance(from, dir, maxDist) : maxDist
      ),
    };

    this.narrator = new Narrator(this.hud);
    this.tutorial = new Tutorial(this.hud);

    // ---------- 设置 ----------
    this.settings.load();
    this.settingsPanel = new SettingsPanel(this.settings, () => this.runCalibrationFromUI());
    this.settings.onChange = (d) => this.applySettings(d);
    this.applySettings(this.settings.data);
    this.player.onDash = () => {
      this.sfx.dash();
      this.player.addShake(0.16);
      this.narrator.fire('dash');
      this.narrator.fire('hintDash');
      this.tutorial.notify('dash');
    };
    this.player.onJump = () => {
      this.sfx.jump();
      const now = performance.now();
      this.jumpTimes = this.jumpTimes.filter((t) => now - t < 6000);
      this.jumpTimes.push(now);
      if (this.jumpTimes.length >= 5) {
        this.jumpTimes = [];
        this.narrator.fire('jumpSpam');
      }
    };
    this.player.onDoubleJump = () => {
      this.sfx.doubleJump();
      this.player.addShake(0.09);
    };
    this.player.onLand = () => this.sfx.dash();

    this.bindUI();
    this.save.beginSession();
    this.hud.showTitle(titleMeta(this.save.data));
    this.buildBackdrop();

    if (this.save.data.ending === 'loop' && this.save.data.sessions >= 3) {
      const e = endingReturn(this.save.data.sessions);
      this.hud.showEnding(e.eyebrow, e.title, e.body, null);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.state === 'playing') void this.pause();
      } else {
        this.lastTime = performance.now();
      }
    });

    window.addEventListener('error', (e) => this.hud.fatal(`脚本错误：${e.message}`));
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason as { message?: string } | undefined;
      this.hud.fatal(`未处理异常：${r?.message ?? String(e.reason)}`);
    });

    window.addEventListener('resize', () => this.onResize());
    this.lastTime = performance.now();
    requestAnimationFrame((t) => this.tick(t));

    (window as unknown as { __ECHO__: unknown }).__ECHO__ = this.debugApi();
  }

  // ---------- 启动 / 菜单 ----------

  private bindUI(): void {
    document.getElementById('startBtn')!.addEventListener('click', () => {
      if (this.calibMode) {
        this.calibMode = false;
        void this.runCalibration().then(() => this.startGame());
        return;
      }
      void this.startGame();
    });
    document.getElementById('newGameBtn')!.addEventListener('click', () => {
      this.save.reset();
      this.restartRun();
    });
    document.getElementById('settingsBtn')!.addEventListener('click', () => this.settingsPanel.open());
    document.getElementById('levelsBtn')!.addEventListener('click', () => this.openLevelSelect());
    document.getElementById('pauseLevelsBtn')!.addEventListener('click', () => this.openLevelSelect());
    document.getElementById('levelBackBtn')!.addEventListener('click', () => {
      this.hud.showLevelSelect(false);
      if (this.levelReturn === 'pause') this.hud.showPause(true);
      else this.hud.showTitle(titleMeta(this.save.data));
    });
    document.getElementById('calibSkipBtn')!.addEventListener('click', () => this.closeCalibration());
    document.getElementById('pauseSettingsBtn')!.addEventListener('click', () => this.settingsPanel.open());
    document.getElementById('resumeBtn')!.addEventListener('click', () => void this.resume());
    document.getElementById('restartBtn')!.addEventListener('click', () => this.restartRun());
    document.getElementById('againBtn')!.addEventListener('click', () => {
      this.hud.hideEnding();
      this.hud.showTitle(titleMeta(this.save.data));
      this.state = 'title';
      this.music.stop(true);
      this.clockAudio.stop();
      this.buildBackdrop();
    });

    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape') return;
      if (this.state === 'playing') void this.pause();
      else if (this.state === 'paused') void this.resume();
    });

    this.input.onUnlockedClick = () => {
      if (this.state === 'paused' && !this.modalOpen()) void this.resume();
    };

    // 暂停层盖住了画布，画布收不到点击：在文档层接住"点空白处继续"
    // 但校准/设置/选关这些弹层开着时不能顺手把游戏恢复——校准就是被这条抢掉的
    document.addEventListener('mousedown', (e) => {
      if (this.state !== 'paused') return;
      if (this.modalOpen()) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'BUTTON' || t.tagName === 'INPUT')) return;
      void this.resume();
    });

    this.input.onLockChange = (locked) => {
      if (!locked && this.state === 'playing') void this.pause();
      this.hud.showLockHint(this.state === 'playing' && !locked);
    };
  }

  /** ?calib=1：跟着节拍器点 16 下，取中位数写进 AudioClock.calibMs（清单 C6） */
  /**
   * 延迟校准：120BPM 节拍器 + 视觉脉冲，点 16 下取中位数。
   * 结束后**必须**关掉全屏层，否则它会盖住游戏、导致点不了。
   */
  private async runCalibration(): Promise<void> {
    const screen = el('calibScreen');
    const ring = el('calibRing');
    const core = el('calibCore');
    const judge = el('calibJudge');
    const pips = el('calibPips');
    const countEl = el('calibCount');
    const tip = el('calibTip');

    // 记录从哪来的，结束后回哪去
    this.calibReturn = this.state === 'paused' ? 'pause' : 'title';

    screen.classList.remove('hidden');
    this.hud.hideTitle();
    this.hud.showPause(false);
    this.hud.setVisible(false);
    if (pips.childElementCount === 0) {
      for (let i = 0; i < 16; i++) pips.appendChild(document.createElement('i'));
    }
    for (const pip of Array.from(pips.children)) pip.classList.remove('on');
    judge.classList.remove('on');
    countEl.textContent = '0 / 16';
    tip.textContent = '听到一下，点一下。点 16 下就行。';

    const ctx = this.clockAudio.ctx;
    await this.clockAudio.unlock();
    await ctx.resume().catch(() => undefined);

    // 计时用 performance.now：AudioContext 未进入 running 时 currentTime 不前进，
    // 会让"拍点判定"全部落在窗口外、视觉脉冲也卡住。
    const BPM = 120;
    const beatMs = (60 / BPM) * 1000;
    const BEATS = 16;
    const t0 = performance.now() + 600; // 留出准备时间
    this.calibInfo = { t0, beatMs, beats: BEATS };

    let done = false;
    const deltas: number[] = [];
    let raf = 0;
    let nextClick = 0; // 已经排到第几拍的声音

    const stop = (): void => {
      done = true;
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };

    const finish = (result: 'ok' | 'skip'): void => {
      if (done) return;
      stop();
      if (result === 'ok' && deltas.length >= 4) {
        const sorted = [...deltas].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)];
        this.clockAudio.setCalibMs(Math.round(median));
        tip.textContent = `好了。偏移 ${median > 0 ? '+' : ''}${median.toFixed(0)} ms，已经存下了。`;
        countEl.textContent = '完成';
      } else {
        tip.textContent = '没测到足够的点。先不调整。';
        countEl.textContent = '跳过';
      }
      window.setTimeout(() => this.closeCalibration(), 900);
    };

    const onDown = (): void => {
      if (done) return;
      const rel = (performance.now() - t0) / beatMs;
      if (rel < -0.5 || rel > BEATS + 0.5) return;
      const nearest = Math.round(rel);
      const d = performance.now() - (t0 + nearest * beatMs);
      if (Math.abs(d) > 420) return;
      deltas.push(d);
      const idx = Math.min(BEATS - 1, Math.max(0, nearest));
      (pips.children[idx] as HTMLElement | undefined)?.classList.add('on');
      countEl.textContent = `${deltas.length} / ${BEATS}`;

      judge.textContent = `${d < 0 ? 'EARLY' : 'LATE'} ${Math.abs(Math.round(d))}ms`;
      judge.style.color = Math.abs(d) < 45 ? '#7dffb0' : Math.abs(d) < 110 ? '#ffd166' : '#ff6b86';
      judge.classList.add('on');
      this.sfx.judge(Math.abs(d) < 45 ? 'Perfect' : Math.abs(d) < 110 ? 'Great' : 'Good');

      if (deltas.length >= BEATS) finish('ok');
    };

    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') finish('skip');
    };

    // 视觉脉冲 + 节拍器发声（音频上下文正常时才响，视觉始终有效）
    const tickVisual = (): void => {
      if (done) return;
      const rel = (performance.now() - t0) / beatMs;

      // 到点就发一声
      while (nextClick < BEATS && rel >= nextClick) {
        const loud = nextClick % 4 === 0;
        if (ctx.state === 'running') {
          this.sfx.clickAt(ctx.currentTime + 0.02, loud ? 1600 : 1120, loud ? 0.55 : 0.34);
        }
        nextClick++;
      }

      const phase = rel - Math.floor(rel);
      const k = Math.max(0, 1 - Math.abs(phase) * 2.2);
      ring.style.transform = `scale(${(1.18 - 0.3 * k).toFixed(3)})`;
      ring.style.opacity = String(0.25 + 0.65 * k);
      ring.style.borderColor = `rgba(255,255,255,${(0.35 + 0.6 * k).toFixed(2)})`;
      core.style.transform = `scale(${(1 + 0.5 * k).toFixed(3)})`;
      core.style.boxShadow = `0 0 ${(18 + 30 * k).toFixed(0)}px rgba(255,255,255,${(0.55 + 0.4 * k).toFixed(2)})`;

      if (rel > BEATS + 1.2) finish('skip');
      raf = requestAnimationFrame(tickVisual);
    };
    requestAnimationFrame(tickVisual);

    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
  }

  /** 选关页：内置两关 + public/maps 里的自定义关卡 */
  private async openLevelSelect(): Promise<void> {
    this.levelReturn = this.state === 'paused' ? 'pause' : 'title';
    this.hud.hideTitle();
    this.hud.showPause(false);
    this.hud.showLevelSelect(true);

    const items: LevelItem[] = [
      { kind: 'heading', name: '内置战役' },
      ...LEVELS.map((l) => ({ kind: 'item' as const, no: l.no, name: l.name, sub: l.sub, tag: l.tag, key: `room:${l.room}` })),
    ];

    this.customPacks = await listCustomPacks();
    items.push({ kind: 'heading', name: '自定义关卡（public/maps）' });
    if (!this.customPacks.length) {
      items.push({ kind: 'item', no: '–', name: '还没有自定义关卡', sub: '把 JSON 放进 public/maps 并在 index.json 里登记', tag: 'HOW TO', key: 'none' });
    } else {
      this.customPacks.forEach((p, i) => {
        items.push({ kind: 'item', no: `C${i + 1}`, name: p.name, sub: p.sub ?? p.file, tag: 'CUSTOM', key: `pack:${p.id}` });
      });
    }
    items.push({ kind: 'item', no: '✎', name: '打开地图编辑器', sub: '在浏览器里画房间，实时校验，一键试玩', tag: 'EDITOR', key: 'editor' });

    this.hud.renderLevels(items, (key) => {
      if (key === 'none') return;
      if (key === 'editor') {
        window.open('./editor.html', '_blank');
        return;
      }
      if (key.startsWith('pack:')) {
        void this.startCustomPack(key.slice(5));
        return;
      }
      if (key.startsWith('room:')) void this.startAt(Number(key.slice(5)));
    });
  }

  /** 从选关页直接开打：把存档指针挪到该关入口，再走正常开局流程 */
  private async startAt(room: number): Promise<void> {
    this.hud.showLevelSelect(false);
    this.hud.hideTitle();
    this.hud.showPause(false);
    this.weapon.reset();
    this.save.advance(room);
    await this.startGame();
  }

  /** 有没有弹层盖在上面（校准/设置/选关） */
  private modalOpen(): boolean {
    for (const id of ['calibScreen', 'settingsScreen', 'levelScreen']) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) return true;
    }
    return false;
  }

  /** 关掉所有全屏层（避免任何一层残留后挡住输入） */
  private hideAllScreens(): void {
    for (const id of ['titleScreen', 'levelScreen', 'pauseScreen', 'settingsScreen', 'calibScreen', 'endScreen', 'terminalScreen']) {
      document.getElementById(id)?.classList.add('hidden');
    }
  }

  /** 关掉校准层并回到来源界面（标题 / 暂停） */
  private closeCalibration(): void {
    el('calibScreen').classList.add('hidden');
    if (this.calibReturn === 'pause') {
      this.hud.showPause(true);
    } else {
      this.hud.showTitle(titleMeta(this.save.data));
      this.hud.setVisible(false);
    }
  }

  /** 设置改动即时生效（不改难度：难度锁定在开局） */
  /** 按画质档 + 动态系数决定渲染分辨率 */
  private applyResolution(): void {
    const dpr = window.devicePixelRatio || 1;
    const cap = this.settings.data.quality === 'high' ? 1.75
      : this.settings.data.quality === 'mid' ? 1.25 : 1;
    const pr = Math.max(0.7, Math.min(dpr, cap) * this.resScale);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    // composer.setSize 会把每个 pass 都按全分辨率重设：泛光再按回半分辨率
    this.bloomPass.setSize(window.innerWidth / 2, window.innerHeight / 2);
    this.bloomPass.enabled = this.settings.data.bloom && this.settings.data.quality !== 'low';
    this.hud.resNote = pr / Math.max(0.7, Math.min(dpr, cap));
  }

  private applySettings(d: SettingsData): void {
    this.applyResolution();
    this.music.setVolume(d.music);
    this.sfx.volume = d.sfx;
    this.player.sensitivity = d.sensitivity;
    this.player.shakeEnabled = d.shake;
    this.bloomPass.enabled = d.bloom && d.quality !== 'low';
    this.narrator.enabled = d.narration;
  }

  /** 从设置面板进延迟校准：关掉面板，走一次节拍器 */
  private runCalibrationFromUI(): void {
    this.settingsPanel.close();
    void this.runCalibration();
  }

  private async startGame(): Promise<void> {
    // 载入期间把标题留在屏幕上（并且按钮上给个反馈），不要黑屏干等
    const btn = document.getElementById('startBtn') as HTMLButtonElement | null;
    const label = btn?.textContent ?? '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '载 入 中…';
    }
    await this.clockAudio.unlock();
    // 两首曲子都可能被第一间房用到：都解码完再开局，避免进了房间没声
    await Promise.all([this.musicReady ?? Promise.resolve(), this.musicBReady ?? Promise.resolve()]);
    if (btn) {
      btn.disabled = false;
      btn.textContent = label;
    }
    this.hideAllScreens();
    this.hud.hideTitle();
    this.hud.hideEnding();
    this.hud.setVisible(true);
    this.save.beginSession();
    this.weapon.reset();
    this.playSeconds = 0;
    const resumeAt = this.packId === 'builtin'
      ? Math.min(this.save.data.currentRoom ?? 0, this.rooms.length - 1)
      : 0;
    this.roomIndex = resumeAt;
    this.state = 'playing';
    this.music.stop(true);
    this.musicB.stop(true);
    this.clockAudio.stop();
    this.narrator.reset();
    this.tutorial.reset();
    this.chapterShown = -1;
    this.loadRoom(resumeAt, wakeNarration());
    const locked = await this.input.requestLock();
    this.hud.showLockHint(!locked);
    // ?map=demo 直接进自定义关卡（编辑器"试玩"按钮用）
    const want = new URLSearchParams(location.search).get('map');
    if (want && !this.mapParamHandled) {
      this.mapParamHandled = true;
      void this.startCustomPack(want);
    }
  }

  private async pause(): Promise<void> {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    // 必须主动交出指针锁：锁定状态下所有鼠标事件都被投递给画布，
    // 暂停菜单的按钮会点不到（表现就是"点设置/选关没反应，反而继续了"）
    this.input.exitLock();
    this.hud.showPause(true);
    this.hud.showLockHint(false);
    this.input.enabled = false;
    this.input.clearClicks();
    await this.clockAudio.pause();
  }

  private async resume(): Promise<void> {
    if (this.state !== 'paused') return;
    this.hud.showPause(false);
    el('settingsScreen').classList.add('hidden');
    el('calibScreen').classList.add('hidden');
    this.hud.showPause(false);
    this.state = 'playing';
    this.input.enabled = true;
    this.errorStreak = 0;
    this.lastTime = performance.now(); // 避免暂停时长被算进一帧的 dt
    await this.clockAudio.resume();
    // 浏览器在 ESC 退出指针锁定后有约 1.25s 冷却，requestPointerLock 会被拒绝。
    // 失败时不要留在"看起来能玩但鼠标不能转"的半死状态：给出提示，点击画面即可重新锁定。
    const locked = await this.input.requestLock();
    this.hud.showLockHint(!locked);
    // ?map=demo 直接进自定义关卡（编辑器"试玩"按钮用）
    const want = new URLSearchParams(location.search).get('map');
    if (want && !this.mapParamHandled) {
      this.mapParamHandled = true;
      void this.startCustomPack(want);
    }
  }

  private restartRun(): void {
    this.hud.showPause(false);
    this.hud.hideEnding();
    this.input.enabled = true;
    this.weapon.reset();
    this.roomIndex = 0;
    this.playSeconds = 0;
    this.save.advance(0);
    this.state = 'playing';
    void this.clockAudio.resume();
    this.music.stop(true);
    this.musicB.stop(true);
    this.clockAudio.stop();
    this.narrator.reset();
    this.tutorial.reset();
    this.chapterShown = -1;
    this.loadRoom(0, wakeNarration());
    void this.input.requestLock().then((ok) => this.hud.showLockHint(!ok));
  }

  // ---------- 房间 ----------

  private buildBackdrop(): void {
    this.clearRoomObjects();
    const room = new Room(this.rooms[0] ?? ROOMS[0]);
    this.scene.add(room.group);
    this.room = room;
    this.player.setWorld(room.world);
    this.player.reset(room.spawnPoint, 0);
    this.hud.setAccent((this.rooms[0] ?? ROOMS[0]).accent);
  }

  private clearRoomObjects(): void {
    this.unbindBeat?.();
    this.unbindBeat = null;
    for (const e of this.enemies) e.dispose();
    this.enemies = [];
    this.lasers.clear();
    this.strikes.clear();
    this.projectiles.clear();
    this.room?.dispose();
    this.room = null;
    this.spawnMap.clear();
    this.windupMap.clear();
    this.sectionMap.clear();
  }

  /** 整首歌只起一次：预卷一小节，之后换房不再重启（音乐连贯） */
  private startMusicTimeline(track: TrackDef = TRACK, player: MusicPlayer = this.music): void {
    const barSec = (track.beatsPerBar * 60) / track.bpm;
    this.clockAudio.start(track.bpm, barSec);
    this.activeTrack = track;

    // 不从曲头开始：接着上次放到的位置（对齐小节的整倍），
    // 没有记录时从第一个有鼓的小节（loopStart）进，避开前奏的安静段。
    const key = `echo.musicAt:${track.audioUrl}`;
    const saved = Number(sessionStorage.getItem(key) ?? NaN);
    let startSec = Number.isFinite(saved) && saved > track.loopStart + 0.5 ? saved : track.loopStart;
    startSec = Math.round((startSec - track.offsetSec) / barSec) * barSec + track.offsetSec;
    if (startSec < track.loopStart) startSec = track.loopStart;
    if (startSec > track.loopEnd - barSec * 8) startSec = track.loopStart;

    const fadeIn = Math.max(2.2, barSec * 1.2);
    this.lastMusicStart = {
      offsetSec: startSec,
      at: this.clockAudio.audioStart,
      loopStart: track.loopStart,
      loopEnd: track.loopEnd,
      fadeIn,
    };
    player.start({
      at: this.clockAudio.audioStart,
      offsetSec: startSec,
      loopStart: track.loopStart,
      loopEnd: track.loopEnd,
      // 长淡入：从静音慢慢推到满音量，不再"啪"地一声进来
      fadeIn,
    });
  }

  /**
   * 换曲：只在章节交界（气闸房）发生。
   * 先把旧曲切掉、把节拍时钟按新 BPM 重启，再让新曲从它自己的小节头淡入——
   * 时钟与曲子必须同时归零，否则新谱面会整体错半拍。
   */
  private switchTrack(track: TrackDef): void {
    const isCustom = track.audioUrl !== TRACK2.audioUrl && track.audioUrl !== TRACK.audioUrl;
    // 自定义曲子没解码成功就退回第一关的曲子，别让整局静音
    let next = track;
    if (isCustom) {
      if (this.musicCUrl !== track.audioUrl) {
        next = TRACK2;
        this.hud.toast('曲子没加载成功，先用第一关的曲子顶着（谱面会错位）', 3000);
      }
    } else if (track.audioUrl === TRACK2.audioUrl && !this.trackBAvailable) {
      next = TRACK;
    }
    const player = next.audioUrl === TRACK2.audioUrl ? this.musicB
      : next.audioUrl === TRACK.audioUrl ? this.music
        : this.musicC;
    const old = player === this.music ? this.musicB : player === this.musicB ? this.music : this.musicB;
    // 交叉淡入淡出：旧曲 1.4s 退，新曲 2.2s 起，过门时不会出现一刀切的静音
    old.fadeOut(1.4);
    player.stop(true);
    this.clockAudio.stop();
    this.startMusicTimeline(next, player);
    // 歌曲时间归零了：射速冷却的旧时间戳必须一起清掉
    this.weapon.resetCooldown();
  }

  /** 本房的谱面原点：对齐到下一小节，并留一小节给玩家准备 */
  private nextRoomBeat(): number {
    if (!this.clockAudio.isRunning) return 0;
    const bar = this.activeTrack.beatsPerBar;
    const beat = this.clockAudio.beat;
    return Math.ceil((beat + 0.05) / bar) * bar + bar;
  }

  private loadRoom(index: number, entryLine?: string[]): void {
    const def = this.rooms[Math.max(0, Math.min(this.rooms.length - 1, index))];
    if (!def) return;
    this.clearRoomObjects();
    this.roomIndex = index;
    this.cleared = false;
    this.clearTimer = 0;
    this.respawnTimer = 0;
    this.killedCount = 0;
    this.spawnedCount = 0;
    this.attackIndex = 0;
    this.beamsFired = 0;
    this.laserLog = [];
    this.rawCursor = 0;
    this.lastBeatSeen = -1;
    this.beatStall = 0;
    this.roundTimes = [];
    this.terminalTriggered = false;

    // 换章：换曲 + 换节拍网格。必须在建房间/算谱面原点之前做完。
    const track = def.track ?? TRACK;
    if (!this.clockAudio.isRunning || this.activeTrack.audioUrl !== track.audioUrl) {
      this.switchTrack(track);
    }
    this.chapter = def.chapter ?? 0;
    this.narrator.muted = this.chapter >= 1;
    this.tutorial.setEnabled(this.chapter === 0 && this.packId === 'builtin');
    this.tutorial.enterRoom(def.id);

    const room = new Room(def);
    this.scene.add(room.group);
    this.room = room;
    this.player.setWorld(room.world);
    this.player.reset(room.spawnPoint, 0);

    const sub = def.kind === 'boss'
      ? '复合段落 · 机制切换'
      : this.chapter === 0 ? '新手教程 · 四个房间' : def.track?.name ?? '';
    this.hud.setRoom(def.title, sub);
    this.hud.setAccent(def.accent);
    if (def.track) this.hud.setTempo(def.track.bpm);
    this.hud.setScore(0, 0);
    this.hud.setEnemies(0, 0);
    this.spawnLog = [];
    this.hud.showInteract(null);
    this.sfx.spawn();

    // 谱面（老房间走 chart，新关卡走 waves）
    const chart = def.chart;
    this.ctx.grid = chart?.grid ?? 2;
    this.roomBeat0 = this.nextRoomBeat();
    this.waves = def.waves ? def.waves.slice() : [];
    this.waveIndex = -1;
    this.totalSpawns = chart
      ? chart.spawns.length
      : this.waves.length
        ? this.waves.reduce((n, w) => n + w.spawns.length, 0)
        : def.enemies.length;
    if (chart) {
      for (const s of chart.spawns) {
        const arr = this.spawnMap.get(this.roomBeat0 + s.beat) ?? [];
        arr.push({ enemy: s.enemy, anchor: s.anchor ?? [0, 0] });
        this.spawnMap.set(this.roomBeat0 + s.beat, arr);
      }
      // 攻击谱面记录的是「激光发射拍」；提前一拍做预警，让激光正好落在拍点上
      for (const a of chart.attacks) this.windupMap.set(this.roomBeat0 + a.beat - 1, a.beams ?? 1);
      for (const s of chart.sections) this.sectionMap.set(this.roomBeat0 + s.beat, { name: s.name, accent: s.accent });
    }
    // 波次房：给两小节进场时间，之后每清一波在下一小节刷下一波
    this.nextWaveBeat = this.roomBeat0 + 8;
    if (this.waves.length) {
      this.hud.setObjective(`第 1 / ${this.waves.length} 波 · 清空开门`);
    } else {
      this.hud.setObjective(def.lockOnEnter ? '清空房间才能开门' : '灯条指向门');
    }

    this.unbindBeat = this.clockAudio.onBeat((beat, beatTime, missed) => this.onBeat(beat, beatTime, missed));

    if (def.waveMode === 'instant') {
      def.enemies.forEach((id, i) => this.spawn(id, [0, 0], i));
    }

    if (def.lockOnEnter && this.totalSpawns > 0) {
      room.setLocked(true);
      this.sfx.door(false);
    } else {
      room.setLocked(false);
    }

    // 第一关起不配台词：叙述者闭嘴，房间只靠灯和声音说话
    const ambient = this.chapter >= 1 ? [] : (entryLine ?? roomNarration(def, this.save));
    // 换房间时打断上一句：新房间的碎嘴要立刻接上，不然会隔好几秒才说
    this.narrator.interrupt(ambient);
    // 关掉旁白时把残留字幕也抹掉，否则上一章的句子会挂在屏幕中间
    if (this.chapter >= 1) this.hud.clearSubtitle();
    const delay = this.hud.estimateNarrationMs(ambient) + 400;
    const roomAtLoad = index;
    const later = (fn: () => void): void => {
      window.setTimeout(() => {
        if (this.state === 'playing' && this.roomIndex === roomAtLoad) fn();
      }, delay);
    };
    if (def.kind === 'supply') later(() => this.narrator.fire('supply', true));
    if (def.id === 'A') later(() => this.narrator.fire('hintBeat', true));
    if (def.id === 'C') later(() => this.narrator.fire('hintOrb', true));
    if (def.id === 'D') later(() => this.narrator.fire('hintStrike', true));
    if (def.kind === 'boss') later(() => this.narrator.fire('endDoor', true));
    if (def.kind === 'terminal') later(() => this.narrator.fire('ending', true));
    if (def.kind === 'arena' && this.save.data.cleared.includes(def.id)) {
      later(() => this.narrator.fire('repeatRoom', true));
    }

    // 章节过场卡：只在进入第一关时出一次（第 0 关刚离开标题页，再弹就是重复且挡门）
    if (this.chapter !== this.chapterShown) {
      this.chapterShown = this.chapter;
      const card = CHAPTER_TITLES[this.chapter];
      if (card && this.chapter > 0) this.hud.chapterCard(card.eyebrow, card.title, card.sub);
    }

    this.lockedDoorSaid = false;
    this.doorOpenSaid = false;
    this.walkAwayTime = 0;
    this.movedTotal = 0;
    this.yawTotal = 0;
    this.turnAccum = 0;
    this.turnAnchor.copy(this.player.pos);
    this.turnAnchorAt = performance.now();
    this.prevPos.copy(this.player.pos);
    this.hud.setEnemies(this.totalSpawns - this.killedCount, this.totalSpawns);
  }

  private onBeat(beat: number, beatTime: number, missed: number): void {
    this.trySpawnWave(beat);
    this.waveAttacks(beat, beatTime);

    const spawns = this.spawnMap.get(beat);
    if (spawns) {
      for (const s of spawns) {
        this.spawn(s.enemy, s.anchor, this.spawnedCount, beat);
        this.spawnedCount++;
      }
    }

    const section = this.sectionMap.get(beat);
    if (section) {
      this.hud.toast(section.name, 1400);
      if (section.accent !== undefined) this.hud.setAccent(section.accent);
    }

    // C5：掉帧补拍时同一帧可能跨过多拍，攻击只允许执行一轮（内容不丢，但不同帧堆叠）
    if (this.autoAttack && this.windupMap.has(beat)) {
      if (this.attackFrameSeq === this.frameSeq) {
        this.skippedAttackRounds++; // 同一帧的第二轮：丢弃（清单 C5）
      } else {
        this.attackFrameSeq = this.frameSeq;
        this.performAttacks(beatTime);
      }
      void missed;
    }
  }

  private spawn(id: EnemyId, anchor: [number, number], seed: number, beat = this.clockAudio.beat, quiet = false): void {
    if (!this.room) return;
    const pos = this.room.spawnPosition(anchor, seed);
    const e = createEnemy(id, pos, seed);
    this.scene.add(e.group);
    this.enemies.push(e);
    this.sfx.spawn();
    this.spawnLog.push({ id, beat, chartBeat: beat - this.roomBeat0 });
    if (!quiet) this.hud.toast(`出现：${e.def.name} — ${e.def.label}`, 1600);
  }

  /**
   * 波次导演（Ultrakill 式）：
   * 上一波清空 → 等下一个整拍 → 整波一起刷。刷怪点固定、顺序固定，
   * 玩家能背下来"这波从哪边来"，但节奏跟着自己打得多快走。
   */
  private trySpawnWave(beat: number, force = false): void {
    if (!this.waves.length) return;
    if (this.waveIndex >= this.waves.length - 1) return;
    if (this.enemies.some((e) => e.alive)) return;
    if (!force && beat < this.nextWaveBeat) return;

    this.waveIndex++;
    const wave = this.waves[this.waveIndex];
    for (const s of wave.spawns) {
      this.spawn(s.enemy, s.anchor, this.spawnedCount, beat, true);
      this.spawnedCount++;
    }
    this.nextWaveBeat = beat + 4;
    const n = this.waveIndex + 1;
    this.hud.toast(`WAVE ${n} / ${this.waves.length}`, 1100);
    this.hud.setObjective(`第 ${n} / ${this.waves.length} 波 · 清空开门`);
    this.room?.flash(1.6);
    this.sfx.door(true);
    // 每波开场给一句提示音式的"来了"（不抢音乐，只做心理锚点）
    this.sfx.warn();
  }

  /**
   * 波次房的攻击节奏：这些房间没有 chart.attacks 表，
   * 所以按"每个小节最后一拍起手"持续施压（激光正好落在下一小节头）。
   * 不补这段，新关卡的怪就只会站着不动。
   */
  private waveAttacks(beat: number, beatTime: number): void {
    if (!this.waves.length || !this.autoAttack) return;
    if (beat < this.roomBeat0 + 3) return;
    if (((beat % 4) + 4) % 4 !== 3) return;
    if (this.attackFrameSeq === this.frameSeq) return;
    this.attackFrameSeq = this.frameSeq;
    this.performAttacks(beatTime);
  }

  /**
   * 一轮攻击编排（每轮约 2 秒，锚定音频拍点）
   * 三种形态交替，避免玩家找到固定躲法：
   *   0 直射齐射：每只活怪一束，逼横向位移
   *   1 扇形三束：单怪覆盖一片，逼离轴走位
   *   2 小夹角双击：每只活怪两束，逼拉开距离
   */
  private performAttacks(baseTime = this.clockAudio.ctx.currentTime): void {
    const alive = this.enemies.filter((e) => e.alive);
    if (!alive.length) return;

    const spb = this.clockAudio.secondsPerBeat;
    // 低/中：整拍预警，伤害正好落在下一拍；高：半拍预警，落在八分音符上
    const warn = this.difficulty === 'high' ? spb * 0.5 : spb;
    const idx = this.attackIndex++;
    this.roundTimes.push(this.clockAudio.songTime);

    // 按怪的种类分流：白球单发、红球三发散射、蓝球吐粉球、紫球天基光线
    // 每轮从不同的怪开始，光束预算轮流分配（BOSS 房怪多也不会糊成一片扫描线）
    const spin = idx % alive.length;
    const rotated = alive.slice(spin).concat(alive.slice(0, spin));

    // 单轮光束上限：红球的三发散射本身占 3，所以上限给 6
    const MAX_BEAMS = 6;
    let budget = MAX_BEAMS;

    for (const e of rotated) {
      switch (e.def.id) {
        case 'E4': {
          // 天基光线：前摇 2 拍、冷却 10s、第一发立刻可用
          if (baseTime < e.nextStrikeAt) break;
          const spot = new THREE.Vector3(this.player.pos.x, 0, this.player.pos.z);
          this.strikes.spawn(spot, 3.2, Math.round(this.ctx.beamDamage * 1.9), spb * 2, baseTime);
          e.nextStrikeAt = baseTime + 10;
          e.windup();
          this.sfx.warn();
          break;
        }
        case 'E3': {
          // 粉色小球：慢速飞向躯干，每发一次自己减 1
          const from = e.center.clone();
          const to = new THREE.Vector3(this.player.pos.x, this.player.pos.y + 0.9, this.player.pos.z);
          this.projectiles.spawn(from, to, Math.round(this.ctx.beamDamage * 0.8), this.clockAudio.songTime);
          e.windup();
          this.sfx.spawn();
          (e as E3BlueSphere).spendPoint(this.ctx); // 减到 0 会自己碎
          break;
        }
        case 'E2': {
          // 红球：3 发激光散射（中束正对躯干，左右各偏 0.07rad，比原来收紧一半以上）
          if (budget < 3) break;
          this.fireAttack(e, 3, 0.07, warn, baseTime);
          budget -= 3;
          break;
        }
        default: {
          // 白球（E1）：单发激光
          if (budget < 1) break;
          this.fireAttack(e, 1, 0, warn, baseTime);
          budget -= 1;
        }
      }
    }
  }

  private fireAttack(
    enemy: Enemy, beams: number, spread: number, warn: number,
    baseTime = this.clockAudio.ctx.currentTime,
  ): void {
    const from = enemy.center.clone();
    // 瞄准点必须与命中判定点一致（躯干 y+0.95）：
    // 若瞄准眼睛、判定躯干，站着不动也会"擦身而过"，攻击就形同虚设
    const aim = new THREE.Vector3(this.player.pos.x, this.player.pos.y + 0.95, this.player.pos.z);
    const baseDir = aim.clone().sub(from).normalize();
    const dist = from.distanceTo(aim);
    const up = new THREE.Vector3(0, 1, 0);

    this.lastSpreadAngles = [];
    for (let i = 0; i < beams; i++) {
      const offset = beams > 1 ? (i - (beams - 1) / 2) * spread : 0;
      this.lastSpreadAngles.push(+offset.toFixed(4));
      const dir = baseDir.clone().applyAxisAngle(up, offset);
      // 掩体挡枪：弹道打到哪里，就只亮到哪里。挡住 = 站在后面真的安全。
      const free = this.room ? this.room.world.freeDistance(from, dir, 70) : 70;
      const len = Math.max(1, free);
      this.lasers.spawn(from, dir, {
        warn,
        fire: 0.22,
        damage: this.ctx.beamDamage,
        // 统一的危害色：和房间白/蓝/紫灯条区分开，一眼就知道这是要打我的
        color: 0xff4d6d,
        warnLength: Math.min(Math.max(2.5, dist - 1.1), len),
        length: len,
      }, baseTime);
      this.beamsFired++;
      // 审计：这一束的计划发射时刻，离它应该落在的整拍有多远
      const fireAt = baseTime + warn;
      const beatPos = this.clockAudio.beatAt(fireAt);
      const devMs = (beatPos - Math.round(beatPos)) * this.clockAudio.secondsPerBeat * 1000;
      this.laserLog.push({ fireAt, devMs });
    }
    this.sfx.warn();
    enemy.windup();
  }

  private onEnemyKilled(e: Enemy): void {
    this.room?.flash(1);
    this.player.addShake(0.34);
    // 击杀微顿帧：只停 2~3 帧，给"打碎了"一个重量感
    this.hitStop = Math.max(this.hitStop, 0.055);
    this.hud.killFlash();
    this.killedCount++;
    this.weapon.stats.kills++;
    this.weapon.stats.score += 120;
    this.save.addKill();
    this.tutorial.notify('kill');
    this.hud.setEnemies(Math.max(0, this.totalSpawns - this.killedCount), this.totalSpawns);

    const idx = this.enemies.indexOf(e);
    if (idx >= 0) this.enemies.splice(idx, 1);

    if (this.weapon.stats.kills === 1) this.narrator.fire('firstKill', true);

    if (this.totalSpawns > 0 && this.killedCount >= this.totalSpawns && !this.cleared) {
      this.cleared = true;
      this.tutorial.notify('clear');
      this.clearTimer = 1.15;
      this.sfx.clear();
      // 清场重击：时间停顿 + 低频轰鸣 + 屏幕收紧
      this.hitStop = 0.34;
      this.sfx.clearBoom();
      this.hud.clearBurst();
      this.hud.toast('清场', 1800);
      this.save.clearRoom(this.room?.def.id ?? '');
      this.room?.setLocked(false);
      this.sfx.door(true);
      this.hud.setObjective('门已开 · 走向门洞');
      this.narrator.fire('roomClear', true);
      window.setTimeout(() => {
        if (this.state === 'playing' && !this.doorOpenSaid) {
          this.doorOpenSaid = true;
          this.narrator.fire('doorOpen', true);
        }
      }, 1400);
    }
  }

  private onSupply(kind: 'hp' | 'armor'): void {
    if (kind === 'hp') {
      this.player.heal(45);
      this.hud.toast('+45 HP', 1200);
    } else {
      this.player.addArmor(40);
      this.hud.toast('+40 护甲', 1200);
    }
    this.sfx.judge('Perfect');
  }

  // ---------- 终端 / 结局 ----------

  private async triggerTerminal(): Promise<void> {
    if (this.terminalTriggered) return;
    this.terminalTriggered = true;
    this.state = 'terminal';
    this.input.exitLock();
    this.input.enabled = false;
    await this.hud.narrate(META_TRUTH, 2600);
    const sysUser = Save.systemUser();
    const note = `${terminalNote(this.save.data)}${sysUser !== 'UNKNOWN' ? ` · 系统账号：${sysUser}` : ' · 系统账号：（浏览器无法读取，可用 ?osuser= 注入）'}`;
    const name = await this.hud.askName(note);
    const stats = this.buildStats();
    this.state = 'ending';
    if (name) {
      this.save.addBuilder(name);
      const e = endingLeft(name);
      this.hud.showEnding(e.eyebrow, e.title, e.body, stats);
      this.sfx.clear();
    } else {
      this.save.markLoop();
      const e = endingLoop();
      this.hud.showEnding(e.eyebrow, e.title, e.body, stats);
    }
    this.hud.setVisible(false);
  }

  private buildStats(): EndStats {
    const s = this.weapon.stats;
    const acc = s.shots > 0 ? (s.counted / s.shots) * 100 : 0;
    const m = Math.floor(this.playSeconds / 60);
    const sec = Math.floor(this.playSeconds % 60);
    this.save.recordScore(s.score, this.playSeconds);
    return {
      score: s.score,
      kills: s.kills,
      maxCombo: s.maxCombo,
      accuracy: acc,
      deaths: this.save.data.deaths,
      time: `${m}:${String(sec).padStart(2, '0')}`,
      rhythmMs: Math.abs(this.weapon.accuracy.median),
    };
  }

  // ---------- 主循环 ----------

  private tick = (time: number): void => {
    // 关键：任何一帧抛异常都不能让 requestAnimationFrame 断掉，否则画面定格 = 玩家眼里的"突然卡死"
    try {
      this.frame(time);
      this.errorStreak = 0;
    } catch (err) {
      this.onFrameError(err);
    } finally {
      requestAnimationFrame(this.tick);
    }
  };

  private frame(time: number): void {
    this.frameSeq++;
    const dtRaw = (time - this.lastTime) / 1000;
    this.lastTime = time;
    let dt = Math.min(0.1, Math.max(0, dtRaw));
    if (this.hitStop > 0) {
      // 顿帧：画面与物理几乎停住，但音频时钟照走，判定不受影响
      this.hitStop = Math.max(0, this.hitStop - dtRaw);
      dt *= 0.12;
    }

    if (this.crashOnce) {
      this.crashOnce = false;
      throw new Error('（测试）帧内异常');
    }

    this.clockAudio.update();
    this.watchClock(dt);

    if (this.state === 'playing') {
      if (!this.input.enabled) this.input.enabled = true;
      this.playSeconds += dt;
      this.tutorial.update(dt);
      this.updatePlaying(dt);
    } else {
      this.input.consumeLook();
      this.input.clearClicks();
    }

    this.watchPerf(time, dtRaw);
    if (this.room) {
      this.room.update(dt, this.clockAudio.isRunning ? this.clockAudio.beat : 0, this.player.pos, (k) => this.onSupply(k));
    }
    this.weapon.cameraQuat.copy(this.camera.quaternion);
    this.weapon.update(dt);
    this.updateHudExtras(time);
    this.composer.render();
  }

  /**
   * 性能看门狗：帧时长期偏高就把渲染分辨率往下调（最低 70%），
   * 富余了再慢慢升回来。比"固定像素比"稳，弱显卡上不会一路卡。
   */
  private watchPerf(time: number, dtRaw: number): void {
    if (document.visibilityState !== 'visible') return;
    const ms = Math.min(120, Math.max(1, dtRaw * 1000));
    this.frameMs = this.frameMs * 0.88 + ms * 0.12;

    if (time - this.resAdjustAt < 1500) {
      if (this.state === 'playing') this.hud.setFps(1000 / this.frameMs);
      return;
    }
    this.resAdjustAt = time;
    if (this.state === 'playing') this.hud.setFps(1000 / this.frameMs);
    if (this.state !== 'playing') return;

    if (this.frameMs > 24 && this.resScale > 0.7) {
      this.resScale = Math.max(0.7, this.resScale - 0.1);
      this.applyResolution();
    } else if (this.frameMs < 11 && this.resScale < 1) {
      this.resScale = Math.min(1, this.resScale + 0.05);
      this.applyResolution();
    }
  }

  /**
   * 音频时钟看门狗：正常游玩时 beat 一定在涨。
   * 若因音频设备切换/浏览器策略导致 AudioContext 挂起，beat 会冻住（表现就是"游戏卡住了、音乐也没了"），
   * 这里自动尝试恢复，而不是等玩家自己发现。
   */
  private watchClock(dt: number): void {
    if (this.state !== 'playing' || !this.clockAudio.isRunning) return;
    const beat = this.clockAudio.beat;
    if (beat < this.lastBeatSeen - 0.5) {
      this.lastBeatSeen = beat;
      this.beatStall = 0;
      return;
    }
    if (beat > this.lastBeatSeen + 0.005) {
      this.lastBeatSeen = beat;
      this.beatStall = 0;
      return;
    }
    this.beatStall += dt;
    if (this.beatStall > 1.2) {
      this.beatStall = 0;
      void this.clockAudio.resume();
      this.hud.fatal('音频时钟停摆，已自动尝试恢复…');
      window.setTimeout(() => this.hud.clearFatal(), 2200);
    }
  }

  /**
   * 冲刺闪避：无敌帧吃掉了本该命中的一发。
   * 给分 + 回血 + 醒目提示（比擦弹重得多，鼓励用冲刺主动穿弹）。
   */
  private onDodge(source: string): void {
    this.dodgeTotal++;
    this.weapon.stats.score += 80;
    this.player.heal(8);
    this.room?.flash(1);
    this.hud.showDodge(80, 8);
    this.sfx.dodge();
    void source;
  }

  /** 东方式擦弹：弹道/小球擦身而过但没被打中，给少量分与血 */
  private onGraze(source: string): void {
    this.narrator.fire('hintGraze');
    this.grazeTotal++;
    this.weapon.stats.score += 12;
    this.player.heal(1);
    this.hud.showGraze(12);
    this.hud.setGraze(this.grazeTotal);
    // 擦弹可能同一帧触发好几次，音效限流免得糊成一团
    const nowMs = performance.now();
    if (nowMs - this.grazeSfxAt > 70) {
      this.grazeSfxAt = nowMs;
      this.sfx.graze();
    }
    void source;
  }

  /** 最近的可打敌人（格挡反弹用） */
  private nearestEnemy(): Enemy | null {
    let best: Enemy | null = null;
    let bestD = Infinity;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = e.center.distanceToSquared(this.player.pos);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  /**
   * 格挡成功：弹回一道金色光束，并直接打破最近那只怪。
   * 只在格挡窗口内触发（player.parrying）。
   */
  private onParryLaser(info: { from: THREE.Vector3; dir: THREE.Vector3 }): void {
    this.parryTotal++;
    this.tutorial.notify('parry');
    const origin = this.player.eyePosition.clone();
    const target = this.nearestEnemy();
    const dir = target
      ? target.center.clone().sub(origin).normalize()
      : info.dir.clone().negate();

    // 视觉上的反弹光束（伤害为 0，真正的击杀在下面直接结算）
    this.lasers.spawn(origin, dir, {
      warn: 0.02,
      fire: 0.22,
      damage: 0,
      color: 0xffd166,
    }, this.clockAudio.ctx.currentTime);

    this.player.parryHit();
    this.sfx.parry();
    this.hud.parryFx(true);
    this.hud.showParry(Boolean(target));
    this.room?.flash(1.2);
    this.weapon.stats.score += 50;
    this.player.heal(4);

    if (target) {
      // 反弹光束命中：直接击碎最近那只
      target.hp = 0;
      target.die(this.ctx);
    }
  }

  /** 危险提示：取激光弹道与天基光圈里更危险的那个，换算成屏幕方向 */
  private updateThreat(torso: THREE.Vector3, dt: number): void {
    if (this.state !== 'playing') {
      this.hud.setThreat(0, 0);
      return;
    }
    const nowCtx = this.clockAudio.ctx.currentTime;
    const a = this.lasers.threat(torso, 0.52, nowCtx);
    const b = this.strikes.threat(this.player.pos, nowCtx);
    const worst = !a ? b : !b ? a : a.level >= b.level ? a : b;

    if (!worst || worst.level <= 0.02) {
      this.hud.setThreat(0, 0);
      this.threatTimer = 0;
      return;
    }

    const to = worst.at.clone().sub(this.player.pos);
    const flat = Math.hypot(to.x, to.z);
    const right = new THREE.Vector3().setFromMatrixColumn(this.player.viewCamera.matrixWorld, 0);
    const side = flat > 0.01 ? to.dot(right) / flat : 0;
    this.hud.setThreat(worst.level, THREE.MathUtils.clamp(side, -1, 1));
    if (worst.level > 0.55) this.narrator.fire('hintDanger');

    // 心跳音：越接近命中越急
    this.threatTimer -= dt;
    if (this.threatTimer <= 0) {
      this.threatTimer = 0.6 - 0.36 * worst.level;
      this.sfx.threatPulse(worst.level);
    }
  }

  /** 冲刺冷却条 + 小地图（小地图限频，避免每帧重绘 Canvas） */
  private updateHudExtras(time: number): void {
    if (this.state !== 'playing') return;

    // 记住音乐放到哪了：下次开局接着放，而不是从头开始
    if (time - this.musicSaveAt > 2000) {
      this.musicSaveAt = time;
      const active = this.activeTrack.audioUrl === TRACK2.audioUrl ? this.musicB : this.music;
      const pos = active.position;
      if (pos > 0) {
        try {
          sessionStorage.setItem(`echo.musicAt:${this.activeTrack.audioUrl}`, pos.toFixed(2));
        } catch {
          /* 隐私模式忽略 */
        }
      }
    }
    this.hud.setDashCd(this.player.dashCdRatio);
    this.hud.setParryCd(this.player.parryCdRatio);

    if (time - this.minimapAt < 80) return;
    this.minimapAt = time;

    const def = this.room?.def;
    if (!def) return;
    const [w, , d] = def.size;
    this.hud.drawMinimap({
      roomW: w,
      roomD: d,
      player: { x: this.player.pos.x, z: this.player.pos.z, yaw: this.player.yaw },
      enemies: this.enemies
        .filter((e) => e.alive)
        .map((e) => ({ x: e.position.x, z: e.position.z, boss: def.kind === 'boss' })),
      doorOpen: (this.room?.doorState.openAmount ?? 0) > 0.5,
      cleared: this.cleared,
      supply: this.room?.supplyPoints,
      terminal: this.room?.terminalPoint ?? undefined,
      blocks: this.room?.coverRects,
    });
  }

  private onFrameError(err: unknown): void {
    this.errorStreak++;
    const msg = err instanceof Error ? err.message : String(err);
    if (this.errorStreak === 1 || this.errorStreak === 5) console.error('[frame error]', err);
    this.hud.fatal(`运行错误：${msg}${this.errorStreak > 1 ? `（连续 ${this.errorStreak} 帧）` : ''}`);
    if (this.errorStreak === 6) {
      // 连续报错说明状态已经坏了：停下来，别让玩家看着卡住的画面
      this.state = 'paused';
      this.input.enabled = false;
      this.hud.showPause(true);
    }
  }

  private updatePlaying(dt: number): void {
    const now = this.clockAudio.songTime;
    this.weapon.songNow = now;
    this.player.update(dt);
    this.detectNarrationTriggers(dt);

    // 射击（每一次点击都判一次，保证 E3 连点不丢）
    // 右键：格挡（冷却好了才挥剑）
    const parries = this.input.consumeParry();
    for (let i = 0; i < parries; i++) {
      if (this.player.tryParry()) this.hud.parryFx(false);
    }

    const clicks = this.input.consumeClicks();
    if (clicks.length) {
      const nowPerf = performance.now();
      const songNow = this.clockAudio.songTime;
      const shotsBefore = this.weapon.stats.shots;
      const countedBefore = this.weapon.stats.counted;
      for (const t of clicks) {
        // 把 performance.now 的点击时刻换算成"歌曲时间"，与帧率解耦
        const tAudio = songNow - (nowPerf - t) / 1000;
        this.weapon.fire(this.ctx, this.enemies, tAudio, this.ctx.grid);
      }
      // 只看这一批点击：开出去过枪 + 这一批里有没有踩上拍
      if (this.weapon.stats.shots > shotsBefore) this.tutorial.notify('shoot');
      if (this.weapon.stats.counted > countedBefore) {
        const tier = this.ctx.lastJudge?.tier;
        if (tier === 'Perfect' || tier === 'Great') this.tutorial.notify('sync');
      }
    }

    // 敌人
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.update(dt, now, this.ctx);
    }

    // 粉色小球：撞到玩家扣血，冲刺无敌时直接撞碎（算闪避）
    this.projectiles.update(
      dt, now, this.player.pos, this.player.invulnerable,
      (dmg) => {
        this.player.applyDamage(dmg);
        this.hud.damageFlash();
        this.sfx.hurt();
        if (!this.player.alive) this.onPlayerDeath();
      },
      () => this.onDodge('小球'),
      () => this.onGraze('小球'),
      0.45,
      (a, b) => {
        // 粉球也被掩体挡住：躲到箱子后面，它自己会撞碎
        const room = this.room;
        if (!room) return false;
        const seg = b.clone().sub(a);
        const len = seg.length();
        if (len < 1e-5) return false;
        return room.world.freeDistance(a, seg, len) < len - 1e-3;
      },
    );

    // 天基光线：站在圈里就吃高伤害
    this.strikes.update(
      this.clockAudio.ctx.currentTime, this.player.pos,
      (dmg) => {
        // 冲刺无敌帧挡下天基光线 = 闪避（最值钱的一种）
        if (this.player.invulnerable) {
          this.onDodge('天基光线');
          return;
        }
        this.player.applyDamage(dmg);
        this.hud.damageFlash();
        this.sfx.hurt();
        this.hud.showJudgeNote('天基光线命中', 0);
        this.room?.flash(1.2);
        if (!this.player.alive) this.onPlayerDeath();
      },
      () => this.onGraze('天基光线'),
      (dist) => {
        // 站得越近，屏幕越亮；离很远就只看到远处的光柱
        if (dist < 9) this.hud.showBeamFlash(Math.max(0.25, 1 - dist / 9));
      },
    );

    // 站在弹道/光圈里：屏幕边缘红色脉冲 + 侧向光带 + 准星收环（不遮挡视野）
    const torso = this.torso.set(this.player.pos.x, this.player.pos.y + 0.95, this.player.pos.z);
    this.updateThreat(torso, dt);

    // 激光命中
    this.lasers.update(
      this.clockAudio.ctx.currentTime, torso, 0.52,
      (dmg, info) => {
        if (this.player.parrying) {
          this.onParryLaser(info);
          return;
        }
        if (this.player.invulnerable) {
          this.onDodge('激光');
          return;
        }
        this.player.applyDamage(dmg);
        this.player.addShake(0.45);
        this.hud.damageFlash();
        this.sfx.hurt();
        if (!this.player.alive) this.onPlayerDeath();
      },
      this.clockAudio.beat,
      () => this.onGraze('激光'),
      0.5, // 擦弹判定：命中半径外 0.5m
    );

    // HUD
    this.hud.setVitals(
      this.player.hp, this.player.maxHp, this.player.armor, this.player.maxArmor,
      this.player.armorRegenerating,
    );
    this.hud.setScore(this.weapon.stats.score, this.weapon.stats.combo, this.weapon.comboMultiplier, this.weapon.comboLeft);
    this.hud.setSync(this.weapon.inSync);
    this.hud.setInvulnerable(this.player.invulnerable);
    this.hud.setGraze(this.grazeTotal);
    this.hud.pulseBeat(this.clockAudio.beat);

    // 死亡重生
    if (!this.player.alive && this.respawnTimer === 0) {
      this.respawnTimer = 1.6;
      this.hud.toast('你倒下了。系统重新排列了这一层。', 2000);
    }
    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) this.respawnTimer = 0;
      if (this.respawnTimer === 0 && !this.player.alive) this.respawn();
    }

    // 门已开：走向门洞进下一层
    if (this.room && this.cleared) this.clearTimer = Math.max(0, this.clearTimer - dt);
    if (this.room && this.room.doorState.openAmount > 0.85 && this.room.playerAtExit(this.player.pos)) {
      this.gotoNext();
      return;
    }

    // 终端
    if (this.room && this.room.def.kind === 'terminal' && this.room.playerNearTerminal(this.player.pos)) {
      this.hud.showInteract('[ E ] 接入终端');
      if (this.input.down('KeyE')) void this.triggerTerminal();
    } else {
      this.hud.showInteract(null);
    }
  }

  private onPlayerDeath(): void {
    this.hud.setObjective('…');
    this.narrator.fire('death', true);
  }

  /** 行为触发点检测（旁白：评论玩家在干什么，而不是念设定） */
  private detectNarrationTriggers(dt: number): void {
    const p = this.player;

    const moved = Math.hypot(p.pos.x - this.prevPos.x, p.pos.z - this.prevPos.z);
    this.movedTotal += moved;
    this.prevPos.copy(p.pos);

    if (this.movedTotal > 1.6) this.narrator.fire('firstMove');
    if (this.movedTotal > 3) this.tutorial.notify('move');

    // 迷路：在同一小块地方反复转身
    const away = Math.hypot(p.pos.x - this.turnAnchor.x, p.pos.z - this.turnAnchor.z);
    if (away < 2.5) {
      this.turnAccum += Math.abs(p.yaw - this.lastYaw);
    } else {
      this.turnAnchor.copy(p.pos);
      this.turnAccum = 0;
      this.turnAnchorAt = performance.now();
    }
    // 转身：只累计朝向变化（走多远都不影响），转够 1.2 弧度就算学会
    this.yawTotal += Math.abs(p.yaw - this.lastYaw);
    if (this.yawTotal > 1.2) this.tutorial.notify('look');
    this.lastYaw = p.yaw;
    if (this.turnAccum > 9 && performance.now() - this.turnAnchorAt > 5000) {
      this.turnAccum = 0;
      this.turnAnchorAt = performance.now();
      this.narrator.fire('lost');
    }

    // 挂机
    if (performance.now() - this.input.lastInputAt > 12000) {
      if (this.narrator.fire('idle')) this.input.lastInputAt = performance.now();
    }

    const depth = this.room?.def.size[2] ?? 26;

    // 走到锁着的门前
    if (this.room?.doorState.locked && p.pos.z < -depth / 2 + 4.5 && !this.lockedDoorSaid) {
      this.lockedDoorSaid = true;
      this.narrator.fire('lockedDoor', true);
    }

    // 门开了却往回走（不进门 / 回头）
    if (this.cleared && this.room && this.room.doorState.openAmount > 0.8) {
      if (p.pos.z > -depth / 2 + 6) this.walkAwayTime += dt;
      else this.walkAwayTime = Math.max(0, this.walkAwayTime - dt * 2);
      if (this.walkAwayTime > 6) {
        this.walkAwayTime = 0;
        this.narrator.fire('walkAway');
      }
    }
  }

  private respawn(): void {
    this.save.addDeath();
    window.setTimeout(() => this.narrator.fire('respawn', true), 700);
    this.weapon.reset();
    this.player.reset(this.room!.spawnPoint, 0);
    this.player.hp = this.player.maxHp;
    this.player.armor = this.player.maxArmor;
    this.loadRoom(this.roomIndex);
  }

  private gotoNext(): void {
    const next = this.roomIndex + 1;
    if (next >= this.rooms.length) {
      if (this.packId !== 'builtin') this.finishCustomPack();
      return;
    }
    this.weapon.stats.combo = 0;
    if (this.packId === 'builtin') this.save.advance(next);
    this.loadRoom(next);
    this.hud.toast(this.rooms[next].title, 1400);
  }

  /** 自定义关卡打通：亮个结算 */
  private finishCustomPack(): void {
    this.state = 'ending';
    this.input.exitLock();
    const stats = this.buildStats();
    this.hud.showEnding('CUSTOM CLEAR', this.packName, '这一关是你自己搭的。', stats);
    this.hud.setVisible(false);
    this.sfx.clear();
  }

  /** 载入一个自定义关卡包并开打 */
  private async startCustomPack(id: string): Promise<void> {
    const { pack, issues, error } = await loadCustomPack(id);
    if (!pack) {
      const first = issues.find((i) => i.level === 'error');
      this.hud.toast(error ?? '关卡包有问题', 2600);
      if (first) this.hud.toast(`${first.where}：${first.message}`, 3200);
      // eslint-disable-next-line no-console
      console.warn('[map] 校验失败', issues);
      return;
    }
    this.packId = pack.id;
    this.packName = pack.name;
    // 自带曲子先解码，否则第一间房起来时会静音
    if (pack.soundtrack?.url) {
      try {
        await this.musicC.load(pack.soundtrack.url);
        this.musicCUrl = pack.soundtrack.url;
      } catch {
        this.musicCUrl = '';
      }
    } else {
      this.musicCUrl = '';
    }
    this.rooms = packToRooms(pack);
    this.hud.showLevelSelect(false);
    this.hud.hideTitle();
    this.hud.showPause(false);
    this.weapon.reset();
    await this.startGame();
    this.hud.toast(`自定义关卡：${pack.name}`, 2200);
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.applyResolution();
  }

  // ---------- 调试 / 自检 API ----------

  private debugApi(): unknown {
    const self = this;
    return {
      get state() { return self.state; },
      get room() { return self.roomIndex; },
      get chapter() { return self.chapter; },
      get roomCount() { return self.rooms.length; },
      get roomIds() { return self.rooms.map((r) => r.id); },
      get pack() { return { id: self.packId, name: self.packName, rooms: self.rooms.length }; },
      /** 测试/编辑器用：直接载入一段关卡数据 */
      async loadPack(json: unknown) {
        const mod = await import('./level/LevelPack');
        const { pack } = mod.validatePack(json);
        if (!pack) return { ok: false };
        self.packId = pack.id;
        self.packName = pack.name;
        self.rooms = mod.packToRooms(pack);
        return { ok: true, rooms: self.rooms.length, soundtrack: pack.soundtrack?.url ?? '' };
      },
      get track() { return { name: self.activeTrack.name, bpm: self.activeTrack.bpm, url: self.activeTrack.audioUrl }; },
      get wave() {
        return {
          index: self.waveIndex,
          total: self.waves.length,
          alive: self.enemies.filter((e) => e.alive).length,
          spawned: self.spawnedCount,
          totalSpawns: self.totalSpawns,
          nextBeat: self.nextWaveBeat,
        };
      },
      get tutorial() {
        return {
          enabled: self.tutorial.enabled,
          index: self.tutorial.index,
          total: self.tutorial.total,
          done: self.tutorial.doneCount,
          complete: self.tutorial.complete,
        };
      },
      get cover() { return self.room?.coverRects.slice() ?? []; },
      /** 测掩体：从 a 点沿 b 望去能看多远（应小于房间尺寸） */
      freeDistance(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
        const a = new THREE.Vector3(ax, ay, az);
        const b = new THREE.Vector3(bx, by, bz);
        const len = b.clone().sub(a).length();
        return self.room ? self.room.world.freeDistance(a, b.clone().sub(a), len) : -1;
      },
      /** 直接把下一波刷出来（测波次判定用） */
      nextWave() {
        self.trySpawnWave(self.clockAudio.beat, true);
        return {
          index: self.waveIndex,
          total: self.waves.length,
          alive: self.enemies.filter((e) => e.alive).length,
        };
      },
      get enemies() { return self.enemies.length; },
      get stats() { return self.weapon.stats; },
      get cleared() { return self.cleared; },
      get spawnLog() { return self.spawnLog.slice(); },
      get beams() { return self.beamsFired; },
      /** 场上激光的弹道（调试格挡/掩体遮挡用） */
      laserInfo() {
        return (self.lasers as unknown as { lasers: Array<{ from: THREE.Vector3; to: THREE.Vector3; fireAt: number; fired: boolean }> }).lasers
          .map((l) => ({ from: [+l.from.x.toFixed(2), +l.from.y.toFixed(2), +l.from.z.toFixed(2)], to: [+l.to.x.toFixed(2), +l.to.y.toFixed(2), +l.to.z.toFixed(2)], fireAt: +l.fireAt.toFixed(2), fired: l.fired }));
      },
      get strikes() { return self.strikes.firedCount; },
      get projectiles() { return self.projectiles.count; },
      get projectileHits() { return self.projectiles.hitsOnPlayer; },
      /** 立刻冲刺一次（测试无敌帧） */
      dashNow() {
        self.player.grantInvuln(0.3);
        return self.player.invulnerable;
      },
      enemyPoints() {
        return self.enemies.filter((e) => e.alive).map((e) => ({
          id: e.def.id,
          points: (e as unknown as { points?: number }).points ?? 0,
        }));
      },
      shootProjectile() {
        const t = self.projectiles.hitTargets()[0];
        if (!t) return false;
        return self.projectiles.shoot(t);
      },
      get strikeCount() { return self.strikes.count; },
      get timing() {
        return {
          bpm: self.clockAudio.bpm,
          audioStart: self.clockAudio.audioStart,
          beatZero: self.clockAudio.startTime,
          preRoll: self.clockAudio.preRollSec,
          latency: self.clockAudio.outputLatency,
          calibMs: self.clockAudio.calibMs,
          now: self.clockAudio.ctx.currentTime,
          beat: self.clockAudio.beat,
          music: self.lastMusicStart,
          grid: self.ctx.grid,
        };
      },
      get laserLog() { return self.laserLog.slice(-40); },
      get stress() {
        return {
          skippedRounds: self.skippedAttackRounds,
          beat: self.clockAudio.beat,
          nan: Number.isNaN(self.player.pos.x) || Number.isNaN(self.player.pos.y) || Number.isNaN(self.player.pos.z),
        };
      },
      /** 按拍开枪探针：offsetMs 相对"耳朵听到的现在" */
      /** 准星故意偏离敌人中心 meters 米后开枪（测自瞄吸附范围） */
      probeShotOffset(meters: number) {
        const e = self.enemies.find((x) => x.alive);
        if (!e) return null;
        const eye = self.player.eyePosition;
        const d = e.center.clone().sub(eye);
        const dist = Math.max(0.001, d.length());
        // 先对准中心
        self.player.yaw = Math.atan2(-d.x, -d.z);
        self.player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
        self.player.update(0.001);
        // 再把准星横向偏一个角度，让视线偏移 meters 米
        const theta = Math.atan2(meters, dist);
        self.player.yaw += theta;
        self.player.update(0.001);

        self.weapon.resetCooldown();
        const before = self.weapon.stats.counted;
        // 打在最近的格点上：这个探针只测"空间吸附"，不能让时间档随机变成 Miss
        const spb = self.clockAudio.secondsPerBeat;
        const step = 1 / self.ctx.grid;
        const nowBeat = self.clockAudio.earsTime / spb;
        const tAudio = Math.round(nowBeat / step) * step * spb;
        self.weapon.fire(self.ctx, self.enemies, tAudio, self.ctx.grid);
        return {
          hit: self.weapon.stats.counted - before,
          assist: self.weapon.lastShotInfo.assist,
          hits: self.weapon.lastShotInfo.hits,
          radius: e.def.hitRadius,
          dist: +dist.toFixed(2),
        };
      },
      probeShot(offsetMs: number) {
        const e = self.enemies.find((x) => x.alive);
        if (!e) return null;
        const eye = self.player.eyePosition;
        const d = e.center.clone().sub(eye);
        self.player.yaw = Math.atan2(-d.x, -d.z);
        self.player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
        self.player.update(0.001);
        self.weapon.resetCooldown();
        // 相对"最近格点"给偏移，才能精确构造判定窗口
        const spb = self.clockAudio.secondsPerBeat;
        const step = 1 / self.ctx.grid;
        const nowBeat = self.clockAudio.earsTime / spb;
        const nearest = Math.round(nowBeat / step) * step;
        const tAudio = (nearest + offsetMs / 1000 / spb) * spb;
        const fired = self.weapon.fire(self.ctx, self.enemies, tAudio, self.ctx.grid);
        return {
          ...(self.ctx.lastJudge ?? { tier: null, dtMs: 0 }),
          fired,
          alive: self.enemies.filter((x) => x.alive).length,
          repeat: self.weapon.stats.repeatShots,
          stray: self.weapon.stats.strayShots,
          early: self.weapon.stats.earlyShots,
        };
      },
      setGrid(g: 2 | 4) { self.ctx.grid = g; },
      /** 模拟连点抢分：不等冷却、连续按 n 次 */
      spamShots(n = 6, gapMs = 30) {
        const st = self.weapon.stats;
        const before = { repeat: st.repeatShots, stray: st.strayShots, early: st.earlyShots, combo: st.combo };
        for (let i = 0; i < n; i++) {
          const e = self.enemies.find((x) => x.alive);
          if (e) {
            const eye = self.player.eyePosition;
            const d = e.center.clone().sub(eye);
            self.player.yaw = Math.atan2(-d.x, -d.z);
            self.player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
            self.player.update(0.001);
          }
          self.weapon.resetCooldown();
          self.weapon.fire(self.ctx, self.enemies, self.clockAudio.earsTime + (i * gapMs) / 1000, self.ctx.grid);
        }
        return {
          repeat: st.repeatShots - before.repeat,
          stray: st.strayShots - before.stray,
          early: st.earlyShots - before.early,
          comboAfter: st.combo,
        };
      },
      /** 朝墙开一枪，且时间刻意打在格点后 0.48 格（必超过 Good 上限） */
      shootWall() {
        const st = self.weapon.stats;
        const before = st.strayShots;
        self.player.yaw = Math.PI / 2;
        self.player.pitch = 0;
        self.player.update(0.001);
        const spb = self.clockAudio.secondsPerBeat;
        const step = 1 / self.ctx.grid;
        const nowBeat = self.clockAudio.earsTime / spb;
        const nearest = Math.round(nowBeat / step) * step;
        const tAudio = (nearest + step * 0.48) * spb;
        self.weapon.resetCooldown();
        self.weapon.fire(self.ctx, self.enemies, tAudio, self.ctx.grid);
        return { stray: st.strayShots - before, info: self.weapon.lastShotInfo, grid: self.ctx.grid };
      },
      enemyTypes() { return self.enemies.filter((e) => e.alive).map((e) => e.def.id); },
      /** 清场只留一只指定怪（测单体攻击形态） */
      onlyEnemy(id: EnemyId) {
        // 停掉后续刷怪，否则测单体攻击时旁边又冒出一只
        self.spawnMap.clear();
        for (const e of [...self.enemies]) e.die(self.ctx);
        self.spawn(id, [0, -0.35], 3);
        const fresh = self.enemies[self.enemies.length - 1];
        fresh?.group.scale.setScalar(1);
        fresh?.group.updateMatrixWorld(true);
        return self.enemies.filter((e) => e.alive).length;
      },
      /** 所有存活怪的几何类型（确认没有方块了） */
      /** 场景里靠近某点的可见对象（排查怪身上的多余视觉元素） */
      sceneDump(near = [0, 0, 0], radius = 8) {
        const out: unknown[] = [];
        self.scene.traverse((o: THREE.Object3D) => {
          const any = o as unknown as {
            isMesh?: boolean; isSprite?: boolean; isLine?: boolean;
            geometry?: THREE.BufferGeometry; material?: THREE.MeshBasicMaterial;
          };
          if (!any.isMesh && !any.isSprite && !any.isLine) return;
          if (!o.visible) return;
          const wp = new THREE.Vector3();
          o.getWorldPosition(wp);
          if (wp.distanceTo(new THREE.Vector3(near[0], near[1], near[2])) > radius) return;
          const mat = (any.material ?? {}) as THREE.MeshBasicMaterial;
          void mat.map;
          out.push({
            kind: o.type,
            geo: any.geometry ? any.geometry.type : 'sprite',
            name: o.name || '-',
            color: mat.color ? mat.color.getHexString() : '-',
            opacity: Number((mat.opacity ?? 1).toFixed(2)),
            side: (mat as unknown as { side?: number }).side ?? 0,
            hasMap: Boolean((mat as unknown as { map?: unknown }).map),
            pos: [+wp.x.toFixed(1), +wp.y.toFixed(1), +wp.z.toFixed(1)],
          });
        });
        return out;
      },
      get dodges() { return self.dodgeTotal; },
      get dashCd() { return self.player.dashCdRatio; },
      get hitStop() { return self.hitStop; },
      get parryCd() { return self.player.parryCdRatio; },
      get parrying() { return self.player.parrying; },
      get parries() { return self.parryTotal; },
      /** 测试：直接挥剑（绕过输入层） */
      parryNow() { return self.player.tryParry(); },
      get combo() { return self.weapon.stats.combo; },
      get calib() { return self.calibInfo; },
      pause() { void self.pause(); },
      get calibOpen() { return !document.getElementById('calibScreen')!.classList.contains('hidden'); },
      get droppedLines() { return self.narrator.droppedLines; },
      get subtitle() { return document.getElementById('subtitle')?.textContent ?? ''; },
      get minimapPixels() {
        const c = document.getElementById('minimap') as HTMLCanvasElement;
        const ctx = c.getContext('2d');
        if (!ctx) return 0;
        const d = ctx.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 8) n++;
        return n;
      },
      get grazes() { return self.grazeTotal; },
      get lastSpread() { return self.lastSpreadAngles.slice(); },
      /** 给一段无敌时间（测闪避） */
      grantInvuln(sec: number) { self.player.grantInvuln(sec); return self.player.invulnerable; },
      /** 粉色小球的视觉信息（确认 halo 有贴图，不是实心方块） */
      orbVisual() { return self.projectiles.visualInfo(); },
      /** 场景里所有 Sprite 的细节（查"方块状"贴图） */
      spriteDump(near = [0, 2, -2], radius = 8) {
        const out: unknown[] = [];
        self.scene.traverse((o: THREE.Object3D) => {
          const any = o as unknown as { isSprite?: boolean; material?: THREE.SpriteMaterial };
          if (!any.isSprite || !o.visible) return;
          const wp = new THREE.Vector3();
          o.getWorldPosition(wp);
          if (wp.distanceTo(new THREE.Vector3(near[0], near[1], near[2])) > radius) return;
          const m = any.material;
          const map = m?.map as (THREE.Texture & { image?: { width: number; height: number } }) | null;
          out.push({
            scale: [+o.scale.x.toFixed(2), +o.scale.y.toFixed(2)],
            hasMap: Boolean(map),
            texSize: map?.image ? `${map.image.width}x${map.image.height}` : '-',
            opacity: Number((m?.opacity ?? 1).toFixed(2)),
            color: m?.color ? m.color.getHexString() : '-',
            pos: [+wp.x.toFixed(1), +wp.y.toFixed(1), +wp.z.toFixed(1)],
          });
        });
        return out;
      },
      enemyShapes() {
        return self.enemies.filter((e) => e.alive).map((e) => ({
          id: e.def.id,
          geo: (e as unknown as { body: THREE.Mesh }).body.geometry.type,
        }));
      },
      enemyPositions() { return self.enemies.filter((e) => e.alive).map((e) => ({ id: e.def.id, x: +e.position.x.toFixed(2), z: +e.position.z.toFixed(2) })); },
      /** 按固定间隔连续开火（测射速是否被冷却卡死） */
      fireRaw(gapMs: number) {
        if (!self.rawCursor) self.rawCursor = self.clockAudio.earsTime;
        self.rawCursor += gapMs / 1000;
        const ok = self.weapon.fire(self.ctx, self.enemies, self.rawCursor, self.ctx.grid);
        return { ok, shots: self.weapon.stats.shots };
      },
      godEnemies() { for (const e of self.enemies) e.hp = 99999; },
      /** 测试用：保证场上至少有一只可打的目标（方块现在一枪碎） */
      ensureTarget() {
        if (self.enemies.some((e) => e.alive)) return self.enemies.length;
        self.spawn('E1', [0, -0.5], 0);
        // 出生动画会把体型缩到 0.001，测试探针要求它立刻可被射线命中
        const fresh = self.enemies[self.enemies.length - 1];
        fresh?.group.scale.setScalar(1);
        // 刚 spawn 的对象还没走过渲染，matrixWorld 还是单位阵，射线会打空
        fresh?.group.updateMatrixWorld(true);
        return self.enemies.length;
      },
      /** 实测音乐电平（证明真的在出声，而不是只有排程） */
      musicLevel() {
        if (!self.analyser) {
          const an = self.clockAudio.ctx.createAnalyser();
          an.fftSize = 2048;
          self.clockAudio.musicBus.connect(an);
          self.analyser = an;
        }
        const buf = new Float32Array(self.analyser.fftSize);
        self.analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        return Math.sqrt(sum / buf.length);
      },
      get attackTimes() { return self.roundTimes.slice(); },
      get beat() { return self.clockAudio.beat; },
      get player() {
        const p = self.player;
        return {
          x: p.pos.x, y: p.pos.y, z: p.pos.z,
          vy: p.vel.y, onGround: p.onGround, jumpsUsed: p.jumpsUsed,
          hp: p.hp, armor: p.armor, alive: p.alive,
        };
      },
      /** 把某个点按玩家体积做一次推出（排查卡碰撞用） */
      resolveTest(x: number, y: number, z: number) {
        const v = new THREE.Vector3(x, y, z);
        const before = { x: v.x, y: v.y, z: v.z };
        self.room?.world.resolveXZ(v, 0.42, y, 1.72);
        const sup = self.room?.world.supportHeight(v, 0.42 * 0.9, y, 0.45) ?? 0;
        return { before, after: { x: v.x, y: v.y, z: v.z }, support: sup, blocked: self.room?.world.isBlocked(v.x, v.z, 0.42, y, 1.72) };
      },
      /** 当前房间的碰撞实体概览（排查"卡住/穿模"用） */
      solids() {
        const list = self.room ? self.room.world.solids : [];
        return {
          n: list.length,
          ramps: list.filter((s) => Boolean(s.ramp)).length,
          items: list.map((s) => ({
            ramp: Boolean(s.ramp),
            min: [+s.box.min.x.toFixed(2), +s.box.min.y.toFixed(2), +s.box.min.z.toFixed(2)],
            max: [+s.box.max.x.toFixed(2), +s.box.max.y.toFixed(2), +s.box.max.z.toFixed(2)],
          })),
        };
      },
      diag() {
        const cam = self.camera;
        return {
          fps: +(1000 / self.frameMs).toFixed(1),
          resScale: +self.resScale.toFixed(2),
          cam: [cam.position.x, cam.position.y, cam.position.z],
          rot: [cam.rotation.x, cam.rotation.y],
          sceneChildren: self.scene.children.length,
          roomChildren: self.room ? self.room.group.children.length : -1,
          calls: self.renderer.info.render.calls,
          triangles: self.renderer.info.render.triangles,
          fog: Boolean(self.scene.fog),
          pos: [self.player.pos.x, self.player.pos.y, self.player.pos.z],
        };
      },
      jump(room: number) { self.loadRoom(room); },
      aim(i = 0) {
        const e = self.enemies.filter((x) => x.alive)[i];
        if (!e) return false;
        const eye = self.player.eyePosition;
        const d = e.center.clone().sub(eye);
        self.player.yaw = Math.atan2(-d.x, -d.z);
        self.player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
        self.player.update(0.001);
        return true;
      },
      teleport(x: number, z: number, y?: number) {
        self.player.pos.x = x;
        self.player.pos.z = z;
        if (typeof y === 'number') self.player.pos.y = y;
        self.player.vel.set(0, 0, 0);
      },
      look(yaw: number, pitch = 0) {
        self.player.yaw = yaw;
        self.player.pitch = pitch;
        self.player.update(0.001);
      },
      fireAt(i = 0) {
        const e = self.enemies.filter((x) => x.alive)[i];
        if (!e) return false;
        const eye = self.player.eyePosition;
        const d = e.center.clone().sub(eye);
        self.player.yaw = Math.atan2(-d.x, -d.z);
        self.player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
        self.player.update(0.001);
        return self.weapon.fire(self.ctx, self.enemies, self.clockAudio.songTime);
      },
      killAll() { for (const e of [...self.enemies]) e.die(self.ctx); },
      spawnAll() {
        const def = self.room?.def;
        if (self.waves.length) {
          let n = 0;
          while (self.waveIndex < self.waves.length - 1) {
            self.waveIndex++;
            for (const s of self.waves[self.waveIndex].spawns) {
              self.spawn(s.enemy, s.anchor, self.spawnedCount, self.clockAudio.beat, true);
              self.spawnedCount++;
              n++;
            }
          }
          return n;
        }
        if (!def?.chart) return 0;
        const pending = def.chart.spawns.slice(self.spawnedCount);
        for (const s of pending) {
          self.spawn(s.enemy, s.anchor ?? [0, 0], self.spawnedCount, s.beat);
          self.spawnedCount++;
        }
        return pending.length;
      },
      hurt(n = 40) { self.player.applyDamage(n); },
      crashNextFrame() { self.crashOnce = true; },
      forceAttack() { self.performAttacks(); return self.beamsFired; },
      setAutoAttack(v: boolean) { self.autoAttack = v; },
      fire(n = 1) { for (let i = 0; i < n; i++) self.weapon.fire(self.ctx, self.enemies, self.clockAudio.songTime); },
      grade(tier: JudgeTier) { return JUDGE_MULTIPLIER[tier]; },
    };
  }
}

// eslint-disable-next-line no-new
new Game();
