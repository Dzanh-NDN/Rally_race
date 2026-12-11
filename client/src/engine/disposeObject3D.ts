import * as THREE from 'three';

const TEXTURE_MAP_KEYS = [
  'map',
  'alphaMap',
  'aoMap',
  'bumpMap',
  'displacementMap',
  'emissiveMap',
  'envMap',
  'lightMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap',
  'specularMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'iridescenceMap',
  'iridescenceThicknessMap',
  'anisotropyMap',
  'transmissionMap',
  'thicknessMap',
] as const;

function disposeMaterialAndTextures(
  mat: THREE.Material,
  disposedMaterials: Set<THREE.Material>,
  disposedTextures: Set<THREE.Texture>
): void {
  if (disposedMaterials.has(mat)) return;
  disposedMaterials.add(mat);

  const record = mat as unknown as Record<string, unknown>;
  for (let i = 0; i < TEXTURE_MAP_KEYS.length; i++) {
    const tex = record[TEXTURE_MAP_KEYS[i]];
    if (tex && typeof (tex as THREE.Texture).dispose === 'function') {
      const texture = tex as THREE.Texture;
      if (!disposedTextures.has(texture)) {
        disposedTextures.add(texture);
        texture.dispose();
      }
    }
  }

  mat.dispose();
}

/**
 * Recursively disposes every geometry, material (single or array),
 * and texture attached to a Three.js Object3D subtree.
 */
export function disposeObject3D(
  root: THREE.Object3D | null | undefined,
  extraMaterials: THREE.Material[] = [],
  extraTextures: THREE.Texture[] = []
): void {
  if (!root) return;

  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const anyObj = obj as unknown as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
      userData?: {
        extraMaterials?: THREE.Material[];
        extraTextures?: THREE.Texture[];
        dispose?: () => void;
      };
      dispose?: () => void;
    };

    if (anyObj.geometry && typeof anyObj.geometry.dispose === 'function') {
      if (!disposedGeometries.has(anyObj.geometry)) {
        disposedGeometries.add(anyObj.geometry);
        anyObj.geometry.dispose();
      }
    }

    if (anyObj.material) {
      if (Array.isArray(anyObj.material)) {
        for (let i = 0; i < anyObj.material.length; i++) {
          const mat = anyObj.material[i];
          if (mat) disposeMaterialAndTextures(mat, disposedMaterials, disposedTextures);
        }
      } else {
        disposeMaterialAndTextures(anyObj.material, disposedMaterials, disposedTextures);
      }
    }

    if (anyObj.userData?.extraMaterials) {
      for (let i = 0; i < anyObj.userData.extraMaterials.length; i++) {
        const mat = anyObj.userData.extraMaterials[i];
        if (mat) disposeMaterialAndTextures(mat, disposedMaterials, disposedTextures);
      }
    }

    if (anyObj.userData?.extraTextures) {
      for (let i = 0; i < anyObj.userData.extraTextures.length; i++) {
        const tex = anyObj.userData.extraTextures[i];
        if (tex && !disposedTextures.has(tex)) {
          disposedTextures.add(tex);
          tex.dispose();
        }
      }
    }

    if (typeof anyObj.userData?.dispose === 'function') {
      anyObj.userData.dispose();
    }
  });

  for (let i = 0; i < extraMaterials.length; i++) {
    const mat = extraMaterials[i];
    if (mat) disposeMaterialAndTextures(mat, disposedMaterials, disposedTextures);
  }

  for (let i = 0; i < extraTextures.length; i++) {
    const tex = extraTextures[i];
    if (tex && !disposedTextures.has(tex)) {
      disposedTextures.add(tex);
      tex.dispose();
    }
  }
}
