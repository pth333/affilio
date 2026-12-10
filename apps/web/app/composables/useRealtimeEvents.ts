import type { RealtimeEvent } from '~/types';

/**
 * Kết nối SSE `/api/events`: worker/API đổi trạng thái video hoặc publication là client nhận ngay,
 * thay cho polling định kỳ. EventSource tự reconnect; mở lại trang luôn đồng bộ lại toàn bộ.
 */
export function useRealtimeEvents(onEvent: (event: RealtimeEvent) => void): { close: () => void } {
  let source: EventSource | null = null;

  const handle = (message: MessageEvent<string>): void => {
    try {
      const parsed = JSON.parse(message.data) as RealtimeEvent;
      if (parsed.type === 'video' || parsed.type === 'publication') onEvent(parsed);
    } catch {
      // Payload lạ thì bỏ qua, không làm sập luồng.
    }
  };

  onMounted(() => {
    source = new EventSource('/api/events');
    source.addEventListener('video', handle as EventListener);
    source.addEventListener('publication', handle as EventListener);
  });

  onBeforeUnmount(() => {
    source?.close();
    source = null;
  });

  return {
    close: () => {
      source?.close();
      source = null;
    },
  };
}
