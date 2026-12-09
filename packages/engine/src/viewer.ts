import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { AssetManifest, BodySystemId, Chunk, Lod } from '@helix/content-schema';
import {
  cloneView,
  easeOutCubic,
  interpolateView,
  planMove,
  panView,
  rotateView,
  zoomView,
  type CameraView,
} from './camera-moves.js';
import { planLoadOrder } from './load-plan.js';
import { takePrefetched } from './prefetch.js';
import { createRenderer } from './renderer.js';
import type { Viewer, ViewerOptions } from './types.js';

interface StructureEntry {
  id: string;
  system: BodySystemId;
  lod: Lod;
  mesh: THREE.Mesh;
}

/**
 * How many low-detail chunks download at the same time. High enough that the whole default view
 * downloads at once: in batches of 2 the connection sat idle for a round trip and a decode
 * between batches, which cost about 0.5 s on normal 4G (ADR 0007).
 */
const LOW_DETAIL_CONCURRENCY = 8;
const SELECT_COLOR = '#2f6fed';
const FADED_OPACITY = 0.12;
/** A pointer that moves further than this between down and up is a drag, not a tap. */
const TAP_TOLERANCE_PX = 6;
/** The view the app starts in, and the one "reset view" returns to. */
/** Slightly further back and lower than the body centre, so the feet clear the controls on phones. */
const START_VIEW: CameraView = { position: [0, 0.85, 4.1], target: [0, 0.8, 0] };
/** Length of a button or key move: short enough to feel instant, long enough to follow. */
const MOVE_MS = 180;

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
  // Started first but awaited last: the manifest and the low-detail chunks download and decode
  // while the renderer's code downloads (ADR 0007), instead of one after the other.
  const rendererReady = createRenderer(canvas, options.renderer ?? 'auto');
  // Errors are handled where it is awaited; avoid an unhandled-rejection warning before that.
  rendererReady.catch(() => undefined);

  // --- Scene ---
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f3f4f6');
  scene.add(new THREE.HemisphereLight('#ffffff', '#b8b0a6', 2.2));
  const keyLight = new THREE.DirectionalLight('#ffffff', 2);
  keyLight.position.set(2, 4, 3);
  scene.add(keyLight);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 50);
  camera.position.set(...START_VIEW.position);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(...START_VIEW.target);
  controls.enableDamping = true;
  controls.minDistance = 0.15;
  controls.maxDistance = 8;

  // --- Shared materials keep draw-call and memory cost low ---
  /** A system shown see-through (the skin), so what is inside stays visible. */
  const opacityOf = (system: BodySystemId): number => options.systemOpacity?.[system] ?? 1;
  const translucent = (system: BodySystemId): boolean => opacityOf(system) < 1;
  const systemMaterials = new Map<BodySystemId, THREE.MeshStandardMaterial>();
  const materialFor = (system: BodySystemId): THREE.MeshStandardMaterial => {
    let material = systemMaterials.get(system);
    if (!material) {
      material = new THREE.MeshStandardMaterial({
        color: options.systemColors[system] ?? '#cfcfcf',
        roughness: 0.7,
        metalness: 0,
        ...(translucent(system)
          ? { transparent: true, opacity: opacityOf(system), depthWrite: false }
          : {}),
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
  const loadedChunks = new Set<string>();
  let lod0CompleteSent = false;
  let lod0CompletePending = false;

  // --- Animated view moves (buttons and keys) ---
  interface MoveAnimation {
    from: CameraView;
    to: CameraView;
    startedAt: number;
  }
  let moveAnimation: MoveAnimation | null = null;
  const currentView = (): CameraView => ({
    position: [camera.position.x, camera.position.y, camera.position.z],
    target: [controls.target.x, controls.target.y, controls.target.z],
  });
  const applyView = (view: CameraView): void => {
    camera.position.set(...view.position);
    controls.target.set(...view.target);
    needsRender = true;
  };
  /** Cancels drag momentum (damping) and returns the view that is on screen. */
  function stopInertia(): CameraView {
    const onScreen = currentView();
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    applyView(onScreen);
    return onScreen;
  }
  const prefersReducedMotion = (): boolean =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /**
   * Builds the next view from where the move is heading (not from the half-way picture), so a
   * held key adds up smoothly; the animation then starts from what is on screen now.
   */
  function moveView(
    next: (base: CameraView) => CameraView,
    options: { capOrbit?: boolean } = {},
  ): void {
    // Stop drag momentum first: leftover damping would keep turning the camera during the move
    // and Reset would not land on the start view.
    const onScreen = stopInertia();

    if (prefersReducedMotion()) {
      moveAnimation = null;
      applyView(next(onScreen));
      return;
    }
    const plan = planMove(onScreen, moveAnimation ? moveAnimation.to : null, next, options);
    if (!plan) return;
    moveAnimation = { ...plan, startedAt: performance.now() };
    needsRender = true;
  }
  function stepMoveAnimation(now: number): void {
    if (!moveAnimation) return;
    const t = (now - moveAnimation.startedAt) / MOVE_MS;
    applyView(interpolateView(moveAnimation.from, moveAnimation.to, easeOutCubic(t)));
    if (t >= 1) moveAnimation = null;
  }
  // Dragging or scrolling takes over from any running animation.
  controls.addEventListener('start', () => {
    moveAnimation = null;
  });

  const isSystemVisible = (system: BodySystemId) => visibleSystems.includes(system);

  function applyState(entry: StructureEntry): void {
    const { mesh, id } = entry;
    mesh.visible = !hidden.has(id) && (isolated === null || isolated === id);
    if (id === selected) mesh.material = selectedMaterial;
    else if (fadeFocus !== null && fadeFocus !== id) mesh.material = fadedMaterial;
    else mesh.material = materialFor(entry.system);
    mesh.renderOrder = mesh.material === fadedMaterial || translucent(entry.system) ? 1 : 0;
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
    moveAnimation = null;
    stopInertia();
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
    const response = await (takePrefetched(url.href) ?? fetch(url, { signal: abort.signal }));
    if (!response.ok) throw new Error(`Could not load ${chunk.url} (HTTP ${response.status})`);
    const buffer = await response.arrayBuffer();
    const decodeStart = performance.now();
    const gltf = await loader.parseAsync(buffer, new URL('.', url).href);
    if (abort.signal.aborted) return;
    // Shows decode time next to the download in DevTools and in tests/perf/load-time.mjs.
    performance.measure(`decode ${chunk.id}`, { start: decodeStart });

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
    loadedChunks.add(chunk.id);
    if (!interactiveSent && chunk.lod === 0) {
      interactiveSent = true;
      interactivePending = true;
    }
    if (!lod0CompleteSent && manifest && chunk.lod === 0) {
      const lowDetail = manifest.chunks.filter((c) => c.lod === 0 && isSystemVisible(c.system));
      if (lowDetail.every((c) => loadedChunks.has(c.id))) {
        lod0CompleteSent = true;
        lod0CompletePending = true;
      }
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
  /**
   * Loads what the plan asks for. Low-detail chunks run as a pool: a free slot is refilled from
   * a fresh plan, so a system turned on mid-load starts without waiting for the others.
   * Detailed chunks load one at a time, only when nothing low-detail is pending.
   */
  async function pump(): Promise<void> {
    if (pumping || !manifest) return;
    pumping = true;
    const inFlight = new Set<Promise<void>>();
    try {
      for (;;) {
        if (abort.signal.aborted) return;
        const plan = nextPlan();
        const lowDetail = plan.filter((c) => c.lod === 0);
        if (lowDetail.length > 0 && inFlight.size < LOW_DETAIL_CONCURRENCY) {
          // Step 2: low-detail chunks, all at once (up to the pool size), as fast as possible.
          for (const c of lowDetail.slice(0, LOW_DETAIL_CONCURRENCY - inFlight.size)) {
            requested.add(c.id);
            const job: Promise<void> = loadChunk(c)
              .catch((e) => reportFailure(c, e))
              .finally(() => inFlight.delete(job));
            inFlight.add(job);
          }
          continue;
        }
        if (inFlight.size > 0) {
          await Promise.race(inFlight);
          continue;
        }
        const first = plan[0];
        if (!first) break;
        // Step 3: detailed chunks one at a time, only when the browser is idle.
        await whenIdle();
        const fresh = nextPlan()[0];
        if (!fresh || fresh.lod === 0) continue;
        requested.add(fresh.id);
        await loadChunk(fresh).catch((e) => reportFailure(fresh, e));
      }
      emit({ type: 'idle' });
    } finally {
      pumping = false;
    }
  }

  type ManifestAttempt =
    | { manifest: AssetManifest }
    | {
        error: string;
        /** The file is not there (or is not a manifest), so a fallback may be used. */ missing: boolean;
      };

  /**
   * Some hosts answer a missing file with HTTP 200 and the app's index.html, or serve JSON
   * as octet-stream, so "missing" is decided by whether the body parses as a manifest,
   * not by the status or content type.
   */
  async function tryManifest(url: URL): Promise<ManifestAttempt> {
    const response = await (takePrefetched(url.href) ?? fetch(url, { signal: abort.signal }));
    if (!response.ok) {
      void response.body?.cancel();
      return {
        error: `Could not load the asset manifest (HTTP ${response.status})`,
        missing: response.status === 404,
      };
    }
    let json: AssetManifest;
    try {
      json = (await response.json()) as AssetManifest;
    } catch {
      return { error: 'The asset manifest is not valid JSON', missing: true };
    }
    // The asset pipeline validates the full schema at build time; keep the runtime check cheap.
    if (json?.schemaVersion !== 1 || !Array.isArray(json.chunks)) {
      return { error: 'Unsupported asset manifest', missing: true };
    }
    return { manifest: json };
  }

  async function fetchManifest(): Promise<AssetManifest> {
    let attempt = await tryManifest(manifestUrl);
    if ('error' in attempt && attempt.missing && options.fallbackManifestUrl) {
      manifestUrl = new URL(options.fallbackManifestUrl, window.location.href);
      attempt = await tryManifest(manifestUrl);
    }
    if ('error' in attempt) throw new Error(attempt.error);
    return attempt.manifest;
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
      // Without a manifest there is nothing to show, so the app offers a retry.
      emit({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
        fatal: true,
      });
    });

  /** Frees what exists without a renderer: downloads, controls, decoded meshes, materials. */
  function releaseSceneResources(): void {
    abort.abort();
    controls.dispose();
    for (const entry of structures.values()) {
      entry.mesh.removeFromParent();
      entry.mesh.geometry.dispose();
    }
    structures.clear();
    for (const material of systemMaterials.values()) material.dispose();
    selectedMaterial.dispose();
    fadedMaterial.dispose();
  }

  let created: Awaited<typeof rendererReady>;
  try {
    created = await rendererReady;
  } catch (error) {
    // Chunks may already be decoded (they load while the renderer starts): free them.
    releaseSceneResources();
    throw error;
  }
  const { renderer, backend } = created;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  emit({ type: 'backend', backend });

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
    const seeThrough: THREE.Mesh[] = [];
    for (const entry of structures.values()) {
      if (
        entry.mesh.visible &&
        entry.mesh.material !== fadedMaterial &&
        isSystemVisible(entry.system)
      ) {
        (translucent(entry.system) ? seeThrough : candidates).push(entry.mesh);
      }
    }
    // A see-through skin must not hide what is inside it: it is picked only when nothing else is hit.
    const hit =
      raycaster.intersectObjects(candidates, false)[0] ??
      raycaster.intersectObjects(seeThrough, false)[0];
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
    stepMoveAnimation(performance.now());
    const moved = controls.update();
    if (!moved && !needsRender) return;
    needsRender = false;
    renderer.render(scene, camera);
    if (interactivePending) {
      interactivePending = false;
      emit({ type: 'interactive', ms: Math.round(performance.now()) });
    }
    if (lod0CompletePending) {
      lod0CompletePending = false;
      emit({ type: 'lod0-complete', ms: Math.round(performance.now()) });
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
    rotate(direction) {
      moveView(
        (base) =>
          rotateView(base, direction, {
            minPolarAngle: controls.minPolarAngle,
            maxPolarAngle: controls.maxPolarAngle,
          }),
        { capOrbit: true },
      );
    },
    pan(direction) {
      moveView((base) => panView(base, direction, { fovDeg: camera.fov }));
    },
    zoom(direction) {
      moveView((base) =>
        zoomView(base, direction, {
          minDistance: controls.minDistance,
          maxDistance: controls.maxDistance,
        }),
      );
    },
    resetView() {
      moveView(() => cloneView(START_VIEW));
    },
    getView() {
      return currentView();
    },
    dispose() {
      renderer.setAnimationLoop(null);
      resizeObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      releaseSceneResources();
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
