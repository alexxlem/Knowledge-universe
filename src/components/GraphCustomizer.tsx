import { memo, useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import {
  ATOM_STYLE_LABELS,
  ATOM_STYLE_ORDER,
  BLACK_HOLE_LABELS,
  BLACK_HOLE_ORDER,
  DEFAULT_GRAPH_SETTINGS,
  DNA_STYLE_LABELS,
  DNA_STYLE_ORDER,
  GALAXY_STYLE_LABELS,
  GALAXY_STYLE_ORDER,
  GRAPH_THEMES,
  PLANET_STYLE_LABELS,
  PLANET_STYLE_ORDER,
  PORTAL_STYLE_LABELS,
  PORTAL_STYLE_ORDER,
  QUALITY_TIER_LABELS,
  QUALITY_TIER_ORDER,
  SHAPE_CATEGORIES,
  SHAPE_LABELS,
  SPACE_ENVIRONMENTS,
  SPACE_ENVIRONMENT_ORDER,
  getCategoryForShape,
  type GraphFramingMode,
  type GraphLabelMode,
  type GraphNodeSizeMode,
  type GraphThemeId,
  type GraphVisualSettings,
  type QualityTier,
  type ShapeCategoryId,
} from '../lib/graphSettings.ts';

interface GraphCustomizerProps {
  open: boolean;
  settings: GraphVisualSettings;
  sceneMeta?: {
    isScientific: boolean;
    caption: string;
    activeTier: Exclude<QualityTier, 'auto'>;
  } | null;
  onChange: (patch: Partial<GraphVisualSettings>) => void;
  onClose: () => void;
}

type StudioTabId = 'shape' | 'render' | 'camera';

const STUDIO_TABS: Array<{ id: StudioTabId; label: string }> = [
  { id: 'shape', label: 'Forme & thème' },
  { id: 'render', label: 'Apparence' },
  { id: 'camera', label: 'Caméra' },
];

export const GraphCustomizer = memo(function GraphCustomizer({ open, settings, sceneMeta, onChange, onClose }: GraphCustomizerProps) {
  const [activeTab, setActiveTab] = useState<StudioTabId>('shape');
  const [selectedFamily, setSelectedFamily] = useState<ShapeCategoryId>(() =>
    getCategoryForShape(settings.shape)
  );
  const wasOpenRef = useRef(open);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSelectedFamily(getCategoryForShape(settings.shape));
    }
    wasOpenRef.current = open;
  }, [open, settings.shape]);

  if (!open) return null;

  const activeCategoryConfig =
    SHAPE_CATEGORIES.find((c) => c.id === selectedFamily) || SHAPE_CATEGORIES[0];

  return (
    <div
      className="ku-panel-in ku-hud-bar fixed inset-x-3 bottom-3 z-40 flex max-h-[68vh] flex-col overflow-hidden rounded-xl border border-slate-700/75 bg-[#0A0E16]/96 sm:absolute sm:inset-x-auto sm:top-14 sm:right-4 sm:bottom-auto sm:max-h-[calc(100%-7.5rem)] sm:w-[304px] sm:max-w-[calc(100%-2rem)] xl:w-[316px]"
      role="region"
      aria-label="Studio de personnalisation"
    >
      {/* Studio header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        <h3 className="text-xs font-semibold text-slate-100">Studio visuel</h3>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_GRAPH_SETTINGS)}
            title="Réinitialiser les réglages"
            aria-label="Réinitialiser les réglages"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 3 compact top-level category tabs */}
      <div className="border-b border-slate-800/75 px-3 py-2">
        <div
          className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#05080F] p-1"
          role="tablist"
          aria-label="Catégories du studio"
        >
          {STUDIO_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-md py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  active ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active tab body */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4 text-xs">
        {activeTab === 'shape' && (
          <>
            {/* View Mode */}
            <section className="space-y-2">
              <span className="block text-[11px] font-medium text-slate-400">Mode d’affichage</span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#05080F] p-1">
                {([
                  ['3d', 'Orbite 3D'],
                  ['2d', 'Graphe 2D'],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChange({ viewMode: mode })}
                    className={`rounded-md py-1.5 font-medium transition-colors whitespace-nowrap ${
                      settings.viewMode === mode ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {settings.viewMode === '3d' && (
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#05080F] p-1">
                  {([
                    ['webgl', 'WebGL 3D (PBR)'],
                    ['particles', 'Particules'],
                  ] as const).map(([eng, label]) => (
                    <button
                      key={eng}
                      type="button"
                      onClick={() => onChange({ renderEngine: eng })}
                      className={`rounded-md py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        settings.renderEngine === eng ? 'bg-[#7AA2F7]/22 text-[#dbeafe]' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 3D Form grouped by 3 families + subcategories */}
            {settings.viewMode === '3d' && (
              <section className="space-y-2.5 border-t border-slate-800/70 pt-3.5">
                <span className="block text-[11px] font-medium text-slate-400">Famille 3D</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#05080F] p-1">
                  {SHAPE_CATEGORIES.map((cat) => {
                    const active = selectedFamily === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedFamily(cat.id)}
                        className={`rounded-md py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          active ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>

                {/* Subcategory shapes for selected family */}
                <div className="grid grid-cols-2 gap-1.5">
                  {activeCategoryConfig.shapes.map((shapeId) => {
                    const active = settings.shape === shapeId;
                    return (
                      <button
                        key={shapeId}
                        type="button"
                        onClick={() => onChange({ shape: shapeId })}
                        className={`ku-btn-hover rounded-md border py-1.5 text-[11px] font-medium whitespace-nowrap ${
                          active
                            ? 'border-[#7AA2F7]/80 bg-[#7AA2F7]/15 text-white'
                            : 'border-slate-800 bg-[#05080F]/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                        }`}
                      >
                        {SHAPE_LABELS[shapeId]}
                      </button>
                    );
                  })}
                </div>

                {/* Black hole sub-styles when active */}
                {settings.shape === 'blackhole' && (
                  <div className="space-y-1.5 border-t border-slate-800/60 pt-2.5">
                    <span className="block text-[11px] text-slate-400">Type de trou noir</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {BLACK_HOLE_ORDER.map((bhId) => {
                        const active = settings.blackHoleStyle === bhId;
                        return (
                          <button
                            key={bhId}
                            type="button"
                            onClick={() => onChange({ blackHoleStyle: bhId })}
                            className={`ku-btn-hover rounded-md border py-1.5 text-[11px] font-medium whitespace-nowrap ${
                              active
                                ? 'border-[#7AA2F7]/80 bg-[#7AA2F7]/15 text-white'
                                : 'border-slate-800 bg-[#05080F]/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                            }`}
                          >
                            {BLACK_HOLE_LABELS[bhId]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Atom sub-styles when active */}
                {settings.shape === 'atom' && (
                  <div className="space-y-1.5 border-t border-slate-800/60 pt-2.5">
                    <span className="block text-[11px] text-slate-400">Type d'atome</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {ATOM_STYLE_ORDER.map((atId) => {
                        const active = settings.atomStyle === atId;
                        return (
                          <button
                            key={atId}
                            type="button"
                            onClick={() => onChange({ atomStyle: atId })}
                            className={`ku-btn-hover rounded-md border py-1.5 text-[11px] font-medium whitespace-nowrap ${
                              active
                                ? 'border-[#7AA2F7]/80 bg-[#7AA2F7]/15 text-white'
                                : 'border-slate-800 bg-[#05080F]/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                            }`}
                          >
                            {ATOM_STYLE_LABELS[atId]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* DNA sub-styles when active */}
                {settings.shape === 'helix' && (
                  <div className="space-y-1.5 border-t border-slate-800/60 pt-2.5">
                    <span className="block text-[11px] text-slate-400">Type d'ADN</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {DNA_STYLE_ORDER.map((dnaId) => {
                        const active = settings.dnaStyle === dnaId;
                        return (
                          <button
                            key={dnaId}
                            type="button"
                            onClick={() => onChange({ dnaStyle: dnaId })}
                            className={`ku-btn-hover rounded-md border py-1.5 text-[11px] font-medium whitespace-nowrap ${
                              active
                                ? 'border-[#7AA2F7]/80 bg-[#7AA2F7]/15 text-white'
                                : 'border-slate-800 bg-[#05080F]/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                            }`}
                          >
                            {DNA_STYLE_LABELS[dnaId]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Planet sub-styles when active */}
                {settings.shape === 'planet' && (
                  <div className="space-y-1.5 border-t border-slate-800/60 pt-2.5">
                    <span className="block text-[11px] text-slate-400">Style de planète</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {PLANET_STYLE_ORDER.map((plId) => {
                        const active = settings.planetStyle === plId;
                        return (
                          <button
                            key={plId}
                            type="button"
                            onClick={() => onChange({ planetStyle: plId })}
                            className={`ku-btn-hover rounded-md border py-1.5 text-[11px] font-medium whitespace-nowrap ${
                              active
                                ? 'border-[#7AA2F7]/80 bg-[#7AA2F7]/15 text-white'
                                : 'border-slate-800 bg-[#05080F]/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                            }`}
                          >
                            {PLANET_STYLE_LABELS[plId]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Galaxy sub-styles when active */}
                {settings.shape === 'galaxy' && (
                  <div className="space-y-1.5 border-t border-slate-800/60 pt-2.5">
                    <span className="block text-[11px] text-slate-400">Style de galaxie</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {GALAXY_STYLE_ORDER.map((gaId) => {
                        const active = settings.galaxyStyle === gaId;
                        return (
                          <button
                            key={gaId}
                            type="button"
                            onClick={() => onChange({ galaxyStyle: gaId })}
                            className={`ku-btn-hover rounded-md border py-1.5 text-[11px] font-medium whitespace-nowrap ${
                              active
                                ? 'border-[#7AA2F7]/80 bg-[#7AA2F7]/15 text-white'
                                : 'border-slate-800 bg-[#05080F]/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                            }`}
                          >
                            {GALAXY_STYLE_LABELS[gaId]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Portal sub-styles when active */}
                {settings.shape === 'portal' && (
                  <div className="space-y-1.5 border-t border-slate-800/60 pt-2.5">
                    <span className="block text-[11px] text-slate-400">Style de portail</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {PORTAL_STYLE_ORDER.map((poId) => {
                        const active = settings.portalStyle === poId;
                        return (
                          <button
                            key={poId}
                            type="button"
                            onClick={() => onChange({ portalStyle: poId })}
                            className={`ku-btn-hover rounded-md border py-1.5 text-[11px] font-medium whitespace-nowrap ${
                              active
                                ? 'border-[#7AA2F7]/80 bg-[#7AA2F7]/15 text-white'
                                : 'border-slate-800 bg-[#05080F]/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                            }`}
                          >
                            {PORTAL_STYLE_LABELS[poId]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {sceneMeta && settings.renderEngine === 'webgl' && (
                  <div className="border-l-2 border-slate-700/90 pl-2.5 text-[11px] leading-relaxed text-slate-400">
                    <span className="font-medium text-slate-200">
                      {sceneMeta.isScientific ? 'Inspiration scientifique' : 'Interprétation artistique'}
                    </span>
                    <span className="text-slate-500"> — </span>
                    {sceneMeta.caption}
                  </div>
                )}

                <SliderRow
                  label="Étalement"
                  value={settings.spacing}
                  min={0.6}
                  max={1.8}
                  step={0.05}
                  format={(v) => `${v.toFixed(2)}×`}
                  onChange={(v) => onChange({ spacing: v })}
                />
              </section>
            )}

            {/* Space environment presets */}
            <section className="space-y-2 border-t border-slate-800/70 pt-3.5">
              <span className="block text-[11px] font-medium text-slate-400">Environnement spatial</span>
              <div className="grid grid-cols-2 gap-1.5">
                {SPACE_ENVIRONMENT_ORDER.map((envId) => {
                  const env = SPACE_ENVIRONMENTS[envId];
                  const active = settings.environment === envId;
                  return (
                    <button
                      key={envId}
                      type="button"
                      onClick={() => onChange({ environment: envId })}
                      className={`ku-btn-hover flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left ${
                        active
                          ? 'border-[#7AA2F7] bg-slate-800/85 text-slate-100'
                          : 'border-slate-800 bg-[#05080F]/70 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/15"
                        style={{ background: env.swatch }}
                      />
                      <span className="truncate">{env.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Theme palette swatches */}
            <section className="space-y-2 border-t border-slate-800/70 pt-3.5">
              <span className="block text-[11px] font-medium text-slate-400">Thème</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(GRAPH_THEMES) as GraphThemeId[]).map((id) => {
                  const t = GRAPH_THEMES[id];
                  const active = settings.theme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onChange({ theme: id })}
                      className={`ku-btn-hover flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left ${
                        active
                          ? 'border-[#7AA2F7] bg-slate-800/85 text-slate-100'
                          : 'border-slate-800 bg-[#05080F]/70 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/15"
                        style={{ background: t.swatch }}
                      />
                      <span className="truncate">{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {activeTab === 'render' && (
          <>
            {/* Nodes & luminosity */}
            <section className="space-y-2.5">
              <span className="block text-[11px] font-medium text-slate-400">Nœuds & lumière</span>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#05080F] p-1">
                {([
                  ['degree', 'Liens'],
                  ['recency', 'Récent'],
                  ['uniform', 'Fixe'],
                ] as Array<[GraphNodeSizeMode, string]>).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChange({ nodeSizeMode: mode })}
                    className={`rounded-md py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      settings.nodeSizeMode === mode ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Luminosité globale"
                value={settings.brightness}
                min={0.3}
                max={1.6}
                step={0.05}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => onChange({ brightness: v })}
              />
              <SliderRow
                label="Taille des nœuds"
                value={settings.nodeScale}
                min={0.6}
                max={1.8}
                step={0.1}
                format={(v) => `${v.toFixed(1)}×`}
                onChange={(v) => onChange({ nodeScale: v })}
              />
              <SliderRow
                label="Halo lumineux"
                value={settings.glowIntensity}
                min={0}
                max={1}
                step={0.05}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => onChange({ glowIntensity: v })}
              />
            </section>

            {/* Adaptive Quality & Perimeter Ambient Effects */}
            {settings.viewMode === '3d' && (
              <section className="space-y-2.5 border-t border-slate-800/70 pt-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-400">Qualité adaptative</span>
                  {sceneMeta && settings.qualityTier === 'auto' && settings.renderEngine === 'webgl' && (
                    <span className="font-mono-data text-[10px] text-slate-400">
                      {QUALITY_TIER_LABELS[sceneMeta.activeTier]}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#05080F] p-1">
                  {QUALITY_TIER_ORDER.map((qt) => {
                    const active = settings.qualityTier === qt;
                    return (
                      <button
                        key={qt}
                        type="button"
                        onClick={() => onChange({ qualityTier: qt })}
                        className={`rounded-md py-1 text-[10px] font-medium whitespace-nowrap transition-colors ${
                          active ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {QUALITY_TIER_LABELS[qt]}
                      </button>
                    );
                  })}
                </div>
                <SliderRow
                  label="Intensité ambiante"
                  value={settings.ambientIntensity}
                  min={0}
                  max={1}
                  step={0.05}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => onChange({ ambientIntensity: v })}
                />
                <SliderRow
                  label="Densité périphérique"
                  value={settings.ambientDensity}
                  min={0}
                  max={1}
                  step={0.05}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => onChange({ ambientDensity: v })}
                />
              </section>
            )}

            {/* Layers */}
            <section className="space-y-2 border-t border-slate-800/70 pt-3.5">
              <span className="block text-[11px] font-medium text-slate-400">Calques</span>
              <label className="flex items-center justify-between text-slate-300 cursor-pointer">
                <span>Structure 3D (décorative)</span>
                <input
                  type="checkbox"
                  checked={settings.showStructure}
                  onChange={(e) => onChange({ showStructure: e.target.checked })}
                  className="accent-[#7AA2F7]"
                />
              </label>
              <label className="flex items-center justify-between text-slate-300 cursor-pointer">
                <span>Halos thématiques</span>
                <input
                  type="checkbox"
                  checked={settings.showClusters}
                  onChange={(e) => onChange({ showClusters: e.target.checked })}
                  className="accent-[#7AA2F7]"
                />
              </label>
              <label className="flex items-center justify-between text-slate-300 cursor-pointer">
                <span>Étoiles / comètes de fond</span>
                <input
                  type="checkbox"
                  checked={settings.showGrid}
                  onChange={(e) => onChange({ showGrid: e.target.checked })}
                  className="accent-[#7AA2F7]"
                />
              </label>
            </section>

            {/* Edges */}
            <section className="space-y-2.5 border-t border-slate-800/70 pt-3.5">
              <span className="block text-[11px] font-medium text-slate-400">Liens</span>
              <SliderRow
                label="Épaisseur (Notion)"
                value={settings.explicitEdgeWidth}
                min={0.8}
                max={3.5}
                step={0.2}
                format={(v) => `${v.toFixed(1)}px`}
                onChange={(v) => onChange({ explicitEdgeWidth: v })}
              />
              <SliderRow
                label="Opacité (Notion)"
                value={settings.explicitEdgeOpacity}
                min={0.15}
                max={1}
                step={0.05}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => onChange({ explicitEdgeOpacity: v })}
              />
              <SliderRow
                label="Opacité (calculés)"
                value={settings.computedEdgeOpacity}
                min={0.05}
                max={0.7}
                step={0.05}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => onChange({ computedEdgeOpacity: v })}
              />
            </section>
          </>
        )}

        {activeTab === 'camera' && (
          <>
            {settings.viewMode === '3d' && (
              <section className="space-y-2.5">
                <span className="block text-[11px] font-medium text-slate-400">Caméra & cadrage</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#05080F] p-1">
                  {([
                    ['full', 'Complet'],
                    ['focus_top', 'Sommet'],
                    ['side', 'Profil'],
                  ] as Array<[GraphFramingMode, string]>).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onChange({ framing: mode })}
                      className={`rounded-md py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                        settings.framing === mode ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <SliderRow
                  label="Champ de vision"
                  value={settings.fov}
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  format={(v) => `${Math.round(v * 50)}°`}
                  onChange={(v) => onChange({ fov: v })}
                />
                <label className="flex items-center justify-between text-slate-300 cursor-pointer pt-0.5">
                  <span>Animation &amp; orbite</span>
                  <input
                    type="checkbox"
                    checked={settings.autoRotate}
                    onChange={(e) => onChange({ autoRotate: e.target.checked })}
                    className="accent-[#7AA2F7]"
                  />
                </label>
                {settings.autoRotate && (
                  <SliderRow
                    label="Vitesse de rotation"
                    value={settings.autoRotateSpeed}
                    min={0.1}
                    max={1.5}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}×`}
                    onChange={(v) => onChange({ autoRotateSpeed: v })}
                  />
                )}
              </section>
            )}

            <section
              className={`space-y-2.5 ${
                settings.viewMode === '3d' ? 'border-t border-slate-800/70 pt-3.5' : ''
              }`}
            >
              <span className="block text-[11px] font-medium text-slate-400">Étiquettes</span>
              <div className="grid grid-cols-4 gap-1 rounded-lg border border-slate-800 bg-[#05080F] p-1">
                {([
                  ['auto', 'Auto'],
                  ['always', 'Tout'],
                  ['hover', 'Survol'],
                  ['hidden', 'Off'],
                ] as Array<[GraphLabelMode, string]>).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChange({ labelMode: mode })}
                    className={`rounded py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      settings.labelMode === mode ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Taille du texte"
                value={settings.labelSize}
                min={10}
                max={15}
                step={1}
                format={(v) => `${v}px`}
                onChange={(v) => onChange({ labelSize: v })}
              />
              <SliderRow
                label="Caractères max (étiquettes)"
                value={settings.maxLabelLength ?? 24}
                min={10}
                max={60}
                step={2}
                format={(v) => `${v} car.`}
                onChange={(v) => onChange({ maxLabelLength: v })}
              />
            </section>
          </>
        )}
      </div>
    </div>
  );
});

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono-data text-slate-400">{format(value)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full cursor-pointer accent-[#7AA2F7]"
      />
    </div>
  );
}
