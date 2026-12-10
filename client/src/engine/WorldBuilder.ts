import * as THREE from 'three';
import { MapId, normalizeMapId } from '../types/game.types';
import { buildCircuitWorld } from './maps/circuitMap';
import { buildDragWorld } from './maps/dragMap';
import { WorldInstance } from './maps/mapTypes';
import { buildMountainWorld } from './maps/mountainMap';
import { buildMulsanneWorld } from './maps/mulsanneMap';
import { buildNightCityWorld } from './maps/nightCityMap';

export * from './maps/mapTypes';

export interface CarLightingProfile {
  isNight: boolean;
  headlightEmissive: number;
  headSpotIntensity: number;
  headFillIntensity: number;
  fogSpotIntensity: number;
}

export function getCarLightingProfile(world?: WorldInstance | null): CarLightingProfile {
  const isNight = world?.mapId === 'night_city';
  if (isNight) {
    // Three.js (r155+) sử dụng đơn vị candela vật lý nên cần bù hệ số nhân trên nền 5.5 để rọi sáng rõ 55-70m mặt đường đêm
    return {
      isNight: true,
      headlightEmissive: 2.6,
      headSpotIntensity: 165,
      headFillIntensity: 3.2,
      fogSpotIntensity: 95,
    };
  }
  return {
    isNight: false,
    headlightEmissive: 1.05,
    headSpotIntensity: 14,
    headFillIntensity: 0.5,
    fogSpotIntensity: 18,
  };
}

export function createWorld(
  scene: THREE.Scene,
  mapId: MapId | string = 'mountain',
  previousWorld?: WorldInstance | null
): WorldInstance {
  if (previousWorld) {
    previousWorld.dispose();
  }

  const normalized = normalizeMapId(mapId);
  if (normalized === 'circuit') return buildCircuitWorld(scene);
  if (normalized === 'drag') return buildDragWorld(scene);
  if (normalized === 'mulsanne') return buildMulsanneWorld(scene);
  if (normalized === 'night_city') return buildNightCityWorld(scene);
  return buildMountainWorld(scene);
}