import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Check,
  Eye,
  Flame,
  Gauge,
  Palette,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Wrench,
  X,
} from 'lucide-react';
import {
  CarTuningConfig,
  ExhaustType,
  FrontBumperType,
  HoodStyleType,
  RimStyleType,
} from '../../types/game.types';
import {
  applyCarMorph,
  applyHeadlightState,
  buildCarMesh,
  CarMeshParts,
  triggerCarBackfire,
  updateCarBackfire,
} from '../../engine/CarPhysics';
import { disposeObject3D } from '../../engine/disposeObject3D';
import { loadGraphicsSettings } from '../../services/storageService';

type GarageTab = 'appearance' | 'shape' | 'performance';
type CameraPresetKey =
  | 'overview'
  | 'rear_exhaust'
  | 'side_exhaust'
  | 'front_bumper'
  | 'hood'
  | 'wheels'
  | 'spoiler';

interface CameraPreset {
  localAzimuth: number;
  polar: number;
  distance: number;
  targetY: number;
}

const CAMERA_PRESETS: Record<CameraPresetKey, CameraPreset> = {
  overview: { localAzimuth: 0.74, polar: 1.35, distance: 6.25, targetY: 0.68 },
  rear_exhaust: { localAzimuth: Math.PI - 0.52, polar: 1.38, distance: 4.5, targetY: 0.52 },
  side_exhaust: { localAzimuth: Math.PI * 0.5 + 0.36, polar: 1.36, distance: 4.4, targetY: 0.46 },
  front_bumper: { localAzimuth: 0.46, polar: 1.35, distance: 4.65, targetY: 0.56 },
  hood: { localAzimuth: 0.55, polar: 1.05, distance: 4.5, targetY: 0.78 },
  wheels: { localAzimuth: Math.PI * 0.5 - 0.24, polar: 1.35, distance: 4.5, targetY: 0.55 },
  spoiler: { localAzimuth: Math.PI + 0.52, polar: 1.16, distance: 4.75, targetY: 0.86 },
};

const PRIMARY_SWATCHES = [
  { color: '#d62828', name: 'Đỏ Rally' },
  { color: '#1d4ed8', name: 'Xanh Cobalt' },
  { color: '#eab308', name: 'Vàng Đua' },
  { color: '#ea580c', name: 'Cam Đèo' },
  { color: '#10b981', name: 'Xanh Ngọc' },
  { color: '#e8e8e8', name: 'Trắng Sứ' },
  { color: '#22262e', name: 'Đen Nhám' },
];

const SECONDARY_SWATCHES = [
  { color: '#1e2228', name: 'Carbon Đen' },
  { color: '#f8fafc', name: 'Trắng Tuyết' },
  { color: '#f59e0b', name: 'Vàng Hổ Phách' },
  { color: '#ef4444', name: 'Đỏ Cháy' },
  { color: '#38bdf8', name: 'Xanh Băng' },
  { color: '#94a3b8', name: 'Xám Titan' },
];

const EXHAUST_OPTIONS: Array<{ value: ExhaustType; title: string; desc: string }> = [
  { value: 'stock', title: 'Đơn (Stock)', desc: '1 ống gọn gàng' },
  { value: 'dual_titanium', title: 'Titan Đôi', desc: '2 ống lớn đầu xanh tím' },
  { value: 'jdm_blast', title: 'JDM Vểnh 45°', desc: 'Ống dài vểnh sau đuôi' },
  { value: 'side_exit', title: 'Xả Hông Đôi', desc: 'Thò bên hông trước bánh sau' },
];

const FRONT_BUMPER_OPTIONS: Array<{ value: FrontBumperType; title: string; desc: string }> = [
  { value: 'stock', title: 'Nguyên bản', desc: 'Cản gọn tiêu chuẩn' },
  { value: 'splitter_canards', title: 'Splitter + Canards', desc: 'Lưỡi gầm & vây góc' },
  { value: 'rally_guard', title: 'Khung Rally', desc: 'Khung thép + 4 đèn' },
];

