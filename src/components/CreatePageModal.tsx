import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type { UniverseDatabase, UniverseNode } from '../types/universe.ts';
import { ClientApiError, createNotionPage } from '../lib/notionApi.ts';

interface CreatePageModalProps {
  open: boolean;
  databases: UniverseDatabase[];
  pages: UniverseNode[];
  initialParentId?: string | null;
  onClose: () => void;
  onCreated: (createdId: string) => void;
}

export function CreatePageModal({
  open,
  databases,
  pages,
  initialParentId,
  onClose,
  onCreated,
}: CreatePageModalProps) {
  const [parentKey, setParentKey] = useState<string>('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [domainValue, setDomainValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTitle('');
    setContent('');
    setDomainValue('');
    if (initialParentId && databases.some((d) => d.id === initialParentId)) {
      setParentKey(`database_id:${initialParentId}`);
    } else if (databases.length > 0) {
      setParentKey(`database_id:${databases[0].id}`);
    } else if (pages.length > 0) {
      setParentKey(`page_id:${pages[0].id}`);
    } else {
      setParentKey('');
    }
  }, [open, initialParentId, databases, pages]);

  if (!open) return null;

  const [parentType, parentId] = parentKey.split(':') as ['database_id' | 'page_id', string];
  const selectedDb = parentType === 'database_id' ? databases.find((d) => d.id === parentId) : null;
  const domainProp = selectedDb?.properties.find((p) =>
    ['domaine', 'domain', 'catégorie', 'categorie', 'category', 'thème', 'theme'].some((kw) =>
      p.name.toLowerCase().includes(kw)
    )
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parentId || !title.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await createNotionPage({
        parentType,
        parentId,
        title: title.trim(),
        content: content.trim() || undefined,
        domainPropertyName: domainProp?.name,
        domainValue: domainValue || undefined,
      });
      onCreated(res.id);
      onClose();
    } catch (err) {
      setError(
        err instanceof ClientApiError
          ? `${err.message}${err.hint ? ` ${err.hint}` : ''}`
          : 'Impossible de créer la page dans Notion.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-page-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-800 bg-[#0E131D] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-4">
          <h2 id="create-page-title" className="text-sm font-semibold text-slate-100">
            Nouvelle page dans Notion
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5 text-xs">
          {databases.length === 0 && pages.length === 0 ? (
            <p className="text-slate-400 leading-relaxed">
              Aucun parent Notion accessible pour le moment. Partagez au moins une page ou une base avec votre intégration interne pour pouvoir créer de nouvelles pages.
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="block font-medium text-slate-300" htmlFor="ku-parent">
                  Destination Notion
                </label>
                <select
                  id="ku-parent"
                  value={parentKey}
                  onChange={(e) => setParentKey(e.target.value)}
                  className="w-full rounded-md border border-slate-700/80 bg-[#080B11] px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#7AA2F7]"
                >
                  {databases.length > 0 && (
                    <optgroup label="Bases de données">
                      {databases.map((db) => (
                        <option key={db.id} value={`database_id:${db.id}`}>
                          {db.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {pages.length > 0 && (
                    <optgroup label="Pages parentes">
                      {pages.slice(0, 60).map((p) => (
                        <option key={p.id} value={`page_id:${p.id}`}>
                          {p.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-medium text-slate-300" htmlFor="ku-title">
                  Titre
                </label>
                <input
                  id="ku-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex. Synthèse architecture API"
                  className="w-full rounded-md border border-slate-700/80 bg-[#080B11] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#7AA2F7]"
                />
              </div>

              {domainProp && (
                <div className="space-y-1.5">
                  <label className="block font-medium text-slate-300" htmlFor="ku-domain">
                    {domainProp.name} (optionnel)
                  </label>
                  {domainProp.options && domainProp.options.length > 0 ? (
                    <select
                      id="ku-domain"
                      value={domainValue}
                      onChange={(e) => setDomainValue(e.target.value)}
                      className="w-full rounded-md border border-slate-700/80 bg-[#080B11] px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#7AA2F7]"
                    >
                      <option value="">Non défini</option>
                      {domainProp.options.map((opt) => (
                        <option key={opt.name} value={opt.name}>
                          {opt.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="ku-domain"
                      type="text"
                      value={domainValue}
                      onChange={(e) => setDomainValue(e.target.value)}
                      placeholder="Nom du domaine"
                      className="w-full rounded-md border border-slate-700/80 bg-[#080B11] px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#7AA2F7]"
                    />
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block font-medium text-slate-300" htmlFor="ku-content">
                  Contenu initial (optionnel)
                </label>
                <textarea
                  id="ku-content"
                  rows={4}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Séparez vos paragraphes par une ligne vide."
                  className="w-full resize-none rounded-md border border-slate-700/80 bg-[#080B11] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#7AA2F7]"
                />
              </div>
            </>
          )}

          {error && (
            <div className="rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2 text-red-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3.5 py-2 text-xs text-slate-300 transition-colors hover:bg-slate-800"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting || !parentId || !title.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#7AA2F7] px-4 py-2 text-xs font-medium text-[#080B11] transition-colors hover:bg-[#90B4FF] disabled:opacity-45"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Créer dans Notion</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
