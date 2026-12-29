import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CheckSquare,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  Save,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DomainConfig,
  NotionBlockItem,
  NotionPropertySummary,
  PageDetailResponse,
  UniverseEdge,
  UniverseNode,
} from '../types/universe.ts';
import {
  appendNotionBlock,
  archiveNotionPage,
  ClientApiError,
  deleteNotionBlock,
  fetchDatabaseDetail,
  fetchPageDetail,
  updateNotionBlock,
  updateNotionPage,
} from '../lib/notionApi.ts';
import { formatRelativeDate, resolveNodeDomain } from '../lib/domains.ts';

interface PageInspectorProps {
  node: UniverseNode;
  allNodes: UniverseNode[];
  edges: UniverseEdge[];
  domains: DomainConfig[];
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onWorkspaceChanged: () => void;
}

const BLOCK_TYPE_OPTIONS = [
  { value: 'paragraph', label: 'Paragraphe' },
  { value: 'heading_1', label: 'Titre 1' },
  { value: 'heading_2', label: 'Titre 2' },
  { value: 'heading_3', label: 'Titre 3' },
  { value: 'bulleted_list_item', label: 'Liste à puces' },
  { value: 'numbered_list_item', label: 'Liste numérotée' },
  { value: 'to_do', label: 'Tâche à cocher' },
  { value: 'quote', label: 'Citation' },
  { value: 'callout', label: 'Encadré' },
  { value: 'code', label: 'Code' },
];

