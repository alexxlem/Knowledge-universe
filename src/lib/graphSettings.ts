export type GraphViewMode = '2d' | '3d';
export type GraphShapeMode =
  | 'brain'
  | 'sphere'
  | 'layers'
  | 'blackhole'
  | 'galaxy'
  | 'planet'
  | 'helix'
  | 'tesseract'
  | 'clusters'
  | 'timeline'
  | 'atom'
  | 'heart'
  | 'tornado'
  | 'torus'
  | 'portal';

export type BlackHoleStyle =
  | 'supermassive'
  | 'kerr'
  | 'schwarzschild'
  | 'quasar'
  | 'lens'
  | 'abyssal'
  | 'gargantua'
  | 'void';

export type AtomStyle = 'bohr' | 'quantum' | 'rutherford' | 'fusion';

export type DnaStyle = 'double' | 'chromatin' | 'quadruplex' | 'origami';

export type PlanetStyle =
  | 'ringed'
  | 'gas'
  | 'volcanic'
  | 'dyson'
  | 'rocky'
  | 'ice'
  | 'ocean'
  | 'binary'
  | 'saturn'
  | 'jupiter';
export type GalaxyStyle = 'spiral' | 'ring' | 'barred';
export type PortalStyle = 'stargate' | 'hyperring' | 'rift';
export type QualityTier = 'auto' | 'ultra' | 'high' | 'balanced' | 'performance';
export type RenderEngine = 'webgl' | 'particles';

export type GraphThemeId = 'aurora' | 'ember' | 'ice' | 'synthwave' | 'ocean' | 'eclipse' | 'classic';
export type SpaceEnvironmentId = 'nebula' | 'cybergrid' | 'warp' | 'solar' | 'void';
export type GraphLabelMode = 'auto' | 'always' | 'hover' | 'hidden';
export type GraphNodeSizeMode = 'degree' | 'uniform' | 'recency';
export type GraphFramingMode = 'full' | 'focus_top' | 'side';

export interface GraphPalette {
  id: GraphThemeId;
  label: string;
  bg: string;
  ambientGlow: string;
  gridDot: string;
  labelColor: string;
  /** Primary gradient stops for structural particle field & accent glow */
  stops: string[];
  accent: string;
  swatch: string;
}

