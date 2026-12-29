import { memo, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { DomainConfig, EdgeCategory, UniverseEdge, UniverseNode } from '../types/universe.ts';
import { UNCLASSIFIED_DOMAIN } from '../types/universe.ts';
import {
  GRAPH_THEMES,
  type GraphVisualSettings,
  type QualityTier,
  type SpaceEnvironmentId,
} from '../lib/graphSettings.ts';
import { computeNodeTarget3D, type Vec3 } from '../lib/morphShapes.ts';
import { buildHeroModel, NODE_WORLD_SCALE, type HeroModelHandle } from '../lib/three/models.ts';
import { createNebulaBackdropTexture, createSoftDiscTexture } from '../lib/three/textures.ts';
import { OrbitGraph3D } from './OrbitGraph3D.tsx';

export interface UniverseEngine3DProps {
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
  onHoverNode: (
    info: {
      id: string;
      label: string;
      domainLabel: string;
      domainColor: string;
      kind: 'page' | 'database';
      degree: number;
    } | null
  ) => void;
  onMetaChange?: (meta: {
    isScientific: boolean;
    caption: string;
    activeTier: Exclude<QualityTier, 'auto'>;
  }) => void;
}

interface TierConfig {
  id: Exclude<QualityTier, 'auto'>;
  maxDpr: number;
  antialias: boolean;
  texSize: number;
  anisotropy: number;
  particleMultiplier: number;
  detailSegments: number;
  starCount: number;
  maxComets: number;
}

const TIER_CONFIGS: Record<Exclude<QualityTier, 'auto'>, TierConfig> = {
  ultra: {
    id: 'ultra',
    maxDpr: 1.5,
    antialias: true,
    texSize: 1024,
    anisotropy: 8,
    particleMultiplier: 1.0,
    detailSegments: 64,
    starCount: 2800,
    maxComets: 5,
  },
  high: {
    id: 'high',
    maxDpr: 1.35,
    antialias: true,
    texSize: 512,
    anisotropy: 4,
    particleMultiplier: 0.8,
    detailSegments: 48,
    starCount: 1900,
    maxComets: 4,
  },
  balanced: {
    id: 'balanced',
    maxDpr: 1.15,
    antialias: true,
    texSize: 512,
    anisotropy: 2,
    particleMultiplier: 0.58,
    detailSegments: 36,
    starCount: 1300,
    maxComets: 3,
  },
  performance: {
    id: 'performance',
    maxDpr: 1.0,
    antialias: false,
    texSize: 256,
    anisotropy: 1,
    particleMultiplier: 0.38,
    detailSegments: 24,
    starCount: 800,
    maxComets: 2,
  },
};

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /swiftshader|llvmpipe|software|mesa offscreen|subzero/i.test(renderer);
  } catch {
    return false;
  }
}

function resolveQualityTier(tier: QualityTier, isSoftwareGl: boolean): TierConfig {
  if (isSoftwareGl) return TIER_CONFIGS.performance;
  if (tier !== 'auto') return TIER_CONFIGS[tier];
  if (typeof window === 'undefined') return TIER_CONFIGS.high;
  const w = window.innerWidth;
  const cores = navigator.hardwareConcurrency || 4;
  if (w < 768) return TIER_CONFIGS.balanced;
  if (w >= 1440 && cores >= 8) return TIER_CONFIGS.ultra;
  return TIER_CONFIGS.high;
}

function envBackdrop(env: SpaceEnvironmentId, themeBg: string): { bg: string; fogColor: string; fogDensity: number; keyColor: string; rimColor: string } {
  switch (env) {
    case 'cybergrid':
      return { bg: '#030815', fogColor: '#051026', fogDensity: 0.012, keyColor: '#e0f2fe', rimColor: '#0ea5e9' };
    case 'warp':
      return { bg: '#020511', fogColor: '#040a1f', fogDensity: 0.01, keyColor: '#f0f9ff', rimColor: '#60a5fa' };
    case 'solar':
      return { bg: '#070306', fogColor: '#110607', fogDensity: 0.013, keyColor: '#ffedd5', rimColor: '#f97316' };
    case 'nebula':
      return { bg: '#03040c', fogColor: '#060818', fogDensity: 0.011, keyColor: '#fff5e6', rimColor: '#818cf8' };
    case 'void':
    default:
      return { bg: themeBg || '#020306', fogColor: '#020306', fogDensity: 0.008, keyColor: '#f8fafc', rimColor: '#94a3b8' };
  }
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

interface NodeAnimState {
  id: string;
  label: string;
  shortLabel: string;
  domainLabel: string;
  domainColor: string;
  kind: 'page' | 'database';
  degree: number;
  baseScale: number;
  cur: THREE.Vector3;
  target: THREE.Vector3;
  phase: number;
  color: THREE.Color;
  matchesSearch: boolean;
}

interface CometState {
  group: THREE.Group;
  orbitR: number;
  speed: number;
  tiltX: number;
  tiltZ: number;
  phase: number;
}

const _tmpObj = new THREE.Object3D();
const _tmpRingObj = new THREE.Object3D();
const _tmpColor = new THREE.Color();
const _projVec = new THREE.Vector3();
const _midVec = new THREE.Vector3();
const _ctrlVec = new THREE.Vector3();
const _arcVec = new THREE.Vector3();
const _dirVec = new THREE.Vector3();
const ARC_SEGMENTS = 6;

interface PreparedLabelNode {
  id: string;
  shortLabel: string;
  domainLabel: string;
  domainColor: string;
  kind: 'page' | 'database';
}

const NodeLabelsOverlay = memo(function NodeLabelsOverlay({
  nodes,
  labelSize,
  containerRef,
  labelRefs,
}: {
  nodes: PreparedLabelNode[];
  labelSize: number;
  containerRef: RefObject<HTMLDivElement | null>;
  labelRefs: RefObject<Map<string, HTMLDivElement>>;
}) {
  return (
    <div ref={containerRef} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {nodes.map((n) => (
        <div
          key={n.id}
          ref={(el) => {
            if (el) labelRefs.current.set(n.id, el);
            else labelRefs.current.delete(n.id);
          }}
          style={{
            fontSize: `${labelSize}px`,
            opacity: 0,
            willChange: 'transform, opacity',
            textShadow: '0 1px 6px rgba(0, 0, 0, 0.96), 0 0 14px rgba(0, 0, 0, 0.9)',
          }}
          className="font-mono-data absolute top-0 left-0 flex max-w-[230px] flex-col items-center whitespace-nowrap transition-opacity duration-150"
        >
          <div className="flex items-center gap-1.5">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{
                backgroundColor: n.kind === 'database' ? '#fbbf24' : n.domainColor,
                boxShadow: `0 0 6px ${n.kind === 'database' ? '#fbbf24' : n.domainColor}`,
              }}
            />
            <span className={`truncate font-medium ${n.kind === 'database' ? 'text-amber-100' : 'text-slate-100'}`}>
              {n.shortLabel}
            </span>
          </div>
          {n.kind === 'database' && (
            <span className="text-[9px] font-medium tracking-wider text-amber-300/85 uppercase">
              Base · {n.domainLabel}
            </span>
          )}
        </div>
      ))}
    </div>
  );
});

