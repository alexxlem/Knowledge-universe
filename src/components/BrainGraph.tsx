import { useEffect, useMemo, useRef, useState } from 'react';
import Graph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';
import Sigma, { DEFAULT_STYLES } from 'sigma';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  EyeOff,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  UNCLASSIFIED_DOMAIN,
  type DomainConfig,
  type EdgeCategory,
  type UniverseEdge,
  type UniverseNode,
} from '../types/universe.ts';
import { resolveNodeDomain } from '../lib/domains.ts';
import {
  ATOM_STYLE_LABELS,
  ATOM_STYLE_ORDER,
  BLACK_HOLE_LABELS,
  BLACK_HOLE_ORDER,
  DNA_STYLE_LABELS,
  DNA_STYLE_ORDER,
  GALAXY_STYLE_LABELS,
  GALAXY_STYLE_ORDER,
  GRAPH_THEMES,
  PLANET_STYLE_LABELS,
  PLANET_STYLE_ORDER,
  PORTAL_STYLE_LABELS,
  PORTAL_STYLE_ORDER,
  SHAPE_CATEGORIES,
  SHAPE_LABELS,
  SPACE_ENVIRONMENTS,
  SPACE_ENVIRONMENT_ORDER,
  getCategoryForShape,
  type GraphLabelMode,
  type GraphVisualSettings,
  type QualityTier,
  type ShapeCategoryId,
} from '../lib/graphSettings.ts';
import { OrbitGraph3D } from './OrbitGraph3D.tsx';
import { UniverseEngine3D } from './UniverseEngine3D.tsx';
import { GraphCustomizer } from './GraphCustomizer.tsx';

interface BrainGraphProps {
  nodes: UniverseNode[];
  edges: UniverseEdge[];
  domains: DomainConfig[];
  selectedDomainIds: string[] | null;
  visibleEdgeCategories: Record<EdgeCategory, boolean>;
  selectedNodeId: string | null;
  searchQuery: string;
  settings: GraphVisualSettings;
  recentNodeIds?: Set<string>;
  recentSyncSeq?: number;
  onChangeSettings: (patch: Partial<GraphVisualSettings>) => void;
  onSelectNode: (nodeId: string | null) => void;
}

interface NodeAttr {
  x: number;
  y: number;
  size: number;
  color: string;
  label: string;
  domainId: string;
  domainLabel: string;
  kind: 'page' | 'database';
  degree: number;
}

interface EdgeAttr {
  size: number;
  color: string;
  category: EdgeCategory;
  origin: string;
  label: string;
}

interface HoverInfo {
  id: string;
  label: string;
  domainLabel: string;
  domainColor: string;
  kind: 'page' | 'database';
  degree: number;
}

