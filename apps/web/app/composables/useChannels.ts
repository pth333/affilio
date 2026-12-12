import type { MaybeRefOrGetter } from 'vue';

export function useChannels() {
  const request = useAsyncData('publish-channels', (_app, { signal }) => channelApi.list({ signal, silent: true }));
  const channels = computed(() => request.data.value?.items ?? []);
  const activeChannels = computed(() => channels.value.filter((channel) => !channel.archivedAt));
  return { ...request, channels, activeChannels };
}

export function useChannelOverview(key: string, days?: MaybeRefOrGetter<number>) {
  const request = useAsyncData(key, (_app, { signal }) => channelApi.overview(toValue(days), { signal, silent: true }), {
    watch: days === undefined ? [] : [() => toValue(days)],
  });

  useRealtimeEvents(() => { void request.refresh({ dedupe: 'defer' }); });

  return { ...request, channels: computed(() => request.data.value?.items ?? []) };
}

export function useChannelFilter() {
  const route = useRoute();
  const router = useRouter();

  return computed({
    get: () => typeof route.query.channel === 'string' && route.query.channel.length <= 64 ? route.query.channel : '',
    set: (channel: string) => {
      void router.replace({ query: { ...route.query, channel: channel || undefined } });
    },
  });
}