export const UniverseEngine3D = memo(function UniverseEngine3D(props: UniverseEngine3DProps) {
  const {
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
    onSelectNode,
    onHoverNode,
    onMetaChange,
  } = props;

  const [webglFailed, setWebglFailed] = useState(false);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelContainerRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Latest reactive props stored in refs so the rAF loop never triggers re-renders or stalls
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const selectedIdRef = useRef(selectedNodeId);
  selectedIdRef.current = selectedNodeId;
  const hoveredIdRef = useRef<string | null>(null);
  const recentIdsRef = useRef(recentNodeIds);
  recentIdsRef.current = recentNodeIds;
  const onSelectRef = useRef(onSelectNode);
  onSelectRef.current = onSelectNode;
  const onHoverRef = useRef(onHoverNode);
  onHoverRef.current = onHoverNode;
  const onMetaRef = useRef(onMetaChange);
  onMetaRef.current = onMetaChange;

  // Imperative handles shared across React effects
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const heroRef = useRef<HeroModelHandle | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const tierRef = useRef<TierConfig>(TIER_CONFIGS.high);
  const isSoftwareGlRef = useRef(false);
  const viewportSizeRef = useRef({ w: 1, h: 1 });
  const nodeStatesRef = useRef<NodeAnimState[]>([]);
  const nodeMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const dbMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const pageIndicesRef = useRef<number[]>([]);
  const dbIndicesRef = useRef<number[]>([]);
  const pageSlotByNodeRef = useRef<Int32Array>(new Int32Array(0));
  const dbSlotByNodeRef = useRef<Int32Array>(new Int32Array(0));
  const edgesDirtyRef = useRef(true);
  const nodeLayerDirtyRef = useRef(true);
  const labelStateCacheRef = useRef<Map<string, { op: string; sx: number; sy: number }>>(new Map());
  const nodeRingRef = useRef<THREE.InstancedMesh | null>(null);
  const nodeHaloRef = useRef<THREE.Points | null>(null);
  const neighborMapRef = useRef<Map<string, Set<string>>>(new Map());
  const nodeIdxByIdRef = useRef<Map<string, number>>(new Map());
  const edgeLinesRef = useRef<{
    explicit: THREE.LineSegments | null;
    computed: THREE.LineSegments | null;
    explicitPairs: Array<[number, number]>;
    computedPairs: Array<[number, number]>;
    explicitReveal: Float32Array;
    computedReveal: Float32Array;
    explicitDir: Int8Array;
    computedDir: Int8Array;
    explicitPosStale: boolean;
    computedPosStale: boolean;
  }>({
    explicit: null,
    computed: null,
    explicitPairs: [],
    computedPairs: [],
    explicitReveal: new Float32Array(0),
    computedReveal: new Float32Array(0),
    explicitDir: new Int8Array(0),
    computedDir: new Int8Array(0),
    explicitPosStale: true,
    computedPosStale: true,
  });
  const lightsRef = useRef<{ hemi: THREE.HemisphereLight; key: THREE.DirectionalLight; rim: THREE.DirectionalLight } | null>(null);
  const nebulaMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const supernovaStateRef = useRef({ active: false, progress: 0 });
  const cinemaStateRef = useRef({ active: false, t: 0 });
  const camTargetGoalRef = useRef<{ dist: number; pitch: number; y: number } | null>(null);
  const prevShapeRef = useRef(settings.shape);
  const draggedNodeIdRef = useRef<string | null>(null);
  const nodeCustomOffsetsRef = useRef<Map<string, THREE.Vector3>>(new Map());

  // Build deterministic node layout metadata whenever Notion data or search changes
  const preparedNodes = useMemo(() => {
    const degreeMap = new Map<string, number>();
    for (const e of edges) {
      degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + 1);
    }

    const q = searchQuery.trim().toLowerCase();
    const maxLen = settings.maxLabelLength || 24;
    const domainList = domains.length ? domains : [UNCLASSIFIED_DOMAIN];
    const domainIndexMap = new Map<string, number>();
    domainList.forEach((dm, i) => domainIndexMap.set(dm.id, i));

    // Precompute cluster centers on a gentle 3D sphere
    const clusterCenters = new Map<string, Vec3>();
    domainList.forEach((dm, idx) => {
      const a = (idx / Math.max(1, domainList.length)) * Math.PI * 2;
      const yOff = ((idx % 3) - 1) * 48;
      clusterCenters.set(dm.id, { x: Math.cos(a) * 115, y: yOff, z: Math.sin(a) * 115 });
    });

    const sortedByTime = [...nodes].sort((a, b) => {
      const ta = a.lastEditedTime ? Date.parse(a.lastEditedTime) : 0;
      const tb = b.lastEditedTime ? Date.parse(b.lastEditedTime) : 0;
      return ta - tb;
    });
    const chronoMap = new Map<string, number>();
    sortedByTime.forEach((n, i) => chronoMap.set(n.id, sortedByTime.length > 1 ? i / (sortedByTime.length - 1) : 0.5));

    return nodes.map((n, index) => {
      const dom = domainMap.get(n.id) || UNCLASSIFIED_DOMAIN;
      const degree = degreeMap.get(n.id) || 0;
      const seed = hashString(n.id) + layoutVersion * 997;
      const center = clusterCenters.get(dom.id) || { x: 0, y: 0, z: 0 };
      const layerIdx = domainIndexMap.get(dom.id) || 0;
      const chrono = chronoMap.get(n.id) ?? 0.5;
      const rawTarget = computeNodeTarget3D(
        settings.shape,
        index,
        nodes.length,
        seed,
        center,
        settings.spacing,
        chrono,
        layerIdx,
        domainList.length,
        settings.atomStyle,
        settings.dnaStyle,
        settings.blackHoleStyle,
        settings.planetStyle,
        settings.galaxyStyle,
        settings.portalStyle
      );
      const scale =
        settings.nodeSizeMode === 'uniform'
          ? 0.088
          : settings.nodeSizeMode === 'recency'
            ? 0.068 + chrono * 0.068
            : Math.min(0.165, 0.068 + Math.log1p(degree) * 0.032);
      const title = n.title || 'Sans titre';
      const shortLabel = title.length > maxLen ? `${title.slice(0, maxLen - 1)}…` : title;
      const matchesSearch = !q || title.toLowerCase().includes(q) || dom.label.toLowerCase().includes(q);
      return {
        id: n.id,
        label: title,
        shortLabel,
        domainLabel: dom.label,
        domainColor: dom.color || '#7AA2F7',
        kind: n.kind,
        degree,
        baseScale: scale,
        target: new THREE.Vector3(
          rawTarget.x * NODE_WORLD_SCALE,
          -rawTarget.y * NODE_WORLD_SCALE,
          rawTarget.z * NODE_WORLD_SCALE
        ),
        phase: (seed % 628) / 100,
        matchesSearch,
      };
    });
  }, [
    nodes,
    edges,
    domains,
    domainMap,
    searchQuery,
    layoutVersion,
    settings.shape,
    settings.spacing,
    settings.nodeSizeMode,
    settings.maxLabelLength,
    settings.atomStyle,
    settings.dnaStyle,
    settings.blackHoleStyle,
    settings.planetStyle,
    settings.galaxyStyle,
    settings.portalStyle,
  ]);

  // Synchronize node animation states without recreating meshes unnecessarily
  useEffect(() => {
    const prevMap = new Map<string, THREE.Vector3>();
    for (const s of nodeStatesRef.current) prevMap.set(s.id, s.cur.clone());

    const nextStates: NodeAnimState[] = preparedNodes.map((pn) => {
      const prevCur = prevMap.get(pn.id);
      return {
        id: pn.id,
        label: pn.label,
        shortLabel: pn.shortLabel,
        domainLabel: pn.domainLabel,
        domainColor: pn.domainColor,
        kind: pn.kind,
        degree: pn.degree,
        baseScale: pn.baseScale,
        cur: prevCur || pn.target.clone(),
        target: pn.target.clone(),
        phase: pn.phase,
        color: new THREE.Color(pn.domainColor),
        matchesSearch: pn.matchesSearch,
      };
    });
    nodeStatesRef.current = nextStates;

    const scene = sceneRef.current;
    if (!scene) return;

    // Rebuild layered page crystal + database diamond crystal + orbital ring + starflare halo meshes if counts changed
    const disposeNodeLayer = () => {
      if (nodeMeshRef.current) {
        scene.remove(nodeMeshRef.current);
        nodeMeshRef.current.geometry.dispose();
        (nodeMeshRef.current.material as THREE.Material).dispose();
        nodeMeshRef.current = null;
      }
      if (dbMeshRef.current) {
        scene.remove(dbMeshRef.current);
        dbMeshRef.current.geometry.dispose();
        (dbMeshRef.current.material as THREE.Material).dispose();
        dbMeshRef.current = null;
      }
      if (nodeRingRef.current) {
        scene.remove(nodeRingRef.current);
        nodeRingRef.current.geometry.dispose();
        (nodeRingRef.current.material as THREE.Material).dispose();
        nodeRingRef.current = null;
      }
      if (nodeHaloRef.current) {
        scene.remove(nodeHaloRef.current);
        nodeHaloRef.current.geometry.dispose();
        (nodeHaloRef.current.material as THREE.Material).dispose();
        nodeHaloRef.current = null;
      }
    };

    const pageIndices: number[] = [];
    const dbIndices: number[] = [];
    const pageSlotArr = new Int32Array(nextStates.length).fill(-1);
    const dbSlotArr = new Int32Array(nextStates.length).fill(-1);
    for (let i = 0; i < nextStates.length; i++) {
      if (nextStates[i].kind === 'database') {
        dbSlotArr[i] = dbIndices.length;
        dbIndices.push(i);
      } else {
        pageSlotArr[i] = pageIndices.length;
        pageIndices.push(i);
      }
    }
    pageIndicesRef.current = pageIndices;
    dbIndicesRef.current = dbIndices;
    pageSlotByNodeRef.current = pageSlotArr;
    dbSlotByNodeRef.current = dbSlotArr;
    edgesDirtyRef.current = true;
    nodeLayerDirtyRef.current = true;

    const needsRebuild =
      (nodeMeshRef.current ? nodeMeshRef.current.count : 0) !== pageIndices.length ||
      (dbMeshRef.current ? dbMeshRef.current.count : 0) !== dbIndices.length ||
      (nodeRingRef.current ? nodeRingRef.current.count : 0) !== nextStates.length;

    if (needsRebuild) {
      disposeNodeLayer();
    }

    if (nextStates.length > 0 && needsRebuild) {
      // 1A. Smooth glowing cosmic star-orb core for Notion Pages (80-tri icosahedron, 4.8x lighter than sphere)
      if (pageIndices.length > 0) {
        const coreGeo = new THREE.IcosahedronGeometry(0.68, 1);
        const coreMat = new THREE.MeshBasicMaterial({
          color: '#ffffff',
          toneMapped: false,
        });
        const coreMesh = new THREE.InstancedMesh(coreGeo, coreMat, pageIndices.length);
        coreMesh.frustumCulled = false;
        scene.add(coreMesh);
        nodeMeshRef.current = coreMesh;
      }

      // 1B. Brighter Nexus Star-Orb Core for Notion Databases
      if (dbIndices.length > 0) {
        const dbGeo = new THREE.IcosahedronGeometry(0.96, 1);
        const dbMat = new THREE.MeshBasicMaterial({
          color: '#ffffff',
          toneMapped: false,
        });
        const dbMesh = new THREE.InstancedMesh(dbGeo, dbMat, dbIndices.length);
        dbMesh.frustumCulled = false;
        scene.add(dbMesh);
        dbMeshRef.current = dbMesh;
      }

      // 2. Hairline Holographic Reticle Ring around Databases, Focused & Neighbor nodes
      const ringGeo = new THREE.TorusGeometry(1.88, 0.028, 6, 48);
      const ringMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, nextStates.length);
      ringMesh.frustumCulled = false;
      scene.add(ringMesh);
      nodeRingRef.current = ringMesh;

      // 3. Cosmic Star-Orb Corona + 4-Point Diffraction Glint + Database Target Ring (GPU Shader)
      const haloGeo = new THREE.BufferGeometry();
      haloGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nextStates.length * 3), 3));
      haloGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nextStates.length * 3), 3));
      haloGeo.setAttribute('aScale', new THREE.BufferAttribute(new Float32Array(nextStates.length), 1));
      haloGeo.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(nextStates.length), 1));
      haloGeo.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(nextStates.length), 1));
      haloGeo.setAttribute('aDim', new THREE.BufferAttribute(new Float32Array(nextStates.length).fill(1), 1));
      const haloMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uGlow: { value: 1.0 },
          uDpr: { value: rendererRef.current?.getPixelRatio() ?? 1.5 },
        },
        vertexShader: /* glsl */ `
          attribute float aScale;
          attribute float aPhase;
          attribute float aKind;
          attribute float aDim;
          attribute vec3 color;
          varying vec3 vColor;
          varying float vPulse;
          varying float vKind;
          varying float vDim;
          uniform float uTime;
          uniform float uDpr;
          void main() {
            vColor = color;
            vKind = aKind;
            vDim = aDim;
            vPulse = 0.85 + 0.15 * sin(uTime * 2.0 + aPhase);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = clamp(aScale * uDpr * 340.0 / max(2.0, -mv.z), 12.0 * uDpr, 118.0 * uDpr);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying float vPulse;
          varying float vKind;
          varying float vDim;
          uniform float uGlow;
          void main() {
            vec2 uv = gl_PointCoord - 0.5;
            float r2 = dot(uv, uv);
            if (r2 > 0.25) discard;
            float r = sqrt(r2);
            float inv = max(0.0, 1.0 - r * 2.0);
            float soft = inv * inv * sqrt(inv) * 0.58;
            float core = exp(-r2 * 44.0) * 0.96;
            vec2 auv = abs(uv);
            float rayH = exp(-auv.y * 30.0) * exp(-auv.x * 5.0) * (0.35 + vKind * 0.35);
            float rayV = exp(-auv.x * 30.0) * exp(-auv.y * 5.0) * (0.35 + vKind * 0.35);
            // Distinct crisp glowing nexus halo ring for Databases & focused nodes
            float dbRing = vKind > 0.5 ? exp(-pow((r - 0.31) * 28.0, 2.0)) * 0.55 : 0.0;
            float alpha = clamp((soft + core + rayH + rayV + dbRing) * vPulse * uGlow * vDim, 0.0, 1.0);
            vec3 col = mix(vColor, vec3(1.0), clamp(core * 0.78 + dbRing * 0.35, 0.0, 1.0)) * (1.16 + core * 0.65);
            gl_FragColor = vec4(col, alpha);
          }
        `,
      });
      const haloPts = new THREE.Points(haloGeo, haloMat);
      haloPts.frustumCulled = false;
      scene.add(haloPts);
      nodeHaloRef.current = haloPts;
    }

    if (nodeRingRef.current && nodeHaloRef.current && nextStates.length > 0) {
      const hCol = nodeHaloRef.current.geometry.attributes.color as THREE.BufferAttribute;
      const hPh = nodeHaloRef.current.geometry.attributes.aPhase as THREE.BufferAttribute;
      const hKind = nodeHaloRef.current.geometry.attributes.aKind as THREE.BufferAttribute;
      const goldAccent = new THREE.Color('#fbbf24');
      const whiteTint = new THREE.Color('#ffffff');

      for (let i = 0; i < pageIndices.length; i++) {
        const st = nextStates[pageIndices[i]];
        _tmpColor.copy(st.color);
        if (!st.matchesSearch) _tmpColor.multiplyScalar(0.18);
        else _tmpColor.lerp(whiteTint, 0.42);
        nodeMeshRef.current?.setColorAt(i, _tmpColor);
      }
      if (nodeMeshRef.current?.instanceColor) nodeMeshRef.current.instanceColor.needsUpdate = true;

      for (let i = 0; i < dbIndices.length; i++) {
        const st = nextStates[dbIndices[i]];
        _tmpColor.copy(st.color).lerp(goldAccent, 0.58);
        if (!st.matchesSearch) _tmpColor.multiplyScalar(0.22);
        else _tmpColor.lerp(whiteTint, 0.34);
        dbMeshRef.current?.setColorAt(i, _tmpColor);
      }
      if (dbMeshRef.current?.instanceColor) dbMeshRef.current.instanceColor.needsUpdate = true;

      for (let i = 0; i < nextStates.length; i++) {
        const st = nextStates[i];
        _tmpColor.copy(st.color);
        if (st.kind === 'database') _tmpColor.lerp(goldAccent, 0.65);
        if (!st.matchesSearch) _tmpColor.multiplyScalar(0.18);
        else _tmpColor.lerp(whiteTint, st.kind === 'database' ? 0.28 : 0.2);
        nodeRingRef.current.setColorAt(i, st.matchesSearch ? (st.kind === 'database' ? goldAccent : st.color) : _tmpColor);
        hCol.setXYZ(i, _tmpColor.r, _tmpColor.g, _tmpColor.b);
        hPh.setX(i, st.phase);
        hKind.setX(i, st.kind === 'database' ? 1 : 0);
      }
      if (nodeRingRef.current.instanceColor) nodeRingRef.current.instanceColor.needsUpdate = true;
      hCol.needsUpdate = true;
      hPh.needsUpdate = true;
      hKind.needsUpdate = true;
    }

    // Build neighbor lookup map & curved Bezier edge LineSegments (hidden by default; reveal-animated on node hover!)
    const idxMap = new Map<string, number>();
    nextStates.forEach((s, i) => idxMap.set(s.id, i));
    nodeIdxByIdRef.current = idxMap;
    const nMap = new Map<string, Set<string>>();
    const explicitPairs: Array<[number, number]> = [];
    const computedPairs: Array<[number, number]> = [];
    for (const e of edges) {
      if (!visibleEdgeCategories[e.category]) continue;
      const a = idxMap.get(e.source);
      const b = idxMap.get(e.target);
      if (a === undefined || b === undefined) continue;
      if (!nMap.has(e.source)) nMap.set(e.source, new Set());
      if (!nMap.has(e.target)) nMap.set(e.target, new Set());
      nMap.get(e.source)!.add(e.target);
      nMap.get(e.target)!.add(e.source);
      if (e.category === 'explicit') explicitPairs.push([a, b]);
      else computedPairs.push([a, b]);
    }
    neighborMapRef.current = nMap;

    const rebuildCurvedLines = (
      old: THREE.LineSegments | null,
      pairs: Array<[number, number]>,
      colorHex: string,
      opacity: number,
      pulseSpeed: number
    ) => {
      if (old) {
        scene.remove(old);
        old.geometry.dispose();
        (old.material as THREE.Material).dispose();
      }
      if (pairs.length === 0) return null;
      const segs = ARC_SEGMENTS;
      const vertCount = pairs.length * segs * 2;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3));
      const tArr = new Float32Array(vertCount);
      const sArr = new Float32Array(vertCount);
      const rArr = new Float32Array(vertCount * 2); // (revealProgress 0..1, dir +1/-1)
      for (let i = 0; i < pairs.length; i++) {
        for (let k = 0; k < segs; k++) {
          const base = (i * segs + k) * 2;
          tArr[base] = k / segs;
          tArr[base + 1] = (k + 1) / segs;
          sArr[base] = (i % 13) * 0.65;
          sArr[base + 1] = (i % 13) * 0.65;
        }
      }
      geo.setAttribute('aT', new THREE.BufferAttribute(tArr, 1));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(sArr, 1));
      geo.setAttribute('aReveal', new THREE.BufferAttribute(rArr, 2));
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(colorHex) },
          uOpacity: { value: opacity },
          uPulseSpeed: { value: pulseSpeed },
        },
        vertexShader: /* glsl */ `
          attribute float aT;
          attribute float aSeed;
          attribute vec2 aReveal;
          varying float vT;
          varying float vSeed;
          varying vec2 vReveal;
          void main() {
            vT = aT;
            vSeed = aSeed;
            vReveal = aReveal;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying float vT;
          varying float vSeed;
          varying vec2 vReveal;
          uniform float uTime;
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform float uPulseSpeed;
          void main() {
            float prog = vReveal.x;
            if (prog <= 0.002) discard;
            float uPos = vReveal.y >= 0.0 ? vT : (1.0 - vT);
            float headMask = smoothstep(prog + 0.035, prog - 0.14, uPos);
            if (headMask <= 0.002) discard;
            float tipSpark = exp(-pow((uPos - prog) * 15.0, 2.0)) * smoothstep(0.99, 0.72, prog) * 1.45;
            float pulse = pow(max(0.0, sin((uPos - uTime * uPulseSpeed + vSeed) * 6.28318)), 5.0);
            float endFade = smoothstep(0.0, 0.06, vT) * smoothstep(1.0, 0.94, vT);
            vec3 col = mix(uColor, vec3(1.0), clamp(pulse * 0.65 + tipSpark * 0.85, 0.0, 1.0));
            float a = (0.48 + pulse * 0.78 + tipSpark) * headMask * endFade * uOpacity * smoothstep(0.0, 0.25, prog);
            gl_FragColor = vec4(col * (1.22 + pulse * 0.85 + tipSpark * 0.95), clamp(a, 0.0, 1.0));
          }
        `,
      });
      const lines = new THREE.LineSegments(geo, mat);
      lines.frustumCulled = false;
      lines.visible = false;
      scene.add(lines);
      return lines;
    };

    const accent = GRAPH_THEMES[settings.theme].accent;
    edgeLinesRef.current.explicitPairs = explicitPairs;
    edgeLinesRef.current.computedPairs = computedPairs;
    edgeLinesRef.current.explicitReveal = new Float32Array(explicitPairs.length);
    edgeLinesRef.current.computedReveal = new Float32Array(computedPairs.length);
    edgeLinesRef.current.explicitDir = new Int8Array(explicitPairs.length).fill(1);
    edgeLinesRef.current.computedDir = new Int8Array(computedPairs.length).fill(1);
    edgeLinesRef.current.explicitPosStale = true;
    edgeLinesRef.current.computedPosStale = true;
    edgeLinesRef.current.explicit = rebuildCurvedLines(
      edgeLinesRef.current.explicit,
      explicitPairs,
      accent,
      Math.max(0.35, settings.explicitEdgeOpacity) * 0.98,
      0.72
    );
    edgeLinesRef.current.computed = rebuildCurvedLines(
      edgeLinesRef.current.computed,
      computedPairs,
      '#93c5fd',
      Math.max(0.28, settings.computedEdgeOpacity) * 0.74,
      0.52
    );
  }, [preparedNodes, edges, visibleEdgeCategories, settings.theme, settings.explicitEdgeOpacity, settings.computedEdgeOpacity, settings.qualityTier]);

  // Main WebGL engine lifecycle
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let renderer: THREE.WebGLRenderer;
    try {
      const probe = document.createElement('canvas');
      const glProbe = probe.getContext('webgl2') || probe.getContext('webgl');
      if (!glProbe) {
        setWebglFailed(true);
        return;
      }
      const isSw = detectSoftwareGl(glProbe);
      isSoftwareGlRef.current = isSw;
      const tier = resolveQualityTier(settingsRef.current.qualityTier, isSw);
      tierRef.current = tier;

      renderer = new THREE.WebGLRenderer({
        antialias: isSw ? false : tier.antialias,
        alpha: false,
        stencil: false,
        powerPreference: isSw ? 'default' : 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;
      const dpr = isSw ? 1 : Math.min(window.devicePixelRatio || 1, tier.maxDpr);
      renderer.setPixelRatio(dpr);
      renderer.setSize(mount.clientWidth || 1, mount.clientHeight || 1);
      mount.innerHTML = '';
      mount.appendChild(renderer.domElement);
      rendererRef.current = renderer;
    } catch {
      setWebglFailed(true);
      return;
    }

    const canvas = renderer.domElement;
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost, false);

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const envInit = envBackdrop(settingsRef.current.environment, GRAPH_THEMES[settingsRef.current.theme].bg);
    scene.background = new THREE.Color(envInit.bg);
    scene.fog = new THREE.FogExp2(envInit.fogColor, envInit.fogDensity);

    // PMREM RoomEnvironment only on high/ultra tiers so mobile/balanced starts fast & lean
    let pmrem: THREE.PMREMGenerator | null = null;
    let envRT: THREE.WebGLRenderTarget | null = null;
    if (tierRef.current.id === 'ultra' || tierRef.current.id === 'high') {
      pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envRT = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envRT.texture;
      roomEnv.dispose();
    }

    const width = Math.max(1, mount.clientWidth);
    const height = Math.max(1, mount.clientHeight);
    viewportSizeRef.current = { w: width, h: height };
    const camera = new THREE.PerspectiveCamera(42 * settingsRef.current.fov, width / height, 0.1, 360);
    camera.position.set(0, 2.4, 10.6);
    cameraRef.current = camera;

    // Free, ultra-fluid OrbitControls (zoomToCursor + deep dive + zero camera fight)
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.055;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.minDistance = 0.65;
    controls.maxDistance = 72.0;
    controls.rotateSpeed = 1.0;
    controls.zoomSpeed = 1.25;
    controls.panSpeed = 0.95;
    const onControlsStart = () => {
      camTargetGoalRef.current = null;
      cinemaStateRef.current.active = false;
    };
    controls.addEventListener('start', onControlsStart);
    controlsRef.current = controls;

    // 3-point balanced warm/cool studio lighting
    const hemi = new THREE.HemisphereLight('#c8dff8', '#14192b', 0.68);
    const keyLight = new THREE.DirectionalLight(envInit.keyColor, 2.35);
    keyLight.position.set(10, 12, 11);
    const rimLight = new THREE.DirectionalLight(envInit.rimColor, 1.25);
    rimLight.position.set(-11, 5, -9);
    scene.add(hemi, keyLight, rimLight);
    lightsRef.current = { hemi, key: keyLight, rim: rimLight };

    // Pre-rendered nebula dome texture (zero per-pixel 3D fBm overhead — pure GPU texture fetch!)
    const initTheme = GRAPH_THEMES[settingsRef.current.theme];
    const nebulaGeo = new THREE.SphereGeometry(140, 20, 14);
    const nebulaTex = createNebulaBackdropTexture(
      initTheme.stops[0] || '#22d3ee',
      initTheme.stops[2] || initTheme.accent
    );
    const nebulaMat = new THREE.MeshBasicMaterial({
      map: nebulaTex,
      transparent: true,
      opacity: settingsRef.current.environment === 'void' ? 0.08 : settingsRef.current.environment === 'cybergrid' ? 0.16 : 0.34,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const nebulaDome = new THREE.Mesh(nebulaGeo, nebulaMat);
    nebulaMatRef.current = nebulaMat;
    scene.add(nebulaDome);

    // Distant perimeter-only starfield (radius 32..115 — never overlaps the hero model)
    const starCount = tierRef.current.starCount;
    const sPos = new Float32Array(starCount * 3);
    const sCol = new Float32Array(starCount * 3);
    const sSize = new Float32Array(starCount);
    const sPhase = new Float32Array(starCount);
    const rand = seededRand(2026);
    for (let i = 0; i < starCount; i++) {
      const r = 34 + Math.pow(rand(), 0.7) * 78;
      const phi = Math.acos(2 * rand() - 1);
      const theta = rand() * Math.PI * 2;
      sPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      sPos[i * 3 + 1] = Math.cos(phi) * r;
      sPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
      const tint = rand();
      _tmpColor.set(tint < 0.25 ? '#bae6fd' : tint < 0.45 ? '#fde68a' : tint < 0.6 ? '#ddd6fe' : '#f8fafc');
      sCol[i * 3] = _tmpColor.r;
      sCol[i * 3 + 1] = _tmpColor.g;
      sCol[i * 3 + 2] = _tmpColor.b;
      sSize[i] = rand() < 0.08 ? 2.4 : 0.8 + rand() * 1.1;
      sPhase[i] = rand() * Math.PI * 2;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(sPhase, 1));
    const starMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0.72 },
        uDpr: { value: renderer.getPixelRatio() },
        uMouseActive: { value: 0 },
        uPointerNdc: { value: new THREE.Vector2() },
        uPointerVel: { value: new THREE.Vector2() },
        uAspect: { value: width / height },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aPhase;
        attribute vec3 color;
        varying vec3 vColor;
        varying float vTw;
        uniform float uTime;
        uniform float uDpr;
        uniform float uMouseActive;
        uniform vec2 uPointerNdc;
        uniform vec2 uPointerVel;
        uniform float uAspect;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float tw = 0.72 + 0.28 * sin(uTime * 1.4 + aPhase);
          vec3 col = color;
          float sizeMul = 1.0;
          if (uMouseActive > 0.002 || dot(uPointerVel, uPointerVel) > 0.0001) {
            vec4 clip0 = projectionMatrix * mv;
            vec2 ndc = clip0.xy / max(0.25, clip0.w);
            vec2 dScreen = (ndc - uPointerNdc) * vec2(uAspect, 1.0);
            float sDist = length(dScreen);
            float nearF = uMouseActive * exp(-sDist * sDist * 3.5);
            float wideF = uMouseActive * exp(-sDist * sDist * 0.55);
            vec2 safeDir = sDist > 0.002 ? (dScreen / sDist) : vec2(0.0, 1.0);
            mv.xy += (safeDir * nearF * 0.036 + uPointerVel * (0.02 + wideF * 0.04));
            col = mix(col, vec3(0.85, 0.96, 1.0), nearF * 0.26 + wideF * 0.08);
            tw += nearF * 0.28 + wideF * 0.1;
            sizeMul += nearF * 0.16;
          }
          vColor = col;
          vTw = tw;
          gl_PointSize = clamp(aSize * sizeMul * uDpr * (145.0 / max(15.0, -mv.z)), 1.35 * uDpr, 7.5 * uDpr);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vTw;
        uniform float uOpacity;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          if (r > 0.5) discard;
          float a = smoothstep(0.5, 0.0, r) * vTw * uOpacity;
          gl_FragColor = vec4(vColor, a);
        }
      `,
    });
    const starField = new THREE.Points(starGeo, starMat);
    scene.add(starField);

    // Subtle perimeter-only comets gliding around outer orbits (radius 13..20, NEVER crossing hero)
    const softDiscTex = createSoftDiscTexture();
    const comets: CometState[] = [];
    const cometCount = tierRef.current.maxComets;
    for (let i = 0; i < cometCount; i++) {
      const cg = new THREE.Group();
      const head = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: softDiscTex,
          color: i % 2 === 0 ? '#bae6fd' : '#fde68a',
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      head.scale.setScalar(0.52);
      cg.add(head);

      const tailGeo = new THREE.BufferGeometry();
      const tailPos = new Float32Array(24 * 3);
      tailGeo.setAttribute('position', new THREE.BufferAttribute(tailPos, 3));
      const tail = new THREE.Line(
        tailGeo,
        new THREE.LineBasicMaterial({
          color: i % 2 === 0 ? '#7dd3fc' : '#fdba74',
          transparent: true,
          opacity: 0.45,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      scene.add(cg, tail);
      comets.push({
        group: cg,
        orbitR: 13.5 + i * 1.9,
        speed: 0.14 + (i % 3) * 0.045,
        tiltX: 0.35 + i * 0.24,
        tiltZ: -0.25 + i * 0.32,
        phase: i * 1.7,
      });
      cg.userData.tail = tail;
    }

    // Rare discreet outer-halo ambient supernova shimmer
    const ambNovaMat = new THREE.MeshBasicMaterial({
      color: '#e0f2fe',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ambNova = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.72, 48), ambNovaMat);
    scene.add(ambNova);
    let ambNovaTimer = 9.0;
    let ambNovaActive = false;
    let ambNovaProg = 0;

    // Centered manual Supernova Shockwave (triggered by N / Sparkles button)
    const novaSphereMat = new THREE.MeshBasicMaterial({
      color: '#fff7ed',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const novaSphere = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 28), novaSphereMat);
    const novaRingMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const novaRing = new THREE.Mesh(new THREE.RingGeometry(0.82, 1.0, 64), novaRingMat);
    novaRing.rotation.x = Math.PI / 2 - 0.15;
    const novaLight = new THREE.PointLight('#fff0c8', 0, 26, 2);
    scene.add(novaSphere, novaRing, novaLight);

    // Build initial hero model & ensure Notion nodes/edges exist on this scene
    const buildCurrentHero = () => {
      const s = settingsRef.current;
      const theme = GRAPH_THEMES[s.theme];
      const next = buildHeroModel({
        shape: s.shape,
        blackHoleStyle: s.blackHoleStyle,
        atomStyle: s.atomStyle,
        dnaStyle: s.dnaStyle,
        planetStyle: s.planetStyle,
        galaxyStyle: s.galaxyStyle,
        portalStyle: s.portalStyle,
        stops: theme.stops,
        accent: theme.accent,
        texSize: tierRef.current.texSize,
        anisotropy: tierRef.current.anisotropy,
        particleMultiplier: tierRef.current.particleMultiplier,
        detailSegments: tierRef.current.detailSegments,
        showStructure: s.showStructure,
      });
      next.group.visible = s.showStructure;
      scene.add(next.group);
      heroRef.current = next;
      camTargetGoalRef.current = { dist: next.defaultDistance, pitch: next.defaultPitch, y: next.centerY };
      onMetaRef.current?.({
        isScientific: next.isScientific,
        caption: next.caption,
        activeTier: tierRef.current.id,
      });
    };
    buildCurrentHero();

    // Pointer raycasting for node picking + smooth 3D & view-space cursor interaction
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-10, -10);
    const smoothPtrNdc = new THREE.Vector2(0, 0);
    const pointerVel = new THREE.Vector2(0, 0);
    const mousePlane = new THREE.Plane();
    const planeNormal = new THREE.Vector3();
    const mouseHit = new THREE.Vector3();
    const smoothMouseWorld = new THREE.Vector3();
    let pointerMoved = false;
    let pointerInside = false;
    let pointerJustEntered = true;
    let prevRawPtrX = 0;
    let prevRawPtrY = 0;
    let smoothMouseActive = 0;
    let smoothPtrX = 0;
    let smoothPtrY = 0;
    let pointerDownPos = { x: 0, y: 0 };

    const updatePointer = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      pointerMoved = true;
      if (!pointerInside) {
        pointerInside = true;
        pointerJustEntered = true;
        prevRawPtrX = pointer.x;
        prevRawPtrY = pointer.y;
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      updatePointer(ev);
      if (draggedNodeIdRef.current) {
        planeNormal.copy(camera.position).sub(controls.target);
        if (planeNormal.lengthSq() > 1e-6) {
          planeNormal.normalize();
          const nodeState = nodeStatesRef.current.find((n) => n.id === draggedNodeIdRef.current);
          if (nodeState) {
            mousePlane.setFromNormalAndCoplanarPoint(planeNormal, nodeState.cur);
            raycaster.setFromCamera(pointer, camera);
            if (raycaster.ray.intersectPlane(mousePlane, mouseHit)) {
              const baseTarget = nodeState.target.clone().sub(nodeCustomOffsetsRef.current.get(nodeState.id) || new THREE.Vector3());
              const newOffset = mouseHit.clone().sub(baseTarget);
              nodeCustomOffsetsRef.current.set(nodeState.id, newOffset);
              nodeState.target.copy(baseTarget).add(newOffset);
              nodeState.cur.copy(nodeState.target);
              edgesDirtyRef.current = true;
              nodeLayerDirtyRef.current = true;
            }
          }
        }
      }
    };
    const onPointerDown = (ev: PointerEvent) => {
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
      updatePointer(ev);
      const hit = pickNodeAtPointer();
      if (hit) {
        draggedNodeIdRef.current = hit.id;
        controls.enabled = false;
      }
    };
    const onPointerLeave = () => {
      pointer.set(-10, -10);
      pointerInside = false;
      pointerJustEntered = true;
      draggedNodeIdRef.current = null;
      controls.enabled = true;
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        onHoverRef.current(null);
      }
      canvas.style.cursor = 'grab';
    };
    const pickNodeAtPointer = (): NodeAnimState | undefined => {
      const states = nodeStatesRef.current;
      if (states.length === 0) return undefined;
      // Direct O(N) screen-space projected picking (<0.01ms vs expensive 40k-triangle raycaster)
      const vw = viewportSizeRef.current.w;
      const vh = viewportSizeRef.current.h;
      const px = (pointer.x * 0.5 + 0.5) * vw;
      const py = (-pointer.y * 0.5 + 0.5) * vh;
      let best: NodeAnimState | undefined;
      let bestScore = Infinity;
      for (let i = 0; i < states.length; i++) {
        const st = states[i];
        _projVec.copy(st.cur).project(camera);
        if (_projVec.z < -1 || _projVec.z > 1) continue;
        const sx = (_projVec.x * 0.5 + 0.5) * vw;
        const sy = (-_projVec.y * 0.5 + 0.5) * vh;
        const dx = sx - px;
        const dy = sy - py;
        const dSq = dx * dx + dy * dy;
        const hitR = st.kind === 'database' ? 22 : 16;
        if (dSq <= hitR * hitR) {
          const score = Math.sqrt(dSq) + _projVec.z * 2.0;
          if (score < bestScore) {
            bestScore = score;
            best = st;
          }
        }
      }
      return best;
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (draggedNodeIdRef.current) {
        draggedNodeIdRef.current = null;
        controls.enabled = true;
      } else {
        const moved = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
        if (moved > 6) return; // dragged to orbit
        const node = pickNodeAtPointer();
        if (node) onSelectRef.current(node.id);
      }
    };

    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
    canvas.addEventListener('pointerup', onPointerUp, { passive: true });
    canvas.addEventListener('pointerleave', onPointerLeave, { passive: true });

    // ResizeObserver keeps viewport razor sharp across 4K, PC, tablet & phone rotations
    const resize = () => {
      const w = Math.max(1, mount.clientWidth);
      const h = Math.max(1, mount.clientHeight);
      viewportSizeRef.current = { w, h };
      const nextDpr = isSoftwareGlRef.current ? 1 : Math.min(window.devicePixelRatio || 1, tierRef.current.maxDpr);
      renderer.setPixelRatio(nextDpr);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    // Pause-respecting simulation clock (never freezes pixels when user hovers!)
    let rafId = 0;
    let disposed = false;
    let lastNow = performance.now();
    let simTime = 0;
    let hoverPulseTime = 0;
    let playScale = settingsRef.current.autoRotate ? 1 : 0;
    let lastPickAt = 0;
    let prevNodeFocusKey = '';
    let prevNodeScaleVal = -1;
    let prevIsOrbital = false;
    let prevRecentSet: Set<string> | undefined;
    let nodesSettled = false;
    let perfDtAccum = 0;
    let perfFrames = 0;
    let dprLockedDown = false;

    const afterDraw = (cb: FrameRequestCallback) => {
      if (disposed) return;
      if (isSoftwareGlRef.current && typeof WebGL2RenderingContext !== 'undefined') {
        const gl = renderer.getContext();
        if (gl instanceof WebGL2RenderingContext && typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const poll = () => {
            if (disposed) {
              if (sync) gl.deleteSync(sync);
              return;
            }
            if (!sync || gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED) {
              if (sync) gl.deleteSync(sync);
              rafId = requestAnimationFrame(cb);
            } else {
              rafId = requestAnimationFrame(poll);
            }
          };
          rafId = requestAnimationFrame(poll);
          return;
        }
      }
      rafId = requestAnimationFrame(cb);
    };

    const tick = (now: number) => {
      if (disposed) return;
      const rawDt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      const s = settingsRef.current;

      // Adaptive auto-DPR frame-pacing guard so 120 FPS / ultra-smooth pacing holds on every screen
      if (s.qualityTier === 'auto' && !isSoftwareGlRef.current && !dprLockedDown) {
        perfDtAccum += rawDt;
        perfFrames++;
        if (perfFrames >= 45) {
          const avgDt = perfDtAccum / perfFrames;
          perfDtAccum = 0;
          perfFrames = 0;
          const curDpr = renderer.getPixelRatio();
          if (avgDt > 0.019 && curDpr > 1.05) {
            renderer.setPixelRatio(Math.max(1.0, Math.round((curDpr - 0.25) * 20) / 20));
          } else {
            dprLockedDown = true;
          }
        }
      }

      // Smoothly transition playScale -> 0 when paused (never stalls pixels on mouseover!)
      const targetPlay = s.autoRotate ? 1 : 0;
      playScale += (targetPlay - playScale) * Math.min(1, rawDt * 8.5);
      if (!s.autoRotate && playScale < 0.015) playScale = 0;

      const simDt = rawDt * playScale;
      simTime += simDt;
      hoverPulseTime += rawDt;
      const dpr = renderer.getPixelRatio();

      // Apply camera FOV smoothly
      const targetFov = 42 * s.fov;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * 0.14;
        camera.updateProjectionMatrix();
      }

      // Smooth initial framing / reset transition (automatically cancelled when user touches camera)
      const goal = camTargetGoalRef.current;
      if (goal) {
        const framingPitch = s.framing === 'focus_top' ? 0.95 : s.framing === 'side' ? 0.05 : goal.pitch;
        const desiredY = Math.sin(framingPitch) * goal.dist + goal.y;
        const horiz = Math.cos(framingPitch) * goal.dist;
        const curAzimuth = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
        const destX = Math.sin(curAzimuth) * horiz;
        const destZ = Math.cos(curAzimuth) * horiz;
        camera.position.x += (destX - camera.position.x) * 0.12;
        camera.position.y += (desiredY - camera.position.y) * 0.12;
        camera.position.z += (destZ - camera.position.z) * 0.12;
        controls.target.x += (0 - controls.target.x) * 0.12;
        controls.target.y += (goal.y - controls.target.y) * 0.12;
        controls.target.z += (0 - controls.target.z) * 0.12;
        if (Math.hypot(destX - camera.position.x, desiredY - camera.position.y, destZ - camera.position.z) < 0.08) {
          camTargetGoalRef.current = null;
        }
      }

      // Cinema tour camera sweep
      if (cinemaStateRef.current.active) {
        cinemaStateRef.current.t += rawDt * 0.42;
        const ct = cinemaStateRef.current.t;
        if (ct > Math.PI * 2) {
          cinemaStateRef.current.active = false;
        } else {
          const r = 10.6 - Math.sin(ct) * 2.8;
          camera.position.set(Math.sin(ct) * r, 1.4 + Math.sin(ct * 2) * 2.6, Math.cos(ct) * r);
        }
      }

      // Global auto-orbit (strictly tied to Pause/Play, zero hover slowdown!)
      controls.autoRotate = playScale > 0.02 && !cinemaStateRef.current.active;
      controls.autoRotateSpeed = s.autoRotateSpeed * 2.2 * playScale;
      controls.update();

      // Smooth 3D & view-space cursor projection + momentum wake (zero heap allocation)
      const ptrFollow = Math.min(1, rawDt * 18);
      if (pointerInside) {
        smoothPtrNdc.x += (pointer.x - smoothPtrNdc.x) * ptrFollow;
        smoothPtrNdc.y += (pointer.y - smoothPtrNdc.y) * ptrFollow;
        const dx = pointerJustEntered ? 0 : Math.max(-0.25, Math.min(0.25, pointer.x - prevRawPtrX));
        const dy = pointerJustEntered ? 0 : Math.max(-0.25, Math.min(0.25, pointer.y - prevRawPtrY));
        prevRawPtrX = pointer.x;
        prevRawPtrY = pointer.y;
        pointerJustEntered = false;
        const velDecay = Math.exp(-rawDt * 8.5);
        pointerVel.x = pointerVel.x * velDecay + dx * 2.4;
        pointerVel.y = pointerVel.y * velDecay + dy * 2.4;
        planeNormal.copy(camera.position).sub(controls.target);
        if (planeNormal.lengthSq() > 1e-6) {
          planeNormal.normalize();
          mousePlane.setFromNormalAndCoplanarPoint(planeNormal, controls.target);
          raycaster.setFromCamera(pointer, camera);
          raycaster.ray.intersectPlane(mousePlane, mouseHit);
        }
      } else {
        const velDecay = Math.exp(-rawDt * 8.5);
        pointerVel.multiplyScalar(velDecay);
      }
      smoothPtrX += ((pointerInside ? pointer.x : 0) - smoothPtrX) * Math.min(1, rawDt * 7);
      smoothPtrY += ((pointerInside ? pointer.y : 0) - smoothPtrY) * Math.min(1, rawDt * 7);
      smoothMouseWorld.lerp(mouseHit, Math.min(1, rawDt * 14));
      smoothMouseActive += ((pointerInside ? 1 : 0) - smoothMouseActive) * Math.min(1, rawDt * 10);

      // Update Hero GPU pixel & 3D hybrid model
      if (heroRef.current) {
        heroRef.current.group.visible = s.showStructure;
        heroRef.current.update({
          time: simTime,
          dt: simDt,
          brightness: s.brightness,
          glowIntensity: s.glowIntensity,
          spacing: s.spacing,
          showStructure: s.showStructure,
          dpr,
          mouseWorld: smoothMouseWorld,
          mouseActive: smoothMouseActive,
          pointerNdc: smoothPtrNdc,
          pointerVel,
          aspect: camera.aspect,
        });
      }

      // Update perimeter starfield & pre-rendered nebula backdrop
      nebulaDome.visible = s.showGrid;
      if (s.showGrid) nebulaDome.rotation.y = simTime * 0.006;
      starField.visible = s.showGrid;
      starField.rotation.y += (smoothPtrX * 0.09 - starField.rotation.y) * Math.min(1, rawDt * 4.0);
      starField.rotation.x += (-smoothPtrY * 0.06 - starField.rotation.x) * Math.min(1, rawDt * 4.0);
      starMat.uniforms.uTime.value = simTime;
      starMat.uniforms.uOpacity.value = Math.min(1, 0.35 + s.ambientIntensity * 0.65);
      starMat.uniforms.uDpr.value = dpr;
      starMat.uniforms.uMouseActive.value = smoothMouseActive;
      starMat.uniforms.uPointerNdc.value.copy(smoothPtrNdc);
      starMat.uniforms.uPointerVel.value.copy(pointerVel);
      starMat.uniforms.uAspect.value = camera.aspect;

      // Update perimeter comets (stay outside radius >= 13, never cross hero!)
      const visibleComets = Math.round(comets.length * s.ambientDensity);
      comets.forEach((c, idx) => {
        const tail = c.group.userData.tail as THREE.Line;
        const show = s.showGrid && idx < visibleComets && s.ambientIntensity > 0.04;
        c.group.visible = show;
        tail.visible = show;
        if (!show) return;
        const a = c.phase + simTime * c.speed;
        const setOrbitPos = (angle: number, out: THREE.Vector3) => {
          const x0 = Math.cos(angle) * c.orbitR;
          const z0 = Math.sin(angle) * c.orbitR;
          const y1 = z0 * Math.sin(c.tiltX);
          const z1 = z0 * Math.cos(c.tiltX);
          out.set(x0 * Math.cos(c.tiltZ) - y1 * Math.sin(c.tiltZ), x0 * Math.sin(c.tiltZ) + y1 * Math.cos(c.tiltZ), z1);
        };
        setOrbitPos(a, c.group.position);
        const headMat = (c.group.children[0] as THREE.Sprite).material;
        headMat.opacity = 0.25 + s.ambientIntensity * 0.6;
        const tailMat = tail.material as THREE.LineBasicMaterial;
        tailMat.opacity = 0.12 + s.ambientIntensity * 0.36;
        const tp = tail.geometry.attributes.position as THREE.BufferAttribute;
        for (let k = 0; k < 24; k++) {
          setOrbitPos(a - k * 0.022, _projVec);
          tp.setXYZ(k, _projVec.x, _projVec.y, _projVec.z);
        }
        tp.needsUpdate = true;
      });

      // Rare discreet outer-halo ambient supernova (strictly paused when simDt == 0)
      if (simDt > 0 && s.showGrid && s.ambientIntensity > 0.1 && s.ambientDensity > 0.15) {
        if (!ambNovaActive) {
          ambNovaTimer -= simDt;
          if (ambNovaTimer <= 0) {
            ambNovaActive = true;
            ambNovaProg = 0;
            const a = Math.random() * Math.PI * 2;
            const rr = 16 + Math.random() * 6;
            ambNova.position.set(Math.cos(a) * rr, (Math.random() - 0.5) * 9, Math.sin(a) * rr);
            ambNova.lookAt(camera.position);
            ambNovaTimer = 11 + Math.random() * 14 * (1.2 - s.ambientDensity * 0.5);
          }
        } else {
          ambNovaProg += simDt * 0.42;
          if (ambNovaProg >= 1) {
            ambNovaActive = false;
            ambNovaMat.opacity = 0;
          } else {
            ambNova.scale.setScalar(0.5 + ambNovaProg * 4.2);
            ambNova.lookAt(camera.position);
            ambNovaMat.opacity = Math.sin(ambNovaProg * Math.PI) * 0.32 * s.ambientIntensity;
          }
        }
      }

      // Centered manual Supernova Shockwave (always plays out on user button trigger)
      const sn = supernovaStateRef.current;
      if (sn.active) {
        sn.progress += rawDt * 0.65;
        if (sn.progress >= 1) {
          sn.active = false;
          novaSphereMat.opacity = 0;
          novaRingMat.opacity = 0;
          novaLight.intensity = 0;
        } else {
          const p = sn.progress;
          const ease = 1 - Math.pow(1 - p, 3);
          novaSphere.scale.setScalar(0.4 + ease * 8.5);
          novaSphereMat.opacity = (1 - p) * (1 - p) * 0.55;
          novaRing.scale.setScalar(0.6 + ease * 13.5);
          novaRingMat.opacity = Math.sin(p * Math.PI) * 0.85;
          novaLight.intensity = (1 - p) * 18;
        }
      }

      // Smoothly morph crystal beacons (pages + distinct databases), orbital rings, starflare halos & Bezier arcs
      const pm = nodeMeshRef.current;
      const dm = dbMeshRef.current;
      const nr = nodeRingRef.current;
      const nh = nodeHaloRef.current;
      const states = nodeStatesRef.current;
      if ((pm || dm) && states.length > 0) {
        const selId = selectedIdRef.current;
        const hovId = hoveredIdRef.current;
        const focusId = hovId || selId;
        const focusKey = `${selId ?? ''}|${hovId ?? ''}`;
        const recent = recentIdsRef.current;
        const isOrbitalShape = s.shape === 'clusters' || s.shape === 'galaxy';
        const needsNodeUpload =
          nodeLayerDirtyRef.current ||
          simDt > 0 ||
          !nodesSettled ||
          focusKey !== prevNodeFocusKey ||
          s.nodeScale !== prevNodeScaleVal ||
          isOrbitalShape !== prevIsOrbital ||
          recent !== prevRecentSet;

        let maxMovedSq = 0;
        if (needsNodeUpload) {
          nodeLayerDirtyRef.current = false;
          prevNodeFocusKey = focusKey;
          prevNodeScaleVal = s.nodeScale;
          prevIsOrbital = isOrbitalShape;
          prevRecentSet = recent;

          const neighbors = focusId ? neighborMapRef.current.get(focusId) : undefined;
          const hPos = nh ? (nh.geometry.attributes.position as THREE.BufferAttribute) : null;
          const hScale = nh ? (nh.geometry.attributes.aScale as THREE.BufferAttribute) : null;
          const hDim = nh ? (nh.geometry.attributes.aDim as THREE.BufferAttribute) : null;
          const pageSlotArr = pageSlotByNodeRef.current;
          const dbSlotArr = dbSlotByNodeRef.current;
          const lerpAlpha = Math.min(1, rawDt * 4.5);

          for (let i = 0; i < states.length; i++) {
            const st = states[i];
            const prevX = st.cur.x;
            const prevY = st.cur.y;
            const prevZ = st.cur.z;
            st.cur.lerp(st.target, lerpAlpha);
            const dSq =
              (st.cur.x - prevX) * (st.cur.x - prevX) +
              (st.cur.y - prevY) * (st.cur.y - prevY) +
              (st.cur.z - prevZ) * (st.cur.z - prevZ);
            if (dSq > maxMovedSq) maxMovedSq = dSq;

            const bob = Math.sin(simTime * 1.45 + st.phase) * (isOrbitalShape ? 0.042 : 0.022);
            const isFocus = st.id === selId || st.id === hovId;
            const isNeighbor = Boolean(neighbors && neighbors.has(st.id));
            const isRec = Boolean(recent && recent.has(st.id));
            const isDb = st.kind === 'database';
            const dimFactor = focusId && !isFocus && !isNeighbor ? (isDb ? 0.56 : 0.42) : 1.0;
            const dbBoost = isDb ? 1.46 : (isOrbitalShape || isFocus ? 1.0 : 0.72);
            const scale = st.baseScale * s.nodeScale * dbBoost * (isFocus ? 1.72 : isNeighbor ? 1.38 : isRec ? 1.26 : 1.0) * dimFactor;

            _tmpObj.position.set(st.cur.x, st.cur.y + bob, st.cur.z);
            _tmpObj.rotation.set(0, 0, 0);
            _tmpObj.scale.setScalar(scale * 0.72);
            _tmpObj.updateMatrix();
            if (isDb && dm) {
              const slot = dbSlotArr[i];
              if (slot !== undefined && slot >= 0) dm.setMatrixAt(slot, _tmpObj.matrix);
            } else if (pm) {
              const slot = pageSlotArr[i];
              if (slot !== undefined && slot >= 0) pm.setMatrixAt(slot, _tmpObj.matrix);
            }

            if (nr) {
              const showRing = isOrbitalShape || isDb || isFocus || isNeighbor;
              if (showRing) {
                _tmpRingObj.position.set(st.cur.x, st.cur.y + bob, st.cur.z);
                const ringSpin = isFocus ? 1.8 : isDb ? 0.95 : 0.6;
                _tmpRingObj.rotation.set(
                  st.phase * 0.8 + Math.sin(simTime * 0.5 + st.phase) * 0.35,
                  simTime * ringSpin + st.phase,
                  st.phase * 0.5
                );
                _tmpRingObj.scale.setScalar(scale * (isDb ? 1.34 : isFocus ? 1.42 : isNeighbor ? 1.22 : 1.05));
              } else {
                _tmpRingObj.position.set(st.cur.x, st.cur.y + bob, st.cur.z);
                _tmpRingObj.scale.setScalar(0);
              }
              _tmpRingObj.updateMatrix();
              nr.setMatrixAt(i, _tmpRingObj.matrix);
            }

            if (hPos && hScale && hDim) {
              hPos.setXYZ(i, st.cur.x, st.cur.y + bob, st.cur.z);
              const haloMult = isFocus ? 2.65 : isNeighbor ? 1.92 : isRec ? 1.7 : (isOrbitalShape || isDb ? 1.42 : 0.95);
              hScale.setX(i, scale * (isDb ? 1.72 : 1.05) * haloMult);
              hDim.setX(i, focusId && !isFocus && !isNeighbor ? 0.34 : 1.0);
            }
          }
          nodesSettled = maxMovedSq <= 1e-7;
          if (pm) pm.instanceMatrix.needsUpdate = true;
          if (dm) dm.instanceMatrix.needsUpdate = true;
          if (nr) nr.instanceMatrix.needsUpdate = true;
          if (nh && hPos && hScale && hDim) {
            hPos.needsUpdate = true;
            hScale.needsUpdate = true;
            hDim.needsUpdate = true;
          }
        }

        if (nh) {
          const hMat = nh.material as THREE.ShaderMaterial;
          hMat.uniforms.uTime.value = simTime;
          hMat.uniforms.uGlow.value = (0.64 + s.glowIntensity * 0.78) * s.brightness;
          hMat.uniforms.uDpr.value = dpr;
        }

        const positionsMoved = edgesDirtyRef.current || maxMovedSq > 1e-7;
        edgesDirtyRef.current = false;
        if (positionsMoved) {
          edgeLinesRef.current.explicitPosStale = true;
          edgeLinesRef.current.computedPosStale = true;
        }

        const focusIdx = focusId ? (nodeIdxByIdRef.current.get(focusId) ?? -1) : -1;
        const stepIn = Math.min(1, rawDt * 7.5);
        const stepOut = Math.min(1, rawDt * 11.0);

        const updateAnimatedCurvedEdges = (
          obj: THREE.LineSegments | null,
          pairs: Array<[number, number]>,
          reveals: Float32Array,
          dirs: Int8Array,
          posStaleKey: 'explicitPosStale' | 'computedPosStale',
          opacity: number,
          arcLiftRatio: number
        ) => {
          if (!obj || pairs.length === 0) return;
          let anyVisible = false;
          let revealDirty = false;
          for (let i = 0; i < pairs.length; i++) {
            const [ia, ib] = pairs[i];
            const hitA = focusIdx >= 0 && ia === focusIdx;
            const hitB = focusIdx >= 0 && ib === focusIdx;
            const isConn = hitA || hitB;
            if (hitA) dirs[i] = 1;
            else if (hitB) dirs[i] = -1;
            const target = isConn ? 1 : 0;
            const prev = reveals[i];
            let next = prev + (target - prev) * (isConn ? stepIn : stepOut);
            if (!isConn && next < 0.004) next = 0;
            else if (isConn && next > 0.997) next = 1;
            if (next !== prev) {
              reveals[i] = next;
              revealDirty = true;
            }
            if (next > 0) anyVisible = true;
          }
          obj.visible = anyVisible;
          if (!anyVisible && !revealDirty) return;

          if (revealDirty) {
            const rAttr = obj.geometry.attributes.aReveal as THREE.BufferAttribute;
            const arr = rAttr.array as Float32Array;
            for (let i = 0; i < pairs.length; i++) {
              const p = reveals[i];
              const d = dirs[i] || 1;
              const start = i * ARC_SEGMENTS * 4;
              const end = start + ARC_SEGMENTS * 4;
              for (let j = start; j < end; j += 2) {
                arr[j] = p;
                arr[j + 1] = d;
              }
            }
            rAttr.needsUpdate = true;
          }

          if (anyVisible && edgeLinesRef.current[posStaleKey]) {
            edgeLinesRef.current[posStaleKey] = false;
            const attr = obj.geometry.attributes.position as THREE.BufferAttribute;
            for (let i = 0; i < pairs.length; i++) {
              const [ia, ib] = pairs[i];
              const na = states[ia];
              const nb = states[ib];
              if (!na || !nb) continue;
              _midVec.addVectors(na.cur, nb.cur).multiplyScalar(0.5);
              const dist = na.cur.distanceTo(nb.cur);
              _ctrlVec.copy(_midVec);
              const lift = Math.min(1.4, dist * arcLiftRatio);
              if (_ctrlVec.lengthSq() > 0.01) {
                _dirVec.copy(_ctrlVec).normalize();
                _ctrlVec.addScaledVector(_dirVec, lift);
              } else {
                _ctrlVec.y += lift;
              }
              for (let k = 0; k < ARC_SEGMENTS; k++) {
                const t0 = k / ARC_SEGMENTS;
                const t1 = (k + 1) / ARC_SEGMENTS;
                const base = (i * ARC_SEGMENTS + k) * 2;
                const omt0 = 1 - t0;
                _arcVec.set(
                  omt0 * omt0 * na.cur.x + 2 * omt0 * t0 * _ctrlVec.x + t0 * t0 * nb.cur.x,
                  omt0 * omt0 * na.cur.y + 2 * omt0 * t0 * _ctrlVec.y + t0 * t0 * nb.cur.y,
                  omt0 * omt0 * na.cur.z + 2 * omt0 * t0 * _ctrlVec.z + t0 * t0 * nb.cur.z
                );
                attr.setXYZ(base, _arcVec.x, _arcVec.y, _arcVec.z);
                const omt1 = 1 - t1;
                _arcVec.set(
                  omt1 * omt1 * na.cur.x + 2 * omt1 * t1 * _ctrlVec.x + t1 * t1 * nb.cur.x,
                  omt1 * omt1 * na.cur.y + 2 * omt1 * t1 * _ctrlVec.y + t1 * t1 * nb.cur.y,
                  omt1 * omt1 * na.cur.z + 2 * omt1 * t1 * _ctrlVec.z + t1 * t1 * nb.cur.z
                );
                attr.setXYZ(base + 1, _arcVec.x, _arcVec.y, _arcVec.z);
              }
            }
            attr.needsUpdate = true;
          }

          const mat = obj.material as THREE.ShaderMaterial;
          if (mat.uniforms?.uTime) {
            mat.uniforms.uTime.value = hoverPulseTime;
            mat.uniforms.uOpacity.value = opacity;
          }
        };

        updateAnimatedCurvedEdges(
          edgeLinesRef.current.explicit,
          edgeLinesRef.current.explicitPairs,
          edgeLinesRef.current.explicitReveal,
          edgeLinesRef.current.explicitDir,
          'explicitPosStale',
          Math.max(0.35, s.explicitEdgeOpacity) * 0.98,
          0.28
        );
        updateAnimatedCurvedEdges(
          edgeLinesRef.current.computed,
          edgeLinesRef.current.computedPairs,
          edgeLinesRef.current.computedReveal,
          edgeLinesRef.current.computedDir,
          'computedPosStale',
          Math.max(0.28, s.computedEdgeOpacity) * 0.74,
          0.18
        );
      }

      // Throttled pointer picking for hover feedback (direct raycast + crisp screen-space star-orb assist)
      if ((pm || dm) && pointerInside && ((pointerMoved && now - lastPickAt > 28) || now - lastPickAt > 110)) {
        lastPickAt = now;
        pointerMoved = false;
        const hitNode = pickNodeAtPointer();
        if (hitNode && hoveredIdRef.current !== hitNode.id) {
          hoveredIdRef.current = hitNode.id;
          canvas.style.cursor = 'pointer';
          onHoverRef.current({
            id: hitNode.id,
            label: hitNode.label,
            domainLabel: hitNode.domainLabel,
            domainColor: hitNode.domainColor,
            kind: hitNode.kind,
            degree: hitNode.degree,
          });
        } else if (!hitNode && hoveredIdRef.current !== null) {
          hoveredIdRef.current = null;
          canvas.style.cursor = 'grab';
          onHoverRef.current(null);
        }
      }

      // Direct hardware-MSAA native WebGL render (100-120 FPS + 4K sharp pixels!)
      renderer.render(scene, camera);

      // Update clean borderless cosmic DOM labels (including connected neighbors when hovering a star-orb!)
      const lCont = labelContainerRef.current;
      if (lCont && states.length > 0) {
        const vw = viewportSizeRef.current.w;
        const vh = viewportSizeRef.current.h;
        const lMode = s.labelMode;
        const selId = selectedIdRef.current;
        const hovId = hoveredIdRef.current;
        const focusId = hovId || selId;
        const activeNeighbors = focusId ? neighborMapRef.current.get(focusId) : undefined;
        const labelCache = labelStateCacheRef.current;

        for (let i = 0; i < states.length; i++) {
          const st = states[i];
          const el = labelRefs.current.get(st.id);
          if (!el) continue;

          const isFocusNode = st.id === hovId || st.id === selId;
          const isLinkedNeighbor = Boolean(activeNeighbors && activeNeighbors.has(st.id));
          const shouldShow =
            lMode === 'always' ||
            (lMode === 'auto' && (st.kind === 'database' || st.degree >= 2)) ||
            (lMode !== 'hidden' && (isFocusNode || isLinkedNeighbor));

          let cached = labelCache.get(st.id);
          if (!cached) {
            cached = { op: '0', sx: -9999, sy: -9999 };
            labelCache.set(st.id, cached);
          }

          if (!shouldShow) {
            if (cached.op !== '0') {
              el.style.opacity = '0';
              cached.op = '0';
            }
            continue;
          }

          _projVec.copy(st.cur);
          _projVec.project(camera);
          if (_projVec.z > 1 || _projVec.z < -1) {
            if (cached.op !== '0') {
              el.style.opacity = '0';
              cached.op = '0';
            }
            continue;
          }
          const sx = (_projVec.x * 0.5 + 0.5) * vw;
          const sy = (-_projVec.y * 0.5 + 0.5) * vh;
          if (Math.abs(sx - cached.sx) > 0.35 || Math.abs(sy - cached.sy) > 0.35) {
            el.style.transform = `translate3d(${sx.toFixed(1)}px, ${(sy - 13).toFixed(1)}px, 0) translate(-50%, -100%)`;
            cached.sx = sx;
            cached.sy = sy;
          }
          const nextOp = isFocusNode
            ? '1'
            : isLinkedNeighbor
              ? '0.94'
              : focusId
                ? '0.32'
                : st.kind === 'database'
                  ? st.matchesSearch
                    ? '0.96'
                    : '0.32'
                  : st.matchesSearch
                    ? '0.86'
                    : '0.25';
          if (cached.op !== nextOp) {
            el.style.opacity = nextOp;
            cached.op = nextOp;
          }
        }
      }

      afterDraw(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener('start', onControlsStart);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      controls.dispose();
      heroRef.current?.dispose();
      heroRef.current = null;
      if (nodeMeshRef.current) {
        nodeMeshRef.current.geometry.dispose();
        (nodeMeshRef.current.material as THREE.Material).dispose();
        nodeMeshRef.current = null;
      }
      if (dbMeshRef.current) {
        dbMeshRef.current.geometry.dispose();
        (dbMeshRef.current.material as THREE.Material).dispose();
        dbMeshRef.current = null;
      }
      if (nodeRingRef.current) {
        nodeRingRef.current.geometry.dispose();
        (nodeRingRef.current.material as THREE.Material).dispose();
        nodeRingRef.current = null;
      }
      if (nodeHaloRef.current) {
        nodeHaloRef.current.geometry.dispose();
        (nodeHaloRef.current.material as THREE.Material).dispose();
        nodeHaloRef.current = null;
      }
      if (edgeLinesRef.current.explicit) {
        edgeLinesRef.current.explicit.geometry.dispose();
        (edgeLinesRef.current.explicit.material as THREE.Material).dispose();
      }
      if (edgeLinesRef.current.computed) {
        edgeLinesRef.current.computed.geometry.dispose();
        (edgeLinesRef.current.computed.material as THREE.Material).dispose();
      }
      edgeLinesRef.current = {
        explicit: null,
        computed: null,
        explicitPairs: [],
        computedPairs: [],
        explicitReveal: new Float32Array(0),
        computedReveal: new Float32Array(0),
        explicitDir: new Int8Array(0),
        computedDir: new Int8Array(0),
        explicitPosStale: true,
        computedPosStale: true,
      };
      nebulaGeo.dispose();
      nebulaMat.map?.dispose();
      nebulaMat.dispose();
      nebulaMatRef.current = null;
      starGeo.dispose();
      starMat.dispose();
      softDiscTex.dispose();
      comets.forEach((c) => {
        const t = c.group.userData.tail as THREE.Line;
        t.geometry.dispose();
        (t.material as THREE.Material).dispose();
        ((c.group.children[0] as THREE.Sprite).material as THREE.Material).dispose();
      });
      ambNova.geometry.dispose();
      ambNovaMat.dispose();
      novaSphere.geometry.dispose();
      novaSphereMat.dispose();
      novaRing.geometry.dispose();
      novaRingMat.dispose();
      envRT?.dispose();
      pmrem?.dispose();
      renderer.dispose();
      rendererRef.current = null;
      sceneRef.current = null;
    };
    // Rebuild renderer only when quality tier changes (shape/theme/style hot-swap cleanly below!)
  }, [settings.qualityTier]);

  // Hot-swap hero 3D model when shape, style, theme or quality changes
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (heroRef.current) {
      scene.remove(heroRef.current.group);
      heroRef.current.dispose();
      heroRef.current = null;
    }
    const theme = GRAPH_THEMES[settings.theme];
    const next = buildHeroModel({
      shape: settings.shape,
      blackHoleStyle: settings.blackHoleStyle,
      atomStyle: settings.atomStyle,
      dnaStyle: settings.dnaStyle,
      planetStyle: settings.planetStyle,
      galaxyStyle: settings.galaxyStyle,
      portalStyle: settings.portalStyle,
      stops: theme.stops,
      accent: theme.accent,
      texSize: tierRef.current.texSize,
      anisotropy: tierRef.current.anisotropy,
      particleMultiplier: tierRef.current.particleMultiplier,
      detailSegments: tierRef.current.detailSegments,
      showStructure: settings.showStructure,
    });
    next.group.visible = settings.showStructure;
    scene.add(next.group);
    heroRef.current = next;
    if (prevShapeRef.current !== settings.shape) {
      camTargetGoalRef.current = { dist: next.defaultDistance, pitch: next.defaultPitch, y: next.centerY };
      prevShapeRef.current = settings.shape;
    }
    onMetaRef.current?.({
      isScientific: next.isScientific,
      caption: next.caption,
      activeTier: tierRef.current.id,
    });
  }, [
    settings.shape,
    settings.blackHoleStyle,
    settings.atomStyle,
    settings.dnaStyle,
    settings.planetStyle,
    settings.galaxyStyle,
    settings.portalStyle,
    settings.theme,
    settings.qualityTier,
  ]);

  // Update environment lighting, deep nebula backdrop & horizon-matched fog dynamically
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const theme = GRAPH_THEMES[settings.theme];
    const cfg = envBackdrop(settings.environment, theme.bg);
    scene.background = new THREE.Color(cfg.bg);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.set(cfg.fogColor);
      scene.fog.density = cfg.fogDensity;
    }
    if (lightsRef.current) {
      lightsRef.current.key.color.set(cfg.keyColor);
      lightsRef.current.rim.color.set(cfg.rimColor);
    }
    if (nebulaMatRef.current) {
      nebulaMatRef.current.map?.dispose();
      nebulaMatRef.current.map = createNebulaBackdropTexture(
        theme.stops[0] || theme.accent,
        theme.stops[2] || theme.accent
      );
      nebulaMatRef.current.opacity =
        settings.environment === 'void' ? 0.08 : settings.environment === 'cybergrid' ? 0.16 : 0.34;
      nebulaMatRef.current.needsUpdate = true;
    }
  }, [settings.environment, settings.theme]);

  // Imperative signals: Reset, Zoom, Supernova, Cinema Tour
  useEffect(() => {
    if (resetSignal > 0 && heroRef.current) {
      cinemaStateRef.current.active = false;
      camTargetGoalRef.current = {
        dist: heroRef.current.defaultDistance,
        pitch: heroRef.current.defaultPitch,
        y: heroRef.current.centerY,
      };
    }
  }, [resetSignal]);

  useEffect(() => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl || zoomSignal.seq === 0) return;
    const factor = zoomSignal.dir === 'in' ? 0.8 : 1.24;
    const dir = cam.position.clone().sub(ctrl.target);
    const nextLen = Math.min(62, Math.max(1.8, dir.length() * factor));
    cam.position.copy(ctrl.target).add(dir.normalize().multiplyScalar(nextLen));
  }, [zoomSignal]);

  useEffect(() => {
    if (supernovaSignal > 0) {
      supernovaStateRef.current = { active: true, progress: 0 };
    }
  }, [supernovaSignal]);

  useEffect(() => {
    if (cinemaSignal > 0) {
      cinemaStateRef.current = { active: !cinemaStateRef.current.active, t: 0 };
    }
  }, [cinemaSignal]);

  // Graceful fallback to the existing 2D Canvas Particle Engine if WebGL fails
  if (webglFailed) {
    return <OrbitGraph3D {...props} />;
  }

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Isolated WebGL mount (zero React overlays or backdrop-filter inside) */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" aria-label="Scène 3D interactive Knowledge Universe" />

      {/* Clean borderless cosmic typography labels (memoized for zero React lag) */}
      <NodeLabelsOverlay
        nodes={preparedNodes}
        labelSize={settings.labelSize}
        containerRef={labelContainerRef}
        labelRefs={labelRefs}
      />
    </div>
  );
});