const HOOD_STYLE_OPTIONS: Array<{ value: HoodStyleType; title: string; desc: string }> = [
  { value: 'stock', title: 'Capo Phẳng', desc: 'Sọc thể thao' },
  { value: 'turbo_scoop', title: 'Hốc gió Turbo', desc: 'Hút gió nổi góc cạnh' },
  { value: 'exposed_engine', title: 'Lộ Động cơ V8', desc: 'Supercharger nhô cao' },
];

const RIM_STYLE_OPTIONS: Array<{ value: RimStyleType; title: string; desc: string }> = [
  { value: 'sport_5spoke', title: '5 Chấu Sao', desc: 'Hợp kim thể thao' },
  { value: 'rally_turbofan', title: 'Rally Turbofan', desc: 'Đĩa kín giải nhiệt' },
  { value: 'deep_dish', title: 'Mâm Vành Sâu', desc: 'Vành mạ bóng Deep Dish' },
];

interface ShapeSliderSpec {
  key:
    | 'noseSlope'
    | 'hoodLength'
    | 'roofSlope'
    | 'rearLength'
    | 'fenderFlare'
    | 'bodyWidth'
    | 'rideHeight'
    | 'wheelOffset'
    | 'wheelSize'
    | 'wheelCamber'
    | 'spoilerSize'
    | 'wingAngle';
  label: string;
  minLabel: string;
  maxLabel: string;
  cameraPreset: CameraPresetKey;
  formatValue: (val: number) => string;
}

const SHAPE_SLIDERS: ShapeSliderSpec[] = [
  {
    key: 'noseSlope',
    label: 'Độ vát & Độ cong mũi xe (Front Nose Slope)',
    minLabel: 'Mũi Rally cao (0)',
    maxLabel: 'Siêu xe vuốt thấp (1)',
    cameraPreset: 'hood',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'hoodLength',
    label: 'Độ dài mũi / nắp capo',
    minLabel: 'Ngắn gọn (0)',
    maxLabel: 'Mũi dài thể thao (1)',
    cameraPreset: 'hood',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'roofSlope',
    label: 'Độ dốc mui xe (Fastback Angle)',
    minLabel: 'Hatchback / Sedan (0)',
    maxLabel: 'Coupe vuốt đuôi (1)',
    cameraPreset: 'rear_exhaust',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'rearLength',
    label: 'Độ dài đuôi xe',
    minLabel: 'Đuôi ngắn gọn (0)',
    maxLabel: 'Đuôi dài Coupe (1)',
    cameraPreset: 'rear_exhaust',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'fenderFlare',
    label: 'Độ loe hốc bánh xe (Widebody Flare)',
    minLabel: 'Vòm ôm gọn (0)',
    maxLabel: 'Hốc bánh loe rộng (1)',
    cameraPreset: 'wheels',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'bodyWidth',
    label: 'Độ bè ngang thân xe',
    minLabel: 'Thân gọn (0)',
    maxLabel: 'Thân rộng (1)',
    cameraPreset: 'overview',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'rideHeight',
    label: 'Độ hạ gầm xe (Ride Height)',
    minLabel: 'Hạ sát đất (0)',
    maxLabel: 'Địa hình cao (1)',
    cameraPreset: 'wheels',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'wheelOffset',
    label: 'Độ mở trục bánh xe (Wheel Offset)',
    minLabel: 'Lùi vào trong (0)',
    maxLabel: 'Đẩy sát mép vè (1)',
    cameraPreset: 'front_bumper',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'wheelSize',
    label: 'Kích thước bánh xe',
    minLabel: 'Bánh nhỏ (0)',
    maxLabel: 'Bánh to hầm hố (1)',
    cameraPreset: 'wheels',
    formatValue: (v) => v.toFixed(2),
  },
  {
    key: 'wheelCamber',
    label: 'Góc nghiêng bánh xe (Wheel Camber)',
    minLabel: 'Thẳng đứng 0° (0)',
    maxLabel: 'Nghiêng chữ A 15° (1)',
    cameraPreset: 'front_bumper',
    formatValue: (v) => `${v.toFixed(2)} (${(v * 15).toFixed(1)}°)`,
  },
  {
    key: 'spoilerSize',
    label: 'Kích cỡ cánh gió sau (Rear Wing Scale)',
    minLabel: 'Ẩn cánh gió (0)',
    maxLabel: 'Cánh gió cỡ lớn (1)',
    cameraPreset: 'spoiler',
    formatValue: (v) => (v < 0.03 ? 'Ẩn (0.00)' : v.toFixed(2)),
  },
  {
    key: 'wingAngle',
    label: 'Độ vểnh cánh gió sau (Rear Wing Angle)',
    minLabel: 'Nằm ngang (0°)',
    maxLabel: 'Vểnh cao khí động học (24°)',
    cameraPreset: 'spoiler',
    formatValue: (v) => `${v.toFixed(2)} (${Math.round(v * 24)}°)`,
  },
];

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export interface GarageModalProps {
  isOpen: boolean;
  tuning: CarTuningConfig;
  onUpdateTuning: (partial: Partial<CarTuningConfig>) => void;
  onRandomizeTuning: () => void;
  onResetTuning: () => void;
  onClose: () => void;
}

