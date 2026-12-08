import * as THREE from 'three';

function drawRoundedRect(ctx, x, y, w, h, r) {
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

function renderNameplateCanvas(canvas, text) {
  const ctx = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;

  ctx.clearRect(0, 0, width, height);

  const label = String(text || 'Racer').slice(0, 15);
  ctx.font = '800 42px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  const textWidth = ctx.measureText(label).width;

  const padX = 36;
  const boxW = Math.min(width - 20, Math.max(170, textWidth + padX * 2));
  const boxH = 82;
  const boxX = (width - boxW) / 2;
  const boxY = (height - boxH) / 2;

  // Nền khung bo góc tối bán trong suốt
  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 22);
  ctx.fillStyle = 'rgba(18, 13, 10, 0.82)';
  ctx.fill();

  // Viền cam Rally nhẹ
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255, 183, 77, 0.85)';
  ctx.stroke();

  // Chữ trắng sắc nét + đổ bóng nhẹ để dễ đọc trên nền trời sáng
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillText(label, width / 2, height / 2 + 2);
}

export function createNameplate(name) {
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
    depthWrite: false
  });

  const sprite = new THREE.Sprite(material);
  sprite.scale.set(2.5, 0.625, 1);
  sprite.position.set(0, 2.25, 0);

  sprite.userData.updateName = (newName) => {
    renderNameplateCanvas(canvas, newName);
    texture.needsUpdate = true;
  };

  sprite.userData.dispose = () => {
    texture.dispose();
    material.dispose();
  };

  return sprite;
}