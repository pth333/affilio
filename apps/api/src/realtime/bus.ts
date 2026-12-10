import type { RealtimeEvent } from '@affilio/core';

/**
 * Bus SSE trong tiến trình API: worker báo qua Postgres NOTIFY, API LISTEN rồi phát cho client
 * đang mở `/api/events` của đúng workspace. Nhiều instance API thì mỗi instance LISTEN riêng.
 */

type Listener = (event: RealtimeEvent) => void;

const listeners = new Map<string, Set<Listener>>();

/** Đăng ký nhận sự kiện theo workspace; trả hàm huỷ đăng ký. */
export function subscribeRealtime(workspaceId: string, listener: Listener): () => void {
  const set = listeners.get(workspaceId) ?? new Set<Listener>();
  set.add(listener);
  listeners.set(workspaceId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(workspaceId);
  };
}

export function publishRealtime(event: RealtimeEvent): void {
  for (const listener of listeners.get(event.workspaceId) ?? []) {
    try {
      listener(event);
    } catch {
      // Một client lỗi không được chặn các client khác.
    }
  }
}

export function realtimeSubscriberCount(): number {
  let total = 0;
  for (const set of listeners.values()) total += set.size;
  return total;
}