export function BrainGraph({
  nodes,
  edges,
  domains,
  selectedDomainIds,
  visibleEdgeCategories,
  selectedNodeId,
  searchQuery,
  settings,
  recentNodeIds,
  recentSyncSeq = 0,
  onChangeSettings,
  onSelectNode,
}: BrainGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlaySizeRef = useRef({ width: 1, height: 1, dpr: 1, cw: 1, ch: 1 });
  const shapeMenuRef = useRef<HTMLDivElement | null>(null);
  const envMenuRef = useRef<HTMLDivElement | null>(null);
  const sigmaRef = useRef<Sigma<NodeAttr, EdgeAttr> | null>(null);
  const graphRef = useRef<Graph<NodeAttr, EdgeAttr> | null>(null);
  const positionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const hoveredNodeRef = useRef<string | null>(null);
  const selectedNodeRef = useRef<string | null>(selectedNodeId);
  const searchQueryRef = useRef<string>(searchQuery);
  const settingsRef = useRef(settings);
  const visibleEdgeCategoriesRef = useRef(visibleEdgeCategories);
  const recentNodeIdsRef = useRef<Set<string> | undefined>(recentNodeIds);
  const onSelectNodeRef = useRef(onSelectNode);

  const [hoveredInfo, setHoveredInfo] = useState<HoverInfo | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [envMenuOpen, setEnvMenuOpen] = useState(false);
  const [openShapeCategory, setOpenShapeCategory] = useState<ShapeCategoryId | null>(null);
  const [orbitResetSeq, setOrbitResetSeq] = useState(0);
  const [orbitZoomSeq, setOrbitZoomSeq] = useState<{ dir: 'in' | 'out'; seq: number }>({ dir: 'in', seq: 0 });
  const [orbitSupernovaSeq, setOrbitSupernovaSeq] = useState(0);
  const [orbitCinemaSeq, setOrbitCinemaSeq] = useState(0);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [sceneMeta, setSceneMeta] = useState<{
    isScientific: boolean;
    caption: string;
    activeTier: Exclude<QualityTier, 'auto'>;
  } | null>(null);
  const prevLabelModeRef = useRef<GraphLabelMode>(
    settings.labelMode !== 'hidden' ? settings.labelMode : 'hover'
  );

  useEffect(() => {
    onSelectNodeRef.current = onSelectNode;
  }, [onSelectNode]);

  useEffect(() => {
    if (!openShapeCategory && !envMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (shapeMenuRef.current && !shapeMenuRef.current.contains(e.target as Node)) {
        setOpenShapeCategory(null);
      }
      if (envMenuRef.current && !envMenuRef.current.contains(e.target as Node)) {
        setEnvMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenShapeCategory(null);
        setEnvMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openShapeCategory, envMenuOpen]);

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyL') {
        const cur = settingsRef.current;
        if (cur.labelMode === 'hidden') {
          onChangeSettings({ labelMode: prevLabelModeRef.current || 'hover' });
        } else {
          prevLabelModeRef.current = cur.labelMode;
          onChangeSettings({ labelMode: 'hidden' });
        }
      } else if ((e.code === 'KeyP' || e.code === 'Space') && settingsRef.current.viewMode === '3d') {
        e.preventDefault();
        onChangeSettings({ autoRotate: !settingsRef.current.autoRotate });
      } else if (e.code === 'KeyH' && settingsRef.current.viewMode === '3d') {
        setDockCollapsed((v) => !v);
        setOpenShapeCategory(null);
      } else if (e.code === 'KeyN' && settingsRef.current.viewMode === '3d') {
        setOrbitSupernovaSeq((v) => v + 1);
      } else if (e.code === 'KeyV' && settingsRef.current.viewMode === '3d') {
        setOrbitCinemaSeq((v) => v + 1);
      } else if (e.code === 'KeyR' && settingsRef.current.viewMode === '3d') {
        setOrbitResetSeq((v) => v + 1);
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [onChangeSettings]);

  useEffect(() => {
    if (settings.viewMode !== '3d') setOpenShapeCategory(null);
  }, [settings.viewMode]);

  useEffect(() => {
    selectedNodeRef.current = selectedNodeId;
    sigmaRef.current?.scheduleRefresh();
  }, [selectedNodeId]);

  useEffect(() => {
    searchQueryRef.current = searchQuery;
    sigmaRef.current?.scheduleRefresh();
  }, [searchQuery]);

  useEffect(() => {
    settingsRef.current = settings;
    if (settings.labelMode !== 'hidden') {
      prevLabelModeRef.current = settings.labelMode;
    }
    sigmaRef.current?.scheduleRefresh();
  }, [settings]);

  useEffect(() => {
    visibleEdgeCategoriesRef.current = visibleEdgeCategories;
    sigmaRef.current?.scheduleRefresh();
  }, [visibleEdgeCategories]);

  useEffect(() => {
    recentNodeIdsRef.current = recentNodeIds;
    sigmaRef.current?.scheduleRefresh();
  }, [recentNodeIds, recentSyncSeq]);

  useEffect(() => {
    positionsRef.current.clear();
  }, [settings.shape, settings.spacing]);

  const { graphData, domainMap } = useMemo(() => {
    const resolvedDomainMap = new Map<string, DomainConfig>();
    for (const n of nodes) {
      resolvedDomainMap.set(n.id, resolveNodeDomain(n, domains));
    }

    const activeDomainSet = selectedDomainIds ? new Set(selectedDomainIds) : null;
    const filteredNodes = activeDomainSet
      ? nodes.filter((n) => activeDomainSet.has(resolvedDomainMap.get(n.id)?.id || UNCLASSIFIED_DOMAIN.id))
      : nodes;
    const visibleNodeIds = new Set(filteredNodes.map((n) => n.id));

    const filteredEdges = edges.filter(
      (e) =>
        visibleNodeIds.has(e.source) &&
        visibleNodeIds.has(e.target) &&
        visibleEdgeCategories[e.category]
    );

    return {
      graphData: { filteredNodes, filteredEdges },
      domainMap: resolvedDomainMap,
    };
  }, [nodes, edges, domains, selectedDomainIds, visibleEdgeCategories]);

  const realStats = useMemo(() => {
    let pages = 0;
    let dbs = 0;
    for (const n of graphData.filteredNodes) {
      if (n.kind === 'database') dbs++;
      else pages++;
    }
    const explicit = graphData.filteredEdges.filter((e) => e.category === 'explicit').length;
    return { pages, dbs, explicit };
  }, [graphData]);

  // 2D Sigma.js v4 renderer
  useEffect(() => {
    if (settings.viewMode !== '2d') {
      if (sigmaRef.current) {
        sigmaRef.current.kill();
        sigmaRef.current = null;
      }
      graphRef.current = null;
      return;
    }

    const container = containerRef.current;
    if (!container) return;

    if (graphData.filteredNodes.length === 0) {
      if (sigmaRef.current) {
        sigmaRef.current.kill();
        sigmaRef.current = null;
      }
      graphRef.current = null;
      const canvas = overlayCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    const graph = new Graph<NodeAttr, EdgeAttr>({ multi: false, allowSelfLoops: false, type: 'undirected' });
    const allDomains = [...domains, UNCLASSIFIED_DOMAIN];
    const clusterAngle = new Map<string, number>();
    const activeClusters = allDomains.filter((d) =>
      graphData.filteredNodes.some((n) => (domainMap.get(n.id)?.id || UNCLASSIFIED_DOMAIN.id) === d.id)
    );
    activeClusters.forEach((d, idx) => {
      clusterAngle.set(d.id, (idx / Math.max(activeClusters.length, 1)) * Math.PI * 2);
    });

    const spread = 46 * settings.spacing;
    const total = Math.max(graphData.filteredNodes.length, 1);
    const nowMs = Date.now();

    graphData.filteredNodes.forEach((node, idx) => {
      const dom = domainMap.get(node.id) || UNCLASSIFIED_DOMAIN;
      const saved = layoutVersion === 0 ? positionsRef.current.get(node.id) : undefined;
      let x = 0;
      let y = 0;

      if (saved) {
        x = saved.x;
        y = saved.y;
      } else if (settings.shape === 'planet' || settings.shape === 'blackhole' || settings.shape === 'galaxy' || settings.shape === 'atom') {
        const a = (idx / total) * Math.PI * 2;
        const r = settings.shape === 'galaxy' || settings.shape === 'atom' ? (12 + (idx / total) * 48) * settings.spacing : spread * 1.4;
        x = Math.cos(a) * r;
        y = Math.sin(a) * r;
      } else {
        const baseAngle = clusterAngle.get(dom.id) ?? 0;
        const jitterAngle = (idx * 2.39996) % (Math.PI * 2);
        const radius = (settings.shape === 'clusters' ? 10 : 15 + (idx % 7) * 5.2) * settings.spacing;
        x = Math.cos(baseAngle) * spread + Math.cos(jitterAngle) * radius;
        y = Math.sin(baseAngle) * spread + Math.sin(jitterAngle) * radius;
      }

      graph.addNode(node.id, {
        x,
        y,
        size: node.kind === 'database' ? 11 : 6,
        color: dom.color,
        label: node.title || 'Sans titre',
        domainId: dom.id,
        domainLabel: dom.label,
        kind: node.kind,
        degree: 0,
      });
    });

    for (const edge of graphData.filteredEdges) {
      if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
      if (graph.hasEdge(edge.source, edge.target)) continue;
      const isExplicit = edge.category === 'explicit';
      graph.addEdge(edge.source, edge.target, {
        size: isExplicit
          ? edge.origin === 'explicit_relation'
            ? settings.explicitEdgeWidth
            : settings.explicitEdgeWidth * 0.65
          : 0.85,
        color: isExplicit
          ? edge.origin === 'explicit_relation'
            ? `rgba(130, 170, 255, ${settings.explicitEdgeOpacity})`
            : `rgba(164, 180, 202, ${Math.min(1, settings.explicitEdgeOpacity * 0.6)})`
          : 'rgba(148, 163, 184, 0.0)',
        category: edge.category,
        origin: edge.origin,
        label: edge.label,
      });
    }

    const nodeLookup = new Map(graphData.filteredNodes.map((n) => [n.id, n]));
    graph.forEachNode((id, attrs) => {
      const deg = graph.degree(id);
      const rawNode = nodeLookup.get(id);
      let baseSize = 6;
      if (settings.nodeSizeMode === 'uniform') {
        baseSize = attrs.kind === 'database' ? 10 : 6;
      } else if (settings.nodeSizeMode === 'recency') {
        const ms = rawNode?.lastEditedTime ? new Date(rawNode.lastEditedTime).getTime() || 0 : 0;
        const days = ms ? Math.max(0, (nowMs - ms) / 86_400_000) : 180;
        baseSize = (attrs.kind === 'database' ? 9 : 5) + Math.max(0, 1 - days / 90) * 7;
      } else {
        baseSize = Math.min(20, (attrs.kind === 'database' ? 9 : 5.2) + Math.sqrt(deg) * 2.1);
      }
      graph.setNodeAttribute(id, 'degree', deg);
      graph.setNodeAttribute(id, 'size', baseSize * settings.nodeScale);
    });

    if (
      settings.shape === 'brain' &&
      graph.order > 1 &&
      (layoutVersion > 0 || positionsRef.current.size < graph.order)
    ) {
      forceAtlas2.assign(graph, {
        iterations: graph.order > 200 ? 70 : 120,
        settings: {
          gravity: 0.72 / Math.max(0.6, settings.spacing * 0.8),
          scalingRatio: 6.5 * settings.spacing,
          strongGravityMode: false,
          outboundAttractionDistribution: true,
          barnesHutOptimize: graph.order > 80,
          slowDown: 2.2,
          edgeWeightInfluence: 0.9,
        },
      });
    }

    graph.forEachNode((id, attrs) => {
      positionsRef.current.set(id, { x: attrs.x, y: attrs.y });
    });

    graphRef.current = graph;

    if (sigmaRef.current) {
      sigmaRef.current.kill();
      sigmaRef.current = null;
    }

    const curSettings = settingsRef.current;
    const theme = GRAPH_THEMES[curSettings.theme];
    const keyNodeIds = new Set<string>();
    const rankedNodes = graph
      .mapNodes((id, attrs) => ({
        id,
        score: (attrs.kind === 'database' ? 10 : 0) + attrs.degree,
      }))
      .sort((a, b) => b.score - a.score);
    const maxKey = Math.max(3, Math.min(6, Math.ceil(rankedNodes.length * 0.12)));
    for (let i = 0; i < rankedNodes.length && keyNodeIds.size < maxKey; i++) {
      keyNodeIds.add(rankedNodes[i].id);
    }

    const isMatch = (label: string) => {
      const q = searchQueryRef.current.trim().toLowerCase();
      if (!q) return true;
      return label.toLowerCase().includes(q);
    };

    const instance = new Sigma<NodeAttr, EdgeAttr>(graph, container, {
      settings: {
        allowInvalidContainer: true,
        renderLabels: curSettings.labelMode !== 'hidden',
        renderEdgeLabels: false,
        antialiasNodes: true,
        antialiasEdges: true,
        enableNodeDrag: true,
        enableCameraZooming: true,
        enableCameraPanning: true,
        enableCameraRotation: true,
        enableCameraMouseRotation: true,
        minCameraRatio: 0.08,
        maxCameraRatio: 6,
        stagePadding: 64,
        labelDensity: curSettings.labelMode === 'always' ? 0.55 : 0.24,
        labelGridCellSize: curSettings.labelMode === 'always' ? 140 : 165,
        labelRenderedSizeThreshold: curSettings.labelMode === 'always' ? 3 : 4,
        minNodeSize: 3.2,
        minEdgeThickness: 0.8,
        zoomDuration: 220,
        inertiaDuration: 220,
      },
      styles: {
        nodes: {
          ...DEFAULT_STYLES.nodes,
          x: { attribute: 'x' },
          y: { attribute: 'y' },
          labelColor: theme.labelColor,
          labelFont: 'IBM Plex Mono',
          labelSize: curSettings.labelSize,
          backdropColor: '#05080F',
          backdropShadowColor: 'rgba(0, 0, 0, 0.85)',
          backdropShadowBlur: 14,
          backdropPadding: 5,
          backdropBorderColor: 'rgba(148, 163, 184, 0.28)',
          backdropBorderWidth: 1,
          backdropCornerRadius: 4,
          labelBackgroundColor: 'rgba(3, 5, 10, 0.9)',
          labelBackgroundPadding: 3,
        },
        edges: {
          ...DEFAULT_STYLES.edges,
        },
      },
      nodeReducer: (nodeId, data, attrs) => {
        const cur = settingsRef.current;
        const focus = hoveredNodeRef.current || selectedNodeRef.current;
        const query = searchQueryRef.current.trim();
        const matchesQuery = isMatch(attrs.label);
        let opacity = 1;
        let zIndex = attrs.kind === 'database' ? 3 : 1;
        let size = data.size;
        let labelVisibility: 'auto' | 'visible' | 'hidden' =
          cur.labelMode === 'always'
            ? 'visible'
            : cur.labelMode === 'auto'
              ? !focus && keyNodeIds.has(nodeId)
                ? 'visible'
                : 'hidden'
              : 'hidden';

        const isSel = nodeId === selectedNodeRef.current;
        const isHov = nodeId === hoveredNodeRef.current;

        if (isSel) {
          zIndex = 10;
          size = data.size * 1.28;
          labelVisibility = cur.labelMode === 'hidden' ? 'hidden' : 'visible';
        } else if (recentNodeIdsRef.current?.has(nodeId)) {
          zIndex = 9;
          size = data.size * 1.24;
          labelVisibility = cur.labelMode === 'hidden' ? 'hidden' : 'visible';
        } else if (focus && graph.hasNode(focus)) {
          if (nodeId === focus || graph.areNeighbors(focus, nodeId)) {
            opacity = 1;
            zIndex = 6;
            labelVisibility = cur.labelMode === 'hidden' ? 'hidden' : 'visible';
          } else {
            opacity = 0.14;
            labelVisibility = 'hidden';
          }
        } else if (query) {
          if (matchesQuery) {
            opacity = 1;
            zIndex = 8;
            size = data.size * 1.2;
            labelVisibility = cur.labelMode === 'hidden' ? 'hidden' : 'visible';
          } else {
            opacity = 0.12;
            labelVisibility = 'hidden';
          }
        }

        const maxL = cur.maxLabelLength || 24;
        const label =
          !isSel && !isHov && attrs.label.length > maxL
            ? `${attrs.label.slice(0, maxL - 2)}…`
            : attrs.label;

        return { ...data, label, size, opacity, zIndex, labelVisibility };
      },
      edgeReducer: (edgeId, data, attrs) => {
        const cur = settingsRef.current;
        if (attrs.category === 'computed') {
          return { ...data, visibility: 'hidden' };
        }
        const focus = hoveredNodeRef.current || selectedNodeRef.current;
        const [source, target] = graph.extremities(edgeId);
        let opacity = attrs.origin === 'explicit_relation' ? cur.explicitEdgeOpacity : cur.explicitEdgeOpacity * 0.58;
        let color = data.color;
        let size = attrs.origin === 'explicit_relation' ? cur.explicitEdgeWidth : cur.explicitEdgeWidth * 0.65;

        if (focus && graph.hasNode(focus)) {
          if (source === focus || target === focus) {
            opacity = 1;
            size = attrs.origin === 'explicit_relation' ? cur.explicitEdgeWidth * 1.35 : cur.explicitEdgeWidth;
            color = attrs.origin === 'explicit_relation' ? '#93C5FD' : 'rgba(203, 213, 225, 0.78)';
          } else {
            opacity = 0.06;
          }
        }

        return { ...data, color, size, opacity };
      },
    });

    sigmaRef.current = instance;

    const syncOverlaySize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, width < 640 ? 1.25 : 1.5);
      const cw = Math.max(1, Math.floor(width * dpr));
      const ch = Math.max(1, Math.floor(height * dpr));
      overlaySizeRef.current = { width, height, dpr, cw, ch };
      const canvas = overlayCanvasRef.current;
      if (canvas && (canvas.width !== cw || canvas.height !== ch)) {
        canvas.width = cw;
        canvas.height = ch;
      }
    };
    syncOverlaySize();

    const clusterGroups = new Map<string, { label: string; color: string; xs: number[]; ys: number[]; count: number }>();

    const drawOverlay = () => {
      const canvas = overlayCanvasRef.current;
      const g = graphRef.current;
      const s = sigmaRef.current;
      const cur = settingsRef.current;
      if (!canvas || !g || !s) return;

      const { width, height, dpr, cw, ch } = overlaySizeRef.current;
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      if (cur.showClusters) {
        clusterGroups.forEach((grp) => {
          grp.count = 0;
        });
        g.forEachNode((_id, attrs) => {
          const vp = s.graphToViewport({ x: attrs.x, y: attrs.y });
          let grp = clusterGroups.get(attrs.domainId);
          if (!grp) {
            grp = { label: attrs.domainLabel, color: attrs.color, xs: [], ys: [], count: 0 };
            clusterGroups.set(attrs.domainId, grp);
          }
          grp.xs[grp.count] = vp.x;
          grp.ys[grp.count] = vp.y;
          grp.count++;
        });

        const alphaHex = Math.round(0.14 * (0.4 + cur.glowIntensity * 0.6) * 255)
          .toString(16)
          .padStart(2, '0');
        ctx.font = '600 10px "IBM Plex Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';

        clusterGroups.forEach((grp) => {
          const n = grp.count;
          if (n < 2) return;
          let cx = 0;
          let cy = 0;
          for (let i = 0; i < n; i++) {
            cx += grp.xs[i];
            cy += grp.ys[i];
          }
          cx /= n;
          cy /= n;
          let maxDistSq = 48 * 48;
          for (let i = 0; i < n; i++) {
            const dx = grp.xs[i] - cx;
            const dy = grp.ys[i] - cy;
            const d2 = dx * dx + dy * dy;
            if (d2 > maxDistSq) maxDistSq = d2;
          }
          const maxDist = Math.sqrt(maxDistSq);
          const radius = Math.min(maxDist + 38, Math.max(width, height) * 0.65);

          const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, radius);
          grad.addColorStop(0, `${grp.color}${alphaHex}`);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = `${grp.color}B8`;
          ctx.fillText(grp.label, cx, cy - Math.min(maxDist + 16, radius - 14));
        });
      }

      if (visibleEdgeCategoriesRef.current.computed) {
        const focus = hoveredNodeRef.current || selectedNodeRef.current;
        ctx.save();
        ctx.setLineDash([4, 5]);
        ctx.lineWidth = 1;
        // Batch into dim vs focused path calls instead of 1 stroke() per computed edge
        const dimColor = `rgba(148, 163, 184, ${cur.computedEdgeOpacity * (focus ? 0.16 : 1)})`;
        ctx.strokeStyle = dimColor;
        ctx.beginPath();
        const focusedLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
        g.forEachEdge((_id, attrs, source, target) => {
          if (attrs.category !== 'computed') return;
          const sAttr = g.getNodeAttributes(source);
          const tAttr = g.getNodeAttributes(target);
          const p1 = s.graphToViewport({ x: sAttr.x, y: sAttr.y });
          const p2 = s.graphToViewport({ x: tAttr.x, y: tAttr.y });
          if (focus && (source === focus || target === focus)) {
            focusedLines.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
          } else {
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
          }
        });
        ctx.stroke();

        if (focusedLines.length > 0) {
          ctx.strokeStyle = `rgba(196, 181, 253, ${Math.min(0.9, cur.computedEdgeOpacity * 1.8)})`;
          ctx.beginPath();
          for (let i = 0; i < focusedLines.length; i++) {
            const l = focusedLines[i];
            ctx.moveTo(l.x1, l.y1);
            ctx.lineTo(l.x2, l.y2);
          }
          ctx.stroke();
        }
        ctx.restore();
      }
    };

    instance.on('afterRender', drawOverlay);
    instance.on('resize', drawOverlay);
    instance.on('clickNode', ({ node }) => onSelectNodeRef.current(node));
    instance.on('clickStage', () => onSelectNodeRef.current(null));
    instance.on('enterNode', ({ node }) => {
      hoveredNodeRef.current = node;
      const attrs = graph.getNodeAttributes(node);
      setHoveredInfo({
        id: node,
        label: attrs.label,
        domainLabel: attrs.domainLabel,
        domainColor: attrs.color,
        kind: attrs.kind,
        degree: attrs.degree,
      });
      instance.scheduleRefresh();
    });
    instance.on('leaveNode', () => {
      hoveredNodeRef.current = null;
      setHoveredInfo(null);
      instance.scheduleRefresh();
    });
    instance.on('nodeDragEnd', ({ node }) => {
      const attrs = graph.getNodeAttributes(node);
      positionsRef.current.set(node, { x: attrs.x, y: attrs.y });
    });

    drawOverlay();

    // Keep 2D Sigma viewport & cached overlay dimensions synced via ResizeObserver
    let roRaf = 0;
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (roRaf) return;
            roRaf = requestAnimationFrame(() => {
              roRaf = 0;
              syncOverlaySize();
              if (sigmaRef.current) {
                sigmaRef.current.resize();
                sigmaRef.current.scheduleRefresh();
              }
            });
          })
        : null;
    ro?.observe(container);

    return () => {
      if (roRaf) cancelAnimationFrame(roRaf);
      ro?.disconnect();
      instance.kill();
      sigmaRef.current = null;
      graphRef.current = null;
    };
  }, [
    settings.viewMode,
    settings.shape,
    settings.spacing,
    graphData,
    domainMap,
    domains,
    layoutVersion,
  ]);

  // Update 2D node sizes in-place without destroying Sigma or re-running ForceAtlas2
  useEffect(() => {
    const g = graphRef.current;
    const s = sigmaRef.current;
    if (settings.viewMode !== '2d' || !g || !s) return;
    const nowMs = Date.now();
    const nodeLookup = new Map(graphData.filteredNodes.map((n) => [n.id, n]));
    g.forEachNode((id, attrs) => {
      const deg = attrs.degree;
      const rawNode = nodeLookup.get(id);
      let baseSize = 6;
      if (settings.nodeSizeMode === 'uniform') {
        baseSize = attrs.kind === 'database' ? 10 : 6;
      } else if (settings.nodeSizeMode === 'recency') {
        const ms = rawNode?.lastEditedTime ? new Date(rawNode.lastEditedTime).getTime() || 0 : 0;
        const days = ms ? Math.max(0, (nowMs - ms) / 86_400_000) : 180;
        baseSize = (attrs.kind === 'database' ? 9 : 5) + Math.max(0, 1 - days / 90) * 7;
      } else {
        baseSize = Math.min(20, (attrs.kind === 'database' ? 9 : 5.2) + Math.sqrt(deg) * 2.1);
      }
      g.setNodeAttribute(id, 'size', baseSize * settings.nodeScale);
    });
    s.scheduleRefresh();
  }, [settings.viewMode, settings.nodeSizeMode, settings.nodeScale, graphData.filteredNodes]);

  // Update 2D Sigma label & theme settings in-place for instant slider response
  useEffect(() => {
    const s = sigmaRef.current;
    if (settings.viewMode !== '2d' || !s) return;
    const theme = GRAPH_THEMES[settings.theme];
    s.setSettings({
      renderLabels: settings.labelMode !== 'hidden',
      labelDensity: settings.labelMode === 'always' ? 0.55 : 0.24,
      labelGridCellSize: settings.labelMode === 'always' ? 140 : 165,
      labelRenderedSizeThreshold: settings.labelMode === 'always' ? 3 : 4,
    });
    s.setStyles({
      nodes: {
        ...DEFAULT_STYLES.nodes,
        x: { attribute: 'x' },
        y: { attribute: 'y' },
        labelColor: theme.labelColor,
        labelFont: 'IBM Plex Mono',
        labelSize: settings.labelSize,
        backdropColor: '#05080F',
        backdropShadowColor: 'rgba(0, 0, 0, 0.85)',
        backdropShadowBlur: 14,
        backdropPadding: 5,
        backdropBorderColor: 'rgba(148, 163, 184, 0.28)',
        backdropBorderWidth: 1,
        backdropCornerRadius: 4,
        labelBackgroundColor: 'rgba(3, 5, 10, 0.9)',
        labelBackgroundPadding: 3,
      },
      edges: {
        ...DEFAULT_STYLES.edges,
      },
    });
    s.scheduleRefresh();
  }, [settings.viewMode, settings.labelMode, settings.labelSize, settings.theme]);

  useEffect(() => {
    if (settings.viewMode !== '2d' || !selectedNodeId || !sigmaRef.current || !graphRef.current) return;
    if (!graphRef.current.hasNode(selectedNodeId)) return;
    const attrs = graphRef.current.getNodeAttributes(selectedNodeId);
    const cam = sigmaRef.current.getCamera();
    cam.animate({ x: attrs.x, y: attrs.y, ratio: Math.min(cam.getState().ratio, 0.72) }, { duration: 380 });
  }, [selectedNodeId, settings.viewMode]);

  const handleZoomIn = () => {
    if (settings.viewMode === '3d') setOrbitZoomSeq((s) => ({ dir: 'in', seq: s.seq + 1 }));
    else sigmaRef.current?.getCamera().zoomIn({ duration: 200 });
  };

  const handleZoomOut = () => {
    if (settings.viewMode === '3d') setOrbitZoomSeq((s) => ({ dir: 'out', seq: s.seq + 1 }));
    else sigmaRef.current?.getCamera().zoomOut({ duration: 200 });
  };

  const handleRotate2D = (deltaRad: number) => {
    const cam = sigmaRef.current?.getCamera();
    if (!cam) return;
    cam.animate({ angle: cam.getState().angle + deltaRad }, { duration: 240 });
  };

  const handleResetView = () => {
    if (settings.viewMode === '3d') setOrbitResetSeq((v) => v + 1);
    else sigmaRef.current?.getCamera().reset({ duration: 280 });
  };

  const handleRelayout = () => {
    positionsRef.current.clear();
    setLayoutVersion((v) => v + 1);
  };

  const palette = GRAPH_THEMES[settings.theme];
  const envBgGradient =
    settings.environment === 'cybergrid'
      ? `radial-gradient(ellipse at 50% 25%, rgba(14, 165, 233, 0.14), transparent 62%), linear-gradient(180deg, #030714 0%, #061329 100%)`
      : settings.environment === 'warp'
        ? `radial-gradient(circle at 50% 50%, rgba(56, 189, 248, 0.16), rgba(30, 58, 138, 0.08) 45%, #02040D 80%)`
        : settings.environment === 'solar'
          ? `radial-gradient(circle at 65% 32%, rgba(251, 146, 60, 0.18), rgba(185, 28, 28, 0.08) 48%, #070308 82%)`
          : settings.environment === 'nebula'
            ? `radial-gradient(circle at 28% 28%, ${palette.stops[0]}1E, transparent 52%), radial-gradient(circle at 75% 68%, ${palette.stops[2] || palette.accent}20, transparent 55%), radial-gradient(circle at 50% 45%, ${palette.ambientGlow}, #03050C 82%)`
            : `radial-gradient(circle at 50% 44%, ${palette.ambientGlow}, transparent 62%)`;
  const bgStyle =
    settings.viewMode === '3d'
      ? { backgroundColor: palette.bg }
      : settings.showGrid
        ? {
            backgroundColor: palette.bg,
            backgroundImage: `${envBgGradient}, radial-gradient(${palette.gridDot} 1px, transparent 1px)`,
            backgroundSize: '100% 100%, 34px 34px',
          }
        : {
            backgroundColor: palette.bg,
            backgroundImage: envBgGradient,
          };

  return (
    <div className="relative h-full w-full overflow-hidden select-none" style={bgStyle}>
      {settings.viewMode === '3d' ? (
        settings.renderEngine === 'webgl' ? (
          <UniverseEngine3D
            nodes={graphData.filteredNodes}
            edges={graphData.filteredEdges}
            domains={domains}
            domainMap={domainMap}
            visibleEdgeCategories={visibleEdgeCategories}
            selectedNodeId={selectedNodeId}
            searchQuery={searchQuery}
            settings={settings}
            layoutVersion={layoutVersion}
            resetSignal={orbitResetSeq}
            zoomSignal={orbitZoomSeq}
            supernovaSignal={orbitSupernovaSeq}
            cinemaSignal={orbitCinemaSeq}
            recentNodeIds={recentNodeIds}
            recentSyncSeq={recentSyncSeq}
            onSelectNode={onSelectNode}
            onHoverNode={setHoveredInfo}
            onMetaChange={setSceneMeta}
          />
        ) : (
          <OrbitGraph3D
            nodes={graphData.filteredNodes}
            edges={graphData.filteredEdges}
            domains={domains}
            domainMap={domainMap}
            visibleEdgeCategories={visibleEdgeCategories}
            selectedNodeId={selectedNodeId}
            searchQuery={searchQuery}
            settings={settings}
            layoutVersion={layoutVersion}
            resetSignal={orbitResetSeq}
            zoomSignal={orbitZoomSeq}
            supernovaSignal={orbitSupernovaSeq}
            cinemaSignal={orbitCinemaSeq}
            recentNodeIds={recentNodeIds}
            recentSyncSeq={recentSyncSeq}
            onSelectNode={onSelectNode}
            onHoverNode={setHoveredInfo}
          />
        )
      ) : (
        <>
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
          />
          <div ref={containerRef} className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing" />
        </>
      )}

      {/* Top-right view mode, Environment quick switcher & Customize trigger */}
      <div className="absolute top-3 right-3 z-20 flex items-center gap-2 sm:top-4 sm:right-4">
        <div className="ku-hud-bar flex items-center gap-1 rounded-lg border border-slate-800/90 bg-[#0A0E16]/94 p-1">
          {([
            ['3d', 'Orbite 3D'],
            ['2d', 'Graphe 2D'],
          ] as const).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChangeSettings({ viewMode: mode })}
              className={`ku-btn-hover rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                settings.viewMode === mode
                  ? 'bg-slate-700/95 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div ref={envMenuRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setEnvMenuOpen((v) => !v);
              setCustomizerOpen(false);
            }}
            className={`ku-hud-bar ku-btn-hover inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap sm:px-3 ${
              envMenuOpen
                ? 'border-[#7AA2F7]/70 bg-[#131C2E]/95 text-[#90B4FF]'
                : 'border-slate-800/90 bg-[#0A0E16]/94 text-slate-200 hover:bg-slate-800'
            }`}
            title="Changer l'environnement spatial"
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/25"
              style={{ background: SPACE_ENVIRONMENTS[settings.environment].swatch }}
            />
            <span className="hidden md:inline">{SPACE_ENVIRONMENTS[settings.environment].label}</span>
          </button>
          {envMenuOpen && (
            <div className="ku-panel-in ku-hud-bar absolute top-10 right-0 z-40 w-44 rounded-xl border border-slate-700/75 bg-[#0A0E16]/96 p-1.5">
              <div className="px-2 py-1 text-[10px] font-medium text-slate-400">Environnement spatial</div>
              <div className="space-y-1">
                {SPACE_ENVIRONMENT_ORDER.map((envId) => {
                  const env = SPACE_ENVIRONMENTS[envId];
                  const active = settings.environment === envId;
                  return (
                    <button
                      key={envId}
                      type="button"
                      onClick={() => {
                        onChangeSettings({ environment: envId });
                        setEnvMenuOpen(false);
                      }}
                      className={`ku-btn-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs ${
                        active
                          ? 'bg-slate-700/90 text-white'
                          : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                      }`}
                    >
                      <span
                        className="h-3 w-3 shrink-0 rounded-full border border-white/20"
                        style={{ background: env.swatch }}
                      />
                      <span className="truncate">{env.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            if (settings.labelMode === 'hidden') {
              onChangeSettings({ labelMode: prevLabelModeRef.current || 'hover' });
            } else {
              prevLabelModeRef.current = settings.labelMode;
              onChangeSettings({ labelMode: 'hidden' });
            }
          }}
          title={settings.labelMode === 'hidden' ? 'Afficher les étiquettes (L)' : 'Masquer les étiquettes (L)'}
          aria-label={settings.labelMode === 'hidden' ? 'Afficher les étiquettes' : 'Masquer les étiquettes'}
          aria-pressed={settings.labelMode !== 'hidden'}
          className={`ku-hud-bar ku-btn-hover inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap sm:px-3 ${
            settings.labelMode !== 'hidden'
              ? 'border-[#7AA2F7]/65 bg-[#131C2E]/95 text-[#90B4FF]'
              : 'border-slate-800/90 bg-[#0A0E16]/94 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
          }`}
        >
          {settings.labelMode !== 'hidden' ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          <span className="hidden lg:inline">Étiquettes</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setCustomizerOpen((v) => !v);
            setEnvMenuOpen(false);
          }}
          className={`ku-hud-bar ku-btn-hover inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap sm:px-3 ${
            customizerOpen
              ? 'border-[#7AA2F7]/70 bg-[#131C2E]/95 text-[#90B4FF]'
              : 'border-slate-800/90 bg-[#0A0E16]/94 text-slate-200 hover:bg-slate-800'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Personnaliser</span>
        </button>
      </div>

      {/* Studio customization drawer */}
      <GraphCustomizer
        open={customizerOpen}
        settings={settings}
        sceneMeta={sceneMeta}
        onChange={onChangeSettings}
        onClose={() => setCustomizerOpen(false)}
      />

      {/* Minimal real-data HUD readout (desktop, hidden while hovering a node) */}
      {!hoveredInfo && graphData.filteredNodes.length > 0 && (
        <div className="pointer-events-none absolute top-4 left-4 z-10 hidden items-center gap-2 rounded-lg border border-slate-800/80 bg-[#070A12]/88 px-3 py-1.5 font-mono-data text-[11px] text-slate-400 xl:flex">
          <span className="text-slate-200">{realStats.pages} p.</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span>{realStats.dbs} bases</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span style={{ color: palette.accent }}>{realStats.explicit} liens</span>
        </div>
      )}

      {/* Subtle hover caption (desktop/tablet) */}
      {hoveredInfo && (
        <div className="ku-panel-in ku-hud-bar pointer-events-none absolute top-4 left-4 z-20 hidden max-w-[calc(100%-19rem)] rounded-lg border border-slate-700/70 bg-[#0A0E16]/94 px-3.5 py-2 sm:block lg:max-w-[calc(100%-27rem)]">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: hoveredInfo.domainColor }} />
            <span className="max-w-[200px] truncate font-medium text-slate-100 lg:max-w-[240px]">{hoveredInfo.label}</span>
            <span className="text-slate-600 shrink-0" aria-hidden="true">·</span>
            <span className="truncate text-slate-400">{hoveredInfo.domainLabel}</span>
            <span className="text-slate-600 hidden lg:inline shrink-0" aria-hidden="true">·</span>
            <span className="font-mono-data hidden text-slate-400 whitespace-nowrap lg:inline shrink-0">
              {hoveredInfo.kind === 'database' ? 'Base' : 'Page'} · {hoveredInfo.degree} lien{hoveredInfo.degree > 1 ? 's' : ''}
            </span>
          </div>
        </div>
      )}

      {/* Subtle unboxed scientific/artistic note on wide desktop in WebGL mode */}
      {settings.viewMode === '3d' && settings.renderEngine === 'webgl' && sceneMeta && !dockCollapsed && !customizerOpen && (
        <div className="pointer-events-none fixed bottom-4 left-4 z-10 hidden max-w-[260px] text-[10px] leading-snug text-slate-400/80 xl:block">
          <span className="font-medium text-slate-300">
            {sceneMeta.isScientific ? 'Scientifique' : 'Artistique'}
          </span>
          <span className="text-slate-600"> · </span>
          <span>{sceneMeta.caption}</span>
        </div>
      )}

      {/* Sleek unified collapsible Bottom Control Dock (3D mode) */}
      {settings.viewMode === '3d' ? (() => {
        const activeCategoryId = getCategoryForShape(settings.shape);
        const openCatConfig = openShapeCategory
          ? SHAPE_CATEGORIES.find((c) => c.id === openShapeCategory) || null
          : null;
        const activeSubLabel =
          settings.shape === 'blackhole'
            ? BLACK_HOLE_LABELS[settings.blackHoleStyle]
            : settings.shape === 'atom'
              ? ATOM_STYLE_LABELS[settings.atomStyle]
              : settings.shape === 'helix'
                ? DNA_STYLE_LABELS[settings.dnaStyle]
                : settings.shape === 'planet'
                  ? PLANET_STYLE_LABELS[settings.planetStyle]
                  : settings.shape === 'galaxy'
                    ? GALAXY_STYLE_LABELS[settings.galaxyStyle]
                    : settings.shape === 'portal'
                      ? PORTAL_STYLE_LABELS[settings.portalStyle]
                      : SHAPE_LABELS[settings.shape];

        if (dockCollapsed) {
          return (
            <div className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 sm:bottom-4">
              <button
                type="button"
                onClick={() => setDockCollapsed(false)}
                title="Afficher les contrôles (H)"
                aria-label="Afficher les contrôles"
                className="ku-btn-hover inline-flex h-8 items-center gap-1.5 rounded-full border border-slate-700/80 bg-[#0A0E16]/94 px-3.5 text-[11px] font-medium text-slate-200 hover:border-slate-500 hover:text-white"
              >
                <span>{SHAPE_LABELS[settings.shape]}</span>
                <ChevronUp className="h-3.5 w-3.5 text-[#7AA2F7]" />
              </button>
            </div>
          );
        }

        return (
          <div
            ref={shapeMenuRef}
            className="absolute right-2 bottom-2.5 left-2 z-20 flex flex-col items-center sm:right-auto sm:bottom-4 sm:left-1/2 sm:max-w-[calc(100%-2rem)] sm:-translate-x-1/2"
          >
            {openCatConfig && (
              <div
                className="ku-panel-in mb-2 w-full max-w-[330px] rounded-xl border border-slate-700/80 bg-[#0A0E16]/96 p-2.5"
                role="dialog"
                aria-label={`Formes ${openCatConfig.label}`}
              >
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="text-[11px] font-medium text-slate-300">
                    {openCatConfig.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => setOpenShapeCategory(null)}
                    aria-label="Fermer"
                    className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {openCatConfig.shapes.map((shapeId) => {
                    const active = settings.shape === shapeId;
                    return (
                      <button
                        key={shapeId}
                        type="button"
                        onClick={() => onChangeSettings({ shape: shapeId })}
                        className={`ku-btn-hover rounded-md border px-2.5 py-1.5 text-left text-[11px] font-medium whitespace-nowrap ${
                          active
                            ? 'border-[#7AA2F7]/80 bg-[#7AA2F7]/18 text-white'
                            : 'border-slate-800 bg-[#05080F]/75 text-slate-300 hover:border-slate-600 hover:text-white'
                        }`}
                      >
                        {SHAPE_LABELS[shapeId]}
                      </button>
                    );
                  })}
                </div>

                {openCatConfig.id === 'cosmos' && settings.shape === 'blackhole' && (
                  <div className="mt-2.5 border-t border-slate-800/80 pt-2">
                    <span className="mb-1.5 block px-1 text-[10px] font-medium text-slate-400">Type de trou noir</span>
                    <div className="grid grid-cols-2 gap-1">
                      {BLACK_HOLE_ORDER.map((bhId) => (
                        <button
                          key={bhId}
                          type="button"
                          onClick={() => onChangeSettings({ blackHoleStyle: bhId })}
                          className={`ku-btn-hover rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                            settings.blackHoleStyle === bhId
                              ? 'bg-slate-700/90 text-white'
                              : 'bg-[#05080F]/60 text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                          }`}
                        >
                          {BLACK_HOLE_LABELS[bhId]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {openCatConfig.id === 'structure' && settings.shape === 'atom' && (
                  <div className="mt-2.5 border-t border-slate-800/80 pt-2">
                    <span className="mb-1.5 block px-1 text-[10px] font-medium text-slate-400">Type d'atome</span>
                    <div className="grid grid-cols-2 gap-1">
                      {ATOM_STYLE_ORDER.map((atId) => (
                        <button
                          key={atId}
                          type="button"
                          onClick={() => onChangeSettings({ atomStyle: atId })}
                          className={`ku-btn-hover rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                            settings.atomStyle === atId
                              ? 'bg-slate-700/90 text-white'
                              : 'bg-[#05080F]/60 text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                          }`}
                        >
                          {ATOM_STYLE_LABELS[atId]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {openCatConfig.id === 'organic' && settings.shape === 'helix' && (
                  <div className="mt-2.5 border-t border-slate-800/80 pt-2">
                    <span className="mb-1.5 block px-1 text-[10px] font-medium text-slate-400">Type d'ADN</span>
                    <div className="grid grid-cols-2 gap-1">
                      {DNA_STYLE_ORDER.map((dnaId) => (
                        <button
                          key={dnaId}
                          type="button"
                          onClick={() => onChangeSettings({ dnaStyle: dnaId })}
                          className={`ku-btn-hover rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                            settings.dnaStyle === dnaId
                              ? 'bg-slate-700/90 text-white'
                              : 'bg-[#05080F]/60 text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                          }`}
                        >
                          {DNA_STYLE_LABELS[dnaId]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {openCatConfig.id === 'cosmos' && settings.shape === 'planet' && (
                  <div className="mt-2.5 border-t border-slate-800/80 pt-2">
                    <span className="mb-1.5 block px-1 text-[10px] font-medium text-slate-400">Style de planète</span>
                    <div className="grid grid-cols-2 gap-1">
                      {PLANET_STYLE_ORDER.map((plId) => (
                        <button
                          key={plId}
                          type="button"
                          onClick={() => onChangeSettings({ planetStyle: plId })}
                          className={`ku-btn-hover rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                            settings.planetStyle === plId
                              ? 'bg-slate-700/90 text-white'
                              : 'bg-[#05080F]/60 text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                          }`}
                        >
                          {PLANET_STYLE_LABELS[plId]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {openCatConfig.id === 'cosmos' && settings.shape === 'galaxy' && (
                  <div className="mt-2.5 border-t border-slate-800/80 pt-2">
                    <span className="mb-1.5 block px-1 text-[10px] font-medium text-slate-400">Style de galaxie</span>
                    <div className="grid grid-cols-2 gap-1">
                      {GALAXY_STYLE_ORDER.map((gaId) => (
                        <button
                          key={gaId}
                          type="button"
                          onClick={() => onChangeSettings({ galaxyStyle: gaId })}
                          className={`ku-btn-hover rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                            settings.galaxyStyle === gaId
                              ? 'bg-slate-700/90 text-white'
                              : 'bg-[#05080F]/60 text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                          }`}
                        >
                          {GALAXY_STYLE_LABELS[gaId]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {openCatConfig.id === 'cosmos' && settings.shape === 'portal' && (
                  <div className="mt-2.5 border-t border-slate-800/80 pt-2">
                    <span className="mb-1.5 block px-1 text-[10px] font-medium text-slate-400">Style de portail</span>
                    <div className="grid grid-cols-2 gap-1">
                      {PORTAL_STYLE_ORDER.map((poId) => (
                        <button
                          key={poId}
                          type="button"
                          onClick={() => onChangeSettings({ portalStyle: poId })}
                          className={`ku-btn-hover rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                            settings.portalStyle === poId
                              ? 'bg-slate-700/90 text-white'
                              : 'bg-[#05080F]/60 text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                          }`}
                        >
                          {PORTAL_STYLE_LABELS[poId]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Single unified bottom bar (zero overlap, responsive scroll-free fit) */}
            <div className="flex max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-slate-800/95 bg-[#0A0E16]/96 p-1 sm:flex-nowrap">
              {SHAPE_CATEGORIES.map((cat) => {
                const isActiveFamily = activeCategoryId === cat.id;
                const isMenuOpen = openShapeCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-expanded={isMenuOpen}
                    onClick={() => setOpenShapeCategory((prev) => (prev === cat.id ? null : cat.id))}
                    className={`ku-btn-hover flex h-8 min-w-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium whitespace-nowrap sm:px-2.5 ${
                      isActiveFamily || isMenuOpen
                        ? 'bg-slate-700/90 text-white'
                        : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                    }`}
                  >
                    <span className="truncate">
                      {cat.label}
                      {isActiveFamily && (
                        <span className="hidden font-normal text-slate-300 md:inline"> · {activeSubLabel}</span>
                      )}
                    </span>
                    <ChevronUp
                      className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                        isMenuOpen ? 'rotate-180 text-[#7AA2F7]' : 'text-slate-500'
                      }`}
                    />
                  </button>
                );
              })}

              <div className="mx-0.5 hidden h-4 w-px bg-slate-800 sm:block" />

              <button
                type="button"
                onClick={() => onChangeSettings({ autoRotate: !settings.autoRotate })}
                title={settings.autoRotate ? 'Mettre en pause (P ou Espace)' : 'Reprendre (P ou Espace)'}
                aria-label={settings.autoRotate ? 'Mettre en pause' : 'Reprendre'}
                className={`flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors ${
                  settings.autoRotate
                    ? 'bg-[#7AA2F7]/20 text-[#90B4FF]'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {settings.autoRotate ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span className="hidden lg:inline">{settings.autoRotate ? 'Pause' : 'Lecture'}</span>
              </button>
              <button
                type="button"
                onClick={() => setOrbitSupernovaSeq((v) => v + 1)}
                title="Supernova (N)"
                aria-label="Supernova"
                className="ku-btn-hover flex h-8 w-8 items-center justify-center rounded-lg text-amber-300/90 hover:bg-amber-400/15 hover:text-amber-200"
              >
                <Sparkles className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOrbitCinemaSeq((v) => v + 1)}
                title="Voyage cinématique (V)"
                aria-label="Voyage cinématique"
                className="ku-btn-hover flex h-8 w-8 items-center justify-center rounded-lg text-cyan-300/90 hover:bg-cyan-400/15 hover:text-cyan-200"
              >
                <Compass className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleZoomOut}
                title="Zoom arrière"
                aria-label="Zoom arrière"
                className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white sm:flex"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleZoomIn}
                title="Zoom avant"
                aria-label="Zoom avant"
                className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white sm:flex"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleResetView}
                title="Recentrer (R)"
                aria-label="Recentrer"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRelayout}
                title="Réorganiser"
                aria-label="Réorganiser"
                className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white sm:flex"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setDockCollapsed(true);
                  setOpenShapeCategory(null);
                }}
                title="Masquer la barre (H)"
                aria-label="Masquer la barre"
                className="flex h-8 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        );
      })() : (
        <>
          {/* Legend in 2D mode */}
          <div className="ku-hud-bar absolute right-3 bottom-16 left-3 z-10 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 rounded-lg border border-slate-800/90 bg-[#0A0E16]/94 px-3 py-2 text-[11px] text-slate-400 sm:right-auto sm:bottom-4 sm:left-4 sm:justify-start sm:px-3.5">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <span className="inline-block h-[2px] w-5 bg-[#82AAFF]" />
              <span>Relation Notion</span>
            </div>
            <div className="flex items-center gap-2 whitespace-nowrap">
              <span className="inline-block h-0 w-5 border-t border-dashed border-slate-400/75" />
              <span>Groupement calculé</span>
            </div>
          </div>

          {/* 2D camera controls */}
          <div className="ku-hud-bar absolute right-3 bottom-3 left-3 z-10 flex items-center justify-center gap-1 rounded-lg border border-slate-800/90 bg-[#0A0E16]/94 p-1 sm:right-4 sm:bottom-4 sm:left-auto sm:justify-start">
            <button
              type="button"
              onClick={() => handleRotate2D(-Math.PI / 9)}
              title="Pivoter à gauche"
              aria-label="Pivoter à gauche"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleRotate2D(Math.PI / 9)}
              title="Pivoter à droite"
              aria-label="Pivoter à droite"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
            <div className="mx-0.5 h-4 w-px bg-slate-800" />
            <button
              type="button"
              onClick={handleZoomIn}
              title="Zoom avant"
              aria-label="Zoom avant"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleZoomOut}
              title="Zoom arrière"
              aria-label="Zoom arrière"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <Minus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              title="Recentrer la vue"
              aria-label="Recentrer la vue"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <div className="mx-0.5 h-4 w-px bg-slate-800" />
            <button
              type="button"
              onClick={handleRelayout}
              title="Réorganiser"
              aria-label="Réorganiser"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
