import { useEffect, useState } from 'react';
import { Database, ExternalLink, Loader2, Plus } from 'lucide-react';
import type { UniverseDatabase, UniverseNode } from '../types/universe.ts';
import { ClientApiError, fetchDatabaseDetail } from '../lib/notionApi.ts';
import { formatRelativeDate } from '../lib/domains.ts';

interface DatabasesViewProps {
  databases: UniverseDatabase[];
  onSelectNode: (nodeId: string) => void;
  onNewPageInDatabase: (databaseId: string) => void;
}

export function DatabasesView({
  databases,
  onSelectNode,
  onNewPageInDatabase,
}: DatabasesViewProps) {
  const [selectedDbId, setSelectedDbId] = useState<string | null>(databases[0]?.id || null);
  const [rows, setRows] = useState<UniverseNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedDbId && databases[0]) {
      setSelectedDbId(databases[0].id);
    }
  }, [databases, selectedDbId]);

  const activeDb = databases.find((d) => d.id === selectedDbId) || null;

  useEffect(() => {
    if (!activeDb) {
      setRows([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchDatabaseDetail(activeDb.id)
      .then((res) => {
        if (!cancelled) setRows(res.rows);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ClientApiError
              ? `${err.message}${err.hint ? ` ${err.hint}` : ''}`
              : 'Impossible de charger les entrées de cette base.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDb?.id]);

  if (databases.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <div className="max-w-md space-y-2">
          <Database className="mx-auto h-8 w-8 text-slate-600" />
          <h2 className="text-base font-semibold text-slate-200">Aucune base de données partagée</h2>
          <p className="text-xs leading-relaxed text-slate-400">
            Partagez une base Notion avec votre intégration interne (menu ••• → Connexions) puis synchronisez pour inspecter ses propriétés et entrées.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#080B11] lg:flex-row">
      {/* Database selector (horizontal strip <1024px, permanent column >=1024px) */}
      <div className="flex w-full shrink-0 flex-nowrap items-center gap-1 overflow-x-auto border-b border-slate-800/80 bg-[#0E131D]/60 p-2.5 ku-scrollbar-none lg:block lg:w-[260px] lg:space-y-1 lg:overflow-x-visible lg:overflow-y-auto lg:border-r lg:border-b-0 lg:p-3">
        <div className="hidden px-2 pb-2 text-xs font-medium text-slate-400 lg:block">
          Bases accessibles ({databases.length})
        </div>
        {databases.map((db) => {
          const isActive = db.id === activeDb?.id;
          return (
            <button
              key={db.id}
              type="button"
              onClick={() => setSelectedDbId(db.id)}
              className={`flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors whitespace-nowrap lg:w-full lg:py-2 ${
                isActive ? 'bg-slate-800/90 text-slate-100' : 'text-slate-400 hover:bg-slate-800/45 hover:text-slate-200'
              }`}
            >
              <span className="max-w-[180px] truncate lg:max-w-none">{db.icon ? `${db.icon} ` : ''}{db.title}</span>
              <span className="font-mono-data text-[11px] text-slate-500 shrink-0">{db.rowCount}</span>
            </button>
          );
        })}
      </div>

      {/* Database schema & rows */}
      <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-5 lg:p-6 space-y-6">
        {activeDb && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/80 pb-4">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-slate-100">
                  {activeDb.icon ? `${activeDb.icon} ` : ''}{activeDb.title}
                </h2>
                {activeDb.description && (
                  <p className="text-xs text-slate-400 max-w-2xl">{activeDb.description}</p>
                )}
                <p className="text-xs text-slate-500">
                  <span className="font-mono-data">{activeDb.properties.length}</span> propriétés · Modifié {formatRelativeDate(activeDb.lastEditedTime)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeDb.url && (
                  <a
                    href={activeDb.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-slate-800"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Ouvrir dans Notion</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onNewPageInDatabase(activeDb.id)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#7AA2F7] px-3 py-1.5 text-xs font-medium text-[#080B11] transition-colors hover:bg-[#90B4FF]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Nouvelle entrée</span>
                </button>
              </div>
            </div>

            {/* Schema summary */}
            <section className="space-y-2">
              <h3 className="text-xs font-medium text-slate-300">Schéma des propriétés</h3>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-400">
                {activeDb.properties.map((p) => (
                  <div key={p.id} className="flex items-center gap-1.5">
                    <span className="text-slate-200 font-medium">{p.name}</span>
                    <span aria-hidden="true" className="text-slate-600">·</span>
                    <span className="font-mono-data text-[11px] text-slate-500">{p.type}</span>
                  </div>
                ))}
              </div>
            </section>

            {/* Live rows */}
            <section className="space-y-2">
              <h3 className="text-xs font-medium text-slate-300">Entrées ({rows.length})</h3>
              {error && (
                <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                  {error}
                </div>
              )}
              {loading ? (
                <div className="flex items-center gap-2 py-8 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Lecture en direct depuis Notion…</span>
                </div>
              ) : rows.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">Aucune entrée active dans cette base.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-800/80 rounded-lg">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="border-b border-slate-800 bg-[#0E131D] text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Titre</th>
                        {activeDb.properties
                          .filter((p) => p.type !== 'title')
                          .slice(0, 4)
                          .map((p) => (
                            <th key={p.id} className="px-4 py-2.5 font-medium">
                              {p.name}
                            </th>
                          ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {rows.map((row) => (
                        <tr
                          key={row.id}
                          onClick={() => onSelectNode(row.id)}
                          className="cursor-pointer transition-colors hover:bg-slate-900/70"
                        >
                          <td className="px-4 py-2.5 font-medium text-slate-100 whitespace-nowrap">
                            {row.icon ? `${row.icon} ` : ''}{row.title}
                          </td>
                          {activeDb.properties
                            .filter((p) => p.type !== 'title')
                            .slice(0, 4)
                            .map((p) => (
                              <td key={p.id} className="px-4 py-2.5 text-slate-400 max-w-[200px] truncate">
                                {row.properties[p.name]?.value || '—'}
                              </td>
                            ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
