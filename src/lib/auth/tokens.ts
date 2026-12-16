import type { AuthToken, Database } from "@/lib/types";
import { newId, randomToken, sha256 } from "@/lib/crypto";

export function issueToken(db: Database, userId: string, type: AuthToken["type"], hours: number) {
  const token = randomToken(32);
  db.tokens = db.tokens.filter((t) => !(t.userId === userId && t.type === type && !t.usedAt));
  db.tokens.push({
    id: newId("tok"), type, userId, tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + hours * 3600_000).toISOString(), usedAt: null, createdAt: new Date().toISOString(),
  });
  return token;
}

export function findValidToken(db: Database, token: string, type: AuthToken["type"]) {
  const hash = sha256(token);
  const t = db.tokens.find((x) => x.tokenHash === hash && x.type === type);
  if (!t || t.usedAt || new Date(t.expiresAt).getTime() < Date.now()) return null;
  return t;
}
