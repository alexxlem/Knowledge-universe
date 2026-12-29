import { useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  ScanSearch,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import type { ConnectionStatus, DomainConfig, WorkspaceSnapshot } from '../types/universe.ts';
import { DEFAULT_DOMAINS } from '../types/universe.ts';
import { formatRelativeDate } from '../lib/domains.ts';
import { GRAPH_THEMES, type GraphThemeId, type GraphVisualSettings } from '../lib/graphSettings.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface ConnectionViewProps {
  status: ConnectionStatus | null;
  snapshot: WorkspaceSnapshot | null;
  domains: DomainConfig[];
  syncing: boolean;
  scanningMentions: boolean;
  autoSyncEnabled: boolean;
  graphSettings: GraphVisualSettings;
  onUpdateDomains: (domains: DomainConfig[]) => void;
  onSync: () => void;
  onScanMentions: () => void;
  onToggleAutoSync: () => void;
  onChangeGraphSettings: (patch: Partial<GraphVisualSettings>) => void;
}

const PRESET_COLORS = ['#60A5FA', '#A78BFA', '#F472B6', '#38BDF8', '#34D399', '#FBBF24', '#FB7185', '#2DD4BF', '#94A3B8'];

export function ConnectionView({
  status,
  snapshot,
  domains,
  syncing,
  scanningMentions,
  autoSyncEnabled,
  graphSettings,
  onUpdateDomains,
  onSync,
  onScanMentions,
  onToggleAutoSync,
  onChangeGraphSettings,
}: ConnectionViewProps) {
  const [newLabel, setNewLabel] = useState('');
  const [newColor, setNewColor] = useState(PRESET_COLORS[2]);
  const [newKeywords, setNewKeywords] = useState('');

  const handleAddDomain = () => {
    const label = newLabel.trim();
    if (!label) return;
    const id = label
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || `domaine-${Date.now()}`;
    if (domains.some((d) => d.id === id)) return;
    onUpdateDomains([
      ...domains,
      {
        id,
        label,
        color: newColor,
        keywords: newKeywords
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
      },
    ]);
    setNewLabel('');
    setNewKeywords('');
  };

  const handleUpdateDomain = (id: string, patch: Partial<DomainConfig>) => {
    onUpdateDomains(domains.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const handleDeleteDomain = (id: string) => {
    onUpdateDomains(domains.filter((d) => d.id !== id));
  };

  return (
    <div className="h-full overflow-y-auto bg-[#080B11] px-6 py-8">
      <div className="mx-auto max-w-3xl space-y-10">
        {/* Notion Connection Section */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/80 pb-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-slate-100">Connexion Notion</h2>
              <p className="text-xs text-slate-400">
                Notion reste l’unique source de vérité. Un seul jeton serveur (<span className="font-mono-data">NOTION_TOKEN</span>) est utilisé pour synchroniser vos pages et bases partagées.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onSync}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#7AA2F7] px-3.5 py-2 text-xs font-medium text-[#080B11] transition-colors hover:bg-[#90B4FF] disabled:opacity-60 whitespace-nowrap"
              >
                {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                <span>Synchroniser</span>
              </button>
            </div>
          </div>

          {status?.connected ? (
            <div className="space-y-3 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-300 font-medium">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Connecté à Notion ({status.workspaceName || status.botName || 'Workspace principal'})</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300">
                <span className="font-mono-data">{snapshot?.limits.totalPagesLoaded ?? 0} pages</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono-data">{snapshot?.limits.totalDatabasesLoaded ?? 0} bases</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono-data">
                  {snapshot?.edges.filter((e) => e.category === 'explicit').length ?? 0} relations explicites
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>Dernière synchro : {formatRelativeDate(snapshot?.syncedAt || '')}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-emerald-500/15 pt-3">
                <div className="space-y-0.5">
                  <p className="font-medium text-slate-200">Synchronisation automatique</p>
                  <p className="text-[11px] text-slate-400">
                    Actualise discrètement au retour sur l’application et toutes les 2 minutes (pages et bases partagées avec l’intégration).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleAutoSync}
                  aria-pressed={autoSyncEnabled}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                    autoSyncEnabled ? 'bg-[#7AA2F7] text-[#080B11]' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {autoSyncEnabled ? 'Activé' : 'Manuel uniquement'}
                </button>
              </div>
              <div className="pt-1 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onScanMentions}
                  disabled={scanningMentions || syncing}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50"
                >
                  {scanningMentions ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
                  <span>Analyser les mentions internes (@page)</span>
                </button>
                <span className="text-[11px] text-slate-500">
                  Parcourt le contenu des 60 pages les plus récentes pour révéler les liens explicites dans le texte.
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-4 rounded-lg border border-amber-500/25 bg-amber-500/5 p-5 text-xs">
              <div className="flex items-start gap-2.5 text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <p className="font-medium">
                    {status?.error?.message || 'En attente de connexion Notion.'}
                  </p>
                  <p className="text-amber-100/75 leading-relaxed">
                    {status?.error?.hint || 'Ajoutez NOTION_TOKEN dans les Secrets de votre environnement, puis relancez la synchronisation.'}
                  </p>
                </div>
              </div>
              <ol className="list-decimal space-y-1.5 pl-5 text-slate-300 leading-relaxed">
                <li>Cliquez sur le bouton <strong>Connecter mon espace Notion</strong> en haut de cette section.</li>
                <li>Autorisez l’application Knowledge Universe sur la page officielle Notion.</li>
                <li>Vos pages et bases de données apparaîtront instantanément dans le graphe et l’explorateur.</li>
              </ol>
            </div>
          )}

          {snapshot?.limits.notices && snapshot.limits.notices.length > 0 && (
            <div className="space-y-1 text-xs text-slate-400">
              {snapshot.limits.notices.map((notice, i) => (
                <p key={i}>• {notice}</p>
              ))}
            </div>
          )}
        </section>

        {/* Graph Display Preferences */}
        <section className="space-y-4 border-t border-slate-800/80 pt-8">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">Affichage du Brain View</h2>
            <p className="text-xs text-slate-400">
              Préférences locales synchronisées avec le panneau « Personnaliser » du graphe (sans impact sur vos données Notion).
            </p>
          </div>
          <div className="divide-y divide-slate-800/60 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="font-medium text-slate-200">Mode d’exploration</p>
                <p className="text-slate-500">Basculez entre l’orbite 3D à 360° et le graphe 2D pivotable (Sigma.js).</p>
              </div>
              <div className="flex items-center gap-1 rounded-md border border-slate-800 bg-[#0E131D] p-1">
                {([
                  ['3d', 'Orbite 3D'],
                  ['2d', 'Graphe 2D'],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChangeGraphSettings({ viewMode: mode })}
                    className={`rounded px-2.5 py-1 ${graphSettings.viewMode === mode ? 'bg-slate-700 text-white' : 'text-slate-400'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="font-medium text-slate-200">Ambiance du fond</p>
                <p className="text-slate-500">Palette de l’espace de visualisation.</p>
              </div>
              <div className="flex flex-wrap items-center gap-1 rounded-md border border-slate-800 bg-[#0E131D] p-1">
                {(Object.keys(GRAPH_THEMES) as GraphThemeId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChangeGraphSettings({ theme: id })}
                    className={`rounded px-2.5 py-1 ${graphSettings.theme === id ? 'bg-slate-700 text-white' : 'text-slate-400'}`}
                  >
                    {GRAPH_THEMES[id].label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between py-3">
              <div>
                <p className="font-medium text-slate-200">Rotation automatique (Orbite 3D)</p>
                <p className="text-slate-500">Fait tourner doucement la constellation autour de son centre.</p>
              </div>
              <button
                type="button"
                onClick={() => onChangeGraphSettings({ autoRotate: !graphSettings.autoRotate })}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors ${graphSettings.autoRotate ? 'bg-[#7AA2F7] text-[#080B11]' : 'bg-slate-800 text-slate-300'}`}
              >
                {graphSettings.autoRotate ? 'Activé' : 'Inactif'}
              </button>
            </div>
            <div className="flex items-center justify-between py-3">
              <div>
                <p className="font-medium text-slate-200">Halos thématiques</p>
                <p className="text-slate-500">Afficher les zones de regroupement par domaine en arrière-plan.</p>
              </div>
              <button
                type="button"
                onClick={() => onChangeGraphSettings({ showClusters: !graphSettings.showClusters })}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors ${graphSettings.showClusters ? 'bg-[#7AA2F7] text-[#080B11]' : 'bg-slate-800 text-slate-300'}`}
              >
                {graphSettings.showClusters ? 'Activé' : 'Masqué'}
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="font-medium text-slate-200">Taille des nœuds</p>
                <p className="text-slate-500">Selon les connexions, la récence de modification ou une taille fixe.</p>
              </div>
              <div className="flex items-center gap-1 rounded-md border border-slate-800 bg-[#0E131D] p-1">
                {([
                  ['degree', 'Connexions'],
                  ['recency', 'Récence'],
                  ['uniform', 'Uniforme'],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChangeGraphSettings({ nodeSizeMode: mode })}
                    className={`rounded px-2.5 py-1 ${graphSettings.nodeSizeMode === mode ? 'bg-slate-700 text-white' : 'text-slate-400'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Customizable Domains */}
        <section className="space-y-4 border-t border-slate-800/80 pt-8">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-100">Domaines thématiques</h2>
              <p className="text-xs text-slate-400">
                Règles visuelles locales permettant de regrouper vos pages Notion selon leur propriété Domaine, base parente, tags ou titre.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onUpdateDomains(DEFAULT_DOMAINS)}
              className="text-xs text-slate-400 hover:text-slate-200 underline underline-offset-2"
            >
              Réinitialiser
            </button>
          </div>

          <div className="divide-y divide-slate-800/60">
            {domains.map((dom) => (
              <div key={dom.id} className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[24px_1fr_1.4fr_32px] sm:items-center">
                <input
                  type="color"
                  value={dom.color}
                  onChange={(e) => handleUpdateDomain(dom.id, { color: e.target.value })}
                  aria-label={`Couleur pour ${dom.label}`}
                  className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                <input
                  type="text"
                  value={dom.label}
                  onChange={(e) => handleUpdateDomain(dom.id, { label: e.target.value })}
                  className="rounded border border-transparent bg-transparent px-2 py-1 text-xs font-medium text-slate-100 outline-none focus:border-slate-700 focus:bg-[#0E131D]"
                />
                <input
                  type="text"
                  value={dom.keywords.join(', ')}
                  onChange={(e) =>
                    handleUpdateDomain(dom.id, {
                      keywords: e.target.value.split(',').map((k) => k.trim()).filter(Boolean),
                    })
                  }
                  placeholder="Mots-clés séparés par des virgules"
                  className="rounded border border-slate-800 bg-[#0E131D] px-2.5 py-1.5 text-xs text-slate-300 outline-none focus:border-[#7AA2F7]"
                />
                <button
                  type="button"
                  onClick={() => handleDeleteDomain(dom.id)}
                  title="Supprimer ce domaine"
                  aria-label={`Supprimer ${dom.label}`}
                  className="flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:bg-red-500/15 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-slate-800 bg-[#0E131D]/70 p-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              value={newColor}
              onChange={(e) => setNewColor(e.target.value)}
              aria-label="Couleur du nouveau domaine"
              className="rounded border border-slate-700 bg-[#080B11] px-2 py-1.5 text-xs text-slate-200"
            >
              {PRESET_COLORS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Nouveau domaine"
              className="flex-1 rounded border border-slate-800 bg-[#080B11] px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-[#7AA2F7]"
            />
            <input
              type="text"
              value={newKeywords}
              onChange={(e) => setNewKeywords(e.target.value)}
              placeholder="Mots-clés (virgules)"
              className="flex-1 rounded border border-slate-800 bg-[#080B11] px-2.5 py-1.5 text-xs text-slate-300 outline-none focus:border-[#7AA2F7]"
            />
            <button
              type="button"
              onClick={handleAddDomain}
              disabled={!newLabel.trim()}
              className="inline-flex items-center justify-center gap-1 rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Ajouter</span>
            </button>
          </div>
        </section>

        {/* PWA Install & Auto-Update section */}
        <section className="space-y-4 border-t border-slate-800/80 pt-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-xl">
              <h2 className="text-base font-semibold text-slate-100">Installation &amp; mises à jour automatiques</h2>
              <p className="text-xs leading-relaxed text-slate-400">
                Knowledge Universe s’installe sur votre téléphone comme une application web (PWA) plutôt qu’un fichier APK figé : chaque correction ou amélioration publiée ici est téléchargée automatiquement à l’ouverture suivante, sans réinstallation.
              </p>
              <p className="text-[11px] leading-relaxed text-slate-500">
                Vos réglages visuels (thème, forme 3D, domaines) sont sauvegardés immédiatement sur cet appareil, et les modifications de contenu ou de titre s’enregistrent directement dans Notion.
              </p>
            </div>
            <PWAInstallButton variant="full" />
          </div>
        </section>

        {/* AI Agents & Architecture note */}
        <section className="space-y-2 border-t border-slate-800/80 pt-8 pb-8 text-xs text-slate-400 leading-relaxed">
          <h2 className="text-sm font-semibold text-slate-200">Collaboration avec les agents IA</h2>
          <p>
            Knowledge Universe sert uniquement d’interface visuelle à votre espace Notion. ChatGPT, Gemini, Claude ou tout autre agent accèdent directement à Notion via leurs propres connecteurs officiels.
          </p>
        </section>
      </div>
    </div>
  );
}
