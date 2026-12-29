import {
  DEFAULT_DOMAINS,
  UNCLASSIFIED_DOMAIN,
  type DomainConfig,
  type UniverseNode,
} from '../types/universe.ts';

const DOMAINS_STORAGE_KEY = 'ku:ui-domains:v1';

function normalize(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function loadStoredDomains(): DomainConfig[] {
  try {
    const raw = localStorage.getItem(DOMAINS_STORAGE_KEY);
    if (!raw) return DEFAULT_DOMAINS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_DOMAINS;
    return parsed
      .filter((d): d is DomainConfig => d && typeof d.id === 'string' && typeof d.label === 'string' && typeof d.color === 'string')
      .map((d) => ({
        id: d.id,
        label: d.label,
        color: d.color,
        keywords: Array.isArray(d.keywords) ? d.keywords.map(String) : [],
      }));
  } catch {
    return DEFAULT_DOMAINS;
  }
}

export function saveStoredDomains(domains: DomainConfig[]): void {
  try {
    localStorage.setItem(DOMAINS_STORAGE_KEY, JSON.stringify(domains));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Resolves the UI domain cluster for a Notion node.
 * Priority:
 * 1. Explicit Notion domain property value matching a domain label or keyword.
 * 2. Database title / multi-select tags matching domain keywords.
 * 3. Node title matching domain keywords.
 * Otherwise returns UNCLASSIFIED_DOMAIN (honest fallback).
 */
export function resolveNodeDomain(
  node: UniverseNode,
  domains: DomainConfig[],
  customOverrides?: Record<string, string>
): DomainConfig {
  if (customOverrides && customOverrides[node.id]) {
    const found = domains.find((d) => d.id === customOverrides[node.id]);
    if (found) return found;
  }

  const checkText = (text: string): DomainConfig | null => {
    const norm = normalize(text);
    if (!norm) return null;
    for (const domain of domains) {
      const labelNorm = normalize(domain.label);
      if (norm === labelNorm || norm.includes(labelNorm) || labelNorm.includes(norm)) {
        return domain;
      }
    }
    for (const domain of domains) {
      for (const kw of domain.keywords) {
        const kwNorm = normalize(kw);
        if (kwNorm && norm.includes(kwNorm)) {
          return domain;
        }
      }
    }
    return null;
  };

  if (node.explicitDomainValue) {
    const match = checkText(node.explicitDomainValue);
    if (match) return match;
  }

  if (node.databaseTitle) {
    const match = checkText(node.databaseTitle);
    if (match) return match;
  }

  for (const tag of node.tags) {
    const match = checkText(tag);
    if (match) return match;
  }

  const titleMatch = checkText(node.title);
  if (titleMatch) return titleMatch;

  return UNCLASSIFIED_DOMAIN;
}

export function formatRelativeDate(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const diffMs = Date.now() - date.getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return 'À l’instant';
  if (min < 60) return `Il y a ${min} min`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `Il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `Il y a ${days} j`;
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}
