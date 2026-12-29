/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardList,
  Database,
  FileText,
  Loader2,
  LogOut,
  Menu,
  Network,
  Plus,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import {
  UNCLASSIFIED_DOMAIN,
  type DomainConfig,
  type EdgeCategory,
  type WorkspaceSnapshot,
} from './types/universe.ts';
import { fetchWorkspaceSnapshot, ClientApiError, setCsrfToken } from './lib/notionApi.ts';
import { formatRelativeDate, loadStoredDomains, resolveNodeDomain, saveStoredDomains } from './lib/domains.ts';
import { loadGraphSettings, saveGraphSettings, type GraphVisualSettings } from './lib/graphSettings.ts';
import { BrainGraph } from './components/BrainGraph.tsx';
import { ExplorerView } from './components/ExplorerView.tsx';
import { DatabasesView } from './components/DatabasesView.tsx';
import { ConnectionView } from './components/ConnectionView.tsx';
import { PageInspector } from './components/PageInspector.tsx';
import { CreatePageModal } from './components/CreatePageModal.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { ChangesTab, countPendingChangeNotes } from './components/ChangesTab.tsx';

type AppView = 'graph' | 'explorer' | 'databases' | 'changes' | 'settings';

const AUTO_SYNC_KEY = 'ku:auto-sync:v1';
const KNOWN_NODE_IDS_KEY = 'ku:known-sync-ids:v1';
const AUTO_SYNC_INTERVAL_MS = 2 * 60_000;
const AUTO_SYNC_FOCUS_COOLDOWN_MS = 45_000;

