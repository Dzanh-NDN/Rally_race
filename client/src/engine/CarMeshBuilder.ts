import * as THREE from 'three';
import { CarTuningConfig, GraphicsSettings } from '../types/game.types';
import { DEFAULT_TUNING, normalizeCarTuningConfig } from '../services/storageService';

export const BASE_TIRE_RADIUS = 0.4;
export const BASE_HALF_TIRE_W = 0.17;
const EXHAUST_AXIS_Z = new THREE.Vector3(0, 0, 1);

export interface WheelAssembly {
  pivot: THREE.Group;
  camberGroup: THREE.Group;
  brakeGroup: THREE.Group;
  wheel: THREE.Group;
  rimSportGroup: THREE.Group;
  rimTurbofanGroup: THREE.Group;
  rimDeepDishGroup: THREE.Group;
  front: boolean;
  sideSign: number;
}

export interface ExhaustTipAnchor {
  localPos: THREE.Vector3;
  localDir: THREE.Vector3;
}

export interface ExhaustFlameUnit {
  group: THREE.Group;
  outerCone: THREE.Mesh;
  innerCone: THREE.Mesh;
  glowMesh: THREE.Mesh;
  outerMat: THREE.MeshBasicMaterial;
  innerMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
}

export interface CarMeshParts {
  car: THREE.Group;
  chassis: THREE.Group;
  midGroup: THREE.Group;
  frontGroup: THREE.Group;
  rearGroup: THREE.Group;
  rearGlassMesh: THREE.Mesh;
  cPillarL: THREE.Mesh;
  cPillarR: THREE.Mesh;
  wheels: WheelAssembly[];
  steeringWheel: THREE.Group;
  paintMat: THREE.MeshPhysicalMaterial;
  secondaryMat: THREE.MeshPhysicalMaterial;
  headLightMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  fogLensMat: THREE.MeshStandardMaterial;
  beamMat: THREE.MeshBasicMaterial;
  isLocalCar: boolean;
  headSpotLight: THREE.SpotLight;
  headSpotTarget: THREE.Object3D;
  headFillLight: THREE.PointLight;
  brakePointLight: THREE.PointLight;
  headlightBeamsGroup: THREE.Group;
  headlightBeamL: THREE.Mesh;
  headlightBeamR: THREE.Mesh;
  rearWingGroup: THREE.Group;
  wingBladeGroup: THREE.Group;
  wingEndPlateL: THREE.Mesh;
  wingEndPlateR: THREE.Mesh;
  wingPylonL: THREE.Mesh;
  wingPylonR: THREE.Mesh;
  frontBumperStockGroup: THREE.Group;
  frontBumperSplitterGroup: THREE.Group;
  frontBumperRallyGroup: THREE.Group;
  hoodStockGroup: THREE.Group;
  hoodTurboScoopGroup: THREE.Group;
  hoodExposedEngineGroup: THREE.Group;
  fenderFlareMeshes: THREE.Object3D[];
  exhaustRootGroup: THREE.Group;
  exhaustStockGroup: THREE.Group;
  exhaustDualTitanGroup: THREE.Group;
  exhaustJdmBlastGroup: THREE.Group;
  exhaustSideExitGroup: THREE.Group;
  exhaustFlameGroup: THREE.Group;
  exhaustFlameUnits: ExhaustFlameUnit[];
  exhaustTips: ExhaustTipAnchor[];
  activeTipCount: number;
  backfireTimer: number;
  backfireDuration: number;
  backfireStrength: number;
  fogLightGroup: THREE.Group;
  fogSpotLight: THREE.SpotLight;
  baseChassisY: number;
  wheelRadius: number;
  frontAxleZ: number;
  rearAxleZ: number;
  trackHalfW: number;
  bodyHalfW: number;
  bodyHalfL: number;
  /** Internal morph callback keeping sculpted curves synchronized */
  updateSculptedMorph: (cfg: CarTuningConfig, metrics: MorphMetrics) => void;
  setGraphicsQuality: (settings: GraphicsSettings) => void;
}

export interface BuildCarMeshOptions {
  isLocalCar?: boolean;
}

interface MorphMetrics {
  hoodScaleZ: number;
  rearScaleZ: number;
  widthScale: number;
  flareOut: number;
  noseDrop: number;
  hoodArch: number;
  nosePointiness: number;
  roofSlope: number;
  frontAxleZ: number;
  rearAxleZ: number;
  frontTipZ: number;
  rearTipZ: number;
  wheelRadius: number;
}

export function getWheelRadius(wheelSize = 0.5): number {
  const clamped = THREE.MathUtils.clamp(Number(wheelSize ?? 0.5), 0, 1);
  const wheelScale = THREE.MathUtils.lerp(0.72, 1.32, clamped);
  return BASE_TIRE_RADIUS * wheelScale;
}

function partMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  cast = true
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

function createHeadlightBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0.0, '#ffffff');
    grad.addColorStop(0.25, '#cccccc');
    grad.addColorStop(0.7, '#555555');
    grad.addColorStop(1.0, '#000000');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createCockpitGaugeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // CRT dark phosphor glass backing
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, 512, 256);

    // Subtle CRT scanlines
    ctx.fillStyle = 'rgba(0, 240, 255, 0.05)';
    for (let y = 0; y < 256; y += 4) {
      ctx.fillRect(0, y, 512, 1);
    }

    // Technical border & ZZZ hazard accent corner
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, 492, 236);
    ctx.fillStyle = '#ff5500';
    ctx.fillRect(10, 10, 96, 14);
    ctx.fillStyle = '#d4ff00';
    ctx.fillRect(114, 10, 46, 14);

    // Segmented Tachometer Arc (left/center)
    const segCount = 16;
    for (let i = 0; i < segCount; i++) {
      const x = 32 + i * 28;
      const h = 18 + Math.min(28, i * 2.1);
      const y = 92 - h;
      ctx.fillStyle = i < 10 ? '#00f0ff' : i < 13 ? '#d4ff00' : '#ff5500';
      ctx.fillRect(x, y, 20, h);
    }

    // Main digital speed / gear readout frame
    ctx.fillStyle = 'rgba(0, 240, 255, 0.08)';
    ctx.fillRect(30, 110, 220, 114);
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(30, 110, 220, 114);

    ctx.fillStyle = '#d4ff00';
    ctx.font = 'bold 20px "Chakra Petch", sans-serif';
    ctx.fillText('NEURAL TELEMETRY // 04', 44, 136);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 54px "Chakra Petch", sans-serif';
    ctx.fillText('RPM', 44, 196);

    ctx.fillStyle = '#00f0ff';
    ctx.font = 'bold 26px "Chakra Petch", sans-serif';
    ctx.fillText('BOOST 1.8 BAR', 274, 140);

    // Mini telemetry bars (oil/temp/voltage)
    const bars = [
      { label: 'OIL', pct: 0.72, color: '#00f0ff', y: 162 },
      { label: 'TMP', pct: 0.58, color: '#d4ff00', y: 188 },
      { label: 'BAT', pct: 0.88, color: '#ff5500', y: 214 },
    ];
    bars.forEach((b) => {
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(b.label, 274, b.y);
      ctx.fillStyle = '#141d2e';
      ctx.fillRect(322, b.y - 13, 156, 14);
      ctx.fillStyle = b.color;
      ctx.fillRect(322, b.y - 13, Math.round(156 * b.pct), 14);
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a reusable parametric surface grid BufferGeometry whose vertices can be
 * updated in-place on morph slider changes with zero GC allocations.
 * Winding (a, d, b), (b, d, c) gives outward normal in direction (dP/dv × dP/du).
 */
function createParametricSurfaceGeometry(uCount: number, vCount: number): THREE.BufferGeometry {
  const vertexCount = uCount * vCount;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  for (let i = 0; i < uCount; i++) {
    const u = i / Math.max(1, uCount - 1);
    for (let j = 0; j < vCount; j++) {
      const v = j / Math.max(1, vCount - 1);
      const idx = i * vCount + j;
      uvs[idx * 2] = v;
      uvs[idx * 2 + 1] = u;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < uCount - 1; i++) {
    for (let j = 0; j < vCount - 1; j++) {
      const a = i * vCount + j;
      const b = (i + 1) * vCount + j;
      const c = (i + 1) * vCount + (j + 1);
      const d = i * vCount + (j + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Helper to create a curved wheel arch extrusion shape (smooth semicircular arch hugging tires)
 * and keep a copy of its base vertices so fenderFlare morphs smoothly in-place.
 */
function createCurvedWheelArchGeometry(depth: number, outerRadius: number, innerRadius: number): {
  geometry: THREE.BufferGeometry;
  basePositions: Float32Array;
} {
  const shape = new THREE.Shape();
  const segs = 16;
  // Outer arc from rear-bottom (PI) over top (PI/2) to front-bottom (0)
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = THREE.MathUtils.lerp(Math.PI * 1.02, -Math.PI * 0.02, t);
    const x = Math.cos(ang) * outerRadius;
    const y = 0.42 + Math.sin(ang) * outerRadius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  // Inner arc back from front-bottom to rear-bottom
  for (let i = segs; i >= 0; i--) {
    const t = i / segs;
    const ang = THREE.MathUtils.lerp(Math.PI * 1.02, -Math.PI * 0.02, t);
    const x = Math.cos(ang) * innerRadius;
    const y = 0.42 + Math.sin(ang) * innerRadius;
    shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.028,
    bevelSize: 0.024,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  const basePositions = new Float32Array((geo.getAttribute('position') as THREE.BufferAttribute).array);
  return { geometry: geo, basePositions };
}

/**
 * Creates a swept aerodynamic wedge headlight shape (sharp angled sports eye).
 */
function createWedgeHeadlightGeometry(width: number, height: number, depth: number, sideSign: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const hw = width * 0.5;
  const hh = height * 0.5;
  // Inner corner sits lower & narrower; outer eyebrow sweeps upward & back
  if (sideSign < 0) {
    shape.moveTo(-hw, -hh * 0.35);
    shape.lineTo(hw, -hh * 0.95);
    shape.lineTo(hw * 0.86, hh * 0.55);
    shape.lineTo(-hw * 0.92, hh * 1.05);
  } else {
    shape.moveTo(-hw, -hh * 0.95);
    shape.lineTo(hw, -hh * 0.35);
    shape.lineTo(hw * 0.92, hh * 1.05);
    shape.lineTo(-hw * 0.86, hh * 0.55);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a cambered aerodynamic airfoil profile for the rear wing blade.
 */
function createAirfoilWingGeometry(span: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Cross section in YZ (before rotation): X = chord (-0.16..+0.16), Y = thickness
  shape.moveTo(-0.16, 0.005);
  shape.quadraticCurveTo(-0.04, 0.036, 0.16, 0.016);
  shape.lineTo(0.16, -0.004);
  shape.quadraticCurveTo(0.0, -0.016, -0.16, -0.005);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: span,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.translate(0, 0, -span * 0.5);
  geo.rotateY(Math.PI / 2); // now length is along X, chord along Z
  geo.computeVertexNormals();
  return geo;
}

export function triggerCarBackfire(meshParts: CarMeshParts, strength = 1.0): void {
  meshParts.backfireDuration = 0.22;
  meshParts.backfireTimer = 0.22;
  meshParts.backfireStrength = THREE.MathUtils.clamp(strength, 0.65, 1.5);
}

export function updateCarBackfire(meshParts: CarMeshParts, dt: number): void {
  if (meshParts.backfireTimer <= 0) {
    if (meshParts.exhaustFlameGroup.visible) {
      meshParts.exhaustFlameGroup.visible = false;
    }
    return;
  }

  meshParts.backfireTimer = Math.max(0, meshParts.backfireTimer - dt);
  if (meshParts.backfireTimer <= 0) {
    meshParts.exhaustFlameGroup.visible = false;
    return;
  }

  meshParts.exhaustFlameGroup.visible = true;
  const progress = 1 - meshParts.backfireTimer / Math.max(0.05, meshParts.backfireDuration);
  const envelope = Math.sin(Math.min(1, progress) * Math.PI);
  const flicker =
    0.78 +
    0.26 * Math.sin(meshParts.backfireTimer * 155) +
    0.14 * Math.cos(meshParts.backfireTimer * 240);
  const s = Math.max(0.15, envelope * flicker * meshParts.backfireStrength);

  for (let i = 0; i < meshParts.exhaustFlameUnits.length; i++) {
    const unit = meshParts.exhaustFlameUnits[i];
    const active = i < meshParts.activeTipCount;
    unit.group.visible = active;
    if (!active) continue;

    unit.outerCone.scale.set(0.8 + s * 0.35, 0.8 + s * 0.35, 0.55 + s * 1.15);
    unit.innerCone.scale.set(0.75 + s * 0.28, 0.75 + s * 0.28, 0.45 + s * 1.05);
    unit.glowMesh.scale.setScalar(0.7 + s * 0.5);
    unit.outerMat.opacity = THREE.MathUtils.clamp(envelope * 0.92, 0, 1);
    unit.innerMat.opacity = THREE.MathUtils.clamp(envelope * 0.96, 0, 1);
    unit.glowMat.opacity = THREE.MathUtils.clamp(envelope * 0.85, 0, 1);
  }
}

export function applyHeadlightState(
  meshParts: CarMeshParts,
  headlightsOn: boolean,
  isNight: boolean,
  dynamicLightsEnabled = false,
  fogLightsEquipped = false
): void {
  const on = Boolean(headlightsOn);
  if (on) {
    meshParts.headLightMat.emissive.setHex(0xfff5cc);
    meshParts.headLightMat.emissiveIntensity = isNight ? 2.6 : 1.75;
    meshParts.fogLensMat.emissiveIntensity = isNight ? 2.1 : 1.35;
    meshParts.beamMat.opacity = isNight ? 0.085 : 0.032;
    meshParts.headlightBeamsGroup.visible = true;
  } else {
    meshParts.headLightMat.emissiveIntensity = 0.03;
    meshParts.fogLensMat.emissiveIntensity = 0.03;
    meshParts.headlightBeamsGroup.visible = false;
  }

  if (meshParts.isLocalCar && dynamicLightsEnabled && on) {
    meshParts.headSpotLight.visible = true;
    meshParts.headSpotLight.intensity = isNight ? 165 : 28;
    meshParts.headFillLight.visible = true;
    meshParts.headFillLight.intensity = isNight ? 3.2 : 0.9;
    meshParts.fogSpotLight.visible = Boolean(fogLightsEquipped);
    meshParts.fogSpotLight.intensity = isNight ? 95 : 22;
  } else {
    meshParts.headSpotLight.visible = false;
    meshParts.headFillLight.visible = !meshParts.isLocalCar && dynamicLightsEnabled && on && isNight;
    if (meshParts.headFillLight.visible) {
      meshParts.headFillLight.intensity = 2.0;
    }
    meshParts.fogSpotLight.visible = false;
  }
}

export function applyCarMorph(
  meshParts: CarMeshParts,
  rawConfig?: Partial<CarTuningConfig>
): void {
  const cfg = normalizeCarTuningConfig(rawConfig);

  meshParts.paintMat.color.set(cfg.primaryColor);
  meshParts.secondaryMat.color.set(cfg.secondaryColor);

  const hoodScaleZ = THREE.MathUtils.lerp(0.66, 1.38, cfg.hoodLength);
  const rearScaleZ = THREE.MathUtils.lerp(0.64, 1.4, cfg.rearLength);
  const widthScale = THREE.MathUtils.lerp(0.86, 1.24, cfg.bodyWidth);
  const flareOut =
    THREE.MathUtils.lerp(0.0, 0.2, cfg.fenderFlare) + (cfg.fenderFlares ? 0.05 : 0);
  const wheelScale = THREE.MathUtils.lerp(0.72, 1.32, cfg.wheelSize);
  const wheelWidthScale = THREE.MathUtils.lerp(0.82, 1.28, cfg.wheelSize);
  const camberRad = THREE.MathUtils.lerp(0, THREE.MathUtils.degToRad(15), cfg.wheelCamber);

  const wheelRadius = BASE_TIRE_RADIUS * wheelScale;
  const halfTireW = BASE_HALF_TIRE_W * wheelWidthScale;
  const wheelCenterY = wheelRadius * Math.cos(camberRad) + halfTireW * Math.sin(camberRad);
  const chassisBaseY =
    THREE.MathUtils.lerp(-0.22, 0.24, cfg.rideHeight) +
    Math.max(0, (wheelRadius - BASE_TIRE_RADIUS) * 0.42);

  const noseDrop = THREE.MathUtils.lerp(0.0, 0.22, cfg.noseSlope);
  const hoodArch = THREE.MathUtils.lerp(0.02, 0.065, cfg.noseSlope);
  const nosePointiness = THREE.MathUtils.lerp(0.02, 0.14, cfg.noseSlope);
  const frontAxleZ = 0.82 + 0.48 * hoodScaleZ;
  const rearAxleZ = -0.82 - 0.48 * rearScaleZ;
  const frontTipZ = 0.82 + 1.24 * hoodScaleZ;
  const rearTipZ = -0.82 - 1.2 * rearScaleZ;

  // Cập nhật các mảng thân xe điêu khắc cong theo thông số morph thời gian thực
  meshParts.updateSculptedMorph(cfg, {
    hoodScaleZ,
    rearScaleZ,
    widthScale,
    flareOut,
    noseDrop,
    hoodArch,
    nosePointiness,
    roofSlope: cfg.roofSlope,
    frontAxleZ,
    rearAxleZ,
    frontTipZ,
    rearTipZ,
    wheelRadius,
  });

  // Cánh gió sau (Airfoil Wing + Angle + Scale)
  const showSpoiler = cfg.spoilerSize >= 0.03;
  meshParts.rearWingGroup.visible = showSpoiler;
  if (showSpoiler) {
    const t = THREE.MathUtils.clamp((cfg.spoilerSize - 0.05) / 0.95, 0, 1);
    const wingSpan = THREE.MathUtils.lerp(0.64, 1.32, t) * widthScale;
    const wingHeight = THREE.MathUtils.lerp(0.18, 0.6, t);
    const wingChord = THREE.MathUtils.lerp(0.68, 1.48, t);
    const plateScaleY = THREE.MathUtils.lerp(0.45, 1.42, t);
    const wingPitch = THREE.MathUtils.lerp(0.02, THREE.MathUtils.degToRad(24), cfg.wingAngle);
    const wingZ = -0.82 - 1.0 * rearScaleZ;

    meshParts.rearWingGroup.position.set(0, 1.06, wingZ);
    meshParts.wingBladeGroup.position.set(0, wingHeight, -0.05 * wingChord);
    meshParts.wingBladeGroup.scale.set(wingSpan, 1, wingChord);
    meshParts.wingBladeGroup.rotation.x = wingPitch;

    const endX = 0.84 * wingSpan;
    meshParts.wingEndPlateL.position.set(-endX, wingHeight, -0.05 * wingChord);
    meshParts.wingEndPlateL.scale.set(1, plateScaleY, wingChord);
    meshParts.wingEndPlateL.rotation.x = wingPitch;
    meshParts.wingEndPlateR.position.set(endX, wingHeight, -0.05 * wingChord);
    meshParts.wingEndPlateR.scale.set(1, plateScaleY, wingChord);
    meshParts.wingEndPlateR.rotation.x = wingPitch;

    const pylonX = 0.42 * wingSpan;
    const pylonLen = Math.max(0.12, wingHeight + 0.06);
    meshParts.wingPylonL.position.set(-pylonX, wingHeight * 0.5, 0.02);
    meshParts.wingPylonL.scale.set(1, pylonLen, wingChord * 0.85);
    meshParts.wingPylonR.position.set(pylonX, wingHeight * 0.5, 0.02);
    meshParts.wingPylonR.scale.set(1, pylonLen, wingChord * 0.85);
  }

  // Cản trước, Nắp capo & Ốp vè Widebody
  meshParts.frontBumperStockGroup.visible = cfg.frontBumper === 'stock';
  meshParts.frontBumperSplitterGroup.visible = cfg.frontBumper === 'splitter_canards';
  meshParts.frontBumperRallyGroup.visible = cfg.frontBumper === 'rally_guard';

  meshParts.hoodStockGroup.visible = cfg.hoodStyle === 'stock';
  meshParts.hoodTurboScoopGroup.visible = cfg.hoodStyle === 'turbo_scoop';
  meshParts.hoodExposedEngineGroup.visible = cfg.hoodStyle === 'exposed_engine';

  for (let i = 0; i < meshParts.fenderFlareMeshes.length; i++) {
    meshParts.fenderFlareMeshes[i].visible = cfg.fenderFlares;
  }

  // Đèn pha sương mù Rally
  meshParts.fogLightGroup.visible = Boolean(cfg.fogLights) || cfg.frontBumper === 'rally_guard';

  // Định vị đèn pha trước, target chiếu xa & chùm tia volumetric theo độ vát mũi xe
  const frontBumperZ = frontTipZ;
  const headlightZ = 0.82 + 1.12 * hoodScaleZ;
  const headlightX = 0.6 * widthScale;
  const headlightY = 0.7 - noseDrop * 0.42;
  meshParts.headSpotLight.position.set(0, headlightY + 0.14, frontBumperZ + 0.06);
  meshParts.headSpotTarget.position.set(0, -0.8, frontBumperZ + 28);
  meshParts.headFillLight.position.set(0, headlightY + 0.06, frontBumperZ + 0.85);
  meshParts.headlightBeamL.position.set(-headlightX, headlightY, headlightZ);
  meshParts.headlightBeamR.position.set(headlightX, headlightY, headlightZ);

  // Định vị 4 bánh xe theo độ mở trục (wheelOffset), widebody flare, kích thước bánh & camber
  const offsetDelta = THREE.MathUtils.lerp(-0.1, 0.14, cfg.wheelOffset);
  const trackHalfW =
    0.88 * widthScale +
    flareOut * 0.72 +
    offsetDelta +
    (wheelWidthScale - 1) * 0.08 +
    Math.sin(camberRad) * 0.09;

  meshParts.wheels.forEach((w) => {
    const wz = w.front ? frontAxleZ : rearAxleZ;
    const wx = w.sideSign * trackHalfW;
    w.pivot.position.set(wx, wheelCenterY, wz);
    w.camberGroup.rotation.z = w.sideSign * camberRad;
    w.brakeGroup.scale.set(wheelWidthScale, wheelScale, wheelScale);
    w.wheel.scale.set(wheelWidthScale, wheelScale, wheelScale);
    w.rimSportGroup.visible = cfg.rimStyle === 'sport_5spoke';
    w.rimTurbofanGroup.visible = cfg.rimStyle === 'rally_turbofan';
    w.rimDeepDishGroup.visible = cfg.rimStyle === 'deep_dish';
  });

  // Định vị 4 kiểu ống xả
  const rearBumperZ = -0.82 - 1.24 * rearScaleZ;
  meshParts.brakePointLight.position.set(0, 0.74, rearBumperZ - 0.35);
  meshParts.exhaustStockGroup.visible = cfg.exhaustType === 'stock';
  meshParts.exhaustDualTitanGroup.visible = cfg.exhaustType === 'dual_titanium';
  meshParts.exhaustJdmBlastGroup.visible = cfg.exhaustType === 'jdm_blast';
  meshParts.exhaustSideExitGroup.visible = cfg.exhaustType === 'side_exit';

  if (cfg.exhaustType === 'stock') {
    const px = -0.44 * widthScale;
    meshParts.exhaustStockGroup.position.set(px, 0.37, rearBumperZ);
    meshParts.exhaustTips[0].localPos.set(px, 0.37, rearBumperZ - 0.14);
    meshParts.exhaustTips[0].localDir.set(0, 0.03, -1).normalize();
    meshParts.activeTipCount = 1;
  } else if (cfg.exhaustType === 'dual_titanium') {
    const px = 0.48 * widthScale;
    meshParts.exhaustDualTitanGroup.position.set(0, 0.38, rearBumperZ);
    meshParts.exhaustDualTitanGroup.children[0].position.set(-px, 0, 0);
    meshParts.exhaustDualTitanGroup.children[1].position.set(px, 0, 0);
    meshParts.exhaustTips[0].localPos.set(-px, 0.38, rearBumperZ - 0.18);
    meshParts.exhaustTips[0].localDir.set(0, 0.04, -1).normalize();
    meshParts.exhaustTips[1].localPos.set(px, 0.38, rearBumperZ - 0.18);
    meshParts.exhaustTips[1].localDir.set(0, 0.04, -1).normalize();
    meshParts.activeTipCount = 2;
  } else if (cfg.exhaustType === 'jdm_blast') {
    const px = 0.42 * widthScale;
    meshParts.exhaustJdmBlastGroup.position.set(0, 0.36, rearBumperZ + 0.02);
    meshParts.exhaustJdmBlastGroup.children[0].position.set(-px, 0, 0);
    meshParts.exhaustJdmBlastGroup.children[1].position.set(px, 0, 0);
    meshParts.exhaustTips[0].localPos.set(-px, 0.36 + 0.39, rearBumperZ + 0.02 - 0.39);
    meshParts.exhaustTips[0].localDir.set(0, Math.SQRT1_2, -Math.SQRT1_2);
    meshParts.exhaustTips[1].localPos.set(px, 0.36 + 0.39, rearBumperZ + 0.02 - 0.39);
    meshParts.exhaustTips[1].localDir.set(0, Math.SQRT1_2, -Math.SQRT1_2);
    meshParts.activeTipCount = 2;
  } else {
    const sideZ = Math.min(0.45, rearAxleZ + Math.max(0.54, wheelRadius + 0.16));
    const sideX = 0.92 * widthScale;
    meshParts.exhaustSideExitGroup.position.set(0, 0.37, sideZ);
    meshParts.exhaustSideExitGroup.children[0].position.set(-sideX, 0, 0);
    meshParts.exhaustSideExitGroup.children[1].position.set(sideX, 0, 0);
    meshParts.exhaustTips[0].localPos.set(-sideX - 0.16, 0.37, sideZ - 0.09);
    meshParts.exhaustTips[0].localDir.set(-0.88, 0.06, -0.47).normalize();
    meshParts.exhaustTips[1].localPos.set(sideX + 0.16, 0.37, sideZ - 0.09);
    meshParts.exhaustTips[1].localDir.set(0.88, 0.06, -0.47).normalize();
    meshParts.activeTipCount = 2;
  }

  for (let i = 0; i < meshParts.exhaustFlameUnits.length; i++) {
    const unit = meshParts.exhaustFlameUnits[i];
    const tip = meshParts.exhaustTips[i];
    unit.group.position.copy(tip.localPos);
    unit.group.quaternion.setFromUnitVectors(EXHAUST_AXIS_Z, tip.localDir);
  }

  meshParts.chassis.position.y = chassisBaseY;
  meshParts.baseChassisY = chassisBaseY;
  meshParts.wheelRadius = wheelRadius;
  meshParts.frontAxleZ = frontAxleZ;
  meshParts.rearAxleZ = rearAxleZ;
  meshParts.trackHalfW = trackHalfW;
  meshParts.bodyHalfW = Math.max(
    trackHalfW + 0.12,
    0.96 * widthScale + flareOut
  );
  meshParts.bodyHalfL = Math.max(
    0.82 + (cfg.frontBumper === 'stock' ? 1.22 : 1.32) * hoodScaleZ + nosePointiness * 0.5,
    0.82 + 1.18 * rearScaleZ
  );

  // Tọa độ mắt người lái ghế trái (LHD: +X là bên trái khi xe hướng +Z) đồng bộ theo bodyWidth & rideHeight
  const interiorScaleX = Math.min(1.12, Math.max(0.9, widthScale));
  meshParts.car.userData.cockpitEyePos = {
    x: 0.36 * interiorScaleX,
    y: 1.37 + chassisBaseY,
    z: -0.04,
  };
}

export function buildCarMesh(
  configOrColor: Partial<CarTuningConfig> | THREE.ColorRepresentation = DEFAULT_TUNING,
  options: BuildCarMeshOptions = {}
): CarMeshParts {
  const isLocalCar = Boolean(options.isLocalCar);
  const initialConfig: CarTuningConfig =
    typeof configOrColor === 'object' &&
    configOrColor !== null &&
    !(configOrColor instanceof THREE.Color)
      ? normalizeCarTuningConfig(configOrColor)
      : normalizeCarTuningConfig({
          ...DEFAULT_TUNING,
          primaryColor:
            typeof configOrColor === 'number'
              ? `#${configOrColor.toString(16).padStart(6, '0')}`
              : typeof configOrColor === 'string'
                ? configOrColor
                : DEFAULT_TUNING.primaryColor,
        });

  const car = new THREE.Group();
  car.rotation.order = 'YXZ';

  const chassis = new THREE.Group();
  const midGroup = new THREE.Group();
  const frontGroup = new THREE.Group();
  const rearGroup = new THREE.Group();

  // Sơn bóng Street-Tuner ZZZ với độ phản chiếu cao kết hợp RoomEnvironment
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: initialConfig.primaryColor,
    metalness: 0.7,
    roughness: 0.25,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    flatShading: false,
  });
  const secondaryMat = new THREE.MeshPhysicalMaterial({
    color: initialConfig.secondaryColor,
    metalness: 0.65,
    roughness: 0.28,
    clearcoat: 0.78,
    clearcoatRoughness: 0.12,
    flatShading: false,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x151921,
    metalness: 0.36,
    roughness: 0.48,
  });
  const interiorMat = new THREE.MeshStandardMaterial({
    color: 0x11151d,
    metalness: 0.14,
    roughness: 0.78,
  });
  const rollCageMat = new THREE.MeshStandardMaterial({
    color: 0xff5500,
    metalness: 0.55,
    roughness: 0.3,
  });
  const zzzLimeMat = new THREE.MeshStandardMaterial({
    color: 0xd4ff00,
    emissive: 0x84cc16,
    emissiveIntensity: 0.45,
    metalness: 0.35,
    roughness: 0.28,
  });
  const wheelWellMat = new THREE.MeshStandardMaterial({
    color: 0x0b0d11,
    metalness: 0.08,
    roughness: 0.88,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    metalness: 0.86,
    roughness: 0.18,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1a2a,
    roughness: 0.1,
    metalness: 0.25,
    clearcoat: 0.9,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const rearGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x091522,
    roughness: 0.12,
    metalness: 0.3,
    clearcoat: 0.85,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const headLightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff5cc,
    emissiveIntensity: 1.5,
    roughness: 0.12,
    metalness: 0.2,
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0xff2a1f,
    emissiveIntensity: 0.85,
    roughness: 0.16,
  });

  // ============================================================================
  // 1. THÂN GIỮA RỖNG KHOANG LÁI (Hollow Cabin Door Shells + Floorpan + Skirts)
  // ============================================================================
  const DOOR_U = 9;
  const DOOR_V = 6;
  const leftDoorGeo = createParametricSurfaceGeometry(DOOR_U, DOOR_V);
  const rightDoorGeo = createParametricSurfaceGeometry(DOOR_U, DOOR_V);
  midGroup.add(partMesh(leftDoorGeo, paintMat), partMesh(rightDoorGeo, paintMat));

  // Sàn khoang lái, ụ hộp số trung tâm & vách ngăn khoang sau (tạo độ sâu thật khi nhìn xuyên kính)
  const cabinFloorMesh = partMesh(new THREE.BoxGeometry(1.52, 0.06, 1.7), interiorMat, 0, 0.43, 0.0, false);
  const centerTunnelMesh = partMesh(new THREE.BoxGeometry(0.26, 0.24, 1.58), interiorMat, 0, 0.54, 0.02, false);
  const rearBulkheadMesh = partMesh(new THREE.BoxGeometry(1.48, 0.62, 0.08), interiorMat, 0, 0.74, -0.82, false);
  const frontFirewallMesh = partMesh(new THREE.BoxGeometry(1.48, 0.52, 0.08), interiorMat, 0, 0.67, 0.8, false);
  midGroup.add(cabinFloorMesh, centerTunnelMesh, rearBulkheadMesh, frontFirewallMesh);

  // Đáy gầm xe kín khít
  const undertrayMesh = partMesh(new THREE.BoxGeometry(1.56, 0.06, 3.6), wheelWellMat, 0, 0.39, 0, false);
  chassis.add(undertrayMesh);

  // Ốp bậc lên xuống hông xe có vát khí động học + vây hướng gió
  const skirtShape = new THREE.Shape();
  skirtShape.moveTo(-0.78, 0.37);
  skirtShape.lineTo(0.78, 0.37);
  skirtShape.lineTo(0.76, 0.48);
  skirtShape.lineTo(-0.76, 0.48);
  skirtShape.closePath();
  const skirtGeo = new THREE.ExtrudeGeometry(skirtShape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  skirtGeo.translate(0, 0, -0.07);
  skirtGeo.rotateY(-Math.PI / 2);
  skirtGeo.computeVertexNormals();
  const sideSkirtL = partMesh(skirtGeo, trimMat, -0.9, 0, 0);
  const sideSkirtR = partMesh(skirtGeo, trimMat, 0.9, 0, 0);
  const skirtBladeGeo = new THREE.BoxGeometry(0.05, 0.14, 0.22);
  const skirtBladeL = partMesh(skirtBladeGeo, secondaryMat, -0.95, 0.45, -0.66, false);
  const skirtBladeR = partMesh(skirtBladeGeo, secondaryMat, 0.95, 0.45, -0.66, false);
  midGroup.add(sideSkirtL, sideSkirtR, skirtBladeL, skirtBladeR);

  // Mui xe & Fastback Coupe cong liền mạch (morphable)
  const ROOF_U = 13;
  const ROOF_V = 11;
  const roofShellGeo = createParametricSurfaceGeometry(ROOF_U, ROOF_V);
  const roofShellMesh = partMesh(roofShellGeo, secondaryMat);
  midGroup.add(roofShellMesh);

  const roofScoop = partMesh(new THREE.BoxGeometry(0.42, 0.055, 0.34), trimMat, 0, 1.54, -0.14);
  midGroup.add(roofScoop);

  // Kính chắn gió trước trong suốt (nhìn xuyên vào buồng lái) + trụ A
  const WIN_U = 4;
  const WIN_V = 9;
  const frontGlassGeo = createParametricSurfaceGeometry(WIN_U, WIN_V);
  const frontGlassMesh = partMesh(frontGlassGeo, glassMat, 0, 0, 0, false);
  frontGlassMesh.renderOrder = 2;
  midGroup.add(frontGlassMesh);

  const aLen = Math.hypot(0.62, 0.545);
  const aAngle = -Math.atan2(0.62, 0.545);
  const aPillarGeo = new THREE.CylinderGeometry(0.032, 0.04, aLen, 8);
  const aPillarL = partMesh(aPillarGeo, trimMat, -0.68, 1.238, 0.47, true);
  aPillarL.rotation.x = aAngle;
  const aPillarR = partMesh(aPillarGeo, trimMat, 0.68, 1.238, 0.47, true);
  aPillarR.rotation.x = aAngle;
  midGroup.add(aPillarL, aPillarR);

  const bPillarGeo = new THREE.BoxGeometry(0.055, 0.46, 0.075);
  const bPillarL = partMesh(bPillarGeo, trimMat, -0.7, 1.26, -0.28);
  const bPillarR = partMesh(bPillarGeo, trimMat, 0.7, 1.26, -0.28);
  midGroup.add(bPillarL, bPillarR);

  // Kính hông 2 bên trong suốt (morph theo roofSlope & bodyWidth)
  const SIDE_WIN_U = 9;
  const SIDE_WIN_V = 2;
  const sideWinGeoL = createParametricSurfaceGeometry(SIDE_WIN_U, SIDE_WIN_V);
  const sideWinGeoR = createParametricSurfaceGeometry(SIDE_WIN_U, SIDE_WIN_V);
  const sideWinMeshL = partMesh(sideWinGeoL, glassMat, 0, 0, 0, false);
  const sideWinMeshR = partMesh(sideWinGeoR, glassMat, 0, 0, 0, false);
  sideWinMeshL.renderOrder = 2;
  sideWinMeshR.renderOrder = 2;
  midGroup.add(sideWinMeshL, sideWinMeshR);

  // Gương chiếu hậu khí động học
  const mirrorL = new THREE.Group();
  mirrorL.add(partMesh(new THREE.BoxGeometry(0.14, 0.036, 0.045), trimMat, -0.06, 0, 0));
  const housingL = partMesh(new THREE.BoxGeometry(0.18, 0.095, 0.11), secondaryMat, -0.15, 0.025, -0.02);
  housingL.rotation.y = 0.22;
  mirrorL.add(housingL);
  mirrorL.position.set(-0.78, 1.07, 0.6);

  const mirrorR = new THREE.Group();
  mirrorR.add(partMesh(new THREE.BoxGeometry(0.14, 0.036, 0.045), trimMat, 0.06, 0, 0));
  const housingR = partMesh(new THREE.BoxGeometry(0.18, 0.095, 0.11), secondaryMat, 0.15, 0.025, -0.02);
  housingR.rotation.y = -0.22;
  mirrorR.add(housingR);
  mirrorR.position.set(0.78, 1.07, 0.6);
  midGroup.add(mirrorL, mirrorR);

  // ============================================================================
  // NỘI THẤT BUỒNG LÁI ZZZ (Roll Cage, Taplo hướng người lái, CRT Neon, Ghế đua, Vô lăng 3 chấu)
  // ============================================================================
  const lowQualityHiddenObjects: THREE.Object3D[] = [];
  const gaugeTex = createCockpitGaugeTexture();
  const gaugeMat = new THREE.MeshStandardMaterial({
    map: gaugeTex,
    emissive: 0xffffff,
    emissiveMap: gaugeTex,
    emissiveIntensity: 1.5,
    roughness: 0.18,
    metalness: 0.1,
  });
  const cyanNeonMat = new THREE.MeshStandardMaterial({
    color: 0x00f0ff,
    emissive: 0x00f0ff,
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });

  // Taplo tối màu điêu khắc hạ thấp thoáng tầm nhìn + cụm đồng hồ bên trái (Left-Hand Drive)
  const DRIVER_LOCAL_X = 0.36;
  const dashGroup = new THREE.Group();
  const dashLower = partMesh(new THREE.BoxGeometry(1.38, 0.22, 0.36), interiorMat, 0, 0.87, 0.6, false);
  const dashUpperCowl = partMesh(new THREE.BoxGeometry(1.34, 0.065, 0.34), trimMat, 0, 0.97, 0.57, false);
  dashUpperCowl.rotation.x = 0.08;
  const gaugeHood = partMesh(new THREE.BoxGeometry(0.42, 0.12, 0.2), interiorMat, DRIVER_LOCAL_X, 1.03, 0.48, false);
  gaugeHood.rotation.x = -0.14;
  const gaugeScreen = partMesh(new THREE.PlaneGeometry(0.35, 0.105), gaugeMat, DRIVER_LOCAL_X, 1.025, 0.376, false);
  gaugeScreen.rotation.y = Math.PI;
  gaugeScreen.rotation.x = 0.2;
  const centerDisplay = partMesh(new THREE.BoxGeometry(0.24, 0.14, 0.04), interiorMat, -0.06, 0.91, 0.42, false);
  centerDisplay.rotation.y = -0.18;
  const centerTrimLine = partMesh(new THREE.BoxGeometry(0.22, 0.014, 0.045), cyanNeonMat, -0.06, 0.975, 0.415, false);
  centerTrimLine.rotation.y = -0.18;
  const shifterBase = partMesh(new THREE.BoxGeometry(0.14, 0.06, 0.26), trimMat, 0, 0.68, 0.14, false);
  const shifterShaft = partMesh(new THREE.CylinderGeometry(0.014, 0.016, 0.2, 8), metalMat, 0, 0.78, 0.12, false);
  shifterShaft.rotation.x = -0.15;
  const shifterKnob = partMesh(new THREE.SphereGeometry(0.028, 10, 8), rollCageMat, 0, 0.88, 0.1, false);
  dashGroup.add(
    dashLower,
    dashUpperCowl,
    gaugeHood,
    gaugeScreen,
    centerDisplay,
    centerTrimLine,
    shifterBase,
    shifterShaft,
    shifterKnob
  );
  lowQualityHiddenObjects.push(centerDisplay, centerTrimLine, shifterBase, shifterShaft, shifterKnob, skirtBladeL, skirtBladeR);
  midGroup.add(dashGroup);

  // Khung chống lật Roll Cage chạy dọc cột A, nóc xe và cột B
  const rollCageGroup = new THREE.Group();
  const cageTubeA = new THREE.CylinderGeometry(0.021, 0.021, aLen * 0.94, 8);
  const cageAL = partMesh(cageTubeA, rollCageMat, -0.61, 1.225, 0.45, false);
  cageAL.rotation.x = aAngle;
  const cageAR = partMesh(cageTubeA, rollCageMat, 0.61, 1.225, 0.45, false);
  cageAR.rotation.x = aAngle;

  const cageRoofTopBar = partMesh(new THREE.CylinderGeometry(0.019, 0.019, 1.18, 8), rollCageMat, 0, 1.475, 0.12, false);
  cageRoofTopBar.rotation.z = Math.PI / 2;
  const cageSideRoofGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.56, 8);
  cageSideRoofGeo.rotateX(Math.PI / 2);
  const cageSideRoofL = partMesh(cageSideRoofGeo, rollCageMat, -0.6, 1.445, -0.1, false);
  const cageSideRoofR = partMesh(cageSideRoofGeo, rollCageMat, 0.6, 1.445, -0.1, false);

  const bHoopPillarGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.94, 8);
  const bHoopL = partMesh(bHoopPillarGeo, rollCageMat, -0.6, 0.98, -0.38, false);
  const bHoopR = partMesh(bHoopPillarGeo, rollCageMat, 0.6, 0.98, -0.38, false);
  const bHoopCross = partMesh(new THREE.CylinderGeometry(0.024, 0.024, 1.22, 8), rollCageMat, 0, 1.43, -0.38, false);
  bHoopCross.rotation.z = Math.PI / 2;

  const rearDiagonalGeo = new THREE.CylinderGeometry(0.02, 0.02, 1.28, 8);
  const rearDiag1 = partMesh(rearDiagonalGeo, rollCageMat, 0, 1.0, -0.58, false);
  rearDiag1.rotation.set(0.45, 0, 0.85);
  const rearDiag2 = partMesh(rearDiagonalGeo, rollCageMat, 0, 1.0, -0.58, false);
  rearDiag2.rotation.set(0.45, 0, -0.85);

  rollCageGroup.add(cageAL, cageAR, cageRoofTopBar, cageSideRoofL, cageSideRoofR, bHoopL, bHoopR, bHoopCross, rearDiag1, rearDiag2);
  lowQualityHiddenObjects.push(cageRoofTopBar, cageSideRoofL, cageSideRoofR, bHoopL, bHoopR, bHoopCross, rearDiag1, rearDiag2);
  midGroup.add(rollCageGroup);

  // Hai ghế đua Bucket Seats thể thao (đặt thấp/sau tầm camera cockpit để không che mắt)
  const seatsGroup = new THREE.Group();
  const seatCushionGeo = new THREE.BoxGeometry(0.44, 0.1, 0.46);
  const seatBackGeo = new THREE.BoxGeometry(0.42, 0.56, 0.1);
  const seatHeadGeo = new THREE.BoxGeometry(0.24, 0.18, 0.09);
  const seatBolsterGeo = new THREE.BoxGeometry(0.07, 0.46, 0.15);
  const seatStripeGeo = new THREE.BoxGeometry(0.32, 0.06, 0.11);
  [-0.36, 0.36].forEach((sx) => {
    const seat = new THREE.Group();
    seat.position.set(sx, 0, 0);
    seat.add(partMesh(seatCushionGeo, interiorMat, 0, 0.52, -0.1, false));
    const back = partMesh(seatBackGeo, interiorMat, 0, 0.82, -0.34, false);
    back.rotation.x = -0.18;
    const head = partMesh(seatHeadGeo, trimMat, 0, 1.13, -0.4, false);
    head.rotation.x = -0.1;
    const bolsterL = partMesh(seatBolsterGeo, trimMat, -0.2, 0.8, -0.3, false);
    bolsterL.rotation.set(-0.18, 0.25, 0);
    const bolsterR = partMesh(seatBolsterGeo, trimMat, 0.2, 0.8, -0.3, false);
    bolsterR.rotation.set(-0.18, -0.25, 0);
    const accent = partMesh(seatStripeGeo, zzzLimeMat, 0, 1.0, -0.38, false);
    accent.rotation.x = -0.18;
    seat.add(back, head, bolsterL, bolsterR, accent);
    seatsGroup.add(seat);
  });
  lowQualityHiddenObjects.push(seatsGroup);
  midGroup.add(seatsGroup);

  // Vô lăng 3 chấu thể thao ZZZ đặt bên trái (Left-Hand Drive), thu gọn bán kính & xoay đúng tâm mới
  const steeringMount = new THREE.Group();
  steeringMount.position.set(DRIVER_LOCAL_X, 1.03, 0.25);
  steeringMount.rotation.x = -0.28;
  midGroup.add(steeringMount);
  steeringMount.add(partMesh(new THREE.CylinderGeometry(0.04, 0.046, 0.28, 10).rotateX(Math.PI / 2), trimMat, 0, 0, 0.14, false));

  const steeringWheel = new THREE.Group();
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x161920, roughness: 0.65, metalness: 0.12 });
  steeringWheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.019, 10, 24), rimMat));
  // Vạch căn giữa 12 giờ màu cam ZZZ
  steeringWheel.add(partMesh(new THREE.BoxGeometry(0.032, 0.04, 0.044), rollCageMat, 0, 0.15, 0, false));
  // 3 chấu kim loại phay xước + 2 lẫy chuyển số
  steeringWheel.add(partMesh(new THREE.BoxGeometry(0.27, 0.03, 0.016), metalMat, 0, 0.004, 0, false));
  steeringWheel.add(partMesh(new THREE.BoxGeometry(0.034, 0.128, 0.016), metalMat, 0, -0.064, 0, false));
  steeringWheel.add(partMesh(new THREE.CylinderGeometry(0.042, 0.042, 0.038, 12).rotateX(Math.PI / 2), trimMat, 0, 0, 0.01, false));
  steeringWheel.add(partMesh(new THREE.CylinderGeometry(0.022, 0.022, 0.042, 6).rotateX(Math.PI / 2), zzzLimeMat, 0, 0, 0.014, false));
  const paddleL = partMesh(new THREE.BoxGeometry(0.03, 0.08, 0.012), metalMat, -0.088, 0.026, 0.032, false);
  paddleL.rotation.z = 0.2;
  const paddleR = partMesh(new THREE.BoxGeometry(0.03, 0.08, 0.012), metalMat, 0.088, 0.026, 0.032, false);
  paddleR.rotation.z = -0.2;
  steeringWheel.add(paddleL, paddleR);
  steeringMount.add(steeringWheel);

  chassis.add(midGroup);

  // ============================================================================
  // 2. MŨI XE VÁT KHÍ ĐỘNG HỌC & NẮP CAPO CONG (Sculpted Hood + Nose + Grille)
  // ============================================================================
  const HOOD_U = 15;
  const HOOD_V = 15;
  const frontShellGeo = createParametricSurfaceGeometry(HOOD_U, HOOD_V);
  const frontShellMesh = partMesh(frontShellGeo, paintMat);
  frontGroup.add(frontShellMesh);

  // Hai bên má vè trước lượn quanh hốc bánh tròn
  const frontSideFenderShape = new THREE.Shape();
  frontSideFenderShape.moveTo(0.82, 0.42);
  frontSideFenderShape.lineTo(0.95, 0.42);
  for (let i = 0; i <= 14; i++) {
    const ang = THREE.MathUtils.lerp(Math.PI, 0, i / 14);
    frontSideFenderShape.lineTo(1.3 + Math.cos(ang) * 0.46, 0.42 + Math.sin(ang) * 0.46);
  }
  frontSideFenderShape.lineTo(2.04, 0.44);
  frontSideFenderShape.lineTo(2.04, 0.65);
  frontSideFenderShape.quadraticCurveTo(1.38, 0.96, 0.82, 0.97);
  frontSideFenderShape.closePath();

  const frontSideGeo = new THREE.ExtrudeGeometry(frontSideFenderShape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.024,
    bevelSegments: 2,
    curveSegments: 14,
  });
  frontSideGeo.translate(0, 0, -0.11);
  frontSideGeo.rotateY(-Math.PI / 2);
  frontSideGeo.computeVertexNormals();
  const frontSideBasePos = new Float32Array(
    (frontSideGeo.getAttribute('position') as THREE.BufferAttribute).array
  );
  const frontSideL = partMesh(frontSideGeo, paintMat, -0.8, 0, 0);
  const frontSideR = partMesh(frontSideGeo, paintMat, 0.8, 0, 0);
  frontGroup.add(frontSideL, frontSideR);

  // Lót hốc bánh trước & sau (hình trụ ôm tròn bánh)
  const linerGeo = new THREE.CylinderGeometry(0.45, 0.45, 1.56, 16, 1, false, 0, Math.PI);
  linerGeo.rotateZ(Math.PI / 2);
  const frontLinerMesh = partMesh(linerGeo, wheelWellMat, 0, 0.42, 1.3, false);
  const rearLinerMesh = partMesh(linerGeo, wheelWellMat, 0, 0.42, -1.3, false);
  frontGroup.add(frontLinerMesh);
  rearGroup.add(rearLinerMesh);

  // Hốc lưới tản nhiệt chìm + hốc hút gió cản trước
  const grilleRecessGroup = new THREE.Group();
  const grilleSurround = partMesh(new THREE.BoxGeometry(1.06, 0.2, 0.14), trimMat, 0, 0.54, 1.98);
  const grilleMeshPlate = partMesh(new THREE.BoxGeometry(0.96, 0.14, 0.05), wheelWellMat, 0, 0.54, 2.02, false);
  const grilleBar = partMesh(new THREE.BoxGeometry(0.98, 0.025, 0.07), secondaryMat, 0, 0.55, 2.04, false);
  grilleRecessGroup.add(grilleSurround, grilleMeshPlate, grilleBar);
  frontGroup.add(grilleRecessGroup);

  // 2 cụm đèn pha vuốt nhọn sắc sảo (Wedge Headlights) + bi projector
  const hlGroupL = new THREE.Group();
  const hlGroupR = new THREE.Group();
  const wedgeHousingL = createWedgeHeadlightGeometry(0.44, 0.15, 0.09, -1);
  const wedgeLensL = createWedgeHeadlightGeometry(0.38, 0.105, 0.06, -1);
  const wedgeHousingR = createWedgeHeadlightGeometry(0.44, 0.15, 0.09, 1);
  const wedgeLensR = createWedgeHeadlightGeometry(0.38, 0.105, 0.06, 1);

  const projRingGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.04, 12);
  projRingGeo.rotateX(Math.PI / 2);

  hlGroupL.add(
    partMesh(wedgeHousingL, trimMat, 0, 0, 0, false),
    partMesh(wedgeLensL, headLightMat, 0, 0, 0.028, false),
    partMesh(projRingGeo, metalMat, -0.07, 0.01, 0.048, false),
    partMesh(projRingGeo, metalMat, 0.06, -0.01, 0.048, false)
  );
  hlGroupR.add(
    partMesh(wedgeHousingR, trimMat, 0, 0, 0, false),
    partMesh(wedgeLensR, headLightMat, 0, 0, 0.028, false),
    partMesh(projRingGeo, metalMat, 0.07, 0.01, 0.048, false),
    partMesh(projRingGeo, metalMat, -0.06, -0.01, 0.048, false)
  );
  frontGroup.add(hlGroupL, hlGroupR);

  // Nắp capo: Stock / Turbo Scoop / Exposed V8 Blower
  const hoodMountGroup = new THREE.Group();
  const hoodStockGroup = new THREE.Group();
  const hoodStripe = partMesh(new THREE.BoxGeometry(0.7, 0.028, 0.92), secondaryMat, 0, 0, 0);
  const stockVent = partMesh(new THREE.BoxGeometry(0.42, 0.03, 0.24), trimMat, 0, 0.015, -0.1);
  hoodStockGroup.add(hoodStripe, stockVent);
  hoodMountGroup.add(hoodStockGroup);

  const hoodTurboScoopGroup = new THREE.Group();
  const turboStripe = partMesh(new THREE.BoxGeometry(0.72, 0.028, 0.92), secondaryMat, 0, 0, 0);
  const scoopBase = partMesh(new THREE.BoxGeometry(0.64, 0.11, 0.56), secondaryMat, 0, 0.06, 0);
  const scoopHoodLip = partMesh(new THREE.BoxGeometry(0.6, 0.045, 0.18), paintMat, 0, 0.115, 0.16);
  const scoopMouth = partMesh(new THREE.BoxGeometry(0.54, 0.065, 0.05), wheelWellMat, 0, 0.065, 0.28, false);
  const scoopSplitter = partMesh(new THREE.BoxGeometry(0.04, 0.065, 0.06), metalMat, 0, 0.065, 0.27, false);
  hoodTurboScoopGroup.add(turboStripe, scoopBase, scoopHoodLip, scoopMouth, scoopSplitter);
  [-0.48, 0.48].forEach((vx) => {
    const sideLouvre = partMesh(new THREE.BoxGeometry(0.18, 0.024, 0.34), trimMat, vx, -0.01, 0.04);
    const hoodPin = partMesh(new THREE.CylinderGeometry(0.024, 0.024, 0.02, 8), metalMat, vx * 1.05, -0.01, 0.44);
    hoodTurboScoopGroup.add(sideLouvre, hoodPin);
  });
  hoodMountGroup.add(hoodTurboScoopGroup);

  const hoodExposedEngineGroup = new THREE.Group();
  const engineBayPlate = partMesh(new THREE.BoxGeometry(0.76, 0.035, 0.68), wheelWellMat, 0, 0, 0.02, false);
  const engineBlock = partMesh(new THREE.BoxGeometry(0.54, 0.16, 0.52), metalMat, 0, 0.07, 0.02);
  const valveCoverMat = new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.35, metalness: 0.4 });
  const valveCoverL = partMesh(new THREE.BoxGeometry(0.14, 0.08, 0.48), valveCoverMat, -0.24, 0.11, 0.02);
  valveCoverL.rotation.z = 0.22;
  const valveCoverR = partMesh(new THREE.BoxGeometry(0.14, 0.08, 0.48), valveCoverMat, 0.24, 0.11, 0.02);
  valveCoverR.rotation.z = -0.22;
  const blowerBody = partMesh(new THREE.BoxGeometry(0.32, 0.13, 0.44), metalMat, 0, 0.19, 0.02);
  const blowerScoopHat = partMesh(new THREE.BoxGeometry(0.34, 0.1, 0.34), metalMat, 0, 0.29, 0.04);
  const butterflyGeo = new THREE.CylinderGeometry(0.038, 0.038, 0.04, 10);
  butterflyGeo.rotateX(Math.PI / 2);
  [-0.09, 0, 0.09].forEach((bx) => {
    hoodExposedEngineGroup.add(partMesh(butterflyGeo, valveCoverMat, bx, 0.28, 0.21, false));
  });
  const pulleyGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.04, 12);
  pulleyGeo.rotateX(Math.PI / 2);
  hoodExposedEngineGroup.add(
    engineBayPlate,
    engineBlock,
    valveCoverL,
    valveCoverR,
    blowerBody,
    blowerScoopHat,
    partMesh(pulleyGeo, trimMat, 0, 0.16, 0.28)
  );
  hoodMountGroup.add(hoodExposedEngineGroup);
  frontGroup.add(hoodMountGroup);

  // Cản trước & bộ bodykit mũi xe (neo theo vị trí cản trước động)
  const frontAccessoryGroup = new THREE.Group();
  const frontBumperStockGroup = new THREE.Group();
  frontBumperStockGroup.add(partMesh(new THREE.BoxGeometry(1.76, 0.055, 0.26), trimMat, 0, 0.385, 0.02));
  frontBumperStockGroup.add(partMesh(new THREE.BoxGeometry(1.42, 0.022, 0.06), secondaryMat, 0, 0.37, 0.15, false));
  [-0.78, 0.78].forEach((fx) => {
    frontBumperStockGroup.add(partMesh(new THREE.BoxGeometry(0.08, 0.14, 0.16), wheelWellMat, fx, 0.46, 0.01, false));
  });
  frontAccessoryGroup.add(frontBumperStockGroup);

  const frontBumperSplitterGroup = new THREE.Group();
  const splitterBlade = partMesh(new THREE.BoxGeometry(1.98, 0.045, 0.36), trimMat, 0, 0.36, 0.09);
  const splitterAccent = partMesh(new THREE.BoxGeometry(1.9, 0.02, 0.05), secondaryMat, 0, 0.365, 0.27);
  frontBumperSplitterGroup.add(splitterBlade, splitterAccent);
  const rodGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.22, 8);
  [-0.4, 0.4].forEach((rx) => {
    const rod = partMesh(rodGeo, metalMat, rx, 0.45, 0.14, false);
    rod.rotation.x = -0.35;
    frontBumperSplitterGroup.add(rod);
  });
  [-1, 1].forEach((side) => {
    frontBumperSplitterGroup.add(partMesh(new THREE.BoxGeometry(0.04, 0.14, 0.26), trimMat, side * 0.97, 0.42, 0.08));
    const canardLower = partMesh(new THREE.BoxGeometry(0.22, 0.024, 0.15), trimMat, side * 0.91, 0.49, 0.0);
    canardLower.rotation.set(0.18, side * 0.28, side * -0.22);
    const canardUpper = partMesh(new THREE.BoxGeometry(0.18, 0.024, 0.13), secondaryMat, side * 0.9, 0.59, -0.03);
    canardUpper.rotation.set(0.18, side * 0.28, side * -0.22);
    frontBumperSplitterGroup.add(canardLower, canardUpper);
  });
  frontAccessoryGroup.add(frontBumperSplitterGroup);

  const frontBumperRallyGroup = new THREE.Group();
  const bullBarMat = new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.5, metalness: 0.45 });
  const barUpper = partMesh(new THREE.BoxGeometry(1.24, 0.055, 0.06), bullBarMat, 0, 0.68, 0.11);
  const barLower = partMesh(new THREE.BoxGeometry(1.62, 0.06, 0.065), bullBarMat, 0, 0.45, 0.12);
  const skidPlate = partMesh(new THREE.BoxGeometry(1.32, 0.042, 0.32), metalMat, 0, 0.37, 0.03);
  skidPlate.rotation.x = -0.24;
  frontBumperRallyGroup.add(barUpper, barLower, skidPlate);
  [-0.54, 0.54].forEach((bx) => {
    const upright = partMesh(new THREE.BoxGeometry(0.055, 0.28, 0.055), bullBarMat, bx, 0.56, 0.11);
    const wrapWing = partMesh(new THREE.BoxGeometry(0.26, 0.052, 0.055), bullBarMat, bx + Math.sign(bx) * 0.13, 0.47, 0.07);
    wrapWing.rotation.y = Math.sign(bx) * -0.35;
    frontBumperRallyGroup.add(upright, wrapWing);
  });
  frontAccessoryGroup.add(frontBumperRallyGroup);

  // Dàn 4 đèn pha sương mù Rally
  const fogLightGroup = new THREE.Group();
  fogLightGroup.visible = false;
  fogLightGroup.add(partMesh(new THREE.BoxGeometry(1.1, 0.045, 0.1), trimMat, 0, 0.69, 0.0));
  const fogHousingGeo = new THREE.CylinderGeometry(0.095, 0.105, 0.095, 14);
  fogHousingGeo.rotateX(Math.PI / 2);
  const fogLensGeo = new THREE.CylinderGeometry(0.078, 0.078, 0.02, 14);
  fogLensGeo.rotateX(Math.PI / 2);
  const fogLensMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff3b0,
    emissiveIntensity: 1.6,
    roughness: 0.14,
  });
  [-0.42, -0.14, 0.14, 0.42].forEach((fx) => {
    fogLightGroup.add(partMesh(fogHousingGeo, trimMat, fx, 0.77, 0.02));
    fogLightGroup.add(partMesh(fogLensGeo, fogLensMat, fx, 0.77, 0.07, false));
  });
  const fogSpotLight = new THREE.SpotLight(0xfff6d6, 5.2, 65, Math.PI / 4.8, 0.45, 1.2);
  fogSpotLight.castShadow = false;
  fogSpotLight.position.set(0, 0.84, 0.12);
  fogSpotLight.target.position.set(0, -0.6, 26);
  fogSpotLight.visible = false;
  if (isLocalCar) {
    fogLightGroup.add(fogSpotLight, fogSpotLight.target);
  }
  frontAccessoryGroup.add(fogLightGroup);
  frontGroup.add(frontAccessoryGroup);

  // Chùm tia đèn pha Volumetric
  const headlightBeamsGroup = new THREE.Group();
  headlightBeamsGroup.visible = false;
  const beamTex = createHeadlightBeamTexture();
  const beamLength = 9.0;
  const beamGeo = new THREE.CylinderGeometry(0.13, 1.38, beamLength, 16, 1, true);
  beamGeo.rotateX(-Math.PI / 2);
  beamGeo.translate(0, 0, beamLength * 0.5);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff6d6,
    alphaMap: beamTex,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  const headlightBeamL = new THREE.Mesh(beamGeo, beamMat);
  headlightBeamL.position.set(-0.6, 0.74, 1.98);
  headlightBeamL.rotation.set(0.055, -0.025, 0);
  headlightBeamL.castShadow = false;
  const headlightBeamR = new THREE.Mesh(beamGeo, beamMat);
  headlightBeamR.position.set(0.6, 0.74, 1.98);
  headlightBeamR.rotation.set(0.055, 0.025, 0);
  headlightBeamR.castShadow = false;
  headlightBeamsGroup.add(headlightBeamL, headlightBeamR);
  chassis.add(headlightBeamsGroup);

  const headSpotLight = new THREE.SpotLight(0xfff6d6, 5.5, 68, Math.PI / 5, 0.45, 1.2);
  headSpotLight.castShadow = false;
  headSpotLight.position.set(0, 0.9, 2.08);
  const headSpotTarget = new THREE.Object3D();
  headSpotTarget.position.set(0, -0.8, 30);
  headSpotLight.target = headSpotTarget;

  const headFillLight = new THREE.PointLight(0xfff6d6, 0.8, 16, 1.2);
  headFillLight.castShadow = false;
  headFillLight.position.set(0, 0.84, 2.9);

  const brakePointLight = new THREE.PointLight(0xff1111, 0.2, 7.0, 1.8);
  brakePointLight.castShadow = false;
  brakePointLight.position.set(0, 0.74, -2.35);

  if (isLocalCar) {
    chassis.add(headSpotLight, headSpotTarget, headFillLight, brakePointLight);
  } else {
    headSpotLight.visible = false;
    headFillLight.visible = false;
    brakePointLight.visible = false;
  }

  chassis.add(frontGroup);

  // ============================================================================
  // 3. ĐUÔI XE & VÒM BÁNH XE BO TRÒN (Sculpted Rear Tail + 4 Curved Fenders)
  // ============================================================================
  const REAR_U = 11;
  const REAR_V = 15;
  const rearShellGeo = createParametricSurfaceGeometry(REAR_U, REAR_V);
  rearGroup.add(partMesh(rearShellGeo, paintMat));

  const rearSideFenderShape = new THREE.Shape();
  rearSideFenderShape.moveTo(-2.0, 0.44);
  rearSideFenderShape.lineTo(-1.76, 0.42);
  for (let i = 0; i <= 14; i++) {
    const ang = THREE.MathUtils.lerp(Math.PI, 0, i / 14);
    rearSideFenderShape.lineTo(-1.3 + Math.cos(ang) * 0.46, 0.42 + Math.sin(ang) * 0.46);
  }
  rearSideFenderShape.lineTo(-0.82, 0.42);
  rearSideFenderShape.lineTo(-0.82, 1.06);
  rearSideFenderShape.quadraticCurveTo(-1.45, 1.11, -2.02, 0.88);
  rearSideFenderShape.closePath();

  const rearSideGeo = new THREE.ExtrudeGeometry(rearSideFenderShape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.024,
    bevelSegments: 2,
    curveSegments: 14,
  });
  rearSideGeo.translate(0, 0, -0.11);
  rearSideGeo.rotateY(-Math.PI / 2);
  rearSideGeo.computeVertexNormals();
  const rearSideBasePos = new Float32Array(
    (rearSideGeo.getAttribute('position') as THREE.BufferAttribute).array
  );
  const rearSideL = partMesh(rearSideGeo, paintMat, -0.8, 0, 0);
  const rearSideR = partMesh(rearSideGeo, paintMat, 0.8, 0, 0);
  rearGroup.add(rearSideL, rearSideR);

  // 4 Vòm bánh xe bo tròn (Fender Arches - luôn ôm khít bánh, loe rộng theo fenderFlare)
  const archSpec = createCurvedWheelArchGeometry(0.16, 0.56, 0.44);
  const wideArchSpec = createCurvedWheelArchGeometry(0.24, 0.58, 0.44);

  const archMeshes: Array<{ mesh: THREE.Mesh; basePos: Float32Array; side: number; front: boolean }> = [];
  const fenderFlareMeshes: THREE.Object3D[] = [];
  const wideFlareGroups: Array<{ group: THREE.Group; side: number; front: boolean }> = [];

  (
    [
      { side: -1, front: true },
      { side: 1, front: true },
      { side: -1, front: false },
      { side: 1, front: false },
    ] as const
  ).forEach(({ side, front }) => {
    const archGeo = archSpec.geometry.clone();
    const archMesh = partMesh(archGeo, paintMat, side * 0.9, 0, front ? 1.3 : -1.3);
    chassis.add(archMesh);
    archMeshes.push({ mesh: archMesh, basePos: archSpec.basePositions, side, front });

    const wideGroup = new THREE.Group();
    wideGroup.position.set(side * 0.96, 0, front ? 1.3 : -1.3);
    const wideMesh = partMesh(wideArchSpec.geometry, trimMat, 0, 0, 0);
    wideMesh.scale.set(1, 1.02, 1.04);
    wideGroup.add(wideMesh);
    const rivetGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.03, 6);
    rivetGeo.rotateZ(Math.PI / 2);
    [-0.44, -0.24, 0, 0.24, 0.44].forEach((rz) => {
      const ang = Math.acos(THREE.MathUtils.clamp(rz / 0.52, -0.95, 0.95));
      const ry = 0.42 + Math.sin(ang) * 0.51;
      wideGroup.add(partMesh(rivetGeo, metalMat, side * 0.11, ry, rz, false));
    });
    chassis.add(wideGroup);
    fenderFlareMeshes.push(wideGroup);
    wideFlareGroups.push({ group: wideGroup, side, front });
  });
  archSpec.geometry.dispose();

  // Cản sau, bộ khuếch tán (Diffuser) & cụm đèn hậu LED liền khối phong cách ZZZ
  const rearFasciaGroup = new THREE.Group();
  rearFasciaGroup.add(partMesh(new THREE.BoxGeometry(1.72, 0.25, 0.18), trimMat, 0, 0.5, 0));
  rearFasciaGroup.add(partMesh(new THREE.BoxGeometry(1.24, 0.15, 0.14), wheelWellMat, 0, 0.42, -0.05));
  [-0.44, -0.22, 0, 0.22, 0.44].forEach((fx) => {
    rearFasciaGroup.add(partMesh(new THREE.BoxGeometry(0.032, 0.15, 0.2), trimMat, fx, 0.41, -0.07));
  });
  rearFasciaGroup.add(partMesh(new THREE.BoxGeometry(1.28, 0.024, 0.05), secondaryMat, 0, 0.49, -0.1, false));
  const tailHousingL = partMesh(new THREE.BoxGeometry(0.48, 0.13, 0.06), wheelWellMat, -0.6, 0.87, 0.005, false);
  const tailHousingR = partMesh(new THREE.BoxGeometry(0.48, 0.13, 0.06), wheelWellMat, 0.6, 0.87, 0.005, false);
  const tailGeo = createWedgeHeadlightGeometry(0.46, 0.11, 0.07, 1);
  const tailL = partMesh(tailGeo, tailLightMat, -0.6, 0.87, 0.02);
  tailL.rotation.y = 0.14;
  const tailR = partMesh(createWedgeHeadlightGeometry(0.46, 0.11, 0.07, -1), tailLightMat, 0.6, 0.87, 0.02);
  tailR.rotation.y = -0.14;
  const lightBar = partMesh(new THREE.BoxGeometry(0.84, 0.045, 0.05), tailLightMat, 0, 0.87, 0.01);
  rearFasciaGroup.add(tailHousingL, tailHousingR, tailL, tailR, lightBar);
  rearGroup.add(rearFasciaGroup);

  chassis.add(rearGroup);

  // Kính hậu trong suốt & cột C biến thiên mượt theo roofSlope + rearLength
  const REAR_GLASS_U = 7;
  const REAR_GLASS_V = 9;
  const rearGlassGeo = createParametricSurfaceGeometry(REAR_GLASS_U, REAR_GLASS_V);
  const rearGlassMesh = partMesh(rearGlassGeo, rearGlassMat, 0, 0, 0, false);
  rearGlassMesh.renderOrder = 2;

  const cPillarGeoL = createParametricSurfaceGeometry(7, 3);
  const cPillarGeoR = createParametricSurfaceGeometry(7, 3);
  const cPillarL = partMesh(cPillarGeoL, secondaryMat);
  const cPillarR = partMesh(cPillarGeoR, secondaryMat);
  chassis.add(cPillarL, cPillarR, rearGlassMesh);

  // ============================================================================
  // 4. HỆ THỐNG 4 KIỂU ỐNG XẢ & TIA LỬA BÔ
  // ============================================================================
  const exhaustRootGroup = new THREE.Group();
  const titaniumTipMat = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    emissive: 0x312e81,
    emissiveIntensity: 0.45,
    metalness: 0.88,
    roughness: 0.18,
  });

  const exhaustStockGroup = new THREE.Group();
  const stockPipeGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.24, 12);
  stockPipeGeo.rotateX(Math.PI / 2);
  const stockBoreGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.04, 12);
  stockBoreGeo.rotateX(Math.PI / 2);
  exhaustStockGroup.add(partMesh(stockPipeGeo, metalMat, 0, 0, 0));
  exhaustStockGroup.add(partMesh(stockBoreGeo, wheelWellMat, 0, 0, -0.11, false));
  exhaustRootGroup.add(exhaustStockGroup);

  const exhaustDualTitanGroup = new THREE.Group();
  const titanBarrelGeo = new THREE.CylinderGeometry(0.088, 0.082, 0.22, 14);
  titanBarrelGeo.rotateX(Math.PI / 2);
  const titanCollarGeo = new THREE.CylinderGeometry(0.094, 0.088, 0.09, 14);
  titanCollarGeo.rotateX(Math.PI / 2);
  const titanBoreGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.04, 14);
  titanBoreGeo.rotateX(Math.PI / 2);
  [-0.48, 0.48].forEach((px) => {
    const unit = new THREE.Group();
    unit.position.set(px, 0, 0);
    unit.add(partMesh(titanBarrelGeo, metalMat, 0, 0, 0));
    unit.add(partMesh(titanCollarGeo, titaniumTipMat, 0, 0, -0.12));
    unit.add(partMesh(titanBoreGeo, wheelWellMat, 0, 0, -0.16, false));
    exhaustDualTitanGroup.add(unit);
  });
  exhaustRootGroup.add(exhaustDualTitanGroup);

  const exhaustJdmBlastGroup = new THREE.Group();
  const blastTubeGeo = new THREE.CylinderGeometry(0.06, 0.064, 0.56, 12);
  const blastTipGeo = new THREE.CylinderGeometry(0.065, 0.06, 0.14, 12);
  const blastBoreGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 12);
  [-0.42, 0.42].forEach((px) => {
    const holder = new THREE.Group();
    holder.position.set(px, 0, 0);
    const angled = new THREE.Group();
    angled.rotation.x = -Math.PI / 4;
    angled.add(partMesh(blastTubeGeo, metalMat, 0, 0.22, 0));
    angled.add(partMesh(blastTipGeo, titaniumTipMat, 0, 0.5, 0));
    angled.add(partMesh(blastBoreGeo, wheelWellMat, 0, 0.56, 0, false));
    holder.add(angled);
    exhaustJdmBlastGroup.add(holder);
  });
  exhaustRootGroup.add(exhaustJdmBlastGroup);

  const exhaustSideExitGroup = new THREE.Group();
  const sidePipeGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.24, 12);
  sidePipeGeo.rotateZ(Math.PI / 2);
  const sideBoreGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.04, 12);
  sideBoreGeo.rotateZ(Math.PI / 2);
  [-1, 1].forEach((side) => {
    const sidePod = new THREE.Group();
    sidePod.position.set(side * 0.94, 0, 0);
    const angledOut = new THREE.Group();
    angledOut.rotation.y = side * 0.48;
    [-0.065, 0.065].forEach((zOff) => {
      angledOut.add(partMesh(sidePipeGeo, metalMat, side * 0.07, 0, zOff));
      angledOut.add(partMesh(sidePipeGeo, titaniumTipMat, side * 0.1, 0, zOff));
      angledOut.add(partMesh(sideBoreGeo, wheelWellMat, side * 0.2, 0, zOff, false));
    });
    sidePod.add(angledOut);
    exhaustSideExitGroup.add(sidePod);
  });
  exhaustRootGroup.add(exhaustSideExitGroup);
  chassis.add(exhaustRootGroup);

  const exhaustFlameGroup = new THREE.Group();
  exhaustFlameGroup.visible = false;
  const outerFlameGeo = new THREE.ConeGeometry(0.09, 0.62, 8);
  outerFlameGeo.rotateX(Math.PI / 2);
  outerFlameGeo.translate(0, 0, 0.31);
  const innerFlameGeo = new THREE.ConeGeometry(0.048, 0.36, 7);
  innerFlameGeo.rotateX(Math.PI / 2);
  innerFlameGeo.translate(0, 0, 0.18);
  const glowSphereGeo = new THREE.IcosahedronGeometry(0.07, 1);

  const exhaustFlameUnits: ExhaustFlameUnit[] = [0, 1].map(() => {
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xff7b00,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0x93c5fd,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffe082,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const group = new THREE.Group();
    const outerCone = new THREE.Mesh(outerFlameGeo, outerMat);
    const innerCone = new THREE.Mesh(innerFlameGeo, innerMat);
    const glowMesh = new THREE.Mesh(glowSphereGeo, glowMat);
    outerCone.castShadow = false;
    innerCone.castShadow = false;
    glowMesh.castShadow = false;
    group.add(outerCone, innerCone, glowMesh);
    exhaustFlameGroup.add(group);
    return {
      group,
      outerCone,
      innerCone,
      glowMesh,
      outerMat,
      innerMat,
      glowMat,
    };
  });
  chassis.add(exhaustFlameGroup);

  // ============================================================================
  // 5. CÁNH GIÓ SAU AIRFOIL (Sculpted Wing + Adjustable Angle)
  // ============================================================================
  const rearWingGroup = new THREE.Group();
  const wingBladeGroup = new THREE.Group();
  const mainBlade = partMesh(createAirfoilWingGeometry(1.68), trimMat, 0, 0, 0);
  const bladeAccent = partMesh(new THREE.BoxGeometry(1.64, 0.018, 0.06), secondaryMat, 0, 0.022, -0.11);
  wingBladeGroup.add(mainBlade, bladeAccent);
  rearWingGroup.add(wingBladeGroup);

  const endPlateShape = new THREE.Shape();
  endPlateShape.moveTo(-0.18, -0.1);
  endPlateShape.lineTo(0.18, -0.06);
  endPlateShape.lineTo(0.2, 0.12);
  endPlateShape.lineTo(-0.14, 0.14);
  endPlateShape.closePath();
  const endPlateGeo = new THREE.ExtrudeGeometry(endPlateShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  endPlateGeo.translate(0, 0, -0.018);
  endPlateGeo.rotateY(Math.PI / 2);
  endPlateGeo.computeVertexNormals();

  const wingEndPlateL = partMesh(endPlateGeo, paintMat, -0.84, 0, 0);
  const wingEndPlateR = partMesh(endPlateGeo, paintMat, 0.84, 0, 0);
  rearWingGroup.add(wingEndPlateL, wingEndPlateR);

  const pylonGeo = new THREE.BoxGeometry(0.045, 1.0, 0.14);
  const wingPylonL = partMesh(pylonGeo, trimMat, -0.42, 0, 0);
  wingPylonL.rotation.x = 0.32;
  const wingPylonR = partMesh(pylonGeo, trimMat, 0.42, 0, 0);
  wingPylonR.rotation.x = 0.32;
  rearWingGroup.add(wingPylonL, wingPylonR);

  chassis.add(rearWingGroup);
  car.add(chassis);

  // ============================================================================
  // 6. BÁNH XE CHI TIẾT CAO (24-Segment Tire, Split 10-Spoke, Rotors & Calipers)
  // ============================================================================
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181c, metalness: 0.06, roughness: 0.82 });
  const rimWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, metalness: 0.72, roughness: 0.22 });
  const rimGoldMat = new THREE.MeshStandardMaterial({ color: 0xf5b922, metalness: 0.84, roughness: 0.2 });
  const rimDarkAlloyMat = new THREE.MeshStandardMaterial({
    color: 0x2b303a,
    metalness: 0.76,
    roughness: 0.3,
  });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xef4444, metalness: 0.45, roughness: 0.32 });

  const tireGeo = new THREE.CylinderGeometry(BASE_TIRE_RADIUS, BASE_TIRE_RADIUS, BASE_HALF_TIRE_W * 2, 24);
  tireGeo.rotateZ(Math.PI / 2);
  const tireShoulderGeo = new THREE.TorusGeometry(BASE_TIRE_RADIUS * 0.76, 0.042, 8, 24);
  tireShoulderGeo.rotateY(Math.PI / 2);

  const innerRimCylinderGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.35, 20);
  innerRimCylinderGeo.rotateZ(Math.PI / 2);
  const outerRimRingGeo = new THREE.TorusGeometry(0.242, 0.018, 8, 24);
  outerRimRingGeo.rotateY(Math.PI / 2);
  const rotorGeo = new THREE.CylinderGeometry(0.215, 0.215, 0.036, 20);
  rotorGeo.rotateZ(Math.PI / 2);
  const caliperGeo = new THREE.BoxGeometry(0.085, 0.13, 0.09);

  const sportSpokeGeo = new THREE.BoxGeometry(0.038, 0.225, 0.026);
  const sportHubGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.06, 14);
  sportHubGeo.rotateZ(Math.PI / 2);

  const turboDiscGeo = new THREE.CylinderGeometry(0.245, 0.23, 0.055, 22);
  turboDiscGeo.rotateZ(Math.PI / 2);
  const turboFinGeo = new THREE.BoxGeometry(0.06, 0.1, 0.024);
  const turboNutGeo = new THREE.CylinderGeometry(0.058, 0.058, 0.08, 6);
  turboNutGeo.rotateZ(Math.PI / 2);

  const deepOuterLipGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.13, 24, 1, true);
  deepOuterLipGeo.rotateZ(Math.PI / 2);
  const deepRingRimGeo = new THREE.TorusGeometry(0.245, 0.022, 8, 24);
  deepRingRimGeo.rotateY(Math.PI / 2);
  const deepInnerBackGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.16, 18);
  deepInnerBackGeo.rotateZ(Math.PI / 2);
  const deepSpokeGeo = new THREE.BoxGeometry(0.038, 0.2, 0.032);

  const wheels: WheelAssembly[] = [];
  (
    [
      [-1.02, 1.3],
      [1.02, 1.3],
      [-1.02, -1.3],
      [1.02, -1.3],
    ] as [number, number][]
  ).forEach(([wx, wz], i) => {
    const sideSign = wx > 0 ? 1 : -1;
    const pivot = new THREE.Group();
    pivot.position.set(wx, BASE_TIRE_RADIUS, wz);

    const camberGroup = new THREE.Group();
    pivot.add(camberGroup);

    const brakeGroup = new THREE.Group();
    brakeGroup.add(partMesh(rotorGeo, metalMat, sideSign * -0.02, 0, 0, false));
    brakeGroup.add(partMesh(caliperGeo, caliperMat, sideSign * -0.02, 0.13, -0.11, false));
    camberGroup.add(brakeGroup);

    const wheelGroup = new THREE.Group();
    wheelGroup.add(partMesh(tireGeo, tireMat));
    wheelGroup.add(partMesh(tireShoulderGeo, tireMat, sideSign * 0.145, 0, 0, false));

    // Kiểu 1: Mâm 10 chấu chữ Y thể thao
    const rimSportGroup = new THREE.Group();
    rimSportGroup.add(partMesh(innerRimCylinderGeo, rimDarkAlloyMat, 0, 0, 0, false));
    rimSportGroup.add(partMesh(outerRimRingGeo, rimWhiteMat, sideSign * 0.162, 0, 0, false));
    rimSportGroup.add(partMesh(sportHubGeo, rimGoldMat, sideSign * 0.155, 0, 0, false));
    for (let s = 0; s < 5; s++) {
      const baseAng = (s / 5) * Math.PI * 2;
      [-0.14, 0.14].forEach((split) => {
        const ang = baseAng + split;
        const spoke = partMesh(
          sportSpokeGeo,
          rimWhiteMat,
          sideSign * 0.156,
          Math.cos(ang) * 0.132,
          Math.sin(ang) * 0.132,
          false
        );
        spoke.rotation.x = -(baseAng + split * 1.4);
        rimSportGroup.add(spoke);
      });
    }
    wheelGroup.add(rimSportGroup);

    // Kiểu 2: Rally Turbofan
    const rimTurbofanGroup = new THREE.Group();
    rimTurbofanGroup.add(partMesh(innerRimCylinderGeo, rimDarkAlloyMat, 0, 0, 0, false));
    rimTurbofanGroup.add(partMesh(turboDiscGeo, rimWhiteMat, sideSign * 0.15, 0, 0, false));
    rimTurbofanGroup.add(partMesh(turboNutGeo, rimGoldMat, sideSign * 0.165, 0, 0, false));
    for (let f = 0; f < 10; f++) {
      const ang = (f / 10) * Math.PI * 2;
      const fin = partMesh(
        turboFinGeo,
        trimMat,
        sideSign * 0.162,
        Math.cos(ang) * 0.17,
        Math.sin(ang) * 0.17,
        false
      );
      fin.rotation.x = -ang + 0.38;
      rimTurbofanGroup.add(fin);
    }
    wheelGroup.add(rimTurbofanGroup);

    // Kiểu 3: Deep Dish
    const rimDeepDishGroup = new THREE.Group();
    rimDeepDishGroup.add(partMesh(deepInnerBackGeo, wheelWellMat, sideSign * -0.05, 0, 0, false));
    const dishMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.9,
      roughness: 0.14,
      side: THREE.DoubleSide,
    });
    rimDeepDishGroup.add(partMesh(deepOuterLipGeo, dishMat, sideSign * 0.115, 0, 0, false));
    rimDeepDishGroup.add(partMesh(deepRingRimGeo, dishMat, sideSign * 0.172, 0, 0, false));
    rimDeepDishGroup.add(partMesh(sportHubGeo, rimGoldMat, sideSign * 0.045, 0, 0, false));
    for (let s = 0; s < 6; s++) {
      const ang = (s / 6) * Math.PI * 2;
      const dSpoke = partMesh(
        deepSpokeGeo,
        rimGoldMat,
        sideSign * 0.04,
        Math.cos(ang) * 0.11,
        Math.sin(ang) * 0.11,
        false
      );
      dSpoke.rotation.x = -ang;
      rimDeepDishGroup.add(dSpoke);
    }
    wheelGroup.add(rimDeepDishGroup);

    camberGroup.add(wheelGroup);
    car.add(pivot);
    wheels.push({
      pivot,
      camberGroup,
      brakeGroup,
      wheel: wheelGroup,
      rimSportGroup,
      rimTurbofanGroup,
      rimDeepDishGroup,
      front: i < 2,
      sideSign,
    });
  });

  // ============================================================================
  // 7. HÀM MORPH HÌNH DÁNG THÂN XE THỜI GIAN THỰC (IN-PLACE VERTEX DEFORM)
  // ============================================================================
  const updateSculptedMorph = (cfg: CarTuningConfig, m: MorphMetrics): void => {
    const w = m.widthScale;
    const cowlZ = 0.82;
    const tipZ = m.frontTipZ;
    const yCowl = 0.945;
    const yNoseEdge = THREE.MathUtils.lerp(0.75, 0.52, cfg.noseSlope);

    // 7a. Nắp capo cong + mũi xe vát + cản trên (HOOD_U x HOOD_V)
    {
      const posAttr = frontShellGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < HOOD_U; i++) {
        const uNorm = i / (HOOD_U - 1);
        let zCoord: number;
        let yBase: number;
        let halfSpanX: number;
        let archAmp: number;

        if (uNorm <= 0.78) {
          // Bề mặt nắp capo từ chân kính (0) ra đầu mũi xe (0.78)
          const t = uNorm / 0.78;
          // Đường cong parabol mềm cho nắp capo
          const curveDrop = Math.pow(t, 1.38);
          zCoord = THREE.MathUtils.lerp(cowlZ, tipZ, t);
          yBase = THREE.MathUtils.lerp(yCowl, yNoseEdge, curveDrop);
          halfSpanX = THREE.MathUtils.lerp(0.79, 0.71, t * t) * w;
          archAmp = m.hoodArch * Math.sin(t * Math.PI * 0.9 + 0.15);
        } else {
          // Mặt vát đầu xe bọc xuống hốc lưới tản nhiệt
          const f = (uNorm - 0.78) / 0.22;
          zCoord = tipZ + Math.sin(f * Math.PI * 0.55) * 0.04 - f * f * 0.05;
          yBase = THREE.MathUtils.lerp(yNoseEdge, 0.42, f);
          halfSpanX = THREE.MathUtils.lerp(0.71, 0.67, f) * w;
          archAmp = m.hoodArch * 0.35 * (1 - f);
        }

        for (let j = 0; j < HOOD_V; j++) {
          // v từ +1 (phải) -> -1 (trái) để pháp tuyến hướng lên / ra trước
          const v = 1 - (j / (HOOD_V - 1)) * 2;
          const absV = Math.abs(v);
          const x = v * halfSpanX;
          const dome = Math.cos(absV * Math.PI * 0.5);
          const shoulderDrop = absV > 0.78 ? Math.pow((absV - 0.78) / 0.22, 1.6) * 0.06 : 0;
          const y = yBase + archAmp * dome - shoulderDrop;
          const z = zCoord + m.nosePointiness * dome * (uNorm > 0.25 ? Math.min(1, uNorm / 0.78) : 0);

          const idx = (i * HOOD_V + j) * 3;
          arr[idx] = x;
          arr[idx + 1] = y;
          arr[idx + 2] = z;
        }
      }
      posAttr.needsUpdate = true;
      frontShellGeo.computeVertexNormals();
    }

    // 7b. Hai má vè trước lượn quanh bánh trước
    {
      const posAttr = frontSideGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let k = 0; k < arr.length; k += 3) {
        const bx = frontSideBasePos[k];
        const by = frontSideBasePos[k + 1];
        const bz = frontSideBasePos[k + 2];
        const zLocal = bz - 0.82;
        const zScaled = 0.82 + zLocal * m.hoodScaleZ;
        const tNose = THREE.MathUtils.clamp((zScaled - 0.82) / Math.max(0.2, tipZ - 0.82), 0, 1);
        const yDropMax = tNose * (0.84 - yNoseEdge);
        arr[k] = bx * w;
        arr[k + 1] = by > 0.56 ? Math.max(0.54, by - yDropMax * (by - 0.5) * 1.45) : by;
        arr[k + 2] = zScaled;
      }
      posAttr.needsUpdate = true;
      frontSideGeo.computeVertexNormals();
      frontSideL.position.x = -0.78 * w;
      frontSideR.position.x = 0.78 * w;
      frontLinerMesh.position.z = m.frontAxleZ;
      frontLinerMesh.scale.set(w, 1, 1);
    }

    // Định vị lưới tản nhiệt, cản trước & đèn pha vuốt nhọn theo độ vát mũi xe
    grilleRecessGroup.position.set(0, -m.noseDrop * 0.25, tipZ - 1.98 + m.nosePointiness * 0.55);
    grilleRecessGroup.scale.set(w, Math.max(0.75, 1 - m.noseDrop * 0.65), 1);

    const headlightZ = 0.82 + 1.1 * m.hoodScaleZ + m.nosePointiness * 0.25;
    const headlightY = 0.7 - m.noseDrop * 0.42;
    hlGroupL.position.set(-0.56 * w, headlightY, headlightZ);
    hlGroupL.rotation.set(-0.18 - cfg.noseSlope * 0.2, -0.24, 0.06);
    hlGroupL.scale.set(w, 1, 1);

    hlGroupR.position.set(0.56 * w, headlightY, headlightZ);
    hlGroupR.rotation.set(-0.18 - cfg.noseSlope * 0.2, 0.24, -0.06);
    hlGroupR.scale.set(w, 1, 1);

    frontAccessoryGroup.position.set(0, 0, tipZ + m.nosePointiness * 0.45);
    frontAccessoryGroup.scale.set(w, 1, 1);
    fogLightGroup.position.y = -m.noseDrop * 0.35;

    const hoodCenterZ = 0.82 + 0.54 * m.hoodScaleZ;
    const hoodCenterY = THREE.MathUtils.lerp(yCowl, yNoseEdge, 0.44) + m.hoodArch * 0.92;
    const hoodPitch = Math.atan2(yCowl - yNoseEdge, Math.max(0.5, tipZ - cowlZ));
    hoodMountGroup.position.set(0, hoodCenterY, hoodCenterZ);
    hoodMountGroup.rotation.x = hoodPitch;
    hoodMountGroup.scale.set(w, 1, Math.min(1.22, m.hoodScaleZ));

    // 7c. Thân giữa rỗng khoang lái (2 cánh cửa điêu khắc + mép cửa + nội thất co giãn theo widthScale)
    {
      const updateDoorShell = (geo: THREE.BufferGeometry, side: number) => {
        const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        // t=0: bậu cửa ngoài dưới -> 0.25: gân hông ngoài -> 0.5: mép kính ngoài -> 0.7: mép kính trong -> 1.0: vách trong xuống sàn
        const profile: Array<[number, number]> = [
          [0.88, 0.41],
          [0.905, 0.72],
          [0.82, 1.045],
          [0.74, 1.045],
          [0.74, 0.74],
          [0.72, 0.44],
        ];
        for (let i = 0; i < DOOR_U; i++) {
          const u = i / (DOOR_U - 1);
          const z = THREE.MathUtils.lerp(0.84, -0.84, u);
          for (let j = 0; j < DOOR_V; j++) {
            // Đảm bảo thứ tự j giữ pháp tuyến hướng ra ngoài ở cả hai bên trái (-1) & phải (+1)
            const pIdx = side < 0 ? j : DOOR_V - 1 - j;
            const [pxBase, py] = profile[pIdx];
            let x = side * pxBase * w;
            if (pIdx === 1) {
              x += side * 0.026 * Math.sin(u * Math.PI);
            }
            const idx = (i * DOOR_V + j) * 3;
            arr[idx] = x;
            arr[idx + 1] = py;
            arr[idx + 2] = z;
          }
        }
        posAttr.needsUpdate = true;
        geo.computeVertexNormals();
      };
      updateDoorShell(leftDoorGeo, -1);
      updateDoorShell(rightDoorGeo, 1);

      sideSkirtL.position.x = -0.89 * w;
      sideSkirtR.position.x = 0.89 * w;
      skirtBladeL.position.x = -0.94 * w;
      skirtBladeR.position.x = 0.94 * w;
      undertrayMesh.scale.set(w, 1, 1);
      cabinFloorMesh.scale.set(w, 1, 1);
      rearBulkheadMesh.scale.set(w, 1, 1);
      frontFirewallMesh.scale.set(w, 1, 1);
      const interiorScaleX = Math.min(1.12, Math.max(0.9, w));
      dashGroup.scale.set(interiorScaleX, 1, 1);
      steeringMount.position.x = DRIVER_LOCAL_X * interiorScaleX;
      rollCageGroup.scale.set(w, 1, 1);
      seatsGroup.scale.set(Math.min(1.15, Math.max(0.88, w)), 1, 1);
    }

    // 7d. Đường cong mui xe, kính chắn gió, fastback & kính hậu (roofSlope + rearLength)
    const zWindBase = 0.78;
    const yWindBase = 0.965;
    const zRoofFront = 0.16;
    const yRoofFront = 1.51;
    const zRoofPeak = THREE.MathUtils.lerp(-0.36, -0.14, m.roofSlope);
    const yRoofPeak = THREE.MathUtils.lerp(1.515, 1.485, m.roofSlope);
    const zRoofRear = THREE.MathUtils.lerp(-0.96, -0.42, m.roofSlope);
    const yRoofRear = THREE.MathUtils.lerp(1.485, 1.43, m.roofSlope);
    const zDeckEnd = THREE.MathUtils.lerp(-1.38, -1.96, cfg.rearLength) - m.roofSlope * 0.12;
    const yDeckEnd = 1.08;

    const evalRoofline = (u: number): { z: number; y: number; halfW: number } => {
      // u = 0 -> đỉnh kính lái (0.16), u = 0.45 -> cuối nóc (zRoofRear), u = 1.0 -> mép đuôi cốp (zDeckEnd)
      if (u <= 0.45) {
        const t = u / 0.45;
        const omt = 1 - t;
        const z = omt * omt * zRoofFront + 2 * omt * t * zRoofPeak + t * t * zRoofRear;
        const y = omt * omt * yRoofFront + 2 * omt * t * yRoofPeak + t * t * yRoofRear;
        const halfW = THREE.MathUtils.lerp(0.66, 0.64, t) * w;
        return { z, y, halfW };
      } else {
        const t = (u - 0.45) / 0.55;
        const ctrlZ = THREE.MathUtils.lerp(zRoofRear, zDeckEnd, 0.52);
        const ctrlY = THREE.MathUtils.lerp(yRoofRear, yDeckEnd, 0.35 + m.roofSlope * 0.25);
        const omt = 1 - t;
        const z = omt * omt * zRoofRear + 2 * omt * t * ctrlZ + t * t * zDeckEnd;
        const y = omt * omt * yRoofRear + 2 * omt * t * ctrlY + t * t * yDeckEnd;
        const halfW = THREE.MathUtils.lerp(0.64, 0.72, t) * w;
        return { z, y, halfW };
      }
    };

    // Nóc mui xe (u từ 0 -> 0.45)
    {
      const posAttr = roofShellGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < ROOF_U; i++) {
        const u = (i / (ROOF_U - 1)) * 0.47;
        const pt = evalRoofline(u);
        for (let j = 0; j < ROOF_V; j++) {
          // v từ -1 (trái) -> +1 (phải)
          const v = (j / (ROOF_V - 1)) * 2 - 1;
          const x = v * pt.halfW;
          const crown = Math.cos(Math.abs(v) * Math.PI * 0.5) * 0.032;
          const idx = (i * ROOF_V + j) * 3;
          arr[idx] = x;
          arr[idx + 1] = pt.y + crown;
          arr[idx + 2] = pt.z;
        }
      }
      posAttr.needsUpdate = true;
      roofShellGeo.computeVertexNormals();
      roofScoop.position.set(0, yRoofPeak + 0.04, zRoofPeak + 0.06);
      roofScoop.scale.set(w, 1, 1);
    }

    // Kính chắn gió trước hơi cong & trụ A
    {
      const posAttr = frontGlassGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < WIN_U; i++) {
        const t = i / (WIN_U - 1);
        const z = THREE.MathUtils.lerp(zWindBase, zRoofFront, t);
        const y = THREE.MathUtils.lerp(yWindBase, yRoofFront, t);
        const halfW = THREE.MathUtils.lerp(0.73, 0.64, t) * w;
        for (let j = 0; j < WIN_V; j++) {
          const v = (j / (WIN_V - 1)) * 2 - 1;
          const bulge = Math.cos(Math.abs(v) * Math.PI * 0.5) * 0.035;
          const idx = (i * WIN_V + j) * 3;
          arr[idx] = v * halfW;
          arr[idx + 1] = y + bulge * 0.5;
          arr[idx + 2] = z + bulge;
        }
      }
      posAttr.needsUpdate = true;
      frontGlassGeo.computeVertexNormals();
      aPillarL.position.x = -0.685 * w;
      aPillarR.position.x = 0.685 * w;
      bPillarL.position.set(-0.69 * w, 1.26, THREE.MathUtils.lerp(-0.32, -0.2, m.roofSlope));
      bPillarR.position.set(0.69 * w, 1.26, THREE.MathUtils.lerp(-0.32, -0.2, m.roofSlope));
      mirrorL.position.x = -0.78 * w;
      mirrorR.position.x = 0.78 * w;
    }

    // Kính hông 2 bên
    {
      const updateSideWin = (geo: THREE.BufferGeometry, side: number) => {
        const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        for (let i = 0; i < SIDE_WIN_U; i++) {
          const t = i / (SIDE_WIN_U - 1);
          // chạy từ góc trước (z=0.72) đến chân cột C
          const zTop = THREE.MathUtils.lerp(0.16, zRoofRear, t);
          const uTop = THREE.MathUtils.lerp(0, 0.45, t);
          const ptTop = evalRoofline(uTop);
          const zBot = THREE.MathUtils.lerp(0.74, zRoofRear - 0.15, t);
          const yBot = 1.055;
          const xBot = side * 0.78 * w;
          const xTop = side * (ptTop.halfW + 0.01);

          for (let j = 0; j < SIDE_WIN_V; j++) {
            const idx = (i * SIDE_WIN_V + j) * 3;
            if (j === 0) {
              arr[idx] = side < 0 ? xBot : xTop;
              arr[idx + 1] = side < 0 ? yBot : ptTop.y;
              arr[idx + 2] = side < 0 ? zBot : zTop;
            } else {
              arr[idx] = side < 0 ? xTop : xBot;
              arr[idx + 1] = side < 0 ? ptTop.y : yBot;
              arr[idx + 2] = side < 0 ? zTop : zBot;
            }
          }
        }
        posAttr.needsUpdate = true;
        geo.computeVertexNormals();
      };
      updateSideWin(sideWinGeoL, -1);
      updateSideWin(sideWinGeoR, 1);
    }

    // Kính hậu & cột C uốn cong theo fastback (u từ 0.45 -> 1.0)
    {
      const posAttr = rearGlassGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < REAR_GLASS_U; i++) {
        const u = THREE.MathUtils.lerp(0.45, 0.99, i / (REAR_GLASS_U - 1));
        const pt = evalRoofline(u);
        const glassW = pt.halfW - 0.1 * w;
        for (let j = 0; j < REAR_GLASS_V; j++) {
          const v = (j / (REAR_GLASS_V - 1)) * 2 - 1;
          const crown = Math.cos(Math.abs(v) * Math.PI * 0.5) * 0.025;
          const idx = (i * REAR_GLASS_V + j) * 3;
          arr[idx] = v * glassW;
          arr[idx + 1] = pt.y + crown;
          arr[idx + 2] = pt.z;
        }
      }
      posAttr.needsUpdate = true;
      rearGlassGeo.computeVertexNormals();

      const updatePillar = (geo: THREE.BufferGeometry, side: number) => {
        const pAttr = geo.getAttribute('position') as THREE.BufferAttribute;
        const pArr = pAttr.array as Float32Array;
        for (let i = 0; i < 7; i++) {
          const u = THREE.MathUtils.lerp(0.43, 1.0, i / 6);
          const pt = evalRoofline(u);
          const xInner = side * (pt.halfW - 0.11 * w);
          const xMid = side * (pt.halfW - 0.04 * w);
          const xOuter = side * (pt.halfW + 0.02 * w);
          const xs = side < 0 ? [xOuter, xMid, xInner] : [xInner, xMid, xOuter];
          for (let j = 0; j < 3; j++) {
            const idx = (i * 3 + j) * 3;
            pArr[idx] = xs[j];
            pArr[idx + 1] = pt.y + (j === 1 ? 0.022 : 0.01);
            pArr[idx + 2] = pt.z;
          }
        }
        pAttr.needsUpdate = true;
        geo.computeVertexNormals();
      };
      updatePillar(cPillarGeoL, -1);
      updatePillar(cPillarGeoR, 1);
    }

    // 7e. Đuôi xe & vè sau lượn tròn + 4 hốc bánh xe loe rộng
    {
      const posAttr = rearShellGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const rearStartZ = -0.82;
      const deckLenEnd = m.rearTipZ;
      for (let i = 0; i < REAR_U; i++) {
        const uNorm = i / (REAR_U - 1);
        let zCoord: number;
        let yBase: number;
        let halfSpanX: number;

        if (uNorm <= 0.72) {
          const t = uNorm / 0.72;
          zCoord = THREE.MathUtils.lerp(rearStartZ, deckLenEnd, t);
          yBase = THREE.MathUtils.lerp(1.07, 1.09, t);
          halfSpanX = THREE.MathUtils.lerp(0.79, 0.72, t * t) * w;
        } else {
          const f = (uNorm - 0.72) / 0.28;
          zCoord = deckLenEnd - Math.sin(f * Math.PI * 0.5) * 0.04 + f * f * 0.05;
          yBase = THREE.MathUtils.lerp(1.09, 0.44, f);
          halfSpanX = THREE.MathUtils.lerp(0.72, 0.68, f) * w;
        }

        for (let j = 0; j < REAR_V; j++) {
          const v = (j / (REAR_V - 1)) * 2 - 1;
          const dome = Math.cos(Math.abs(v) * Math.PI * 0.5);
          const idx = (i * REAR_V + j) * 3;
          arr[idx] = v * halfSpanX;
          arr[idx + 1] = yBase + (uNorm <= 0.72 ? 0.028 * dome : 0);
          arr[idx + 2] = zCoord - 0.035 * dome;
        }
      }
      posAttr.needsUpdate = true;
      rearShellGeo.computeVertexNormals();

      // Má vè sau
      const rsAttr = rearSideGeo.getAttribute('position') as THREE.BufferAttribute;
      const rsArr = rsAttr.array as Float32Array;
      for (let k = 0; k < rsArr.length; k += 3) {
        const bx = rearSideBasePos[k];
        const by = rearSideBasePos[k + 1];
        const bz = rearSideBasePos[k + 2];
        rsArr[k] = bx * w;
        rsArr[k + 1] = by;
        rsArr[k + 2] = -0.82 + (bz + 0.82) * m.rearScaleZ;
      }
      rsAttr.needsUpdate = true;
      rearSideGeo.computeVertexNormals();
      rearSideL.position.x = -0.78 * w;
      rearSideR.position.x = 0.78 * w;
      rearLinerMesh.position.z = m.rearAxleZ;
      rearLinerMesh.scale.set(w, 1, 1);

      rearFasciaGroup.position.set(0, 0, deckLenEnd - 0.04);
      rearFasciaGroup.scale.set(w, 1, 1);
    }

    // 7f. Biến đổi 4 vòm bánh xe loe rộng (fenderFlare) & luôn giữ hình tròn chuẩn quanh trục bánh
    {
      const flareScaleZ = THREE.MathUtils.lerp(0.95, 1.15, cfg.wheelSize);
      const flareScaleY = THREE.MathUtils.lerp(0.95, 1.14, cfg.wheelSize);
      for (let i = 0; i < archMeshes.length; i++) {
        const item = archMeshes[i];
        const attr = item.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        const base = item.basePos;
        for (let k = 0; k < arr.length; k += 3) {
          const bx = base[k];
          const by = base[k + 1];
          // Phía ngoài vòm (bx * side > 0) loe ra mượt theo fenderFlare
          const outerFactor = THREE.MathUtils.clamp((bx * item.side + 0.08) / 0.16, 0, 1);
          const heightFactor = THREE.MathUtils.clamp((by - 0.42) / 0.56, 0, 1);
          arr[k] = bx + item.side * m.flareOut * outerFactor * (0.45 + 0.55 * heightFactor);
          arr[k + 1] = by;
          arr[k + 2] = base[k + 2];
        }
        attr.needsUpdate = true;
        item.mesh.geometry.computeVertexNormals();
        item.mesh.position.set(
          item.side * (0.86 * w),
          0,
          item.front ? m.frontAxleZ : m.rearAxleZ
        );
        item.mesh.scale.set(1, flareScaleY, flareScaleZ);
      }

      for (let i = 0; i < wideFlareGroups.length; i++) {
        const wg = wideFlareGroups[i];
        wg.group.position.set(
          wg.side * (0.91 * w + m.flareOut * 0.92),
          0,
          wg.front ? m.frontAxleZ : m.rearAxleZ
        );
        wg.group.scale.set(1, flareScaleY, flareScaleZ);
      }
    }
  };

  const setGraphicsQuality = (settings: GraphicsSettings): void => {
    const isLow = settings.preset === 'low';
    for (let i = 0; i < lowQualityHiddenObjects.length; i++) {
      lowQualityHiddenObjects[i].visible = !isLow;
    }
    paintMat.clearcoat = isLow ? 0.35 : 0.9;
    paintMat.envMapIntensity = isLow ? 0.35 : 1.0;
    secondaryMat.clearcoat = isLow ? 0.28 : 0.78;
    secondaryMat.envMapIntensity = isLow ? 0.35 : 1.0;
    glassMat.envMapIntensity = isLow ? 0.2 : 1.0;
    glassMat.clearcoat = isLow ? 0.2 : 0.9;
    rearGlassMat.envMapIntensity = isLow ? 0.2 : 1.0;
    rearGlassMat.clearcoat = isLow ? 0.2 : 0.85;
  };

  const meshParts: CarMeshParts = {
    car,
    chassis,
    midGroup,
    frontGroup,
    rearGroup,
    rearGlassMesh,
    cPillarL,
    cPillarR,
    wheels,
    steeringWheel,
    paintMat,
    secondaryMat,
    headLightMat,
    tailLightMat,
    fogLensMat,
    beamMat,
    isLocalCar,
    headSpotLight,
    headSpotTarget,
    headFillLight,
    brakePointLight,
    headlightBeamsGroup,
    headlightBeamL,
    headlightBeamR,
    rearWingGroup,
    wingBladeGroup,
    wingEndPlateL,
    wingEndPlateR,
    wingPylonL,
    wingPylonR,
    frontBumperStockGroup,
    frontBumperSplitterGroup,
    frontBumperRallyGroup,
    hoodStockGroup,
    hoodTurboScoopGroup,
    hoodExposedEngineGroup,
    fenderFlareMeshes,
    exhaustRootGroup,
    exhaustStockGroup,
    exhaustDualTitanGroup,
    exhaustJdmBlastGroup,
    exhaustSideExitGroup,
    exhaustFlameGroup,
    exhaustFlameUnits,
    exhaustTips: [
      { localPos: new THREE.Vector3(), localDir: new THREE.Vector3(0, 0, -1) },
      { localPos: new THREE.Vector3(), localDir: new THREE.Vector3(0, 0, -1) },
    ],
    activeTipCount: 1,
    backfireTimer: 0,
    backfireDuration: 0.22,
    backfireStrength: 1.0,
    fogLightGroup,
    fogSpotLight,
    baseChassisY: 0,
    wheelRadius: BASE_TIRE_RADIUS,
    frontAxleZ: 1.3,
    rearAxleZ: -1.3,
    trackHalfW: 1.02,
    bodyHalfW: 1.04,
    bodyHalfL: 2.04,
    updateSculptedMorph,
    setGraphicsQuality,
  };

  applyCarMorph(meshParts, initialConfig);
  return meshParts;
}
