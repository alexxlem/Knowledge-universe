export type NodeKind = 'page' | 'database';

export type EdgeOrigin =
  | 'explicit_relation'
  | 'explicit_parent'
  | 'explicit_mention'
  | 'computed_domain'
  | 'computed_tag'
  | 'ai_suggested';

export type EdgeCategory = 'explicit' | 'computed' | 'ai';

export interface DomainConfig {
  id: string;
  label: string;
  color: string;
  keywords: string[];
  description?: string;
}

export const DEFAULT_DOMAINS: DomainConfig[] = [
  {
    id: 'scolarite',
    label: 'Scolarité et orientation',
    color: '#60A5FA',
    keywords: ['scolarit', 'école', 'ecole', 'cours', 'étude', 'etude', 'orientation', 'master', 'licence', 'université', 'universite', 'examen', 'révision', 'revision', 'cv', 'stage', 'alternance', 'diplôme', 'diplome'],
  },
  {
    id: 'tech-ia',
    label: 'Technologie et IA',
    color: '#A78BFA',
    keywords: ['tech', 'ia', 'ai', 'llm', 'gpt', 'claude', 'gemini', 'code', 'dev', 'api', 'python', 'javascript', 'typescript', 'react', 'automatisation', 'prompt', 'data', 'software', 'logiciel'],
  },
  {
    id: 'creation',
    label: 'Création',
    color: '#F472B6',
    keywords: ['création', 'creation', 'design', 'art', 'vidéo', 'video', 'photo', 'musique', 'écriture', 'ecriture', 'contenu', 'youtube', 'figma', 'idée', 'idee', 'studio', 'brand'],
  },
  {
    id: 'documents',
    label: 'Documents',
    color: '#38BDF8',
    keywords: ['document', 'admin', 'administratif', 'contrat', 'facture', 'dossier', 'ressource', 'référence', 'reference', 'template', 'modèle', 'modele', 'archive', 'guide', 'note'],
  },
  {
    id: 'vie-quotidienne',
    label: 'Vie quotidienne',
    color: '#34D399',
    keywords: ['vie', 'quotidien', 'santé', 'sante', 'sport', 'finance', 'budget', 'voyage', 'routine', 'habitude', 'maison', 'recette', 'courses', 'perso', 'personnel', 'objectif'],
  },
  {
    id: 'projets',
    label: 'Projets',
    color: '#FBBF24',
    keywords: ['projet', 'roadmap', 'sprint', 'lancement', 'produit', 'startup', 'client', 'backlog', 'plan', 'initiative', 'tâche', 'tache', 'task'],
  },
];

export const UNCLASSIFIED_DOMAIN: DomainConfig = {
  id: 'unclassified',
  label: 'Non classé',
  color: '#94A3B8',
  keywords: [],
};

export interface NotionPropertySummary {
  name: string;
  type: string;
  value: string;
  raw?: unknown;
  options?: Array<{ id?: string; name: string; color?: string }>;
  relationIds?: string[];
  editable: boolean;
}

export interface UniverseNode {
  id: string;
  kind: NodeKind;
  title: string;
  icon: string | null;
  url: string;
  parentType: 'database_id' | 'page_id' | 'workspace' | 'block_id' | 'unknown';
  parentId: string | null;
  databaseId: string | null;
  databaseTitle: string | null;
  createdTime: string;
  lastEditedTime: string;
  archived: boolean;
  tags: string[];
  explicitDomainValue: string | null;
  properties: Record<string, NotionPropertySummary>;
  relationPropertyTargets: Array<{ propertyName: string; targetIds: string[] }>;
}

export interface UniverseEdge {
  id: string;
  source: string;
  target: string;
  origin: EdgeOrigin;
  category: EdgeCategory;
  label: string;
  weight: number;
}

export interface DatabaseSchemaProperty {
  id: string;
  name: string;
  type: string;
  options?: Array<{ id?: string; name: string; color?: string }>;
  relationDatabaseId?: string;
}

export interface UniverseDatabase {
  id: string;
  title: string;
  icon: string | null;
  url: string;
  description: string;
  lastEditedTime: string;
  parentType: string;
  parentId: string | null;
  properties: DatabaseSchemaProperty[];
  rowCount: number;
}

export interface ConnectionStatus {
  configured: boolean;
  connected: boolean;
  apiVersion: string;
  domainPropertyHint: string | null;
  botName?: string;
  workspaceName?: string;
  botId?: string;
  error?: {
    code: string;
    message: string;
    hint: string;
  };
}

export interface WorkspaceSnapshot {
  status: ConnectionStatus;
  syncedAt: string;
  nodes: UniverseNode[];
  databases: UniverseDatabase[];
  edges: UniverseEdge[];
  limits: {
    pagesTruncated: boolean;
    totalPagesLoaded: number;
    totalDatabasesLoaded: number;
    mentionsScanned: boolean;
    mentionsScannedCount: number;
    notices: string[];
  };
}

export interface RichTextSpan {
  type: string;
  plainText: string;
  href: string | null;
  bold: boolean;
  italic: boolean;
  strikethrough: boolean;
  underline: boolean;
  code: boolean;
  color: string;
  mentionPageId?: string;
}

export interface NotionBlockItem {
  id: string;
  type: string;
  text: string;
  richText: RichTextSpan[];
  checked?: boolean;
  language?: string;
  url?: string;
  caption?: string;
  hasChildren: boolean;
  icon?: string | null;
  linkedPageId?: string;
  editable: boolean;
  children?: NotionBlockItem[];
}

export interface PageDetailResponse {
  node: UniverseNode;
  blocks: NotionBlockItem[];
  blocksHasMore: boolean;
  blocksTruncated: boolean;
  databaseSchema: DatabaseSchemaProperty[] | null;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  hint?: string;
}