export const GRAPH_THEMES: Record<GraphThemeId, GraphPalette> = {
  aurora: {
    id: 'aurora',
    label: 'Aurore',
    bg: '#020306',
    ambientGlow: 'rgba(45, 212, 191, 0.055)',
    gridDot: 'rgba(148, 210, 225, 0.08)',
    labelColor: '#F1F5F9',
    stops: ['#22E58B', '#22D3EE', '#60A5FA', '#A78BFA', '#F43F8E', '#FBBF24'],
    accent: '#22D3EE',
    swatch: 'linear-gradient(135deg, #22E58B, #22D3EE, #A78BFA, #F43F8E, #FBBF24)',
  },
  ember: {
    id: 'ember',
    label: 'Braise',
    bg: '#030202',
    ambientGlow: 'rgba(249, 115, 22, 0.065)',
    gridDot: 'rgba(253, 186, 116, 0.08)',
    labelColor: '#FFF7ED',
    stops: ['#FEF08A', '#FBBF24', '#F97316', '#EF4444', '#EC4899'],
    accent: '#F97316',
    swatch: 'linear-gradient(135deg, #FEF08A, #F97316, #EF4444)',
  },
  ice: {
    id: 'ice',
    label: 'Glace',
    bg: '#010307',
    ambientGlow: 'rgba(125, 211, 252, 0.065)',
    gridDot: 'rgba(186, 230, 253, 0.08)',
    labelColor: '#F0F9FF',
    stops: ['#FFFFFF', '#BAE6FD', '#38BDF8', '#60A5FA', '#818CF8'],
    accent: '#38BDF8',
    swatch: 'linear-gradient(135deg, #E0F2FE, #38BDF8, #6366F1)',
  },
  synthwave: {
    id: 'synthwave',
    label: 'Synthwave',
    bg: '#030107',
    ambientGlow: 'rgba(217, 70, 239, 0.065)',
    gridDot: 'rgba(232, 121, 249, 0.08)',
    labelColor: '#FAF5FF',
    stops: ['#22D3EE', '#818CF8', '#C084FC', '#E879F9', '#FB7185'],
    accent: '#E879F9',
    swatch: 'linear-gradient(135deg, #22D3EE, #A855F7, #FB7185)',
  },
  ocean: {
    id: 'ocean',
    label: 'Océan',
    bg: '#010408',
    ambientGlow: 'rgba(20, 184, 166, 0.065)',
    gridDot: 'rgba(94, 234, 212, 0.08)',
    labelColor: '#ECFEFF',
    stops: ['#99F6E4', '#22E58B', '#2DD4BF', '#0EA5E9', '#60A5FA'],
    accent: '#2DD4BF',
    swatch: 'linear-gradient(135deg, #99F6E4, #2DD4BF, #0EA5E9)',
  },
  eclipse: {
    id: 'eclipse',
    label: 'Éclipse',
    bg: '#020203',
    ambientGlow: 'rgba(245, 208, 138, 0.055)',
    gridDot: 'rgba(245, 222, 179, 0.07)',
    labelColor: '#FAFAF9',
    stops: ['#FFFFFF', '#FDE68A', '#F59E0B', '#D6B27A', '#94A3B8'],
    accent: '#F5D08A',
    swatch: 'linear-gradient(135deg, #FFFFFF, #FDE68A, #D6B27A)',
  },
  classic: {
    id: 'classic',
    label: 'Classique',
    bg: '#020306',
    ambientGlow: 'rgba(96, 165, 250, 0.05)',
    gridDot: 'rgba(148, 163, 184, 0.07)',
    labelColor: '#F1F5F9',
    stops: ['#34D399', '#38BDF8', '#60A5FA', '#A78BFA', '#F472B6', '#FBBF24'],
    accent: '#7AA2F7',
    swatch: 'linear-gradient(135deg, #34D399, #60A5FA, #A78BFA, #F472B6)',
  },
};

export type ShapeCategoryId = 'organic' | 'cosmos' | 'structure';

export const SHAPE_LABELS: Record<GraphShapeMode, string> = {
  brain: 'Cerveau',
  atom: 'Atome',
  helix: 'ADN',
  sphere: 'Sphère',
  layers: 'Strates',
  blackhole: 'Trou noir',
  galaxy: 'Galaxie',
  planet: 'Planète',
  tesseract: 'Tesseract',
  clusters: 'Groupes',
  timeline: 'Chronologie',
  heart: 'Cœur',
  tornado: 'Tornade',
  torus: 'Tore',
  portal: 'Portail',
};

export const BLACK_HOLE_LABELS: Record<string, string> = {
  supermassive: 'Gargantua',
  kerr: 'Kerr',
  schwarzschild: 'Schwarzschild',
  quasar: 'Quasar',
  lens: 'Lentille',
  abyssal: 'Abysse',
  gargantua: 'Gargantua',
  void: 'Abysse',
};

export const BLACK_HOLE_ORDER: BlackHoleStyle[] = [
  'supermassive',
  'kerr',
  'schwarzschild',
  'quasar',
  'lens',
  'abyssal',
];

export const ATOM_STYLE_LABELS: Record<AtomStyle, string> = {
  bohr: 'Bohr (Orbites)',
  quantum: 'Quantique (Orbitales)',
  rutherford: 'Rutherford (Planétaire)',
  fusion: 'Fusion (Tokamak)',
};

export const ATOM_STYLE_ORDER: AtomStyle[] = [
  'bohr',
  'quantum',
  'rutherford',
  'fusion',
];

export const DNA_STYLE_LABELS: Record<DnaStyle, string> = {
  double: 'Double hélice (B-DNA)',
  chromatin: 'Chromatine (Nucléosome)',
  quadruplex: 'G-Quadruplex (4 brins)',
  origami: 'Origami moléculaire',
};

export const DNA_STYLE_ORDER: DnaStyle[] = [
  'double',
  'chromatin',
  'quadruplex',
  'origami',
];

