/**
 * Player —— 第一人称角色（开发清单 P1）
 * Doomlike 手感：高速移动、跳跃、冲刺、无惯性拖沓；碰撞用轻量 AABB。
 */
import * as THREE from 'three';
import type { Input } from '../core/Input';
import { CollisionWorld } from '../level/Collision';

const SENS = 0.0022;
export const DASH_CD = 0.85;
/** 格挡：窗口 0.26s，冷却 3s */
export const PARRY_WINDOW = 0.26;
export const PARRY_CD = 3;
const WALK_SPEED = 9.2;
const AIR_ACCEL = 42;
const GROUND_ACCEL = 78;
const FRICTION = 12;
const GRAVITY = 24;
const JUMP_V = 8.0;
/** 二段跳略低一点，滞空更可控 */
const JUMP_V2 = 7.4;
export const MAX_JUMPS = 2;
const DASH_SPEED = 26;

export class Player {
  readonly pos = new THREE.Vector3(0, 0, 0);
  readonly vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  hp = 100;
  maxHp = 100;
  armor = 50;
  maxArmor = 50;
  alive = true;
  onGround = true;
  radius = 0.42;
  height = 1.72;
  eyeHeight = 1.62;

  dashCooldown = 0;
  /** 鼠标灵敏度倍率（设置菜单可调） */
  sensitivity = 1;
  /** 屏幕震动强度（0 关闭） */
  shake = 0;
  /** 设置里可关掉震动 */
  shakeEnabled = true;
  private shakeSeed = Math.random() * 1000;
  /** 距离上次受伤的时间（秒），护盾靠它决定何时开始回复 */
  private sinceDamage = 0;
  readonly armorRegenDelay = 5;
  readonly armorRegenRate = 9; // 点/秒
  lastArmorAt = 0;
  private dashTime = 0;
  /** 冲刺无敌帧剩余时间（秒） */
  private invulnT = 0;
  private dashDir = new THREE.Vector3();
  private bobPhase = 0;
  private recoil = 0;
  private camera: THREE.PerspectiveCamera;
  private input: Input;
  world: CollisionWorld;
  /** 跳跃缓冲（秒）：按下后这段时间内落地也算数 */
  private jumpBuffer = 0;
  /** 本次离地后已经跳了几次（落地清零）。允许 2 次 = 二段跳 */
  jumpsUsed = 0;
  /** 土狼时间：刚走下平台的一小会儿仍能起跳 */
  private coyote = 0;
  /** 格挡窗口剩余（秒） */
  private parryT = 0;
  /** 格挡冷却剩余（秒） */
  private parryCd = 0;
  /** 挥剑瞬间的回调（音效/UI） */
  onParryKick: (() => void) | null = null;

  constructor(camera: THREE.PerspectiveCamera, input: Input, world: CollisionWorld) {
    this.camera = camera;
    this.input = input;
    this.world = world;
    camera.rotation.order = 'YXZ';
  }

  setWorld(world: CollisionWorld): void {
    this.world = world;
  }

