const cron = require('node-cron');
const pool = require('../config/database');
const logger = require('../utils/logger');
const MessageReminderService = require('../services/messageReminderService');
const NotificationService = require('../services/notification.service');
const { connection: queueConnection } = require('../utils/queue');

// Every 30 minutes, staggered from the marketplace inactivity notifier
// (*/30 on the same schedule would collide). 10 past the half hour.
const SCHEDULE = '10,40 * * * *';

const sendReminder = async (row) => {
  const senderLabel = row.sender_name || row.sender_username || 'Someone';
  const count = Number(row.unread_count) || 1;
  // Self-chat (you messaged yourself): label it "(you)" so it isn't mistaken
  // for someone else waiting on your reply.
  const isSelfReminder = row.sender_id === row.recipient_id;
  const label = isSelfReminder ? `${senderLabel} (you)` : senderLabel;
  const plural = count === 1 ? 'message' : 'messages';

  await NotificationService.send({
    type: 'message',
    priority: 'NORMAL',
    recipients: [row.recipient_id],
    data: {
      title: `You've got ${count} unread ${plural}!`,
      content: `Don't leave your conversations hanging. ${label} is waiting for your reply.`,
      url: `/messages/${row.chat_id}`,
      chatId: row.chat_id,
      unreadCount: String(count),
    },
  });
};

cron.schedule(SCHEDULE, async () => {
  // This is a read-then-write-elsewhere flow; no cross-row transaction is
  // needed for the SELECT. Using pool.query() directly avoids holding a
  // dedicated connection for the entire sweep (which causes pool exhaustion
  // when all 10 connections are busy servicing HTTP requests at cron time).
  let committed = false; // kept for compat; no longer used for rollback
  try {
    const [candidates] = await pool.query(
      `SELECT
         CASE WHEN pc.participant1_id = m.sender_id
              THEN pc.participant2_id
              ELSE pc.participant1_id END AS recipient_id,
         m.conversation_id               AS chat_id,
         m.sender_id                     AS sender_id,
         COUNT(*)                        AS unread_count,
         MIN(m.sent_at)                  AS oldest_unread_at,
         sender.username                 AS sender_username,
         sender.name                     AS sender_name,
         r.reminder_id,
         r.reminders_sent,
         r.last_reminded_at,
       r.unread_count                  AS recorded_unread_count
       FROM messages m
       JOIN personal_chats pc ON pc.chat_id = m.conversation_id
       JOIN users sender      ON sender.user_id = m.sender_id
       LEFT JOIN message_reminders r
              ON r.chat_id = m.conversation_id
             AND r.user_id = CASE WHEN pc.participant1_id = m.sender_id
                                  THEN pc.participant2_id
                                  ELSE pc.participant1_id END
       WHERE m.is_read = 0
          -- The recipient soft-deleted this chat: it is invisible in
          -- their list, so reminding them reports messages they cannot see.
          AND NOT (m.sender_id = pc.participant2_id AND pc.is_deleted_p1 = 1)
         AND NOT (m.sender_id = pc.participant1_id AND pc.is_deleted_p2 = 1)
       GROUP BY m.conversation_id, m.sender_id,
                CASE WHEN pc.participant1_id = m.sender_id
                     THEN pc.participant2_id
                     ELSE pc.participant1_id END,
                r.reminder_id
       HAVING MIN(m.sent_at) <= NOW() - INTERVAL ? HOUR
          AND COUNT(*) > 0
       ORDER BY oldest_unread_at ASC
       LIMIT ?`,
      [MessageReminderService.UNANSWERED_THRESHOLD_HOURS, MessageReminderService.BATCH_LIMIT]
    );

    let sent = 0;
    let cleared = 0;

    for (const row of candidates) {
      const chatId = row.chat_id;
      const recipientId = row.recipient_id;
      const unreadCount = Number(row.unread_count) || 0;

      // ── Cancellation checks ────────────────────────────────────────────
      if (unreadCount === 0) {
        // Read since the snapshot. Drop the row rather than marking it, so the
        // next unanswered stretch begins a fresh schedule.
        await MessageReminderService.clearReminder({ userId: recipientId, chatId });
        cleared += 1;
        continue;
      }

      // A reply means the user has engaged; the schedule restarts.
      if (await MessageReminderService.hasRepliedSinceOldestUnread(chatId, recipientId)) {
        await MessageReminderService.clearReminder({ userId: recipientId, chatId });
        cleared += 1;
        continue;
      }

      // ── Cadence checks ────────────────────────────────────────────────
      if (row.reminder_id) {
        const remindersSent = Number(row.reminders_sent) || 0;
        if (remindersSent >= MessageReminderService.MAX_REMINDERS_PER_CHAT) {
          // Already nudged as often as policy allows. Clear it so this
          // conversation can be reminded again after they return and new
          // messages arrive, but never badgered in between.
          // Only clear the row when the unread count CHANGED since the last
          // nudge (new messages arrived = a fresh stretch). Clearing
          // unconditionally re-arms the schedule on the very next sweep and
          // never stops while the same messages stay unread.
          if (Number(row.unread_count) !== Number(row.recorded_unread_count)) {
          await MessageReminderService.clearReminder({ userId: recipientId, chatId });
          cleared += 1;
          }
          continue;
        }
        const lastAt = new Date(row.last_reminded_at).getTime();
        const dueAt = lastAt + MessageReminderService.ESCALATION_INTERVAL_MINUTES * 60 * 1000;
        if (Date.now() < dueAt) continue; // too soon to escalate
      }

      // ── Deliver ────────────────────────────────────────────────────────
      // Atomic cross-instance claim BEFORE sending. Two instances running
      // the same cron second both read reminder_id IS NULL and both send —
      // the reminder row is written only AFTER the send, so it is not a lock.
      // The NX lock elects one sender; the loser skips to the next sweep.
      let lockKey = null;
      if (queueConnection) {
        lockKey = `msgreminder:lock:${recipientId}:${chatId}`;
        const claimed = await queueConnection.set(lockKey, '1', 'EX', 300, 'NX');
        if (claimed !== 'OK') continue; // another instance owns this send
      }

      try {
        await sendReminder(row);
        // Record only after a successful send, so a Failure is retried next
        // sweep instead of being counted as delivered.
        await MessageReminderService.recordReminder({
          userId: recipientId,
          chatId,
          unreadCount,
        });
        sent += 1;
      } catch (notifErr) {
        // Release the claim so a failed send retries on the next sweep.
        if (lockKey && queueConnection) {
          await queueConnection.del(lockKey).catch(() => {});
        }
        logger.error(
          `[messageReminder] failed to deliver reminder for user ${recipientId} in chat ${chatId}: ${notifErr.message}`
        );
      }
    }

    if (sent > 0 || cleared > 0) {
      logger.info(
        `[messageReminder] sweep done: ${sent} reminder(s) sent, ${cleared} schedule(s) cleared, ` +
        `${candidates.length} unanswered conversation(s) examined`
      );
    }
  } catch (error) {
    logger.error(`[messageReminder] sweep failed: ${error.message}`);
  } finally {
    // nothing to release — pool.query() manages its own connections
  }
});

logger.info('[messageReminder] worker scheduled (' + SCHEDULE + ')');

module.exports = { SCHEDULE };
