/**
 * Input —— 键鼠输入（策划案：鼠标定位准星 + 左键射击 / WASD / 空格 / Shift）
 * 点击用队列而不是布尔值，保证连点怪 E3 的每一次点击都不丢。
 */
export class Input {
  keys = new Set<string>();
  lookDX = 0;
  lookDY = 0;
  private clickTimes: number[] = [];
  /** 空格按下的次数（按下沿计数）：低帧率下快速点两下也不会丢 */
  private jumpPresses = 0;
  private rightClicks = 0;
  private canvas: HTMLCanvasElement;
  private locked = false;
  private lockAt = 0;
  onLockChange: ((locked: boolean) => void) | null = null;
  /** 未锁定状态下点击画面时的回调（用于从暂停恢复） */
  onUnlockedClick: (() => void) | null = null;
  enabled = true;
  /** 最后一次键鼠操作时间（挂机检测用） */
  lastInputAt = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      // e.repeat：按住不放的系统重复不算新的按下
      if (e.code === 'Space' && !e.repeat) this.jumpPresses++;
      this.keys.add(e.code);
      this.lastInputAt = performance.now();
      if (['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        // 右键 = 格挡
        if (!this.locked || !this.enabled) return;
        this.rightClicks++;
        this.lastInputAt = performance.now();
        e.preventDefault();
        return;
      }
      if (e.button !== 0) return;
      if (!this.locked) {
        // 未锁定：先尝试恢复（暂停时点画面即可继续），再请求锁定
        this.onUnlockedClick?.();
        void this.requestLock();
        return;
      }
      if (!this.enabled) return;
      this.clickTimes.push(performance.now());
      this.lastInputAt = performance.now();
    });

    document.addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      // 指针锁定刚建立/切换时，浏览器会吐出几千像素的 movement 尖峰，
      // 一次就能把视角甩到天花板或地板（看起来像"突然黑屏"）
      if (performance.now() - this.lockAt < 150) return;
      if (Math.abs(e.movementX) > 240 || Math.abs(e.movementY) > 240) return;
      this.lookDX += e.movementX;
      this.lookDY += e.movementY;
      this.lastInputAt = performance.now();
    });

    document.addEventListener('pointerlockerror', () => {
      this.locked = false;
      this.onLockChange?.(false);
    });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.locked) {
        this.lockAt = performance.now();
        this.lookDX = 0;
        this.lookDY = 0;
      }
      this.onLockChange?.(this.locked);
    });
  }

  /** 请求指针锁定，返回是否成功（浏览器在 ESC 退出后有约 1.25s 冷却，会拒绝） */
  async requestLock(): Promise<boolean> {
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.then === 'function') await p;
      return document.pointerLockElement === this.canvas;
    } catch {
      return false;
    }
  }

  exitLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  get isLocked(): boolean {
    return this.locked;
  }

  down(code: string): boolean {
    return this.enabled && this.keys.has(code);
  }

  /** 取走本帧累积的视角位移（像素） */
  consumeLook(): { dx: number; dy: number } {
    const dx = this.lookDX;
    const dy = this.lookDY;
    this.lookDX = 0;
    this.lookDY = 0;
    return { dx, dy };
  }

  /** 取走本帧全部点击（含时间戳，用于节拍判定） */
  consumeJumpPresses(): number {
    const n = this.jumpPresses;
    this.jumpPresses = 0;
    return n;
  }

  consumeClicks(): number[] {
    const c = this.clickTimes;
    this.clickTimes = [];
    return c;
  }

  clearClicks(): void {
    this.clickTimes.length = 0;
  }

  /** 取走本帧所有右键次数（格挡） */
  consumeParry(): number {
    const n = this.rightClicks;
    this.rightClicks = 0;
    return n;
  }
}