export const PLANET_STYLE_LABELS: Partial<Record<PlanetStyle, string>> = {
  ringed: 'Anneaux (Saturne)',
  gas: 'Géante gazeuse (Jupiter)',
  volcanic: 'Volcanique (Io)',
  dyson: 'Sphère de Dyson',
};

export const PLANET_STYLE_ORDER: PlanetStyle[] = [
  'ringed',
  'gas',
  'volcanic',
  'dyson',
];

export const QUALITY_TIER_LABELS: Record<QualityTier, string> = {
  auto: 'Auto',
  ultra: 'Ultra',
  high: 'Haute',
  balanced: 'Équilibrée',
  performance: 'Performance',
};

export const QUALITY_TIER_ORDER: QualityTier[] = ['auto', 'ultra', 'high', 'balanced', 'performance'];

export const GALAXY_STYLE_LABELS: Record<GalaxyStyle, string> = {
  spiral: 'Spirale (4 bras)',
  ring: 'Anneau (Hoag)',
  barred: 'Barrée (2 bras)',
};

export const GALAXY_STYLE_ORDER: GalaxyStyle[] = ['spiral', 'ring', 'barred'];

export const PORTAL_STYLE_LABELS: Record<PortalStyle, string> = {
  stargate: 'Stargate (Chevrons)',
  hyperring: 'Chrono-Anneaux',
  rift: 'Faille spatiale',
};

export const PORTAL_STYLE_ORDER: PortalStyle[] = ['stargate', 'hyperring', 'rift'];

export const SPACE_ENVIRONMENTS: Record<SpaceEnvironmentId, { label: string; swatch: string }> = {
  nebula: {
    label: 'Nébuleuse',
    swatch: 'radial-gradient(circle at 30% 30%, #22D3EE, #6366F1 55%, #050814)',
  },
  cybergrid: {
    label: 'Matrice 3D',
    swatch: 'linear-gradient(180deg, #061024 0%, #0EA5E9 100%)',
  },
  warp: {
    label: 'Hyperespace',
    swatch: 'radial-gradient(circle at 50% 50%, #E0F2FE, #3B82F6 45%, #020617)',
  },
  solar: {
    label: 'Couronne',
    swatch: 'radial-gradient(circle at 50% 60%, #FBBF24, #EA580C 52%, #09040A)',
  },
  void: {
    label: 'Abysse noir',
    swatch: '#03050A',
  },
};

export const SPACE_ENVIRONMENT_ORDER: SpaceEnvironmentId[] = [
  'nebula',
  'cybergrid',
  'warp',
  'solar',
  'void',
];

export interface ShapeCategoryConfig {
  id: ShapeCategoryId;
  label: string;
  shapes: GraphShapeMode[];
}

export const SHAPE_CATEGORIES: ShapeCategoryConfig[] = [
  {
    id: 'organic',
    label: 'Organique',
    shapes: ['brain', 'heart', 'helix', 'clusters'],
  },
  {
    id: 'cosmos',
    label: 'Cosmos',
    shapes: ['blackhole', 'galaxy', 'planet', 'tornado', 'portal'],
  },
  {
    id: 'structure',
    label: 'Structure',
    shapes: ['atom', 'torus', 'sphere', 'layers', 'tesseract', 'timeline'],
  },
];

export function getCategoryForShape(shape: GraphShapeMode): ShapeCategoryId {
  for (const cat of SHAPE_CATEGORIES) {
    if (cat.shapes.includes(shape)) return cat.id;
  }
  return 'organic';
}

