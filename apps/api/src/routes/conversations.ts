import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createConversationSchema,
  sendMessageSchema,
  updateConversationSchema,
} from '@virallens/shared';
import { currentUser, requireAuth } from '../auth/middleware.js';
import { notFound, parseOrThrow } from '../http/errors.js';
import { idParam } from '../http/params.js';
import type { AnswerDeps } from '../chat/answer.js';
import { sendMessage } from '../chat/service.js';
import {
  deleteConversation,
  findConversation,
  insertConversation,
  listConversations,
  listMessages,
  ownsAllDocuments,
  patchConversation,
} from '../repos/conversations.js';

export function conversationsRouter(deps: AnswerDeps, opts: { chatRateLimit: number }): Router {
  const router = Router();
  const auth = requireAuth(deps.db);

  // Each question can cost several model calls; cap them per account, not per IP.
  const chatLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: opts.chatRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `chat:${currentUser(req).id}`,
    message: { error: "You're asking questions too quickly. Please wait a minute and try again." },
  });

  /** A scope may only name the user's own documents; anything else is "not found". */
  async function checkScope(userId: string, ids: string[] | null | undefined) {
    if (ids && !(await ownsAllDocuments(deps.db, userId, ids)))
      throw notFound('Document not found');
  }

  router.get('/conversations', auth, async (req, res) => {
    res.json({ conversations: await listConversations(deps.db, currentUser(req).id) });
  });

  router.post('/conversations', auth, async (req, res) => {
    const userId = currentUser(req).id;
    const input = parseOrThrow(createConversationSchema, req.body ?? {});
    await checkScope(userId, input.documentIds);
    res.status(201).json({ conversation: await insertConversation(deps.db, userId, input) });
  });

  router.get('/conversations/:id', auth, async (req, res) => {
    const userId = currentUser(req).id;
    const id = idParam(req, 'id');
    const conversation = await findConversation(deps.db, userId, id);
    if (!conversation) throw notFound('Conversation not found');
    res.json({
      conversation: { ...conversation, messages: await listMessages(deps.db, userId, id) },
    });
  });

  router.patch('/conversations/:id', auth, async (req, res) => {
    const userId = currentUser(req).id;
    const id = idParam(req, 'id');
    const input = parseOrThrow(updateConversationSchema, req.body ?? {});
    await checkScope(userId, input.documentIds);
    const conversation = await patchConversation(deps.db, userId, id, input);
    if (!conversation) throw notFound('Conversation not found');
    res.json({ conversation });
  });

  router.delete('/conversations/:id', auth, async (req, res) => {
    if (!(await deleteConversation(deps.db, currentUser(req).id, idParam(req, 'id'))))
      throw notFound('Conversation not found');
    res.status(204).end();
  });

  router.post('/conversations/:id/messages', auth, chatLimiter, async (req, res) => {
    const id = idParam(req, 'id');
    const { content } = parseOrThrow(sendMessageSchema, req.body ?? {});
    res.status(201).json(await sendMessage(deps, currentUser(req).id, id, content));
  });

  return router;
}
