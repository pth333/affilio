import type { WatchSource } from 'vue';
import type { PagedItems } from '~/types';
import { createLatestRequest } from '~/utils/latestRequest';

export function parsePageNumber(value: unknown): number {
  const page = Number(value);
  return typeof value === 'string' && /^\d+$/.test(value) && Number.isInteger(page) && page >= 1 && page <= 2_147_483_647
    ? page : 1;
}

export function useRoutePage(key = 'page') {
  const route = useRoute();
  const router = useRouter();
  return computed({
    get: () => parsePageNumber(route.query[key]),
    set: (page: number) => {
      void router.push({ query: { ...route.query, [key]: page > 1 ? String(page) : undefined } });
    },
  });
}

export function useServerPage<T>(
  page: WatchSource<number>,
  fetchPage: (page: number, silent: boolean) => Promise<PagedItems<T>>,
  filters: WatchSource[] = [],
  onLoaded?: (items: T[], previous: T[]) => void,
) {
  const items = shallowRef<T[]>([]);
  const pagination = shallowRef<PagedItems<T>['pagination']>();
  const loading = ref(false);
  const failed = ref(false);
  const request = createLatestRequest();

  async function refresh(silent = false): Promise<void> {
    const latest = request.begin();
    loading.value = true;
    failed.value = false;
    try {
      const result = await fetchPage(toValue(page), silent);
      if (!latest()) return;
      onLoaded?.(result.items, items.value);
      items.value = result.items;
      pagination.value = result.pagination;
    } catch {
      if (latest()) failed.value = true;
    } finally {
      if (latest()) loading.value = false;
    }
  }

  watch([page, ...filters], () => { void refresh(); }, { immediate: true });
  onScopeDispose(request.invalidate);
  return { items, pagination, loading, failed, refresh };
}
