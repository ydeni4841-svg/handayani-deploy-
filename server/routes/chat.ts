import type { RequestHandler, Router } from 'express';
import { makeId } from '../store.ts';
import { requireAuth, type AuthedRequest } from '../security.ts';
import { getProfilePhotoUrl } from '../presenters.ts';
import { HttpError, handle } from './http.ts';
import { findCustomerByUserId, findEmployeeByUserId } from '../repositories/accounts.ts';
import { insertNotifications } from '../repositories/crm.ts';
import { selectRows, writeRow } from '../neon-store.ts';
import { runSqlRead, runSqlWrite } from './sql-runner.ts';
import type { ChatConversation, ChatMessage } from '../../src/shared/types.ts';
import type { SqlExecutor } from '../db/sql.ts';

/**
 * Tahap 5a migrasi SQL — chat internal Konsumen ↔ Marketing PJ, serta tandai notifikasi dibaca.
 * Kontrak API tidak berubah.
 */

export interface ChatRouteDeps {
  requirePegawaiPermission: (permission: string) => RequestHandler;
}

/** Foto profil per user id (hanya user yang punya foto). */
async function photoUrlsFor(db: SqlExecutor, userIds: Array<string | undefined>): Promise<Map<string, string | null>> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  const users = ids.length ? await selectRows(db, 'hck_users', { where: 'id = ANY($1::text[])', params: [ids] }) : [];
  return new Map(users.map((user) => [user.id, getProfilePhotoUrl(user)]));
}

/** Percakapan yang boleh diakses: Admin semua, Pegawai miliknya, Konsumen miliknya. */
async function assertConversationAccess(db: SqlExecutor, req: AuthedRequest, conversation: ChatConversation): Promise<void> {
  const role = req.session!.role;
  if (role === 'ADMIN') return;
  if (role === 'PEGAWAI' && (await findEmployeeByUserId(db, req.session!.userId))?.id === conversation.employeeId) return;
  if (role === 'KONSUMEN' && (await findCustomerByUserId(db, req.session!.userId))?.id === conversation.customerId) return;
  throw new HttpError(403, 'Akses percakapan ditolak.');
}

async function findConversation(db: SqlExecutor, id: string, forUpdate = false): Promise<ChatConversation> {
  const [conversation] = await selectRows(db, 'hck_chat_conversations', { where: 'id = $1', params: [id], forUpdate });
  if (!conversation) throw new HttpError(404, 'Percakapan tidak ditemukan.');
  return conversation;
}