export const GarageModal: React.FC<GarageModalProps> = ({
  isOpen,
  tuning,
  onUpdateTuning,
  onRandomizeTuning,
  onResetTuning,
  onClose,
}) => {
  const showroomMountRef = useRef<HTMLDivElement | null>(null);
  const meshPartsRef = useRef<CarMeshParts | null>(null);
  const tuningRef = useRef<CarTuningConfig>(tuning);
  const triggerRenderRef = useRef<(() => void) | null>(null);
  const focusCameraPresetRef = useRef<((preset: CameraPresetKey) => void) | null>(null);
  const [activeTab, setActiveTab] = useState<GarageTab>('appearance');

  tuningRef.current = tuning;

  useEffect(() => {
    if (!isOpen) return undefined;
    const mountEl = showroomMountRef.current;
    if (!mountEl) return undefined;

    const isSoftwareGl = detectSoftwareWebGL();
    const graphics = loadGraphicsSettings(isSoftwareGl);
    const width = Math.max(320, mountEl.clientWidth || 540);
    const height = Math.max(280, mountEl.clientHeight || 480);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x13100e);
    scene.fog = new THREE.Fog(0x13100e, 11, 24);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60);
    camera.position.set(4.15, 2.05, 4.55);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    const dpr =
      graphics.pixelRatio === 'native'
        ? Math.min(window.devicePixelRatio || 1, 2)
        : graphics.pixelRatio;
    renderer.setPixelRatio(dpr);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = graphics.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    mountEl.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.65;
    roomEnv.dispose();
    pmrem.dispose();

    const hemiLight = new THREE.HemisphereLight(0xf6ede4, 0x261c17, 0.65);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.55);
    keyLight.position.set(5.5, 8.2, 6.2);
    keyLight.castShadow = graphics.shadows;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    Object.assign(keyLight.shadow.camera, {
      left: -4.5,
      right: 4.5,
      top: 4.5,
      bottom: -4.5,
      near: 1,
      far: 24,
    });
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x90cdf4, 0.9);
    rimLight.position.set(-5.2, 4.4, -5.8);
    scene.add(rimLight);

    const floorGeo = new THREE.CircleGeometry(18, 48);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x161210,
      roughness: 0.88,
      metalness: 0.12,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = -0.145;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    // Bục xoay Showroom: mặt trên nằm chính xác tại y = 0 để 4 bánh xe chạm khít
    const turntableGroup = new THREE.Group();
    scene.add(turntableGroup);

    const plinthGeo = new THREE.CylinderGeometry(2.75, 2.95, 0.14, 48);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x241e1b,
      roughness: 0.45,
      metalness: 0.35,
      flatShading: true,
    });
    const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
    plinthMesh.position.y = -0.07;
    plinthMesh.receiveShadow = true;
    turntableGroup.add(plinthMesh);

    const ringGeo = new THREE.RingGeometry(2.6, 2.72, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffa726,
      transparent: true,
      opacity: 0.62,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.y = 0.002;
    turntableGroup.add(ringMesh);

    const innerPlateGeo = new THREE.RingGeometry(1.75, 1.79, 32);
    innerPlateGeo.rotateX(-Math.PI / 2);
    const innerPlateMat = new THREE.MeshBasicMaterial({
      color: 0x6b5b52,
      transparent: true,
      opacity: 0.45,
    });
    const innerPlateMesh = new THREE.Mesh(innerPlateGeo, innerPlateMat);
    innerPlateMesh.position.y = 0.0015;
    turntableGroup.add(innerPlateMesh);

    // Vạch hướng trước trên bục để thấy rõ bục xoay cùng xe
    const markerGeo = new THREE.BoxGeometry(0.18, 0.004, 0.36);
    const markerMat = new THREE.MeshBasicMaterial({ color: 0xffb74d });
    const markerFront = new THREE.Mesh(markerGeo, markerMat);
    markerFront.position.set(0, 0.002, 2.42);
    turntableGroup.add(markerFront);

    const carParts = buildCarMesh(tuningRef.current);
    applyCarMorph(carParts, tuningRef.current);
    applyHeadlightState(carParts, true, false, false, Boolean(tuningRef.current.fogLights));
    turntableGroup.add(carParts.car);
    meshPartsRef.current = carParts;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.68, 0);
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 3.1;
    controls.maxDistance = 8.4;
    controls.minPolarAngle = 0.24;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.update();

    const camOffset = new THREE.Vector3();
    const camSpherical = new THREE.Spherical();
    const camTransition = {
      active: false,
      localAzimuth: CAMERA_PRESETS.overview.localAzimuth,
      polar: CAMERA_PRESETS.overview.polar,
      distance: CAMERA_PRESETS.overview.distance,
      targetY: CAMERA_PRESETS.overview.targetY,
    };

    let isDragging = false;
    controls.addEventListener('start', () => {
      isDragging = true;
      camTransition.active = false;
    });
    controls.addEventListener('end', () => {
      isDragging = false;
    });

    focusCameraPresetRef.current = (presetKey: CameraPresetKey) => {
      const preset = CAMERA_PRESETS[presetKey] || CAMERA_PRESETS.overview;
      camTransition.localAzimuth = preset.localAzimuth;
      camTransition.polar = preset.polar;
      camTransition.distance = preset.distance;
      camTransition.targetY = preset.targetY;
      camTransition.active = true;
    };

    let disposed = false;
    let isPageHidden = typeof document !== 'undefined' ? document.hidden : false;
    let rafId = 0;
    let softwareTimerId = 0;
    let lastTime = performance.now();

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (softwareTimerId) {
        window.clearTimeout(softwareTimerId);
        softwareTimerId = 0;
      }
    };

    const renderFrame = () => {
      if (disposed || isPageHidden) return;
      renderer.render(scene, camera);
    };
    triggerRenderRef.current = renderFrame;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (!sync) {
        softwareTimerId = window.setTimeout(cb, 85);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed || isPageHidden) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          softwareTimerId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          softwareTimerId = window.setTimeout(cb, 85);
        }
      };
      softwareTimerId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed || isPageHidden) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (!isDragging && !camTransition.active) {
        turntableGroup.rotation.y += dt * 0.24;
      }

      if (camTransition.active) {
        const alpha = isSoftwareGl ? 0.36 : 1 - Math.exp(-dt * 7.2);
        camOffset.subVectors(camera.position, controls.target);
        camSpherical.setFromVector3(camOffset);

        const desiredWorldAzimuth = turntableGroup.rotation.y + camTransition.localAzimuth;
        const dTheta = Math.atan2(
          Math.sin(desiredWorldAzimuth - camSpherical.theta),
          Math.cos(desiredWorldAzimuth - camSpherical.theta)
        );
        const dPhi = camTransition.polar - camSpherical.phi;
        const dRadius = camTransition.distance - camSpherical.radius;
        const dTargetY = camTransition.targetY - controls.target.y;

        camSpherical.theta += dTheta * alpha;
        camSpherical.phi += dPhi * alpha;
        camSpherical.radius += dRadius * alpha;
        controls.target.y += dTargetY * alpha;

        camOffset.setFromSpherical(camSpherical);
        camera.position.copy(controls.target).add(camOffset);

        if (
          Math.abs(dTheta) < 0.012 &&
          Math.abs(dPhi) < 0.012 &&
          Math.abs(dRadius) < 0.02 &&
          Math.abs(dTargetY) < 0.01
        ) {
          camTransition.active = false;
        }
      }

      updateCarBackfire(carParts, dt);
      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onControlsChange = () => {
      if (isSoftwareGl && !disposed) {
        renderer.render(scene, camera);
      }
    };
    controls.addEventListener('change', onControlsChange);

    const handleResize = () => {
      if (disposed) return;
      const w = Math.max(260, mountEl.clientWidth || 540);
      const h = Math.max(240, mountEl.clientHeight || 480);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.render(scene, camera);
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(mountEl);
    window.addEventListener('resize', handleResize);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      stopLoop();
    };
    const handleContextRestored = () => {
      if (disposed || isPageHidden) return;
      lastTime = performance.now();
      tick();
    };
    const handleVisibilityChange = () => {
      if (disposed || typeof document === 'undefined') return;
      isPageHidden = document.hidden;
      if (isPageHidden) {
        stopLoop();
      } else {
        stopLoop();
        lastTime = performance.now();
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    if (!isPageHidden) {
      tick();
    }

    return () => {
      disposed = true;
      triggerRenderRef.current = null;
      focusCameraPresetRef.current = null;
      meshPartsRef.current = null;
      stopLoop();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      disposeObject3D(scene);
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mountEl) {
        mountEl.removeChild(renderer.domElement);
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !meshPartsRef.current) return;
    applyCarMorph(meshPartsRef.current, tuning);
    applyHeadlightState(meshPartsRef.current, true, false, false, Boolean(tuning.fogLights));
    triggerRenderRef.current?.();
  }, [isOpen, tuning]);

  if (!isOpen) return null;

  const primaryHex = (tuning.primaryColor || tuning.color || '#d62828').toLowerCase();
  const secondaryHex = (tuning.secondaryColor || '#1e2228').toLowerCase();

  const focusCamera = (preset: CameraPresetKey) => {
    focusCameraPresetRef.current?.(preset);
  };

  const handleSelectExhaust = (exhaustType: ExhaustType) => {
    onUpdateTuning({ exhaustType });
    focusCamera(exhaustType === 'side_exit' ? 'side_exhaust' : 'rear_exhaust');
    if (meshPartsRef.current) {
      triggerCarBackfire(meshPartsRef.current, 1.25);
      triggerRenderRef.current?.();
    }
  };

  const handleTriggerBackfirePreview = () => {
    focusCamera(tuning.exhaustType === 'side_exit' ? 'side_exhaust' : 'rear_exhaust');
    if (meshPartsRef.current) {
      triggerCarBackfire(meshPartsRef.current, 1.3);
      triggerRenderRef.current?.();
    }
  };

  const handleSelectFrontBumper = (frontBumper: FrontBumperType) => {
    onUpdateTuning({ frontBumper });
    focusCamera('front_bumper');
  };

  const handleSelectHoodStyle = (hoodStyle: HoodStyleType) => {
    onUpdateTuning({ hoodStyle });
    focusCamera('hood');
  };

  const handleSelectRimStyle = (rimStyle: RimStyleType) => {
    onUpdateTuning({ rimStyle });
    focusCamera('wheels');
  };

  const handleToggleFenderFlares = (fenderFlares: boolean) => {
    onUpdateTuning({ fenderFlares });
    focusCamera('wheels');
  };

  const handleToggleFogLights = (fogLights: boolean) => {
    onUpdateTuning({ fogLights });
    focusCamera('front_bumper');
  };

  return (
    <div
      className="garage-overlay"
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Phòng Garage Độ Xe 3D"
    >
      <div className="garage-showroom-panel">
        <div className="garage-header">
          <h2 className="garage-title-row">
            <Wrench size={18} />
            <span>PHÒNG GARAGE 3D</span>
          </h2>
          <button
            type="button"
            className="garage-close-btn"
            onClick={onClose}
            aria-label="Đóng Garage"
            title="Đóng (Tab / Esc)"
          >
            <X size={16} />
          </button>
        </div>

        <div className="garage-columns">
          {/* Cột trái: Khung Canvas 3D Showroom trực tiếp */}
          <div className="garage-showroom-stage">
            <div ref={showroomMountRef} className="garage-showroom-canvas-wrap" />
            <div className="garage-showroom-bar">
              <span className="garage-showroom-hint">
                Kéo chuột để xoay góc nhìn · Cuộn để thu phóng
              </span>
              <button
                type="button"
                className="garage-cam-reset-btn"
                onClick={() => focusCamera('overview')}
              >
                <Eye size={13} />
                <span>Đặt lại góc nhìn</span>
              </button>
            </div>
          </div>

          {/* Cột phải: Bảng điều khiển theo 3 tab Ngoại hình / Dáng xe / Vận hành */}
          <div className="garage-controls-col">
            <div className="garage-tabs" role="tablist" aria-label="Danh mục độ xe">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'appearance'}
                className={`garage-tab-btn ${activeTab === 'appearance' ? 'active' : ''}`}
                onClick={() => setActiveTab('appearance')}
              >
                <Palette size={13} />
                <span>Ngoại hình</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'shape'}
                className={`garage-tab-btn ${activeTab === 'shape' ? 'active' : ''}`}
                onClick={() => setActiveTab('shape')}
              >
                <SlidersHorizontal size={13} />
                <span>Dáng xe</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'performance'}
                className={`garage-tab-btn ${activeTab === 'performance' ? 'active' : ''}`}
                onClick={() => setActiveTab('performance')}
              >
                <Gauge size={13} />
                <span>Vận hành</span>
              </button>
            </div>

            <div className="garage-scroll">
              {activeTab === 'appearance' && (
                <div className="garage-section">
                  {/* Ống xả */}
                  <div className="kit-group">
                    <div className="kit-group-header">
                      <span className="kit-group-title">Ống xả (Exhaust)</span>
                      <button
                        type="button"
                        className="kit-fire-btn"
                        onClick={handleTriggerBackfirePreview}
                        title="Thử hiệu ứng lửa bô"
                      >
                        <Flame size={12} />
                        <span>Thử lửa bô</span>
                      </button>
                    </div>
                    <div className="kit-grid">
                      {EXHAUST_OPTIONS.map((opt) => {
                        const active = tuning.exhaustType === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            className={`kit-card ${active ? 'active' : ''}`}
                            onClick={() => handleSelectExhaust(opt.value)}
                          >
                            <span className="kit-card-title">{opt.title}</span>
                            <span className="kit-card-desc">{opt.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cản trước */}
                  <div className="kit-group">
                    <div className="kit-group-header">
                      <span className="kit-group-title">Cản trước (Front Bumper)</span>
                    </div>
                    <div className="kit-grid cols-3">
                      {FRONT_BUMPER_OPTIONS.map((opt) => {
                        const active = tuning.frontBumper === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            className={`kit-card ${active ? 'active' : ''}`}
                            onClick={() => handleSelectFrontBumper(opt.value)}
                          >
                            <span className="kit-card-title">{opt.title}</span>
                            <span className="kit-card-desc">{opt.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Nắp Capo */}
                  <div className="kit-group">
                    <div className="kit-group-header">
                      <span className="kit-group-title">Nắp Capo (Hood)</span>
                    </div>
                    <div className="kit-grid cols-3">
                      {HOOD_STYLE_OPTIONS.map((opt) => {
                        const active = tuning.hoodStyle === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            className={`kit-card ${active ? 'active' : ''}`}
                            onClick={() => handleSelectHoodStyle(opt.value)}
                          >
                            <span className="kit-card-title">{opt.title}</span>
                            <span className="kit-card-desc">{opt.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Mâm xe */}
                  <div className="kit-group">
                    <div className="kit-group-header">
                      <span className="kit-group-title">Mâm xe (Rims)</span>
                    </div>
                    <div className="kit-grid cols-3">
                      {RIM_STYLE_OPTIONS.map((opt) => {
                        const active = tuning.rimStyle === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            className={`kit-card ${active ? 'active' : ''}`}
                            onClick={() => handleSelectRimStyle(opt.value)}
                          >
                            <span className="kit-card-title">{opt.title}</span>
                            <span className="kit-card-desc">{opt.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Gạt Ốp vè Widebody & Đèn pha Rally */}
                  <label className="toggle-row">
                    <div>
                      <div className="toggle-title">Ốp vè Widebody</div>
                      <div className="toggle-desc">4 vòm cua bánh đen nhám + đinh tán</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={tuning.fenderFlares}
                      onChange={(e) => handleToggleFenderFlares(e.target.checked)}
                    />
                    <span className="toggle-switch" />
                  </label>

                  <label className="toggle-row">
                    <div>
                      <div className="toggle-title">Dàn đèn pha sương mù</div>
                      <div className="toggle-desc">4 đèn Rally cản trước + luồng sáng ban đêm</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={tuning.fogLights}
                      onChange={(e) => handleToggleFogLights(e.target.checked)}
                    />
                    <span className="toggle-switch" />
                  </label>

                  {/* Màu sơn xe */}
                  <div className="tune-item" style={{ marginTop: 10 }}>
                    <div className="tune-row" style={{ marginBottom: 8 }}>
                      <span>Màu sơn chính (Thân xe)</span>
                      <span className="tune-val tabular-nums">{primaryHex.toUpperCase()}</span>
                    </div>
                    <div className="color-picker-row">
                      <div className="color-swatches">
                        {PRIMARY_SWATCHES.map((opt) => {
                          const active = opt.color.toLowerCase() === primaryHex;
                          return (
                            <button
                              key={opt.color}
                              type="button"
                              className={`color-dot ${active ? 'active' : ''}`}
                              style={{ background: opt.color }}
                              title={opt.name}
                              aria-label={opt.name}
                              onClick={() => onUpdateTuning({ primaryColor: opt.color })}
                            />
                          );
                        })}
                      </div>
                      <label className="color-custom-pill" title="Chọn màu tùy chỉnh">
                        <input
                          type="color"
                          value={primaryHex}
                          onChange={(e) => onUpdateTuning({ primaryColor: e.target.value })}
                          aria-label="Chọn màu sơn chính tùy chỉnh"
                        />
                        <span>Tùy chọn</span>
                      </label>
                    </div>
                  </div>

                  <div className="tune-item">
                    <div className="tune-row" style={{ marginBottom: 8 }}>
                      <span>Màu phụ / Mui &amp; Cánh gió</span>
                      <span className="tune-val tabular-nums">{secondaryHex.toUpperCase()}</span>
                    </div>
                    <div className="color-picker-row">
                      <div className="color-swatches">
                        {SECONDARY_SWATCHES.map((opt) => {
                          const active = opt.color.toLowerCase() === secondaryHex;
                          return (
                            <button
                              key={opt.color}
                              type="button"
                              className={`color-dot ${active ? 'active' : ''}`}
                              style={{ background: opt.color }}
                              title={opt.name}
                              aria-label={opt.name}
                              onClick={() => onUpdateTuning({ secondaryColor: opt.color })}
                            />
                          );
                        })}
                      </div>
                      <label className="color-custom-pill" title="Chọn màu phụ tùy chỉnh">
                        <input
                          type="color"
                          value={secondaryHex}
                          onChange={(e) => onUpdateTuning({ secondaryColor: e.target.value })}
                          aria-label="Chọn màu phụ tùy chỉnh"
                        />
                        <span>Tùy chọn</span>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'shape' && (
                <div className="garage-section">
                  <div className="setting-label">Thiết kế dáng xe (Tỷ lệ 0.00 – 1.00)</div>

                  {SHAPE_SLIDERS.map((slider) => {
                    const val = tuning[slider.key];
                    return (
                      <div key={slider.key} className="tune-item">
                        <div className="tune-row">
                          <span>{slider.label}</span>
                          <span className="tune-val tabular-nums">{slider.formatValue(val)}</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={val}
                          onChange={(e) => {
                            onUpdateTuning({ [slider.key]: parseFloat(e.target.value) });
                            focusCamera(slider.cameraPreset);
                          }}
                        />
                        <div className="tune-sub">
                          <span>{slider.minLabel}</span>
                          <span>{slider.maxLabel}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {activeTab === 'performance' && (
                <div className="garage-section">
                  <div className="setting-label">Thông số vận hành &amp; Truyền động</div>

                  <div className="tune-item">
                    <div className="tune-row">
                      <span>Công suất động cơ</span>
                      <span className="tune-val tabular-nums">
                        {Math.round(tuning.enginePower * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={80}
                      max={160}
                      step={5}
                      value={Math.round(tuning.enginePower * 100)}
                      onChange={(e) =>
                        onUpdateTuning({ enginePower: parseFloat(e.target.value) / 100 })
                      }
                    />
                    <div className="tune-sub">
                      <span>80% (Êm)</span>
                      <span>160% (Bốc)</span>
                    </div>
                  </div>

                  <div className="tune-item">
                    <div className="tune-row">
                      <span>Độ bám lốp (Tire Grip)</span>
                      <span className="tune-val tabular-nums">
                        {Math.round(tuning.tireGrip * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={45}
                      max={145}
                      step={5}
                      value={Math.round(tuning.tireGrip * 100)}
                      onChange={(e) =>
                        onUpdateTuning({ tireGrip: parseFloat(e.target.value) / 100 })
                      }
                    />
                    <div className="tune-sub">
                      <span>Lốp Drift (Trơn)</span>
                      <span>Lốp Đất (Bám)</span>
                    </div>
                  </div>

                  <div className="tune-item">
                    <div className="tune-row">
                      <span>Độ cứng phuộc (Suspension)</span>
                      <span className="tune-val tabular-nums">
                        {Math.round(tuning.suspensionStiffness * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={180}
                      step={5}
                      value={Math.round(tuning.suspensionStiffness * 100)}
                      onChange={(e) =>
                        onUpdateTuning({
                          suspensionStiffness: parseFloat(e.target.value) / 100,
                        })
                      }
                    />
                    <div className="tune-sub">
                      <span>Mềm (Nhún)</span>
                      <span>Cứng (Đầm)</span>
                    </div>
                  </div>

                  <div className="tune-item">
                    <div className="tune-row">
                      <span>Tỷ số truyền hộp số</span>
                      <span className="tune-val tabular-nums">{tuning.gearRatio.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={1.3}
                      step={0.05}
                      value={tuning.gearRatio}
                      onChange={(e) =>
                        onUpdateTuning({ gearRatio: parseFloat(e.target.value) })
                      }
                    />
                    <div className="tune-sub">
                      <span>Đề-pa bốc (Short)</span>
                      <span>Tốc độ hậu (Long)</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="garage-footer">
              <button
                type="button"
                className="garage-random-btn"
                onClick={() => {
                  onRandomizeTuning();
                  focusCamera('overview');
                }}
                title="Tạo nhanh một mẫu xe ngẫu nhiên"
              >
                <Shuffle size={14} />
                <span>Ngẫu nhiên (Random)</span>
              </button>
              <button
                type="button"
                className="garage-reset-btn"
                onClick={() => {
                  onResetTuning();
                  focusCamera('overview');
                }}
              >
                <RotateCcw size={14} />
                <span>Đặt lại mặc định</span>
              </button>
              <button type="button" className="garage-done-btn" onClick={onClose}>
                <Check size={14} />
                <span>Hoàn tất</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
