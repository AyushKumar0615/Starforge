import { Box3, Group, LoadingManager, Mesh, Vector3, type WebGLRenderer } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import basisScript from "three/examples/jsm/libs/basis/basis_transcoder.js?url";
import basisWasm from "three/examples/jsm/libs/basis/basis_transcoder.wasm?url";
import type { Habitat } from "../domain/types";

const BASE = import.meta.env.BASE_URL;
const BASIS_PATH = "orbital-basis/";
const MODEL_URL = `${BASE}assets/habitat/space-station-habitat-module-v1-lod0.glb`;

async function load(renderer: WebGLRenderer) {
  const manager = new LoadingManager().setURLModifier((url) => {
    if (url === `${BASIS_PATH}basis_transcoder.js`) return basisScript;
    if (url === `${BASIS_PATH}basis_transcoder.wasm`) return basisWasm;
    return url;
  });
  const textures = new KTX2Loader(manager).setTranscoderPath(BASIS_PATH).setWorkerLimit(1);
  try {
    textures.detectSupport(renderer);
    const gltf = await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(textures).loadAsync(MODEL_URL);
    const bounds = new Box3().setFromObject(gltf.scene, true);
    const size = bounds.getSize(new Vector3());
    if (size.toArray().some((extent) => !Number.isFinite(extent) || extent <= 0)) {
      throw new Error("The habitat exterior has invalid bounds.");
    }
    gltf.scene.traverse((object) => {
      if (object instanceof Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
    return { gltf, bounds };
  } finally {
    textures.dispose();
  }
}

export type HabitatExterior = Awaited<ReturnType<typeof load>>;
let cached: Promise<HabitatExterior | null> | undefined;

export function loadHabitatExterior(renderer: WebGLRenderer) {
  return cached ??= load(renderer).catch(() => null);
}

export function fitHabitatExterior({ gltf, bounds }: HabitatExterior, habitat: Habitat, moduleId: string) {
  // This asset is already Y-up. Align its longer horizontal axis with the module's longer axis.
  const size = bounds.getSize(new Vector3());
  const turn = (size.x >= size.z) !== (habitat.width >= habitat.length);
  const centre = bounds.getCenter(new Vector3());
  const shell = gltf.scene.clone(true);
  // The authored origin is offset. Centre the footprint and put the lowest vertex at floor level.
  shell.position.sub(new Vector3(centre.x, bounds.min.y, centre.z));
  const oriented = new Group();
  oriented.rotation.y = turn ? Math.PI / 2 : 0;
  oriented.add(shell);

  // Rotate first and then scale along the layout's axes. Clones share the cached geometry and materials.
  const exterior = new Group();
  exterior.name = `habitat-exterior:${moduleId}`;
  exterior.scale.set(habitat.width / (turn ? size.z : size.x), habitat.clearHeight / size.y, habitat.length / (turn ? size.x : size.z));
  exterior.add(oriented);
  exterior.visible = false;
  return exterior;
}
