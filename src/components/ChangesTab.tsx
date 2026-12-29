import { useState } from 'react';
import { Check, Copy, Plus, Trash2 } from 'lucide-react';
import { GRAPH_THEMES, SHAPE_LABELS, type GraphVisualSettings } from '../lib/graphSettings.ts';

type ChangeKind = 'bug' | 'visuel' | 'perf' | 'idee';

interface ChangeNote {
  id: string;
  kind: ChangeKind;
  text: string;
  context: string;
  createdAt: string;
  done: boolean;
}

const STORAGE_KEY = 'ku:change-notes:v1';

const KIND_LABELS: Record<ChangeKind, string> = {
  bug: 'Bug',
  visuel: 'Visuel',
  perf: 'Fluidité',
  idee: 'Idée',
};

function loadNotes(): ChangeNote[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function countPendingChangeNotes(): number {
  return loadNotes().filter((n) => !n.done).length;
}

function saveNotes(notes: ChangeNote[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // Storage quota full or unavailable
  }
}

function detectDeviceLabel(): string {
  if (typeof window === 'undefined') return 'Appareil inconnu';
  const w = window.innerWidth;
  const h = window.innerHeight;
  const kind = w < 640 ? 'Téléphone' : w < 1024 ? 'Tablette' : 'PC';
  return `${kind} (${w}×${h})`;
}

interface ChangesTabProps {
  graphSettings: GraphVisualSettings;
  onPendingCountChange?: (count: number) => void;
}

export function ChangesTab({ graphSettings, onPendingCountChange }: ChangesTabProps) {
  const [notes, setNotes] = useState<ChangeNote[]>(() => loadNotes());
  const [kind, setKind] = useState<ChangeKind>('visuel');
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);

  const pending = notes.filter((n) => !n.done);
  const doneCount = notes.length - pending.length;

  const updateNotes = (next: ChangeNote[]) => {
    setNotes(next);
    saveNotes(next);
    onPendingCountChange?.(next.filter((n) => !n.done).length);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    const context = `${detectDeviceLabel()} · ${SHAPE_LABELS[graphSettings.shape]} · ${GRAPH_THEMES[graphSettings.theme].label}`;
    const entry: ChangeNote = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      text: clean,
      context,
      createdAt: new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
      done: false,
    };
    updateNotes([entry, ...notes]);
    setText('');
  };

  const toggleDone = (id: string) => {
    updateNotes(notes.map((n) => (n.id === id ? { ...n, done: !n.done } : n)));
  };

  const removeNote = (id: string) => {
    updateNotes(notes.filter((n) => n.id !== id));
  };

  const clearDone = () => {
    updateNotes(notes.filter((n) => !n.done));
  };

  const handleCopyPrompt = async () => {
    if (pending.length === 0) return;
    const lines = [
      'Voici les modifications à appliquer dans Knowledge Universe :',
      '',
      ...pending.map((n, i) => `${i + 1}. [${KIND_LABELS[n.kind]}] ${n.text} (${n.context})`),
    ];
    const payload = lines.join('\n');
    try {
      await navigator.clipboard.writeText(payload);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = payload;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2200);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#080B11] px-4 py-6 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-4">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold tracking-tight text-slate-100">Modifications à apporter</h1>
            <p className="text-xs leading-relaxed text-slate-400">
              Notez ici ce que vous repérez sur téléphone, tablette ou PC, puis copiez la liste pour la coller dans le chat de l’éditeur. Une appli installée ne peut pas modifier son propre code directement.
            </p>
          </div>
          <button
            type="button"
            disabled={pending.length === 0}
            onClick={() => void handleCopyPrompt()}
            className="ku-btn-hover inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-[#7AA2F7] px-3 text-xs font-medium text-[#080B11] hover:bg-[#90B4FF] disabled:opacity-40 whitespace-nowrap"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copié' : `Copier (${pending.length})`}</span>
          </button>
        </div>

        {/* Fast capture form */}
        <form onSubmit={handleAdd} className="space-y-3 rounded-xl border border-slate-800/85 bg-[#0E131D]/90 p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(Object.keys(KIND_LABELS) as ChangeKind[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  kind === k ? 'bg-slate-700 text-white' : 'bg-[#080B11] text-slate-400 hover:text-slate-200'
                }`}
              >
                {KIND_LABELS[k]}
              </button>
            ))}
          </div>
          <textarea
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Décrivez précisément le bug ou l’amélioration souhaitée…"
            className="w-full resize-none rounded-lg border border-slate-800 bg-[#080B11] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-[#7AA2F7]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-data text-[11px] text-slate-500">
              {detectDeviceLabel()} · {SHAPE_LABELS[graphSettings.shape]}
            </span>
            <button
              type="submit"
              disabled={!text.trim()}
              className="ku-btn-hover inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Ajouter</span>
            </button>
          </div>
        </form>

        {/* Saved notes list */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-mono-data">
              {pending.length} à traiter{doneCount > 0 ? ` · ${doneCount} faite${doneCount > 1 ? 's' : ''}` : ''}
            </span>
            {doneCount > 0 && (
              <button type="button" onClick={clearDone} className="text-[11px] text-slate-500 hover:text-slate-300">
                Effacer faites
              </button>
            )}
          </div>

          {notes.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-800/90 px-4 py-8 text-center text-xs text-slate-500">
              Aucune note pour l’instant. Tout est sauvegardé instantanément sur cet appareil (même hors ligne).
            </p>
          ) : (
            <ul className="divide-y divide-slate-800/70 rounded-xl border border-slate-800/80 bg-[#0B0F17]/80">
              {notes.map((n) => (
                <li key={n.id} className="flex items-start gap-3 px-3.5 py-3">
                  <button
                    type="button"
                    onClick={() => toggleDone(n.id)}
                    aria-label={n.done ? 'Marquer à traiter' : 'Marquer comme faite'}
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                      n.done ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300' : 'border-slate-600 hover:border-[#7AA2F7]'
                    }`}
                  >
                    {n.done && <Check className="h-3 w-3" />}
                  </button>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className={`text-xs leading-relaxed break-words ${n.done ? 'line-through text-slate-500' : 'text-slate-100'}`}>
                      <span className="mr-2 font-mono-data text-[10px] text-[#7AA2F7]">{KIND_LABELS[n.kind]}</span>
                      {n.text}
                    </p>
                    <p className="font-mono-data text-[10px] text-slate-500">
                      {n.context} · {n.createdAt}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeNote(n.id)}
                    aria-label="Supprimer cette note"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-red-500/15 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
