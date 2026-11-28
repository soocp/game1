/**
 * Room —— 房间几何 / 锁门 / 灯条 / 补给 / 终端（开发清单 P5、P7）
 * 风格：黑白房间 + 功能色灯条 + 低多边形硬边，发光靠 emissive + bloom。
 */
import * as THREE from 'three';
import type { RoomDef } from '../core/Types';
import { CollisionWorld, boxFromCenter, rampSolid } from './Collision';

const DOOR_W = 3.6;
const DOOR_H = 4.4;

export interface DoorState {
  locked: boolean;
  openAmount: number; // 0 关 → 1 开
}

export interface CoverRect {
  x: number;
  z: number;
  w: number;
  d: number;
}

let nebulaTex: THREE.Texture | null = null;

/**
 * 楔形（坡道）几何：底面 y=0，占 x∈[-w/2,w/2]、z∈[-len/2,len/2]，
 * 低端在 +z，向 -z 抬升到 h。摆放时按走向绕 Y 旋转即可。
 */
function wedgeGeometry(w: number, len: number, h: number): THREE.BufferGeometry {
  const hw = w / 2;
  const hl = len / 2;
  const pos = new Float32Array([
    -hw, 0, hl, hw, 0, hl, hw, 0, -hl, -hw, 0, -hl, // 0..3 底面
    -hw, h, -hl, hw, h, -hl, // 4..5 高端顶面
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex([
    0, 2, 1, 0, 3, 2, // 底面
    0, 1, 5, 0, 5, 4, // 斜面
    4, 5, 2, 4, 2, 3, // 高端立面
    0, 4, 3, // 左侧
    1, 2, 5, // 右侧
  ]);
  geo.computeVertexNormals();
  return geo;
}

/** 星云贴图：几团柔和的光，叠在星点上当远景 */
function nebulaTexture(): THREE.Texture {
  if (nebulaTex) return nebulaTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, size, size);
  const blobs: [number, number, number, number][] = [
    [128, 120, 96, 0.5], [72, 150, 62, 0.35], [186, 96, 54, 0.3], [110, 60, 44, 0.22],
  ];
  for (const [x, y, r, a] of blobs) {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(255,255,255,${a})`);
    grad.addColorStop(0.55, `rgba(200,220,255,${a * 0.35})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  nebulaTex = new THREE.CanvasTexture(c);
  return nebulaTex;
}

/** 固定种子的伪随机：巨构每次进房都一样，不做"随机城市" */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Room {
  readonly def: RoomDef;
  readonly group = new THREE.Group();
  readonly world = new CollisionWorld();
  readonly spawnPoint: THREE.Vector3;
  readonly doorState: DoorState = { locked: false, openAmount: 0 };
  /** 小地图用的掩体轮廓 */
  readonly coverRects: CoverRect[] = [];

  private doorMesh!: THREE.Mesh;
  private doorMat: THREE.MeshStandardMaterial;
  private doorSolidAdded = false;
  private doorSolidIndex = -1;
  private strips: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; base: number }[] = [];
  private lights: { light: THREE.PointLight; base: number }[] = [];
  private supplyPads: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; used: boolean; pos: THREE.Vector3 }[] = [];
  private terminalScreen: THREE.Mesh | null = null;
  private hitPulse = 0;
  private terminalPos: THREE.Vector3 | null = null;
  private wallMat: THREE.MeshStandardMaterial;
  private doorFrameMat: THREE.MeshBasicMaterial;
  private vistaSpin: THREE.Object3D | null = null;
  private portalMat: THREE.MeshBasicMaterial | null = null;
  /** 深色工业调（新关卡） vs 白房间（试玩） */
  private readonly dark: boolean;

  constructor(def: RoomDef) {
    this.def = def;
    this.dark = (def.chapter ?? 0) >= 1;
    const [w, h, d] = def.size;
    this.spawnPoint = new THREE.Vector3(0, 0.05, d / 2 - 3);

    this.wallMat = new THREE.MeshStandardMaterial({
      color: this.dark ? 0x5b6472 : 0xc6cad4,
      roughness: this.dark ? 0.72 : 0.82,
      metalness: this.dark ? 0.28 : 0.04,
      flatShading: true,
    });
    this.doorMat = new THREE.MeshStandardMaterial({
      color: 0x0b0c10,
      emissive: def.accent,
      emissiveIntensity: this.dark ? 0.06 : 0.035,
      roughness: 0.62,
      metalness: 0.35,
      transparent: true,
      opacity: 1,
    });
    this.doorFrameMat = new THREE.MeshBasicMaterial({ color: def.accent, transparent: true, opacity: 0.62 });

    this.world.setBounds(-w / 2, w / 2, -d / 2, d / 2, h);
    this.buildShell(w, h, d);
    this.buildLights(w, h, d);
    this.buildStrips(w, h, d);
    this.buildDoor(w, h, d);
    if ((def.kind === 'arena' || def.kind === 'boss' || def.kind === 'gate') && !def.layout?.length) {
      this.buildPillars(w, h, d);
    }
    if (def.kind === 'supply') this.buildSupply(w, h, d);
    if (def.kind === 'terminal') this.buildTerminal(w, h, d);
    if (def.kind === 'corridor') this.buildCorridorRails(w, h, d);
    if (def.stairs?.length) this.buildStairs(w, h, d);
    if (def.layout?.length) this.buildLayout(w, h, d);
    this.buildTechCeiling(w, h, d);
    if (def.vista && def.vista !== 'none') this.buildVista(w, h, d);
  }

  private addBox(
    cx: number, cy: number, cz: number,
    sx: number, sy: number, sz: number,
    mat: THREE.Material, solid = true,
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, cy, cz);
    this.group.add(mesh);
    if (solid) this.world.add(boxFromCenter(cx, cy, cz, sx, sy, sz));
    return mesh;
  }

  private buildShell(w: number, h: number, d: number): void {
    // 地板 / 天花板：只做视觉，不注册为水平碰撞体
    // （否则玩家脚下微陷时会被 resolveXZ 沿最短轴水平弹出房间）
    const floorMat = new THREE.MeshStandardMaterial({
      color: this.dark ? 0x161c24 : 0x0b0b0f,
      roughness: 0.55,
      metalness: 0.35,
    });
    this.addBox(0, -0.2, 0, w, 0.4, d, floorMat, false);
    const ceil = new THREE.MeshStandardMaterial({ color: this.dark ? 0x0a0c10 : 0x08080a, roughness: 1 });
    this.addBox(0, h + 0.2, 0, w, 0.4, d, ceil, false);

    // 四面墙（开着风景口的那面走 buildOpenWall）
    const open = this.def.openSide;
    if (open === 'x-') this.buildOpenWall('x', -1, w, h, d);
    else this.addBox(-w / 2 - 0.3, h / 2, 0, 0.6, h, d, this.wallMat);
    if (open === 'x+') this.buildOpenWall('x', 1, w, h, d);
    else this.addBox(w / 2 + 0.3, h / 2, 0, 0.6, h, d, this.wallMat);
    if (open === 'z+') this.buildOpenWall('z', 1, w, h, d);
    else this.addBox(0, h / 2, d / 2 + 0.3, w, h, 0.6, this.wallMat);

    // 前墙（留门洞）：做成黑色背景墙，让发光几何体有对比度（白房间里的黑舞台）
    const frontMat = new THREE.MeshStandardMaterial({
      color: this.dark ? 0x0c0e13 : 0x0a0a0e, roughness: 0.95, metalness: 0.02,
    });
    const segW = w / 2 - DOOR_W / 2;
    this.addBox(-(w / 2 + DOOR_W / 2) / 2, h / 2, -d / 2 - 0.3, segW, h, 0.6, frontMat);
    this.addBox((w / 2 + DOOR_W / 2) / 2, h / 2, -d / 2 - 0.3, segW, h, 0.6, frontMat);
    this.addBox(0, (DOOR_H + h) / 2, -d / 2 - 0.3, DOOR_W, h - DOOR_H, 0.6, frontMat);

    // 地板网格（低多边形房间的尺度参照）
    const grid = new THREE.GridHelper(Math.max(w, d), Math.max(w, d) / 2, 0x2a2a33, 0x16161b);
    grid.position.y = 0.012;
    this.group.add(grid);

    // 墙面装饰竖条（白 => 黑白房间的面板缝）
    const seamMat = new THREE.MeshBasicMaterial({ color: this.dark ? 0x0c1016 : 0x16161c });
    for (let i = -2; i <= 2; i++) {
      this.addBox(-w / 2 + 0.9, h / 2, (i * d) / 6, 0.06, h * 0.82, 0.06, seamMat, false);
      this.addBox(w / 2 - 0.9, h / 2, (i * d) / 6, 0.06, h * 0.82, 0.06, seamMat, false);
    }
  }

  /** 开风景口的一面：窗台 + 顶梁 + 两侧墙垛，碰撞仍是一整面实体 */
  private buildOpenWall(axis: 'x' | 'z', sign: number, w: number, h: number, d: number): void {
    const half = (axis === 'x' ? w : d) / 2 + 0.3;
    const span = axis === 'x' ? d : w;
    const thick = 0.6;
    const sill = 1.4;
    const topFrom = Math.max(sill + 4, h * 0.72);
    const put = (along: number, y: number, len: number, hh: number): THREE.Mesh => (
      axis === 'x'
        ? this.addBox(sign * half, y, along, thick, hh, len, this.wallMat, false)
        : this.addBox(along, y, sign * half, len, hh, thick, this.wallMat, false)
    );
    put(0, sill / 2, span, sill);
    put(0, (topFrom + h) / 2, span, Math.max(0.5, h - topFrom));
    const pier = Math.min(5, span * 0.16);
    for (const s of [-1, 1]) put(s * (span / 2 - pier / 2), (sill + topFrom) / 2, pier, topFrom - sill);
    // 中柱：把大窗分成几格，避免一整片虚空
    if (span > 34) for (const s of [-1, 1]) put(s * span * 0.22, (sill + topFrom) / 2, 1.0, topFrom - sill);

    this.world.add(axis === 'x'
      ? boxFromCenter(sign * half, h / 2, 0, thick, h, d)
      : boxFromCenter(0, h / 2, sign * half, w, h, thick));

    const stripMat = new THREE.MeshBasicMaterial({
      color: this.def.accent, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const bar = axis === 'x'
      ? this.addBox(sign * (half - 0.1), sill + 0.04, 0, 0.1, 0.07, span * 0.9, stripMat, false)
      : this.addBox(0, sill + 0.04, sign * (half - 0.1), span * 0.9, 0.07, 0.1, stripMat, false);
    this.strips.push({ mesh: bar, mat: stripMat, base: 0.9 });
  }

  private buildLights(w: number, h: number, d: number): void {
    const amb = new THREE.AmbientLight(0xffffff, this.dark ? 0.52 : 0.28);
    this.group.add(amb);

    const hemi = new THREE.HemisphereLight(this.dark ? 0xb9c8ff : 0xffffff, this.dark ? 0x10141c : 0x0a0a0f, this.dark ? 0.65 : 0.26);
    this.group.add(hemi);

    // 主灯压到 9m 左右：房间再高也不会把地面留在黑里
    const keyY = Math.min(h - 1.2, 9.2);
    const key = new THREE.PointLight(0xffffff, this.dark ? 230 : 26, Math.max(w, d) * 1.35, this.dark ? 1.7 : 2);
    key.position.set(0, keyY, 0);
    this.group.add(key);
    this.lights.push({ light: key, base: this.dark ? 230 : 26 });

    if (this.dark) {
      // 深色工业间：四面各一盏功能色辅光，让掩体和巨构有层次
      const spots: [number, number, number][] = [
        [-w * 0.34, 3.4, -d * 0.3], [w * 0.34, 3.4, -d * 0.3],
        [-w * 0.34, 3.4, d * 0.28], [w * 0.34, 3.4, d * 0.28],
      ];
      spots.forEach(([x, y, z], i) => {
        const li = new THREE.PointLight(i % 2 === 0 ? this.def.accent : 0x8ea7ff, 110, Math.max(w, d) * 0.6, 1.7);
        li.position.set(x, y, z);
        this.group.add(li);
        this.lights.push({ light: li, base: 110 });
      });
      return;
    }

    const accentA = new THREE.PointLight(this.def.accent, 14, 16, 2);
    accentA.position.set(-w / 3, 1.6, -d / 3);
    this.group.add(accentA);
    this.lights.push({ light: accentA, base: 14 });

    const accentB = new THREE.PointLight(this.def.accent, 10, 14, 2);
    accentB.position.set(w / 3, 1.6, -d / 4);
    this.group.add(accentB);
    this.lights.push({ light: accentB, base: 10 });
  }

  private buildStrips(w: number, h: number, d: number): void {
    const mk = (x: number, y: number, z: number, sx: number, sy: number, sz: number, base = 1): void => {
      const mat = new THREE.MeshBasicMaterial({
        color: this.def.accent,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const geo = new THREE.BoxGeometry(sx, sy, sz);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      this.group.add(mesh);
      this.strips.push({ mesh, mat, base });
    };

    // 墙脚灯带（四面都要，缺一面就在转角处断掉，看着不闭合）
    mk(0, 0.12, -d / 2 + 0.08, w * 0.9, 0.07, 0.07, 1);
    mk(0, 0.12, d / 2 - 0.08, w * 0.9, 0.07, 0.07, 0.8);
    mk(-w / 2 + 0.08, 0.12, 0, 0.07, 0.07, d * 0.9, 0.7);
    mk(w / 2 - 0.08, 0.12, 0, 0.07, 0.07, d * 0.9, 0.7);
    // 墙面横向灯条
    mk(-w / 2 + 0.08, h * 0.62, 0, 0.06, 0.11, d * 0.8, 0.55);
    mk(w / 2 - 0.08, h * 0.62, 0, 0.06, 0.11, d * 0.8, 0.55);
    mk(0, h * 0.62, d / 2 - 0.08, w * 0.8, 0.11, 0.06, 0.5);
    // 天花板灯框：四条边围成矩形（原来两条交叉，像个大十字压在头顶）
    const ix = w * 0.33;
    const iz = d * 0.33;
    mk(0, h - 0.34, -iz, ix * 2, 0.05, 0.05, 0.45);
    mk(0, h - 0.34, iz, ix * 2, 0.05, 0.05, 0.45);
    mk(-ix, h - 0.34, 0, 0.05, 0.05, iz * 2, 0.45);
    mk(ix, h - 0.34, 0, 0.05, 0.05, iz * 2, 0.45);
  }

  private buildDoor(w: number, h: number, d: number): void {
    const z = -d / 2 - 0.05;
    // 门洞里的引导光：开着的时候能一眼看出"往这边走"
    const portalMat = new THREE.MeshBasicMaterial({
      color: this.def.accent, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const portal = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W * 0.94, DOOR_H * 0.94), portalMat);
    portal.position.set(0, DOOR_H / 2, -d / 2 - 0.55);
    this.group.add(portal);
    this.portalMat = portalMat;

    // 门框
    this.addBox(-DOOR_W / 2 - 0.09, DOOR_H / 2, z, 0.12, DOOR_H, 0.12, this.doorFrameMat, false);
    this.addBox(DOOR_W / 2 + 0.09, DOOR_H / 2, z, 0.12, DOOR_H, 0.12, this.doorFrameMat, false);
    this.addBox(0, DOOR_H + 0.05, z, DOOR_W + 0.3, 0.12, 0.12, this.doorFrameMat, false);

    this.doorMesh = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W, DOOR_H, 0.22), this.doorMat);
    this.doorMesh.position.set(0, DOOR_H / 2, -d / 2 - 0.02);
    this.group.add(this.doorMesh);
    // 门缝：让门读得出是两扇对开，而不是一块白板
    const seamMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.75 });
    for (const ox of [0, -DOOR_W * 0.25, DOOR_W * 0.25]) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.05, DOOR_H * 0.92, 0.02), seamMat);
      seam.position.set(ox, DOOR_H / 2, -d / 2 + 0.1);
      this.group.add(seam);
    }
    this.lockSolid();

    // 门上方指示条
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(DOOR_W * 0.8, 0.08, 0.08),
      this.doorFrameMat,
    );
    bar.position.set(0, DOOR_H + 0.5, z);
    this.group.add(bar);
    void w;
    void h;
  }

  private lockSolid(): void {
    if (this.doorSolidAdded) return;
    this.world.add(boxFromCenter(0, DOOR_H / 2, -this.def.size[2] / 2 - 0.02, DOOR_W, DOOR_H, 0.3));
    this.doorSolidAdded = true;
    this.doorSolidIndex = this.world.solids.length - 1;
  }

  private unlockSolid(): void {
    if (!this.doorSolidAdded) return;
    if (this.doorSolidIndex >= 0) this.world.solids.splice(this.doorSolidIndex, 1);
    this.doorSolidAdded = false;
    this.doorSolidIndex = -1;
  }

  private buildPillars(w: number, h: number, d: number): void {
    void h;
    const mat = new THREE.MeshStandardMaterial({
      color: this.dark ? 0x1c2028 : 0x0e0e12, roughness: 0.9, flatShading: true,
    });
    const positions: [number, number][] = [
      [-w * 0.3, d * 0.12], [w * 0.3, d * 0.12],
      [-w * 0.3, -d * 0.22], [w * 0.3, -d * 0.22],
    ];
    for (const [x, z] of positions) {
      const hh = this.dark ? 2.6 : 1.8;
      this.addBox(x, hh / 2, z, 1.3, hh, 1.3, mat);
      const strip = new THREE.MeshBasicMaterial({
        color: this.def.accent, transparent: true, opacity: 0.75,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.06, 1.34), strip);
      m.position.set(x, hh + 0.02, z);
      this.group.add(m);
      this.strips.push({ mesh: m, mat: strip, base: 0.9 });
    }
  }

  /** 声明式布局块：掩体 / 隔断墙 / 台面。块同时是碰撞体与激光遮挡体 */
  private buildLayout(w: number, h: number, d: number): void {
    void w; void h; void d;
    const mats = {
      cover: new THREE.MeshStandardMaterial({ color: 0x272d38, roughness: 0.74, metalness: 0.32, flatShading: true }),
      wall: new THREE.MeshStandardMaterial({ color: 0x191d24, roughness: 0.92, metalness: 0.08, flatShading: true }),
      platform: new THREE.MeshStandardMaterial({ color: 0x333a46, roughness: 0.86, metalness: 0.18, flatShading: true }),
    };
    for (const b of this.def.layout ?? []) {
      const y0 = b.y0 ?? 0;
      this.addBox(b.x, y0 + b.h / 2, b.z, b.w, b.h, b.d, mats[b.kind ?? 'cover']);
      if (b.kind !== 'wall') this.coverRects.push({ x: b.x, z: b.z, w: b.w, d: b.d });

      // 顶面描边（低多边形的"硬边"），并跟着节拍呼吸
      const capMat = new THREE.MeshBasicMaterial({
        color: b.accent ?? this.def.accent, transparent: true, opacity: 0.8,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const cap = new THREE.Mesh(new THREE.BoxGeometry(b.w * 0.98, 0.05, b.d * 0.98), capMat);
      cap.position.set(b.x, y0 + b.h + 0.03, b.z);
      this.group.add(cap);
      this.strips.push({ mesh: cap, mat: capMat, base: b.kind === 'wall' ? 0.35 : 0.6 });

      // 掩体正面的一道竖缝灯：让"这块能挡枪"一眼可见
      if (b.kind === 'cover' && b.h >= 1.4) {
        const sMat = new THREE.MeshBasicMaterial({
          color: 0xffffff, transparent: true, opacity: 0.35,
          blending: THREE.AdditiveBlending, depthWrite: false,
        });
        const seam = new THREE.Mesh(new THREE.BoxGeometry(0.06, b.h * 0.66, 0.06), sMat);
        seam.position.set(b.x + (b.w > b.d ? 0 : b.w * 0.5), y0 + b.h * 0.45, b.z + (b.w > b.d ? b.d * 0.5 : 0));
        this.group.add(seam);
      }
    }
  }

  /** 深色工业间的顶部灯板和地面导向条：没有它们，大房间会像一片黑坑 */
  private buildTechCeiling(w: number, h: number, d: number): void {
    const panelMat = new THREE.MeshBasicMaterial({
      color: this.dark ? 0xdff0ff : 0xffffff,
      transparent: true,
      opacity: this.dark ? 0.34 : 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const cols = 3;
    const rows = Math.max(3, Math.round(d / 14));
    let firstPanel: THREE.Mesh | null = null;
    for (let ci = 0; ci < cols; ci++) {
      for (let ri = 0; ri < rows; ri++) {
        const px = (ci - (cols - 1) / 2) * (w / cols) * 0.82;
        const pz = (ri - (rows - 1) / 2) * (d / rows) * 0.86;
        const panel = new THREE.Mesh(new THREE.BoxGeometry(w / cols * 0.42, 0.05, d / rows * 0.3), panelMat);
        panel.position.set(px, h - 0.3, pz);
        this.group.add(panel);
        if (!firstPanel) firstPanel = panel;
      }
    }
    if (firstPanel) this.strips.push({ mesh: firstPanel, mat: panelMat, base: 0.12 });

    // 地面导向条：从入口一直指向门，顺手当尺子（白房间也铺，免得地面空成一块板）
    const guideMat = new THREE.MeshBasicMaterial({
      color: this.def.accent, transparent: true, opacity: 0.4,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    let firstGuide: THREE.Mesh | null = null;
    for (const side of [-1, 1]) {
      const g = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, d * 0.78), guideMat);
      g.position.set(side * w * 0.3, 0.035, 0);
      this.group.add(g);
      if (!firstGuide) firstGuide = g;
    }
    if (firstGuide) this.strips.push({ mesh: firstGuide, mat: guideMat, base: 0.3 });
  }

  /**
   * 坡道：低端在 (x,z)，沿 dir 升到 to。
   * 碰撞用斜面（rampSolid），走上去是平滑抬升 —— 不再是"一级一级的盒子"，
   * 也就不会被下一级台阶的侧面横向顶开（原来的卡碰撞箱）。
   */
  private buildStairs(w: number, h: number, d: number): void {
    void w; void h; void d;
    const mat = new THREE.MeshStandardMaterial({
      color: 0x2b313c, roughness: 0.9, metalness: 0.12,
      flatShading: true, side: THREE.DoubleSide,
    });
    const edgeMat = new THREE.LineBasicMaterial({
      color: this.def.accent, transparent: true, opacity: 0.34,
    });

    for (const s of this.def.stairs ?? []) {
      const rise = s.to - s.from;
      if (Math.abs(rise) < 0.05) continue;
      const len = Math.max(0.8, s.len);

      // rise < 0（下行坡）时把低端挪到远端、方向翻过来，后面统一按"低端起步"处理
      let dir = s.dir;
      let lowX = s.x;
      let lowZ = s.z;
      let lowY = s.from;
      let highY = s.to;
      if (rise < 0) {
        const dx = dir === 'x-' ? -len : dir === 'x+' ? len : 0;
        const dz = dir === 'z-' ? -len : dir === 'z+' ? len : 0;
        lowX += dx;
        lowZ += dz;
        lowY = s.to;
        highY = s.from;
        dir = dir === 'x-' ? 'x+' : dir === 'x+' ? 'x-' : dir === 'z-' ? 'z+' : 'z-';
      }
      const height = Math.abs(rise);

      const mesh = new THREE.Mesh(wedgeGeometry(s.w, len, height), mat);
      const midX = lowX + (dir === 'x-' ? -len / 2 : dir === 'x+' ? len / 2 : 0);
      const midZ = lowZ + (dir === 'z-' ? -len / 2 : dir === 'z+' ? len / 2 : 0);
      mesh.position.set(midX, lowY, midZ);
      mesh.rotation.y = dir === 'z-' ? 0 : dir === 'z+' ? Math.PI : dir === 'x-' ? Math.PI / 2 : -Math.PI / 2;
      this.group.add(mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 30), edgeMat);
      edges.position.copy(mesh.position);
      edges.position.y += 0.01;
      edges.rotation.y = mesh.rotation.y;
      this.group.add(edges);

      this.world.add(rampSolid(lowX, lowZ, s.w, dir, len, lowY, highY));
    }
  }

  /**
   * 巨构背景：只做观感，全部落在房间外壳之外，从开窗那面看出去。
   * 发光件用 fog=false + 加色混合，远处的黑体块负责剪影。
   */
  private buildVista(w: number, h: number, d: number): void {
    const side = this.def.openSide ?? 'z-';
    const out = new THREE.Vector3(
      side === 'x-' ? -1 : side === 'x+' ? 1 : 0, 0,
      side === 'z+' ? 1 : side === 'z-' ? -1 : 0,
    );
    const right = new THREE.Vector3(-out.z, 0, out.x);
    const anchor = out.clone().multiplyScalar((out.x !== 0 ? w : d) * 0.5 + 2);
    const at = (fwd: number, up: number, off: number): THREE.Vector3 => anchor.clone()
      .addScaledVector(out, fwd).addScaledVector(right, off).setY(up);

    // 外壳体块必须"有面"，否则在黑背景里就是一层看不见的黑
    const body = new THREE.MeshStandardMaterial({
      color: 0x39445a, emissive: 0x0e1622, emissiveIntensity: 1,
      roughness: 0.95, metalness: 0.12, flatShading: true,
    });
    const wire = (mesh: THREE.Mesh, opacity = 0.45, color = 0x8fb4e6): void => {
      const eg = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry as THREE.BufferGeometry, 18),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity, fog: false }),
      );
      mesh.add(eg);
    };
    const glow = (color: number, opacity = 0.85): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const kind = this.def.vista;
    const rng = mulberry(1337 + Math.round(w * 7 + d * 13));

    if (kind === 'ring' || kind === 'city') {
      // 环：一圈几十米直径的巨构，斜挂在外面
      const R = Math.max(30, (w + d) * 0.5);
      const ringGrp = new THREE.Group();
      const main = new THREE.Mesh(new THREE.TorusGeometry(R, R * 0.05, 6, 40), body);
      wire(main, 0.35);
      const halo = new THREE.Mesh(new THREE.TorusGeometry(R * 1.012, R * 0.008, 4, 48), glow(this.def.accent, 0.9));
      const inner = new THREE.Mesh(new THREE.TorusGeometry(R * 0.62, R * 0.013, 4, 36), glow(0xbcd2ff, 0.6));
      ringGrp.add(main, halo, inner);
      // 环上的塔臂（低多边形剪影）
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const arm = new THREE.Mesh(new THREE.BoxGeometry(R * 0.055, R * 0.46, R * 0.055), body);
        arm.position.set(Math.cos(a) * R * 0.76, Math.sin(a) * R * 0.76, 0);
        arm.rotation.z = a + Math.PI / 2;
        wire(arm, 0.3);
        ringGrp.add(arm);
      }
      // 靠近窗口、压在视线带上的位置：环要从窗里横着切过去才看得见
      ringGrp.position.copy(at(R * 0.42, h * 0.58, -R * 0.1));
      ringGrp.lookAt(at(0, h * 0.62, 0));
      ringGrp.rotateZ(0.4);
      this.group.add(ringGrp);
      this.vistaSpin = ringGrp;
      this.strips.push({ mesh: halo, mat: halo.material as THREE.MeshBasicMaterial, base: 1.1 });
      this.strips.push({ mesh: inner, mat: inner.material as THREE.MeshBasicMaterial, base: 0.5 });
    }

    if (kind === 'spires' || kind === 'city') {
      // 塔林：远近两层，近的打光远的不打光，靠雾和剪影拉开纵深
      const count = kind === 'city' ? 26 : 16;
      for (let i = 0; i < count; i++) {
        const fwd = 14 + rng() * (kind === 'city' ? 34 : 52);
        const off = (rng() - 0.5) * (kind === 'city' ? 96 : 130);
        const tw = 4 + rng() * 9;
        const th = (kind === 'city' ? 22 : 44) + rng() * (kind === 'city' ? 50 : 90);
        const x = at(0, 0, 0).x + out.x * fwd + right.x * off;
        const z = at(0, 0, 0).z + out.z * fwd + right.z * off;
        const tower = new THREE.Mesh(new THREE.BoxGeometry(tw, th, tw), body);
        tower.position.set(x, th / 2 - 6, z);
        tower.rotation.y = rng() * Math.PI;
        wire(tower, 0.34);
        this.group.add(tower);
        // 竖排灯窗
        const lineMat = glow(i % 5 === 0 ? this.def.accent : 0x9fb6ff, 0.5 + rng() * 0.4);
        const line = new THREE.Mesh(new THREE.BoxGeometry(tw * 0.1, th * 0.7, tw * 0.1), lineMat);
        line.position.set(x + (out.x !== 0 ? -Math.sign(out.x) * (tw * 0.52) : tw * 0.3), th * 0.5 - 6, z + (out.z !== 0 ? -Math.sign(out.z) * (tw * 0.52) : tw * 0.3));
        this.group.add(line);
        this.strips.push({ mesh: line, mat: lineMat, base: 0.4 });
      }
    }

    // 贴近窗口的巨型方碑：给"外面有东西"一个近景尺度参照
    const monoliths = kind === 'ring' ? 2 : 3;
    for (let i = 0; i < monoliths; i++) {
      const fwd = 16 + rng() * 12;
      const off = (rng() - 0.5) * 44;
      const mw = 7 + rng() * 6;
      const mh = 26 + rng() * 26;
      const x = at(0, 0, 0).x + out.x * fwd + right.x * off;
      const z = at(0, 0, 0).z + out.z * fwd + right.z * off;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(mw, mh, mw * 0.7), body);
      slab.position.set(x, mh / 2 - 10, z);
      slab.rotation.y = rng() * 0.6;
      wire(slab, 0.42);
      this.group.add(slab);
      const edgeMat = glow(this.def.accent, 0.55 + rng() * 0.3);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(mw * 0.08, mh * 0.9, mw * 0.08), edgeMat);
      edge.position.set(x + (out.x !== 0 ? -Math.sign(out.x) * mw * 0.42 : mw * 0.3), mh * 0.5 - 10, z + (out.z !== 0 ? -Math.sign(out.z) * mw * 0.3 : mw * 0.3));
      this.group.add(edge);
      this.strips.push({ mesh: edge, mat: edgeMat, base: 0.5 });
    }

    // 远景辉光：一整片星云把窗口填满，不然窗外就是纯黑 + 几点星
    const neb = new THREE.Mesh(
      new THREE.PlaneGeometry(260, 150),
      new THREE.MeshBasicMaterial({
        map: nebulaTexture(), color: this.def.accent, transparent: true, opacity: 0.22,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
      }),
    );
    neb.position.copy(at(88, h * 0.6, 0));
    neb.lookAt(at(0, h * 0.6, 0));
    this.group.add(neb);

    // 星尘：远处的点点，给"这里在外面"一个参照
    const starGeo = new THREE.BufferGeometry();
    const pts: number[] = [];
    for (let i = 0; i < 520; i++) {
      const fwd = 40 + rng() * 150;
      const off = (rng() - 0.5) * 260;
      const up = 4 + rng() * 120;
      const p = at(fwd, up, off);
      pts.push(p.x, p.y, p.z);
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
      color: 0xdfe8ff, size: 0.85, transparent: true, opacity: 0.55, depthWrite: false, fog: false,
    }));
    this.group.add(stars);
  }

  private buildSupply(w: number, h: number, d: number): void {
    void w;
    void h;
    const spots: [number, number, number, number][] = [
      [-3.2, -1.5, 0x35a7ff, 36],
      [3.2, -1.5, 0x7fd3ff, 24],
    ];
    for (const [x, z, color, intensity] of spots) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.06, 28), mat);
      disc.position.set(x, 0.04, z);
      this.group.add(disc);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.15, 1.32, 32),
        new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: 0.85, side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 0.05, z);
      this.group.add(ring);

      const light = new THREE.PointLight(color, intensity, 7, 2);
      light.position.set(x, 1.4, z);
      this.group.add(light);
      this.lights.push({ light, base: intensity * 0.6 });

      this.supplyPads.push({
        mesh: disc, mat, used: false, pos: new THREE.Vector3(x, 0, z),
      });
    }
    void d;
  }

  private buildTerminal(w: number, h: number, d: number): void {
    void w;
    void h;
    const mat = new THREE.MeshStandardMaterial({ color: 0x101014, roughness: 0.6, metalness: 0.4 });
    this.addBox(0, 0.55, -d / 2 + 4.2, 1.5, 1.1, 0.9, mat);
    this.addBox(0, 1.2, -d / 2 + 4.2, 0.16, 0.24, 0.16, mat, false);

    const screenMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.72), screenMat);
    screen.position.set(0, 1.33, -d / 2 + 4.2);
    screen.rotation.x = -Math.PI / 2.6;
    this.group.add(screen);
    this.terminalScreen = screen;
    this.terminalPos = new THREE.Vector3(0, 0, -d / 2 + 4.2);

    const light = new THREE.PointLight(0xffffff, 8, 6, 2);
    light.position.set(0, 1.5, -d / 2 + 3.4);
    this.group.add(light);
    this.lights.push({ light, base: 8 });
  }

  private buildCorridorRails(w: number, h: number, d: number): void {
    void w;
    void h;
    const mat = new THREE.MeshBasicMaterial({
      color: this.def.accent, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const z = d / 2 - 4 - i * (d / 7);
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.2, 0.06), mat);
        m.position.set(side * 3.6, 1.3, z);
        this.group.add(m);
        this.strips.push({ mesh: m, mat, base: 0.8 });
      }
    }
  }

  // ---------- 运行时 ----------

  /** 命中/击杀时让整屋灯条闪一下（跟着律动） */
  flash(intensity = 1): void {
    this.hitPulse = Math.min(2.2, this.hitPulse + intensity);
  }

  setLocked(locked: boolean): boolean {
    if (this.doorState.locked === locked) return false;
    this.doorState.locked = locked;
    if (locked) {
      this.lockSolid();
      this.doorMat.emissiveIntensity = 0.3;
    } else {
      this.doorFrameMat.color.setHex(this.def.accent);
    }
    return true;
  }

  /** 每帧：门开合动画、灯条节拍脉动、补给 */
  update(dt: number, beat: number, playerPos: THREE.Vector3, onSupply: (kind: 'hp' | 'armor') => void): void {
    const target = this.doorState.locked ? 0 : 1;
    this.doorState.openAmount = THREE.MathUtils.damp(this.doorState.openAmount, target, 4, dt);
    const open = this.doorState.openAmount;
    this.doorMesh.position.y = DOOR_H / 2 + open * DOOR_H * 1.02;
    // 开门时门板一边升起来一边化掉：不然顶上会留一块发光的白板
    (this.doorMesh.material as THREE.MeshStandardMaterial).opacity = Math.max(0, 1 - open * 1.05);
    (this.doorMesh.material as THREE.MeshStandardMaterial).emissiveIntensity =
      (this.dark ? 0.06 : 0.035) + open * 0.5;
    this.doorMesh.visible = open < 0.99;

    if (open > 0.9) this.unlockSolid();

    const phase = beat - Math.floor(beat);
    const beatInBar = ((beat % 4) + 4) % 4;
    // 小节头最亮、衰减最慢；其余拍压到 0.62 并衰减更快（清单 V2）
    const downbeat = beatInBar < 1;
    const pulse = downbeat ? Math.pow(1 - phase, 2.2) : 0.62 * Math.pow(1 - phase, 3.0);
    this.hitPulse = Math.max(0, this.hitPulse - dt * 3.2);
    const hit = this.hitPulse;
    for (const s of this.strips) {
      s.mat.opacity = Math.min(1, 0.35 + 0.45 * s.base + 0.4 * pulse * s.base + hit * 0.55 * s.base);
    }
    for (const l of this.lights) {
      l.light.intensity = l.base * (0.72 + 0.42 * pulse);
    }
    if (this.portalMat) this.portalMat.opacity = open * (0.16 + 0.05 * pulse);
    if (this.terminalScreen) {
      const m = this.terminalScreen.material as THREE.MeshBasicMaterial;
      m.color.setScalar(0.55 + 0.45 * pulse);
    }
    // 巨构缓慢自转（塔臂看得出来在动，环本身是转不出来的）
    if (this.vistaSpin) this.vistaSpin.rotateZ(dt * 0.035);

    // 补给
    for (const pad of this.supplyPads) {
      if (pad.used) {
        pad.mat.opacity = 0.08;
        continue;
      }
      pad.mat.opacity = 0.35 + 0.3 * pulse;
      const d = Math.hypot(playerPos.x - pad.pos.x, playerPos.z - pad.pos.z);
      if (d < 1.35) {
        pad.used = true;
        onSupply(pad.pos.x < 0 ? 'hp' : 'armor');
      }
    }
  }

  /** 门已开且玩家走到门洞前 */
  /** 小地图：还没用过的补给点 */
  get supplyPoints(): [number, number][] {
    return this.supplyPads.filter((p) => !p.used).map((p) => [p.pos.x, p.pos.z] as [number, number]);
  }

  /** 小地图：终端位置（没有就 null） */
  get terminalPoint(): [number, number] | null {
    return this.terminalPos ? [this.terminalPos.x, this.terminalPos.z] : null;
  }

  playerAtExit(p: THREE.Vector3): boolean {
    if (this.doorState.openAmount < 0.85) return false;
    const [w, , d] = this.def.size;
    void w;
    return p.z < -d / 2 + 1.1 && Math.abs(p.x) < DOOR_W / 2 + 0.4;
  }

  playerNearTerminal(p: THREE.Vector3): boolean {
    if (!this.terminalPos) return false;
    return Math.hypot(p.x - this.terminalPos.x, p.z - this.terminalPos.z) < 2.2;
  }

  spawnPosition(anchor: [number, number] | undefined, seed = 0): THREE.Vector3 {
    const [w, , d] = this.def.size;
    const ax = anchor?.[0] ?? 0;
    const az = anchor?.[1] ?? 0;
    const jitter = ((seed % 3) - 1) * 0.6;
    const pos = new THREE.Vector3(ax * w * 0.32 + jitter, 2.6, az * d * 0.3 - 1.0);
    // 落在掩体里就往外挪：宁可偏一点，也不要怪卡在墙里（打不到 = 卡关）
    if (this.world.insideSolid(pos.x, pos.y, pos.z, 0.9)) {
      for (let r = 1.2; r <= 8; r += 1.2) {
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const nx = pos.x + dx * r;
          const nz = pos.z + dz * r;
          if (nx > -w / 2 + 1.4 && nx < w / 2 - 1.4 && nz > -d / 2 + 1.4 && nz < d / 2 - 1.4
            && !this.world.insideSolid(nx, pos.y, nz, 0.8)) {
            pos.set(nx, 2.6, nz);
            return pos;
          }
        }
      }
    }
    return pos;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mm) => mm.dispose());
      }
    });
    this.group.parent?.remove(this.group);
  }
}
