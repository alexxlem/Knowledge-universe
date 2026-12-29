import type {
  ConnectionStatus,
  DatabaseSchemaProperty,
  NotionBlockItem,
  NotionPropertySummary,
  RichTextSpan,
  UniverseDatabase,
  UniverseEdge,
  UniverseNode,
  WorkspaceSnapshot,
} from '../src/types/universe.ts';
import {
  clearNotionCache,
  getCached,
  getDomainPropertyHint,
  getNotionApiVersion,
  getNotionToken,
  isSafeHttpUrl,
  isValidNotionId,
  normalizeNotionId,
  NotionApiError,
  notionFetch,
  setCached,
} from './notionClient.ts';

const WORKSPACE_CACHE_KEY = 'ku:workspace:v1';
const WORKSPACE_CACHE_TTL_MS = 30_000;
const MAX_SEARCH_PAGES_PER_KIND = 50; // Up to 5,000 items per object type while guarding against runaway cursors
const MAX_DB_QUERY_PAGES = 20; // Up to 2,000 rows per database
const DB_BACKFILL_CONCURRENCY = 3;
const MENTION_SCAN_LIMIT = 60;
const MENTION_SCAN_CONCURRENCY = 3;

type AnyRecord = Record<string, any>;

function extractPlainText(richText: unknown): string {
  if (!Array.isArray(richText)) return '';
  return richText
    .map((span) => (typeof span?.plain_text === 'string' ? span.plain_text : ''))
    .join('');
}

function extractRichTextSpans(richText: unknown): RichTextSpan[] {
  if (!Array.isArray(richText)) return [];
  return richText.map((span: AnyRecord) => {
    const annotations = span?.annotations || {};
    const rawHref = typeof span?.href === 'string' ? span.href : null;
    const mentionPageId =
      span?.type === 'mention' && span?.mention?.type === 'page' && typeof span.mention.page?.id === 'string'
        ? normalizeNotionId(span.mention.page.id)
        : undefined;
    return {
      type: typeof span?.type === 'string' ? span.type : 'text',
      plainText: typeof span?.plain_text === 'string' ? span.plain_text : '',
      href: rawHref && isSafeHttpUrl(rawHref) ? rawHref : null,
      bold: Boolean(annotations.bold),
      italic: Boolean(annotations.italic),
      strikethrough: Boolean(annotations.strikethrough),
      underline: Boolean(annotations.underline),
      code: Boolean(annotations.code),
      color: typeof annotations.color === 'string' ? annotations.color : 'default',
      mentionPageId,
    };
  });
}

function extractIcon(icon: AnyRecord | null | undefined): string | null {
  if (!icon) return null;
  if (icon.type === 'emoji' && typeof icon.emoji === 'string') return icon.emoji;
  return null;
}

function extractPageTitle(page: AnyRecord): string {
  const props = page?.properties;
  if (props && typeof props === 'object') {
    for (const prop of Object.values(props) as AnyRecord[]) {
      if (prop?.type === 'title') {
        const text = extractPlainText(prop.title).trim();
        if (text) return text;
      }
    }
  }
  return 'Sans titre';
}

function extractDatabaseTitle(db: AnyRecord): string {
  const title = extractPlainText(db?.title).trim();
  return title || 'Base sans titre';
}

function extractParent(parent: AnyRecord | null | undefined): {
  parentType: UniverseNode['parentType'];
  parentId: string | null;
} {
  if (!parent || typeof parent !== 'object') {
    return { parentType: 'unknown', parentId: null };
  }
  if (parent.type === 'database_id' && typeof parent.database_id === 'string') {
    return { parentType: 'database_id', parentId: normalizeNotionId(parent.database_id) };
  }
  if (parent.type === 'page_id' && typeof parent.page_id === 'string') {
    return { parentType: 'page_id', parentId: normalizeNotionId(parent.page_id) };
  }
  if (parent.type === 'block_id' && typeof parent.block_id === 'string') {
    return { parentType: 'block_id', parentId: normalizeNotionId(parent.block_id) };
  }
  if (parent.type === 'workspace') {
    return { parentType: 'workspace', parentId: null };
  }
  return { parentType: 'unknown', parentId: null };
}

function formatPropertyValue(prop: AnyRecord): { value: string; relationIds?: string[]; editable: boolean } {
  const type = String(prop?.type || '');
  switch (type) {
    case 'title':
      return { value: extractPlainText(prop.title), editable: true };
    case 'rich_text':
      return { value: extractPlainText(prop.rich_text), editable: true };
    case 'select':
      return { value: prop.select?.name || '', editable: true };
    case 'status':
      return { value: prop.status?.name || '', editable: true };
    case 'multi_select':
      return {
        value: Array.isArray(prop.multi_select) ? prop.multi_select.map((o: AnyRecord) => o.name).join(', ') : '',
        editable: true,
      };
    case 'number':
      return { value: typeof prop.number === 'number' ? String(prop.number) : '', editable: true };
    case 'checkbox':
      return { value: prop.checkbox ? 'Oui' : 'Non', editable: true };
    case 'date': {
      const start = prop.date?.start || '';
      const end = prop.date?.end || '';
      return { value: end ? `${start} → ${end}` : start, editable: true };
    }
    case 'url':
      return { value: typeof prop.url === 'string' ? prop.url : '', editable: true };
    case 'email':
      return { value: typeof prop.email === 'string' ? prop.email : '', editable: true };
    case 'phone_number':
      return { value: typeof prop.phone_number === 'string' ? prop.phone_number : '', editable: true };
    case 'relation': {
      const ids = Array.isArray(prop.relation)
        ? prop.relation
            .map((r: AnyRecord) => (typeof r?.id === 'string' ? normalizeNotionId(r.id) : ''))
            .filter(Boolean)
        : [];
      return { value: ids.length > 0 ? `${ids.length} lien(s)` : '', relationIds: ids, editable: true };
    }
    case 'people': {
      const names = Array.isArray(prop.people)
        ? prop.people.map((p: AnyRecord) => p?.name || p?.person?.email || 'Utilisateur').filter(Boolean)
        : [];
      return { value: names.join(', '), editable: false };
    }
    case 'formula': {
      const f = prop.formula;
      if (!f) return { value: '', editable: false };
      if (f.type === 'string') return { value: f.string || '', editable: false };
      if (f.type === 'number') return { value: typeof f.number === 'number' ? String(f.number) : '', editable: false };
      if (f.type === 'boolean') return { value: f.boolean ? 'Oui' : 'Non', editable: false };
      if (f.type === 'date') return { value: f.date?.start || '', editable: false };
      return { value: '', editable: false };
    }
    case 'rollup':
      return { value: prop.rollup?.type === 'number' && typeof prop.rollup.number === 'number' ? String(prop.rollup.number) : '(rollup)', editable: false };
    case 'created_time':
      return { value: typeof prop.created_time === 'string' ? prop.created_time : '', editable: false };
    case 'last_edited_time':
      return { value: typeof prop.last_edited_time === 'string' ? prop.last_edited_time : '', editable: false };
    case 'files':
      return { value: Array.isArray(prop.files) ? `${prop.files.length} fichier(s)` : '', editable: false };
    default:
      return { value: '', editable: false };
  }
}

