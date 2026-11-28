/**
 * 时间线 —— 把曲子摊开，按小节/拍画网格，往上摆"卡点"节点
 *
 * 两种节点：
 *   spawn  第几拍刷哪只怪（带锚点，锚点在地图画布上点）
 *   attack 第几拍放激光（束数可调）
 *
 * 节点直接读写 room.chart（游戏运行时用的就是这个结构），不存在第二套数据。
 */
import type { Chart, EnemyId, PackRoomLike } from './types';
import { detectTempo, makePeaks, loadAudio, type SongData } from './audio';

export type NodeKind = 'spawn' | 'attack';

export interface FlatNode {
  kind: NodeKind;
  index: number;
  beat: number;
  enemy?: EnemyId;
  anchor?: [number, number];
  beams?: number;
}

const RULER_H = 22;
const LANE_H = 30;
const PAD_X = 14;
const HIT = 9;

export class Timeline {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private getRoom: () => PackRoomLike;
  private onChange: () => void;

  song: SongData | null = null;
  private audioCtx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private startOffset = 0;
  private playing = false;
  private raf = 0;

  /** 视口：左侧起始拍 + 每拍像素 */
  viewStart = 0;
  pxPerBeat = 56;
  selected = -1;
  /** 新建刷怪点的默认锚点（在地图上点过之后会记住） */
  lastAnchor: [number, number] = [0, -0.4];

