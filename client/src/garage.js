const STORAGE_KEY = 'rally_garage_config_v1';

export const DEFAULT_TUNING = {
  enginePower: 1.0,
  tireGrip: 1.0,
  rideHeight: 0.0,
  suspensionStiffness: 1.0,
  gearRatio: 1.0,
  color: '#d62828',
  rearWing: false,
  fogLights: false
};

export class Garage {
  constructor({ carCtrl, onOpenChange } = {}) {
    this.carCtrl = carCtrl;
    this.onOpenChange = onOpenChange;
    this._isOpen = false;
    this._suppressingSettings = false;

    this.overlay = document.getElementById('garage-overlay');
    this.settingsOverlay = document.getElementById('settings-overlay');
    this.openBtn = document.getElementById('garage-btn');
    this.closeBtn = document.getElementById('garage-close-btn');
    this.doneBtn = document.getElementById('garage-done-btn');
    this.resetBtn = document.getElementById('garage-reset-btn');

    this.engineSlider = document.getElementById('tune-engine');
    this.gripSlider = document.getElementById('tune-grip');
    this.heightSlider = document.getElementById('tune-height');
    this.stiffSlider = document.getElementById('tune-stiffness');
    this.gearSlider = document.getElementById('tune-gear');
    this.wingCheck = document.getElementById('tune-wing');
    this.fogCheck = document.getElementById('tune-fog');
    this.colorButtons = Array.from(document.querySelectorAll('#garage-colors .color-dot'));

    this.valEngine = document.getElementById('val-engine');
    this.valGrip = document.getElementById('val-grip');
    this.valHeight = document.getElementById('val-height');
    this.valStiff = document.getElementById('val-stiffness');
    this.valGear = document.getElementById('val-gear');
    this.valColorName = document.getElementById('val-color-name');

    this.config = this.loadConfig();
    this.syncUI();
    this.applyToCar();
    this.bindEvents();
  }

  loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        return { ...DEFAULT_TUNING, ...JSON.parse(raw) };
      }
    } catch (_) {}
    return { ...DEFAULT_TUNING };
  }

  saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
    } catch (_) {}
  }

  applyToCar() {
    if (this.carCtrl && this.carCtrl.applyTuning) {
      this.carCtrl.applyTuning(this.config);
    }
  }

  syncUI() {
    const c = this.config;
    this.engineSlider.value = Math.round(c.enginePower * 100);
    this.gripSlider.value = Math.round(c.tireGrip * 100);
    this.heightSlider.value = Math.round(c.rideHeight * 100);
    this.stiffSlider.value = Math.round(c.suspensionStiffness * 100);
    this.gearSlider.value = c.gearRatio.toFixed(2);
    this.wingCheck.checked = !!c.rearWing;
    this.fogCheck.checked = !!c.fogLights;

    this.valEngine.textContent = `${Math.round(c.enginePower * 100)}%`;
    this.valGrip.textContent = `${Math.round(c.tireGrip * 100)}%`;
    const hCm = Math.round(c.rideHeight * 100);
    this.valHeight.textContent = `${hCm > 0 ? '+' : ''}${hCm} cm`;
    this.valStiff.textContent = `${Math.round(c.suspensionStiffness * 100)}%`;
    this.valGear.textContent = `${Number(c.gearRatio).toFixed(2)}x`;

    this.colorButtons.forEach((btn) => {
      const matched = btn.dataset.color.toLowerCase() === String(c.color).toLowerCase();
      btn.classList.toggle('active', matched);
      if (matched && this.valColorName) {
        this.valColorName.textContent = btn.dataset.name || c.color;
      }
    });
  }

  updateConfig(partial) {
    this.config = { ...this.config, ...partial };
    this.syncUI();
    this.applyToCar();
    this.saveConfig();
  }

  bindEvents() {
    this.openBtn?.addEventListener('click', () => this.open());
    this.closeBtn?.addEventListener('click', () => this.close());
    this.doneBtn?.addEventListener('click', () => this.close());

    this.resetBtn?.addEventListener('click', () => {
      this.config = { ...DEFAULT_TUNING };
      this.syncUI();
      this.applyToCar();
      this.saveConfig();
    });

    this.engineSlider.addEventListener('input', (e) => {
      this.updateConfig({ enginePower: parseFloat(e.target.value) / 100 });
    });
    this.gripSlider.addEventListener('input', (e) => {
      this.updateConfig({ tireGrip: parseFloat(e.target.value) / 100 });
    });
    this.heightSlider.addEventListener('input', (e) => {
      this.updateConfig({ rideHeight: parseFloat(e.target.value) / 100 });
    });
    this.stiffSlider.addEventListener('input', (e) => {
      this.updateConfig({ suspensionStiffness: parseFloat(e.target.value) / 100 });
    });
    this.gearSlider.addEventListener('input', (e) => {
      this.updateConfig({ gearRatio: parseFloat(e.target.value) });
    });
    this.wingCheck.addEventListener('change', (e) => {
      this.updateConfig({ rearWing: e.target.checked });
    });
    this.fogCheck.addEventListener('change', (e) => {
      this.updateConfig({ fogLights: e.target.checked });
    });

    this.colorButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.updateConfig({ color: btn.dataset.color });
      });
    });

    // Ngăn controls.js bật Setting đè lên khi Garage gọi exitPointerLock()
    document.addEventListener('pointerlockchange', () => {
      if (this._isOpen && !document.pointerLockElement && this.settingsOverlay?.classList.contains('open')) {
        this._suppressingSettings = true;
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
        this._suppressingSettings = false;
      }
    });

    // Bắt phím Tab để mở/đóng Garage và chặn phím lái xe khi Garage đang mở
    window.addEventListener(
      'keydown',
      (e) => {
        if (this._suppressingSettings) return;

        if (e.code === 'Tab') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (this.settingsOverlay?.classList.contains('open')) return;
          if (!e.repeat) this.toggle();
          return;
        }

        if (!this._isOpen) return;

        if (e.code === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (!e.repeat) this.close();
          return;
        }

        if (
          [
            'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyC', 'KeyE', 'KeyQ', 'KeyV', 'KeyR',
            'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
            'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight'
          ].includes(e.code)
        ) {
          e.stopImmediatePropagation();
        }
      },
      true
    );
  }

  open() {
    if (this._isOpen) return;
    this._isOpen = true;
    this.overlay.classList.add('open');
    document.body.classList.add('garage-open');

    if (document.pointerLockElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
    if (this.onOpenChange) this.onOpenChange(true);
  }

  close() {
    if (!this._isOpen) return;
    this._isOpen = false;
    this.overlay.classList.remove('open');
    document.body.classList.remove('garage-open');
    if (this.onOpenChange) this.onOpenChange(false);
  }

  toggle() {
    if (this._isOpen) this.close();
    else this.open();
  }

  isOpen() {
    return this._isOpen;
  }

  getConfig() {
    return { ...this.config };
  }
}

export function createGarage(options) {
  return new Garage(options);
}