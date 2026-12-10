import * as THREE from 'three';
import { MapId, normalizeMapId } from '../types/game.types';
import { buildCircuitWorld } from './maps/circuitMap';
import { buildDragWorld } from './maps/dragMap';
import { WorldInstance } from './maps/mapTypes';
import { buildMountainWorld } from './maps/mountainMap';
import { buildMulsanneWorld } from './maps/mulsanneMap';
import { buildNightCityWorld } from './maps/nightCityMap';

export * from './maps/mapTypes';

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
