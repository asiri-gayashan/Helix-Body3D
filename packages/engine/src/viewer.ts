import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { AssetManifest, BodySystemId, Chunk, Lod } from '@helix/content-schema';
import { planLoadOrder } from './load-plan.js';
import { createRenderer } from './renderer.js';
import type { Viewer, ViewerOptions } from './types.js';

interface StructureEntry {
  id: string;
  system: BodySystemId;
  lod: Lod;
  mesh: THREE.Mesh;
}

/** How many low-detail chunks download at the same time. */
const LOW_DETAIL_CONCURRENCY = 2;
const SELECT_COLOR = '#2f6fed';
const FADED_OPACITY = 0.12;
/** A pointer that moves further than this between down and up is a drag, not a tap. */
const TAP_TOLERANCE_PX = 6;

/**
 * Creates the 3D viewer on a canvas.
 *
 * Loading follows the 3-step plan (ADR 0003): the page shows a preview image first,
 * this viewer then loads low-detail chunks of the visible systems (usable model),
 * and finally loads detailed chunks in the background when the browser is idle.
 */
export async function createViewer(options: ViewerOptions): Promise<Viewer> {
  const { canvas } = options;
  const emit = options.onEvent ?? (() => undefined);
  const abort = new AbortController();

  // --- Renderer: WebGPU where supported, otherwise WebGL 2 (ADR 0002) ---
  const { renderer, backend } = await createRenderer(canvas, options.renderer ?? 'auto');
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  emit({ type: 'backend', backend });

  // --- Scene ---
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f3f4f6');
  scene.add(new THREE.HemisphereLight('#ffffff', '#b8b0a6', 2.2));
  const keyLight = new THREE.DirectionalLight('#ffffff', 2);
  keyLight.position.set(2, 4, 3);
  scene.add(keyLight);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 50);
  camera.position.set(0, 1, 3.4);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.95, 0);
  controls.enableDamping = true;
  controls.minDistance = 0.15;
  controls.maxDistance = 8;

  // --- Shared materials keep draw-call and memory cost low ---
  const systemMaterials = new Map<BodySystemId, THREE.MeshStandardMaterial>();
  const materialFor = (system: BodySystemId): THREE.MeshStandardMaterial => {
    let material = systemMaterials.get(system);
    if (!material) {
      material = new THREE.MeshStandardMaterial({
        color: options.systemColors[system] ?? '#cfcfcf',
        roughness: 0.7,
        metalness: 0,
      });
      systemMaterials.set(system, material);
    }
    return material;
  };
  const selectedMaterial = new THREE.MeshStandardMaterial({
    color: SELECT_COLOR,
    emissive: SELECT_COLOR,
    emissiveIntensity: 0.25,
    roughness: 0.5,
  });
  const fadedMaterial = new THREE.MeshStandardMaterial({
    color: '#9aa3ad',
    transparent: true,
    opacity: FADED_OPACITY,
    depthWrite: false,
  });

  const systemGroups = new Map<BodySystemId, THREE.Group>();
  const groupFor = (system: BodySystemId): THREE.Group => {
    let group = systemGroups.get(system);
    if (!group) {
      group = new THREE.Group();
      group.name = system;
      scene.add(group);
      systemGroups.set(system, group);
    }
    return group;
  };

  // --- View state ---
  const structures = new Map<string, StructureEntry>();
  const hidden = new Set<string>();
  const requested = new Set<string>();
  let visibleSystems: BodySystemId[] = [...options.visibleSystems];
  let isolated: string | null = null;
  let fadeFocus: string | null = null;
  let selected: string | null = null;
  /** Select/focus requests for structures whose chunk has not loaded yet. */
  let pendingSelect: string | null = null;
  let pendingFocus: string | null = null;
  let manifest: AssetManifest | null = null;
  let needsRender = true;
  let interactivePending = false;
  let interactiveSent = false;

  const isSystemVisible = (system: BodySystemId) => visibleSystems.includes(system);

  function applyState(entry: StructureEntry): void {
    const { mesh, id } = entry;
    mesh.visible = !hidden.has(id) && (isolated === null || isolated === id);
    if (id === selected) mesh.material = selectedMaterial;
    else if (fadeFocus !== null && fadeFocus !== id) mesh.material = fadedMaterial;
    else mesh.material = materialFor(entry.system);
    mesh.renderOrder = mesh.material === fadedMaterial ? 1 : 0;
  }

  function applyAll(): void {
    for (const entry of structures.values()) applyState(entry);
    for (const [system, group] of systemGroups) group.visible = isSystemVisible(system);
    needsRender = true;
  }

  function setSelected(id: string | null): void {
    if (id !== null && !structures.has(id)) {
      pendingSelect = id;
      return;
    }
    pendingSelect = null;
    selected = id;
    applyAll();
    emit({ type: 'select', structureId: selected });
  }

  function frame(id: string): void {
    const entry = structures.get(id);
    if (!entry) {
      pendingFocus = id;
      return;
    }
    pendingFocus = null;
    const box = new THREE.Box3().setFromObject(entry.mesh);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const direction = camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, Math.max(size * 3, 0.45));
    needsRender = true;
  }

  // --- Loading ---
  /** Chunk URLs are resolved against the manifest that actually loaded. */
  let manifestUrl = new URL(options.manifestUrl, window.location.href);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  async function loadChunk(chunk: Chunk): Promise<void> {
    const started = performance.now();
    const url = new URL(chunk.url, manifestUrl);
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok) throw new Error(`Could not load ${chunk.url} (HTTP ${response.status})`);
    const buffer = await response.arrayBuffer();
    const gltf = await loader.parseAsync(buffer, new URL('.', url).href);
    if (abort.signal.aborted) return;

    const meshes: THREE.Mesh[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh);
    });

    const group = groupFor(chunk.system);
    for (const mesh of meshes) {
      // GLTFLoader strips ':' from node names, so the exact ID travels in node extras.
      const id = (mesh.userData['structureId'] as string | undefined) ?? mesh.name;
      const previous = structures.get(id);
      disposeMaterial(mesh.material);
      if (!chunk.structures.includes(id) || (previous && previous.lod >= chunk.lod)) {
        mesh.geometry.dispose();
        continue;
      }
      mesh.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
      mesh.removeFromParent();
      mesh.userData['structureId'] = id;
      if (previous) {
        previous.mesh.removeFromParent();
        previous.mesh.geometry.dispose();
      }
      group.add(mesh);
      const entry: StructureEntry = { id, system: chunk.system, lod: chunk.lod, mesh };
      structures.set(id, entry);
      applyState(entry);
    }
    group.visible = isSystemVisible(chunk.system);
    needsRender = true;
    if (pendingSelect !== null && structures.has(pendingSelect)) setSelected(pendingSelect);
    if (pendingFocus !== null && structures.has(pendingFocus)) frame(pendingFocus);

    emit({
      type: 'chunk-loaded',
      chunkId: chunk.id,
      lod: chunk.lod,
      bytes: chunk.bytes,
      ms: Math.round(performance.now() - started),
    });
    if (!interactiveSent && chunk.lod === 0) {
      interactiveSent = true;
      interactivePending = true;
    }
  }

  function reportFailure(chunk: Chunk, error: unknown): void {
    if (abort.signal.aborted) return;
    const message = error instanceof Error ? error.message : String(error);
    emit({ type: 'error', message: `${chunk.id}: ${message}` });
  }

  const dataSaverOn = (): boolean =>
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData ===
    true;

  const nextPlan = (): Chunk[] =>
    manifest
      ? planLoadOrder(manifest, { visibleSystems, loaded: requested, saveData: dataSaverOn() })
      : [];

  let pumping = false;
  async function pump(): Promise<void> {
    if (pumping || !manifest) return;
    pumping = true;
    try {
      for (;;) {
        if (abort.signal.aborted) return;
        const plan = nextPlan();
        const first = plan[0];
        if (!first) break;
        if (first.lod === 0) {
          // Step 2: low-detail chunks, a few at a time, as fast as possible.
          const batch = plan.filter((c) => c.lod === 0).slice(0, LOW_DETAIL_CONCURRENCY);
          for (const c of batch) requested.add(c.id);
          await Promise.all(batch.map((c) => loadChunk(c).catch((e) => reportFailure(c, e))));
        } else {
          // Step 3: detailed chunks one at a time, only when the browser is idle.
          await whenIdle();
          const fresh = nextPlan()[0];
          if (!fresh || fresh.lod === 0) continue;
          requested.add(fresh.id);
          await loadChunk(fresh).catch((e) => reportFailure(fresh, e));
        }
      }
      emit({ type: 'idle' });
    } finally {
      pumping = false;
    }
  }

  async function fetchManifest(): Promise<AssetManifest> {
    let response = await fetch(manifestUrl, { signal: abort.signal });
    // Some hosts answer a missing file with the app's index.html, so check the type too.
    const missing =
      response.status === 404 ||
      (response.ok && !(response.headers.get('content-type') ?? '').includes('json'));
    if (missing && options.fallbackManifestUrl) {
      manifestUrl = new URL(options.fallbackManifestUrl, window.location.href);
      response = await fetch(manifestUrl, { signal: abort.signal });
    }
    if (!response.ok) {
      throw new Error(`Could not load the asset manifest (HTTP ${response.status})`);
    }
    const json = (await response.json()) as AssetManifest;
    // The asset pipeline validates the full schema at build time; keep the runtime check cheap.
    if (json.schemaVersion !== 1 || !Array.isArray(json.chunks)) {
      throw new Error('Unsupported asset manifest');
    }
    return json;
  }

  fetchManifest()
    .then((json) => {
      manifest = json;
      emit({
        type: 'manifest',
        url: manifestUrl.href,
        systems: [...new Set(json.chunks.map((chunk) => chunk.system))],
        sources: json.sources,
      });
      return pump();
    })
    .catch((error: unknown) => {
      if (abort.signal.aborted) return;
      emit({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    });

  // --- Tap to select ---
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  const onPointerDown = (event: PointerEvent) => {
    downX = event.clientX;
    downY = event.clientY;
  };
  const onPointerUp = (event: PointerEvent) => {
    if (Math.hypot(event.clientX - downX, event.clientY - downY) > TAP_TOLERANCE_PX) return;
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    const candidates: THREE.Mesh[] = [];
    for (const entry of structures.values()) {
      if (
        entry.mesh.visible &&
        entry.mesh.material !== fadedMaterial &&
        isSystemVisible(entry.system)
      ) {
        candidates.push(entry.mesh);
      }
    }
    const hit = raycaster.intersectObjects(candidates, false)[0];
    setSelected(hit ? (hit.object.userData['structureId'] as string) : null);
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);

  // --- Size and render loop (renders only when something changed) ---
  const resize = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    needsRender = true;
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  resize();

  renderer.setAnimationLoop(() => {
    const moved = controls.update();
    if (!moved && !needsRender) return;
    needsRender = false;
    renderer.render(scene, camera);
    if (interactivePending) {
      interactivePending = false;
      emit({ type: 'interactive', ms: Math.round(performance.now()) });
    }
  });

  return {
    setVisibleSystems(systems) {
      visibleSystems = [...systems];
      if (selected) {
        const entry = structures.get(selected);
        if (entry && !isSystemVisible(entry.system)) setSelected(null);
      }
      applyAll();
      void pump();
    },
    select(structureId) {
      setSelected(structureId);
    },
    focus(structureId) {
      frame(structureId);
    },
    hide(structureId) {
      hidden.add(structureId);
      if (isolated === structureId) isolated = null;
      if (selected === structureId) setSelected(null);
      else applyAll();
    },
    isolate(structureId) {
      isolated = structureId;
      hidden.delete(structureId);
      applyAll();
    },
    fadeOthers(structureId) {
      fadeFocus = structureId;
      applyAll();
    },
    showAll() {
      hidden.clear();
      isolated = null;
      fadeFocus = null;
      applyAll();
    },
    dispose() {
      abort.abort();
      renderer.setAnimationLoop(null);
      resizeObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      for (const entry of structures.values()) entry.mesh.geometry.dispose();
      for (const material of systemMaterials.values()) material.dispose();
      selectedMaterial.dispose();
      fadedMaterial.dispose();
      renderer.dispose();
    },
  };
}

function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    if ('requestIdleCallback' in window) {
      window.requestIdleCallback(() => resolve(), { timeout: 2000 });
    } else {
      setTimeout(resolve, 200);
    }
  });
}

function disposeMaterial(material: THREE.Material | THREE.Material[]): void {
  for (const m of Array.isArray(material) ? material : [material]) m.dispose();
}
