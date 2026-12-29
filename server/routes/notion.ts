import { Router, type Request, type Response } from 'express';
import {
  clearNotionCache,
  isValidNotionId,
  normalizeNotionId,
  NotionApiError,
  notionFetch,
} from '../notionClient.ts';
import {
  appendBlocksAndVerify,
  buildNotionBlockPayload,
  buildWorkspaceSnapshot,
  createPageAndVerify,
  fetchDatabaseDetail,
  fetchPageDetail,
  getConnectionStatus,
  isEditableBlockType,
  mapBlockPublic,
  searchNotionLivePaginated,
  updatePageAndVerify,
} from '../workspaceService.ts';

export const notionRouter = Router();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isOptionalBoundedString(value: unknown, maxLength: number): value is string | undefined {
  return value === undefined || (typeof value === 'string' && value.length <= maxLength);
}

function isStringArray(value: unknown, maxItems: number, maxLength: number): value is string[] {
  return Array.isArray(value) &&
    value.length <= maxItems &&
    value.every((item) => typeof item === 'string' && item.length <= maxLength);
}

interface PropertyUpdate {
  name: string;
  type: string;
  value: unknown;
}

function isPropertyUpdateArray(value: unknown): value is PropertyUpdate[] {
  return Array.isArray(value) &&
    value.length <= 50 &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.name === 'string' &&
        item.name.length <= 200 &&
        typeof item.type === 'string' &&
        item.type.length <= 64 &&
        Object.hasOwn(item, 'value')
    );
}

function badRequest(res: Response, message: string): void {
  res.status(400).json({ error: message, code: 'invalid_request' });
}

function sendError(res: Response, err: unknown): void {
  if (err instanceof NotionApiError) {
    res.status(err.status).json({ error: err.message, code: err.code, hint: err.hint });
    return;
  }
  res.status(500).json({ error: 'Erreur interne du serveur.', code: 'server_error' });
}