export function registerChatRoutes(router: Router, deps: ChatRouteDeps): void {
  const chatAccess = [requireAuth, deps.requirePegawaiPermission('chat_assigned_customers')];

  // ---------------------------------------------------------------- Notifikasi dibaca
  const markNotificationsRead = handle(async (req, res) => {
    const notificationId = typeof req.body?.notificationId === 'string' ? req.body.notificationId : '';
    await runSqlWrite(async (tx) => {
      if (notificationId) {
        const own = await selectRows(tx, 'hck_notifications', { where: 'id = $1 AND user_id = $2', params: [notificationId, req.session!.userId] });
        if (own.length === 0) throw new HttpError(404, 'Notifikasi tidak ditemukan.');
      }
      await tx.query(
        `UPDATE hck_notifications SET is_read = true
         WHERE user_id = $1 AND NOT is_read ${notificationId ? 'AND id = $2' : ''}
         RETURNING id`,
        notificationId ? [req.session!.userId, notificationId] : [req.session!.userId]
      );
      return { };
    });
    res.json({ ok: true });
  });
  router.post('/notifications/read', requireAuth, markNotificationsRead);
  router.post('/konsumen/notifications/read', requireAuth, markNotificationsRead);

  // ---------------------------------------------------------------- Daftar percakapan
  router.get('/chat/conversations', ...chatAccess, handle(async (req, res) => {
    const conversations = await runSqlRead(async (db) => {
      const role = req.session!.role;
      let list: ChatConversation[] = [];
      if (role === 'ADMIN') {
        list = await selectRows(db, 'hck_chat_conversations', { orderBy: 'last_message_at DESC' });
      } else if (role === 'PEGAWAI') {
        const employee = await findEmployeeByUserId(db, req.session!.userId);
        list = employee ? await selectRows(db, 'hck_chat_conversations', { where: 'employee_id = $1', params: [employee.id], orderBy: 'last_message_at DESC' }) : [];
      } else if (role === 'KONSUMEN') {
        const customer = await findCustomerByUserId(db, req.session!.userId);
        list = customer ? await selectRows(db, 'hck_chat_conversations', { where: 'customer_id = $1', params: [customer.id], orderBy: 'last_message_at DESC' }) : [];
      }
      if (list.length === 0) return [];
      const employees = await selectRows(db, 'hck_employees', { where: 'id = ANY($1::text[])', params: [[...new Set(list.map((c) => c.employeeId))]] });
      const customers = await selectRows(db, 'hck_customers', { where: 'id = ANY($1::text[])', params: [[...new Set(list.map((c) => c.customerId))]] });
      const photos = await photoUrlsFor(db, [...employees.map((e) => e.userId), ...customers.map((c) => c.userId)]);
      return list.map((conversation) => {
        const employee = employees.find((entry) => entry.id === conversation.employeeId);
        const customer = customers.find((entry) => entry.id === conversation.customerId);
        return {
          ...conversation,
          employeePhotoUrl: (employee && photos.get(employee.userId)) ?? null,
          customerPhotoUrl: (customer?.userId && photos.get(customer.userId)) ?? null,
        };
      });
    });
    res.json({ conversations });
  }));

  // ---------------------------------------------------------------- Pesan (membaca = menandai pesan lawan bicara sudah dibaca)
  router.get('/chat/conversations/:id/messages', ...chatAccess, handle(async (req, res) => {
    const messages = await runSqlWrite(async (tx) => {
      const conversation = await findConversation(tx, req.params.id);
      await assertConversationAccess(tx, req, conversation);
      await tx.query(
        'UPDATE hck_chat_messages SET is_read = true WHERE conversation_id = $1 AND sender_user_id <> $2 AND NOT is_read RETURNING id',
        [conversation.id, req.session!.userId]
      );
      const stored = await selectRows(tx, 'hck_chat_messages', { where: 'conversation_id = $1', params: [conversation.id], orderBy: 'created_at ASC' });
      const photos = await photoUrlsFor(tx, stored.map((message) => message.senderUserId));
      return {
        list: stored.map((message) => ({ ...message, senderPhotoUrl: photos.get(message.senderUserId) ?? null })),
      };
    });
    res.json({ messages: messages.list });
  }));

  router.post('/chat/conversations/:id/messages', ...chatAccess, handle(async (req, res) => {
    const { message } = (req.body || {}) as { message?: unknown };
    const result = await runSqlWrite(async (tx) => {
      // Kunci percakapan: pratinjau "pesan terakhir" konsisten bila dua pesan terkirim bersamaan.
      const conversation = await findConversation(tx, req.params.id, true);
      await assertConversationAccess(tx, req, conversation);
      if (typeof message !== 'string' || !message.trim()) throw new HttpError(400, 'Pesan tidak boleh kosong.');
      const now = new Date().toISOString();
      const msg: ChatMessage = {
        id: makeId('msg'),
        conversationId: conversation.id,
        senderUserId: req.session!.userId,
        senderName: req.session!.name,
        senderRole: req.session!.role,
        message: message.trim().slice(0, 1500),
        isRead: false,
        createdAt: now,
      };
      await writeRow(tx, 'hck_chat_messages', msg);
      await writeRow(tx, 'hck_chat_conversations', { ...conversation, lastMessageAt: now, lastMessagePreview: msg.message.slice(0, 90) });

      // Beri tahu pihak lawan bicara.
      const [targetCustomer] = await selectRows(tx, 'hck_customers', { where: 'id = $1', params: [conversation.customerId] });
      const [targetEmployee] = await selectRows(tx, 'hck_employees', { where: 'id = $1', params: [conversation.employeeId] });
      const recipientUserId = req.session!.role === 'KONSUMEN' ? targetEmployee?.userId : targetCustomer?.userId;
      if (recipientUserId) {
        await insertNotifications(tx, [{
          userId: recipientUserId,
          title: `Pesan Baru dari ${req.session!.name}`,
          message: msg.message.slice(0, 100),
          category: 'CHAT',
          link: req.session!.role === 'KONSUMEN' ? '/pegawai/chat' : '/konsumen/chat',
          createdAt: now,
        }]);
      }
      const photos = await photoUrlsFor(tx, [req.session!.userId]);
      return {
        message: { ...msg, senderPhotoUrl: photos.get(req.session!.userId) ?? null },
      };
    });
    res.status(201).json({ message: result.message });
  }));
}
