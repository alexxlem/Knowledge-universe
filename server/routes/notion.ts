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

function sendError(res: Response, err: unknown): void {
  if (err instanceof NotionApiError) {
    res.status(err.status).json({ error: err.message, code: err.code, hint: err.hint });
    return;
  }
  const message = err instanceof Error ? err.message : 'Erreur interne du serveur.';
  res.status(500).json({ error: message, code: 'server_error' });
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
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const result = await searchNotionLivePaginated(q, {
      maxResults: Number.isFinite(limit) ? limit : 50,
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
    const { parentType, parentId, title, content, domainPropertyName, domainValue, tagsPropertyName, tags } = req.body || {};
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
    const { title, propertyUpdates } = req.body || {};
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
