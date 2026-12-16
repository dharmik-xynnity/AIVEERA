import type { Database } from "@/lib/types";
import { newId } from "@/lib/crypto";
import { sqlQuery } from "@/lib/db/postgres";

/**
 * In-app messages for one person (user_notifications, AV-75). They are written in the same transaction as the change
 * that causes them and read with SQL; they are not part of the in-memory model.
 * The title is English and translated when shown; the detail holds names and IDs.
 */
export interface UserNotification {
  id: string;
  kind: string;
  title: string;
  detail: string;
  href: string | null;
  createdAt: string;
  readAt: string | null;
}

export function notifyUsersTx(
  db: Database,
  userIds: string[],
  message: { organizationId: string | null; kind: string; title: string; detail: string; href: string | null },
) {
  const now = new Date().toISOString();
  for (const userId of new Set(userIds)) {
    if (!db.users.some((user) => user.id === userId)) continue;
    db.sql.push({
      text: "INSERT INTO user_notifications (id, user_id, organization_id, kind, title, detail, href, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      params: [newId("ntf"), userId, message.organizationId, message.kind, message.title.slice(0, 200), message.detail.slice(0, 500), message.href, now],
    });
  }
}

/** The latest messages of a user in one organization (and messages not tied to an organization). */
export async function userNotifications(userId: string, organizationId: string | null, limit = 20): Promise<UserNotification[]> {
  const res = await sqlQuery(
    `SELECT id, kind, title, detail, href, created_at, read_at FROM user_notifications
     WHERE user_id = $1 AND deleted_at IS NULL AND (organization_id IS NULL OR organization_id = $2)
     ORDER BY created_at DESC, id DESC LIMIT $3`,
    [userId, organizationId, limit],
  );
  return res.rows.map((row) => ({
    id: row.id, kind: row.kind, title: row.title, detail: row.detail ?? "", href: row.href,
    createdAt: new Date(row.created_at).toISOString(), readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
  }));
}

export async function markNotificationsRead(userId: string, organizationId: string | null) {
  await sqlQuery(
    "UPDATE user_notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND deleted_at IS NULL AND (organization_id IS NULL OR organization_id = $2)",
    [userId, organizationId],
  );
}