  constructor(opts: {
    canvas: HTMLCanvasElement;
    getRoom: () => PackRoomLike;
    onChange: () => void;
  }) {
    this.canvas = opts.canvas;
    this.ctx = this.canvas.getContext('2d') as CanvasRenderingContext2D;
    this.getRoom = opts.getRoom;
    this.onChange = opts.onChange;
    this.canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onMove(e));
    this.canvas.addEventListener('pointerup', () => this.onUp());
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const n = this.hitTest(e);
      if (n >= 0) {
        this.removeNode(n);
      }
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.pxPerBeat = Math.max(18, Math.min(240, this.pxPerBeat * (e.deltaY > 0 ? 0.9 : 1.1)));
      this.draw();
    }, { passive: false });
  }

  // ---------- 曲子 ----------
  async setSongUrl(url: string, name?: string): Promise<void> {
    this.stop();
    const buffer = await loadAudio(url);
    this.applySong(buffer, url, name ?? url);
  }

  async setSongFile(file: File): Promise<void> {
    this.stop();
    const buffer = await loadAudio(file);
    // 本地文件的声道不再可寻址，标注成"仅本地试听"
    this.applySong(buffer, `local:${file.name}`, `${file.name}（本地）`);
  }

  private applySong(buffer: AudioBuffer, url: string, name: string): void {
    const bounds = this.detectBounds(buffer);
    this.song = {
      url,
      name,
      buffer,
      duration: buffer.duration,
      bpm: bounds.bpm,
      offsetSec: bounds.offsetSec,
      peaks: makePeaks(buffer, 1600),
    };
    this.viewStart = 0;
    this.selected = -1;
    this.onChange();
    this.draw();
  }

  /** 自动测速：跑一次自相关，测不出来就给 120 兜底 */
  private detectBounds(buffer: AudioBuffer): { bpm: number; offsetSec: number } {
    try {
      return detectTempo(buffer);
    } catch {
      return { bpm: 120, offsetSec: 0 };
    }
  }

  retryDetect(): void {
    if (!this.song) return;
    const r = this.detectBounds(this.song.buffer);
    this.song.bpm = r.bpm;
    this.song.offsetSec = r.offsetSec;
    this.onChange();
    this.draw();
  }

  setTempo(bpm: number, offsetSec: number): void {
    if (!this.song) return;
    this.song.bpm = Math.max(40, Math.min(240, bpm));
    this.song.offsetSec = Math.max(0, offsetSec);
    this.onChange();
    this.draw();
  }

  get secondPerBeat(): number {
    return 60 / (this.song?.bpm ?? 120);
  }

  beatToSec(beat: number): number {
    return (this.song?.offsetSec ?? 0) + beat * this.secondPerBeat;
  }

  secToBeat(sec: number): number {
    return (sec - (this.song?.offsetSec ?? 0)) / this.secondPerBeat;
  }

  // ---------- 播放 ----------
  private ensureCtx(): AudioContext {
    if (!this.audioCtx) this.audioCtx = new AudioContext();
    return this.audioCtx;
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  play(): void {
    if (!this.song) return;
    const ctx = this.ensureCtx();
    void ctx.resume();
    this.stop(true);
    const src = ctx.createBufferSource();
    src.buffer = this.song.buffer;
    src.connect(ctx.destination);
    const from = Math.max(0, this.beatToSec(this.viewStart));
    src.start(0, Math.min(from, this.song.duration - 0.01));
    this.source = src;
    this.startedAt = ctx.currentTime;
    this.startOffset = from;
    this.playing = true;
    const tick = (): void => {
      if (!this.playing) return;
      const t = this.startOffset + (ctx.currentTime - this.startedAt);
      if (t > this.song!.duration) {
        this.playing = false;
        this.draw();
        return;
      }
      // 播放头跑出视口就翻页
      const beat = this.secToBeat(t);
      const span = this.beatsPerView;
      if (beat > this.viewStart + span * 0.92) this.viewStart = beat - span * 0.2;
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause(): void {
    this.stop();
    this.draw();
  }

  private stop(keepPlayingFlag = false): void {
    if (this.source) {
      try {
        this.source.stop();
      } catch {
        /* 已经停了 */
      }
      this.source = null;
    }
    if (!keepPlayingFlag) this.playing = false;
    cancelAnimationFrame(this.raf);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get playheadBeat(): number {
    if (!this.song) return 0;
    if (!this.playing || !this.audioCtx) return this.secToBeat(this.beatToSec(this.viewStart));
    return this.secToBeat(this.startOffset + (this.audioCtx.currentTime - this.startedAt));
  }

  seek(beat: number): void {
    const wasPlaying = this.playing;
    this.stop();
    this.viewStart = Math.max(0, Math.min(Math.max(0, this.totalBeats - this.beatsPerView * 0.2), beat));
    if (wasPlaying) {
      this.viewStart = Math.max(0, beat);
      this.play();
    } else {
      this.draw();
    }
  }

  // ---------- 节点 ----------
  private chart(create = false): Chart | null {
    const room = this.getRoom();
    if (!room.chart) {
      if (!create) return null;
      room.chart = { spawns: [], attacks: [], sections: [], endBeat: 32, grid: 2 };
      room.waveMode = 'chart';
    }
    return room.chart;
  }

  nodes(): FlatNode[] {
    const chart = this.chart(false);
    if (!chart) return [];
    const out: FlatNode[] = [];
    chart.spawns.forEach((s, i) => out.push({ kind: 'spawn', index: i, beat: s.beat, enemy: s.enemy, anchor: s.anchor }));
    chart.attacks.forEach((a, i) => out.push({ kind: 'attack', index: i, beat: a.beat, beams: a.beams ?? 1 }));
    return out.sort((a, b) => a.beat - b.beat || (a.kind === b.kind ? 0 : a.kind === 'spawn' ? -1 : 1));
  }

  addNode(kind: NodeKind, beat: number): void {
    const chart = this.chart(true);
    if (!chart) return;
    const b = Math.round(beat);
    if (kind === 'spawn') chart.spawns.push({ beat: b, enemy: 'E1', anchor: [...this.lastAnchor] as [number, number], onBeat: b % 4 === 0 ? undefined : false });
    else chart.attacks.push({ beat: b, beams: 1 });
    this.syncChart();
  }

  removeNode(flatIndex: number): void {
    const flat = this.nodes();
    const n = flat[flatIndex];
    const chart = this.chart(false);
    if (!n || !chart) return;
    if (n.kind === 'spawn') chart.spawns.splice(n.index, 1);
    else chart.attacks.splice(n.index, 1);
    this.selected = -1;
    this.syncChart();
  }

  moveNode(flatIndex: number, beat: number): void {
    const flat = this.nodes();
    const n = flat[flatIndex];
    const chart = this.chart(false);
    if (!n || !chart) return;
    const b = Math.round(Math.max(0, beat));
    if (n.kind === 'spawn') {
      const s = chart.spawns[n.index];
      s.beat = b;
      s.onBeat = b % 4 === 0 ? undefined : false;
    } else {
      chart.attacks[n.index].beat = b;
    }
    this.onChange();
    this.draw();
  }

  setSelectedEnemy(id: EnemyId): void {
    const flat = this.nodes();
    const n = flat[this.selected];
    const chart = this.chart(false);
    if (!n || !chart || n.kind !== 'spawn') return;
    chart.spawns[n.index].enemy = id;
    this.onChange();
    this.draw();
  }

  setSelectedBeams(n: number): void {
    const flat = this.nodes();
    const node = flat[this.selected];
    const chart = this.chart(false);
    if (!node || !chart || node.kind !== 'attack') return;
    chart.attacks[node.index].beams = Math.max(1, Math.min(6, n));
    this.onChange();
    this.draw();
  }

  setSelectedAnchor(anchor: [number, number]): void {
    const flat = this.nodes();
    const n = flat[this.selected];
    const chart = this.chart(false);
    if (!n || !chart || n.kind !== 'spawn') return;
    chart.spawns[n.index].anchor = [...anchor];
    this.lastAnchor = [...anchor];
    this.onChange();
    this.draw();
  }

  get selectedNode(): FlatNode | null {
    return this.nodes()[this.selected] ?? null;
  }

  /** 节点 → 谱面长度/模式，保持和游戏一致 */
  syncChart(): void {
    const chart = this.chart(false);
    if (!chart) return;
    const all = [...chart.spawns.map((s) => s.beat), ...chart.attacks.map((a) => a.beat)];
    const last = all.length ? Math.max(...all) : 0;
    chart.endBeat = Math.max(16, Math.ceil((last + 8) / 4) * 4);
    chart.grid = chart.grid ?? 2;
    chart.spawns.sort((a, b) => a.beat - b.beat);
    chart.attacks.sort((a, b) => a.beat - b.beat);
    const room = this.getRoom();
    if (room.waveMode !== 'chart') room.waveMode = 'chart';
    this.onChange();
    this.draw();
  }

  clearChart(): void {
    const room = this.getRoom();
    room.chart = undefined;
    room.waveMode = room.waves?.length ? 'waves' : 'none';
    this.selected = -1;
    this.onChange();
    this.draw();
  }

  // ---------- 绘制 ----------
  private get beatsPerView(): number {
    return Math.max(4, (this.canvas.clientWidth - PAD_X * 2) / this.pxPerBeat);
  }

  get totalBeats(): number {
    if (!this.song) return 64;
    return Math.max(16, Math.ceil(this.secToBeat(this.song.duration)));
  }

  private beatToX(beat: number): number {
    return PAD_X + (beat - this.viewStart) * this.pxPerBeat;
  }

  private xToBeat(x: number): number {
    return this.viewStart + (x - PAD_X) / this.pxPerBeat;
  }

  private laneY(kind: NodeKind): number {
    return RULER_H + (kind === 'spawn' ? LANE_H / 2 : LANE_H * 1.5);
  }

  draw(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#0b0e13';
    c.fillRect(0, 0, w, h);

    if (!this.song) {
      c.fillStyle = 'rgba(232,235,242,0.45)';
      c.font = '12px ui-monospace, monospace';
      c.fillText('选一首曲子（或在 timeline 上点一下开始画）', PAD_X, h / 2);
      return;
    }

    const beat0 = Math.floor(this.viewStart);
    const beat1 = this.viewStart + this.beatsPerView;
    const barH = this.beatToX(0);

    // 波形
    const waveTop = RULER_H + LANE_H * 2 + 4;
    const waveH = Math.max(10, h - waveTop - 6);
    c.fillStyle = 'rgba(140,180,220,0.32)';
    const peaks = this.song.peaks;
    const span = beat1 - beat0;
    for (let px = PAD_X; px < w - PAD_X; px++) {
      const beat = this.xToBeat(px);
      const sec = this.beatToSec(beat);
      const idx = Math.floor((sec / this.song.duration) * peaks.length);
      if (idx < 0 || idx >= peaks.length) continue;
      const amp = peaks[idx] * waveH * 0.5;
      c.fillRect(px, waveTop + waveH / 2 - amp, 1, Math.max(1, amp * 2));
    }
    void span;
    void barH;

    // 拍线 / 小节线
    const firstBeat = Math.ceil(this.viewStart);
    for (let b = firstBeat; b <= beat1; b++) {
      const x = this.beatToX(b);
      const isBar = ((b % 4) + 4) % 4 === 0;
      c.strokeStyle = isBar ? 'rgba(110,231,255,0.42)' : 'rgba(255,255,255,0.10)';
      c.lineWidth = isBar ? 1.4 : 1;
      c.beginPath();
      c.moveTo(x, RULER_H);
      c.lineTo(x, h - 4);
      c.stroke();
      if (isBar) {
        c.fillStyle = 'rgba(110,231,255,0.75)';
        c.font = '10px ui-monospace, monospace';
        c.fillText(`${b / 4 + 1}`, x + 3, RULER_H - 7);
      }
    }

    // 轨道底
    c.fillStyle = 'rgba(255,255,255,0.03)';
    c.fillRect(0, RULER_H, w, LANE_H * 2);
    c.strokeStyle = 'rgba(255,255,255,0.08)';
    c.beginPath();
    c.moveTo(0, RULER_H + LANE_H);
    c.lineTo(w, RULER_H + LANE_H);
    c.stroke();
    c.fillStyle = 'rgba(232,235,242,0.5)';
    c.font = '10px ui-monospace, monospace';
    c.fillText('刷怪', 6, RULER_H + 19);
    c.fillText('攻击', 6, RULER_H + LANE_H + 19);

    // 节点
    this.nodes().forEach((n, i) => {
      const x = this.beatToX(n.beat);
      const y = this.laneY(n.kind);
      const sel = i === this.selected;
      c.beginPath();
      if (n.kind === 'spawn') {
        c.arc(x, y, sel ? 8 : 6.5, 0, Math.PI * 2);
      } else {
        c.moveTo(x, y - 7);
        c.lineTo(x + 7, y);
        c.lineTo(x, y + 7);
        c.lineTo(x - 7, y);
        c.closePath();
      }
      c.fillStyle = n.kind === 'spawn'
        ? (n.enemy === 'E4' ? '#c084fc' : n.enemy === 'E3' ? '#7fb2ff' : n.enemy === 'E2' ? '#ff8f8f' : '#ffffff')
        : '#ffd166';
      c.fill();
      if (sel) {
        c.strokeStyle = '#6ee7ff';
        c.lineWidth = 2;
        c.stroke();
      }
      c.fillStyle = 'rgba(0,0,0,0.75)';
      c.font = 'bold 9px ui-monospace, monospace';
      const label = n.kind === 'spawn' ? (n.enemy ?? 'E1').slice(1) : `${n.beams ?? 1}`;
      c.fillText(label, x - 3, y + 3);
    });

    // 播放头
    const ph = this.playheadBeat;
    const px = this.beatToX(ph);
    if (px >= PAD_X - 1 && px <= w - PAD_X + 1) {
      c.strokeStyle = '#6ee7ff';
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(px, RULER_H - 2);
      c.lineTo(px, h - 2);
      c.stroke();
    }

    // 曲子尾巴
    const endX = this.beatToX(this.secToBeat(this.song.duration));
    if (endX < w - PAD_X) {
      c.fillStyle = 'rgba(0,0,0,0.35)';
      c.fillRect(endX, RULER_H, w - endX, h - RULER_H);
    }
  }

  // ---------- 命中 ----------
  private hitTest(e: PointerEvent): number {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const flat = this.nodes();
    for (let i = flat.length - 1; i >= 0; i--) {
      if (Math.abs(this.beatToX(flat[i].beat) - x) < HIT && Math.abs(this.laneY(flat[i].kind) - y) < HIT) return i;
    }
    return -1;
  }

  private dragging = -1;

  private onDown(e: PointerEvent): void {
    if (!this.song) return;
    const rect = this.canvas.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const x = e.clientX - rect.left;
    const hit = this.hitTest(e);
    if (hit >= 0) {
      this.selected = hit;
      this.dragging = hit;
      this.onChange();
      this.draw();
      return;
    }
    // 点标尺 = 定位；点轨道 = 加节点
    if (y < RULER_H) {
      this.seek(this.xToBeat(x));
      return;
    }
    if (y < RULER_H + LANE_H * 2) {
      const kind: NodeKind = y < RULER_H + LANE_H ? 'spawn' : 'attack';
      this.addNode(kind, this.xToBeat(x));
      this.selected = this.nodes().findIndex((n) => n.kind === kind && Math.abs(n.beat - Math.round(this.xToBeat(x))) < 1e-6);
      if (kind === 'spawn' && this.selectedNode) this.setSelectedEnemy('E1');
      this.draw();
    }
  }

  private onMove(e: PointerEvent): void {
    if (this.dragging < 0) return;
    const rect = this.canvas.getBoundingClientRect();
    this.moveNode(this.dragging, this.xToBeat(e.clientX - rect.left));
  }

  private onUp(): void {
    if (this.dragging >= 0) {
      this.dragging = -1;
      this.syncChart();
    }
  }

  resize(): void {
    this.draw();
  }
}