export interface GraphVisualSettings {
  viewMode: GraphViewMode;
  shape: GraphShapeMode;
  blackHoleStyle: BlackHoleStyle;
  atomStyle: AtomStyle;
  dnaStyle: DnaStyle;
  planetStyle: PlanetStyle;
  galaxyStyle: GalaxyStyle;
  portalStyle: PortalStyle;
  theme: GraphThemeId;
  environment: SpaceEnvironmentId;
  showGrid: boolean;
  showStructure: boolean;
  showClusters: boolean;
  spacing: number; // 0.6 to 1.8
  nodeSizeMode: GraphNodeSizeMode;
  nodeScale: number; // 0.6 to 1.8
  brightness: number; // 0.3 to 1.6
  glowIntensity: number; // 0 to 1
  fov: number; // 0.6 to 1.6
  labelMode: GraphLabelMode;
  labelSize: number; // 10 to 15
  explicitEdgeWidth: number; // 0.8 to 3.5
  explicitEdgeOpacity: number; // 0.15 to 1
  computedEdgeOpacity: number; // 0.05 to 0.7
  autoRotate: boolean;
  autoRotateSpeed: number; // 0.1 to 1.5
  qualityTier: QualityTier;
  renderEngine: RenderEngine;
  ambientIntensity: number; // 0 to 1
  ambientDensity: number; // 0 to 1
  framing: GraphFramingMode;
  maxLabelLength: number; // 10 to 60
}

export const DEFAULT_GRAPH_SETTINGS: GraphVisualSettings = {
  viewMode: '3d',
  shape: 'brain',
  blackHoleStyle: 'supermassive',
  atomStyle: 'bohr',
  dnaStyle: 'double',
  planetStyle: 'ringed',
  galaxyStyle: 'spiral',
  portalStyle: 'stargate',
  theme: 'aurora',
  environment: 'nebula',
  showGrid: true,
  showStructure: true,
  showClusters: false,
  spacing: 1.0,
  nodeSizeMode: 'degree',
  nodeScale: 1.0,
  brightness: 1.0,
  glowIntensity: 0.65,
  fov: 1.0,
  labelMode: 'hover',
  labelSize: 12,
  explicitEdgeWidth: 1.5,
  explicitEdgeOpacity: 0.75,
  computedEdgeOpacity: 0.24,
  autoRotate: true,
  autoRotateSpeed: 0.26,
  qualityTier: 'auto',
  renderEngine: 'webgl',
  ambientIntensity: 0.45,
  ambientDensity: 0.5,
  framing: 'full',
  maxLabelLength: 24,
};

const STORAGE_KEY = 'ku:graph-settings:v3';
const PREV_STORAGE_KEY = 'ku:graph-settings:v2';