  /** 给需要 billboard 射线检测的模块用 */
  get viewCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  get eyePosition(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z);
  }

  get forward(): THREE.Vector3 {
    const v = new THREE.Vector3(0, 0, -1);
    v.applyEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
    return v;
  }

  reset(pos: THREE.Vector3, yaw = 0): void {
    this.pos.copy(pos);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.hp = this.maxHp;
    this.armor = this.maxArmor;
    this.alive = true;
    this.sinceDamage = 0;
    this.onGround = false;
    this.jumpsUsed = 0;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.dashCooldown = 0;
    this.invulnT = 0;
    this.parryT = 0;
    this.parryCd = 0;
    this.syncCamera(0);
  }

  addRecoil(amount = 0.018): void {
    this.recoil = Math.min(0.06, this.recoil + amount);
  }

  /** 格挡窗口是否开着（此刻打过来的激光会被弹回） */
  get parrying(): boolean {
    return this.parryT > 0;
  }

  /** 格挡冷却：0 = 可用，1 = 刚按下 */
  get parryCdRatio(): number {
    return THREE.MathUtils.clamp(this.parryCd / PARRY_CD, 0, 1);
  }

  get parryReady(): boolean {
    return this.parryCd <= 0.001;
  }

  /** 按下右键：冷却好了才挥剑 */
  tryParry(): boolean {
    if (!this.alive || this.parryCd > 0) return false;
    this.parryT = PARRY_WINDOW;
    this.parryCd = PARRY_CD;
    this.onParryKick?.();
    return true;
  }

  /** 挡下激光时的反馈（视觉交给 HUD 的格挡特效） */
  parryHit(): void {
    this.addShake(0.16);
  }

  /** 冲刺冷却：0 = 可用，1 = 刚按下 */
  get dashCdRatio(): number {
    return THREE.MathUtils.clamp(this.dashCooldown / DASH_CD, 0, 1);
  }

  get dashReady(): boolean {
    return this.dashCooldown <= 0.001;
  }

  /** 加一点屏幕震动（命中/受击/击杀时用） */
  addShake(amount: number): void {
    if (!this.shakeEnabled) return;
    this.shake = Math.min(1.2, this.shake + amount);
  }

  /** 授予一段无敌（冲刺用；也给测试/复活用） */
  grantInvuln(sec: number): void {
    this.invulnT = Math.max(this.invulnT, sec);
  }

  /** 冲刺途中无敌（躲激光/小球/天基光线都靠它） */
  get invulnerable(): boolean {
    return this.invulnT > 0;
  }

  applyDamage(dmg: number): number {
    if (!this.alive) return 0;
    if (this.invulnT > 0) return 0; // 无敌帧内完全免伤
    let rest = dmg;
    if (this.armor > 0) {
      const absorb = Math.min(this.armor, dmg * 0.66);
      this.armor -= absorb;
      rest = dmg - absorb;
    }
    this.hp = Math.max(0, this.hp - rest);
    this.sinceDamage = 0; // 受伤打断护盾回复
    if (this.hp <= 0) this.alive = false;
    return rest;
  }

  heal(n: number): void {
    this.hp = Math.min(this.maxHp, this.hp + n);
  }

  addArmor(n: number): void {
    this.armor = Math.min(this.maxArmor, this.armor + n);
  }

  /** 护盾是否正在回复（HUD 用来高亮） */
  get armorRegenerating(): boolean {
    return this.alive && this.sinceDamage >= this.armorRegenDelay && this.armor < this.maxArmor;
  }

  update(dt: number): void {
    // 护盾：5 秒没挨打就开始回（只回护盾，不回血）
    this.sinceDamage += dt;
    if (this.alive && this.sinceDamage >= this.armorRegenDelay && this.armor < this.maxArmor) {
      this.armor = Math.min(this.maxArmor, this.armor + this.armorRegenRate * dt);
    }

    const look = this.input.consumeLook();
    const sens = SENS * this.sensitivity;
    this.yaw -= look.dx * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.dy * sens, -1.45, 1.45);

    if (!this.alive) {
      this.syncCamera(dt);
      return;
    }

    // 输入方向（相对朝向）
    let fw = 0;
    let rt = 0;
    if (this.input.down('KeyW') || this.input.down('ArrowUp')) fw += 1;
    if (this.input.down('KeyS') || this.input.down('ArrowDown')) fw -= 1;
    if (this.input.down('KeyD') || this.input.down('ArrowRight')) rt += 1;
    if (this.input.down('KeyA') || this.input.down('ArrowLeft')) rt -= 1;

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const wish = new THREE.Vector3(-sin * fw + cos * rt, 0, -cos * fw - sin * rt);
    if (wish.lengthSq() > 0) wish.normalize();

    // 冲刺
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.input.keys.has('ShiftLeft') && this.dashCooldown <= 0 && wish.lengthSq() > 0.1) {
      this.dashDir.copy(wish);
      this.dashTime = 0.16;
      this.invulnT = 0.3; // 无敌帧比位移略长，容错更友好
      this.dashCooldown = DASH_CD;
      this.vel.x = this.dashDir.x * DASH_SPEED;
      this.vel.z = this.dashDir.z * DASH_SPEED;
      if (!this.onGround) this.vel.y = Math.max(this.vel.y, 1.5);
      this.onDash?.();
    }
    this.parryT = Math.max(0, this.parryT - dt);
    this.parryCd = Math.max(0, this.parryCd - dt);
    this.dashTime = Math.max(0, this.dashTime - dt);
    this.invulnT = Math.max(0, this.invulnT - dt);

    // 水平加速 / 摩擦
    if (this.dashTime <= 0) {
      const accel = this.onGround ? GROUND_ACCEL : AIR_ACCEL;
      this.vel.x += wish.x * accel * dt;
      this.vel.z += wish.z * accel * dt;
      const speed = Math.hypot(this.vel.x, this.vel.z);
      const cap = WALK_SPEED;
      if (speed > cap) {
        const k = Math.max(cap, speed - FRICTION * dt * 6) / speed;
        this.vel.x *= k;
        this.vel.z *= k;
      }
      if (this.onGround && wish.lengthSq() < 0.01) {
        const damp = Math.max(0, 1 - FRICTION * dt);
        this.vel.x *= damp;
        this.vel.z *= damp;
      }
    }

    // 跳跃：按"按下次数"触发，空中还能再按一次 = 二段跳。
    // 用边沿计数而不是按住状态：低帧率下双击不会因为两帧都读到 true 而丢。
    if (this.onGround) this.coyote = 0.1;
    else this.coyote = Math.max(0, this.coyote - dt);
    const presses = this.input.consumeJumpPresses();
    // 只有"还能跳"的那几次按下才进缓冲：按到第三次不该在落地瞬间自动起跳
    if (presses > 0 && this.jumpsUsed < MAX_JUMPS) this.jumpBuffer = 0.12;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (this.jumpBuffer > 0 && this.jumpsUsed < MAX_JUMPS) {
      const grounded = this.onGround || this.coyote > 0;
      // 站在地上起跳算第一段；空中再按就是第二段（下落速度先归零，手感更稳）
      this.jumpsUsed = grounded && this.jumpsUsed === 0 ? 1 : this.jumpsUsed + 1;
      this.vel.y = grounded && this.jumpsUsed === 1 ? JUMP_V : JUMP_V2;
      this.onGround = false;
      this.coyote = 0;
      this.jumpBuffer = 0;
      if (this.jumpsUsed === 1) this.onJump?.();
      else this.onDoubleJump?.();
    }

    // 重力
    this.vel.y -= GRAVITY * dt;
    if (this.vel.y < -60) this.vel.y = -60;

    // 位移：按位移长度子步进（冲刺 26m/s + 帧率掉到 20fps 时单帧 1.3m，会直接穿过 0.6m 厚的墙）
    const moveLen = this.vel.length() * dt;
    const steps = Math.min(16, Math.max(1, Math.ceil(moveLen / 0.12)));
    const sdt = dt / steps;
    const horiz = Math.hypot(this.vel.x, this.vel.z);
    // 每个子步允许的抬升量 = 一步台阶 + 这一小步走过的高度
    const stepUp = 0.45 + horiz * sdt;
    for (let i = 0; i < steps; i++) {
      this.pos.addScaledVector(this.vel, sdt);
      // 必须先抬脚再判墙：坡面/矮台是"走上去"的，
      // 如果先做水平推出，坡面会被当成一堵墙把人弹回坡脚（低帧率下尤其明显）
      const sup = this.world.supportHeight(this.pos, this.radius * 0.9, this.pos.y, stepUp);
      if (sup > this.pos.y && sup <= this.pos.y + stepUp && this.vel.y <= 0.5) {
        this.pos.y = sup;
        if (this.vel.y < 0) this.vel.y = 0;
      }
      this.world.resolveXZ(this.pos, this.radius, this.pos.y, this.height);
      this.world.clampInside(this.pos, this.radius, this.height);
    }

    // 落地 / 站台
    const support = this.world.supportHeight(this.pos, this.radius * 0.9, this.pos.y);
    if (this.pos.y <= support + 0.001) {
      if (this.vel.y <= 0.001) {
        if (!this.onGround && this.vel.y < -6) this.onLand?.();
        this.pos.y = support;
        this.vel.y = 0;
        this.onGround = true;
        this.jumpsUsed = 0;
      }
    } else if (this.pos.y > support + 0.02) {
      this.onGround = false;
    }

    // 天花板：高度由房间决定（大厅 9m，新关卡大厅式房间可到 20m）
    const ceil = (this.world.bounds?.maxY ?? 11) - 0.06;
    if (this.pos.y + this.height > ceil) {
      this.pos.y = ceil - this.height;
      this.vel.y = Math.min(0, this.vel.y);
    }

    // 兜底：任何情况下都不允许离开房间 AABB
    this.world.clampInside(this.pos, this.radius, this.height);

    // 视角摇晃
    const hspeed = Math.hypot(this.vel.x, this.vel.z);
    if (this.onGround && hspeed > 1) this.bobPhase += dt * hspeed * 0.9;
    this.recoil = Math.max(0, this.recoil - dt * 0.18);
    this.syncCamera(dt, hspeed);
  }

  onDash: (() => void) | null = null;
  onJump: (() => void) | null = null;
  onDoubleJump: (() => void) | null = null;
  onLand: (() => void) | null = null;

  private syncCamera(dt: number, hspeed = 0): void {
    const bob = this.onGround && hspeed > 1 ? Math.sin(this.bobPhase * 2) * 0.035 : 0;
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const k = this.shake * this.shake;
    const t = performance.now() * 0.001;
    const sx = Math.sin(t * 61 + this.shakeSeed) * 0.055 * k;
    const sy = Math.sin(t * 47 + this.shakeSeed * 1.7) * 0.045 * k;
    this.camera.position.set(this.pos.x + sx, this.pos.y + this.eyeHeight + bob + sy, this.pos.z);
    this.camera.rotation.set(
      this.pitch + this.recoil + sy * 0.6,
      this.yaw + sx * 0.4,
      Math.sin(this.bobPhase) * 0.008 + sx * 0.5,
    );
  }
}
