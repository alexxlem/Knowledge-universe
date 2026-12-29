import { memo, useEffect, useMemo, useRef } from 'react';
import type { DomainConfig, EdgeCategory, UniverseEdge, UniverseNode } from '../types/universe.ts';
import { UNCLASSIFIED_DOMAIN } from '../types/universe.ts';
import { GRAPH_THEMES, type GraphVisualSettings, type SpaceEnvironmentId } from '../lib/graphSettings.ts';
import {
  computeNodeTarget3D,
  generateShapeGeometry,
  samplePalette,
  type ShapeGeometry,
  type StructureParticle,
  type Vec3,
} from '../lib/morphShapes.ts';

interface OrbitGraph3DProps {
  nodes: UniverseNode[];
  edges: UniverseEdge[];
  domains: DomainConfig[];
  domainMap: Map<string, DomainConfig>;
  visibleEdgeCategories: Record<EdgeCategory, boolean>;
  selectedNodeId: string | null;
  searchQuery: string;
  settings: GraphVisualSettings;
  layoutVersion: number;
  resetSignal: number;
  zoomSignal: { dir: 'in' | 'out'; seq: number };
  supernovaSignal?: number;
  cinemaSignal?: number;
  recentNodeIds?: Set<string>;
  recentSyncSeq?: number;
  onSelectNode: (nodeId: string | null) => void;
  onHoverNode: (info: {
    id: string;
    label: string;
    domainLabel: string;
    domainColor: string;
    kind: 'page' | 'database';
    degree: number;
  } | null) => void;
}

interface AnimatedNode {
  id: string;
  label: string;
  labelLower: string;
  subText: string;
  kind: 'page' | 'database';
  domainId: string;
  domainLabel: string;
  color: string;
  degree: number;
  baseSize: number;
  x: number;
  y: number;
  z: number;
  fx: number;
  fy: number;
  fz: number;
  tx: number;
  ty: number;
  tz: number;
  phase: number;
}

interface ProjectedNode {
  node: AnimatedNode;
  sx: number;
  sy: number;
  depth: number;
  scale: number;
  radius: number;
}

interface LabelCandidate {
  node: AnimatedNode;
  sx: number;
  sy: number;
  drawRadius: number;
  opacity: number;
  priority: number;
  isSelected: boolean;
  isHovered: boolean;
  isRecent: boolean;
}

interface PoolState {
  count: number;
  fromX: Float32Array;
  fromY: Float32Array;
  fromZ: Float32Array;
  fromT: Float32Array;
  fromSize: Float32Array;
  fromAlpha: Float32Array;
  toX: Float32Array;
  toY: Float32Array;
  toZ: Float32Array;
  toT: Float32Array;
  toSize: Float32Array;
  toAlpha: Float32Array;
  curX: Float32Array;
  curY: Float32Array;
  curZ: Float32Array;
  curT: Float32Array;
  projX: Float32Array;
  projY: Float32Array;
  projZ: Float32Array;
  projS: Float32Array;
  projOk: Uint8Array;
  prevProjX: Float32Array;
  prevProjY: Float32Array;
  prevProjOk: Uint8Array;
  bucket: Uint8Array;
  toBucket: Uint8Array;
  glowIndices: Int32Array;
  /** Semantic target index map so filaments attach to the right morphed particle */
  oldGeo: ShapeGeometry | null;
  newGeo: ShapeGeometry;
  oldToPool: Int32Array;
  newToPool: Int32Array;
  progress: number;
  swirlDir: number;
  settled: boolean;
}

const POOL_SIZE = 9000;
const PALETTE_BUCKETS = 12;
const MORPH_DURATION_SEC = 1.18;

