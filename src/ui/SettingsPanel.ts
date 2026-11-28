/**
 * SettingsPanel —— 设置面板的 DOM 绑定
 * 只负责读控件、写 Settings、回填显示；具体生效由 main 的 onChange 处理。
 */
import { Settings, type SettingsData } from './Settings';

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing element #${id}`);
  return e as T;
}

export class SettingsPanel {
  private screen = el('settingsScreen');
  private music = el<HTMLInputElement>('setMusic');
  private sfx = el<HTMLInputElement>('setSfx');
  private sens = el<HTMLInputElement>('setSens');
  private musicVal = el('setMusicVal');
  private sfxVal = el('setSfxVal');
  private sensVal = el('setSensVal');
  private bloom = el<HTMLButtonElement>('setBloom');
  private shake = el<HTMLButtonElement>('setShake');
  private narr = el<HTMLButtonElement>('setNarr');
  private quality = el<HTMLButtonElement>('setQuality');

  /** 关闭时回调（用于恢复暂停层） */
  onClose: (() => void) | null = null;

  constructor(private settings: Settings, private onCalibrate: () => void) {
    this.music.addEventListener('input', () => {
      this.settings.set({ music: Number(this.music.value) / 100 });
      this.sync();
    });
    this.sfx.addEventListener('input', () => {
      this.settings.set({ sfx: Number(this.sfx.value) / 100 });
      this.sync();
    });
    this.sens.addEventListener('input', () => {
      this.settings.set({ sensitivity: Number(this.sens.value) / 100 });
      this.sync();
    });

    this.bloom.addEventListener('click', () => {
      this.settings.set({ bloom: !this.settings.data.bloom });
      this.sync();
    });
    this.shake.addEventListener('click', () => {
      this.settings.set({ shake: !this.settings.data.shake });
      this.sync();
    });
    this.narr.addEventListener('click', () => {
      this.settings.set({ narration: !this.settings.data.narration });
      this.sync();
    });

    el('resetSettingsBtn').addEventListener('click', () => {
      this.settings.reset();
      this.sync();
    });
    this.quality.addEventListener('click', () => {
      const order: Array<'low' | 'mid' | 'high'> = ['low', 'mid', 'high'];
      const i = order.indexOf(this.settings.data.quality);
      this.settings.set({ quality: order[(i + 1) % order.length] });
      this.sync();
    });
    el('calibBtn').addEventListener('click', () => {
      this.close();
      this.onCalibrate();
    });
    el('settingsBackBtn').addEventListener('click', () => this.close());
  }

  get isOpen(): boolean {
    return !this.screen.classList.contains('hidden');
  }

  open(): void {
    this.sync();
    this.screen.classList.remove('hidden');
  }

  close(): void {
    this.screen.classList.add('hidden');
    this.onClose?.();
  }

  /** 把 Settings 回填到控件 */
  sync(): void {
    const d: SettingsData = this.settings.data;
    this.music.value = String(Math.round(d.music * 100));
    this.sfx.value = String(Math.round(d.sfx * 100));
    this.sens.value = String(Math.round(d.sensitivity * 100));
    this.musicVal.textContent = this.music.value;
    this.sfxVal.textContent = this.sfx.value;
    this.sensVal.textContent = d.sensitivity.toFixed(2);
    this.setSwitch(this.bloom, d.bloom);
    this.setSwitch(this.shake, d.shake);
    this.setSwitch(this.narr, d.narration);
    this.quality.textContent = d.quality === 'low' ? '低' : d.quality === 'high' ? '高' : '中';
    this.quality.dataset.on = d.quality === 'low' ? '0' : '1';
  }

  private setSwitch(btn: HTMLButtonElement, on: boolean): void {
    btn.dataset.on = on ? '1' : '0';
    btn.textContent = on ? '开' : '关';
  }
}