const DOMAIN_PROPERTY_CANDIDATES = ['domaine', 'domain', 'catégorie', 'categorie', 'category', 'thème', 'theme', 'pôle', 'pole', 'area', 'secteur', 'espace'];
const TAG_PROPERTY_CANDIDATES = ['tags', 'tag', 'étiquettes', 'etiquettes', 'labels', 'mots-clés', 'mots-cles', 'sujets', 'topics'];

function mapDatabaseSchema(db: AnyRecord): DatabaseSchemaProperty[] {
  const props = db?.properties;
  if (!props || typeof props !== 'object') return [];
  return Object.entries(props).map(([name, raw]) => {
    const p = raw as AnyRecord;
    const type = String(p?.type || 'unknown');
    let options: Array<{ id?: string; name: string; color?: string }> | undefined;
    if (type === 'select' && Array.isArray(p.select?.options)) {
      options = p.select.options.map((o: AnyRecord) => ({ id: o.id, name: o.name, color: o.color }));
    } else if (type === 'multi_select' && Array.isArray(p.multi_select?.options)) {
      options = p.multi_select.options.map((o: AnyRecord) => ({ id: o.id, name: o.name, color: o.color }));
    } else if (type === 'status' && Array.isArray(p.status?.options)) {
      options = p.status.options.map((o: AnyRecord) => ({ id: o.id, name: o.name, color: o.color }));
    }
    const relationDatabaseId =
      type === 'relation' && typeof p.relation?.database_id === 'string'
        ? normalizeNotionId(p.relation.database_id)
        : undefined;
    return { id: String(p?.id || name), name, type, options, relationDatabaseId };
  });
}

function mapPageToNode(
  page: AnyRecord,
  databaseTitles: Map<string, string>,
  databaseSchemas: Map<string, DatabaseSchemaProperty[]>
): UniverseNode {
  const id = normalizeNotionId(String(page.id));
  const parent = extractParent(page.parent);
  const databaseId = parent.parentType === 'database_id' ? parent.parentId : null;
  const schema = databaseId ? databaseSchemas.get(databaseId) || [] : [];
  const schemaByName = new Map(schema.map((s) => [s.name, s]));
  const domainHint = getDomainPropertyHint()?.toLowerCase() || null;

  const properties: Record<string, NotionPropertySummary> = {};
  const relationPropertyTargets: Array<{ propertyName: string; targetIds: string[] }> = [];
  const tags: string[] = [];
  let explicitDomainValue: string | null = null;

  const rawProps = (page.properties && typeof page.properties === 'object' ? page.properties : {}) as Record<string, AnyRecord>;
  for (const [name, prop] of Object.entries(rawProps)) {
    const formatted = formatPropertyValue(prop);
    const schemaDef = schemaByName.get(name);
    properties[name] = {
      name,
      type: String(prop?.type || 'unknown'),
      value: formatted.value,
      raw: prop?.type === 'date' ? prop.date : prop?.type === 'checkbox' ? Boolean(prop.checkbox) : prop?.type === 'number' ? prop.number : prop?.type === 'multi_select' ? (prop.multi_select || []).map((x: AnyRecord) => x.name) : undefined,
      options: schemaDef?.options,
      relationIds: formatted.relationIds,
      editable: formatted.editable,
    };

    if (prop?.type === 'relation' && formatted.relationIds && formatted.relationIds.length > 0) {
      relationPropertyTargets.push({ propertyName: name, targetIds: formatted.relationIds });
    }

    const lower = name.toLowerCase().trim();
    if (!explicitDomainValue) {
      const isHintMatch = domainHint && lower === domainHint;
      const isCandidate = DOMAIN_PROPERTY_CANDIDATES.some((c) => lower.includes(c));
      if ((isHintMatch || isCandidate) && formatted.value) {
        if (prop.type === 'multi_select' && Array.isArray(prop.multi_select) && prop.multi_select[0]?.name) {
          explicitDomainValue = String(prop.multi_select[0].name);
        } else if (prop.type === 'select' || prop.type === 'status' || prop.type === 'rich_text') {
          explicitDomainValue = formatted.value;
        }
      }
    }

    if (
      prop?.type === 'multi_select' &&
      Array.isArray(prop.multi_select) &&
      (TAG_PROPERTY_CANDIDATES.some((c) => lower.includes(c)) || !DOMAIN_PROPERTY_CANDIDATES.some((c) => lower.includes(c)))
    ) {
      for (const opt of prop.multi_select) {
        if (opt?.name && !tags.includes(String(opt.name))) {
          tags.push(String(opt.name));
        }
      }
    }
  }

  return {
    id,
    kind: 'page',
    title: extractPageTitle(page),
    icon: extractIcon(page.icon),
    url: typeof page.url === 'string' && isSafeHttpUrl(page.url) ? page.url : '',
    parentType: parent.parentType,
    parentId: parent.parentId,
    databaseId,
    databaseTitle: databaseId ? databaseTitles.get(databaseId) || null : null,
    createdTime: String(page.created_time || ''),
    lastEditedTime: String(page.last_edited_time || ''),
    archived: Boolean(page.archived || page.in_trash),
    tags,
    explicitDomainValue,
    properties,
    relationPropertyTargets,
  };
}