function hashNum(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

// Precomputed 2048-entry trig lookup tables for zero-cost orbital math across 9,000 pixels (~6-10x faster than Math.sin/cos)
const TRIG_N = 2048;
const TRIG_MASK = TRIG_N - 1;
const RAD_TO_LUT = TRIG_N / (Math.PI * 2);
const FAST_SIN = new Float32Array(TRIG_N);
const FAST_COS = new Float32Array(TRIG_N);
for (let i = 0; i < TRIG_N; i++) {
  const a = (i / TRIG_N) * Math.PI * 2;
  FAST_SIN[i] = Math.sin(a);
  FAST_COS[i] = Math.cos(a);
}

// Precomputed nebula mote coordinates (eliminates 192 string allocations + FNV-1a hashes per frame)
const NEBULA_COUNT = 96;
const NEBULA_X = new Float32Array(NEBULA_COUNT);
const NEBULA_Y = new Float32Array(NEBULA_COUNT);
for (let i = 0; i < NEBULA_COUNT; i++) {
  NEBULA_X[i] = hashNum(`nbx-${i}`);
  NEBULA_Y[i] = hashNum(`nby-${i}`);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
}

function smoothFactor(speed: number, dt: number): number {
  return 1 - Math.exp(-speed * dt);
}

/**
 * Resample & semantically sort a shape's particles into a fixed pool so switching
 * forms produces a logical flow (top→top, core→core, palette stop→palette stop).
 */
function buildSemanticPoolMapping(geo: ShapeGeometry): {
  samples: StructureParticle[];
  rawToPool: Int32Array;
} {
  const src = geo.particles;
  const rawLen = src.length;
  const rawToPool = new Int32Array(rawLen);
  if (rawLen === 0) return { samples: [], rawToPool };

  // Sort raw indices by gradient t then vertical position y for logical pairing
  const order = new Int32Array(rawLen);
  for (let i = 0; i < rawLen; i++) order[i] = i;
  order.sort((a, b) => {
    const dt = src[a].t - src[b].t;
    if (Math.abs(dt) > 0.04) return dt;
    return src[a].y - src[b].y;
  });

  const samples: StructureParticle[] = new Array(POOL_SIZE);
  for (let slot = 0; slot < POOL_SIZE; slot++) {
    const rawIdx = order[Math.min(rawLen - 1, Math.floor((slot / POOL_SIZE) * rawLen))];
    samples[slot] = src[rawIdx];
  }

  for (let rank = 0; rank < rawLen; rank++) {
    const poolSlot = Math.min(POOL_SIZE - 1, Math.floor((rank / rawLen) * POOL_SIZE));
    rawToPool[order[rank]] = poolSlot;
  }

  return { samples, rawToPool };
}

function createInitialPool(geo: ShapeGeometry): PoolState {
  const { samples, rawToPool } = buildSemanticPoolMapping(geo);
  const fromX = new Float32Array(POOL_SIZE);
  const fromY = new Float32Array(POOL_SIZE);
  const fromZ = new Float32Array(POOL_SIZE);
  const fromT = new Float32Array(POOL_SIZE);
  const fromSize = new Float32Array(POOL_SIZE);
  const fromAlpha = new Float32Array(POOL_SIZE);
  const toX = new Float32Array(POOL_SIZE);
  const toY = new Float32Array(POOL_SIZE);
  const toZ = new Float32Array(POOL_SIZE);
  const toT = new Float32Array(POOL_SIZE);
  const toSize = new Float32Array(POOL_SIZE);
  const toAlpha = new Float32Array(POOL_SIZE);
  const curX = new Float32Array(POOL_SIZE);
  const curY = new Float32Array(POOL_SIZE);
  const curZ = new Float32Array(POOL_SIZE);
  const curT = new Float32Array(POOL_SIZE);
  const bucket = new Uint8Array(POOL_SIZE);
  const toBucket = new Uint8Array(POOL_SIZE);
  const glowList: number[] = [];

  for (let i = 0; i < POOL_SIZE; i++) {
    const p = samples[i];
    if (!p) continue;
    fromX[i] = toX[i] = curX[i] = p.x;
    fromY[i] = toY[i] = curY[i] = p.y;
    fromZ[i] = toZ[i] = curZ[i] = p.z;
    fromT[i] = toT[i] = curT[i] = p.t;
    fromSize[i] = toSize[i] = p.size;
    fromAlpha[i] = toAlpha[i] = p.alpha;
    const bi = Math.min(PALETTE_BUCKETS - 1, Math.max(0, Math.floor(p.t * PALETTE_BUCKETS)));
    bucket[i] = bi;
    toBucket[i] = bi;
    if (i % 96 === 0) glowList.push(i);
  }

  return {
    count: POOL_SIZE,
    fromX,
    fromY,
    fromZ,
    fromT,
    fromSize,
    fromAlpha,
    toX,
    toY,
    toZ,
    toT,
    toSize,
    toAlpha,
    curX,
    curY,
    curZ,
    curT,
    projX: new Float32Array(POOL_SIZE),
    projY: new Float32Array(POOL_SIZE),
    projZ: new Float32Array(POOL_SIZE),
    projS: new Float32Array(POOL_SIZE),
    projOk: new Uint8Array(POOL_SIZE),
    prevProjX: new Float32Array(POOL_SIZE),
    prevProjY: new Float32Array(POOL_SIZE),
    prevProjOk: new Uint8Array(POOL_SIZE),
    bucket,
    toBucket,
    glowIndices: Int32Array.from(glowList),
    oldGeo: null,
    newGeo: geo,
    oldToPool: rawToPool,
    newToPool: rawToPool,
    progress: 1,
    swirlDir: 1,
    settled: false,
  };
}

function getGlowSprite(cache: Map<string, HTMLCanvasElement>, color: string): HTMLCanvasElement {
  const existing = cache.get(color);
  if (existing) return existing;
  const size = 64;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d');
  if (octx) {
    const g = octx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    g.addColorStop(0, color);
    g.addColorStop(0.32, `${color}66`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    octx.fillStyle = g;
    octx.fillRect(0, 0, size, size);
  }
  if (cache.size > 48) cache.clear();
  cache.set(color, off);
  return off;
}

function getNodeDotSprite(cache: Map<string, HTMLCanvasElement>, color: string): HTMLCanvasElement {
  const existing = cache.get(color);
  if (existing) return existing;
  const size = 32;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d');
  if (octx) {
    octx.fillStyle = color;
    octx.beginPath();
    octx.arc(size / 2, size / 2, size * 0.44, 0, Math.PI * 2);
    octx.fill();
  }
  if (cache.size > 48) cache.clear();
  cache.set(color, off);
  return off;
}

function getBackdropCanvas(
  bgColor: string,
  ambientGlow: string,
  env: SpaceEnvironmentId,
  accent: string,
  stops: string[]
): HTMLCanvasElement {
  const size = 512;
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const octx = off.getContext('2d', { alpha: false });
  if (octx) {
    if (env === 'nebula') {
      const bgGrad = octx.createLinearGradient(0, 0, size, size);
      bgGrad.addColorStop(0, '#02040d');
      bgGrad.addColorStop(0.55, bgColor);
      bgGrad.addColorStop(1, '#050214');
      octx.fillStyle = bgGrad;
      octx.fillRect(0, 0, size, size);

      const c1 = octx.createRadialGradient(size * 0.22, size * 0.28, 4, size * 0.22, size * 0.28, size * 0.56);
      c1.addColorStop(0, `${stops[0] || accent}26`);
      c1.addColorStop(0.5, `${stops[1] || accent}10`);
      c1.addColorStop(1, 'rgba(0,0,0,0)');
      octx.fillStyle = c1;
      octx.fillRect(0, 0, size, size);

      const c2 = octx.createRadialGradient(size * 0.78, size * 0.72, 4, size * 0.78, size * 0.72, size * 0.58);
      c2.addColorStop(0, `${stops[3] || stops[2] || '#818CF8'}24`);
      c2.addColorStop(0.5, `${stops[2] || '#60A5FA'}0e`);
      c2.addColorStop(1, 'rgba(0,0,0,0)');
      octx.fillStyle = c2;
      octx.fillRect(0, 0, size, size);
    } else if (env === 'cybergrid') {
      const bgGrad = octx.createLinearGradient(0, 0, 0, size);
      bgGrad.addColorStop(0, '#01040c');
      bgGrad.addColorStop(0.58, '#020816');
      bgGrad.addColorStop(1, '#041226');
      octx.fillStyle = bgGrad;
      octx.fillRect(0, 0, size, size);

      const horizon = octx.createRadialGradient(size * 0.5, size * 0.85, 8, size * 0.5, size * 0.85, size * 0.65);
      horizon.addColorStop(0, `${accent}26`);
      horizon.addColorStop(0.55, `${accent}0c`);
      horizon.addColorStop(1, 'rgba(0,0,0,0)');
      octx.fillStyle = horizon;
      octx.fillRect(0, 0, size, size);
    } else if (env === 'warp') {
      octx.fillStyle = '#01030b';
      octx.fillRect(0, 0, size, size);
      const tunnel = octx.createRadialGradient(size * 0.5, size * 0.5, 16, size * 0.5, size * 0.5, size * 0.7);
      tunnel.addColorStop(0, 'rgba(2, 6, 20, 0)');
      tunnel.addColorStop(0.65, `${accent}14`);
      tunnel.addColorStop(1, `${stops[2] || '#312E81'}28`);
      octx.fillStyle = tunnel;
      octx.fillRect(0, 0, size, size);
    } else if (env === 'solar') {
      const bgGrad = octx.createLinearGradient(0, size, size, 0);
      bgGrad.addColorStop(0, '#020206');
      bgGrad.addColorStop(0.65, '#07040a');
      bgGrad.addColorStop(1, '#120806');
      octx.fillStyle = bgGrad;
      octx.fillRect(0, 0, size, size);

      const sun = octx.createRadialGradient(size * 0.82, size * 0.2, 4, size * 0.82, size * 0.2, size * 0.68);
      sun.addColorStop(0, 'rgba(253, 224, 71, 0.22)');
      sun.addColorStop(0.35, 'rgba(249, 115, 22, 0.12)');
      sun.addColorStop(1, 'rgba(0,0,0,0)');
      octx.fillStyle = sun;
      octx.fillRect(0, 0, size, size);
    } else {
      octx.fillStyle = bgColor;
      octx.fillRect(0, 0, size, size);
      const g = octx.createRadialGradient(size * 0.5, size * 0.45, 4, size * 0.5, size * 0.45, size * 0.56);
      g.addColorStop(0, ambientGlow);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      octx.fillStyle = g;
      octx.fillRect(0, 0, size, size);
    }

    // Baked cinematic edge vignette for stronger 3D depth contrast (zero per-frame GPU cost)
    const vig = octx.createRadialGradient(size * 0.5, size * 0.5, size * 0.24, size * 0.5, size * 0.5, size * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.75, 'rgba(0,0,0,0.18)');
    vig.addColorStop(1, 'rgba(0,0,0,0.52)');
    octx.fillStyle = vig;
    octx.fillRect(0, 0, size, size);
  }
  return off;
}

export const OrbitGraph3D = memo(function OrbitGraph3D({
  nodes,
  edges,
  domains,
  domainMap,
  visibleEdgeCategories,
  selectedNodeId,
  searchQuery,
  settings,
  layoutVersion,
  resetSignal,
  zoomSignal,
  supernovaSignal = 0,
  cinemaSignal = 0,
  recentNodeIds,
  recentSyncSeq = 0,
  onSelectNode,
  onHoverNode,
}: OrbitGraph3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({
    yaw: 0.42,
    pitch: 0.14,
    distance: 640,
    targetYaw: 0.42,
    targetPitch: 0.14,
    targetDistance: 640,
    velYaw: 0,
    velPitch: 0,
    focusX: 0,
    focusY: 16,
    focusZ: 0,
    targetFocusX: 0,
    targetFocusY: 16,
    targetFocusZ: 0,
  });
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    mode: 'orbit' | 'pan';
    lastX: number;
    lastY: number;
  }>({ active: false, moved: false, mode: 'orbit', lastX: 0, lastY: 0 });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);
  const pinchMidRef = useRef<{ x: number; y: number } | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const tiltRef = useRef({ tx: 0, ty: 0, x: 0, y: 0 });
  const rippleRef = useRef<{ x: number; y: number; z: number; startedAt: number; color: string } | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const projectedRef = useRef<ProjectedNode[]>([]);
  const nodePositionsRef = useRef<Map<string, AnimatedNode>>(new Map());
  const glowCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const dotCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const bgCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const sizeRef = useRef({ left: 0, top: 0, width: 1, height: 1, dpr: 1, cw: 1, ch: 1 });
  const textWidthCacheRef = useRef<Map<string, number>>(new Map());
  const shortLabelCacheRef = useRef<Map<string, string>>(new Map());
  const borderColorCacheRef = useRef<Map<string, string>>(new Map());
  const pointerHoverRef = useRef<{ x: number; y: number; dirty: boolean; inside: boolean }>({
    x: 0,
    y: 0,
    dirty: false,
    inside: false,
  });
  const cursorFieldRef = useRef({
    tx: 0,
    ty: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    strength: 0,
    tStrength: 0,
    initialized: false,
  });
  const labelFadeRef = useRef<Map<string, number>>(new Map());
  const settingsRef = useRef(settings);
  const selectedRef = useRef(selectedNodeId);
  const searchRef = useRef(searchQuery);
  const onSelectRef = useRef(onSelectNode);
  const onHoverRef = useRef(onHoverNode);
  const spawnMapRef = useRef<Map<string, number>>(new Map());
  const supernovaTriggerRef = useRef<((centered?: boolean) => void) | null>(null);
  const cinemaToggleRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    selectedRef.current = selectedNodeId;
  }, [selectedNodeId]);
  useEffect(() => {
    searchRef.current = searchQuery;
  }, [searchQuery]);
  useEffect(() => {
    onSelectRef.current = onSelectNode;
    onHoverRef.current = onHoverNode;
  }, [onSelectNode, onHoverNode]);

  useEffect(() => {
    if (!recentSyncSeq || !recentNodeIds || recentNodeIds.size === 0) return;
    const now = performance.now();
    recentNodeIds.forEach((id) => {
      spawnMapRef.current.set(id, now);
    });
  }, [recentNodeIds, recentSyncSeq]);

  // Precomputed 12-bucket palette array (zero string allocation inside the render loop)
  const paletteBuckets = useMemo(() => {
    const stops = GRAPH_THEMES[settings.theme].stops;
    return Array.from({ length: PALETTE_BUCKETS }, (_, i) => samplePalette(stops, (i + 0.5) / PALETTE_BUCKETS));
  }, [settings.theme]);

  const structure = useMemo(
    () =>
      generateShapeGeometry(
        settings.shape,
        settings.spacing,
        settings.atomStyle,
        settings.dnaStyle,
        settings.blackHoleStyle,
        settings.planetStyle,
        settings.galaxyStyle,
        settings.portalStyle
      ),
    [
      settings.shape,
      settings.spacing,
      settings.atomStyle,
      settings.dnaStyle,
      settings.blackHoleStyle,
      settings.planetStyle,
      settings.galaxyStyle,
      settings.portalStyle,
    ]
  );

  // Persistent morph pool (particles smoothly flow from previous shape to next!)
  const poolRef = useRef<PoolState | null>(null);
  if (!poolRef.current) {
    poolRef.current = createInitialPool(structure);
  }

  useEffect(() => {
    const pool = poolRef.current;
    if (!pool || pool.newGeo === structure) return;
    const { samples, rawToPool } = buildSemanticPoolMapping(structure);
    // Snapshot current interpolated positions as the starting point (seamless even mid-morph!)
    for (let i = 0; i < POOL_SIZE; i++) {
      const p = easeInOutCubic(pool.progress);
      pool.fromX[i] = pool.curX[i];
      pool.fromY[i] = pool.curY[i];
      pool.fromZ[i] = pool.curZ[i];
      pool.fromT[i] = pool.curT[i];
      pool.fromSize[i] = pool.fromSize[i] + (pool.toSize[i] - pool.fromSize[i]) * p;
      pool.fromAlpha[i] = pool.fromAlpha[i] + (pool.toAlpha[i] - pool.fromAlpha[i]) * p;

      const nextP = samples[i];
      if (!nextP) continue;
      pool.toX[i] = nextP.x;
      pool.toY[i] = nextP.y;
      pool.toZ[i] = nextP.z;
      pool.toT[i] = nextP.t;
      pool.toSize[i] = nextP.size;
      pool.toAlpha[i] = nextP.alpha;
      pool.toBucket[i] = Math.min(PALETTE_BUCKETS - 1, Math.max(0, Math.floor(nextP.t * PALETTE_BUCKETS)));
    }
    pool.oldGeo = pool.newGeo;
    pool.oldToPool = pool.newToPool;
    pool.newGeo = structure;
    pool.newToPool = rawToPool;
    pool.progress = 0;
    pool.swirlDir = -pool.swirlDir;
    pool.prevProjOk.fill(0);
    pool.settled = false;
  }, [structure]);

  const stars = useMemo(
    () =>
      Array.from({ length: 240 }, (_, i) => ({
        x: (hashNum(`stx-${i}`) - 0.5) * 2400,
        y: (hashNum(`sty-${i}`) - 0.5) * 1500,
        z: (hashNum(`stz-${i}`) - 0.5) * 2400,
        a: 0.16 + hashNum(`sta-${i}`) * 0.42,
        r: 0.65 + hashNum(`str-${i}`) * 1.25,
        bucket: i & 3,
        colorBucket: i % 3,
        phase: hashNum(`stp-${i}`) * Math.PI * 2,
      })),
    []
  );

  // Real Notion nodes with synced morph origin/target coordinates
  const animatedNodes = useMemo(() => {
    const degreeMap = new Map<string, number>();
    for (const e of edges) {
      degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + 1);
    }

    const allDomains = [...domains, UNCLASSIFIED_DOMAIN];
    const activeDomains = allDomains.filter((d) =>
      nodes.some((n) => (domainMap.get(n.id)?.id || UNCLASSIFIED_DOMAIN.id) === d.id)
    );
    const clusterCenters = new Map<string, Vec3>();
    const clusterCount = Math.max(activeDomains.length, 1);
    activeDomains.forEach((d, i) => {
      const phi = Math.acos(1 - (2 * (i + 0.5)) / clusterCount);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      clusterCenters.set(d.id, {
        x: Math.sin(phi) * Math.cos(theta) * 165 * settings.spacing,
        y: Math.cos(phi) * 125 * settings.spacing,
        z: Math.sin(phi) * Math.sin(theta) * 165 * settings.spacing,
      });
    });

    const times = nodes
      .map((n) => (n.lastEditedTime ? new Date(n.lastEditedTime).getTime() || 0 : 0))
      .filter((t) => t > 0);
    const minT = times.length > 0 ? Math.min(...times) : 0;
    const maxT = times.length > 0 ? Math.max(...times) : 1;
    const spanT = Math.max(1, maxT - minT);
    const nowMs = Date.now();
    const palette = GRAPH_THEMES[settings.theme];

    const nextMap = new Map<string, AnimatedNode>();
    const list: AnimatedNode[] = nodes.map((node, i) => {
      const dom = domainMap.get(node.id) || UNCLASSIFIED_DOMAIN;
      const deg = degreeMap.get(node.id) || 0;
      const ms = node.lastEditedTime ? new Date(node.lastEditedTime).getTime() || 0 : 0;
      const chronoFrac = ms > 0 ? (ms - minT) / spanT : i / Math.max(nodes.length, 1);

      let baseSize = 6;
      if (settings.nodeSizeMode === 'uniform') {
        baseSize = node.kind === 'database' ? 8.5 : 5.2;
      } else if (settings.nodeSizeMode === 'recency') {
        const days = ms ? Math.max(0, (nowMs - ms) / 86_400_000) : 180;
        baseSize = (node.kind === 'database' ? 7.8 : 4.5) + Math.max(0, 1 - days / 90) * 6;
      } else {
        baseSize = Math.min(16, (node.kind === 'database' ? 8 : 4.4) + Math.sqrt(deg) * 2.1);
      }

      const domIdx = Math.max(0, activeDomains.findIndex((d) => d.id === dom.id));
      const seed = hashNum(`${node.id}-${layoutVersion}`) * 1000;
      const target = computeNodeTarget3D(
        settings.shape,
        i,
        nodes.length,
        seed,
        clusterCenters.get(dom.id) || { x: 0, y: 0, z: 0 },
        settings.spacing,
        chronoFrac,
        domIdx,
        clusterCount,
        settings.atomStyle,
        settings.dnaStyle,
        settings.blackHoleStyle,
        settings.planetStyle,
        settings.galaxyStyle,
        settings.portalStyle
      );

      const nodeColor =
        settings.theme === 'classic'
          ? dom.color
          : samplePalette(palette.stops, (domIdx + 0.5) / clusterCount);

      const prev = nodePositionsRef.current.get(node.id);
      const title = node.title || 'Sans titre';
      const item: AnimatedNode = {
        id: node.id,
        label: title,
        labelLower: title.toLowerCase(),
        subText: `${node.kind === 'database' ? 'Base' : dom.label} · ${deg} lien${deg > 1 ? 's' : ''}`,
        kind: node.kind,
        domainId: dom.id,
        domainLabel: dom.label,
        color: nodeColor,
        degree: deg,
        baseSize,
        x: prev ? prev.x : target.x,
        y: prev ? prev.y : target.y,
        z: prev ? prev.z : target.z,
        fx: prev ? prev.x : target.x,
        fy: prev ? prev.y : target.y,
        fz: prev ? prev.z : target.z,
        tx: target.x,
        ty: target.y,
        tz: target.z,
        phase: (hashNum(node.id) * 10) % 1,
      };
      nextMap.set(node.id, item);
      return item;
    });

    nodePositionsRef.current = nextMap;
    return list;
  }, [
    nodes,
    edges,
    domains,
    domainMap,
    settings.shape,
    settings.atomStyle,
    settings.dnaStyle,
    settings.blackHoleStyle,
    settings.planetStyle,
    settings.galaxyStyle,
    settings.portalStyle,
    settings.spacing,
    settings.nodeSizeMode,
    settings.theme,
    layoutVersion,
  ]);

  const neighborsMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const e of edges) {
      if (!visibleEdgeCategories[e.category]) continue;
      if (!map.has(e.source)) map.set(e.source, new Set());
      if (!map.has(e.target)) map.set(e.target, new Set());
      map.get(e.source)!.add(e.target);
      map.get(e.target)!.add(e.source);
    }
    return map;
  }, [edges, visibleEdgeCategories]);

  // Super-important landmark nodes (databases and primary connected hubs) shown constantly
  const keyNodeIds = useMemo(() => {
    if (animatedNodes.length === 0) return new Set<string>();
    const sorted = [...animatedNodes].sort((a, b) => {
      const scoreB = (b.kind === 'database' ? 10 : 0) + b.degree;
      const scoreA = (a.kind === 'database' ? 10 : 0) + a.degree;
      return scoreB - scoreA;
    });

    const set = new Set<string>();
    const maxKey = Math.max(3, Math.min(6, Math.ceil(animatedNodes.length * 0.12)));
    for (let i = 0; i < sorted.length && set.size < maxKey; i++) {
      set.add(sorted[i].id);
    }
    return set;
  }, [animatedNodes]);

  // Smooth camera transition per framing & shape
  useEffect(() => {
    const cam = camRef.current;
    if (settings.framing === 'focus_top') {
      cam.targetFocusX = 0;
      cam.targetFocusY = settings.shape === 'brain' ? -80 : -20;
      cam.targetFocusZ = 0;
      cam.targetDistance = 430;
      cam.targetPitch = 0.08;
    } else if (settings.framing === 'side') {
      cam.targetFocusX = 0;
      cam.targetFocusY = structure.centerY;
      cam.targetFocusZ = 0;
      cam.targetDistance = structure.defaultDistance;
      cam.targetYaw = Math.PI / 2;
      cam.targetPitch = 0.05;
    } else {
      cam.targetFocusX = 0;
      cam.targetFocusY = structure.centerY;
      cam.targetFocusZ = 0;
      cam.targetDistance = structure.defaultDistance;
      cam.targetPitch = structure.defaultPitch;
    }
  }, [settings.framing, settings.shape, structure.centerY, structure.defaultDistance, structure.defaultPitch]);

  useEffect(() => {
    if (resetSignal === 0) return;
    const cam = camRef.current;
    cam.targetYaw = 0.42;
    cam.targetPitch = structure.defaultPitch;
    cam.targetDistance = structure.defaultDistance;
    cam.targetFocusX = 0;
    cam.targetFocusY = structure.centerY;
    cam.targetFocusZ = 0;
    cam.velYaw = 0;
    cam.velPitch = 0;
  }, [resetSignal, structure.centerY, structure.defaultDistance, structure.defaultPitch]);

  useEffect(() => {
    if (zoomSignal.seq === 0) return;
    const factor = zoomSignal.dir === 'in' ? 0.8 : 1.24;
    camRef.current.targetDistance = Math.min(2600, Math.max(45, camRef.current.targetDistance * factor));
  }, [zoomSignal]);

  useEffect(() => {
    if (!supernovaSignal) return;
    supernovaTriggerRef.current?.(true);
  }, [supernovaSignal]);

  useEffect(() => {
    if (!cinemaSignal) return;
    cinemaToggleRef.current?.();
  }, [cinemaSignal]);

  useEffect(() => {
    if (!selectedNodeId) {
      camRef.current.targetFocusX = 0;
      camRef.current.targetFocusY = structure.centerY;
      camRef.current.targetFocusZ = 0;
      return;
    }
    const found = animatedNodes.find((n) => n.id === selectedNodeId);
    if (found) {
      camRef.current.targetFocusX = found.tx;
      camRef.current.targetFocusY = found.ty;
      camRef.current.targetFocusZ = found.tz;
    }
  }, [selectedNodeId, animatedNodes, structure.centerY]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const partBuckets: Int32Array[] = Array.from({ length: PALETTE_BUCKETS }, () => new Int32Array(POOL_SIZE));
    const partCounts = new Int32Array(PALETTE_BUCKETS);
    const maxFils = 8000;
    const filPaBuckets: Int32Array[] = Array.from({ length: PALETTE_BUCKETS }, () => new Int32Array(maxFils));
    const filPbBuckets: Int32Array[] = Array.from({ length: PALETTE_BUCKETS }, () => new Int32Array(maxFils));
    const filCounts = new Int32Array(PALETTE_BUCKETS);
    const projectedPool: ProjectedNode[] = [];
    const projectedList: ProjectedNode[] = [];
    const projectedById = new Map<string, ProjectedNode>();
    const clusterAcc = new Map<string, { label: string; color: string; sx: number; sy: number; n: number }>();
    // Zero-allocation parallel edge buffers (eliminates per-frame { p1, p2 } object GC churn)
    const computedDimA: ProjectedNode[] = [];
    const computedDimB: ProjectedNode[] = [];
    const computedFocA: ProjectedNode[] = [];
    const computedFocB: ProjectedNode[] = [];
    const dimExpA: ProjectedNode[] = [];
    const dimExpB: ProjectedNode[] = [];
    const normHierA: ProjectedNode[] = [];
    const normHierB: ProjectedNode[] = [];
    const normRelA: ProjectedNode[] = [];
    const normRelB: ProjectedNode[] = [];
    const focusHierA: ProjectedNode[] = [];
    const focusHierB: ProjectedNode[] = [];
    const focusRelA: ProjectedNode[] = [];
    const focusRelB: ProjectedNode[] = [];
    const starTwinkle = new Float32Array(4);
    const starBucketX = [new Float32Array(80), new Float32Array(80), new Float32Array(80), new Float32Array(80)];
    const starBucketY = [new Float32Array(80), new Float32Array(80), new Float32Array(80), new Float32Array(80)];
    const starBucketS = [new Float32Array(80), new Float32Array(80), new Float32Array(80), new Float32Array(80)];
    const starBucketCount = new Int32Array(4);
    // Pre-allocated hyperspace warp streak pool (zero per-frame heap allocation)
    const WARP_COUNT = 140;
    const warpX = new Float32Array(WARP_COUNT);
    const warpY = new Float32Array(WARP_COUNT);
    const warpZ = new Float32Array(WARP_COUNT);
    const warpSpeed = new Float32Array(WARP_COUNT);
    for (let i = 0; i < WARP_COUNT; i++) {
      const ang = hashNum(`wa-${i}`) * Math.PI * 2;
      const rad = 75 + hashNum(`wr-${i}`) * 720;
      warpX[i] = Math.cos(ang) * rad;
      warpY[i] = Math.sin(ang) * rad * 0.72;
      warpZ[i] = 60 + hashNum(`wz-${i}`) * 1500;
      warpSpeed[i] = 420 + hashNum(`ws-${i}`) * 680;
    }
    // Pre-allocated 3D Supernova pool (zero per-frame heap allocation)
    const MAX_SN = 4;
    const SN_EJECTA = 56;
    const snActive = new Uint8Array(MAX_SN);
    const snIsGrb = new Uint8Array(MAX_SN);
    const snX = new Float32Array(MAX_SN);
    const snY = new Float32Array(MAX_SN);
    const snZ = new Float32Array(MAX_SN);
    const snAge = new Float32Array(MAX_SN);
    const snDur = new Float32Array(MAX_SN);
    const snScale = new Float32Array(MAX_SN);
    const snTiltX = new Float32Array(MAX_SN);
    const snTiltZ = new Float32Array(MAX_SN);
    const snColorIdx = new Uint8Array(MAX_SN);
    const ejDX = new Float32Array(MAX_SN * SN_EJECTA);
    const ejDY = new Float32Array(MAX_SN * SN_EJECTA);
    const ejDZ = new Float32Array(MAX_SN * SN_EJECTA);
    const ejSpd = new Float32Array(MAX_SN * SN_EJECTA);
    // Golden-sphere deterministic ejecta seed vectors per slot
    for (let sIdx = 0; sIdx < MAX_SN; sIdx++) {
      for (let k = 0; k < SN_EJECTA; k++) {
        const idx = sIdx * SN_EJECTA + k;
        const u = ((k + 0.5) / SN_EJECTA) * 2 - 1;
        const phi = Math.acos(u);
        const theta = Math.PI * (1 + Math.sqrt(5)) * k + sIdx * 1.37;
        const jitter = 0.85 + hashNum(`ej-${sIdx}-${k}`) * 0.3;
        ejDX[idx] = Math.sin(phi) * Math.cos(theta) * jitter;
        ejDY[idx] = Math.cos(phi) * jitter;
        ejDZ[idx] = Math.sin(phi) * Math.sin(theta) * jitter;
        ejSpd[idx] = 0.55 + hashNum(`es-${sIdx}-${k}`) * 0.95;
      }
    }
    let snNextSlot = 0;
    let snCooldown = 2.4;
    let camShakeAmp = 0;
    let flashAmp = 0;
    let flashColor = '#FFFFFF';
    let shockIdx = -1;

    const spawnSupernovaAt = (
      wx: number,
      wy: number,
      wz: number,
      scale: number,
      isGrb: boolean,
      dur = 3.0,
      rippleModel = true
    ) => {
      const slot = snNextSlot;
      snNextSlot = (snNextSlot + 1) % MAX_SN;
      snActive[slot] = 1;
      snIsGrb[slot] = isGrb ? 1 : 0;
      snX[slot] = wx;
      snY[slot] = wy;
      snZ[slot] = wz;
      snAge[slot] = 0;
      snDur[slot] = dur;
      snScale[slot] = scale;
      snTiltX[slot] = (Math.random() - 0.5) * 1.2;
      snTiltZ[slot] = (Math.random() - 0.5) * 1.2;
      snColorIdx[slot] = Math.floor(Math.random() * PALETTE_BUCKETS);
      if (rippleModel) shockIdx = slot;
      return slot;
    };

    const triggerSupernova = (centered = false) => {
      if (prefersReduced) return;
      const curS = settingsRef.current;
      const sp = curS.spacing;
      if (centered) {
        if (curS.shape === 'galaxy') {
          // Triple synchronized starburst supernovas across spiral arms!
          for (let a = 0; a < 3; a++) {
            const ang = Math.random() * Math.PI * 2 + (a * Math.PI * 2) / 3;
            const rad = (75 + Math.random() * 145) * sp;
            spawnSupernovaAt(Math.cos(ang) * rad, (Math.random() - 0.5) * 24 * sp, Math.sin(ang) * rad, 1.35 + a * 0.14, false, 3.1);
          }
          camShakeAmp = Math.max(camShakeAmp, 0.022);
          flashAmp = Math.max(flashAmp, 0.12);
          flashColor = paletteBuckets[1] || '#E0F2FE';
        } else if (curS.shape === 'blackhole') {
          // Colossal Gamma-Ray Burst / Tidal Disruption Flare from the singularity!
          spawnSupernovaAt(0, 0, 0, 1.75, true, 3.3);
          camShakeAmp = Math.max(camShakeAmp, 0.032);
          flashAmp = Math.max(flashAmp, 0.15);
          flashColor = paletteBuckets[0] || '#FFFFFF';
        } else if (curS.shape === 'tornado') {
          // Supercell Vortex discharge launching vertical relativistic jets along the storm axis
          spawnSupernovaAt(0, -40 * sp, 0, 1.55, true, 3.0);
          camShakeAmp = Math.max(camShakeAmp, 0.028);
          flashAmp = Math.max(flashAmp, 0.13);
          flashColor = paletteBuckets[0] || '#E0F2FE';
        } else if (curS.shape === 'portal') {
          // Stargate Kawoosh / Wormhole Activation Surge erupting straight through the aperture
          spawnSupernovaAt(0, 0, 20 * sp, 1.65, true, 2.9);
          camShakeAmp = Math.max(camShakeAmp, 0.03);
          flashAmp = Math.max(flashAmp, 0.16);
          flashColor = paletteBuckets[0] || '#FFFFFF';
        } else if (curS.shape === 'heart') {
          // Luminous Cardiac Nova blooming outward from the heart center
          spawnSupernovaAt(0, -10 * sp, 0, 1.45, false, 2.8);
          camShakeAmp = Math.max(camShakeAmp, 0.018);
          flashAmp = Math.max(flashAmp, 0.11);
          flashColor = paletteBuckets[0] || '#FFE4E6';
        } else {
          // Massive centered Hypernova ripping across the 3D universe
          spawnSupernovaAt(0, structure.centerY * 0.25, 0, 1.65, false, 3.2);
          camShakeAmp = Math.max(camShakeAmp, 0.026);
          flashAmp = Math.max(flashAmp, 0.13);
          flashColor = paletteBuckets[Math.floor(Math.random() * 4)] || '#FFFFFF';
        }
      } else {
        // Spontaneous deep-space supernova framing the OUTER halo (never blocking or shaking the central model!)
        const ang = Math.random() * Math.PI * 2;
        const distR = (580 + Math.random() * 420) * Math.max(1.0, sp);
        const yOff = (Math.random() < 0.5 ? -1 : 1) * (170 + Math.random() * 240);
        spawnSupernovaAt(
          Math.cos(ang) * distR,
          yOff,
          Math.sin(ang) * distR,
          0.56 + Math.random() * 0.42,
          Math.random() < 0.1,
          2.6 + Math.random() * 0.9,
          false
        );
      }
    };
    supernovaTriggerRef.current = triggerSupernova;

    // Pre-allocated 3D shooting comet / bolide pool (zero per-frame heap allocation)
    const MAX_COMETS = 5;
    const cmActive = new Uint8Array(MAX_COMETS);
    const cmX = new Float32Array(MAX_COMETS);
    const cmY = new Float32Array(MAX_COMETS);
    const cmZ = new Float32Array(MAX_COMETS);
    const cmVX = new Float32Array(MAX_COMETS);
    const cmVY = new Float32Array(MAX_COMETS);
    const cmVZ = new Float32Array(MAX_COMETS);
    const cmAge = new Float32Array(MAX_COMETS);
    const cmDur = new Float32Array(MAX_COMETS);
    const cmColorIdx = new Uint8Array(MAX_COMETS);
    let cmCooldown = 1.6;
    let cmNext = 0;

    // Distant rotating pulsar beacons in deep space
    const pulsarX = new Float32Array([-760, 820]);
    const pulsarY = new Float32Array([-290, 240]);
    const pulsarZ = new Float32Array([-520, -640]);
    const pulsarSpeed = new Float32Array([1.35, -1.05]);

    // Pre-allocated zero-overlap label collision resolver buffers
    const labelPool: LabelCandidate[] = [];
    const activeLabels: LabelCandidate[] = [];
    const placedBoxes = new Float32Array(256 * 4);
    let emaDt = 0.016;
    let lowPerfMode = false;

    // Cache canvas dimensions via ResizeObserver so RAF & pointermove never trigger layout reflow
    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const isMob = width < 640;
      const maxDpr = isMob ? 1.2 : width > 1400 ? 1.25 : 1.35;
      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const cw = Math.max(1, Math.floor(width * dpr));
      const ch = Math.max(1, Math.floor(height * dpr));
      sizeRef.current = { left: rect.left, top: rect.top, width, height, dpr, cw, ch };
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
    };
    syncCanvasSize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncCanvasSize) : null;
    ro?.observe(canvas);
    window.addEventListener('scroll', syncCanvasSize, { passive: true, capture: true });

    let rafId = 0;
    let alive = true;
    let lastTime = performance.now();
    let lastDt = 0.016;
    let simTime = 0;
    let hoverRotScale = 1;
    let hoverSimScale = 1;
    let autoRotRamp = 1;
    let focusDim = 0;
    let prevPStep = 1;
    let cinemaActive = false;
    let cinemaTime = 0;
    cinemaToggleRef.current = () => {
      cinemaActive = !cinemaActive;
      if (cinemaActive) {
        onSelectRef.current(null);
        camRef.current.velYaw = 0;
        camRef.current.velPitch = 0;
      }
    };
    let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const onVisibility = () => {
      hidden = document.visibilityState === 'hidden';
      if (hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (alive && !rafId) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(render);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const render = (now: number) => {
      rafId = 0;
      if (!alive || hidden) return;
      const rawDt = (now - lastTime) / 1000;
      const clampedDt = Math.min(0.036, Math.max(0.001, rawDt));
      const dt = rawDt < 0.05 ? clampedDt * 0.65 + lastDt * 0.35 : clampedDt;
      lastDt = dt;
      lastTime = now;

      if (rawDt > 0.002 && rawDt < 0.12) {
        emaDt = emaDt * 0.9 + rawDt * 0.1;
        if (!lowPerfMode && emaDt > 0.036) lowPerfMode = true;
        else if (lowPerfMode && emaDt < 0.019) lowPerfMode = false;
      }

      const s = settingsRef.current;
      // Unified Play/Pause + smooth hover slow-motion (zero backwards jumps, zero drift when paused!)
      const isPaused = !s.autoRotate;
      const isHoveringNode = hoveredIdRef.current !== null && !dragRef.current.active;
      const hasFocusNode = (hoveredIdRef.current !== null || selectedRef.current !== null) && !dragRef.current.active;
      const targetRotScale = isPaused ? 0 : isHoveringNode ? 0.55 : 1;
      const targetSimScale = isPaused ? 0 : 1;
      const rotRate = isPaused ? 7.5 : isHoveringNode ? 8 : 3.2;
      const simRate = isPaused ? 7.5 : isHoveringNode ? 6.5 : 2.6;
      hoverRotScale += (targetRotScale - hoverRotScale) * smoothFactor(rotRate, dt);
      hoverSimScale += (targetSimScale - hoverSimScale) * smoothFactor(simRate, dt);
      if (isPaused && hoverRotScale < 0.002) hoverRotScale = 0;
      if (isPaused && hoverSimScale < 0.002) hoverSimScale = 0;
      autoRotRamp += ((dragRef.current.active || isPaused ? 0 : 1) - autoRotRamp) * smoothFactor(dragRef.current.active || isPaused ? 16 : 2.2, dt);
      focusDim += ((hasFocusNode ? 1 : 0) - focusDim) * smoothFactor(hasFocusNode ? 6.5 : 4.2, dt);
      simTime += dt * hoverSimScale;
      const tSec = simTime;
      const isSimFrozen = hoverSimScale === 0;

      const palette = GRAPH_THEMES[s.theme];
      const cam = camRef.current;
      const pool = poolRef.current!;

      const { width, height, dpr } = sizeRef.current;
      const isMobile = width < 640;
      const isCompact = width < 960;

      // Frame-rate-independent 360° orbit, keyboard flight & camera damping (zero snapback)
      const keys = keysRef.current;
      if (keys.size > 0) {
        const flySpeed = Math.max(120, cam.distance * 0.85) * dt;
        const cosY0 = Math.cos(cam.yaw);
        const sinY0 = Math.sin(cam.yaw);
        const cosP0 = Math.cos(cam.pitch);
        const sinP0 = Math.sin(cam.pitch);
        let strafeX = 0;
        let strafeY = 0;
        let zoomDelta = 0;
        if (keys.has('KeyA') || keys.has('KeyQ') || keys.has('ArrowLeft')) strafeX -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) strafeX += 1;
        if (keys.has('KeyE')) strafeY -= 1;
        if (keys.has('KeyC')) strafeY += 1;
        if (keys.has('KeyW') || keys.has('KeyZ') || keys.has('ArrowUp')) zoomDelta -= 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) zoomDelta += 1;

        if (strafeX !== 0 || strafeY !== 0) {
          const mx = strafeX * flySpeed;
          const my = strafeY * flySpeed;
          const wx = mx * cosY0 - my * sinP0 * sinY0;
          const wy = my * cosP0;
          const wz = -mx * sinY0 - my * sinP0 * cosY0;
          cam.targetFocusX += wx;
          cam.targetFocusY += wy;
          cam.targetFocusZ += wz;
          cam.focusX += wx;
          cam.focusY += wy;
          cam.focusZ += wz;
        }
        if (zoomDelta !== 0) {
          cam.targetDistance = Math.min(2600, Math.max(45, cam.targetDistance * (1 + zoomDelta * dt * 1.45)));
        }
      }

      if (!dragRef.current.active) {
        const damp = Math.exp(-5.4 * dt);
        cam.yaw += cam.velYaw * dt * 60;
        cam.pitch += cam.velPitch * dt * 60;
        cam.velYaw *= damp;
        cam.velPitch *= damp;
        if (cinemaActive && !prefersReduced && keysRef.current.size === 0) {
          cinemaTime += dt * hoverSimScale;
          cam.yaw += dt * 0.24 * hoverRotScale;
          cam.pitch = Math.sin(cinemaTime * 0.34) * 0.48 + Math.cos(cinemaTime * 0.19) * 0.18;
          cam.targetDistance = structure.defaultDistance * (0.72 + Math.sin(cinemaTime * 0.27) * 0.28);
        } else if (hoverRotScale > 0 && !prefersReduced) {
          cam.yaw += s.autoRotateSpeed * dt * 0.52 * hoverRotScale * autoRotRamp;
        }
      } else if (cinemaActive) {
        cinemaActive = false;
      }
      if (cam.pitch > Math.PI) cam.pitch -= Math.PI * 2;
      else if (cam.pitch < -Math.PI) cam.pitch += Math.PI * 2;

      const tilt = tiltRef.current;
      const tf = smoothFactor(7.2, dt);
      tilt.x += (tilt.tx - tilt.x) * tf;
      tilt.y += (tilt.ty - tilt.y) * tf;

      // Liquid-smooth damped mouse cursor field (zero snap, zero jitter)
      const curField = cursorFieldRef.current;
      const prevCmx = curField.x;
      const prevCmy = curField.y;
      if (!curField.initialized) {
        curField.x = curField.tx;
        curField.y = curField.ty;
        curField.initialized = true;
      } else {
        const mf = smoothFactor(12.5, dt);
        curField.x += (curField.tx - curField.x) * mf;
        curField.y += (curField.ty - curField.y) * mf;
      }
      const rawVx = (curField.x - prevCmx) / Math.max(0.008, dt) * 0.016;
      const rawVy = (curField.y - prevCmy) / Math.max(0.008, dt) * 0.016;
      const vf = smoothFactor(10, dt);
      curField.vx += (Math.max(-18, Math.min(18, rawVx)) - curField.vx) * vf;
      curField.vy += (Math.max(-18, Math.min(18, rawVy)) - curField.vy) * vf;
      const targetStr = dragRef.current.active || prefersReduced ? 0 : curField.tStrength;
      const sf = smoothFactor(dragRef.current.active ? 14 : targetStr > curField.strength ? 9 : 4.8, dt);
      curField.strength += (targetStr - curField.strength) * sf;
      const cmx = curField.x;
      const cmy = curField.y;
      const cmvx = curField.vx;
      const cmvy = curField.vy;
      const cursorActive = curField.strength > 0.015;
      const cursorR = isMobile ? 76 : 114;
      const cursorR2 = cursorR * cursorR;
      const invCursorR = 1 / cursorR;
      const cursorPushAmp = 13.5 * curField.strength;
      const cursorWakeX = cmvx * 0.34 * curField.strength;
      const cursorWakeY = cmvy * 0.34 * curField.strength;

      // Smoothly fit the 3D scene to any screen aspect ratio (wide, square, or tall)
      const aspectScale = width > 0 ? Math.min(1.55, Math.max(0.95, (height / width) * 0.92)) : 1;
      const cf = smoothFactor(8.2, dt);
      cam.distance += (cam.targetDistance * aspectScale - cam.distance) * cf;
      cam.focusX += (cam.targetFocusX - cam.focusX) * cf;
      cam.focusY += (cam.targetFocusY - cam.focusY) * cf;
      cam.focusZ += (cam.targetFocusZ - cam.focusZ) * cf;

      // Advance logical shape morph (0 → 1) with curved swirl arc & soft radial stardust dispersion
      if (pool.progress < 1) {
        pool.progress = prefersReduced ? 1 : Math.min(1, pool.progress + dt / MORPH_DURATION_SEC);
      }
      const mp = pool.progress;
      const eased = easeInOutCubic(mp);
      const swirlSin = prefersReduced ? 0 : Math.sin(mp * Math.PI) * 0.58 * pool.swirlDir;
      const burstScale = prefersReduced ? 1 : 1 + Math.sin(mp * Math.PI) * 0.22;
      const cSwirl = Math.cos(swirlSin);
      const sSwirl = Math.sin(swirlSin);
      const isBlackHole = s.shape === 'blackhole';
      const isGalaxy = s.shape === 'galaxy';
      const isPlanet = s.shape === 'planet';
      const isHelix = s.shape === 'helix';
      const isAtom = s.shape === 'atom';
      const isSphere = s.shape === 'sphere';
      const isTesseract = s.shape === 'tesseract';
      const isLayers = s.shape === 'layers';
      const isBrain = s.shape === 'brain';
      const isTimeline = s.shape === 'timeline';
      const isClusters = s.shape === 'clusters';
      const isHeart = s.shape === 'heart';
      const isTornado = s.shape === 'tornado';
      const isTorus = s.shape === 'torus';
      const isPortal = s.shape === 'portal';
      const needsAnim = !prefersReduced && (isBlackHole || isGalaxy || isPlanet || isHelix || isAtom || isSphere || isTesseract || isLayers || isBrain || isTimeline || isClusters || isHeart || isTornado || isTorus || isPortal);

      // Update real Notion node positions using morph curve + shape-specific logical motion (skipped when fully frozen!)
      if (mp < 1 || !pool.settled || (needsAnim && !isSimFrozen)) {
        for (let i = 0; i < animatedNodes.length; i++) {
          const n = animatedNodes[i];
          let wx: number;
          let wy: number;
          let wz: number;
          if (mp < 1) {
            const lx = (n.fx + (n.tx - n.fx) * eased) * burstScale;
            const ly = (n.fy + (n.ty - n.fy) * eased) * burstScale;
            const lz = (n.fz + (n.tz - n.fz) * eased) * burstScale;
            wx = lx * cSwirl - lz * sSwirl;
            wy = ly;
            wz = lx * sSwirl + lz * cSwirl;
          } else {
            wx = n.tx;
            wy = n.ty;
            wz = n.tz;
          }

          if (!prefersReduced) {
            const mw = mp < 1 ? eased : 1;
            if (isBlackHole) {
              const distXZ = Math.sqrt(wx * wx + wz * wz) || 1;
              const baseAngle = Math.atan2(wz, wx);
              const speed = (280 / (distXZ + 32)) * 0.78;
              const spinAngle = tSec * speed * mw;
              const currentAngle = baseAngle + spinAngle;
              wx = Math.cos(currentAngle) * distXZ;
              wz = Math.sin(currentAngle) * distXZ;
              wy = wy + Math.sin(tSec * 2.6 + n.phase * Math.PI * 2) * 4.5 * mw;
            } else if (isAtom) {
              const rXZ = Math.sqrt(wx * wx + wz * wz);
              if (s.atomStyle === 'fusion') {
                const spin = tSec * 0.95 * mw;
                const cSpin = Math.cos(spin);
                const sSpin = Math.sin(spin);
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                const pinch = 1 + Math.sin(tSec * 3.8 + n.phase * 6.28) * 0.032 * mw;
                wx = rx0 * pinch;
                wy *= pinch;
                wz = rz0 * pinch;
              } else if (s.atomStyle === 'quantum') {
                const lobeWave = Math.sin(tSec * 3.1 + n.phase * Math.PI * 2 + rXZ * 0.03);
                const scaleQ = 1 + lobeWave * 0.045 * mw;
                wx *= scaleQ;
                wy = wy * scaleQ + lobeWave * 3.2 * mw;
                wz *= scaleQ;
              } else if (rXZ > 18) {
                const dirShell = Math.round(rXZ / 55) % 2 === 0 ? 1 : -1;
                const speed = (250 / (rXZ + 28)) * 0.56 * dirShell * mw;
                const spin = tSec * speed;
                const cSpin = Math.cos(spin);
                const sSpin = Math.sin(spin);
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                wx = rx0;
                wz = rz0;
              }
            } else if (isGalaxy) {
              const rXZ = Math.sqrt(wx * wx + wz * wz);
              const speed = (220 / (rXZ + 26)) * 0.62;
              const spin = tSec * speed * mw;
              const cSpin = Math.cos(spin);
              const sSpin = Math.sin(spin);
              const rx0 = wx * cSpin - wz * sSpin;
              const rz0 = wx * sSpin + wz * cSpin;
              wx = rx0;
              wz = rz0;
              wy += Math.sin(rXZ * 0.042 - tSec * 3.2) * 3.4 * s.spacing * mw;
            } else if (isPlanet) {
              const spin = tSec * 0.34 * mw;
              const cSpin = Math.cos(spin);
              const sSpin = Math.sin(spin);
              const rx0 = wx * cSpin - wz * sSpin;
              const rz0 = wx * sSpin + wz * cSpin;
              const tiltWobble = Math.sin(tSec * 0.9) * 0.045 * mw;
              wx = rx0;
              const ny = wy * Math.cos(tiltWobble) - rz0 * Math.sin(tiltWobble);
              const nz = wy * Math.sin(tiltWobble) + rz0 * Math.cos(tiltWobble);
              wy = ny;
              wz = nz;
            } else if (isHelix) {
              const spin = tSec * 0.42 * mw;
              const cSpin = Math.cos(spin);
              const sSpin = Math.sin(spin);
              const rx0 = wx * cSpin - wz * sSpin;
              const rz0 = wx * sSpin + wz * cSpin;
              const txWave = 1 + Math.sin(wy * 0.045 - tSec * 3.0) * 0.055 * mw;
              wx = rx0 * txWave;
              wz = rz0 * txWave;
            } else if (isSphere) {
              const spin = tSec * 0.24 * mw;
              const cSpin = Math.cos(spin);
              const sSpin = Math.sin(spin);
              const rx0 = wx * cSpin - wz * sSpin;
              const rz0 = wx * sSpin + wz * cSpin;
              const wobble = Math.sin(tSec * 0.75) * 0.04 * mw;
              wx = rx0;
              const ny = wy * Math.cos(wobble) - rz0 * Math.sin(wobble);
              const nz = rz0 * Math.cos(wobble) + wy * Math.sin(wobble);
              wy = ny;
              wz = nz;
            } else if (isTesseract) {
              const r3d = Math.sqrt(wx * wx + wy * wy + wz * wz);
              const hyperDir = r3d < 115 * s.spacing ? 1 : -1;
              const hyperScale = 1 + Math.sin(tSec * 1.9) * 0.095 * hyperDir * mw;
              const spin = tSec * 0.3 * mw;
              const cSpin = Math.cos(spin);
              const sSpin = Math.sin(spin);
              const rx0 = wx * cSpin - wz * sSpin;
              const rz0 = wx * sSpin + wz * cSpin;
              wx = rx0 * hyperScale;
              wz = rz0 * hyperScale;
              wy = wy * hyperScale + Math.sin(tSec * 1.45) * 4.5 * mw;
            } else if (isLayers) {
              const tier = Math.round(wy / (60 * s.spacing));
              wy += Math.sin(tSec * 2.1 + tier * 0.9 + wx * 0.015) * 3.6 * mw;
            } else if (isBrain) {
              const neuralWave = Math.sin(tSec * 2.6 - wy * 0.025 + Math.abs(wx) * 0.02);
              const pulse = 1 + (Math.sin(tSec * 1.5) * 0.022 + neuralWave * 0.016) * mw;
              wx *= pulse;
              wy *= pulse;
              wz *= pulse;
            } else if (isTimeline) {
              wy += Math.sin(tSec * 2.6 - wx * 0.022) * 5.2 * mw;
              wz += Math.cos(tSec * 1.8 - wx * 0.018) * 2.4 * mw;
            } else if (isClusters) {
              wx += Math.sin(tSec * 1.1 + n.phase * 6.28) * 3.8 * mw;
              wy += Math.cos(tSec * 0.95 + n.phase * 5.1) * 2.8 * mw;
              wz += Math.sin(tSec * 0.85 + n.phase * 4.3) * 3.8 * mw;
            } else if (isHeart) {
              const p1 = Math.max(0, Math.sin(tSec * 5.2));
              const p2 = Math.max(0, Math.sin(tSec * 5.2 - 1.15));
              const beat = (p1 * p1 * p1 * p1 * p1 * p1 * 0.088 + p2 * p2 * p2 * p2 * p2 * p2 * p2 * p2 * 0.052) * mw;
              const hScale = 1 + beat;
              const hSway = Math.sin(tSec * 0.72) * 0.14 * mw;
              const cH = Math.cos(hSway);
              const sH = Math.sin(hSway);
              const rx0 = wx * cH - wz * sH;
              const rz0 = wx * sH + wz * cH;
              wx = rx0 * hScale;
              wy = (wy + 10 * s.spacing) * hScale - 10 * s.spacing;
              wz = rz0 * hScale;
            } else if (isTornado) {
              const fracT = Math.min(1, Math.max(0, (195 * s.spacing - wy) / (390 * s.spacing)));
              const vSpin = tSec * (2.5 - fracT * 1.75) * mw;
              const cV = Math.cos(vSpin);
              const sV = Math.sin(vSpin);
              const rx0 = wx * cV - wz * sV;
              const rz0 = wx * sV + wz * cV;
              wx = rx0 + Math.sin(tSec * 1.3 + fracT * 4.2) * 6 * s.spacing * mw;
              wz = rz0 + Math.cos(tSec * 1.1 + fracT * 3.8) * 5 * s.spacing * mw;
              wy += Math.sin(tSec * 3.4 - fracT * 6.0) * 3.5 * s.spacing * mw;
            } else if (isTorus) {
              const majR = 148 * s.spacing;
              const rXZ = Math.sqrt(wx * wx + wz * wz) || 1;
              const polAng = tSec * 0.95 * mw;
              const cP = Math.cos(polAng);
              const sP = Math.sin(polAng);
              const dr = rXZ - majR;
              const ndr = dr * cP - wy * sP;
              const ndy = dr * sP + wy * cP;
              const rScale = (majR + ndr) / rXZ;
              const torAng = tSec * 0.28 * mw;
              const cT = Math.cos(torAng);
              const sT = Math.sin(torAng);
              const tx0 = wx * rScale;
              const tz0 = wz * rScale;
              wx = tx0 * cT - tz0 * sT;
              wy = ndy;
              wz = tx0 * sT + tz0 * cT;
            } else if (isPortal) {
              const pStyle = s.portalStyle || 'stargate';
              if (pStyle === 'rift') {
                wx += Math.sin(wy * 0.045 - tSec * 3.8) * 5.2 * s.spacing * mw;
                wz += Math.cos(tSec * 4.2 + n.phase * 6.28) * 6.5 * s.spacing * mw;
              } else if (pStyle === 'hyperring') {
                const spinG = tSec * 0.34 * mw;
                const cG = Math.cos(spinG);
                const sG = Math.sin(spinG);
                const rx0 = wx * cG - wz * sG;
                const rz0 = wx * sG + wz * cG;
                const tiltG = Math.sin(tSec * 0.48) * 0.14 * mw;
                const cTG = Math.cos(tiltG);
                const sTG = Math.sin(tiltG);
                wx = rx0;
                const ny = wy * cTG - rz0 * sTG;
                const nz = wy * sTG + rz0 * cTG;
                wy = ny;
                wz = nz;
              } else {
                const rXY = Math.sqrt(wx * wx + wy * wy);
                if (wz < -28 * s.spacing) {
                  const spinT = -tSec * 1.45 * mw;
                  const cPT = Math.cos(spinT);
                  const sPT = Math.sin(spinT);
                  const rx0 = wx * cPT - wy * sPT;
                  const ry0 = wx * sPT + wy * cPT;
                  wx = rx0;
                  wy = ry0;
                  wz += Math.sin(tSec * 3.8 + n.phase * 6.28) * 8 * s.spacing * mw;
                } else if (rXY < 167 * s.spacing) {
                  const spinA = -tSec * 0.55 * mw;
                  const cPA = Math.cos(spinA);
                  const sPA = Math.sin(spinA);
                  const rx0 = wx * cPA - wy * sPA;
                  const ry0 = wx * sPA + wy * cPA;
                  wx = rx0;
                  wy = ry0;
                  wz += Math.sin(rXY * 0.11 - tSec * 5.2) * 11 * s.spacing * mw;
                } else {
                  const spinR = tSec * 0.16 * mw;
                  const cPR = Math.cos(spinR);
                  const sPR = Math.sin(spinR);
                  const rx0 = wx * cPR - wy * sPR;
                  const ry0 = wx * sPR + wy * cPR;
                  wx = rx0;
                  wy = ry0;
                }
              }
            }
          }

          n.x = wx;
          n.y = wy;
          n.z = wz;
        }
      }

      // Gently track the selected node's live animated position so orbiting shapes never drift off-center
      if (selectedRef.current && keysRef.current.size === 0 && !dragRef.current.active) {
        const selNode = nodePositionsRef.current.get(selectedRef.current);
        if (selNode) {
          cam.targetFocusX = selNode.x;
          cam.targetFocusY = selNode.y;
          cam.targetFocusZ = selNode.z;
        }
      }

      // Draw pre-baked space environment backdrop in ONE hardware drawImage call (zero per-frame gradient math)
      const env: SpaceEnvironmentId = s.environment || 'nebula';
      const bgKey = `${s.theme}|${env}`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      if (!bgCacheRef.current || bgCacheRef.current.key !== bgKey) {
        bgCacheRef.current = {
          key: bgKey,
          canvas: getBackdropCanvas(palette.bg, palette.ambientGlow, env, palette.accent, palette.stops),
        };
      }
      ctx.drawImage(bgCacheRef.current.canvas, 0, 0, width, height);

      // Damped shock-shake from centered Hypernova detonations (zero motion sickness, pure IMAX weight)
      let shakeY = 0;
      let shakeP = 0;
      if (camShakeAmp > 0.0005 && !prefersReduced) {
        shakeY = FAST_SIN[((tSec * 46) * RAD_TO_LUT) & TRIG_MASK] * camShakeAmp;
        shakeP = FAST_COS[((tSec * 54) * RAD_TO_LUT) & TRIG_MASK] * camShakeAmp * 0.72;
        camShakeAmp *= Math.exp(-3.6 * dt);
      } else {
        camShakeAmp = 0;
      }

      const effYaw = cam.yaw + (prefersReduced ? 0 : tilt.x * 0.08) + shakeY;
      const effPitch = cam.pitch + (prefersReduced ? 0 : tilt.y * 0.05) + shakeP;
      const breathe = prefersReduced ? 1 : 0.94 + Math.sin(tSec * 1.1) * 0.06;
      const cosY = Math.cos(effYaw);
      const sinY = Math.sin(effYaw);
      const cosP = Math.cos(effPitch);
      const sinP = Math.sin(effPitch);
      const fov = Math.min(width, height) * 0.92 * s.fov;
      const halfW = width * 0.5;
      const halfH = height * 0.5;

      // Update spontaneous cosmic phenomena (synchronized to Play/Pause & hover slow-mo!)
      const cosmicDt = dt * hoverSimScale;
      if (!prefersReduced && cosmicDt > 0) {
        snCooldown -= cosmicDt;
        if (snCooldown <= 0) {
          triggerSupernova(false);
          const isCosmos = s.shape === 'blackhole' || s.shape === 'galaxy' || s.shape === 'planet';
          snCooldown = (isCosmos ? 6.5 : 8.5) + Math.random() * 5.0;
        }
        let anyAlive = false;
        for (let i = 0; i < MAX_SN; i++) {
          if (!snActive[i]) continue;
          snAge[i] += cosmicDt;
          if (snAge[i] >= snDur[i]) {
            snActive[i] = 0;
            if (shockIdx === i) shockIdx = -1;
          } else {
            anyAlive = true;
          }
        }
        if (!anyAlive) shockIdx = -1;

        cmCooldown -= cosmicDt;
        if (cmCooldown <= 0) {
          const slot = cmNext;
          cmNext = (cmNext + 1) % MAX_COMETS;
          const side = Math.random() < 0.5 ? -1 : 1;
          const vBand = Math.random() < 0.5 ? -1 : 1;
          cmActive[slot] = 1;
          // Route ambient comets cleanly around the upper/lower backdrop perimeter (never slashing across the model!)
          cmX[slot] = side * (780 + Math.random() * 440);
          cmY[slot] = vBand * (250 + Math.random() * 260);
          cmZ[slot] = -520 - Math.random() * 480;
          const speed = 640 + Math.random() * 480;
          cmVX[slot] = -side * speed;
          cmVY[slot] = -vBand * (0.08 + Math.random() * 0.14) * speed;
          cmVZ[slot] = (Math.random() - 0.5) * speed * 0.16;
          cmAge[slot] = 0;
          cmDur[slot] = 1.9 + Math.random() * 1.1;
          cmColorIdx[slot] = Math.floor(Math.random() * PALETTE_BUCKETS);
          cmCooldown = 3.8 + Math.random() * 4.2;
        }
        for (let i = 0; i < MAX_COMETS; i++) {
          if (!cmActive[i]) continue;
          cmAge[i] += cosmicDt;
          cmX[i] += cmVX[i] * cosmicDt;
          cmY[i] += cmVY[i] * cosmicDt;
          cmZ[i] += cmVZ[i] * cosmicDt;
          if (cmAge[i] >= cmDur[i]) cmActive[i] = 0;
        }
      }

      // 1. Futuristic Animated Space Environments (100+ FPS batched GPU geometry)
      const starStep = isMobile || lowPerfMode ? 2 : 1;
      if (env === 'cybergrid') {
        const floorY = 315 * s.spacing;
        const gridHalf = 960;
        const gridStep = 120;
        const panOffX = ((cam.focusX % gridStep) + gridStep) % gridStep;
        const panOffZ = ((cam.focusZ % gridStep) + gridStep) % gridStep;

        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 0.85;
        ctx.globalAlpha = 0.22;
        ctx.beginPath();
        for (let g = -gridHalf; g <= gridHalf; g += gridStep) {
          const xLine = g - panOffX;
          const zStart = -gridHalf;
          const zEnd = gridHalf;
          // Project line along Z
          const dy = floorY - cam.focusY;
          const rx1 = xLine * cosY - zStart * sinY;
          const rz1a = xLine * sinY + zStart * cosY;
          const ry1 = dy * cosP - rz1a * sinP;
          const rz1 = dy * sinP + rz1a * cosP + cam.distance;

          const rx2 = xLine * cosY - zEnd * sinY;
          const rz2a = xLine * sinY + zEnd * cosY;
          const ry2 = dy * cosP - rz2a * sinP;
          const rz2 = dy * sinP + rz2a * cosP + cam.distance;

          if (rz1 > 40 && rz2 > 40) {
            ctx.moveTo(halfW + (rx1 * fov) / rz1, halfH + (ry1 * fov) / rz1);
            ctx.lineTo(halfW + (rx2 * fov) / rz2, halfH + (ry2 * fov) / rz2);
          } else if (rz1 > 40 || rz2 > 40) {
            const tClip = (45 - rz1) / (rz2 - rz1);
            const cx0 = rx1 + (rx2 - rx1) * tClip;
            const cy0 = ry1 + (ry2 - ry1) * tClip;
            const sxClip = halfW + (cx0 * fov) / 45;
            const syClip = halfH + (cy0 * fov) / 45;
            if (rz2 > 40) {
              ctx.moveTo(sxClip, syClip);
              ctx.lineTo(halfW + (rx2 * fov) / rz2, halfH + (ry2 * fov) / rz2);
            } else {
              ctx.moveTo(halfW + (rx1 * fov) / rz1, halfH + (ry1 * fov) / rz1);
              ctx.lineTo(sxClip, syClip);
            }
          }

          // Project line along X
          const zLine = g - panOffZ;
          const rx3 = -gridHalf * cosY - zLine * sinY;
          const rz3a = -gridHalf * sinY + zLine * cosY;
          const ry3 = dy * cosP - rz3a * sinP;
          const rz3 = dy * sinP + rz3a * cosP + cam.distance;

          const rx4 = gridHalf * cosY - zLine * sinY;
          const rz4a = gridHalf * sinY + zLine * cosY;
          const ry4 = dy * cosP - rz4a * sinP;
          const rz4 = dy * sinP + rz4a * cosP + cam.distance;

          if (rz3 > 40 && rz4 > 40) {
            ctx.moveTo(halfW + (rx3 * fov) / rz3, halfH + (ry3 * fov) / rz3);
            ctx.lineTo(halfW + (rx4 * fov) / rz4, halfH + (ry4 * fov) / rz4);
          } else if (rz3 > 40 || rz4 > 40) {
            const tClip = (45 - rz3) / (rz4 - rz3);
            const cx0 = rx3 + (rx4 - rx3) * tClip;
            const cy0 = ry3 + (ry4 - ry3) * tClip;
            const sxClip = halfW + (cx0 * fov) / 45;
            const syClip = halfH + (cy0 * fov) / 45;
            if (rz4 > 40) {
              ctx.moveTo(sxClip, syClip);
              ctx.lineTo(halfW + (rx4 * fov) / rz4, halfH + (ry4 * fov) / rz4);
            } else {
              ctx.moveTo(halfW + (rx3 * fov) / rz3, halfH + (ry3 * fov) / rz3);
              ctx.lineTo(sxClip, syClip);
            }
          }
        }
        ctx.stroke();

        // Concentric holographic tactical radar rings + rotating sweep vector on floor plane
        const dyFloor = floorY - cam.focusY;
        const sweep = prefersReduced ? 0 : tSec * 0.45;
        ctx.strokeStyle = palette.stops[0] || palette.accent;
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.28;
        ctx.beginPath();
        for (let rIdx = 1; rIdx <= 3; rIdx++) {
          const ringR = rIdx * 240;
          let started = false;
          for (let seg = 0; seg <= 36; seg++) {
            const aLut = (((seg / 36) * TRIG_N) | 0) & TRIG_MASK;
            const wx = FAST_COS[aLut] * ringR - cam.focusX;
            const wz = FAST_SIN[aLut] * ringR - cam.focusZ;
            const rx = wx * cosY - wz * sinY;
            const rz1 = wx * sinY + wz * cosY;
            const ry = dyFloor * cosP - rz1 * sinP;
            const rz = dyFloor * sinP + rz1 * cosP + cam.distance;
            if (rz <= 45) {
              started = false;
              continue;
            }
            const sx = halfW + (rx * fov) / rz;
            const sy = halfH + (ry * fov) / rz;
            if (!started) {
              ctx.moveTo(sx, sy);
              started = true;
            } else {
              ctx.lineTo(sx, sy);
            }
          }
        }
        // Rotating scanner beam
        const bx0 = -cam.focusX;
        const bz0 = -cam.focusZ;
        const swLut = ((sweep * RAD_TO_LUT) | 0) & TRIG_MASK;
        const bx1 = FAST_COS[swLut] * 720 - cam.focusX;
        const bz1 = FAST_SIN[swLut] * 720 - cam.focusZ;
        const rxb0 = bx0 * cosY - bz0 * sinY;
        const rzb0a = bx0 * sinY + bz0 * cosY;
        const ryb0 = dyFloor * cosP - rzb0a * sinP;
        const rzb0 = dyFloor * sinP + rzb0a * cosP + cam.distance;
        const rxb1 = bx1 * cosY - bz1 * sinY;
        const rzb1a = bx1 * sinY + bz1 * cosY;
        const ryb1 = dyFloor * cosP - rzb1a * sinP;
        const rzb1 = dyFloor * sinP + rzb1a * cosP + cam.distance;
        if (rzb0 > 45 && rzb1 > 45) {
          ctx.moveTo(halfW + (rxb0 * fov) / rzb0, halfH + (ryb0 * fov) / rzb0);
          ctx.lineTo(halfW + (rxb1 * fov) / rzb1, halfH + (ryb1 * fov) / rzb1);
        }
        ctx.stroke();
      } else if (env === 'warp') {
        // High-speed 3D hyperspace starlight streaks (2 batched GPU passes)
        const wStep = isMobile || lowPerfMode ? 2 : 1;
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = palette.accent;
        ctx.globalAlpha = 0.42;
        ctx.beginPath();
        for (let i = 0; i < WARP_COUNT; i += wStep) {
          if (!prefersReduced) {
            warpZ[i] -= warpSpeed[i] * dt * hoverSimScale;
            if (warpZ[i] < 45) warpZ[i] += 1500;
          }
          const zNow = warpZ[i];
          const zTail = zNow + (prefersReduced ? 35 : warpSpeed[i] * (0.045 + 0.04 * hoverSimScale));
          const s1 = fov / zNow;
          const s2 = fov / zTail;
          const sx1 = halfW + warpX[i] * s1;
          const sy1 = halfH + warpY[i] * s1;
          const sx2 = halfW + warpX[i] * s2;
          const sy2 = halfH + warpY[i] * s2;
          if (i % 3 !== 0) {
            ctx.moveTo(sx2, sy2);
            ctx.lineTo(sx1, sy1);
          }
        }
        ctx.stroke();

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.35;
        ctx.globalAlpha = 0.65;
        ctx.beginPath();
        for (let i = 0; i < WARP_COUNT; i += wStep * 3) {
          const zNow = warpZ[i];
          const zTail = zNow + (prefersReduced ? 35 : warpSpeed[i] * 0.075);
          const s1 = fov / zNow;
          const s2 = fov / zTail;
          ctx.moveTo(halfW + warpX[i] * s2, halfH + warpY[i] * s2);
          ctx.lineTo(halfW + warpX[i] * s1, halfH + warpY[i] * s1);
        }
        ctx.stroke();
      } else if (env === 'solar') {
        // Distant blazing eclipse corona halo + streaming solar wind motes
        const sunX = width * 0.82 - effYaw * 48;
        const sunY = height * 0.2 - effPitch * 36;
        const sunSprite = getGlowSprite(glowCacheRef.current, '#FBBF24');
        const sr = Math.min(width, height) * 0.28;
        ctx.globalAlpha = 0.34;
        ctx.drawImage(sunSprite, sunX - sr, sunY - sr, sr * 2, sr * 2);

        if (!prefersReduced) {
          ctx.fillStyle = '#FDE68A';
          ctx.globalAlpha = 0.36;
          for (let i = 0; i < 42; i++) {
            const p = (tSec * (0.08 + (i % 5) * 0.02) + i * 0.19) % 1;
            const sx = width * (1.05 - p * 1.15);
            const sy = height * (0.05 + (i / 42) * 0.9 + FAST_SIN[((tSec + i) * RAD_TO_LUT) & TRIG_MASK] * 0.03);
            ctx.fillRect((sx - 1) | 0, (sy - 1) | 0, 2, 1);
          }
        }
      } else if (env === 'nebula') {
        // Multi-hue cosmic nebula dust clouds & drifting stardust wisps (zero per-frame allocations)
        const nebColorA = palette.stops[0] || palette.accent;
        const nebColorB = palette.stops[palette.stops.length > 2 ? 2 : 1] || '#818CF8';
        const yawOffA = effYaw * 60;
        const pitchOffA = effPitch * 45;
        ctx.fillStyle = nebColorA;
        ctx.globalAlpha = 0.22;
        for (let i = 0; i < 48; i++) {
          const drift = prefersReduced ? 0 : FAST_SIN[((tSec * 0.25 + i) * RAD_TO_LUT) & TRIG_MASK] * 14;
          const nx = (((NEBULA_X[i] * width + drift - yawOffA) % width) + width) % width;
          const ny = (((NEBULA_Y[i] * height - pitchOffA) % height) + height) % height;
          ctx.fillRect(nx | 0, ny | 0, 2, 2);
        }

        const yawOffB = effYaw * 80;
        const pitchOffB = effPitch * 55;
        ctx.fillStyle = nebColorB;
        ctx.globalAlpha = 0.2;
        for (let i = 48; i < NEBULA_COUNT; i++) {
          const drift = prefersReduced ? 0 : FAST_COS[((tSec * 0.22 + i) * RAD_TO_LUT) & TRIG_MASK] * 14;
          const nx = (((NEBULA_X[i] * width + drift - yawOffB) % width) + width) % width;
          const ny = (((NEBULA_Y[i] * height - pitchOffB) % height) + height) % height;
          ctx.fillRect(nx | 0, ny | 0, 2.5, 2.5);
        }
      }

      // Crisp 3D parallax starfield (4 batched alpha passes)
      if (s.showGrid || env !== 'void') {
        starBucketCount.fill(0);
        for (let b = 0; b < 4; b++) {
          starTwinkle[b] = prefersReduced ? 0.34 : 0.24 + 0.16 * Math.sin(tSec * 1.7 + b * 1.57);
        }
        for (let i = 0; i < stars.length; i += starStep) {
          const st = stars[i];
          const rx = st.x * cosY - st.z * sinY;
          const rz1 = st.x * sinY + st.z * cosY;
          const ry = st.y * cosP - rz1 * sinP;
          const rz = st.y * sinP + rz1 * cosP + 1250;
          if (rz <= 60) continue;
          const sc = fov / rz;
          const sx = halfW + rx * sc;
          const sy = halfH + ry * sc;
          if (sx < -4 || sx > width + 4 || sy < -4 || sy > height + 4) continue;
          const b = st.bucket;
          const c = starBucketCount[b];
          if (c < 80) {
            starBucketX[b][c] = sx;
            starBucketY[b][c] = sy;
            starBucketS[b][c] = Math.max(1, st.r * sc * 1.45);
            starBucketCount[b] = c + 1;
          }
        }
        ctx.fillStyle = env === 'cybergrid' ? '#BAE6FD' : env === 'solar' ? '#FEF3C7' : '#E2E8F0';
        for (let b = 0; b < 4; b++) {
          const count = starBucketCount[b];
          if (count === 0) continue;
          ctx.globalAlpha = starTwinkle[b];
          const xs = starBucketX[b];
          const ys = starBucketY[b];
          const ss = starBucketS[b];
          for (let j = 0; j < count; j++) {
            const sz = ss[j];
            const hs = sz * 0.5;
            ctx.fillRect((xs[j] - hs) | 0, (ys[j] - hs) | 0, sz, sz);
          }
        }
        ctx.globalAlpha = 1;
      }

      // 1b. Distant rotating Pulsar beacons (twin delicate volumetric lighthouse beams in deep space)
      if (!prefersReduced && env !== 'cybergrid') {
        for (let p = 0; p < 2; p++) {
          const pxW = pulsarX[p];
          const pyW = pulsarY[p];
          const pzW = pulsarZ[p];
          const rx = pxW * cosY - pzW * sinY;
          const rz1 = pxW * sinY + pzW * cosY;
          const ry = pyW * cosP - rz1 * sinP;
          const rz = pyW * sinP + rz1 * cosP + 1320;
          if (rz <= 80) continue;
          const sc = fov / rz;
          const sx = halfW + rx * sc;
          const sy = halfH + ry * sc;
          if (sx < -120 || sx > width + 120 || sy < -120 || sy > height + 120) continue;
          const spinLut = ((tSec * pulsarSpeed[p] + p * 1.8) * RAD_TO_LUT) & TRIG_MASK;
          const bx = FAST_COS[spinLut] * 115 * sc;
          const by = FAST_SIN[spinLut] * 115 * sc;
          const pColor = paletteBuckets[(p * 5 + 1) % PALETTE_BUCKETS] || palette.accent;
          const pulse = 0.22 + 0.16 * Math.abs(FAST_SIN[((tSec * 4.2 + p) * RAD_TO_LUT) & TRIG_MASK]);
          ctx.globalAlpha = pulse;
          ctx.strokeStyle = pColor;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(sx - bx, sy - by);
          ctx.lineTo(sx + bx, sy + by);
          ctx.stroke();
          ctx.globalAlpha = pulse * 0.85;
          const pspr = getGlowSprite(glowCacheRef.current, pColor);
          const pr = Math.max(8, 28 * sc);
          ctx.drawImage(pspr, sx - pr, sy - pr, pr * 2, pr * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.globalAlpha = Math.min(0.9, pulse * 2.2);
          ctx.fillRect((sx - 1) | 0, (sy - 1) | 0, 2, 2);
        }
        ctx.globalAlpha = 1;
      }

      // 1c. 3D Shooting Comets / Relativistic Bolides slicing across the backdrop
      if (!prefersReduced) {
        const cmTailSec = 0.16;
        for (let i = 0; i < MAX_COMETS; i++) {
          if (!cmActive[i]) continue;
          const lifeFrac = cmAge[i] / cmDur[i];
          const fade = Math.sin(lifeFrac * Math.PI);
          if (fade <= 0.02) continue;
          const hx = cmX[i];
          const hy = cmY[i];
          const hz = cmZ[i];
          const rxh = hx * cosY - hz * sinY;
          const rz1h = hx * sinY + hz * cosY;
          const ryh = hy * cosP - rz1h * sinP;
          const rzh = hy * sinP + rz1h * cosP + 1150;
          if (rzh <= 60) continue;
          const sch = fov / rzh;
          const sxh = halfW + rxh * sch;
          const syh = halfH + ryh * sch;

          const tx = hx - cmVX[i] * cmTailSec;
          const ty = hy - cmVY[i] * cmTailSec;
          const tz = hz - cmVZ[i] * cmTailSec;
          const rxt = tx * cosY - tz * sinY;
          const rz1t = tx * sinY + tz * cosY;
          const ryt = ty * cosP - rz1t * sinP;
          const rzt = ty * sinP + rz1t * cosP + 1150;
          if (rzt <= 60) continue;
          const sct = fov / rzt;
          const sxt = halfW + rxt * sct;
          const syt = halfH + ryt * sct;

          const col = paletteBuckets[cmColorIdx[i]] || '#BAE6FD';
          // Outer chromatic plasma trail
          ctx.globalAlpha = fade * 0.42;
          ctx.strokeStyle = col;
          ctx.lineWidth = Math.max(1.2, 2.4 * sch);
          ctx.beginPath();
          ctx.moveTo(sxt, syt);
          ctx.lineTo(sxh, syh);
          ctx.stroke();

          // White-hot inner ionized core streak
          ctx.globalAlpha = fade * 0.85;
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = Math.max(0.7, 1.1 * sch);
          ctx.beginPath();
          ctx.moveTo((sxh + sxt) * 0.5, (syh + syt) * 0.5);
          ctx.lineTo(sxh, syh);
          ctx.stroke();

          const hSpr = getGlowSprite(glowCacheRef.current, col);
          const hr = Math.max(5, 16 * sch);
          ctx.globalAlpha = fade * 0.72;
          ctx.drawImage(hSpr, sxh - hr, syh - hr, hr * 2, hr * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.globalAlpha = fade * 0.95;
          ctx.fillRect((sxh - 1) | 0, (syh - 1) | 0, 2, 2);
        }
        ctx.globalAlpha = 1;
      }

      // 2. Decorative 3D structure (zero heap allocations per frame + 12-bucket batched draw)
      if (s.showStructure) {
        const pStep = isMobile || lowPerfMode ? 2 : 1;
        partCounts.fill(0);
        filCounts.fill(0);
        pool.projOk.fill(0);

        const fx = cam.focusX;
        const fy = cam.focusY;
        const fz = cam.focusZ;
        const dist = cam.distance;
        const drawMorphTrails = mp < 0.96 && !prefersReduced;
        const morphActive = mp < 1;
        const animActive = !prefersReduced && needsAnim && (!isSimFrozen || pStep !== prevPStep || !pool.settled);
        const needsSync = morphActive || !pool.settled || animActive;
        const sp = s.spacing;
        const morphWeight = morphActive ? eased : 1;

        // Hoist numeric variant codes & all frame-constant trig outside the 9,000-particle loop
        const rawBh = s.blackHoleStyle || 'supermassive';
        const bhCode =
          rawBh === 'quasar'
            ? 1
            : rawBh === 'kerr'
              ? 2
              : rawBh === 'schwarzschild'
                ? 3
                : rawBh === 'lens'
                  ? 4
                  : rawBh === 'abyssal' || rawBh === 'void'
                    ? 5
                    : 0;
        const atomCode =
          s.atomStyle === 'fusion'
            ? 3
            : s.atomStyle === 'quantum'
              ? 1
              : s.atomStyle === 'rutherford'
                ? 2
                : 0;
        const planetCode =
          s.planetStyle === 'dyson' ? 3 : s.planetStyle === 'binary' ? 2 : s.planetStyle === 'jupiter' ? 1 : 0;
        const portalCode = s.portalStyle === 'rift' ? 2 : s.portalStyle === 'hyperring' ? 1 : 0;

        const sp5 = 5 * sp;
        const sp6 = 6 * sp;
        const sp22 = 22 * sp;
        const sp36 = 36 * sp;
        const sp58 = 58 * sp;
        const sp60Inv = 1 / (60 * sp);
        const sp64 = 64 * sp;
        const sp84 = 84 * sp;
        const sp92 = 92 * sp;
        const sp112 = 112 * sp;
        const sp115 = 115 * sp;
        const sp165 = 165 * sp;
        const sp305 = 305 * sp;

        const tSec034 = tSec * 0.34;
        const tSec042 = tSec * 0.42;
        const tSec11 = tSec * 1.1;
        const tSec18 = tSec * 1.8;
        const tSec21 = tSec * 2.1;
        const tSec26 = tSec * 2.6;
        const tSec28 = tSec * 2.8;
        const tSec30 = tSec * 3.0;
        const tSec32 = tSec * 3.2;
        const tSec38 = tSec * 3.8;
        const tSec42 = tSec * 4.2;
        const tSec45 = tSec * 4.5;
        const tSec48 = tSec * 4.8;
        const tSec52 = tSec * 5.2;

        const qTwistLut = ((tSec * 4.4 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cQTwist = FAST_COS[qTwistLut];
        const sQTwist = FAST_SIN[qTwistLut];

        const fusSpinLut = ((tSec * 0.95 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cFusSpin = FAST_COS[fusSpinLut];
        const sFusSpin = FAST_SIN[fusSpinLut];

        const helixSpinLut = ((tSec * 0.42 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cHelixSpin = FAST_COS[helixSpinLut];
        const sHelixSpin = FAST_SIN[helixSpinLut];

        const sphSpinLut = ((tSec * 0.24 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cSphSpin = FAST_COS[sphSpinLut];
        const sSphSpin = FAST_SIN[sphSpinLut];
        const sphWobble = Math.sin(tSec * 0.75) * 0.04 * morphWeight;
        const cSphWob = Math.cos(sphWobble);
        const sSphWob = Math.sin(sphWobble);

        const plWobble = Math.sin(tSec * 0.9) * 0.045 * morphWeight;
        const cPlWob = Math.cos(plWobble);
        const sPlWob = Math.sin(plWobble);

        const tessSpinLut = ((tSec * 0.3 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cTessSpin = FAST_COS[tessSpinLut];
        const sTessSpin = FAST_SIN[tessSpinLut];
        const tessHyperAmp = Math.sin(tSec * 1.9) * 0.095 * morphWeight;
        const tessLevY = Math.sin(tSec * 1.45) * 4.5 * morphWeight;

        const brainBase = Math.sin(tSec * 1.5) * 0.022;
        const clCosBase = tSec * 0.9;
        const clCosZBase = tSec * 0.95;

        // Hoisted LUT-based animation constants for Heart, Tornado, Torus & Portal
        const hLub = Math.max(0, FAST_SIN[((tSec * 5.2) * RAD_TO_LUT) & TRIG_MASK]);
        const hDub = Math.max(0, FAST_SIN[((tSec * 5.2 - 1.15) * RAD_TO_LUT) & TRIG_MASK]);
        const hLub2 = hLub * hLub;
        const hDub2 = hDub * hDub;
        const hDub4 = hDub2 * hDub2;
        const heartBeatAmp = (hLub2 * hLub2 * hLub2 * 0.088 + hDub4 * hDub4 * 0.052) * morphWeight;
        const heartSwayLut = ((Math.sin(tSec * 0.72) * 0.14 * morphWeight) * RAD_TO_LUT) & TRIG_MASK;
        const cHeartSway = FAST_COS[heartSwayLut];
        const sHeartSway = FAST_SIN[heartSwayLut];
        const sp10 = 10 * sp;
        const sp28 = 28 * sp;
        const sp148 = 148 * sp;
        const sp167Sq = (167 * sp) * (167 * sp);
        const sp195 = 195 * sp;
        const sp292Inv = 1 / (292 * sp);
        const sp390Inv = 1 / (390 * sp);

        const torPolLut = ((tSec * 0.95 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cTorPol = FAST_COS[torPolLut];
        const sTorPol = FAST_SIN[torPolLut];
        const torSpinLut = ((tSec * 0.28 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cTorSpin = FAST_COS[torSpinLut];
        const sTorSpin = FAST_SIN[torSpinLut];

        const portRingLut = ((tSec * 0.16 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cPortRing = FAST_COS[portRingLut];
        const sPortRing = FAST_SIN[portRingLut];
        const portApLut = ((-tSec * 0.55 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cPortAp = FAST_COS[portApLut];
        const sPortAp = FAST_SIN[portApLut];
        const portTunLut = ((-tSec * 1.45 * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
        const cPortTun = FAST_COS[portTunLut];
        const sPortTun = FAST_SIN[portTunLut];
        const portFlow = tSec * 0.42 * morphWeight;
        const tSec13 = tSec * 1.3;
        const tSec34 = tSec * 3.4;

        const sp105 = 10.5 * sp;
        const sp32 = 3.2 * sp;
        const sp292 = 292 * sp;
        const sp115Sq = sp115 * sp115;

        // Precompute spin-rate factors outside the 9,000-particle loop to save 3-4 mults per pixel
        const tLutMw = tSec * morphWeight * RAD_TO_LUT;
        const bhSpinK0 = tLutMw * 260 * 1.15;
        const bhSpinK1 = tLutMw * 250 * 0.98;
        const bhSpinK2In = tLutMw * 255 * 1.85;
        const bhSpinK2Out = tLutMw * 255 * 1.05;
        const bhSpinK3Disk = tLutMw * 240 * 1.08;
        const bhSpinK3Halo = tLutMw * 240 * 0.48;
        const bhSpinK4 = tLutMw * 180 * 0.68;
        const bhSpinK5 = tLutMw * 260 * 1.18;
        const atomSpinK2 = tLutMw * 240 * 0.62;
        const atomSpinKBohr = tLutMw * 260 * 0.56;
        const galSpinK = tLutMw * 220 * 0.62;
        const plRingSpinK = tLutMw * 260 * 0.42;

        // Hoist supernova shockwave scalars outside the 9,000-particle loop (~100k ops saved/frame!)
        let shActive = false;
        let shPosX = 0;
        let shPosY = 0;
        let shPosZ = 0;
        let shRad = 0;
        let shShellW = 0;
        let shShellWInv = 0;
        let shMaxSpan = 0;
        let shMaxSpan2 = 0;
        let shMinR2 = 0.25;
        let shWaveAmp = 0;
        if (shockIdx >= 0 && !prefersReduced) {
          const snF = snAge[shockIdx] / snDur[shockIdx];
          if (snF > 0 && snF < 0.72) {
            const snSc = snScale[shockIdx];
            shActive = true;
            shPosX = snX[shockIdx];
            shPosY = snY[shockIdx];
            shPosZ = snZ[shockIdx];
            shRad = snF * 480 * snSc;
            shShellW = 58 * snSc;
            shShellWInv = 1 / shShellW;
            shMaxSpan = shRad + shShellW;
            shMaxSpan2 = shMaxSpan * shMaxSpan;
            const minR = shRad - shShellW;
            shMinR2 = minR > 0 ? minR * minR : 0.25;
            shWaveAmp = (1 - snF / 0.72) * 26 * snSc;
          }
        }

        const minXClip = -12;
        const maxXClip = width + 12;
        const minYClip = -12;
        const maxYClip = height + 12;

        for (let i = 0; i < POOL_SIZE; i += pStep) {
          if (drawMorphTrails) {
            if (pool.projOk[i]) {
              pool.prevProjX[i] = pool.projX[i];
              pool.prevProjY[i] = pool.projY[i];
              pool.prevProjOk[i] = 1;
            } else {
              pool.prevProjOk[i] = 0;
            }
          }

          let wx: number;
          let wy: number;
          let wz: number;
          let ct: number;
          if (morphActive) {
            const lx = (pool.fromX[i] + (pool.toX[i] - pool.fromX[i]) * eased) * burstScale;
            const ly = (pool.fromY[i] + (pool.toY[i] - pool.fromY[i]) * eased) * burstScale;
            const lz = (pool.fromZ[i] + (pool.toZ[i] - pool.fromZ[i]) * eased) * burstScale;
            wx = lx * cSwirl - lz * sSwirl;
            wy = ly;
            wz = lx * sSwirl + lz * cSwirl;
            ct = pool.fromT[i] + (pool.toT[i] - pool.fromT[i]) * eased;
          } else if (animActive) {
            wx = pool.toX[i];
            wy = pool.toY[i];
            wz = pool.toZ[i];
            ct = pool.toT[i];
          } else {
            // Simulation is paused and settled: read exact frozen frame directly with zero trig/sqrt overhead!
            wx = pool.curX[i];
            wy = pool.curY[i];
            wz = pool.curZ[i];
            ct = pool.curT[i];
          }

          if (animActive) {
            if (isBlackHole) {
              const rXZ = Math.sqrt(wx * wx + wz * wz);
              if (bhCode === 1) {
                if ((wy < 0 ? -wy : wy) > sp64 && rXZ < sp58) {
                  const dir = wy > 0 ? 1 : -1;
                  const absY = wy > 0 ? wy : -wy;
                  const flow = ((absY - sp64 + tSec * 310 * sp) % sp305) + sp64;
                  wy = dir * flow;
                  const whip = FAST_SIN[((tSec52 + flow * 0.032) * RAD_TO_LUT) & TRIG_MASK] * 5.5 * sp;
                  const rx0 = wx * cQTwist - wz * sQTwist + whip;
                  const rz0 = wx * sQTwist + wz * cQTwist;
                  wx = rx0;
                  wz = rz0;
                } else if (rXZ > 4) {
                  const lut = ((bhSpinK1 / (rXZ + 35)) | 0) & TRIG_MASK;
                  const cSpin = FAST_COS[lut];
                  const sSpin = FAST_SIN[lut];
                  const rx0 = wx * cSpin - wz * sSpin;
                  const rz0 = wx * sSpin + wz * cSpin;
                  wx = rx0;
                  wz = rz0;
                  wy += FAST_SIN[((tSec48 + rXZ * 0.05) * RAD_TO_LUT) & TRIG_MASK] * 2.6 * sp;
                }
              } else if (bhCode === 2) {
                const innerVortex = rXZ < sp165;
                const lut = (((innerVortex ? bhSpinK2In : bhSpinK2Out) / (rXZ + 32)) | 0) & TRIG_MASK;
                const cSpin = FAST_COS[lut];
                const sSpin = FAST_SIN[lut];
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                wx = rx0;
                wz = rz0;
                wy += FAST_SIN[((tSec28 + (i % 12) * 0.5) * RAD_TO_LUT) & TRIG_MASK] * (innerVortex ? 4.8 : 2.5) * sp;
              } else if (bhCode === 3) {
                const r3d = Math.sqrt(wx * wx + wy * wy + wz * wz);
                const absY = wy < 0 ? -wy : wy;
                const inDisk = absY < sp5;
                if (!inDisk && r3d > sp92 && Math.abs(r3d - sp84) >= sp6) {
                  const infallPhase = (tSec034 + (i % 89) * 0.0112) % 1;
                  const pull = 1 - infallPhase * 0.58 * morphWeight;
                  wx *= pull;
                  wy *= pull;
                  wz *= pull;
                }
                const lut = (((inDisk ? bhSpinK3Disk : bhSpinK3Halo) / (rXZ + 36)) | 0) & TRIG_MASK;
                const cSpin = FAST_COS[lut];
                const sSpin = FAST_SIN[lut];
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                wx = rx0;
                wz = rz0;
              } else if (bhCode === 4) {
                const lut = ((((i & 1) === 0 ? bhSpinK4 : -bhSpinK4) / (rXZ + 45)) | 0) & TRIG_MASK;
                const cSpin = FAST_COS[lut];
                const sSpin = FAST_SIN[lut];
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                const shimmer = 1 + FAST_SIN[((tSec45 + i * 0.035) * RAD_TO_LUT) & TRIG_MASK] * 0.03 * morphWeight;
                wx = rx0 * shimmer;
                wy *= shimmer;
                wz = rz0 * shimmer;
              } else if (bhCode === 5) {
                const drain = (tSec042 + (i % 73) * 0.0137) % 1;
                const pull = 1 - drain * 0.46 * morphWeight;
                wx *= pull;
                wz *= pull;
                wy -= drain * sp36 * morphWeight;
                const lut = ((bhSpinK5 / (rXZ * pull + 32)) | 0) & TRIG_MASK;
                const cSpin = FAST_COS[lut];
                const sSpin = FAST_SIN[lut];
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                wx = rx0;
                wz = rz0;
              } else if (rXZ > 4) {
                const lut = ((bhSpinK0 / (rXZ + 34)) | 0) & TRIG_MASK;
                const cSpin = FAST_COS[lut];
                const sSpin = FAST_SIN[lut];
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                wx = rx0;
                wz = rz0;
                wy += FAST_SIN[((tSec42 + rXZ * 0.042) * RAD_TO_LUT) & TRIG_MASK] * 2.6 * sp * morphWeight;
              }
            } else if (isAtom) {
              const rXZ = Math.sqrt(wx * wx + wz * wz);
              if (atomCode === 3) {
                const rx0 = wx * cFusSpin - wz * sFusSpin;
                const rz0 = wx * sFusSpin + wz * cFusSpin;
                const pinch = 1 + FAST_SIN[((tSec38 + Math.atan2(rz0, rx0) * 6) * RAD_TO_LUT) & TRIG_MASK] * 0.035 * morphWeight;
                wx = rx0 * pinch;
                wy *= pinch;
                wz = rz0 * pinch;
              } else if (atomCode === 1) {
                const lobeWave = FAST_SIN[((tSec32 + i * 0.04 + rXZ * 0.03) * RAD_TO_LUT) & TRIG_MASK];
                const qScale = 1 + lobeWave * 0.048 * morphWeight;
                wx *= qScale;
                wy = wy * qScale + lobeWave * 2.6 * morphWeight;
                wz *= qScale;
              } else if (atomCode === 2) {
                const lut = ((atomSpinK2 / (rXZ + 35)) | 0) & TRIG_MASK;
                const cSpin = FAST_COS[lut];
                const sSpin = FAST_SIN[lut];
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                wx = rx0;
                wz = rz0;
              } else if (rXZ > 24) {
                const shellDir = (Math.round(rXZ / 55) & 1) === 0 ? 1 : -1;
                const lut = (((shellDir * atomSpinKBohr) / (rXZ + 25)) | 0) & TRIG_MASK;
                const cSpin = FAST_COS[lut];
                const sSpin = FAST_SIN[lut];
                const rx0 = wx * cSpin - wz * sSpin;
                const rz0 = wx * sSpin + wz * cSpin;
                wx = rx0;
                wz = rz0;
              }
            } else if (isGalaxy) {
              const rXZ = Math.sqrt(wx * wx + wz * wz);
              const lut = ((galSpinK / (rXZ + 26)) | 0) & TRIG_MASK;
              const cSpin = FAST_COS[lut];
              const sSpin = FAST_SIN[lut];
              const rx0 = wx * cSpin - wz * sSpin;
              const rz0 = wx * sSpin + wz * cSpin;
              const wave = FAST_SIN[((rXZ * 0.042 - tSec32) * RAD_TO_LUT) & TRIG_MASK];
              const surge = 1 + wave * 0.02 * morphWeight;
              wx = rx0 * surge;
              wz = rz0 * surge;
              wy += wave * 3.8 * sp * morphWeight;
            } else if (isPlanet) {
              let lut: number;
              if (planetCode === 2 || planetCode === 3) {
                // Binary exoplanets & Dyson megastructure rotate cleanly as a rigid cosmic system!
                lut = ((tLutMw * 0.34) | 0) & TRIG_MASK;
              } else {
                const rXZ = Math.sqrt(wx * wx + wz * wz);
                const isRing = (wy < 0 ? -wy : wy) < sp22 && rXZ > sp112;
                lut = isRing
                  ? ((plRingSpinK / (rXZ + 40)) | 0) & TRIG_MASK
                  : ((tLutMw * (0.34 + FAST_COS[((wy * 0.03) * RAD_TO_LUT) & TRIG_MASK] * 0.08)) | 0) & TRIG_MASK;
              }
              const cSpin = FAST_COS[lut];
              const sSpin = FAST_SIN[lut];
              const rx0 = wx * cSpin - wz * sSpin;
              const rz0 = wx * sSpin + wz * cSpin;
              wx = rx0;
              const ny = wy * cPlWob - rz0 * sPlWob;
              const nz = wy * sPlWob + rz0 * cPlWob;
              wy = ny;
              wz = nz;
            } else if (isHelix) {
              const rx0 = wx * cHelixSpin - wz * sHelixSpin;
              const rz0 = wx * sHelixSpin + wz * cHelixSpin;
              const txWave = 1 + FAST_SIN[((wy * 0.045 - tSec30) * RAD_TO_LUT) & TRIG_MASK] * 0.055 * morphWeight;
              wx = rx0 * txWave;
              wz = rz0 * txWave;
            } else if (isSphere) {
              const rx0 = wx * cSphSpin - wz * sSphSpin;
              const rz0 = wx * sSphSpin + wz * cSphSpin;
              wx = rx0;
              const ny = wy * cSphWob - rz0 * sSphWob;
              const nz = wy * sSphWob + rz0 * cSphWob;
              wy = ny;
              wz = nz;
            } else if (isTesseract) {
              const hyperDir = wx * wx + wy * wy + wz * wz < sp115Sq ? 1 : -1;
              const hyperScale = 1 + tessHyperAmp * hyperDir;
              const rx0 = wx * cTessSpin - wz * sTessSpin;
              const rz0 = wx * sTessSpin + wz * cTessSpin;
              wx = rx0 * hyperScale;
              wz = rz0 * hyperScale;
              wy = wy * hyperScale + tessLevY;
            } else if (isLayers) {
              const tier = Math.round(wy * sp60Inv);
              wy += FAST_SIN[((tSec21 + tier * 0.9 + wx * 0.015) * RAD_TO_LUT) & TRIG_MASK] * 3.6 * morphWeight;
            } else if (isBrain) {
              const absX = wx < 0 ? -wx : wx;
              const neuralWave = FAST_SIN[((tSec26 - wy * 0.025 + absX * 0.02) * RAD_TO_LUT) & TRIG_MASK];
              const pulse = 1 + (brainBase + neuralWave * 0.016) * morphWeight;
              wx *= pulse;
              wy *= pulse;
              wz *= pulse;
            } else if (isTimeline) {
              wy += FAST_SIN[((tSec26 - wx * 0.022) * RAD_TO_LUT) & TRIG_MASK] * 5.2 * morphWeight;
              wz += FAST_COS[((tSec18 - wx * 0.018) * RAD_TO_LUT) & TRIG_MASK] * 2.4 * morphWeight;
            } else if (isClusters) {
              wx += FAST_SIN[((tSec11 + wy * 0.025 + i * 0.013) * RAD_TO_LUT) & TRIG_MASK] * 3.2 * morphWeight;
              wy += FAST_COS[((clCosBase + wz * 0.02) * RAD_TO_LUT) & TRIG_MASK] * 2.4 * morphWeight;
              wz += FAST_COS[((clCosZBase + wx * 0.025) * RAD_TO_LUT) & TRIG_MASK] * 3.2 * morphWeight;
            } else if (isHeart) {
              const rH = (wx * wx + (wy + sp10) * (wy + sp10)) * 0.00018;
              const hWave = FAST_SIN[((tSec52 - rH) * RAD_TO_LUT) & TRIG_MASK] * 0.011 * morphWeight;
              const hScale = 1 + heartBeatAmp + hWave;
              const rx0 = wx * cHeartSway - wz * sHeartSway;
              const rz0 = wx * sHeartSway + wz * cHeartSway;
              wx = rx0 * hScale;
              wy = (wy + sp10) * hScale - sp10;
              wz = rz0 * hScale;
            } else if (isTornado) {
              let fracT = (sp195 - wy) * sp390Inv;
              if (fracT < 0) fracT = 0;
              else if (fracT > 1) fracT = 1;
              const vSpinLut = ((tSec * (2.5 - fracT * 1.75) * morphWeight * RAD_TO_LUT) | 0) & TRIG_MASK;
              const cV = FAST_COS[vSpinLut];
              const sV = FAST_SIN[vSpinLut];
              const rx0 = wx * cV - wz * sV;
              const rz0 = wx * sV + wz * cV;
              const wArg = ((tSec13 + fracT * 4.2) * RAD_TO_LUT) & TRIG_MASK;
              wx = rx0 + FAST_SIN[wArg] * sp6 * morphWeight;
              wz = rz0 + FAST_COS[wArg] * sp5 * morphWeight;
              wy += FAST_SIN[((tSec34 - fracT * 6.0) * RAD_TO_LUT) & TRIG_MASK] * sp32 * morphWeight;
            } else if (isTorus) {
              const rXZ = Math.sqrt(wx * wx + wz * wz) || 1;
              const dr = rXZ - sp148;
              const ndr = dr * cTorPol - wy * sTorPol;
              const ndy = dr * sTorPol + wy * cTorPol;
              const rScale = (sp148 + ndr) / rXZ;
              const tx0 = wx * rScale;
              const tz0 = wz * rScale;
              wx = tx0 * cTorSpin - tz0 * sTorSpin;
              wy = ndy;
              wz = tx0 * sTorSpin + tz0 * cTorSpin;
            } else if (isPortal) {
              if (portalCode === 2) {
                // Dimensional spacetime rift curtain ripple & crackling surge
                const waveR = FAST_SIN[((wy * 0.045 - tSec38) * RAD_TO_LUT) & TRIG_MASK];
                wx += waveR * sp5 * morphWeight;
                wz += FAST_COS[((tSec42 + wx * 0.035) * RAD_TO_LUT) & TRIG_MASK] * sp6 * morphWeight;
              } else if (portalCode === 1) {
                // Nested gyroscopic astrolabe rings spinning gracefully in 3D
                const rx0 = wx * cTorSpin - wz * sTorSpin;
                const rz0 = wx * sTorSpin + wz * cTorSpin;
                wx = rx0;
                const ny = wy * cHeartSway - rz0 * sHeartSway;
                const nz = wy * sHeartSway + rz0 * cHeartSway;
                wy = ny;
                wz = nz;
              } else if (wz < -sp28) {
                let dOld = (-wz - sp28) * sp292Inv;
                if (dOld < 0) dOld = 0;
                else if (dOld > 1) dOld = 1;
                let dNew = dOld - portFlow;
                dNew -= Math.floor(dNew);
                const radScale = (0.14 + Math.sqrt(dNew) * 0.86) / (0.14 + Math.sqrt(dOld) * 0.86);
                const sx0 = wx * radScale;
                const sy0 = wy * radScale;
                wx = sx0 * cPortTun - sy0 * sPortTun;
                wy = sx0 * sPortTun + sy0 * cPortTun;
                wz = -sp28 - dNew * sp292;
              } else {
                const rXYSq = wx * wx + wy * wy;
                if (rXYSq < sp167Sq) {
                  const rXY = Math.sqrt(rXYSq);
                  const rx0 = wx * cPortAp - wy * sPortAp;
                  const ry0 = wx * sPortAp + wy * cPortAp;
                  wx = rx0;
                  wy = ry0;
                  wz += FAST_SIN[((rXY * 0.11 - tSec52) * RAD_TO_LUT) & TRIG_MASK] * sp105 * morphWeight;
                } else {
                  const rx0 = wx * cPortRing - wy * sPortRing;
                  const ry0 = wx * sPortRing + wy * cPortRing;
                  wx = rx0;
                  wy = ry0;
                }
              }
            }
          }

          if (needsSync) {
            pool.curX[i] = wx;
            pool.curY[i] = wy;
            pool.curZ[i] = wz;
            pool.curT[i] = ct;
          }

          // Supernova expanding spherical shockwave physically parts stardust pixels (hoisted scalars!)
          if (shActive) {
            const sdx = wx - shPosX;
            if (sdx > -shMaxSpan && sdx < shMaxSpan) {
              const sdy = wy - shPosY;
              if (sdy > -shMaxSpan && sdy < shMaxSpan) {
                const sdz = wz - shPosZ;
                if (sdz > -shMaxSpan && sdz < shMaxSpan) {
                  const sd2 = sdx * sdx + sdy * sdy + sdz * sdz;
                  if (sd2 < shMaxSpan2 && sd2 > shMinR2) {
                    const sd = Math.sqrt(sd2);
                    const diff = sd > shRad ? sd - shRad : shRad - sd;
                    if (diff < shShellW) {
                      const invSd = ((1 - diff * shShellWInv) * shWaveAmp) / sd;
                      wx += sdx * invSd;
                      wy += sdy * invSd;
                      wz += sdz * invSd;
                    }
                  }
                }
              }
            }
          }

          const dx = wx - fx;
          const dy = wy - fy;
          const dz = wz - fz;
          const rx = dx * cosY - dz * sinY;
          const rz1 = dx * sinY + dz * cosY;
          const ry = dy * cosP - rz1 * sinP;
          const rz = dy * sinP + rz1 * cosP + dist;
          if (rz <= 25) {
            pool.projOk[i] = 0;
            continue;
          }
          const sc = fov / rz;
          let sx = halfW + rx * sc;
          let sy = halfH + ry * sc;

          // Bounding-box fast-reject before sqrt for liquid-smooth mouse repulsion
          if (cursorActive) {
            const mdx = sx - cmx;
            if (mdx > -cursorR && mdx < cursorR) {
              const mdy = sy - cmy;
              if (mdy > -cursorR && mdy < cursorR) {
                const mdSq = mdx * mdx + mdy * mdy;
                if (mdSq < cursorR2 && mdSq > 0.04) {
                  const md = Math.sqrt(mdSq);
                  const u = 1 - md * invCursorR;
                  const fall = u * u;
                  const invMd = 1 / md;
                  const push = fall * cursorPushAmp;
                  sx += mdx * invMd * push + cursorWakeX * fall;
                  sy += mdy * invMd * push + cursorWakeY * fall;
                }
              }
            }
          }

          pool.projX[i] = sx;
          pool.projY[i] = sy;
          pool.projZ[i] = rz;
          pool.projS[i] = sc;
          pool.projOk[i] = 1;

          if (sx >= minXClip && sx <= maxXClip && sy >= minYClip && sy <= maxYClip) {
            const bIdx = morphActive
              ? Math.min(PALETTE_BUCKETS - 1, Math.max(0, (ct * PALETTE_BUCKETS) | 0))
              : pool.toBucket[i];
            pool.bucket[i] = bIdx;
            const c = partCounts[bIdx];
            partBuckets[bIdx][c] = i;
            partCounts[bIdx] = c + 1;
          }
        }

        prevPStep = pStep;
        if (mp >= 1 && pStep === 1 && !pool.settled) {
          pool.settled = true;
        }

        // Cross-fade ultra-fine constellation hairlines smoothly during morph
        const activeGeo = mp < 0.5 && pool.oldGeo ? pool.oldGeo : pool.newGeo;
        const activeMap = mp < 0.5 && pool.oldGeo ? pool.oldToPool : pool.newToPool;
        const filFade = mp < 1 ? Math.abs(mp - 0.5) * 2 : 1;
        const isWireframe =
          s.shape === 'sphere' ||
          s.shape === 'layers' ||
          s.shape === 'helix' ||
          s.shape === 'tesseract' ||
          s.shape === 'torus' ||
          s.shape === 'portal' ||
          s.shape === 'heart';
        const fStep = isWireframe ? 1 : isMobile || lowPerfMode ? 4 : isCompact ? 2 : 1;

        if (filFade > 0.04) {
          const fils = activeGeo.filaments;
          const pX0 = pool.projX;
          const pY0 = pool.projY;
          const pOk0 = pool.projOk;
          const pBuck0 = pool.bucket;
          const wFilMax = width + 24;
          const hFilMax = height + 24;
          for (let i = 0; i < fils.length; i += fStep) {
            const fil = fils[i];
            const pa = activeMap[fil.from];
            const pb = activeMap[fil.to];
            if (!pOk0[pa] || !pOk0[pb]) continue;
            const ax = pX0[pa];
            const ay = pY0[pa];
            const bx = pX0[pb];
            const by = pY0[pb];
            if ((ax < -24 && bx < -24) || (ax > wFilMax && bx > wFilMax) || (ay < -24 && by < -24) || (ay > hFilMax && by > hFilMax)) continue;
            const bIdx = pBuck0[pa];
            const c = filCounts[bIdx];
            if (c < maxFils) {
              filPaBuckets[bIdx][c] = pa;
              filPbBuckets[bIdx][c] = pb;
              filCounts[bIdx] = c + 1;
            }
          }

          const spotlightDim = 1 - focusDim * 0.26;
          const farFilBoost = dist > 720 ? Math.min(1.25, 1 + (dist - 720) / 3600) : 1;
          ctx.lineWidth = 0.55;
          ctx.globalAlpha = Math.min(0.48, 0.26 * s.brightness * breathe * filFade * farFilBoost * spotlightDim);
          for (let b = 0; b < PALETTE_BUCKETS; b++) {
            const count = filCounts[b];
            if (count === 0) continue;
            const pas = filPaBuckets[b];
            const pbs = filPbBuckets[b];
            ctx.strokeStyle = paletteBuckets[b];
            ctx.beginPath();
            for (let j = 0; j < count; j++) {
              const pa = pas[j];
              const pb = pbs[j];
              ctx.moveTo(pX0[pa], pY0[pa]);
              ctx.lineTo(pX0[pb], pY0[pb]);
            }
            ctx.stroke();
          }

          // Sparse travelling white synaptic pulses along constellation filaments (direct fillRect quads + viewport cull)
          if (!prefersReduced && !isMobile && !lowPerfMode) {
            ctx.fillStyle = '#FFFFFF';
            ctx.globalAlpha = Math.min(0.9, 0.72 * s.brightness * filFade * spotlightDim);
            const tPulse = tSec * 0.44;
            for (let i = 0; i < fils.length; i += 48) {
              const fil = fils[i];
              const pa = activeMap[fil.from];
              const pb = activeMap[fil.to];
              if (!pOk0[pa] || !pOk0[pb]) continue;
              const prog = (tPulse + i * 0.17) % 1;
              const px = pX0[pa] + (pX0[pb] - pX0[pa]) * prog;
              const py = pY0[pa] + (pY0[pb] - pY0[pa]) * prog;
              if (px < -4 || px > width + 4 || py < -4 || py > height + 4) continue;
              ctx.fillRect((px - 0.9) | 0, (py - 0.9) | 0, 2, 2);
            }
          }
        }

        // Soft nebula glow puffs behind clusters (iterates only ~94 precomputed anchor indices instead of 9,000!)
        if (!isMobile && !lowPerfMode && !dragRef.current.active && s.glowIntensity > 0) {
          const glowIdxs = pool.glowIndices;
          const pX0 = pool.projX;
          const pY0 = pool.projY;
          const pS0 = pool.projS;
          const pOk0 = pool.projOk;
          const pBuck0 = pool.bucket;
          ctx.globalAlpha = Math.min(0.14, 0.08 * s.brightness * s.glowIntensity * breathe * (1 - focusDim * 0.25));
          for (let g = 0; g < glowIdxs.length; g++) {
            const pIdx = glowIdxs[g];
            if (!pOk0[pIdx]) continue;
            const px = pX0[pIdx];
            const py = pY0[pIdx];
            if (px < -32 || px > width + 32 || py < -32 || py > height + 32) continue;
            const sprite = getGlowSprite(glowCacheRef.current, paletteBuckets[pBuck0[pIdx]]);
            const sz = morphActive ? pool.fromSize[pIdx] + (pool.toSize[pIdx] - pool.fromSize[pIdx]) * eased : pool.toSize[pIdx];
            const gr = Math.max(10, Math.min(26, sz * pS0[pIdx] * 10.5));
            ctx.drawImage(sprite, px - gr, py - gr, gr * 2, gr * 2);
          }
        }

        // Velocity streak trails during shape morph (flowing stardust aesthetic)
        if (drawMorphTrails) {
          const trailFade = Math.sin(mp * Math.PI);
          ctx.lineWidth = 0.9;
          ctx.globalAlpha = Math.min(0.55, 0.42 * s.brightness * trailFade);
          for (let b = 0; b < PALETTE_BUCKETS; b++) {
            const count = partCounts[b];
            if (count === 0) continue;
            const idxs = partBuckets[b];
            ctx.strokeStyle = paletteBuckets[b];
            ctx.beginPath();
            for (let j = 0; j < count; j++) {
              const pIdx = idxs[j];
              if (!pool.prevProjOk[pIdx]) continue;
              const sx = pool.projX[pIdx];
              const sy = pool.projY[pIdx];
              const px = pool.prevProjX[pIdx];
              const py = pool.prevProjY[pIdx];
              const tdx = sx - px;
              const tdy = sy - py;
              const dSq = tdx * tdx + tdy * tdy;
              if (dSq < 1.2 || dSq > 2600) continue;
              ctx.moveTo(px - tdx * 1.4, py - tdy * 1.4);
              ctx.lineTo(sx, sy);
            }
            ctx.stroke();
          }
        }

        // Dense luminous stardust pixels in NATIVE 1:1 physical GPU framebuffer space (zero subpixel AA overhead!)
        const farSizeComp = dist > 520 ? Math.min(2.35, 1 + Math.pow((dist - 520) / 880, 0.85) * 0.85) : 1;
        const farAlphaBoost = dist > 680 ? Math.min(1.24, 1 + (dist - 680) / 3200) : 1;
        const stardustDim = 1 - focusDim * 0.24;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = Math.min(0.98, 0.78 * s.brightness * breathe * farAlphaBoost * stardustDim);
        const sizeMult = (isMobile ? 1.38 : 1.2) * farSizeComp * dpr;
        const pX = pool.projX;
        const pY = pool.projY;
        const pS = pool.projS;
        const toSz = pool.toSize;
        const frSz = pool.fromSize;
        for (let b = 0; b < PALETTE_BUCKETS; b++) {
          const count = partCounts[b];
          if (count === 0) continue;
          const idxs = partBuckets[b];
          ctx.fillStyle = paletteBuckets[b];
          if (morphActive) {
            for (let j = 0; j < count; j++) {
              const pIdx = idxs[j];
              const sz = frSz[pIdx] + (toSz[pIdx] - frSz[pIdx]) * eased;
              const rawRad = sz * pS[pIdx] * sizeMult;
              const qSz = rawRad < 1.35 ? 1 : rawRad < 2.35 ? 2 : rawRad < 3.4 ? 3 : 4;
              const hs = qSz >> 1;
              ctx.fillRect(((pX[pIdx] * dpr + 0.5) | 0) - hs, ((pY[pIdx] * dpr + 0.5) | 0) - hs, qSz, qSz);
            }
          } else {
            for (let j = 0; j < count; j++) {
              const pIdx = idxs[j];
              const rawRad = toSz[pIdx] * pS[pIdx] * sizeMult;
              const qSz = rawRad < 1.35 ? 1 : rawRad < 2.35 ? 2 : rawRad < 3.4 ? 3 : 4;
              const hs = qSz >> 1;
              ctx.fillRect(((pX[pIdx] * dpr + 0.5) | 0) - hs, ((pY[pIdx] * dpr + 0.5) | 0) - hs, qSz, qSz);
            }
          }
        }

        // Delicate white-hot pinpoints inside select stardust pixels (razor-sharp native 1:1 device pixels)
        ctx.fillStyle = '#FFFFFF';
        ctx.globalAlpha = Math.min(0.94, 0.64 * s.brightness * breathe * farAlphaBoost);
        const pinSz = dpr >= 1.5 ? 2 : 1;
        for (let b = 0; b < PALETTE_BUCKETS; b++) {
          const count = partCounts[b];
          if (count === 0) continue;
          const idxs = partBuckets[b];
          for (let j = 0; j < count; j++) {
            const pIdx = idxs[j];
            if ((pIdx & 7) !== 0) continue;
            ctx.fillRect((pX[pIdx] * dpr + 0.25) | 0, (pY[pIdx] * dpr + 0.25) | 0, pinSz, pinSz);
          }
        }
        // Restore logical CSS pixel transform for remaining vector/sprite passes
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // Luminous central atomic nucleus core for Atom mode
        if (s.shape === 'atom') {
          const coreFade = mp < 1 ? easeInOutCubic(Math.min(1, mp * 1.35)) : 1;
          const dx = -fx;
          const dy = -fy;
          const dz = -fz;
          const rx = dx * cosY - dz * sinY;
          const rz1 = dx * sinY + dz * cosY;
          const ry = dy * cosP - rz1 * sinP;
          const rz = dy * sinP + rz1 * cosP + dist;
          if (rz > 25) {
            const sc = fov / rz;
            const cx = halfW + rx * sc;
            const cy = halfH + ry * sc;
            const pulse = prefersReduced ? 1 : 0.9 + Math.sin(tSec * 3.5) * 0.1;
            const auraSprite = getGlowSprite(glowCacheRef.current, palette.stops[0] || palette.accent);
            const ar = Math.max(5, 48 * s.spacing * sc * pulse * coreFade);
            ctx.globalAlpha = Math.min(0.85, 0.65 * s.brightness * coreFade);
            ctx.drawImage(auraSprite, cx - ar, cy - ar, ar * 2, ar * 2);

            const coreR = Math.max(2, 12 * s.spacing * sc * pulse * coreFade);
            ctx.fillStyle = '#FFFFFF';
            ctx.globalAlpha = 0.9 * coreFade;
            ctx.beginPath();
            ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Luminous central core for celestial Sphere mode (uses cached 64x64 sprite — zero overhead)
        if (s.shape === 'sphere') {
          const coreFade = mp < 1 ? easeInOutCubic(Math.min(1, mp * 1.35)) : 1;
          const dx = -fx;
          const dy = -fy;
          const dz = -fz;
          const rx = dx * cosY - dz * sinY;
          const rz1 = dx * sinY + dz * cosY;
          const ry = dy * cosP - rz1 * sinP;
          const rz = dy * sinP + rz1 * cosP + dist;
          if (rz > 25) {
            const sc = fov / rz;
            const cx = halfW + rx * sc;
            const cy = halfH + ry * sc;
            const pulse = prefersReduced ? 1 : 0.92 + Math.sin(tSec * 2.2) * 0.08;
            const auraSprite = getGlowSprite(glowCacheRef.current, palette.stops[palette.stops.length > 2 ? 2 : 0] || palette.accent);
            const ar = Math.max(7, 72 * s.spacing * sc * pulse * coreFade);
            ctx.globalAlpha = Math.min(0.95, 0.78 * s.brightness * coreFade);
            ctx.drawImage(auraSprite, cx - ar, cy - ar, ar * 2, ar * 2);

            const coreR = Math.max(2.2, 16 * s.spacing * sc * pulse * coreFade);
            ctx.fillStyle = palette.stops[0] || '#FFFFFF';
            ctx.globalAlpha = 0.88 * coreFade;
            ctx.beginPath();
            ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = palette.accent;
            ctx.lineWidth = 1;
            ctx.globalAlpha = 0.55 * coreFade;
            ctx.beginPath();
            ctx.arc(cx, cy, coreR * 1.9, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // Black hole grandiose pure-pixel event horizons & high-action relativistic signatures
        if (s.shape === 'blackhole') {
          const coreFade = mp < 1 ? easeInOutCubic(Math.min(1, mp * 1.4)) : 1;
          const dx0 = -fx;
          const dy0 = -fy;
          const dz0 = -fz;
          const rx00 = dx0 * cosY - dz0 * sinY;
          const rz10 = dx0 * sinY + dz0 * cosY;
          const ry00 = dy0 * cosP - rz10 * sinP;
          const rz00 = dy0 * sinP + rz10 * cosP + dist;
          if (rz00 > 25) {
            const sc0 = fov / rz00;
            const cx0 = halfW + rx00 * sc0;
            const cy0 = halfH + ry00 * sc0;
            const baseHr = Math.max(3.5, 62 * s.spacing * sc0 * (0.4 + 0.6 * coreFade));
            const rawBh = s.blackHoleStyle || 'supermassive';
            const bh = rawBh === 'gargantua' ? 'supermassive' : rawBh === 'void' ? 'abyssal' : rawBh;
            const hotColor = palette.stops[0] || '#FFFFFF';
            const midColor = palette.stops[1] || palette.accent;
            const spinTime = prefersReduced ? 0 : tSec;

            // Distinct physical horizon radius per singularity class
            const hr =
              bh === 'abyssal'
                ? baseHr * 1.42
                : bh === 'quasar'
                  ? baseHr * 0.85
                  : bh === 'lens'
                    ? baseHr * 1.05
                    : bh === 'kerr'
                      ? baseHr * 0.94
                      : bh === 'schwarzschild'
                        ? baseHr * 1.24
                        : baseHr * 1.02;

            // Pulsing ambient corona aura behind the event horizon (no save/restore state stack overhead)
            const auraPulse = prefersReduced ? 1 : 0.94 + FAST_SIN[((spinTime * 3.8) * RAD_TO_LUT) & TRIG_MASK] * 0.08;
            const auraSprite = getGlowSprite(
              glowCacheRef.current,
              bh === 'quasar' ? '#7DD3FC' : bh === 'abyssal' ? '#6366F1' : hotColor
            );
            const ar = hr * (bh === 'quasar' ? 4.6 : bh === 'abyssal' ? 3.2 : 3.9) * auraPulse;
            ctx.globalAlpha = Math.min(0.68, (bh === 'abyssal' ? 0.32 : 0.52) * s.brightness * coreFade);
            ctx.drawImage(auraSprite, cx0 - ar, cy0 - ar, ar * 2, ar * 2);

            // Pitch-black singularity void shadow
            ctx.globalAlpha = coreFade;
            ctx.fillStyle = '#000000';
            ctx.beginPath();
            if (bh === 'kerr') {
              ctx.ellipse(cx0, cy0, hr * 1.08, hr * 0.88, 0, 0, Math.PI * 2);
            } else {
              ctx.arc(cx0, cy0, hr, 0, Math.PI * 2);
            }
            ctx.fill();

            // Pure-pixel photon ring boundary + high-speed orbiting relativistic hot-spots (direct fillRect + LUT trig)
            const rimCount = bh === 'abyssal' ? 72 : 96;
            const rimR = bh === 'kerr' ? hr * 1.02 : hr * 1.03;
            const rimSpin = spinTime * (bh === 'kerr' ? 2.4 : 0.85);
            const rimScaleX = bh === 'kerr' ? 1.08 : 1;
            const rimScaleY = bh === 'kerr' ? 0.88 : 1;
            const psRim = bh === 'abyssal' ? 1.45 : 1.85;
            const hPsRim = psRim * 0.5;
            ctx.fillStyle = bh === 'quasar' ? '#BAE6FD' : bh === 'abyssal' ? '#818CF8' : hotColor;
            ctx.globalAlpha = Math.min(0.95, (bh === 'abyssal' ? 0.6 : 0.9) * s.brightness * coreFade);
            for (let k = 0; k < rimCount; k++) {
              const a = (k / rimCount) * Math.PI * 2 + rimSpin;
              const lut = ((a * RAD_TO_LUT) | 0) & TRIG_MASK;
              const ca = FAST_COS[lut];
              if (bh === 'kerr' && ca > 0.25 && (k & 1) === 1) continue;
              const sa = FAST_SIN[lut];
              ctx.fillRect(cx0 + ca * rimR * rimScaleX - hPsRim, cy0 + sa * rimR * rimScaleY - hPsRim, psRim, psRim);
            }
            const clumpSpin = spinTime * (bh === 'lens' ? -2.2 : 3.4);
            const clumpScaleX = bh === 'kerr' ? 1.12 : 1;
            const clumpScaleY = bh === 'kerr' ? 0.84 : 1;
            for (let k = 0; k < 24; k++) {
              const a = (k / 24) * Math.PI * 2 + clumpSpin;
              const lut = ((a * RAD_TO_LUT) | 0) & TRIG_MASK;
              const orbitR = rimR * (1.12 + (k % 3) * 0.14);
              ctx.fillRect(cx0 + FAST_COS[lut] * orbitR * clumpScaleX - 1.1, cy0 + FAST_SIN[lut] * orbitR * clumpScaleY - 1.1, 2.2, 2.2);
            }

            // Style-specific pure-pixel relativistic action signatures (direct fillRect)
            if (bh === 'supermassive') {
              const beamSpan = 3.25 + FAST_SIN[((spinTime * 3.1) * RAD_TO_LUT) & TRIG_MASK] * 0.35;
              ctx.fillStyle = '#FFFFFF';
              ctx.globalAlpha = 0.92 * coreFade;
              for (let k = 0; k < 72; k++) {
                const a = (k / 72) * Math.PI * 2 - spinTime * 1.4;
                const lut = ((a * RAD_TO_LUT) | 0) & TRIG_MASK;
                ctx.fillRect(cx0 + FAST_COS[lut] * hr * 1.01 - 0.7, cy0 + FAST_SIN[lut] * hr * 1.01 - 0.7, 1.4, 1.4);
              }
              for (let f = -34; f <= 34; f++) {
                if (f > -8 && f < 8) continue;
                const fx0 = (f / 34) * hr * beamSpan;
                const fyOff = FAST_SIN[((spinTime * 6 + f * 0.4) * RAD_TO_LUT) & TRIG_MASK] * 1.1;
                ctx.fillRect(cx0 + fx0 - 0.9, cy0 + fyOff - 0.9, 1.8, 1.8);
              }
              for (let k = 0; k < 8; k++) {
                const a = (k / 8) * Math.PI * 2 + spinTime * 2.9;
                const lut = ((a * RAD_TO_LUT) | 0) & TRIG_MASK;
                ctx.fillRect(cx0 + FAST_COS[lut] * hr * 1.48 - 1.3, cy0 + FAST_SIN[lut] * hr * 0.42 - 1.3, 2.6, 2.6);
              }
            } else if (bh === 'quasar') {
              ctx.fillStyle = '#FFFFFF';
              ctx.globalAlpha = 0.95 * coreFade;
              for (let dir = -1; dir <= 1; dir += 2) {
                for (let k = 0; k < 36; k++) {
                  const jf = (k / 36 + spinTime * 2.6) % 1;
                  const jy = dir * (hr * 0.95 + jf * hr * 4.8);
                  const jw = (0.06 + jf * 0.34) * hr * FAST_SIN[((k * 7 + spinTime * 8) * RAD_TO_LUT) & TRIG_MASK];
                  const ps = jf < 0.28 ? 2.5 : 1.7;
                  ctx.fillRect(cx0 + jw - ps * 0.5, cy0 + jy - ps * 0.5, ps, ps);
                }
                for (let sRing = 0; sRing < 3; sRing++) {
                  const rf = (sRing / 3 + spinTime * 1.8) % 1;
                  const ry = dir * (hr * 1.1 + rf * hr * 4.2);
                  const rw = hr * (0.28 + rf * 0.52);
                  for (let m = -4; m <= 4; m++) {
                    ctx.fillRect(cx0 + (m / 4) * rw - 0.9, cy0 + ry - 0.9, 1.8, 1.8);
                  }
                }
              }
            } else if (bh === 'lens') {
              const rot = spinTime * 0.95;
              const waveR = hr * (1.08 + ((spinTime * 0.85) % 1) * 1.15);
              ctx.fillStyle = '#FFFFFF';
              ctx.globalAlpha = 0.92 * coreFade;
              for (let c = 0; c < 4; c++) {
                const ca = (c / 4) * Math.PI * 2 + rot;
                const lut = ((ca * RAD_TO_LUT) | 0) & TRIG_MASK;
                const cr = hr * 1.46;
                const lx = cx0 + FAST_COS[lut] * cr;
                const ly = cy0 + FAST_SIN[lut] * cr;
                for (let sOff = -3; sOff <= 3; sOff++) {
                  ctx.fillRect(lx + sOff * 2.1 - 1, ly - 1, 2, 2);
                  ctx.fillRect(lx - 1, ly + sOff * 2.1 - 1, 2, 2);
                }
              }
              for (let w = 0; w < 36; w++) {
                const wa = (w / 36) * Math.PI * 2 - spinTime * 1.2;
                const lut = ((wa * RAD_TO_LUT) | 0) & TRIG_MASK;
                ctx.fillRect(cx0 + FAST_COS[lut] * waveR - 0.8, cy0 + FAST_SIN[lut] * waveR - 0.8, 1.6, 1.6);
              }
            } else if (bh === 'schwarzschild') {
              ctx.fillStyle = midColor;
              ctx.globalAlpha = 0.86 * coreFade;
              for (let k = 0; k < 64; k++) {
                const a = (k / 64) * Math.PI * 2 - spinTime * 1.1;
                const lut = ((a * RAD_TO_LUT) | 0) & TRIG_MASK;
                ctx.fillRect(cx0 + FAST_COS[lut] * hr * 1.15 - 0.75, cy0 + FAST_SIN[lut] * hr * 1.15 - 0.75, 1.5, 1.5);
              }
              ctx.fillStyle = '#FFFFFF';
              ctx.globalAlpha = 0.9 * coreFade;
              for (let k = 0; k < 32; k++) {
                const fall = (spinTime * 1.25 + k * 0.217) % 1;
                const rIn = hr * (3.3 - fall * 2.25);
                const aIn = k * 0.79 + fall * 2.4;
                const lut = ((aIn * RAD_TO_LUT) | 0) & TRIG_MASK;
                ctx.fillRect(cx0 + FAST_COS[lut] * rIn - 0.9, cy0 + FAST_SIN[lut] * rIn - 0.9, 1.8, 1.8);
              }
            } else if (bh === 'kerr') {
              ctx.fillStyle = '#FFFFFF';
              ctx.globalAlpha = 0.94 * coreFade;
              for (let k = 0; k < 36; k++) {
                const a = Math.PI * 0.65 + (k / 36) * Math.PI * 0.7;
                const lut = ((a * RAD_TO_LUT) | 0) & TRIG_MASK;
                const rDop = hr * 1.09;
                ctx.fillRect(cx0 + FAST_COS[lut] * rDop - 1.15, cy0 + FAST_SIN[lut] * rDop * 0.88 - 1.15, 2.3, 2.3);
              }
              for (let k = 0; k < 28; k++) {
                const a = (k / 28) * Math.PI * 2 + spinTime * 4.8;
                const lut = ((a * RAD_TO_LUT) | 0) & TRIG_MASK;
                const er = hr * (1.16 + (k & 3) * 0.16);
                ctx.fillRect(cx0 + FAST_COS[lut] * er * 1.14 - 0.9, cy0 + FAST_SIN[lut] * er * 0.84 - 0.9, 1.8, 1.8);
              }
            } else if (bh === 'abyssal') {
              ctx.fillStyle = '#A5B4FC';
              ctx.globalAlpha = 0.72 * coreFade;
              for (let arm = 0; arm < 4; arm++) {
                const armBase = (arm / 4) * Math.PI * 2 + spinTime * 2.1;
                for (let step = 0; step < 12; step++) {
                  const sf = (step / 12 + spinTime * 1.4) % 1;
                  const rDrain = hr * (1.85 - sf * 1.35);
                  const lut = (((armBase + sf * 4.2) * RAD_TO_LUT) | 0) & TRIG_MASK;
                  ctx.fillRect(cx0 + FAST_COS[lut] * rDrain - 0.85, cy0 + FAST_SIN[lut] * rDrain - 0.85, 1.7, 1.7);
                }
              }
            }
          }
        }

        // Active Galactic Core flare + Supernova / H-II Starburst ignitions for Galaxy mode (direct fillRect + LUT trig)
        if (s.shape === 'galaxy') {
          const coreFade = mp < 1 ? easeInOutCubic(Math.min(1, mp * 1.35)) : 1;
          const dx0 = -fx;
          const dy0 = -fy;
          const dz0 = -fz;
          const rx00 = dx0 * cosY - dz0 * sinY;
          const rz10 = dx0 * sinY + dz0 * cosY;
          const ry00 = dy0 * cosP - rz10 * sinP;
          const rz00 = dy0 * sinP + rz10 * cosP + dist;
          if (rz00 > 25) {
            const sc0 = fov / rz00;
            const cx0 = halfW + rx00 * sc0;
            const cy0 = halfH + ry00 * sc0;
            const spinTime = prefersReduced ? 0 : tSec;
            const pulse = prefersReduced ? 1 : 0.9 + FAST_SIN[((spinTime * 3.2) * RAD_TO_LUT) & TRIG_MASK] * 0.12;
            const coreColor = palette.stops[0] || '#FFFFFF';
            const auraSprite = getGlowSprite(glowCacheRef.current, coreColor);
            const ar = Math.max(8, 92 * s.spacing * sc0 * pulse * coreFade);
            ctx.globalAlpha = Math.min(0.75, 0.56 * s.brightness * coreFade);
            ctx.drawImage(auraSprite, cx0 - ar, cy0 - ar, ar * 2, ar * 2);

            ctx.fillStyle = '#FFFFFF';
            ctx.globalAlpha = Math.min(0.95, 0.86 * s.brightness * coreFade);
            const cR = Math.max(1.8, 4.5 * s.spacing * sc0 * pulse);
            ctx.fillRect(cx0 - cR, cy0 - cR, cR * 2, cR * 2);
            const spG = s.spacing;
            const gStyle = s.galaxyStyle || 'spiral';
            for (let k = 0; k < 28; k++) {
              const burst = FAST_SIN[((spinTime * 4.6 + k * 2.13) * RAD_TO_LUT) & TRIG_MASK];
              if (burst < 0.18) continue;
              let rWorld: number;
              let baseAng: number;
              if (gStyle === 'ring') {
                const frac = (k * 0.173) % 1;
                rWorld = (212 + frac * 70) * spG;
                baseAng = (k / 28) * 6.283185;
              } else if (gStyle === 'barred') {
                const arm = k & 1;
                const frac = 0.08 + ((k * 0.197) % 0.86);
                rWorld = (108 + frac * 192) * spG;
                baseAng = arm * 3.1415926 + frac * 3.1;
              } else {
                const arm = k & 3;
                const frac = 0.16 + ((k * 0.173) % 0.76);
                rWorld = (42 + frac * 245) * spG;
                baseAng = arm * 1.5707963 + frac * 4.3;
              }
              const speedK = (220 / (rWorld + 26)) * 0.62;
              const angLut = (((baseAng + spinTime * speedK) * RAD_TO_LUT) | 0) & TRIG_MASK;
              const wxB = FAST_COS[angLut] * rWorld - fx;
              const wyB = FAST_SIN[((rWorld * 0.042 - spinTime * 3.2) * RAD_TO_LUT) & TRIG_MASK] * 3.8 * spG - fy;
              const wzB = FAST_SIN[angLut] * rWorld - fz;
              const rxB = wxB * cosY - wzB * sinY;
              const rz1B = wxB * sinY + wzB * cosY;
              const ryB = wyB * cosP - rz1B * sinP;
              const rzB = wyB * sinP + rz1B * cosP + dist;
              if (rzB <= 25) continue;
              const scB = fov / rzB;
              const bx = halfW + rxB * scB;
              const by = halfH + ryB * scB;
              const bSz = (1.8 + (burst - 0.18) * 2.2) * Math.max(0.75, Math.pow(scB, 0.45));
              ctx.fillRect(bx - bSz * 0.5, by - bSz * 0.5, bSz, bSz);
            }
          }
        }

        // Subtle luminous core flourishes for Heart, Tornado & Stargate Portal (cached sprite + LUT trig)
        if (s.shape === 'heart' || s.shape === 'portal' || s.shape === 'tornado') {
          const ovFade = mp < 1 ? easeInOutCubic(Math.min(1, mp * 1.35)) : 1;
          const spOv = s.spacing;
          const tOv = prefersReduced ? 0 : tSec;
          const cyW = s.shape === 'heart' ? -10 * spOv : 0;
          const dx0 = -fx;
          const dy0 = cyW - fy;
          const dz0 = -fz;
          const rx00 = dx0 * cosY - dz0 * sinY;
          const rz10 = dx0 * sinY + dz0 * cosY;
          const ry00 = dy0 * cosP - rz10 * sinP;
          const rz00 = dy0 * sinP + rz10 * cosP + dist;
          if (rz00 > 25) {
            const sc0 = fov / rz00;
            const cx0 = halfW + rx00 * sc0;
            const cy0 = halfH + ry00 * sc0;
            if (s.shape === 'heart') {
              const p1 = Math.max(0, FAST_SIN[((tOv * 5.2) * RAD_TO_LUT) & TRIG_MASK]);
              const p2 = Math.max(0, FAST_SIN[((tOv * 5.2 - 1.15) * RAD_TO_LUT) & TRIG_MASK]);
              const p12 = p1 * p1;
              const p22 = p2 * p2;
              const p24 = p22 * p22;
              const beatGlow = p12 * p12 * p12 * 0.6 + p24 * p24 * 0.35;
              const auraSprite = getGlowSprite(glowCacheRef.current, palette.stops[0] || '#FB7185');
              const ar = Math.max(12, (82 + beatGlow * 44) * spOv * sc0 * ovFade);
              ctx.globalAlpha = Math.min(0.68, (0.3 + beatGlow * 0.32) * s.brightness * ovFade);
              ctx.drawImage(auraSprite, cx0 - ar, cy0 - ar, ar * 2, ar * 2);
            } else if (s.shape === 'portal') {
              const pPulse = 0.92 + FAST_SIN[((tOv * 3.8) * RAD_TO_LUT) & TRIG_MASK] * 0.1;
              const auraSprite = getGlowSprite(glowCacheRef.current, palette.stops[0] || '#38BDF8');
              const ar = Math.max(16, 138 * spOv * sc0 * pPulse * ovFade);
              ctx.globalAlpha = Math.min(0.62, 0.42 * s.brightness * ovFade);
              ctx.drawImage(auraSprite, cx0 - ar, cy0 - ar, ar * 2, ar * 2);
              const coreSp = getGlowSprite(glowCacheRef.current, '#FFFFFF');
              const cr = Math.max(6, 36 * spOv * sc0 * pPulse * ovFade);
              ctx.globalAlpha = Math.min(0.75, 0.48 * s.brightness * ovFade);
              ctx.drawImage(coreSp, cx0 - cr, cy0 - cr, cr * 2, cr * 2);
            } else if (s.shape === 'tornado') {
              ctx.fillStyle = '#FFFFFF';
              for (let k = 0; k < 8; k++) {
                const flick = FAST_SIN[((tOv * 8.4 + k * 2.31) * RAD_TO_LUT) & TRIG_MASK];
                if (flick < 0.35) continue;
                const fracK = k / 7;
                const wyK = (175 - fracK * 320) * spOv - fy;
                const wxK = FAST_SIN[((tOv * 1.3 + fracK * 4.2) * RAD_TO_LUT) & TRIG_MASK] * 14 * spOv - fx;
                const wzK = FAST_COS[((tOv * 1.1 + fracK * 3.8) * RAD_TO_LUT) & TRIG_MASK] * 12 * spOv - fz;
                const rxK = wxK * cosY - wzK * sinY;
                const rz1K = wxK * sinY + wzK * cosY;
                const ryK = wyK * cosP - rz1K * sinP;
                const rzK = wyK * sinP + rz1K * cosP + dist;
                if (rzK <= 25) continue;
                const scK = fov / rzK;
                const bx = halfW + rxK * scK;
                const by = halfH + ryK * scK;
                const spK = getGlowSprite(glowCacheRef.current, palette.stops[0] || '#E0F2FE');
                const srK = Math.max(4, (16 + (flick - 0.35) * 28) * spOv * scK * ovFade);
                ctx.globalAlpha = Math.min(0.72, (flick - 0.25) * 0.78 * s.brightness * ovFade);
                ctx.drawImage(spK, bx - srK, by - srK, srK * 2, srK * 2);
              }
            }
          }
        }

        ctx.globalAlpha = 1;
      }

      // 3. Project real Notion nodes (reused array/map)
      projectedList.length = 0;
      projectedById.clear();
      const fx = cam.focusX;
      const fy = cam.focusY;
      const fz = cam.focusZ;
      const dist = cam.distance;

      for (let i = 0; i < animatedNodes.length; i++) {
        const n = animatedNodes[i];
        let nxW = n.x;
        let nyW = n.y;
        let nzW = n.z;

        // Live Supernova shockwave gently ripples Notion nodes as it blasts past them!
        if (shockIdx >= 0 && !prefersReduced) {
          const snF = snAge[shockIdx] / snDur[shockIdx];
          if (snF > 0 && snF < 0.72) {
            const sRad = snF * 480 * snScale[shockIdx];
            const shellW = 68 * snScale[shockIdx];
            const sdx = nxW - snX[shockIdx];
            const sdy = nyW - snY[shockIdx];
            const sdz = nzW - snZ[shockIdx];
            const sd2 = sdx * sdx + sdy * sdy + sdz * sdz;
            const maxSpan = sRad + shellW;
            const minSpan = sRad - shellW;
            if (sd2 < maxSpan * maxSpan && sd2 > (minSpan > 0 ? minSpan * minSpan : 0.25)) {
              const sd = Math.sqrt(sd2);
              const diff = Math.abs(sd - sRad);
              if (diff < shellW) {
                const wave = (1 - diff / shellW) * (1 - snF / 0.72) * 20 * snScale[shockIdx];
                const invSd = wave / sd;
                nxW += sdx * invSd;
                nyW += sdy * invSd;
                nzW += sdz * invSd;
              }
            }
          }
        }

        const dxN = nxW - fx;
        const dyN = nyW - fy;
        const dzN = nzW - fz;
        const rxN = dxN * cosY - dzN * sinY;
        const rz1N = dxN * sinY + dzN * cosY;
        const ryN = dyN * cosP - rz1N * sinP;
        const rzN = dyN * sinP + rz1N * cosP + dist;
        if (rzN <= 25) continue;
        const scN = fov / rzN;
        let item = projectedPool[projectedList.length];
        if (!item) {
          item = { node: n, sx: 0, sy: 0, depth: 0, scale: 0, radius: 0 };
          projectedPool.push(item);
        }
        let sxN = halfW + rxN * scN;
        let syN = halfH + ryN * scN;

        // Subtle tactile cursor ripple on Notion nodes ("boules") — bounding-box fast-reject + goes smoothly to 0 at center
        if (cursorActive) {
          const nR = isMobile ? 105 : 150;
          const mdx = sxN - cmx;
          if (mdx > -nR && mdx < nR) {
            const mdy = syN - cmy;
            if (mdy > -nR && mdy < nR) {
              const mdSq = mdx * mdx + mdy * mdy;
              if (mdSq < nR * nR && mdSq > 1) {
                const md = Math.sqrt(mdSq);
                const u = md / nR;
                const omu = 1 - u;
                const wave = Math.sin(u * Math.PI) * omu * Math.sqrt(omu);
                const pushN = wave * 9.5 * curField.strength;
                const invMd = 1 / md;
                sxN += mdx * invMd * pushN;
                syN += mdy * invMd * pushN;
              }
            }
          }
        }

        item.node = n;
        item.sx = sxN;
        item.sy = syN;
        item.depth = rzN;
        item.scale = scN;
        item.radius = Math.max(2.6, Math.min(22, n.baseSize * s.nodeScale * scN * 1.32));
        projectedList.push(item);
        projectedById.set(n.id, item);
      }

      // Interactive magnetic light-web threads weaving smoothly between cursor and nearby Notion nodes
      if (cursorActive && !isMobile && !lowPerfMode && !prefersReduced && projectedList.length > 0) {
        const webR = 148;
        const webR2 = webR * webR;
        let links = 0;
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        for (let i = 0; i < projectedList.length && links < 6; i++) {
          const p = projectedList[i];
          const wdx = p.sx - cmx;
          if (wdx < -webR || wdx > webR) continue;
          const wdy = p.sy - cmy;
          if (wdy < -webR || wdy > webR) continue;
          const d2 = wdx * wdx + wdy * wdy;
          if (d2 < webR2 && d2 > 64) {
            ctx.moveTo(cmx, cmy);
            ctx.lineTo(p.sx, p.sy);
            links++;
          }
        }
        if (links > 0) {
          ctx.globalAlpha = Math.min(0.32, 0.24 * curField.strength);
          ctx.stroke();
          // Subtle luminous cursor halo node
          ctx.fillStyle = palette.accent;
          ctx.globalAlpha = Math.min(0.55, 0.42 * curField.strength);
          ctx.beginPath();
          ctx.arc(cmx, cmy, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      const focusId = hoveredIdRef.current || selectedRef.current;

      // 4. Optional thematic domain labels (hidden in hover mode unless actively inspecting)
      if (
        s.showClusters &&
        s.labelMode !== 'hidden' &&
        (s.labelMode !== 'hover' || Boolean(focusId)) &&
        projectedList.length > 0
      ) {
        clusterAcc.clear();
        for (let i = 0; i < projectedList.length; i++) {
          const item = projectedList[i];
          let g = clusterAcc.get(item.node.domainId);
          if (!g) {
            g = { label: item.node.domainLabel, color: item.node.color, sx: 0, sy: 0, n: 0 };
            clusterAcc.set(item.node.domainId, g);
          }
          g.sx += item.sx;
          g.sy += item.sy;
          g.n++;
        }
        ctx.font = '600 10px "IBM Plex Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.globalAlpha = 0.72;
        clusterAcc.forEach((g) => {
          if (g.n < 2) return;
          ctx.fillStyle = g.color;
          ctx.fillText(g.label, g.sx / g.n, g.sy / g.n - 22);
        });
        ctx.globalAlpha = 1;
      }
      const focusNeighbors = focusId ? neighborsMap.get(focusId) : null;
      const q = searchRef.current.trim().toLowerCase();

      // 5. Real Notion edges (zero-allocation parallel arrays batched into <=5 stroke calls!)
      computedDimA.length = 0;
      computedDimB.length = 0;
      computedFocA.length = 0;
      computedFocB.length = 0;
      dimExpA.length = 0;
      dimExpB.length = 0;
      normHierA.length = 0;
      normHierB.length = 0;
      normRelA.length = 0;
      normRelB.length = 0;
      focusHierA.length = 0;
      focusHierB.length = 0;
      focusRelA.length = 0;
      focusRelB.length = 0;

      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        if (!visibleEdgeCategories[e.category]) continue;
        const p1 = projectedById.get(e.source);
        const p2 = projectedById.get(e.target);
        if (!p1 || !p2) continue;

        const isFocused = !focusId || e.source === focusId || e.target === focusId;
        if (e.category === 'computed') {
          if (focusId && isFocused) {
            computedFocA.push(p1);
            computedFocB.push(p2);
          } else {
            computedDimA.push(p1);
            computedDimB.push(p2);
          }
          continue;
        }
        const isRel = e.origin === 'explicit_relation';
        if (!isFocused) {
          dimExpA.push(p1);
          dimExpB.push(p2);
        } else if (focusId) {
          if (isRel) {
            focusRelA.push(p1);
            focusRelB.push(p2);
          } else {
            focusHierA.push(p1);
            focusHierB.push(p2);
          }
        } else {
          if (isRel) {
            normRelA.push(p1);
            normRelB.push(p2);
          } else {
            normHierA.push(p1);
            normHierB.push(p2);
          }
        }
      }

      ctx.setLineDash([]);
      const strokeEdgePairs = (
        listA: ProjectedNode[],
        listB: ProjectedNode[],
        color: string,
        lineWidth: number,
        alpha: number
      ) => {
        const len = listA.length;
        if (len === 0 || alpha <= 0.01) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.beginPath();
        for (let i = 0; i < len; i++) {
          ctx.moveTo(listA[i].sx, listA[i].sy);
          ctx.lineTo(listB[i].sx, listB[i].sy);
        }
        ctx.stroke();
      };

      if (focusId) {
        strokeEdgePairs(focusHierA, focusHierB, '#D2DCEE', Math.max(0.85, s.explicitEdgeWidth * 0.95), s.explicitEdgeOpacity * 0.88);
        strokeEdgePairs(focusRelA, focusRelB, palette.accent, Math.max(1.0, s.explicitEdgeWidth * 1.35), Math.min(1, s.explicitEdgeOpacity * 1.08));

        if (!prefersReduced && !isMobile && !lowPerfMode) {
          const pA = focusRelA.length > 0 ? focusRelA : focusHierA;
          const pB = focusRelA.length > 0 ? focusRelB : focusHierB;
          if (pA.length > 0) {
            ctx.fillStyle = '#FFFFFF';
            ctx.globalAlpha = 0.88;
            const ps = 3.2;
            const hps = ps * 0.5;
            const maxPulses = Math.min(pA.length, 48);
            for (let i = 0; i < maxPulses; i++) {
              const prog = (tSec * 0.62 + i * 0.13) % 1;
              const px = pA[i].sx + (pB[i].sx - pA[i].sx) * prog;
              const py = pA[i].sy + (pB[i].sy - pA[i].sy) * prog;
              ctx.fillRect((px - hps) | 0, (py - hps) | 0, ps, ps);
            }
          }
        }

        if (computedFocA.length > 0) {
          ctx.setLineDash([4, 5]);
          ctx.strokeStyle = '#BAC8E0';
          ctx.lineWidth = 1.25;
          ctx.globalAlpha = Math.min(0.95, s.computedEdgeOpacity * 1.55);
          ctx.beginPath();
          for (let i = 0; i < computedFocA.length; i++) {
            ctx.moveTo(computedFocA[i].sx, computedFocA[i].sy);
            ctx.lineTo(computedFocB[i].sx, computedFocB[i].sy);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.globalAlpha = 1;

      // 6. Real Notion nodes with cached glow + dot sprites & deduplicated font/label caches
      projectedList.sort((a, b) => b.depth - a.depth);
      projectedRef.current = projectedList;

      // Run hover hit-test at most once per frame instead of on every raw 240Hz pointermove event
      const ph = pointerHoverRef.current;
      if (ph.dirty && ph.inside && !dragRef.current.active) {
        ph.dirty = false;
        const hit = pickNodeAt(ph.x, ph.y);
        const nextId = hit ? hit.node.id : null;
        if (nextId !== hoveredIdRef.current) {
          hoveredIdRef.current = nextId;
          onHoverRef.current(
            hit
              ? {
                  id: hit.node.id,
                  label: hit.node.label,
                  domainLabel: hit.node.domainLabel,
                  domainColor: hit.node.color,
                  kind: hit.node.kind,
                  degree: hit.node.degree,
                }
              : null
          );
        }
      }

      const maxL = s.maxLabelLength || 24;
      const titleFont = `600 ${s.labelSize}px "IBM Plex Mono", ui-monospace, monospace`;
      const subSize = Math.max(9, s.labelSize - 2);
      const subFont = `400 ${subSize}px "IBM Plex Mono", ui-monospace, monospace`;
      let lastFont = '';
      let labelCount = 0;

      const hasSpawns = spawnMapRef.current.size > 0;
      const coreWhiteSprite = getNodeDotSprite(dotCacheRef.current, '#FFFFFF');
      const selId = selectedRef.current;
      const hovId = hoveredIdRef.current;

      for (let i = 0; i < projectedList.length; i++) {
        const item = projectedList[i];
        const { node, sx, sy, depth, radius } = item;
        const isSelected = node.id === selId;
        const isHovered = node.id === hovId;
        const isNeighbor = Boolean(focusNeighbors && focusNeighbors.has(node.id));
        const matchesQuery = !q || node.labelLower.includes(q);

        const spawnedAt = hasSpawns ? spawnMapRef.current.get(node.id) : undefined;
        let isRecent = false;
        let spawnScale = 1;
        let recentRingAge = -1;
        if (spawnedAt !== undefined) {
          const ageMs = now - spawnedAt;
          if (ageMs > 6000) {
            spawnMapRef.current.delete(node.id);
          } else {
            isRecent = true;
            if (!prefersReduced) {
              const tPop = Math.min(1, ageMs / 750);
              spawnScale = tPop < 1 ? 0.25 + 0.75 * (1 - Math.pow(1 - tPop, 3)) + Math.sin(tPop * Math.PI) * 0.45 : 1;
              if (ageMs < 2400) recentRingAge = ageMs / 2400;
            }
          }
        }

        let opacity = Math.max(0.4, Math.min(1, 780 / depth));
        if (focusId && !isSelected && !isHovered && !isNeighbor && !isRecent) opacity *= 0.2;
        else if (q && !matchesQuery && !isRecent) opacity *= 0.15;

        // Gentle proximity magnetic bloom on nearby nodes ("boules")
        let nearBoost = 0;
        if (cursorActive) {
          const nDx = sx - cmx;
          if (nDx > -100 && nDx < 100) {
            const nDy = sy - cmy;
            if (nDy > -100 && nDy < 100) {
              const nDistSq = nDx * nDx + nDy * nDy;
              if (nDistSq < 10000) {
                nearBoost = (1 - Math.sqrt(nDistSq) * 0.01) * curField.strength;
              }
            }
          }
        }
        const drawRadius = radius * (isSelected ? 1.25 : 1) * spawnScale * (1 + nearBoost * 0.22);

        if (s.glowIntensity > 0 || isRecent || nearBoost > 0.05) {
          const sprite = getGlowSprite(glowCacheRef.current, isRecent ? '#34D399' : node.color);
          const gr = drawRadius * (isSelected || isHovered || isRecent ? 5.2 : 3.8 + nearBoost * 1.1);
          ctx.globalAlpha =
            opacity *
            Math.min(
              0.98,
              Math.max(
                isRecent ? 0.78 : nearBoost * 0.42,
                s.glowIntensity * s.brightness * (isSelected || isHovered || isRecent ? 0.9 : 0.52 + nearBoost * 0.3)
              )
            );
          ctx.drawImage(sprite, sx - gr, sy - gr, gr * 2, gr * 2);
        }

        // Colored star halo body + crisp white-hot inner pinpoint core
        ctx.globalAlpha = opacity;
        const dotSprite = isSelected || isHovered ? coreWhiteSprite : getNodeDotSprite(dotCacheRef.current, node.color);
        const ds = drawRadius * 1.1;
        ctx.drawImage(dotSprite, sx - ds, sy - ds, ds * 2, ds * 2);

        const cs = drawRadius * (isSelected || isHovered ? 0.72 : 0.56);
        ctx.globalAlpha = opacity * 0.96;
        ctx.drawImage(coreWhiteSprite, sx - cs, sy - cs, cs * 2, cs * 2);

        if (recentRingAge >= 0) {
          ctx.strokeStyle = '#34D399';
          ctx.lineWidth = Math.max(1, 2.4 * (1 - recentRingAge));
          ctx.globalAlpha = (1 - recentRingAge) * 0.9;
          ctx.beginPath();
          ctx.arc(sx, sy, drawRadius + recentRingAge * 28, 0, Math.PI * 2);
          ctx.stroke();
        }

        if (node.kind === 'database' || node.degree >= 3 || isSelected || isHovered || isRecent) {
          ctx.strokeStyle = isSelected ? '#FFFFFF' : isRecent ? '#34D399' : node.color;
          ctx.lineWidth = isSelected || isRecent ? 1.5 : 0.95;
          ctx.globalAlpha = opacity * (isSelected || isHovered || isRecent ? 0.92 : 0.52);
          if ((isSelected || isHovered) && !prefersReduced) {
            const rr = radius * (isSelected ? 2.0 : 1.8);
            const rot = tSec * (isSelected ? 0.9 : 1.4);
            ctx.beginPath();
            ctx.arc(sx, sy, rr, rot, rot + 1.15);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(sx, sy, rr, rot + Math.PI * 0.66, rot + Math.PI * 0.66 + 1.15);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(sx, sy, rr, rot + Math.PI * 1.33, rot + Math.PI * 1.33 + 1.15);
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.arc(sx, sy, drawRadius * (isSelected ? 1.75 : 1.62), 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        const isKeyNode = keyNodeIds.has(node.id);
        const showLabel =
          s.labelMode === 'hidden'
            ? false
            : s.labelMode === 'hover'
              ? isSelected || isHovered || isNeighbor
              : s.labelMode === 'always'
                ? depth < 1400 || isSelected || isHovered || isNeighbor || isRecent
                : isSelected ||
                  isHovered ||
                  isNeighbor ||
                  isRecent ||
                  (q && matchesQuery) ||
                  (!focusId && isKeyNode);

        // Liquid-smooth exponential fade-in AND fade-out on hover/reveal (zero pop-out!)
        let labelFade = showLabel || labelFadeRef.current.size > 0 ? (labelFadeRef.current.get(node.id) ?? 0) : 0;
        if (showLabel) {
          labelFade = prefersReduced ? 1 : Math.min(1, labelFade + dt * 8.2);
          labelFadeRef.current.set(node.id, labelFade);
        } else if (labelFade > 0) {
          labelFade = prefersReduced ? 0 : Math.max(0, labelFade - dt * 6.8);
          if (labelFade <= 0.015) {
            labelFade = 0;
            labelFadeRef.current.delete(node.id);
          } else {
            labelFadeRef.current.set(node.id, labelFade);
          }
        }

        if ((showLabel || labelFade > 0.015) && sx > -70 && sx < width + 70 && sy > -36 && sy < height + 36) {
          const priority = isSelected
            ? 10000
            : isHovered
              ? 9500
              : isRecent
                ? 8000
                : isNeighbor
                  ? 5000 + node.degree * 10 - depth * 0.05
                  : q && matchesQuery
                    ? 4000 + node.degree * 10
                    : isKeyNode
                      ? 3000 + (node.kind === 'database' ? 200 : 0) + node.degree * 10
                      : 1000 + (node.kind === 'database' ? 100 : 0) + node.degree * 10 - depth * 0.08;

          let cand = labelPool[labelCount];
          if (!cand) {
            cand = {
              node,
              sx: 0,
              sy: 0,
              drawRadius: 0,
              opacity: 1,
              priority: 0,
              isSelected: false,
              isHovered: false,
              isRecent: false,
            };
            labelPool.push(cand);
          }
          cand.node = node;
          cand.sx = sx;
          cand.sy = sy;
          cand.drawRadius = drawRadius;
          cand.opacity = opacity * labelFade;
          cand.priority = priority;
          cand.isSelected = isSelected;
          cand.isHovered = isHovered;
          cand.isRecent = isRecent;
          labelCount++;
        }
      }

      // 6b. Strict zero-overlap screen-space label resolver (priority-sorted + multi-slot placement)
      if (labelCount > 0) {
        activeLabels.length = labelCount;
        for (let i = 0; i < labelCount; i++) {
          activeLabels[i] = labelPool[i];
        }
        activeLabels.sort((a, b) => b.priority - a.priority);

        const safeMinX = 12;
        const safeMaxX = width - 12;
        const safeMinY = 58;
        const safeMaxY = height - 62;
        const padX = 8;
        const padY = 6;
        let placedCount = 0;

        for (let i = 0; i < activeLabels.length; i++) {
          const c = activeLabels[i];
          const { node, sx, sy, drawRadius, opacity, isSelected, isHovered, isRecent } = c;

          let shortLabel: string;
          if (isSelected || isHovered || node.label.length <= maxL) {
            shortLabel = node.label;
          } else {
            const lk = `${maxL}|${node.label}`;
            let cached = shortLabelCacheRef.current.get(lk);
            if (!cached) {
              cached = `${node.label.slice(0, maxL - 2)}…`;
              if (shortLabelCacheRef.current.size > 500) shortLabelCacheRef.current.clear();
              shortLabelCacheRef.current.set(lk, cached);
            }
            shortLabel = cached;
          }

          const subText = node.subText;

          if (lastFont !== titleFont) {
            ctx.font = titleFont;
            lastFont = titleFont;
          }
          const twKey = `${titleFont}|${shortLabel}`;
          let titleW = textWidthCacheRef.current.get(twKey);
          if (titleW === undefined) {
            titleW = ctx.measureText(shortLabel).width;
            if (textWidthCacheRef.current.size > 800) textWidthCacheRef.current.clear();
            textWidthCacheRef.current.set(twKey, titleW);
          }

          if (lastFont !== subFont) {
            ctx.font = subFont;
            lastFont = subFont;
          }
          const swKey = `${subFont}|${subText}`;
          let subW = textWidthCacheRef.current.get(swKey);
          if (subW === undefined) {
            subW = ctx.measureText(subText).width;
            if (textWidthCacheRef.current.size > 800) textWidthCacheRef.current.clear();
            textWidthCacheRef.current.set(swKey, subW);
          }

          const cardW = Math.max(titleW, subW) + 18;
          const cardH = s.labelSize + subSize + 13;
          const prefSide = sx > width - cardW - 40 ? -1 : sx < cardW + 40 ? 1 : sx >= halfW ? 1 : -1;

          // Test 10 non-overlapping placement slots around the node
          let bestBx = 0;
          let bestBy = 0;
          let foundSlot = false;

          for (let slot = 0; slot < 10; slot++) {
            let candBx = 0;
            let candBy = 0;
            const gapX = drawRadius + 22;
            const gapY = drawRadius + 14;
            if (slot === 0) {
              candBx = prefSide > 0 ? sx + gapX : sx - gapX - cardW;
              candBy = sy - gapY - cardH * 0.5;
            } else if (slot === 1) {
              candBx = prefSide > 0 ? sx - gapX - cardW : sx + gapX;
              candBy = sy - gapY - cardH * 0.5;
            } else if (slot === 2) {
              candBx = prefSide > 0 ? sx + gapX : sx - gapX - cardW;
              candBy = sy + gapY - cardH * 0.5;
            } else if (slot === 3) {
              candBx = prefSide > 0 ? sx - gapX - cardW : sx + gapX;
              candBy = sy + gapY - cardH * 0.5;
            } else if (slot === 4) {
              candBx = prefSide > 0 ? sx + gapX + 6 : sx - gapX - 6 - cardW;
              candBy = sy - gapY - cardH - 12;
            } else if (slot === 5) {
              candBx = prefSide > 0 ? sx + gapX + 6 : sx - gapX - 6 - cardW;
              candBy = sy + gapY + 12;
            } else if (slot === 6) {
              candBx = prefSide > 0 ? sx - gapX - 6 - cardW : sx + gapX + 6;
              candBy = sy - gapY - cardH - 12;
            } else if (slot === 7) {
              candBx = prefSide > 0 ? sx - gapX - 6 - cardW : sx + gapX + 6;
              candBy = sy + gapY + 12;
            } else if (slot === 8) {
              candBx = sx - cardW * 0.5;
              candBy = sy - drawRadius - cardH - 22;
            } else {
              candBx = sx - cardW * 0.5;
              candBy = sy + drawRadius + 22;
            }

            candBx = Math.max(safeMinX, Math.min(Math.max(safeMinX, safeMaxX - cardW), candBx));
            candBy = Math.max(safeMinY, Math.min(Math.max(safeMinY, safeMaxY - cardH), candBy));

            let overlaps = false;
            for (let p = 0; p < placedCount; p++) {
              const p4 = p * 4;
              if (
                candBx - padX < placedBoxes[p4 + 2] &&
                candBx + cardW + padX > placedBoxes[p4] &&
                candBy - padY < placedBoxes[p4 + 3] &&
                candBy + cardH + padY > placedBoxes[p4 + 1]
              ) {
                overlaps = true;
                break;
              }
            }

            if (!overlaps) {
              bestBx = candBx;
              bestBy = candBy;
              foundSlot = true;
              break;
            }
          }

          if (!foundSlot) {
            if (!(isSelected || isHovered)) continue;
            const gapX = drawRadius + 22;
            bestBx = Math.max(
              safeMinX,
              Math.min(Math.max(safeMinX, safeMaxX - cardW), prefSide > 0 ? sx + gapX : sx - gapX - cardW)
            );
            bestBy = Math.max(
              safeMinY,
              Math.min(Math.max(safeMinY, safeMaxY - cardH), sy - (drawRadius + 14) - cardH * 0.5)
            );
          }

          if (placedCount < 256) {
            const p4 = placedCount * 4;
            placedBoxes[p4] = bestBx;
            placedBoxes[p4 + 1] = bestBy;
            placedBoxes[p4 + 2] = bestBx + cardW;
            placedBoxes[p4 + 3] = bestBy + cardH;
            placedCount++;
          }

          // Connect elbow leader line cleanly from node edge to resolved card side
          const cardCenterX = bestBx + cardW * 0.5;
          const cardCenterY = bestBy + cardH * 0.5;
          const connectRight = cardCenterX >= sx;
          const targetEdgeX = connectRight ? bestBx : bestBx + cardW;
          const dirX = connectRight ? 1 : -1;
          const dirY = cardCenterY >= sy ? 1 : -1;
          const anchorX = sx + dirX * (drawRadius * 0.72);
          const anchorY = sy + dirY * (drawRadius * 0.42);
          const kneeX = targetEdgeX - dirX * 8;

          ctx.strokeStyle = isSelected || isHovered ? '#FFFFFF' : node.color;
          ctx.lineWidth = 0.75;
          ctx.globalAlpha = opacity * (isSelected || isHovered ? 0.85 : 0.58);
          ctx.beginPath();
          ctx.moveTo(anchorX, anchorY);
          ctx.lineTo(kneeX, cardCenterY);
          ctx.lineTo(targetEdgeX, cardCenterY);
          ctx.stroke();

          ctx.fillStyle = isSelected || isHovered ? '#FFFFFF' : node.color;
          ctx.fillRect(anchorX - 1.25, anchorY - 1.25, 2.5, 2.5);

          ctx.globalAlpha = opacity;
          ctx.fillStyle = 'rgba(3, 5, 10, 0.9)';
          ctx.fillRect(bestBx, bestBy, cardW, cardH);

          if (isSelected || isHovered) {
            ctx.strokeStyle = 'rgba(255,255,255,0.68)';
          } else {
            let bc = borderColorCacheRef.current.get(node.color);
            if (!bc) {
              bc = `${node.color}55`;
              if (borderColorCacheRef.current.size > 64) borderColorCacheRef.current.clear();
              borderColorCacheRef.current.set(node.color, bc);
            }
            ctx.strokeStyle = bc;
          }
          ctx.lineWidth = 0.85;
          ctx.strokeRect(bestBx, bestBy, cardW, cardH);

          ctx.fillStyle = isRecent ? '#34D399' : node.color;
          ctx.fillRect(bestBx + 6, bestBy + 5 + Math.floor(s.labelSize * 0.35), 4, 4);

          ctx.textAlign = 'left';
          ctx.font = titleFont;
          lastFont = titleFont;
          ctx.fillStyle = isSelected || isHovered ? '#FFFFFF' : '#F1F5F9';
          ctx.fillText(shortLabel, bestBx + 13, bestBy + 4 + s.labelSize);

          ctx.font = subFont;
          lastFont = subFont;
          ctx.fillStyle = '#94A3B8';
          ctx.fillText(subText, bestBx + 6, bestBy + cardH - 5);
        }
      }

      // Click ripple wave in 3D space
      const ripple = rippleRef.current;
      if (ripple && !prefersReduced) {
        const age = (now - ripple.startedAt) / 620;
        if (age >= 1) {
          rippleRef.current = null;
        } else {
          const dx = ripple.x - fx;
          const dy = ripple.y - fy;
          const dz = ripple.z - fz;
          const rx = dx * cosY - dz * sinY;
          const rz1 = dx * sinY + dz * cosY;
          const ry = dy * cosP - rz1 * sinP;
          const rz = dy * sinP + rz1 * cosP + dist;
          if (rz > 25) {
            const sc = fov / rz;
            const ease = 1 - Math.pow(1 - age, 3);
            ctx.globalAlpha = (1 - age) * 0.72;
            ctx.strokeStyle = ripple.color;
            ctx.lineWidth = 1.6 * (1 - age * 0.6);
            ctx.beginPath();
            ctx.arc(halfW + rx * sc, halfH + ry * sc, (10 + ease * 56) * sc * 0.85, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // 7. Grandiose 3D Supernova Shockwaves, Anamorphic Star Flares & Ballistic Ejecta (zero GC!)
      if (!prefersReduced) {
        const ringSegs = isMobile ? 36 : 56;
        for (let i = 0; i < MAX_SN; i++) {
          if (!snActive[i]) continue;
          const p = snAge[i] / snDur[i];
          const easeOut = 1 - Math.pow(1 - p, 3);
          const ox = snX[i] - fx;
          const oy = snY[i] - fy;
          const oz = snZ[i] - fz;
          const rx0 = ox * cosY - oz * sinY;
          const rz10 = ox * sinY + oz * cosY;
          const ry0 = oy * cosP - rz10 * sinP;
          const rz0 = oy * sinP + rz10 * cosP + dist;
          if (rz0 <= 25) continue;
          const sc0 = fov / rz0;
          const sx0 = halfW + rx0 * sc0;
          const sy0 = halfH + ry0 * sc0;
          const sScale = snScale[i];
          const primaryCol = paletteBuckets[snColorIdx[i]] || '#FFFFFF';
          const secondaryCol = paletteBuckets[(snColorIdx[i] + 4) % PALETTE_BUCKETS] || palette.accent;
          const isGrb = snIsGrb[i] === 1;

          // Phase A: Lingering Remnant Nebula Glow Bloom
          const nebAlpha = Math.sin(Math.min(1, p * 1.15) * Math.PI) * (1 - p * 0.45) * 0.58;
          if (nebAlpha > 0.01) {
            const nebSpr = getGlowSprite(glowCacheRef.current, p < 0.22 ? '#FFFFFF' : primaryCol);
            const nebR = Math.max(12, (28 + easeOut * 195) * sScale * sc0);
            ctx.globalAlpha = Math.min(0.85, nebAlpha * s.brightness);
            ctx.drawImage(nebSpr, sx0 - nebR, sy0 - nebR, nebR * 2, nebR * 2);
          }

          // Phase B: Blinding White-Hot Ignition Core + 4-Axis Anamorphic Diffraction Star Spikes
          if (p < 0.58) {
            const flashP = p / 0.58;
            const flashFade = Math.pow(1 - flashP, 2.2);
            const spikeLen = (35 + Math.sin(flashP * Math.PI * 0.85) * 260) * sScale * sc0;
            const coreR = Math.max(2, (16 * (1 - flashP * 0.65)) * sScale * sc0);

            ctx.globalAlpha = flashFade * 0.72;
            ctx.strokeStyle = p < 0.16 ? '#FFFFFF' : primaryCol;
            ctx.lineWidth = Math.max(1.2, 3.2 * flashFade);
            ctx.beginPath();
            ctx.moveTo(sx0 - spikeLen, sy0);
            ctx.lineTo(sx0 + spikeLen, sy0);
            ctx.moveTo(sx0, sy0 - spikeLen * 0.72);
            ctx.lineTo(sx0, sy0 + spikeLen * 0.72);
            // Diagonal cross flares
            const diagLen = spikeLen * 0.42;
            ctx.moveTo(sx0 - diagLen, sy0 - diagLen);
            ctx.lineTo(sx0 + diagLen, sy0 + diagLen);
            ctx.moveTo(sx0 + diagLen, sy0 - diagLen);
            ctx.lineTo(sx0 - diagLen, sy0 + diagLen);
            ctx.stroke();

            ctx.globalAlpha = flashFade * 0.96;
            ctx.fillStyle = '#FFFFFF';
            ctx.beginPath();
            ctx.arc(sx0, sy0, coreR, 0, Math.PI * 2);
            ctx.fill();
          }

          // Phase C: Relativistic Twin Gamma-Ray Burst Jets (for GRB / Black Hole hypernovas!)
          if (isGrb && p < 0.85) {
            const jetFade = Math.sin((p / 0.85) * Math.PI) * 0.88;
            const jetLen = (90 + easeOut * 560) * sScale;
            const jx0 = snX[i] - fx;
            const jz0 = snZ[i] - fz;
            for (let dir = -1; dir <= 1; dir += 2) {
              const jyE = snY[i] + dir * jetLen - fy;
              const rxJ = jx0 * cosY - jz0 * sinY;
              const rz1J = jx0 * sinY + jz0 * cosY;
              const ryJ = jyE * cosP - rz1J * sinP;
              const rzJ = jyE * sinP + rz1J * cosP + dist;
              if (rzJ <= 25) continue;
              const scJ = fov / rzJ;
              const sxJ = halfW + rxJ * scJ;
              const syJ = halfH + ryJ * scJ;

              ctx.globalAlpha = jetFade * 0.55;
              ctx.strokeStyle = secondaryCol;
              ctx.lineWidth = Math.max(2, 9 * (1 - p * 0.7) * sScale * sc0);
              ctx.beginPath();
              ctx.moveTo(sx0, sy0);
              ctx.lineTo(sxJ, syJ);
              ctx.stroke();

              ctx.globalAlpha = jetFade * 0.94;
              ctx.strokeStyle = '#FFFFFF';
              ctx.lineWidth = Math.max(1, 3 * (1 - p * 0.7) * sScale * sc0);
              ctx.beginPath();
              ctx.moveTo(sx0, sy0);
              ctx.lineTo(sxJ, syJ);
              ctx.stroke();
            }
          }

          // Phase D: Twin 3D Tilted Chromatic Shockwave Rings
          const ringFade = Math.max(0, 1 - p) * Math.min(1, p * 7.5);
          if (ringFade > 0.01) {
            const cTX = Math.cos(snTiltX[i]);
            const sTX = Math.sin(snTiltX[i]);
            const cTZ = Math.cos(snTiltZ[i]);
            const sTZ = Math.sin(snTiltZ[i]);
            for (let rPass = 0; rPass < 2; rPass++) {
              const rRad = (rPass === 0 ? easeOut * 310 : Math.max(0, easeOut - 0.1) * 245) * sScale;
              if (rRad < 4) continue;
              ctx.globalAlpha = ringFade * (rPass === 0 ? 0.78 : 0.42);
              ctx.strokeStyle = rPass === 0 ? (p < 0.28 ? '#FFFFFF' : primaryCol) : secondaryCol;
              ctx.lineWidth = rPass === 0 ? Math.max(0.9, 2.8 * (1 - p * 0.65)) : Math.max(0.7, 1.5 * (1 - p * 0.65));
              ctx.beginPath();
              let started = false;
              for (let k = 0; k <= ringSegs; k++) {
                const aLut = (((k / ringSegs) * TRIG_N) | 0) & TRIG_MASK;
                const lx0 = FAST_COS[aLut] * rRad;
                const lz0 = FAST_SIN[aLut] * rRad;
                // Tilt around X then Z
                const ly1 = -lz0 * sTX;
                const lz1 = lz0 * cTX;
                const wxR = snX[i] + (lx0 * cTZ - ly1 * sTZ) - fx;
                const wyR = snY[i] + (lx0 * sTZ + ly1 * cTZ) - fy;
                const wzR = snZ[i] + lz1 - fz;
                const rxR = wxR * cosY - wzR * sinY;
                const rz1R = wxR * sinY + wzR * cosY;
                const ryR = wyR * cosP - rz1R * sinP;
                const rzR = wyR * sinP + rz1R * cosP + dist;
                if (rzR <= 25) {
                  started = false;
                  continue;
                }
                const scR = fov / rzR;
                const pxR = halfW + rxR * scR;
                const pyR = halfH + ryR * scR;
                if (!started) {
                  ctx.moveTo(pxR, pyR);
                  started = true;
                } else {
                  ctx.lineTo(pxR, pyR);
                }
              }
              ctx.stroke();
            }
          }

          // Phase E: 56 High-Velocity Ballistic Ejecta Shards with tapered velocity streaks
          const ejFade = Math.max(0, 1 - p * 1.05);
          if (ejFade > 0.02) {
            const base = i * SN_EJECTA;
            const ejStep = isMobile || lowPerfMode ? 2 : 1;
            ctx.strokeStyle = p < 0.35 ? '#FFFFFF' : primaryCol;
            ctx.globalAlpha = ejFade * 0.78;
            ctx.lineWidth = Math.max(0.8, 1.8 * (1 - p * 0.5));
            ctx.beginPath();
            for (let k = 0; k < SN_EJECTA; k += ejStep) {
              const idx = base + k;
              const spd = ejSpd[idx];
              const dHead = easeOut * 340 * spd * sScale;
              const dTail = Math.max(0, dHead - (24 + (1 - p) * 44) * spd * sScale);
              const hx = snX[i] + ejDX[idx] * dHead - fx;
              const hy = snY[i] + ejDY[idx] * dHead - fy;
              const hz = snZ[i] + ejDZ[idx] * dHead - fz;
              const rxh = hx * cosY - hz * sinY;
              const rz1h = hx * sinY + hz * cosY;
              const ryh = hy * cosP - rz1h * sinP;
              const rzh = hy * sinP + rz1h * cosP + dist;
              if (rzh <= 25) continue;

              const tx = snX[i] + ejDX[idx] * dTail - fx;
              const ty = snY[i] + ejDY[idx] * dTail - fy;
              const tz = snZ[i] + ejDZ[idx] * dTail - fz;
              const rxt = tx * cosY - tz * sinY;
              const rz1t = tx * sinY + tz * cosY;
              const ryt = ty * cosP - rz1t * sinP;
              const rzt = ty * sinP + rz1t * cosP + dist;
              if (rzt <= 25) continue;

              const sch = fov / rzh;
              const sct = fov / rzt;
              ctx.moveTo(halfW + rxt * sct, halfH + ryt * sct);
              ctx.lineTo(halfW + rxh * sch, halfH + ryh * sch);
            }
            ctx.stroke();

            // Glowing white-hot shard heads
            ctx.fillStyle = '#FFFFFF';
            ctx.globalAlpha = ejFade * 0.92;
            for (let k = 0; k < SN_EJECTA; k += ejStep * 2) {
              const idx = base + k;
              const dHead = easeOut * 340 * ejSpd[idx] * sScale;
              const hx = snX[i] + ejDX[idx] * dHead - fx;
              const hy = snY[i] + ejDY[idx] * dHead - fy;
              const hz = snZ[i] + ejDZ[idx] * dHead - fz;
              const rxh = hx * cosY - hz * sinY;
              const rz1h = hx * sinY + hz * cosY;
              const ryh = hy * cosP - rz1h * sinP;
              const rzh = hy * sinP + rz1h * cosP + dist;
              if (rzh <= 25) continue;
              const sch = fov / rzh;
              const sz = Math.max(1.5, Math.min(3.5, 2.5 * sch * sScale));
              const px = halfW + rxh * sch - sz * 0.5;
              const py = halfH + ryh * sch - sz * 0.5;
              ctx.fillRect(px | 0, py | 0, sz, sz);
            }
          }
        }
      }

      // Ultra-subtle cinema flash pulse on Hypernova detonation
      if (flashAmp > 0.004 && !prefersReduced) {
        ctx.globalAlpha = flashAmp;
        ctx.fillStyle = flashColor;
        ctx.fillRect(0, 0, width, height);
        flashAmp *= Math.exp(-5.2 * dt);
      } else {
        flashAmp = 0;
      }

      ctx.globalAlpha = 1;
      if (alive && !hidden) {
        rafId = requestAnimationFrame(render);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyR') {
        const cam = camRef.current;
        cam.targetYaw = 0.42;
        cam.targetPitch = structure.defaultPitch;
        cam.targetDistance = structure.defaultDistance;
        cam.targetFocusX = 0;
        cam.targetFocusY = structure.centerY;
        cam.targetFocusZ = 0;
        cam.velYaw = 0;
        cam.velPitch = 0;
        return;
      }
      if (e.code === 'KeyN') {
        supernovaTriggerRef.current?.(true);
        return;
      }
      if (e.code === 'KeyV') {
        cinemaActive = !cinemaActive;
        if (cinemaActive) {
          onSelectRef.current(null);
          camRef.current.velYaw = 0;
          camRef.current.velPitch = 0;
        }
        return;
      }
      if (e.code === 'Escape' && selectedRef.current) {
        onSelectRef.current(null);
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        return;
      }
      keysRef.current.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };
    const onBlur = () => {
      keysRef.current.clear();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    if (!hidden) {
      rafId = requestAnimationFrame(render);
    }
    return () => {
      alive = false;
      ro?.disconnect();
      window.removeEventListener('scroll', syncCanvasSize, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [animatedNodes, edges, paletteBuckets, visibleEdgeCategories, neighborsMap, keyNodeIds, stars, structure.centerY, structure.defaultDistance, structure.defaultPitch]);

  const applyCameraPan = (screenDx: number, screenDy: number) => {
    const cam = camRef.current;
    const { width, height } = sizeRef.current;
    const fovPx = Math.max(360, Math.min(width, height) * 0.92 * settingsRef.current.fov);
    const scale = cam.distance / fovPx;
    const mx = -screenDx * scale;
    const my = -screenDy * scale;
    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    const cosP = Math.cos(cam.pitch);
    const sinP = Math.sin(cam.pitch);
    const wx = mx * cosY - my * sinP * sinY;
    const wy = my * cosP;
    const wz = -mx * sinY - my * sinP * cosY;
    cam.focusX += wx;
    cam.focusY += wy;
    cam.focusZ += wz;
    cam.targetFocusX = cam.focusX;
    cam.targetFocusY = cam.focusY;
    cam.targetFocusZ = cam.focusZ;
  };

  const pickNodeAt = (clientX: number, clientY: number): ProjectedNode | null => {
    const mx = clientX - sizeRef.current.left;
    const my = clientY - sizeRef.current.top;
    for (let i = projectedRef.current.length - 1; i >= 0; i--) {
      const p = projectedRef.current[i];
      const dx = mx - p.sx;
      const dy = my - p.sy;
      const hitR = p.radius + 6 > 11 ? p.radius + 6 : 11;
      if (dx * dx + dy * dy <= hitR * hitR) {
        return p;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
    if (pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.hypot(a.x - b.x, a.y - b.y);
      pinchMidRef.current = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
      dragRef.current.active = false;
      return;
    }
    const isPan = e.button === 2 || e.button === 1 || e.shiftKey || (e.buttons & 2) !== 0 || (e.buttons & 4) !== 0;
    dragRef.current = {
      active: true,
      moved: false,
      mode: isPan ? 'pan' : 'orbit',
      lastX: e.clientX,
      lastY: e.clientY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
      if (pinchDistRef.current !== null && dist > 10) {
        const ratio = pinchDistRef.current / dist;
        camRef.current.targetDistance = Math.min(2600, Math.max(45, camRef.current.targetDistance * ratio));
      }
      if (pinchMidRef.current) {
        applyCameraPan(mid.x - pinchMidRef.current.x, mid.y - pinchMidRef.current.y);
      }
      pinchDistRef.current = dist;
      pinchMidRef.current = mid;
      return;
    }

    const { left, top, width, height } = sizeRef.current;
    if (width > 0 && height > 0) {
      tiltRef.current.tx = ((e.clientX - left) / width - 0.5) * 2;
      tiltRef.current.ty = ((e.clientY - top) / height - 0.5) * 2;
    }

    cursorFieldRef.current.tx = e.clientX - left;
    cursorFieldRef.current.ty = e.clientY - top;
    cursorFieldRef.current.tStrength = dragRef.current.active ? 0 : 1;

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 2) dragRef.current.moved = true;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;

      const wantPan = dragRef.current.mode === 'pan' || e.shiftKey || (e.buttons & 2) !== 0 || (e.buttons & 4) !== 0;
      if (wantPan) {
        applyCameraPan(dx, dy);
        camRef.current.velYaw = 0;
        camRef.current.velPitch = 0;
      } else {
        const yawSign = Math.cos(camRef.current.pitch) < 0 ? -1 : 1;
        camRef.current.yaw += dx * 0.0065 * yawSign;
        camRef.current.pitch += dy * 0.0065;
        camRef.current.targetPitch = camRef.current.pitch;
        camRef.current.targetYaw = camRef.current.yaw;
        camRef.current.velYaw = camRef.current.velYaw * 0.45 + dx * 0.004 * yawSign * 0.55;
        camRef.current.velPitch = camRef.current.velPitch * 0.45 + dy * 0.004 * 0.55;
      }
      tiltRef.current.tx = 0;
      tiltRef.current.ty = 0;
      return;
    }

    pointerHoverRef.current.x = e.clientX;
    pointerHoverRef.current.y = e.clientY;
    pointerHoverRef.current.inside = true;
    pointerHoverRef.current.dirty = true;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchDistRef.current = null;
      pinchMidRef.current = null;
    }
    const wasLeftClick = dragRef.current.active && !dragRef.current.moved && dragRef.current.mode === 'orbit' && e.button === 0;
    dragRef.current.active = false;
    if (wasLeftClick) {
      const hit = pickNodeAt(e.clientX, e.clientY);
      if (hit) {
        rippleRef.current = {
          x: hit.node.x,
          y: hit.node.y,
          z: hit.node.z,
          startedAt: performance.now(),
          color: hit.node.color,
        };
      }
      onSelectRef.current(hit ? hit.node.id : null);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = pickNodeAt(e.clientX, e.clientY);
    const cam = camRef.current;
    if (hit) {
      cam.targetFocusX = hit.node.x;
      cam.targetFocusY = hit.node.y;
      cam.targetFocusZ = hit.node.z;
      cam.targetDistance = Math.min(cam.targetDistance, 260);
      onSelectRef.current(hit.node.id);
    } else if (cam.targetDistance < 160) {
      cam.targetFocusX = 0;
      cam.targetFocusY = structure.centerY;
      cam.targetFocusZ = 0;
      cam.targetDistance = structure.defaultDistance;
    } else {
      cam.targetDistance = Math.max(85, cam.targetDistance * 0.62);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const dy = Math.max(-180, Math.min(180, e.deltaY));
    const factor = Math.exp(dy * 0.00145);
    camRef.current.targetDistance = Math.min(2600, Math.max(45, camRef.current.targetDistance * factor));
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
      onPointerCancel={(e) => {
        pointersRef.current.delete(e.pointerId);
        pinchDistRef.current = null;
        pinchMidRef.current = null;
        dragRef.current.active = false;
      }}
      onPointerLeave={() => {
        tiltRef.current.tx = 0;
        tiltRef.current.ty = 0;
        cursorFieldRef.current.tStrength = 0;
        pointerHoverRef.current.inside = false;
        pointerHoverRef.current.dirty = false;
        if (!dragRef.current.active && hoveredIdRef.current) {
          hoveredIdRef.current = null;
          onHoverRef.current(null);
        }
      }}
      onWheel={handleWheel}
      className="h-full w-full transform-gpu will-change-transform cursor-grab active:cursor-grabbing touch-none"
      aria-label="Univers 3D interactif Knowledge Universe"
    />
  );
});