notionRouter.get('/status', async (_req: Request, res: Response) => {
  try {
    const status = await getConnectionStatus();
    res.json(status);
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.get('/workspace', async (req: Request, res: Response) => {
  try {
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
    const scanMentions = req.query.scanMentions === 'true' || req.query.scanMentions === '1';
    const snapshot = await buildWorkspaceSnapshot({ forceRefresh, scanMentions });
    res.json(snapshot);
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.get('/search', async (req: Request, res: Response) => {
  try {
    if (
      (req.query.q !== undefined && typeof req.query.q !== 'string') ||
      (req.query.limit !== undefined && typeof req.query.limit !== 'string')
    ) {
      badRequest(res, 'Paramètres de recherche invalides.');
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    if (q.length > 2000 || !Number.isInteger(limit) || limit < 1 || limit > 200) {
      badRequest(res, 'La recherche doit contenir au plus 2 000 caractères et une limite de 1 à 200 résultats.');
      return;
    }
    const result = await searchNotionLivePaginated(q, {
      maxResults: limit,
    });
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.get('/pages/:id', async (req: Request, res: Response) => {
  try {
    const detail = await fetchPageDetail(String(req.params.id));
    res.json(detail);
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.post('/pages', async (req: Request, res: Response) => {
  try {
    if (!isRecord(req.body)) {
      badRequest(res, 'Le corps de la requête doit être un objet JSON.');
      return;
    }
    const { parentType, parentId, title, content, domainPropertyName, domainValue, tagsPropertyName, tags } = req.body;
    if (
      (parentType !== 'database_id' && parentType !== 'page_id') ||
      typeof parentId !== 'string' ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 1000 ||
      !isOptionalBoundedString(content, 20_000) ||
      !isOptionalBoundedString(domainPropertyName, 200) ||
      !isOptionalBoundedString(domainValue, 200) ||
      !isOptionalBoundedString(tagsPropertyName, 200) ||
      (tags !== undefined && !isStringArray(tags, 50, 100))
    ) {
      badRequest(res, 'Les paramètres de création de page sont invalides.');
      return;
    }
    const result = await createPageAndVerify({
      parentType,
      parentId,
      title,
      content,
      domainPropertyName,
      domainValue,
      tagsPropertyName,
      tags,
    });
    res.status(201).json(result);
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.patch('/pages/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!isRecord(req.body)) {
      badRequest(res, 'Le corps de la requête doit être un objet JSON.');
      return;
    }
    const { title, propertyUpdates } = req.body;
    if (
      !isOptionalBoundedString(title, 1000) ||
      (propertyUpdates !== undefined && !isPropertyUpdateArray(propertyUpdates))
    ) {
      badRequest(res, 'Les paramètres de modification de page sont invalides.');
      return;
    }
    const updated = await updatePageAndVerify(id, { title, propertyUpdates });
    res.json(updated);
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.delete('/pages/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!isValidNotionId(id)) {
      res.status(400).json({ error: 'Identifiant de page invalide.' });
      return;
    }
    const confirmed = req.query.confirm === 'true' || req.body?.confirm === true;
    if (!confirmed) {
      res.status(400).json({ error: 'Confirmation requise pour archiver cette page Notion.' });
      return;
    }
    const normId = normalizeNotionId(id);
    const archivedRes = await notionFetch<Record<string, unknown>>(`/pages/${normId}`, {
      method: 'PATCH',
      body: { archived: true },
    });
    clearNotionCache();
    res.json({
      archived: true,
      verified: Boolean(archivedRes?.archived || archivedRes?.in_trash),
      id: normId,
    });
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.post('/pages/:id/blocks', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { type, text, checked, language, blocks } = req.body || {};
    const items = Array.isArray(blocks)
      ? blocks
      : [
          {
            type: typeof type === 'string' ? type : 'paragraph',
            text: typeof text === 'string' ? text : '',
            checked: Boolean(checked),
            language: typeof language === 'string' ? language : undefined,
          },
        ];
    const detail = await appendBlocksAndVerify(id, items);
    res.status(201).json(detail);
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.patch('/blocks/:blockId', async (req: Request, res: Response) => {
  try {
    const blockId = String(req.params.blockId);
    if (!isValidNotionId(blockId)) {
      res.status(400).json({ error: 'Identifiant de bloc invalide.' });
      return;
    }
    const { type, text, checked, language } = req.body || {};
    if (typeof type !== 'string' || !isEditableBlockType(type)) {
      res.status(400).json({
        error: `Type de bloc non modifiable : "${String(type || '')}".`,
        code: 'invalid_block_type',
      });
      return;
    }
    const normId = normalizeNotionId(blockId);
    const built = buildNotionBlockPayload({ type, text: typeof text === 'string' ? text : '', checked, language });
    const body = { [type]: built[type] };
    await notionFetch(`/blocks/${normId}`, {
      method: 'PATCH',
      body,
    });
    clearNotionCache();

    let block = undefined;
    let verified = false;
    try {
      const refetched = await notionFetch<Record<string, any>>(`/blocks/${normId}`);
      block = mapBlockPublic(refetched);
      verified = true;
    } catch {
      verified = false;
    }

    res.json({ updated: true, verified, id: normId, block });
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.delete('/blocks/:blockId', async (req: Request, res: Response) => {
  try {
    const blockId = String(req.params.blockId);
    if (!isValidNotionId(blockId)) {
      res.status(400).json({ error: 'Identifiant de bloc invalide.' });
      return;
    }
    const confirmed = req.query.confirm === 'true' || req.body?.confirm === true;
    if (!confirmed) {
      res.status(400).json({ error: 'Confirmation requise pour supprimer ce bloc Notion.' });
      return;
    }
    const normId = normalizeNotionId(blockId);
    const deleted = await notionFetch<Record<string, unknown>>(`/blocks/${normId}`, { method: 'DELETE' });
    clearNotionCache();
    res.json({
      deleted: true,
      verified: Boolean(deleted?.archived || deleted?.in_trash),
      id: normId,
    });
  } catch (err) {
    sendError(res, err);
  }
});

notionRouter.get('/databases/:id', async (req: Request, res: Response) => {
  try {
    const detail = await fetchDatabaseDetail(String(req.params.id));
    res.json(detail);
  } catch (err) {
    sendError(res, err);
  }
});