export async function getConnectionStatus(): Promise<ConnectionStatus> {
  const token = getNotionToken();
  const apiVersion = getNotionApiVersion();
  const domainPropertyHint = getDomainPropertyHint();

  if (!token) {
    return {
      configured: false,
      connected: false,
      apiVersion,
      domainPropertyHint,
      error: {
        code: 'not_configured',
        message: 'Aucune clé API Notion (NOTION_TOKEN) n’est configurée sur le serveur.',
        hint: 'Ajoutez NOTION_TOKEN dans les Secrets de votre environnement, puis rechargez la connexion.',
      },
    };
  }

  try {
    const me = await notionFetch<AnyRecord>('/users/me', { retries: 1 });
    return {
      configured: true,
      connected: true,
      apiVersion,
      domainPropertyHint,
      botName: typeof me.name === 'string' ? me.name : 'Intégration Notion',
      botId: typeof me.id === 'string' ? me.id : undefined,
      workspaceName: typeof me.bot?.workspace_name === 'string' ? me.bot.workspace_name : undefined,
    };
  } catch (err) {
    const e = err instanceof NotionApiError ? err : new NotionApiError(500, 'unknown', 'Erreur de connexion Notion.', 'Vérifiez votre jeton NOTION_TOKEN.');
    return {
      configured: true,
      connected: false,
      apiVersion,
      domainPropertyHint,
      error: {
        code: e.code,
        message: e.message,
        hint: e.hint,
      },
    };
  }
}