function loadAutoSyncPreference(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_SYNC_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

function loadKnownNodeIds(): Set<string> | null {
  try {
    const raw = window.localStorage.getItem(KNOWN_NODE_IDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return null;
  }
}

function saveKnownNodeIds(ids: Iterable<string>) {
  try {
    window.localStorage.setItem(KNOWN_NODE_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota errors
  }
}

function formatNewSyncMessage(newPages: number, newDbs: number, updatedCount: number): string {
  const parts: string[] = [];
  if (newPages > 0) {
    parts.push(`${newPages} nouvelle${newPages > 1 ? 's' : ''} page${newPages > 1 ? 's' : ''}`);
  }
  if (newDbs > 0) {
    parts.push(`${newDbs} nouvelle${newDbs > 1 ? 's' : ''} base${newDbs > 1 ? 's' : ''}`);
  }
  const totalNew = newPages + newDbs;
  let msg = `${parts.join(' et ')} synchronisée${totalNew > 1 ? 's' : ''} avec le graphe`;
  if (updatedCount > 0) {
    msg += ` (+ ${updatedCount} mise${updatedCount > 1 ? 's' : ''} à jour)`;
  }
  return msg;
}

function SyncTimeLabel({ syncedAt }: { syncedAt: string }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className="font-mono-data text-[10px] text-slate-500">
      Synchro · {formatRelativeDate(syncedAt)}
    </span>
  );
}

interface AuthState {
  configured: boolean;
  authenticated: boolean;
  email?: string;
  csrfToken?: string;
}

function LoginScreen({
  configured,
  loading,
  error,
  onRetry,
}: {
  configured: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <main className="ku-canvas-grid flex min-h-full items-center justify-center overflow-y-auto px-5 py-10">
      <section className="ku-panel-in w-full max-w-md rounded-2xl border border-slate-700/70 bg-[#0B0F17]/95 p-7 shadow-2xl shadow-black/40 sm:p-9">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#7AA2F7]/25 bg-[#7AA2F7]/10 text-[#90B4FF]">
            <Network className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold tracking-tight text-slate-100">Knowledge Universe</p>
            <p className="mt-0.5 text-[11px] text-slate-500">Votre espace de connaissance personnel</p>
          </div>
        </div>

        <div className="mb-7">
          <p className="mb-2 font-mono-data text-[10px] uppercase tracking-[0.2em] text-[#7AA2F7]">Espace privé</p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">Bienvenue dans votre univers</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Connectez-vous avec votre compte Google autorisé pour retrouver votre espace Notion.
          </p>
        </div>

        {error && (
          <p role="alert" className="mb-5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2.5 text-xs leading-relaxed text-rose-200">
            {error}
          </p>
        )}

        {!configured ? (
          <div className="rounded-lg border border-amber-400/20 bg-amber-400/5 px-3.5 py-3 text-xs leading-relaxed text-amber-100/90">
            La connexion Google n’est pas encore configurée sur le serveur. Ajoutez les variables OAuth requises avant de vous connecter.
          </div>
        ) : loading ? (
          <button
            type="button"
            disabled
            className="flex h-12 w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#121925] text-sm font-medium text-slate-300 disabled:opacity-70"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            Vérification de la session…
          </button>
        ) : (
          <a
            href="/api/auth/google"
            className="ku-btn-hover flex h-12 w-full items-center justify-center gap-3 rounded-lg bg-slate-100 px-4 text-sm font-semibold text-slate-900 hover:bg-white"
          >
            <span aria-hidden="true" className="font-bold text-base text-[#4285F4]">G</span>
            Continuer avec Google
          </a>
        )}

        {!loading && error && configured && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 w-full rounded-md py-2 text-xs text-slate-400 transition-colors hover:text-slate-100"
          >
            Réessayer
          </button>
        )}
        <p className="mt-6 border-t border-slate-800/80 pt-4 text-center text-[11px] leading-relaxed text-slate-500">
          L’accès est réservé au compte Google autorisé. Votre session reste privée sur cet appareil.
        </p>
      </section>
    </main>
  );
}

function WorkspaceApp({ email, onLogout }: { email: string; onLogout: () => Promise<void> }) {
  const [view, setView] = useState<AppView>('graph');
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [scanningMentions, setScanningMentions] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [domains, setDomains] = useState<DomainConfig[]>(() => loadStoredDomains());
  const [selectedDomainIds, setSelectedDomainIds] = useState<string[] | null>(null);
  const [visibleEdgeCategories, setVisibleEdgeCategories] = useState<Record<EdgeCategory, boolean>>({
    explicit: true,
    computed: true,
    ai: false,
  });

  const [graphSettings, setGraphSettings] = useState<GraphVisualSettings>(() => loadGraphSettings());

  const handleChangeGraphSettings = useCallback((patch: Partial<GraphVisualSettings>) => {
    setGraphSettings((prev) => {
      const next = { ...prev, ...patch };
      saveGraphSettings(next);
      return next;
    });
  }, []);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createParentId, setCreateParentId] = useState<string | null>(null);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(() => loadAutoSyncPreference());
  const [pendingNotesCount, setPendingNotesCount] = useState<number>(() => countPendingChangeNotes());
  const [syncToast, setSyncToast] = useState<{
    message: string;
    kind: 'new' | 'updated' | 'none';
    focusNodeId: string | null;
    visible: boolean;
  } | null>(null);
  const [recentNodeIds, setRecentNodeIds] = useState<Set<string>>(() => new Set());
  const [recentSyncSeq, setRecentSyncSeq] = useState(0);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const syncInFlightRef = useRef(false);
  const lastSyncAttemptRef = useRef(0);
  const prevNodesMetaRef = useRef<Map<string, string> | null>(null);
  const syncToastTimerRef = useRef<number | null>(null);
  const recentClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (syncToastTimerRef.current) window.clearTimeout(syncToastTimerRef.current);
      if (recentClearTimerRef.current) window.clearTimeout(recentClearTimerRef.current);
    };
  }, []);

  const handleToggleAutoSync = useCallback(() => {
    setAutoSyncEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTO_SYNC_KEY, String(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  // Track desktop breakpoint (xl: >= 1280px) and close overlay drawer cleanly on resize up
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)');
    const onChange = () => {
      setIsDesktop(mq.matches);
      if (mq.matches) setDrawerOpen(false);
    };
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const loadWorkspace = useCallback(
    async (opts: { refresh?: boolean; scanMentions?: boolean; silent?: boolean } = {}) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      lastSyncAttemptRef.current = Date.now();

      if (opts.scanMentions) {
        setScanningMentions(true);
      } else if (opts.refresh && !opts.silent) {
        setSyncing(true);
      }
      if (!opts.silent) {
        setGlobalError(null);
      }

      try {
        const data = await fetchWorkspaceSnapshot({
          refresh: opts.refresh,
          scanMentions: opts.scanMentions,
        });
        setSnapshot(data);
        setGlobalError(null);

        if (data.status.connected) {
          const prevMeta = prevNodesMetaRef.current;
          const storedIds = prevMeta === null ? loadKnownNodeIds() : null;

          const addedNodes =
            prevMeta !== null
              ? data.nodes.filter((n) => !prevMeta.has(n.id))
              : storedIds !== null
                ? data.nodes.filter((n) => !storedIds.has(n.id))
                : [];

          const updatedNodes =
            prevMeta !== null
              ? data.nodes.filter((n) => {
                  const prevTs = prevMeta.get(n.id);
                  return prevTs !== undefined && prevTs !== n.lastEditedTime;
                })
              : [];

          prevNodesMetaRef.current = new Map(data.nodes.map((n) => [n.id, n.lastEditedTime]));
          saveKnownNodeIds(data.nodes.map((n) => n.id));

          if (addedNodes.length > 0 || updatedNodes.length > 0) {
            const highlightedIds = new Set<string>([
              ...addedNodes.map((n) => n.id),
              ...updatedNodes.map((n) => n.id),
            ]);
            setRecentNodeIds(highlightedIds);
            setRecentSyncSeq((s) => s + 1);
            if (recentClearTimerRef.current) window.clearTimeout(recentClearTimerRef.current);
            recentClearTimerRef.current = window.setTimeout(() => {
              setRecentNodeIds(new Set());
            }, 6500);

            if (syncToastTimerRef.current) window.clearTimeout(syncToastTimerRef.current);

            if (addedNodes.length > 0) {
              const newPages = addedNodes.filter((n) => n.kind === 'page').length;
              const newDbs = addedNodes.filter((n) => n.kind === 'database').length;
              const msg = formatNewSyncMessage(newPages, newDbs, updatedNodes.length);
              setSyncToast({
                message: msg,
                kind: 'new',
                focusNodeId: addedNodes.length === 1 ? addedNodes[0].id : null,
                visible: true,
              });
              syncToastTimerRef.current = window.setTimeout(() => {
                setSyncToast((prev) => (prev ? { ...prev, visible: false } : null));
              }, 5200);
            } else {
              const count = updatedNodes.length;
              const msg =
                count === 1
                  ? '1 élément mis à jour sur le graphe'
                  : `${count} éléments mis à jour sur le graphe`;
              setSyncToast({
                message: msg,
                kind: 'updated',
                focusNodeId: count === 1 ? updatedNodes[0].id : null,
                visible: true,
              });
              syncToastTimerRef.current = window.setTimeout(() => {
                setSyncToast((prev) => (prev ? { ...prev, visible: false } : null));
              }, 4500);
            }
          } else if (opts.refresh && !opts.silent) {
            if (syncToastTimerRef.current) window.clearTimeout(syncToastTimerRef.current);
            setSyncToast({
              message: 'Aucune nouveauté depuis la dernière synchro',
              kind: 'none',
              focusNodeId: null,
              visible: true,
            });
            syncToastTimerRef.current = window.setTimeout(() => {
              setSyncToast((prev) => (prev ? { ...prev, visible: false } : null));
            }, 2600);
          }
        }
      } catch (err) {
        if (!opts.silent) {
          const msg =
            err instanceof ClientApiError
              ? `${err.message}${err.hint ? ` ${err.hint}` : ''}`
              : 'Impossible de joindre le serveur local Knowledge Universe.';
          setGlobalError(msg);
        }
      } finally {
        syncInFlightRef.current = false;
        setLoadingInitial(false);
        setSyncing(false);
        setScanningMentions(false);
      }
    },
    []
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('connected')) {
      window.history.replaceState({}, '', window.location.pathname);
      void loadWorkspace({ refresh: true });
    } else if (params.has('error')) {
      const errCode = params.get('error');
      window.history.replaceState({}, '', window.location.pathname);
      setGlobalError(`Erreur d’authentification Notion OAuth (${errCode}). Veuillez réessayer.`);
      void loadWorkspace();
    } else {
      void loadWorkspace();
    }
  }, [loadWorkspace]);

  const connected = Boolean(snapshot?.status?.connected);

  // Automatic silent Notion synchronization (on return to tab + periodic while visible & online)
  useEffect(() => {
    if (!autoSyncEnabled || !connected) return;

    const triggerIfStale = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      if (Date.now() - lastSyncAttemptRef.current < AUTO_SYNC_FOCUS_COOLDOWN_MS) return;
      void loadWorkspace({ refresh: true, silent: true });
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      void loadWorkspace({ refresh: true, silent: true });
    }, AUTO_SYNC_INTERVAL_MS);

    window.addEventListener('focus', triggerIfStale);
    window.addEventListener('online', triggerIfStale);
    document.addEventListener('visibilitychange', triggerIfStale);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', triggerIfStale);
      window.removeEventListener('online', triggerIfStale);
      document.removeEventListener('visibilitychange', triggerIfStale);
    };
  }, [autoSyncEnabled, connected, loadWorkspace]);

  // Keyboard shortcuts: Cmd/Ctrl + K for search, Escape to close drawers/inspector
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        if (document.activeElement === searchInputRef.current) {
          setSearchQuery('');
          searchInputRef.current?.blur();
          return;
        }
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || createModalOpen) {
          return;
        }
        if (drawerOpen) {
          setDrawerOpen(false);
        } else if (selectedNodeId) {
          setSelectedNodeId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createModalOpen, drawerOpen, selectedNodeId]);

  const handleUpdateDomains = (next: DomainConfig[]) => {
    setDomains(next);
    saveStoredDomains(next);
  };

  const nodes = snapshot?.nodes || [];
  const edges = snapshot?.edges || [];
  const databases = snapshot?.databases || [];
  const status = snapshot?.status || null;

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) || null : null;

  // Live domain counts from real Notion nodes
  const domainCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of nodes) {
      const d = resolveNodeDomain(n, domains);
      counts.set(d.id, (counts.get(d.id) || 0) + 1);
    }
    return counts;
  }, [nodes, domains]);

  const edgeCounts = useMemo(() => {
    let explicit = 0;
    let computed = 0;
    for (const e of edges) {
      if (e.category === 'explicit') explicit++;
      else if (e.category === 'computed') computed++;
    }
    return { explicit, computed };
  }, [edges]);

  const toggleDomainFilter = (domainId: string) => {
    setSelectedDomainIds((prev) => {
      if (prev === null) return [domainId];
      if (prev.includes(domainId)) {
        const next = prev.filter((id) => id !== domainId);
        return next.length === 0 ? null : next;
      }
      return [...prev, domainId];
    });
  };

  const handleSearchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return nodes
      .filter((n) => n.title.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q)))
      .slice(0, 7);
  }, [nodes, searchQuery]);

  const handleFocusInGraph = (nodeId: string) => {
    setSelectedNodeId(nodeId);
    setView('graph');
  };

  const openCreateModal = (parentId?: string) => {
    setCreateParentId(parentId || null);
    setCreateModalOpen(true);
  };

  const unclassifiedCount = domainCounts.get(UNCLASSIFIED_DOMAIN.id) || 0;

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#080B11] text-[#E6EDF7]">
      {/* Top workspace header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0B0F17] px-3 sm:gap-3 sm:px-4 xl:gap-4">
        <div className="flex items-center gap-2 shrink-0 sm:gap-3">
          <button
            type="button"
            onClick={() => {
              if (window.innerWidth < 1280) {
                setDrawerOpen((v) => !v);
              } else {
                setSidebarOpen((v) => !v);
              }
            }}
            aria-label="Afficher ou masquer la navigation"
            aria-expanded={isDesktop ? sidebarOpen : drawerOpen}
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
          >
            <Menu className="h-4 w-4" />
          </button>
          <span className="max-w-[128px] truncate text-sm font-semibold tracking-tight text-slate-100 sm:max-w-none whitespace-nowrap shrink-0">
            Knowledge Universe
          </span>
        </div>

        {/* Global search */}
        <div className="relative min-w-0 flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 sm:left-3" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher…"
            aria-label="Recherche globale Notion"
            className="w-full rounded-md border border-slate-800/90 bg-[#080B11] py-1.5 pl-8 pr-8 text-xs text-slate-100 placeholder:text-slate-500 outline-none transition-colors focus:border-[#7AA2F7] sm:pl-9 sm:pr-14"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Effacer la recherche"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-slate-500 hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <span className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 font-mono-data text-[10px] text-slate-600 sm:inline">
              ⌘K
            </span>
          )}

          {/* Quick search dropdown */}
          {searchQuery.trim() && handleSearchMatches.length > 0 && (
            <div className="absolute top-full right-0 left-0 z-50 mt-1.5 overflow-hidden rounded-lg border border-slate-800 bg-[#0E131D] shadow-xl">
              {handleSearchMatches.map((item) => {
                const dom = resolveNodeDomain(item, domains);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedNodeId(item.id);
                      setSearchQuery('');
                    }}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs transition-colors hover:bg-slate-800/70"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-slate-100">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: dom.color }} />
                      <span className="truncate">{item.title}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-slate-500">{dom.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
          <PWAInstallButton variant="compact" />
          <button
            type="button"
            onClick={() => {
              void onLogout().catch(() => setGlobalError('La déconnexion a échoué. Vérifiez votre connexion puis réessayez.'));
            }}
            title={`Déconnexion · ${email}`}
            aria-label="Se déconnecter"
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-slate-800 bg-[#0E131D] px-2 text-xs text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Quitter</span>
          </button>
          <button
            type="button"
            onClick={() => loadWorkspace({ refresh: true })}
            disabled={syncing || loadingInitial}
            title="Synchroniser avec Notion"
            aria-label="Synchroniser avec Notion"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-800 bg-[#0E131D] px-2 text-xs text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 lg:px-2.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span className="hidden lg:inline">Synchroniser</span>
          </button>
          <button
            type="button"
            disabled={!connected}
            onClick={() => openCreateModal()}
            title="Nouvelle page Notion"
            aria-label="Nouvelle page Notion"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#7AA2F7] px-2.5 text-xs font-medium text-[#080B11] transition-colors hover:bg-[#90B4FF] disabled:opacity-40 whitespace-nowrap shrink-0 lg:px-3"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Nouvelle page</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Area */}
      <div className="relative flex flex-1 overflow-hidden">
        {/* Overlay scrim for left drawer on mobile/tablet (<1280px) */}
        {drawerOpen && (
          <div
            className="fixed inset-x-0 top-14 bottom-0 z-30 bg-black/50 xl:hidden"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Left Navigation Sidebar (overlay drawer <1280px, permanent column >=1280px) */}
        {(sidebarOpen || drawerOpen) && (
          <aside
            className={`${
              drawerOpen
                ? 'fixed inset-y-14 left-0 z-40 shadow-2xl xl:static xl:z-auto xl:shadow-none'
                : 'hidden xl:flex'
            } flex w-[256px] max-w-[85vw] shrink-0 flex-col border-r border-slate-800/80 bg-[#0B0F17]`}
          >
            <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
              {/* Primary views */}
              <nav className="space-y-0.5" aria-label="Vues principales">
                {([
                  { id: 'graph', label: 'Brain View', icon: Network },
                  { id: 'explorer', label: 'Explorateur', icon: FileText },
                  { id: 'databases', label: 'Bases de données', icon: Database },
                  { id: 'changes', label: 'Modifications', icon: ClipboardList },
                  { id: 'settings', label: 'Connexion & réglages', icon: Settings },
                ] as const).map((item) => {
                  const Icon = item.icon;
                  const active = view === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setView(item.id);
                        setDrawerOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-800/85 text-slate-100'
                          : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.id === 'changes' && pendingNotesCount > 0 && (
                        <span className="font-mono-data text-[11px] text-[#7AA2F7] shrink-0">{pendingNotesCount}</span>
                      )}
                    </button>
                  );
                })}
              </nav>

              {/* Thematic domains filter */}
              <div className="space-y-2 border-t border-slate-800/70 pt-4">
                <div className="flex items-center justify-between px-2">
                  <span className="text-[11px] font-medium text-slate-400">Domaines</span>
                  {selectedDomainIds && (
                    <button
                      type="button"
                      onClick={() => setSelectedDomainIds(null)}
                      className="text-[11px] text-[#7AA2F7] hover:underline"
                    >
                      Tout
                    </button>
                  )}
                </div>
                <div className="space-y-0.5">
                  {domains.map((dom) => {
                    const count = domainCounts.get(dom.id) || 0;
                    const active = selectedDomainIds?.includes(dom.id) ?? false;
                    return (
                      <button
                        key={dom.id}
                        type="button"
                        onClick={() => toggleDomainFilter(dom.id)}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-slate-800/90 text-slate-100'
                            : selectedDomainIds
                              ? 'text-slate-500 hover:bg-slate-800/35 hover:text-slate-300'
                              : 'text-slate-300 hover:bg-slate-800/45 hover:text-slate-100'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dom.color }} />
                          <span className="truncate">{dom.label}</span>
                        </span>
                        <span className="font-mono-data text-[11px] text-slate-500 shrink-0">{count}</span>
                      </button>
                    );
                  })}
                  {unclassifiedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleDomainFilter(UNCLASSIFIED_DOMAIN.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                        selectedDomainIds?.includes(UNCLASSIFIED_DOMAIN.id)
                          ? 'bg-slate-800/90 text-slate-100'
                          : 'text-slate-400 hover:bg-slate-800/45 hover:text-slate-200'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: UNCLASSIFIED_DOMAIN.color }}
                        />
                        <span className="truncate">{UNCLASSIFIED_DOMAIN.label}</span>
                      </span>
                      <span className="font-mono-data text-[11px] text-slate-500 shrink-0">{unclassifiedCount}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Relation types filter */}
              <div className="space-y-2 border-t border-slate-800/70 pt-4">
                <div className="px-2 text-[11px] font-medium text-slate-400">Types de liens</div>
                <div className="space-y-1 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleEdgeCategories((prev) => ({ ...prev, explicit: !prev.explicit }))
                    }
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 transition-colors ${
                      visibleEdgeCategories.explicit ? 'text-slate-200 bg-slate-800/45' : 'text-slate-500 hover:bg-slate-800/25'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="h-[2px] w-3 bg-[#82AAFF]" />
                      <span className="truncate">Relations Notion</span>
                    </span>
                    <span className="font-mono-data text-[11px] text-slate-500">{edgeCounts.explicit}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleEdgeCategories((prev) => ({ ...prev, computed: !prev.computed }))
                    }
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 transition-colors ${
                      visibleEdgeCategories.computed ? 'text-slate-200 bg-slate-800/45' : 'text-slate-500 hover:bg-slate-800/25'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="h-0 w-3 border-t border-dashed border-slate-400" />
                      <span className="truncate">Groupements calculés</span>
                    </span>
                    <span className="font-mono-data text-[11px] text-slate-500">{edgeCounts.computed}</span>
                  </button>
                  <div
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-slate-600 cursor-not-allowed"
                    title="Non activé : aucune relation supposée n'est affichée."
                  >
                    <span className="flex items-center gap-2">
                      <span className="h-0 w-3 border-t border-dotted border-violet-400/50" />
                      <span className="truncate">Suggestions IA</span>
                    </span>
                    <span className="text-[10px]">Inactif</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Honest Notion sync footer */}
            <div className="border-t border-slate-800/80 px-4 py-3 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setView('settings');
                  setDrawerOpen(false);
                }}
                className="flex w-full flex-col gap-0.5 text-left text-slate-400 transition-colors hover:text-slate-200"
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">
                    {connected
                      ? `Notion · ${snapshot?.limits.totalPagesLoaded ?? 0} p. / ${snapshot?.limits.totalDatabasesLoaded ?? 0} bases`
                      : 'Notion non connecté'}
                  </span>
                  <span className={connected ? 'text-emerald-400 shrink-0' : 'text-amber-400 shrink-0'}>
                    {connected ? (autoSyncEnabled ? 'Auto' : 'Actif') : 'Configurer'}
                  </span>
                </span>
                {connected && snapshot?.syncedAt && (
                  <SyncTimeLabel syncedAt={snapshot.syncedAt} />
                )}
              </button>
            </div>
          </aside>
        )}

        {/* Central Viewport */}
        <main className="relative min-w-0 flex-1 overflow-hidden">
          {globalError && (
            <div className="absolute top-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-red-500/35 bg-[#1B0F14]/96 px-4 py-2 text-xs text-red-200 shadow-lg">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{globalError}</span>
              <button
                type="button"
                onClick={() => setGlobalError(null)}
                aria-label="Fermer l’alerte"
                className="ml-2 text-red-300/80 hover:text-red-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {loadingInitial ? (
            <div className="flex h-full items-center justify-center ku-canvas-grid">
              <div className="flex items-center gap-2.5 text-sm text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-[#7AA2F7]" />
                <span>Vérification de la connexion à l’API officielle Notion…</span>
              </div>
            </div>
          ) : view === 'changes' ? (
            <ChangesTab graphSettings={graphSettings} onPendingCountChange={setPendingNotesCount} />
          ) : view === 'settings' ? (
            <ConnectionView
              status={status}
              snapshot={snapshot}
              domains={domains}
              syncing={syncing}
              scanningMentions={scanningMentions}
              autoSyncEnabled={autoSyncEnabled}
              graphSettings={graphSettings}
              onUpdateDomains={handleUpdateDomains}
              onSync={() => loadWorkspace({ refresh: true })}
              onScanMentions={() => loadWorkspace({ refresh: true, scanMentions: true })}
              onToggleAutoSync={handleToggleAutoSync}
              onChangeGraphSettings={handleChangeGraphSettings}
            />
          ) : view === 'graph' ? (
            <div className="relative h-full w-full">
              <BrainGraph
                nodes={nodes}
                edges={edges}
                domains={domains}
                selectedDomainIds={selectedDomainIds}
                visibleEdgeCategories={visibleEdgeCategories}
                selectedNodeId={selectedNodeId}
                searchQuery={searchQuery}
                settings={graphSettings}
                recentNodeIds={recentNodeIds}
                recentSyncSeq={recentSyncSeq}
                onChangeSettings={handleChangeGraphSettings}
                onSelectNode={setSelectedNodeId}
              />
              {!connected && (
                <div className="absolute top-3 left-3 z-20 flex max-w-[calc(100%-13.5rem)] flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-[#0A0E16]/94 px-3 py-2 text-xs text-amber-200 sm:top-4 sm:left-4 sm:max-w-[calc(100%-17.5rem)] sm:gap-3 sm:px-3.5">
                  <span className="leading-snug">
                    Notion non connecté · aperçu vide
                  </span>
                  <button
                    type="button"
                    onClick={() => setView('settings')}
                    className="rounded-md bg-amber-400/20 px-2.5 py-1 font-medium text-amber-100 transition-colors hover:bg-amber-400/30 whitespace-nowrap"
                  >
                    Connecter
                  </button>
                </div>
              )}
              {connected && nodes.length === 0 && (
                <div className="absolute top-3 left-3 z-20 flex max-w-[calc(100%-13.5rem)] flex-wrap items-center gap-2 rounded-lg border border-slate-700/80 bg-[#0A0E16]/94 px-3 py-2 text-xs text-slate-300 sm:top-4 sm:left-4 sm:max-w-[calc(100%-17.5rem)] sm:gap-3 sm:px-3.5">
                  <span>Aucune page Notion partagée</span>
                  <button
                    type="button"
                    onClick={() => setView('settings')}
                    className="rounded-md bg-slate-700/70 px-2.5 py-1 font-medium text-slate-100 transition-colors hover:bg-slate-600 whitespace-nowrap"
                  >
                    Guide
                  </button>
                </div>
              )}
            </div>
          ) : !connected ? (
            <div className="flex h-full items-center justify-center ku-canvas-grid p-6">
              <div className="w-full max-w-xl space-y-5 rounded-xl border border-slate-800/90 bg-[#0E131D]/92 p-7 backdrop-blur-md">
                <div className="space-y-2">
                  <h1 className="text-xl font-semibold tracking-tight text-slate-100" style={{ textWrap: 'balance' }}>
                    Connectez votre espace Notion réel
                  </h1>
                  <p className="text-sm leading-relaxed text-slate-400">
                    Knowledge Universe n’affiche aucune donnée simulée. Notion reste l’unique source de vérité pour vos pages, bases de données et relations.
                  </p>
                </div>

                {status?.error && (
                  <div className="rounded-lg border border-amber-500/25 bg-amber-500/8 px-4 py-3 text-xs text-amber-200 space-y-1">
                    <p className="font-medium">{status.error.message}</p>
                    <p className="text-amber-100/75 leading-relaxed">{status.error.hint}</p>
                  </div>
                )}

                <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-slate-300">
                  <li>Créez une intégration interne sur <span className="font-mono-data text-slate-100">notion.so/profile/integrations</span>.</li>
                  <li>Ajoutez votre jeton secret dans le panneau <strong>Secrets</strong> sous le nom <span className="font-mono-data text-slate-100">NOTION_TOKEN</span>.</li>
                  <li>Partagez vos pages racines ou bases de données avec cette intégration depuis Notion.</li>
                </ol>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => loadWorkspace({ refresh: true })}
                    disabled={syncing}
                    className="inline-flex items-center gap-2 rounded-md bg-[#7AA2F7] px-4 py-2 text-xs font-medium text-[#080B11] transition-colors hover:bg-[#90B4FF] disabled:opacity-60"
                  >
                    {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    <span>Vérifier la connexion</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('settings')}
                    className="inline-flex items-center gap-2 rounded-md border border-slate-700 px-4 py-2 text-xs text-slate-200 transition-colors hover:bg-slate-800"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    <span>Voir les réglages et domaines</span>
                  </button>
                </div>
              </div>
            </div>
          ) : nodes.length === 0 ? (
            <div className="flex h-full items-center justify-center ku-canvas-grid p-6">
              <div className="max-w-md space-y-3 text-center">
                <Network className="mx-auto h-9 w-9 text-slate-600" />
                <h2 className="text-base font-semibold text-slate-100">Connexion active, aucune page partagée</h2>
                <p className="text-xs leading-relaxed text-slate-400">
                  Votre jeton Notion est valide, mais l’intégration n’a encore accès à aucune page ou base. Ouvrez vos pages dans Notion → menu ••• → Connexions → ajoutez votre intégration, puis relancez la synchronisation.
                </p>
                <button
                  type="button"
                  onClick={() => loadWorkspace({ refresh: true })}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#7AA2F7] px-4 py-2 text-xs font-medium text-[#080B11] hover:bg-[#90B4FF]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Synchroniser à nouveau</span>
                </button>
              </div>
            </div>
          ) : view === 'explorer' ? (
            <ExplorerView
              nodes={nodes}
              edges={edges}
              domains={domains}
              selectedDomainIds={selectedDomainIds}
              searchQuery={searchQuery}
              selectedNodeId={selectedNodeId}
              onSelectNode={setSelectedNodeId}
              onFocusInGraph={handleFocusInGraph}
            />
          ) : (
            <DatabasesView
              databases={databases}
              onSelectNode={setSelectedNodeId}
              onNewPageInDatabase={(dbId) => openCreateModal(dbId)}
            />
          )}
        </main>

        {/* Right Details & Editor Drawer (overlay <1280px, permanent column >=1280px) */}
        {selectedNode && connected && (
          <>
            <div
              className="fixed inset-x-0 top-14 bottom-0 z-30 bg-black/45 xl:hidden"
              onClick={() => setSelectedNodeId(null)}
              aria-hidden="true"
            />
            <div className="fixed inset-y-14 right-0 z-40 flex w-full max-w-[400px] shadow-2xl sm:max-w-[420px] xl:static xl:z-auto xl:w-auto xl:max-w-none xl:shadow-none">
              <PageInspector
                node={selectedNode}
                allNodes={nodes}
                edges={edges}
                domains={domains}
                onClose={() => setSelectedNodeId(null)}
                onSelectNode={(id) => setSelectedNodeId(id)}
                onWorkspaceChanged={() => loadWorkspace({ refresh: true })}
              />
            </div>
          </>
        )}
      </div>

      {/* Create Page Modal */}
      <CreatePageModal
        open={createModalOpen}
        databases={databases}
        pages={nodes.filter((n) => n.kind === 'page')}
        initialParentId={createParentId}
        onClose={() => setCreateModalOpen(false)}
        onCreated={async (createdId) => {
          await loadWorkspace({ refresh: true });
          setSelectedNodeId(createdId);
        }}
      />
      
      {/* Real-time synchronization toast notification (new/updated Notion items only) */}
      {syncToast && syncToast.visible && (
        <div
          role="status"
          aria-live="polite"
          className={`ku-panel-in fixed top-16 left-1/2 z-40 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-lg border px-3.5 py-2 text-xs shadow-xl ${
            syncToast.kind === 'none'
              ? 'border-slate-700/80 bg-[#0A0E16]/96 text-slate-300'
              : 'border-emerald-500/35 bg-[#0A0E16]/96 text-emerald-200'
          }`}
        >
          <Check
            className={`h-3.5 w-3.5 shrink-0 ${
              syncToast.kind === 'none' ? 'text-slate-400' : 'text-emerald-400'
            }`}
          />
          <span className="truncate font-medium">{syncToast.message}</span>
          {syncToast.focusNodeId && (
            <button
              type="button"
              onClick={() => {
                if (syncToast.focusNodeId) {
                  handleFocusInGraph(syncToast.focusNodeId);
                }
                setSyncToast(null);
              }}
              className="ml-1 shrink-0 rounded bg-emerald-400/15 px-2 py-0.5 text-[11px] font-medium text-emerald-200 transition-colors hover:bg-emerald-400/25 whitespace-nowrap"
            >
              Voir
            </button>
          )}
          <button
            type="button"
            onClick={() => setSyncToast(null)}
            aria-label="Fermer la notification de synchronisation"
            className="ml-1 shrink-0 text-slate-400 transition-colors hover:text-slate-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authNotice] = useState<string | null>(() => {
    const result = new URLSearchParams(window.location.search).get('auth');
    if (result === 'denied') return 'Ce compte Google n’est pas autorisé à accéder à cet espace.';
    if (result === 'error') return 'La connexion Google a échoué. Veuillez réessayer.';
    return null;
  });
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshAuthSession = useCallback(async () => {
    setAuthLoading(true);
    try {
      const response = await fetch('/api/auth/session', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error('Session status unavailable');
      const data = (await response.json()) as AuthState;
      if (typeof data.configured !== 'boolean' || typeof data.authenticated !== 'boolean') {
        throw new Error('Invalid session response');
      }
      setAuthState(data);
      setCsrfToken(typeof data.csrfToken === 'string' ? data.csrfToken : null);
      setAuthError(null);
    } catch {
      setAuthError('Impossible de vérifier la session. Vérifiez votre connexion puis réessayez.');
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('auth')) {
      params.delete('auth');
      const search = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`);
    }
    void refreshAuthSession();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshAuthSession();
    }, 60_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshAuthSession();
    };
    const onUnauthorized = () => {
      setCsrfToken(null);
      setAuthState((current) => current ? { ...current, authenticated: false, csrfToken: undefined } : {
        configured: true,
        authenticated: false,
      });
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('ku:unauthorized', onUnauthorized);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('ku:unauthorized', onUnauthorized);
    };
  }, [refreshAuthSession]);

  const handleLogout = useCallback(async () => {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': authState?.csrfToken || '' },
    });
    if (!response.ok) throw new Error('Logout failed');
    setCsrfToken(null);
    setAuthState((current) => current ? { ...current, authenticated: false, csrfToken: undefined } : null);
  }, [authState?.csrfToken]);

  if (authLoading && authState === null) {
    return (
      <div className="flex h-[100dvh] w-full items-center justify-center bg-[#080B11]">
        <Loader2 className="h-5 w-5 animate-spin text-[#7AA2F7]" aria-label="Vérification de la session" />
      </div>
    );
  }

  if (!authState?.authenticated || !authState.email) {
    return (
      <div className="h-[100dvh] w-full bg-[#080B11]">
        <LoginScreen
          configured={authState?.configured ?? true}
          loading={authLoading}
          error={authError || authNotice}
          onRetry={() => void refreshAuthSession()}
        />
      </div>
    );
  }

  return <WorkspaceApp email={authState.email} onLogout={handleLogout} />;
}
