import { useMemo, useState } from 'react';
import { ArrowUpDown, Database, FileText, Network } from 'lucide-react';
import type { DomainConfig, UniverseEdge, UniverseNode } from '../types/universe.ts';
import { formatRelativeDate, resolveNodeDomain } from '../lib/domains.ts';

interface ExplorerViewProps {
  nodes: UniverseNode[];
  edges: UniverseEdge[];
  domains: DomainConfig[];
  selectedDomainIds: string[] | null;
  searchQuery: string;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onFocusInGraph: (nodeId: string) => void;
}

type SortKey = 'title' | 'lastEditedTime' | 'degree' | 'domain';

export function ExplorerView({
  nodes,
  edges,
  domains,
  selectedDomainIds,
  searchQuery,
  selectedNodeId,
  onSelectNode,
  onFocusInGraph,
}: ExplorerViewProps) {
  const [kindFilter, setKindFilter] = useState<'all' | 'page' | 'database'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('lastEditedTime');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const rows = useMemo(() => {
    const degreeMap = new Map<string, number>();
    for (const e of edges) {
      if (e.category !== 'explicit') continue;
      degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + 1);
    }

    const activeDomains = selectedDomainIds ? new Set(selectedDomainIds) : null;
    const q = searchQuery.trim().toLowerCase();

    return nodes
      .map((node) => ({
        node,
        domain: resolveNodeDomain(node, domains),
        explicitDegree: degreeMap.get(node.id) || 0,
      }))
      .filter(({ node, domain }) => {
        if (kindFilter !== 'all' && node.kind !== kindFilter) return false;
        if (activeDomains && !activeDomains.has(domain.id)) return false;
        if (q) {
          const hay = `${node.title} ${domain.label} ${node.databaseTitle || ''} ${node.tags.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const mult = sortDir === 'asc' ? 1 : -1;
        switch (sortKey) {
          case 'title':
            return a.node.title.localeCompare(b.node.title, 'fr') * mult;
          case 'domain':
            return a.domain.label.localeCompare(b.domain.label, 'fr') * mult;
          case 'degree':
            return (a.explicitDegree - b.explicitDegree) * mult;
          case 'lastEditedTime':
          default:
            return (new Date(a.node.lastEditedTime).getTime() - new Date(b.node.lastEditedTime).getTime()) * mult;
        }
      });
  }, [nodes, edges, domains, selectedDomainIds, searchQuery, kindFilter, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'title' || key === 'domain' ? 'asc' : 'desc');
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-col bg-[#080B11]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 px-4 py-3.5 sm:px-6 sm:py-4">
        <div className="space-y-0.5">
          <h2 className="text-base font-semibold text-slate-100">Explorateur Notion</h2>
          <p className="text-xs text-slate-400">
            <span className="font-mono-data">{rows.length}</span> élément{rows.length > 1 ? 's' : ''} affiché{rows.length > 1 ? 's' : ''} sur <span className="font-mono-data">{nodes.length}</span> chargé{nodes.length > 1 ? 's' : ''}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-[#0E131D] p-1 border border-slate-800/80">
          {([
            ['all', 'Tout'],
            ['page', 'Pages'],
            ['database', 'Bases'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setKindFilter(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                kindFilter === key
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center p-8 text-center">
            <p className="max-w-sm text-sm text-slate-400">
              Aucun élément Notion ne correspond à vos filtres actuels.
            </p>
          </div>
        ) : (
          <table className="w-full min-w-[540px] border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-800/90 bg-[#0E131D] text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium xl:px-6">
                  <button type="button" onClick={() => toggleSort('title')} className="inline-flex items-center gap-1 hover:text-slate-100">
                    Titre <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 font-medium xl:px-4">
                  <button type="button" onClick={() => toggleSort('domain')} className="inline-flex items-center gap-1 hover:text-slate-100">
                    Domaine <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="hidden lg:table-cell px-4 py-3 font-medium">Source / Base</th>
                <th className="px-3 py-3 font-medium text-right xl:px-4">
                  <button type="button" onClick={() => toggleSort('degree')} className="inline-flex items-center gap-1 hover:text-slate-100">
                    Liens <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-3 font-medium text-right xl:px-4">
                  <button type="button" onClick={() => toggleSort('lastEditedTime')} className="inline-flex items-center gap-1 hover:text-slate-100">
                    Modifié <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-4 py-3 font-medium text-right xl:px-6">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {rows.map(({ node, domain, explicitDegree }) => {
                const isSelected = node.id === selectedNodeId;
                return (
                  <tr
                    key={node.id}
                    onClick={() => onSelectNode(node.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#7AA2F7]/10' : 'hover:bg-slate-900/65'
                    }`}
                  >
                    <td className="px-4 py-3 xl:px-6">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {node.kind === 'database' ? (
                          <Database className="h-3.5 w-3.5 shrink-0 text-[#7AA2F7]" />
                        ) : (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        )}
                        <span className="truncate max-w-[200px] lg:max-w-[280px] xl:max-w-[340px] font-medium text-slate-100">
                          {node.icon ? `${node.icon} ` : ''}{node.title}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-slate-300 whitespace-nowrap xl:px-4">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: domain.color }} />
                        <span>{domain.label}</span>
                      </span>
                    </td>
                    <td className="hidden lg:table-cell px-4 py-3 text-slate-400 truncate max-w-[200px]">
                      {node.databaseTitle || (node.kind === 'database' ? 'Schéma racine' : 'Page autonome')}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-data text-slate-300 xl:px-4">
                      {explicitDegree}
                    </td>
                    <td className="px-3 py-3 text-right font-mono-data text-slate-400 whitespace-nowrap xl:px-4">
                      {formatRelativeDate(node.lastEditedTime)}
                    </td>
                    <td className="px-4 py-3 text-right xl:px-6">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onFocusInGraph(node.id);
                        }}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-[#7AA2F7] transition-colors hover:bg-[#7AA2F7]/15 whitespace-nowrap"
                      >
                        <Network className="h-3 w-3" />
                        <span>Voir</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