function upsertByNormalizedId(map: Map<string, AnyRecord>, item: AnyRecord): boolean {
  if (!item || typeof item.id !== 'string') return false;
  const id = normalizeNotionId(item.id);
  const existing = map.get(id);
  if (!existing) {
    map.set(id, item);
    return true;
  }
  const existingTime = String(existing.last_edited_time || '');
  const nextTime = String(item.last_edited_time || '');
  if (nextTime >= existingTime) {
    map.set(id, item);
  }
  return false;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  const count = Math.min(concurrency, items.length);
  const runners = Array.from({ length: count }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

async function searchAllByObjectType(objectType: 'page' | 'database'): Promise<{ items: AnyRecord[]; truncated: boolean }> {
  const byId = new Map<string, AnyRecord>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let truncated = false;

  for (let i = 0; i < MAX_SEARCH_PAGES_PER_KIND; i++) {
    const body: AnyRecord = {
      filter: { value: objectType, property: 'object' },
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
      page_size: 100,
    };
    if (cursor) body.start_cursor = cursor;
    const res = await notionFetch<AnyRecord>('/search', { method: 'POST', body });
    const results = Array.isArray(res.results) ? res.results : [];
    for (const item of results) {
      upsertByNormalizedId(byId, item);
    }
    if (!res.has_more || typeof res.next_cursor !== 'string' || seenCursors.has(res.next_cursor)) {
      break;
    }
    seenCursors.add(res.next_cursor);
    cursor = res.next_cursor;
    if (i === MAX_SEARCH_PAGES_PER_KIND - 1) {
      truncated = true;
    }
  }

  return { items: Array.from(byId.values()), truncated };
}

async function queryAllDatabaseRows(
  databaseId: string,
  maxPages = MAX_DB_QUERY_PAGES
): Promise<{ rows: AnyRecord[]; hasMore: boolean; truncated: boolean }> {
  const byId = new Map<string, AnyRecord>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let hasMore = false;
  let truncated = false;

  for (let i = 0; i < maxPages; i++) {
    const body: AnyRecord = { page_size: 100 };
    if (cursor) body.start_cursor = cursor;
    const res = await notionFetch<AnyRecord>(`/databases/${databaseId}/query`, {
      method: 'POST',
      body,
    });
    const results = Array.isArray(res.results) ? res.results : [];
    for (const row of results) {
      upsertByNormalizedId(byId, row);
    }
    hasMore = Boolean(res.has_more);
    if (!hasMore || typeof res.next_cursor !== 'string' || seenCursors.has(res.next_cursor)) {
      break;
    }
    seenCursors.add(res.next_cursor);
    cursor = res.next_cursor;
    if (i === maxPages - 1 && hasMore) {
      truncated = true;
    }
  }

  return { rows: Array.from(byId.values()), hasMore, truncated };
}

function buildComputedEdges(nodes: UniverseNode[], existingKeys: Set<string>): UniverseEdge[] {
  const edges: UniverseEdge[] = [];
  const added = new Set<string>(existingKeys);

  const addComputed = (a: string, b: string, origin: 'computed_domain' | 'computed_tag', label: string, weight: number) => {
    const [s, t] = a < b ? [a, b] : [b, a];
    const key = `${origin}:${s}:${t}`;
    const explicitKey = `pair:${s}:${t}`;
    if (added.has(key) || added.has(explicitKey)) return;
    added.add(key);
    edges.push({
      id: key,
      source: s,
      target: t,
      origin,
      category: 'computed',
      label,
      weight,
    });
  };

  // Shared multi-select tags (explicitly separated as computed grouping)
  const byTag = new Map<string, UniverseNode[]>();
  for (const node of nodes) {
    for (const tag of node.tags) {
      const norm = tag.trim().toLowerCase();
      if (!norm) continue;
      if (!byTag.has(norm)) byTag.set(norm, []);
      byTag.get(norm)!.push(node);
    }
  }

  for (const [tagNorm, group] of byTag.entries()) {
    if (group.length < 2 || group.length > 24) continue;
    const tagLabel = group[0].tags.find((t) => t.trim().toLowerCase() === tagNorm) || tagNorm;
    // Connect sequentially into a sparse hub-free chain to prevent unreadable hairballs
    for (let i = 0; i < group.length - 1; i++) {
      addComputed(group[i].id, group[i + 1].id, 'computed_tag', `Tag commun (${tagLabel})`, 0.7);
      if (i + 2 < group.length && group.length <= 6) {
        addComputed(group[i].id, group[i + 2].id, 'computed_tag', `Tag commun (${tagLabel})`, 0.5);
      }
    }
  }

  // Same explicit Notion domain value -> lightweight computed cluster link
  const byDomain = new Map<string, UniverseNode[]>();
  for (const node of nodes) {
    if (node.kind !== 'page' || !node.explicitDomainValue) continue;
    const norm = node.explicitDomainValue.trim().toLowerCase();
    if (!norm) continue;
    if (!byDomain.has(norm)) byDomain.set(norm, []);
    byDomain.get(norm)!.push(node);
  }

  for (const [domainNorm, group] of byDomain.entries()) {
    if (group.length < 2) continue;
    const hub = group[0];
    const limit = Math.min(group.length, 30);
    for (let i = 1; i < limit; i++) {
      addComputed(hub.id, group[i].id, 'computed_domain', `Même domaine (${domainNorm})`, 0.5);
    }
  }

  return edges;
}

export async function buildWorkspaceSnapshot(options: { forceRefresh?: boolean; scanMentions?: boolean } = {}): Promise<WorkspaceSnapshot> {
  if (options.forceRefresh) {
    clearNotionCache();
  }

  if (!options.forceRefresh && !options.scanMentions) {
    const cached = getCached<WorkspaceSnapshot>(WORKSPACE_CACHE_KEY);
    if (cached) return cached;
  }

  const status = await getConnectionStatus();
  if (!status.connected) {
    return {
      status,
      syncedAt: new Date().toISOString(),
      nodes: [],
      databases: [],
      edges: [],
      limits: {
        pagesTruncated: false,
        totalPagesLoaded: 0,
        totalDatabasesLoaded: 0,
        mentionsScanned: false,
        mentionsScannedCount: 0,
        notices: status.error ? [status.error.message] : [],
      },
    };
  }

  const [dbResult, pageResult] = await Promise.all([
    searchAllByObjectType('database'),
    searchAllByObjectType('page'),
  ]);

  const rawDbs = dbResult.items.filter((d) => !d.archived && !d.in_trash);
  const rawPageMap = new Map<string, AnyRecord>();
  for (const page of pageResult.items) {
    if (!page.archived && !page.in_trash) {
      upsertByNormalizedId(rawPageMap, page);
    }
  }

  const databaseTitles = new Map<string, string>();
  const databaseSchemas = new Map<string, DatabaseSchemaProperty[]>();
  const rowCounts = new Map<string, number>();

  for (const db of rawDbs) {
    const id = normalizeNotionId(String(db.id));
    databaseTitles.set(id, extractDatabaseTitle(db));
    databaseSchemas.set(id, mapDatabaseSchema(db));
  }

  // Backfill database entries that Notion's /search endpoint can occasionally omit
  let backfillTruncated = false;
  let inaccessibleDatabases = 0;
  if (rawDbs.length > 0) {
    await runWithConcurrency(rawDbs, DB_BACKFILL_CONCURRENCY, async (db) => {
      const dbId = normalizeNotionId(String(db.id));
      try {
        const res = await queryAllDatabaseRows(dbId);
        if (res.truncated) backfillTruncated = true;
        for (const row of res.rows) {
          if (!row.archived && !row.in_trash) {
            upsertByNormalizedId(rawPageMap, row);
          }
        }
      } catch {
        // Keep snapshot resilient if one database rejects query access, but surface a notice
        inaccessibleDatabases++;
      }
    });
  }

  const rawPages = Array.from(rawPageMap.values()).sort((a, b) =>
    String(b.last_edited_time || '').localeCompare(String(a.last_edited_time || ''))
  );

  const pageNodes = rawPages.map((p) => {
    const node = mapPageToNode(p, databaseTitles, databaseSchemas);
    if (node.databaseId) {
      rowCounts.set(node.databaseId, (rowCounts.get(node.databaseId) || 0) + 1);
    }
    return node;
  });

  const databases: UniverseDatabase[] = rawDbs.map((db) => {
    const id = normalizeNotionId(String(db.id));
    const parent = extractParent(db.parent);
    return {
      id,
      title: databaseTitles.get(id) || 'Base sans titre',
      icon: extractIcon(db.icon),
      url: typeof db.url === 'string' && isSafeHttpUrl(db.url) ? db.url : '',
      description: extractPlainText(db.description),
      lastEditedTime: String(db.last_edited_time || ''),
      parentType: parent.parentType,
      parentId: parent.parentId,
      properties: databaseSchemas.get(id) || [],
      rowCount: rowCounts.get(id) || 0,
    };
  });

  const dbNodes: UniverseNode[] = databases.map((db) => ({
    id: db.id,
    kind: 'database',
    title: db.title,
    icon: db.icon,
    url: db.url,
    parentType: (['database_id', 'page_id', 'workspace', 'block_id'].includes(db.parentType) ? db.parentType : 'unknown') as UniverseNode['parentType'],
    parentId: db.parentId,
    databaseId: null,
    databaseTitle: null,
    createdTime: '',
    lastEditedTime: db.lastEditedTime,
    archived: false,
    tags: [],
    explicitDomainValue: null,
    properties: {},
    relationPropertyTargets: [],
  }));

  const nodes = [...dbNodes, ...pageNodes];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: UniverseEdge[] = [];
  const edgeKeys = new Set<string>();
  const explicitPairs = new Set<string>();

  const addExplicitEdge = (source: string, target: string, origin: 'explicit_relation' | 'explicit_parent' | 'explicit_mention', label: string) => {
    if (!source || !target || source === target) return;
    if (!nodeIds.has(source) || !nodeIds.has(target)) return;
    const key = `${origin}:${source}:${target}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    const [a, b] = source < target ? [source, target] : [target, source];
    explicitPairs.add(`pair:${a}:${b}`);
    edges.push({
      id: key,
      source,
      target,
      origin,
      category: 'explicit',
      label,
      weight: origin === 'explicit_relation' ? 2.2 : origin === 'explicit_mention' ? 1.8 : 1.1,
    });
  };

  // 1. Explicit Notion relation properties
  for (const node of pageNodes) {
    for (const rel of node.relationPropertyTargets) {
      for (const targetId of rel.targetIds) {
        addExplicitEdge(node.id, targetId, 'explicit_relation', rel.propertyName);
      }
    }
    // 2. Explicit Notion parent -> child link
    if (node.parentId && nodeIds.has(node.parentId)) {
      addExplicitEdge(node.parentId, node.id, 'explicit_parent', node.parentType === 'database_id' ? 'Entrée de base' : 'Sous-page');
    }
  }
  for (const db of dbNodes) {
    if (db.parentId && nodeIds.has(db.parentId)) {
      addExplicitEdge(db.parentId, db.id, 'explicit_parent', 'Base enfant');
    }
  }

  // 3. Optional deep scan for inline @page mentions & link_to_page blocks
  let mentionsScannedCount = 0;
  const notices: string[] = [];
  if (dbResult.truncated || pageResult.truncated || backfillTruncated) {
    notices.push(
      `Résultat partiel : limite technique atteinte (${pageNodes.length} pages et ${databases.length} bases chargées).`
    );
  }
  if (inaccessibleDatabases > 0) {
    notices.push(
      `${inaccessibleDatabases} base${inaccessibleDatabases > 1 ? 's' : ''} inaccessible en lecture détaillée (vérifiez leur partage Notion).`
    );
  }
  if (nodes.length === 0) {
    notices.push('Votre intégration est connectée, mais aucune page ni base n’est encore partagée avec elle dans Notion.');
  }

  if (options.scanMentions && pageNodes.length > 0) {
    const candidates = pageNodes.slice(0, MENTION_SCAN_LIMIT);
    await runWithConcurrency(candidates, MENTION_SCAN_CONCURRENCY, async (page) => {
      try {
        const blockRes = await notionFetch<AnyRecord>(`/blocks/${page.id}/children?page_size=50`, { retries: 1 });
        mentionsScannedCount++;
        const blocks = Array.isArray(blockRes.results) ? blockRes.results : [];
        for (const blk of blocks) {
          if (blk?.type === 'link_to_page' && blk.link_to_page?.type === 'page_id' && blk.link_to_page.page_id) {
            addExplicitEdge(page.id, normalizeNotionId(blk.link_to_page.page_id), 'explicit_mention', 'Lien vers la page');
          }
          const content = blk?.[blk?.type];
          if (Array.isArray(content?.rich_text)) {
            for (const span of content.rich_text) {
              if (span?.type === 'mention' && span?.mention?.type === 'page' && span.mention.page?.id) {
                addExplicitEdge(page.id, normalizeNotionId(span.mention.page.id), 'explicit_mention', 'Mention dans le texte');
              }
            }
          }
        }
      } catch {
        // Skip pages whose blocks cannot be read without failing the whole snapshot
      }
    });
    if (pageNodes.length > MENTION_SCAN_LIMIT) {
      notices.push(`Analyse des mentions limitée aux ${MENTION_SCAN_LIMIT} pages les plus récentes pour respecter les quotas API Notion.`);
    }
  }

  // 4. Computed groupings (clearly marked as 'computed')
  const computedEdges = buildComputedEdges(nodes, explicitPairs);
  edges.push(...computedEdges);

  const snapshot: WorkspaceSnapshot = {
    status,
    syncedAt: new Date().toISOString(),
    nodes,
    databases,
    edges,
    limits: {
      pagesTruncated: pageResult.truncated || dbResult.truncated || backfillTruncated,
      totalPagesLoaded: pageNodes.length,
      totalDatabasesLoaded: databases.length,
      mentionsScanned: Boolean(options.scanMentions),
      mentionsScannedCount,
      notices,
    },
  };

  setCached(WORKSPACE_CACHE_KEY, snapshot, WORKSPACE_CACHE_TTL_MS);
  return snapshot;
}

export const EDITABLE_BLOCK_TYPES = new Set([
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bulleted_list_item',
  'numbered_list_item',
  'to_do',
  'quote',
  'callout',
  'code',
]);

export const ALLOWED_APPEND_BLOCK_TYPES = new Set([...EDITABLE_BLOCK_TYPES, 'divider']);

export function isEditableBlockType(type: string): boolean {
  return EDITABLE_BLOCK_TYPES.has(type);
}

export function isAllowedAppendBlockType(type: string): boolean {
  return ALLOWED_APPEND_BLOCK_TYPES.has(type);
}

function mapBlock(blk: AnyRecord): NotionBlockItem {
  const type = String(blk?.type || 'unsupported');
  const data = blk?.[type] || {};
  const richText = extractRichTextSpans(data?.rich_text);
  const text = extractPlainText(data?.rich_text);

  let url: string | undefined;
  if (type === 'image') {
    const candidate = data?.type === 'external' ? data?.external?.url : data?.file?.url;
    if (isSafeHttpUrl(candidate)) url = candidate;
  } else if (type === 'bookmark' || type === 'embed') {
    if (isSafeHttpUrl(data?.url)) url = data.url;
  }

  const linkedPageId =
    type === 'link_to_page' && data?.type === 'page_id' && typeof data.page_id === 'string'
      ? normalizeNotionId(data.page_id)
      : undefined;

  return {
    id: normalizeNotionId(String(blk.id)),
    type,
    text,
    richText,
    checked: type === 'to_do' ? Boolean(data?.checked) : undefined,
    language: type === 'code' ? String(data?.language || 'plain text') : undefined,
    url,
    caption: Array.isArray(data?.caption) ? extractPlainText(data.caption) : undefined,
    hasChildren: Boolean(blk.has_children),
    icon: type === 'callout' ? extractIcon(data?.icon) : null,
    linkedPageId,
    editable: EDITABLE_BLOCK_TYPES.has(type),
  };
}

export async function fetchPageBlocks(blockOrPageId: string, maxPages = 2): Promise<{ blocks: NotionBlockItem[]; hasMore: boolean; truncated: boolean }> {
  if (!isValidNotionId(blockOrPageId)) {
    throw new NotionApiError(400, 'invalid_id', 'Identifiant de page Notion invalide.', 'Vérifiez l’identifiant sélectionné.');
  }
  const blocks: NotionBlockItem[] = [];
  let cursor: string | undefined;
  let hasMore = false;
  let truncated = false;

  for (let i = 0; i < maxPages; i++) {
    const query = cursor ? `?page_size=100&start_cursor=${encodeURIComponent(cursor)}` : '?page_size=100';
    const res = await notionFetch<AnyRecord>(`/blocks/${normalizeNotionId(blockOrPageId)}/children${query}`);
    const results = Array.isArray(res.results) ? res.results : [];
    for (const raw of results) {
      blocks.push(mapBlock(raw));
    }
    hasMore = Boolean(res.has_more);
    if (!hasMore || typeof res.next_cursor !== 'string') {
      break;
    }
    cursor = res.next_cursor;
    if (i === maxPages - 1 && hasMore) {
      truncated = true;
    }
  }

  return { blocks, hasMore, truncated };
}

export async function fetchPageDetail(pageId: string): Promise<{
  node: UniverseNode;
  blocks: NotionBlockItem[];
  blocksHasMore: boolean;
  blocksTruncated: boolean;
  databaseSchema: DatabaseSchemaProperty[] | null;
}> {
  if (!isValidNotionId(pageId)) {
    throw new NotionApiError(400, 'invalid_id', 'Identifiant Notion invalide.', 'Sélectionnez un élément valide.');
  }
  const normId = normalizeNotionId(pageId);
  const page = await notionFetch<AnyRecord>(`/pages/${normId}`);

  const parent = extractParent(page.parent);
  const databaseTitles = new Map<string, string>();
  const databaseSchemas = new Map<string, DatabaseSchemaProperty[]>();
  let databaseSchema: DatabaseSchemaProperty[] | null = null;

  if (parent.parentType === 'database_id' && parent.parentId) {
    try {
      const db = await notionFetch<AnyRecord>(`/databases/${parent.parentId}`);
      databaseTitles.set(parent.parentId, extractDatabaseTitle(db));
      const schema = mapDatabaseSchema(db);
      databaseSchemas.set(parent.parentId, schema);
      databaseSchema = schema;
    } catch {
      // Parent database may not be shared separately
    }
  }

  const node = mapPageToNode(page, databaseTitles, databaseSchemas);
  const blocksRes = await fetchPageBlocks(normId, 2);

  return {
    node,
    blocks: blocksRes.blocks,
    blocksHasMore: blocksRes.hasMore,
    blocksTruncated: blocksRes.truncated,
    databaseSchema,
  };
}

export async function fetchDatabaseDetail(databaseId: string): Promise<{
  database: UniverseDatabase;
  rows: UniverseNode[];
  hasMore: boolean;
  truncated: boolean;
}> {
  if (!isValidNotionId(databaseId)) {
    throw new NotionApiError(400, 'invalid_id', 'Identifiant de base Notion invalide.', 'Sélectionnez une base valide.');
  }
  const normId = normalizeNotionId(databaseId);
  const [db, queryRes] = await Promise.all([
    notionFetch<AnyRecord>(`/databases/${normId}`),
    queryAllDatabaseRows(normId),
  ]);

  const title = extractDatabaseTitle(db);
  const schema = mapDatabaseSchema(db);
  const databaseTitles = new Map([[normId, title]]);
  const databaseSchemas = new Map([[normId, schema]]);

  const rows = queryRes.rows
    .filter((r: AnyRecord) => !r.archived && !r.in_trash)
    .map((r: AnyRecord) => mapPageToNode(r, databaseTitles, databaseSchemas));

  const parent = extractParent(db.parent);
  return {
    database: {
      id: normId,
      title,
      icon: extractIcon(db.icon),
      url: typeof db.url === 'string' && isSafeHttpUrl(db.url) ? db.url : '',
      description: extractPlainText(db.description),
      lastEditedTime: String(db.last_edited_time || ''),
      parentType: parent.parentType,
      parentId: parent.parentId,
      properties: schema,
      rowCount: rows.length,
    },
    rows,
    hasMore: queryRes.hasMore,
    truncated: queryRes.truncated,
  };
}

export function buildNotionBlockPayload(input: { type: string; text: string; checked?: boolean; language?: string }): AnyRecord {
  const safeText = String(input.text ?? '').slice(0, 2000);
  const richText = safeText ? [{ type: 'text', text: { content: safeText } }] : [];

  switch (input.type) {
    case 'heading_1':
      return { object: 'block', type: 'heading_1', heading_1: { rich_text: richText } };
    case 'heading_2':
      return { object: 'block', type: 'heading_2', heading_2: { rich_text: richText } };
    case 'heading_3':
      return { object: 'block', type: 'heading_3', heading_3: { rich_text: richText } };
    case 'bulleted_list_item':
      return { object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: richText } };
    case 'numbered_list_item':
      return { object: 'block', type: 'numbered_list_item', numbered_list_item: { rich_text: richText } };
    case 'to_do':
      return { object: 'block', type: 'to_do', to_do: { rich_text: richText, checked: Boolean(input.checked) } };
    case 'quote':
      return { object: 'block', type: 'quote', quote: { rich_text: richText } };
    case 'callout':
      return { object: 'block', type: 'callout', callout: { rich_text: richText } };
    case 'code':
      return {
        object: 'block',
        type: 'code',
        code: {
          rich_text: richText,
          language: typeof input.language === 'string' && input.language.trim() ? input.language.trim() : 'plain text',
        },
      };
    case 'divider':
      return { object: 'block', type: 'divider', divider: {} };
    case 'paragraph':
    default:
      return { object: 'block', type: 'paragraph', paragraph: { rich_text: richText } };
  }
}

export function buildPropertyUpdatePayload(type: string, value: unknown): AnyRecord | null {
  switch (type) {
    case 'title':
      return { title: [{ type: 'text', text: { content: String(value ?? '').slice(0, 1000) } }] };
    case 'rich_text':
      return { rich_text: String(value ?? '') ? [{ type: 'text', text: { content: String(value).slice(0, 2000) } }] : [] };
    case 'select':
      return { select: value ? { name: String(value) } : null };
    case 'status':
      return { status: value ? { name: String(value) } : null };
    case 'multi_select': {
      const list = Array.isArray(value)
        ? value.map((v) => String(v).trim()).filter(Boolean)
        : String(value ?? '')
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean);
      return { multi_select: list.map((name) => ({ name })) };
    }
    case 'number': {
      const str = String(value ?? '').trim();
      if (!str) return { number: null };
      const num = Number(str);
      return Number.isFinite(num) ? { number: num } : null;
    }
    case 'checkbox':
      return { checkbox: Boolean(value) };
    case 'url': {
      const str = String(value ?? '').trim();
      if (!str) return { url: null };
      return isSafeHttpUrl(str) ? { url: str } : null;
    }
    case 'email': {
      const str = String(value ?? '').trim();
      return { email: str || null };
    }
    case 'phone_number': {
      const str = String(value ?? '').trim();
      return { phone_number: str || null };
    }
    case 'date': {
      if (value === null || value === undefined) return { date: null };
      if (typeof value === 'object') {
        const obj = value as { start?: unknown; end?: unknown; time_zone?: unknown };
        const start = typeof obj.start === 'string' ? obj.start.trim() : '';
        if (!start) return { date: null };
        const datePayload: AnyRecord = { start };
        if (typeof obj.end === 'string' && obj.end.trim()) {
          datePayload.end = obj.end.trim();
        } else if (obj.end === null) {
          datePayload.end = null;
        }
        if (typeof obj.time_zone === 'string' && obj.time_zone.trim()) {
          datePayload.time_zone = obj.time_zone.trim();
        }
        return { date: datePayload };
      }
      const raw = String(value).trim();
      if (!raw) return { date: null };
      const rangeMatch = raw.match(/^([^\s→.]+)\s*(?:→|\.\.|\/)\s*([^\s]+)$/);
      if (rangeMatch) {
        return { date: { start: rangeMatch[1].trim(), end: rangeMatch[2].trim() } };
      }
      return { date: { start: raw } };
    }
    case 'relation': {
      const ids = Array.isArray(value)
        ? value.map((v) => String(v).trim()).filter(isValidNotionId).map(normalizeNotionId)
        : [];
      return { relation: ids.map((id) => ({ id })) };
    }
    default:
      return null;
  }
}

export function mapBlockPublic(blk: AnyRecord): NotionBlockItem {
  return mapBlock(blk);
}

export async function searchNotionLivePaginated(
  query: string,
  options: { maxResults?: number; maxPages?: number } = {}
): Promise<{ results: UniverseNode[]; hasMore: boolean; truncated: boolean }> {
  const q = query.trim();
  if (!q) return { results: [], hasMore: false, truncated: false };

  const maxResults = Math.min(Math.max(Number(options.maxResults) || 50, 1), 200);
  const maxPages = Math.min(Math.max(Number(options.maxPages) || 4, 1), 10);
  const pageSize = Math.min(100, Math.max(25, maxResults));

  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  const rawItems: AnyRecord[] = [];
  let cursor: string | undefined;
  let hasMore = false;
  let truncated = false;

  for (let i = 0; i < maxPages; i++) {
    const body: AnyRecord = {
      query: q,
      page_size: pageSize,
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
    };
    if (cursor) body.start_cursor = cursor;
    const res = await notionFetch<AnyRecord>('/search', { method: 'POST', body });
    const items = Array.isArray(res.results) ? res.results : [];
    for (const item of items) {
      if (!item || typeof item.id !== 'string' || item.archived || item.in_trash) continue;
      const norm = normalizeNotionId(item.id);
      if (seenIds.has(norm)) continue;
      seenIds.add(norm);
      rawItems.push(item);
      if (rawItems.length >= maxResults) {
        hasMore = Boolean(res.has_more) || items.indexOf(item) < items.length - 1;
        truncated = hasMore;
        break;
      }
    }
    if (rawItems.length >= maxResults) break;

    hasMore = Boolean(res.has_more);
    if (!hasMore || typeof res.next_cursor !== 'string' || seenCursors.has(res.next_cursor)) {
      break;
    }
    seenCursors.add(res.next_cursor);
    cursor = res.next_cursor;
    if (i === maxPages - 1 && hasMore) {
      truncated = true;
    }
  }

  // Enrich page entries with database titles/schemas from cache or search results
  const databaseTitles = new Map<string, string>();
  const databaseSchemas = new Map<string, DatabaseSchemaProperty[]>();
  const cachedSnapshot = getCached<WorkspaceSnapshot>(WORKSPACE_CACHE_KEY);
  if (cachedSnapshot) {
    for (const db of cachedSnapshot.databases) {
      databaseTitles.set(db.id, db.title);
      databaseSchemas.set(db.id, db.properties);
    }
  }
  for (const item of rawItems) {
    if (item.object === 'database') {
      const id = normalizeNotionId(String(item.id));
      databaseTitles.set(id, extractDatabaseTitle(item));
      databaseSchemas.set(id, mapDatabaseSchema(item));
    }
  }

  const results = rawItems.map((item: AnyRecord) => {
    if (item.object === 'database') {
      const id = normalizeNotionId(String(item.id));
      const parent = extractParent(item.parent);
      return {
        id,
        kind: 'database' as const,
        title: databaseTitles.get(id) || extractDatabaseTitle(item),
        icon: extractIcon(item.icon),
        url: typeof item.url === 'string' && isSafeHttpUrl(item.url) ? item.url : '',
        parentType: parent.parentType,
        parentId: parent.parentId,
        databaseId: null,
        databaseTitle: null,
        createdTime: '',
        lastEditedTime: String(item.last_edited_time || ''),
        archived: false,
        tags: [],
        explicitDomainValue: null,
        properties: {},
        relationPropertyTargets: [],
      };
    }
    return mapPageToNode(item, databaseTitles, databaseSchemas);
  });

  return { results, hasMore, truncated };
}

export async function searchNotionLive(query: string): Promise<UniverseNode[]> {
  const { results } = await searchNotionLivePaginated(query, { maxResults: 50, maxPages: 3 });
  return results;
}

export async function createPageAndVerify(input: {
  parentType: 'database_id' | 'page_id';
  parentId: string;
  title: string;
  content?: string;
  domainPropertyName?: string;
  domainValue?: string;
  tagsPropertyName?: string;
  tags?: string[];
}): Promise<{
  id: string;
  url?: string;
  verified: boolean;
  verifyError?: string;
  detail?: Awaited<ReturnType<typeof fetchPageDetail>>;
}> {
  if (input.parentType !== 'database_id' && input.parentType !== 'page_id') {
    throw new NotionApiError(400, 'invalid_parent', 'Choisissez une page parente ou une base de données Notion.', '');
  }
  if (!isValidNotionId(String(input.parentId || ''))) {
    throw new NotionApiError(400, 'invalid_parent_id', 'Identifiant du parent Notion invalide.', '');
  }
  const cleanTitle = String(input.title || '').trim();
  if (!cleanTitle) {
    throw new NotionApiError(400, 'missing_title', 'Le titre de la page est obligatoire.', '');
  }

  const normParentId = normalizeNotionId(String(input.parentId));
  let titlePropName = 'title';
  const properties: Record<string, unknown> = {};

  if (input.parentType === 'database_id') {
    const db = await notionFetch<AnyRecord>(`/databases/${normParentId}`);
    const dbProps = db?.properties && typeof db.properties === 'object' ? db.properties : {};
    for (const [name, prop] of Object.entries(dbProps) as Array<[string, AnyRecord]>) {
      if (prop?.type === 'title') {
        titlePropName = name;
        break;
      }
    }
    if (input.domainPropertyName && input.domainValue && dbProps[input.domainPropertyName]) {
      const type = dbProps[input.domainPropertyName].type;
      const payload = buildPropertyUpdatePayload(type, input.domainValue);
      if (payload) properties[input.domainPropertyName] = payload;
    }
    if (input.tagsPropertyName && input.tags && dbProps[input.tagsPropertyName]?.type === 'multi_select') {
      const payload = buildPropertyUpdatePayload('multi_select', input.tags);
      if (payload) properties[input.tagsPropertyName] = payload;
    }
  }

  properties[titlePropName] = {
    title: [{ type: 'text', text: { content: cleanTitle.slice(0, 1000) } }],
  };

  const children: AnyRecord[] = [];
  if (typeof input.content === 'string' && input.content.trim()) {
    const lines = input.content.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean).slice(0, 20);
    for (const line of lines) {
      children.push(buildNotionBlockPayload({ type: 'paragraph', text: line }));
    }
  }

  const created = await notionFetch<AnyRecord>('/pages', {
    method: 'POST',
    body: {
      parent: input.parentType === 'database_id' ? { database_id: normParentId } : { page_id: normParentId },
      properties,
      ...(children.length > 0 ? { children } : {}),
    },
  });

  const createdId = normalizeNotionId(String(created.id));
  clearNotionCache();

  try {
    const detail = await fetchPageDetail(createdId);
    return {
      id: createdId,
      url: typeof created.url === 'string' ? created.url : detail.node.url,
      verified: true,
      detail,
    };
  } catch (err) {
    return {
      id: createdId,
      url: typeof created.url === 'string' ? created.url : undefined,
      verified: false,
      verifyError: err instanceof Error ? err.message : 'Relecture post-création impossible.',
    };
  }
}

export async function updatePageAndVerify(
  pageId: string,
  input: {
    title?: string;
    propertyUpdates?: Array<{ name: string; type: string; value: unknown }>;
  }
): Promise<Awaited<ReturnType<typeof fetchPageDetail>>> {
  if (!isValidNotionId(pageId)) {
    throw new NotionApiError(400, 'invalid_id', 'Identifiant de page invalide.', '');
  }
  const normId = normalizeNotionId(pageId);
  const properties: Record<string, unknown> = {};

  const needsExistingPage =
    typeof input.title === 'string' ||
    (Array.isArray(input.propertyUpdates) &&
      input.propertyUpdates.some((u) => u && u.type === 'date'));

  const existing = needsExistingPage ? await notionFetch<AnyRecord>(`/pages/${normId}`) : null;
  const existingProps =
    existing?.properties && typeof existing.properties === 'object'
      ? (existing.properties as Record<string, AnyRecord>)
      : {};

  if (typeof input.title === 'string') {
    const cleanTitle = input.title.trim();
    if (!cleanTitle) {
      throw new NotionApiError(400, 'invalid_title', 'Le titre ne peut pas être vide.', '');
    }
    let titleProp = 'title';
    for (const [name, prop] of Object.entries(existingProps)) {
      if (prop?.type === 'title') {
        titleProp = name;
        break;
      }
    }
    properties[titleProp] = buildPropertyUpdatePayload('title', cleanTitle);
  }

  if (Array.isArray(input.propertyUpdates)) {
    for (const upd of input.propertyUpdates) {
      if (!upd || typeof upd.name !== 'string' || typeof upd.type !== 'string') continue;

      let valueToBuild = upd.value;
      // Preserve existing date.end when updating only a start date string or object without explicit end
      if (upd.type === 'date') {
        const existingDate = existingProps[upd.name]?.date as { start?: string; end?: string | null } | undefined;
        if (existingDate?.end) {
          if (typeof upd.value === 'string') {
            const trimmed = upd.value.trim();
            const isExplicitRange = /^[^\s→.]+(?:\s*(?:→|\.\.|\/)\s*[^\s]+)$/.test(trimmed);
            if (trimmed && !isExplicitRange && trimmed <= existingDate.end) {
              valueToBuild = { start: trimmed, end: existingDate.end };
            }
          } else if (upd.value && typeof upd.value === 'object') {
            const obj = upd.value as { start?: unknown; end?: unknown; time_zone?: unknown };
            if (typeof obj.start === 'string' && obj.start.trim() && obj.end === undefined) {
              const startStr = obj.start.trim();
              if (startStr <= existingDate.end) {
                valueToBuild = { ...obj, start: startStr, end: existingDate.end };
              }
            }
          }
        }
      }

      const payload = buildPropertyUpdatePayload(upd.type, valueToBuild);
      if (payload === null) {
        throw new NotionApiError(400, 'invalid_property', `Valeur invalide pour la propriété "${upd.name}".`, '');
      }
      properties[upd.name] = payload;
    }
  }

  if (Object.keys(properties).length === 0) {
    throw new NotionApiError(400, 'no_changes', 'Aucune modification fournie.', '');
  }

  await notionFetch(`/pages/${normId}`, {
    method: 'PATCH',
    body: { properties },
  });

  clearNotionCache();
  return fetchPageDetail(normId);
}

export async function appendBlocksAndVerify(
  pageId: string,
  blocks: Array<{ type: string; text?: string; checked?: boolean; language?: string }>
): Promise<Awaited<ReturnType<typeof fetchPageDetail>>> {
  if (!isValidNotionId(pageId)) {
    throw new NotionApiError(400, 'invalid_id', 'Identifiant de page invalide.', '');
  }
  if (!Array.isArray(blocks) || blocks.length === 0) {
    throw new NotionApiError(400, 'missing_blocks', 'Fournissez au moins un bloc à ajouter.', '');
  }
  if (blocks.length > 20) {
    throw new NotionApiError(400, 'too_many_blocks', 'Maximum 20 blocs par requête.', '');
  }

  const children: AnyRecord[] = [];
  for (const blk of blocks) {
    const type = typeof blk?.type === 'string' ? blk.type : '';
    if (!isAllowedAppendBlockType(type)) {
      throw new NotionApiError(400, 'invalid_block_type', `Type de bloc non autorisé : "${type}".`, '');
    }
    children.push(
      buildNotionBlockPayload({
        type,
        text: typeof blk.text === 'string' ? blk.text : '',
        checked: Boolean(blk.checked),
        language: typeof blk.language === 'string' ? blk.language : undefined,
      })
    );
  }

  const normId = normalizeNotionId(pageId);
  await notionFetch(`/blocks/${normId}/children`, {
    method: 'PATCH',
    body: { children },
  });

  clearNotionCache();
  return fetchPageDetail(normId);
}
