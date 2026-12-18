import { eq, sql } from 'drizzle-orm';
import type { Db } from '#src/db/index.ts';
import { facebookPageCooldown } from '#src/db/schema.ts';

export async function getPageCooldown(db: Db, pageId: string): Promise<number> {
  const [row] = await db.select({ retryAt: facebookPageCooldown.retryAt })
    .from(facebookPageCooldown).where(eq(facebookPageCooldown.pageId, pageId));
  return row ? Math.max(0, row.retryAt.getTime() - Date.now()) : 0;
}

export async function extendPageCooldown(db: Db, pageId: string, delayMs: number): Promise<void> {
  await db.insert(facebookPageCooldown).values({ pageId, retryAt: new Date(Date.now() + delayMs) })
    .onConflictDoUpdate({
      target: facebookPageCooldown.pageId,
      set: { retryAt: sql`greatest(${facebookPageCooldown.retryAt}, excluded.retry_at)` },
    });
}