export function PageInspector({
  node,
  allNodes,
  edges,
  domains,
  onClose,
  onSelectNode,
  onWorkspaceChanged,
}: PageInspectorProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const [detail, setDetail] = useState<PageDetailResponse | null>(null);
  const [dbRows, setDbRows] = useState<UniverseNode[]>([]);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [savingTitle, setSavingTitle] = useState(false);
  const [titleSavedIndicator, setTitleSavedIndicator] = useState(false);
  const titleAutoSaveTimerRef = useRef<number | null>(null);
  const activeNodeIdRef = useRef(node.id);
  const [editingPropName, setEditingPropName] = useState<string | null>(null);
  const [propDraft, setPropDraft] = useState<string>('');
  const [propDateEndDraft, setPropDateEndDraft] = useState<string>('');
  const [savingProp, setSavingProp] = useState(false);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [blockDraft, setBlockDraft] = useState('');
  const [confirmDeleteBlockId, setConfirmDeleteBlockId] = useState<string | null>(null);
  const [newBlockType, setNewBlockType] = useState('paragraph');
  const [newBlockText, setNewBlockText] = useState('');
  const [addingBlock, setAddingBlock] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  const activeNode = detail?.node || node;
  const domain = resolveNodeDomain(activeNode, domains);

  useEffect(() => {
    activeNodeIdRef.current = node.id;
    if (titleAutoSaveTimerRef.current !== null) {
      window.clearTimeout(titleAutoSaveTimerRef.current);
      titleAutoSaveTimerRef.current = null;
    }
    setTitleDraft(node.title);
    setTitleSavedIndicator(false);
    setError(null);
    setFeedback(null);
    setEditingPropName(null);
    setEditingBlockId(null);
    setConfirmDeleteBlockId(null);
    setConfirmArchiveOpen(false);
    setDetail(null);
    setDbRows([]);

    let cancelled = false;
    setLoading(true);

    if (node.kind === 'database') {
      fetchDatabaseDetail(node.id)
        .then((res) => {
          if (!cancelled) setDbRows(res.rows);
        })
        .catch((err) => {
          if (!cancelled) {
            setError({
              message: err instanceof Error ? err.message : 'Impossible de charger la base Notion.',
              hint: err instanceof ClientApiError ? err.hint : undefined,
            });
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      fetchPageDetail(node.id)
        .then((res) => {
          if (!cancelled) {
            setDetail(res);
            setTitleDraft(res.node.title);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setError({
              message: err instanceof Error ? err.message : 'Impossible de charger la page Notion.',
              hint: err instanceof ClientApiError ? err.hint : undefined,
            });
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [node.id, node.kind, node.title]);

  const showToast = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const handleSaveTitle = useCallback(
    async (explicitTitle?: string) => {
      if (titleAutoSaveTimerRef.current !== null) {
        window.clearTimeout(titleAutoSaveTimerRef.current);
        titleAutoSaveTimerRef.current = null;
      }
      const targetId = node.id;
      const clean = (explicitTitle ?? titleDraft).trim();
      if (!clean || clean === activeNode.title || node.kind === 'database') return;
      setSavingTitle(true);
      setTitleSavedIndicator(false);
      setError(null);
      try {
        const updated = await updateNotionPage(targetId, { title: clean });
        if (activeNodeIdRef.current !== targetId) return;
        setDetail(updated);
        setTitleDraft(updated.node.title);
        setTitleSavedIndicator(true);
        window.setTimeout(() => setTitleSavedIndicator(false), 2400);
        onWorkspaceChanged();
        showToast('Titre enregistré dans Notion.');
      } catch (err) {
        if (activeNodeIdRef.current !== targetId) return;
        setError({
          message: err instanceof Error ? err.message : 'Échec de la mise à jour du titre.',
          hint: err instanceof ClientApiError ? err.hint : undefined,
        });
      } finally {
        if (activeNodeIdRef.current === targetId) {
          setSavingTitle(false);
        }
      }
    },
    [activeNode.title, node.id, node.kind, onWorkspaceChanged, showToast, titleDraft]
  );

  // Debounced auto-save for Notion page title edits
  useEffect(() => {
    if (node.kind !== 'page' || loading || savingTitle) return;
    const clean = titleDraft.trim();
    if (!clean || clean === activeNode.title) return;

    titleAutoSaveTimerRef.current = window.setTimeout(() => {
      titleAutoSaveTimerRef.current = null;
      void handleSaveTitle(clean);
    }, 900);

    return () => {
      if (titleAutoSaveTimerRef.current !== null) {
        window.clearTimeout(titleAutoSaveTimerRef.current);
        titleAutoSaveTimerRef.current = null;
      }
    };
  }, [activeNode.title, handleSaveTitle, loading, node.kind, savingTitle, titleDraft]);

  const startEditProp = (prop: NotionPropertySummary) => {
    setEditingPropName(prop.name);
    setPropDateEndDraft('');
    if (prop.type === 'multi_select' && Array.isArray(prop.raw)) {
      setPropDraft((prop.raw as string[]).join(', '));
    } else if (prop.type === 'date' && prop.raw && typeof prop.raw === 'object') {
      const dateObj = prop.raw as { start?: string; end?: string | null };
      setPropDraft(String(dateObj.start || ''));
      setPropDateEndDraft(dateObj.end ? String(dateObj.end) : '');
    } else if (prop.type === 'number' && typeof prop.raw === 'number') {
      setPropDraft(String(prop.raw));
    } else {
      setPropDraft(prop.value);
    }
  };

  const handleSaveProperty = async (prop: NotionPropertySummary, overrideValue?: unknown) => {
    setSavingProp(true);
    setError(null);
    try {
      let valueToSend: unknown = overrideValue !== undefined ? overrideValue : propDraft;
      if (overrideValue === undefined && prop.type === 'date') {
        const start = propDraft.trim();
        const end = propDateEndDraft.trim();
        valueToSend = start ? { start, end: end || null } : null;
      }
      const updated = await updateNotionPage(node.id, {
        propertyUpdates: [{ name: prop.name, type: prop.type, value: valueToSend }],
      });
      setDetail(updated);
      setEditingPropName(null);
      setPropDateEndDraft('');
      onWorkspaceChanged();
      showToast(`Propriété « ${prop.name} » synchronisée.`);
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : 'Échec de la mise à jour de la propriété.',
        hint: err instanceof ClientApiError ? err.hint : undefined,
      });
    } finally {
      setSavingProp(false);
    }
  };

  const handleAddBlock = async () => {
    const text = newBlockText.trim();
    if (!text) return;
    setAddingBlock(true);
    setError(null);
    try {
      const updated = await appendNotionBlock(node.id, { type: newBlockType, text });
      setDetail(updated);
      setNewBlockText('');
      onWorkspaceChanged();
      showToast('Bloc ajouté dans Notion.');
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : 'Impossible d’ajouter ce bloc.',
        hint: err instanceof ClientApiError ? err.hint : undefined,
      });
    } finally {
      setAddingBlock(false);
    }
  };

  const handleSaveBlock = async (block: NotionBlockItem, overrideChecked?: boolean) => {
    setError(null);
    try {
      const text = overrideChecked !== undefined ? block.text : blockDraft;
      const checked = overrideChecked !== undefined ? overrideChecked : block.checked;
      const res = await updateNotionBlock(block.id, {
        type: block.type,
        text,
        checked,
        language: block.language,
      });
      setDetail((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          blocks: prev.blocks.map((b) =>
            b.id === block.id ? (res.block ?? { ...b, text, checked }) : b
          ),
        };
      });
      setEditingBlockId(null);
      onWorkspaceChanged();
      showToast(res.verified ? 'Bloc mis à jour et vérifié dans Notion.' : 'Bloc mis à jour dans Notion.');
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : 'Échec de la modification du bloc.',
        hint: err instanceof ClientApiError ? err.hint : undefined,
      });
    }
  };

  const handleDeleteBlock = async (blockId: string) => {
    setError(null);
    try {
      await deleteNotionBlock(blockId);
      setConfirmDeleteBlockId(null);
      setDetail((prev) =>
        prev ? { ...prev, blocks: prev.blocks.filter((b) => b.id !== blockId) } : prev
      );
      onWorkspaceChanged();
      showToast('Bloc supprimé dans Notion.');
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : 'Impossible de supprimer ce bloc.',
        hint: err instanceof ClientApiError ? err.hint : undefined,
      });
    }
  };

  const handleConfirmArchive = async () => {
    setArchiving(true);
    setError(null);
    try {
      await archiveNotionPage(node.id);
      setConfirmArchiveOpen(false);
      onWorkspaceChanged();
      onClose();
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : 'Impossible d’archiver la page.',
        hint: err instanceof ClientApiError ? err.hint : undefined,
      });
      setArchiving(false);
    }
  };

  // Partition connections clearly: explicit Notion vs computed
  const connectedEdges = edges.filter((e) => e.source === node.id || e.target === node.id);
  const explicitLinks = connectedEdges
    .filter((e) => e.category === 'explicit')
    .map((e) => {
      const otherId = e.source === node.id ? e.target : e.source;
      return { edge: e, target: nodeById.get(otherId) };
    })
    .filter((item): item is { edge: UniverseEdge; target: UniverseNode } => Boolean(item.target));

  const computedLinks = connectedEdges
    .filter((e) => e.category === 'computed')
    .map((e) => {
      const otherId = e.source === node.id ? e.target : e.source;
      return { edge: e, target: nodeById.get(otherId) };
    })
    .filter((item): item is { edge: UniverseEdge; target: UniverseNode } => Boolean(item.target));

  const editableProps = Object.values(activeNode.properties).filter(
    (p) => p.type !== 'title' && p.type !== 'created_time' && p.type !== 'last_edited_time'
  );

  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-800/80 bg-[#0E131D] xl:w-[420px] shrink-0">
      {/* Top inspector header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2 text-xs text-slate-400">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: domain.color }} />
          <span className="truncate">{domain.label}</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="whitespace-nowrap">{node.kind === 'database' ? 'Base Notion' : 'Page Notion'}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {activeNode.url && (
            <a
              href={activeNode.url}
              target="_blank"
              rel="noopener noreferrer"
              title="Ouvrir dans Notion"
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le panneau"
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
        {/* Title & meta */}
        <div className="space-y-2.5">
          {node.kind === 'page' ? (
            <div className="flex items-start gap-2">
              {activeNode.icon && <span className="pt-0.5 text-xl leading-none">{activeNode.icon}</span>}
              <div className="flex-1 min-w-0">
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveTitle();
                    }
                  }}
                  aria-label="Titre de la page Notion"
                  className="w-full rounded-md bg-transparent text-lg font-semibold tracking-tight text-slate-100 outline-none focus:bg-slate-900/70 focus:px-2 focus:py-1 focus:ring-1 focus:ring-[#7AA2F7]"
                />
                {titleDraft.trim() !== activeNode.title && titleDraft.trim() ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={savingTitle}
                      onClick={() => void handleSaveTitle()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#7AA2F7] px-3 py-1.5 text-xs font-medium text-[#080B11] transition-colors hover:bg-[#90B4FF] disabled:opacity-60"
                    >
                      {savingTitle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      <span>Enregistrer maintenant</span>
                    </button>
                    <span className="text-[11px] text-slate-400">
                      {savingTitle ? 'Enregistrement dans Notion…' : 'Enregistrement auto dans Notion…'}
                    </span>
                  </div>
                ) : titleSavedIndicator ? (
                  <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-emerald-400">
                    <Check className="h-3 w-3" />
                    <span>Enregistré dans Notion</span>
                  </p>
                ) : null}
              </div>
            </div>
          ) : (
            <h2 className="text-lg font-semibold tracking-tight text-slate-100">
              {activeNode.icon ? `${activeNode.icon} ` : ''}
              {activeNode.title}
            </h2>
          )}

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
            <span className="font-mono-data">Modifié {formatRelativeDate(activeNode.lastEditedTime)}</span>
            {activeNode.parentId && nodeById.has(activeNode.parentId) && (
              <>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => onSelectNode(activeNode.parentId!)}
                  className="text-[#7AA2F7] hover:underline truncate max-w-[200px]"
                >
                  Parent : {nodeById.get(activeNode.parentId)!.title}
                </button>
              </>
            )}
          </div>
        </div>

        {feedback && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {feedback}
          </div>
        )}

        {error && (
          <div className="rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2.5 text-xs text-red-200 space-y-1">
            <p className="font-medium">{error.message}</p>
            {error.hint && <p className="text-red-300/80">{error.hint}</p>}
          </div>
        )}

        {loading ? (
          <div className="space-y-3 py-4">
            <div className="h-4 w-3/4 animate-pulse rounded bg-slate-800/70" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-slate-800/70" />
            <div className="h-20 w-full animate-pulse rounded bg-slate-800/50" />
          </div>
        ) : node.kind === 'database' ? (
          <div className="space-y-4">
            <div className="border-t border-slate-800/80 pt-4">
              <h3 className="mb-2.5 text-xs font-medium text-slate-300">
                Entrées de la base ({dbRows.length})
              </h3>
              {dbRows.length === 0 ? (
                <p className="text-xs text-slate-500">Aucune entrée accessible dans cette base Notion.</p>
              ) : (
                <ul className="divide-y divide-slate-800/60">
                  {dbRows.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => onSelectNode(row.id)}
                        className="flex w-full items-center justify-between gap-2 py-2.5 text-left text-xs text-slate-200 transition-colors hover:text-[#7AA2F7]"
                      >
                        <span className="truncate">{row.icon ? `${row.icon} ` : ''}{row.title}</span>
                        <span className="font-mono-data text-[11px] text-slate-500 shrink-0">
                          {formatRelativeDate(row.lastEditedTime)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Notion properties */}
            {editableProps.length > 0 && (
              <section className="border-t border-slate-800/80 pt-4 space-y-2.5">
                <h3 className="text-xs font-medium text-slate-300">Propriétés Notion</h3>
                <dl className="divide-y divide-slate-800/50">
                  {editableProps.map((prop) => {
                    const isEditing = editingPropName === prop.name;
                    return (
                      <div key={prop.name} className="flex items-start justify-between gap-3 py-2 text-xs">
                        <dt className="w-[120px] shrink-0 text-slate-400 truncate" title={prop.name}>
                          {prop.name}
                        </dt>
                        <dd className="flex-1 min-w-0">
                          {prop.type === 'checkbox' ? (
                            <button
                              type="button"
                              disabled={savingProp}
                              onClick={() => handleSaveProperty(prop, !Boolean(prop.raw))}
                              className="inline-flex items-center gap-1.5 text-slate-200 hover:text-white"
                            >
                              {Boolean(prop.raw) ? (
                                <CheckSquare className="h-3.5 w-3.5 text-[#7AA2F7]" />
                              ) : (
                                <Square className="h-3.5 w-3.5 text-slate-500" />
                              )}
                              <span>{Boolean(prop.raw) ? 'Oui' : 'Non'}</span>
                            </button>
                          ) : prop.type === 'relation' && prop.relationIds && prop.relationIds.length > 0 ? (
                            <div className="flex flex-col gap-1">
                              {prop.relationIds.map((rid) => {
                                const target = nodeById.get(rid);
                                return (
                                  <button
                                    key={rid}
                                    type="button"
                                    onClick={() => target && onSelectNode(target.id)}
                                    disabled={!target}
                                    className="truncate text-left text-[#7AA2F7] hover:underline disabled:text-slate-500 disabled:no-underline"
                                  >
                                    {target ? target.title : `Page externe (${rid.slice(0, 8)}…)`}
                                  </button>
                                );
                              })}
                            </div>
                          ) : isEditing ? (
                            <div className="flex flex-col gap-1.5">
                              {(prop.type === 'select' || prop.type === 'status') && prop.options && prop.options.length > 0 ? (
                                <select
                                  value={propDraft}
                                  onChange={(e) => setPropDraft(e.target.value)}
                                  className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none focus:border-[#7AA2F7]"
                                >
                                  <option value="">(Vide)</option>
                                  {prop.options.map((o) => (
                                    <option key={o.name} value={o.name}>
                                      {o.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <div className="space-y-1.5">
                                  <input
                                    type={prop.type === 'number' ? 'number' : prop.type === 'date' ? 'date' : 'text'}
                                    value={propDraft}
                                    onChange={(e) => setPropDraft(e.target.value)}
                                    placeholder={prop.type === 'multi_select' ? 'Séparez par des virgules' : ''}
                                    className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none focus:border-[#7AA2F7]"
                                  />
                                  {prop.type === 'date' && (
                                    <div className="flex items-center gap-1.5">
                                      <span className="shrink-0 text-[10px] text-slate-500">Fin</span>
                                      <input
                                        type="date"
                                        value={propDateEndDraft}
                                        onChange={(e) => setPropDateEndDraft(e.target.value)}
                                        aria-label="Date de fin (optionnelle)"
                                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none focus:border-[#7AA2F7]"
                                      />
                                    </div>
                                  )}
                                </div>
                              )}
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingProp}
                                  onClick={() => handleSaveProperty(prop)}
                                  className="rounded bg-[#7AA2F7] px-2.5 py-1 text-[11px] font-medium text-[#080B11] hover:bg-[#90B4FF] disabled:opacity-60"
                                >
                                  Valider
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingPropName(null)}
                                  className="rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                                >
                                  Annuler
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={!prop.editable}
                              onClick={() => prop.editable && startEditProp(prop)}
                              className={`w-full text-left truncate ${
                                prop.editable ? 'text-slate-200 hover:text-[#7AA2F7]' : 'text-slate-500 cursor-default'
                              }`}
                              title={prop.editable ? 'Cliquer pour modifier' : 'Propriété en lecture seule'}
                            >
                              {prop.value || (prop.editable ? 'Ajouter…' : '—')}
                            </button>
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Organisation : l’API officielle Notion ne permet pas de déplacer une page vers un autre parent existant ; utilisez les propriétés de domaine ou de relation ci-dessus.
                </p>
              </section>
            )}

            {/* Explicit Relations */}
            <section className="border-t border-slate-800/80 pt-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <h3 className="font-medium text-slate-200">Relations explicites Notion</h3>
                <span className="font-mono-data text-[11px] text-slate-400">{explicitLinks.length}</span>
              </div>
              {explicitLinks.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Aucune relation Notion explicite détectée pour cette page.
                </p>
              ) : (
                <ul className="space-y-1">
                  {explicitLinks.map(({ edge, target }) => (
                    <li key={edge.id}>
                      <button
                        type="button"
                        onClick={() => onSelectNode(target.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-slate-800/60"
                      >
                        <span className="flex min-w-0 items-center gap-2 text-slate-200">
                          <Link2 className="h-3.5 w-3.5 shrink-0 text-[#82AAFF]" />
                          <span className="truncate">{target.title}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-500">{edge.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Computed groupings */}
            {computedLinks.length > 0 && (
              <section className="border-t border-slate-800/80 pt-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <h3 className="font-medium text-slate-300">Regroupements calculés</h3>
                  <span className="font-mono-data text-[11px] text-slate-500">{computedLinks.length}</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Liens déduits de tags ou domaines communs (non enregistrés comme relations dans Notion).
                </p>
                <ul className="space-y-1">
                  {computedLinks.slice(0, 8).map(({ edge, target }) => (
                    <li key={edge.id}>
                      <button
                        type="button"
                        onClick={() => onSelectNode(target.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs text-slate-300 transition-colors hover:bg-slate-800/50 hover:text-slate-100"
                      >
                        <span className="truncate">{target.title}</span>
                        <span className="shrink-0 text-[11px] text-slate-500">{edge.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Blocks content reader & editor */}
            <section className="border-t border-slate-800/80 pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-medium text-slate-200">Contenu de la page</h3>
                <span className="font-mono-data text-[11px] text-slate-500">
                  {detail?.blocks.length || 0} bloc{(detail?.blocks.length || 0) > 1 ? 's' : ''}
                </span>
              </div>

              {detail?.blocksTruncated && (
                <p className="text-[11px] text-amber-300/90">
                  Affichage limité aux 200 premiers blocs pour préserver les quotas de l’API Notion.
                </p>
              )}

              <div className="space-y-2">
                {detail?.blocks.length === 0 ? (
                  <p className="text-xs text-slate-500">Cette page ne contient pas encore de blocs.</p>
                ) : (
                  detail?.blocks.map((blk) => (
                    <BlockRow
                      key={blk.id}
                      block={blk}
                      isEditing={editingBlockId === blk.id}
                      confirmingDelete={confirmDeleteBlockId === blk.id}
                      draft={blockDraft}
                      onStartEdit={() => {
                        setConfirmDeleteBlockId(null);
                        setEditingBlockId(blk.id);
                        setBlockDraft(blk.text);
                      }}
                      onDraftChange={setBlockDraft}
                      onCancelEdit={() => setEditingBlockId(null)}
                      onSaveEdit={() => handleSaveBlock(blk)}
                      onToggleTodo={() => handleSaveBlock(blk, !blk.checked)}
                      onRequestDelete={() => setConfirmDeleteBlockId(blk.id)}
                      onCancelDelete={() => setConfirmDeleteBlockId(null)}
                      onConfirmDelete={() => handleDeleteBlock(blk.id)}
                      onSelectLinkedPage={onSelectNode}
                    />
                  ))
                )}
              </div>

              {/* Add new block form */}
              <div className="rounded-lg border border-slate-800 bg-[#080B11]/70 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <select
                    value={newBlockType}
                    onChange={(e) => setNewBlockType(e.target.value)}
                    aria-label="Type de bloc"
                    className="rounded border border-slate-700/80 bg-[#0E131D] px-2 py-1 text-xs text-slate-200 outline-none focus:border-[#7AA2F7]"
                  >
                    {BLOCK_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  rows={2}
                  value={newBlockText}
                  onChange={(e) => setNewBlockText(e.target.value)}
                  placeholder="Écrire un bloc à ajouter dans Notion…"
                  className="w-full resize-none rounded-md border border-slate-800 bg-[#0E131D] px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#7AA2F7]"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={addingBlock || !newBlockText.trim()}
                    onClick={handleAddBlock}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#7AA2F7] px-3 py-1.5 text-xs font-medium text-[#080B11] transition-colors hover:bg-[#90B4FF] disabled:opacity-45"
                  >
                    {addingBlock ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    <span>Ajouter à Notion</span>
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
      </div>

      {/* Footer destructive action */}
      {node.kind === 'page' && (
        <div className="border-t border-slate-800/80 px-4 py-3">
          {confirmArchiveOpen ? (
            <div className="space-y-2.5">
              <p className="text-xs text-red-200">
                Archiver réellement « {activeNode.title} » dans Notion ?
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={archiving}
                  onClick={handleConfirmArchive}
                  className="inline-flex items-center gap-1.5 rounded-md bg-red-500/90 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-500 disabled:opacity-60"
                >
                  {archiving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Confirmer l’archivage</span>
                </button>
                <button
                  type="button"
                  disabled={archiving}
                  onClick={() => setConfirmArchiveOpen(false)}
                  className="rounded-md px-3 py-1.5 text-xs text-slate-300 transition-colors hover:bg-slate-800"
                >
                  Annuler
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmArchiveOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-slate-400 transition-colors hover:bg-red-500/10 hover:text-red-300"
            >
              <Archive className="h-3.5 w-3.5" />
              <span>Archiver dans Notion</span>
            </button>
          )}
        </div>
      )}
    </aside>
  );
}

interface BlockRowProps {
  block: NotionBlockItem;
  isEditing: boolean;
  confirmingDelete: boolean;
  draft: string;
  onStartEdit: () => void;
  onDraftChange: (v: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onToggleTodo: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  onSelectLinkedPage: (pageId: string) => void;
}

function BlockRow({
  block,
  isEditing,
  confirmingDelete,
  draft,
  onStartEdit,
  onDraftChange,
  onCancelEdit,
  onSaveEdit,
  onToggleTodo,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onSelectLinkedPage,
}: BlockRowProps) {
  if (block.type === 'divider') {
    return <hr className="my-2 border-slate-800" />;
  }

  if (block.type === 'link_to_page' && block.linkedPageId) {
    return (
      <button
        type="button"
        onClick={() => onSelectLinkedPage(block.linkedPageId!)}
        className="flex w-full items-center gap-2 rounded-md border border-slate-800 px-2.5 py-2 text-left text-xs text-[#7AA2F7] hover:bg-slate-800/50"
      >
        <Link2 className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">Page liée ({block.linkedPageId.slice(0, 8)}…)</span>
      </button>
    );
  }

  if (block.type === 'image' && block.url) {
    return (
      <figure className="space-y-1">
        <img
          src={block.url}
          alt={block.caption || 'Image Notion'}
          referrerPolicy="no-referrer"
          className="max-h-56 w-full rounded-md border border-slate-800 object-cover"
        />
        {block.caption && <figcaption className="text-[11px] text-slate-500">{block.caption}</figcaption>}
      </figure>
    );
  }

  if (isEditing) {
    return (
      <div className="space-y-1.5 rounded-md border border-[#7AA2F7]/50 bg-[#080B11] p-2">
        <textarea
          rows={3}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          className="w-full resize-none bg-transparent text-xs leading-relaxed text-slate-100 outline-none"
        />
        <div className="flex items-center gap-1.5 justify-end">
          <button
            type="button"
            onClick={onCancelEdit}
            className="rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={onSaveEdit}
            className="inline-flex items-center gap-1 rounded bg-[#7AA2F7] px-2.5 py-1 text-[11px] font-medium text-[#080B11] hover:bg-[#90B4FF]"
          >
            <Check className="h-3 w-3" />
            <span>Enregistrer</span>
          </button>
        </div>
      </div>
    );
  }

  const textClasses =
    block.type === 'heading_1'
      ? 'text-base font-semibold text-slate-100 pt-1'
      : block.type === 'heading_2'
        ? 'text-sm font-semibold text-slate-100 pt-1'
        : block.type === 'heading_3'
          ? 'text-xs font-semibold text-slate-200 pt-0.5'
          : block.type === 'code'
            ? 'font-mono-data text-[11px] text-slate-200 bg-[#080B11] rounded px-2.5 py-2 whitespace-pre-wrap'
            : block.type === 'quote'
              ? 'text-xs italic text-slate-300 pl-3 border-l border-slate-600'
              : 'text-xs leading-relaxed text-slate-300';

  return (
    <div className="group flex items-start gap-2 rounded-md px-1.5 py-1 transition-colors hover:bg-slate-800/35">
      {block.type === 'to_do' && (
        <button
          type="button"
          onClick={onToggleTodo}
          aria-label="Basculer la tâche"
          className="mt-0.5 shrink-0 text-slate-400 hover:text-[#7AA2F7]"
        >
          {block.checked ? <CheckSquare className="h-3.5 w-3.5 text-[#7AA2F7]" /> : <Square className="h-3.5 w-3.5" />}
        </button>
      )}
      {block.type === 'bulleted_list_item' && (
        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-500" aria-hidden="true" />
      )}
      <div
        onClick={() => block.editable && onStartEdit()}
        className={`flex-1 min-w-0 break-words ${textClasses} ${block.editable ? 'cursor-text' : ''} ${block.type === 'to_do' && block.checked ? 'line-through text-slate-500' : ''}`}
      >
        {block.richText.length > 0 ? (
          block.richText.map((span, i) => {
            if (span.mentionPageId) {
              return (
                <button
                  key={i}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectLinkedPage(span.mentionPageId!);
                  }}
                  className="text-[#7AA2F7] hover:underline"
                >
                  {span.plainText}
                </button>
              );
            }
            if (span.href) {
              return (
                <a
                  key={i}
                  href={span.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-[#7AA2F7] underline decoration-[#7AA2F7]/40 hover:decoration-[#7AA2F7]"
                >
                  {span.plainText}
                </a>
              );
            }
            return (
              <span
                key={i}
                className={`${span.bold ? 'font-semibold text-slate-100' : ''} ${span.italic ? 'italic' : ''} ${span.code ? 'font-mono-data rounded bg-slate-800 px-1 py-0.5 text-[11px]' : ''}`}
              >
                {span.plainText}
              </span>
            );
          })
        ) : block.text ? (
          block.text
        ) : block.type === 'bookmark' && block.url ? (
          <a href={block.url} target="_blank" rel="noopener noreferrer" className="text-[#7AA2F7] hover:underline">
            {block.url}
          </a>
        ) : (
          <span className="text-slate-600">{block.type === 'unsupported' ? 'Bloc non pris en charge par l’API' : 'Bloc vide'}</span>
        )}
      </div>
      {block.editable && (
        confirmingDelete ? (
          <div className="mt-0.5 flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onConfirmDelete}
              className="rounded bg-red-500/85 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-red-500"
            >
              Suppr.
            </button>
            <button
              type="button"
              onClick={onCancelDelete}
              className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800"
            >
              Non
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onRequestDelete}
            title="Supprimer ce bloc"
            aria-label="Supprimer ce bloc"
            className="mt-0.5 hidden h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-red-500/15 hover:text-red-300 group-hover:flex"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )
      )}
    </div>
  );
}
