import * as THREE from 'three';

export interface NameplateSprite extends THREE.Sprite {
  userData: {
    updateName: (newName: string) => void;
    dispose: () => void;
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function renderNameplateCanvas(canvas: HTMLCanvasElement, text: string): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  const label = String(text || 'Racer').slice(0, 15);
  ctx.font = '800 42px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
  const textWidth = ctx.measureText(label).width;
  const padX = 36;
  const boxW = Math.min(width - 20, Math.max(170, textWidth + padX * 2));
  const boxH = 82;
  const boxX = (width - boxW) / 2;
  const boxY = (height - boxH) / 2;

  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 22);
  ctx.fillStyle = 'rgba(18, 13, 10, 0.82)';
  ctx.fill();

  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255, 183, 77, 0.85)';
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillText(label, width / 2, height / 2 + 2);
}

export function createNameplate(name: string): NameplateSprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;

  renderNameplateCanvas(canvas, name);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });

  const sprite = new THREE.Sprite(material) as NameplateSprite;
  sprite.scale.set(2.5, 0.625, 1);
  sprite.position.set(0, 2.25, 0);

  sprite.userData = {
    updateName: (newName: string) => {
      renderNameplateCanvas(canvas, newName);
      texture.needsUpdate = true;
    },
    dispose: () => {
      texture.dispose();
      material.dispose();
    },
  };

  return sprite;
}