export function loadGraphSettings(): GraphVisualSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const legacyRaw = !raw ? localStorage.getItem(PREV_STORAGE_KEY) : null;
    if (!raw && !legacyRaw) return DEFAULT_GRAPH_SETTINGS;
    const parsed = JSON.parse((raw || legacyRaw) as string) as Partial<GraphVisualSettings>;
    const migratedFromLegacy = !raw && Boolean(legacyRaw);
    return {
      ...DEFAULT_GRAPH_SETTINGS,
      ...parsed,
      theme: parsed.theme && parsed.theme in GRAPH_THEMES ? parsed.theme : DEFAULT_GRAPH_SETTINGS.theme,
      environment:
        parsed.environment && parsed.environment in SPACE_ENVIRONMENTS
          ? parsed.environment
          : DEFAULT_GRAPH_SETTINGS.environment,
      viewMode: parsed.viewMode === '2d' || parsed.viewMode === '3d' ? parsed.viewMode : DEFAULT_GRAPH_SETTINGS.viewMode,
      shape: parsed.shape && parsed.shape in SHAPE_LABELS ? parsed.shape : DEFAULT_GRAPH_SETTINGS.shape,
      blackHoleStyle:
        parsed.blackHoleStyle && parsed.blackHoleStyle in BLACK_HOLE_LABELS
          ? parsed.blackHoleStyle
          : DEFAULT_GRAPH_SETTINGS.blackHoleStyle,
      atomStyle:
        parsed.atomStyle && parsed.atomStyle in ATOM_STYLE_LABELS
          ? parsed.atomStyle
          : DEFAULT_GRAPH_SETTINGS.atomStyle,
      dnaStyle:
        parsed.dnaStyle && parsed.dnaStyle in DNA_STYLE_LABELS
          ? parsed.dnaStyle
          : DEFAULT_GRAPH_SETTINGS.dnaStyle,
      planetStyle:
        parsed.planetStyle === 'saturn'
          ? 'ringed'
          : parsed.planetStyle === 'jupiter'
            ? 'gas'
            : parsed.planetStyle && parsed.planetStyle in PLANET_STYLE_LABELS
              ? parsed.planetStyle
              : DEFAULT_GRAPH_SETTINGS.planetStyle,
      galaxyStyle:
        parsed.galaxyStyle && parsed.galaxyStyle in GALAXY_STYLE_LABELS
          ? parsed.galaxyStyle
          : DEFAULT_GRAPH_SETTINGS.galaxyStyle,
      portalStyle:
        parsed.portalStyle && parsed.portalStyle in PORTAL_STYLE_LABELS
          ? parsed.portalStyle
          : DEFAULT_GRAPH_SETTINGS.portalStyle,
      qualityTier:
        parsed.qualityTier && parsed.qualityTier in QUALITY_TIER_LABELS
          ? parsed.qualityTier
          : DEFAULT_GRAPH_SETTINGS.qualityTier,
      renderEngine:
        parsed.renderEngine === 'webgl' || parsed.renderEngine === 'particles'
          ? parsed.renderEngine
          : DEFAULT_GRAPH_SETTINGS.renderEngine,
      ambientIntensity: clamp(parsed.ambientIntensity, 0, 1, DEFAULT_GRAPH_SETTINGS.ambientIntensity),
      ambientDensity: clamp(parsed.ambientDensity, 0, 1, DEFAULT_GRAPH_SETTINGS.ambientDensity),
      showClusters: migratedFromLegacy ? false : Boolean(parsed.showClusters ?? DEFAULT_GRAPH_SETTINGS.showClusters),
      labelMode: migratedFromLegacy
        ? 'hover'
        : parsed.labelMode === 'auto' ||
            parsed.labelMode === 'always' ||
            parsed.labelMode === 'hover' ||
            parsed.labelMode === 'hidden'
          ? parsed.labelMode
          : DEFAULT_GRAPH_SETTINGS.labelMode,
      nodeSizeMode:
        parsed.nodeSizeMode === 'degree' || parsed.nodeSizeMode === 'uniform' || parsed.nodeSizeMode === 'recency'
          ? parsed.nodeSizeMode
          : DEFAULT_GRAPH_SETTINGS.nodeSizeMode,
      framing:
        parsed.framing === 'full' || parsed.framing === 'focus_top' || parsed.framing === 'side'
          ? parsed.framing
          : DEFAULT_GRAPH_SETTINGS.framing,
      spacing: clamp(parsed.spacing, 0.6, 1.8, DEFAULT_GRAPH_SETTINGS.spacing),
      nodeScale: clamp(parsed.nodeScale, 0.6, 1.8, DEFAULT_GRAPH_SETTINGS.nodeScale),
      brightness: clamp(parsed.brightness, 0.3, 1.6, DEFAULT_GRAPH_SETTINGS.brightness),
      glowIntensity: clamp(parsed.glowIntensity, 0, 1, DEFAULT_GRAPH_SETTINGS.glowIntensity),
      fov: clamp(parsed.fov, 0.6, 1.6, DEFAULT_GRAPH_SETTINGS.fov),
      labelSize: clamp(parsed.labelSize, 10, 15, DEFAULT_GRAPH_SETTINGS.labelSize),
      explicitEdgeWidth: clamp(parsed.explicitEdgeWidth, 0.8, 3.5, DEFAULT_GRAPH_SETTINGS.explicitEdgeWidth),
      explicitEdgeOpacity: clamp(parsed.explicitEdgeOpacity, 0.15, 1, DEFAULT_GRAPH_SETTINGS.explicitEdgeOpacity),
      computedEdgeOpacity: clamp(parsed.computedEdgeOpacity, 0.05, 0.7, DEFAULT_GRAPH_SETTINGS.computedEdgeOpacity),
      autoRotateSpeed: clamp(parsed.autoRotateSpeed, 0.1, 1.5, DEFAULT_GRAPH_SETTINGS.autoRotateSpeed),
      maxLabelLength: Math.round(clamp(parsed.maxLabelLength, 10, 60, DEFAULT_GRAPH_SETTINGS.maxLabelLength)),
    };
  } catch {
    return DEFAULT_GRAPH_SETTINGS;
  }
}

export function saveGraphSettings(settings: GraphVisualSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}
