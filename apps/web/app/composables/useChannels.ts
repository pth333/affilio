import type { ChannelOverviewParams } from '~/api/publish';
import type { MaybeRefOrGetter } from 'vue';

export function useChannels() {
  const request = useAsyncData('publish-channels', (_app, { signal }) => channelApi.list({ signal, silent: true }));
  const channels = computed(() => request.data.value?.items ?? []);
  const activeChannels = computed(() => channels.value.filter((channel) => !channel.archivedAt));
  return { ...request, channels, activeChannels };
}

export function useChannelOverview(key: string, query: () => ChannelOverviewParams) {
  const params = computed(query);
  const request = useAsyncData(key, (_app, { signal }) => channelApi.overview(params.value, { signal, silent: true }), {
    watch: [params],
  });

  useRealtimeEvents(() => { void request.refresh({ dedupe: 'defer' }); });

  return { ...request, channels: computed(() => request.data.value?.items ?? []) };
}

export function useChannelFilter(pageKey: MaybeRefOrGetter<string> = 'page') {
  const route = useRoute();
  const router = useRouter();

  return computed({
    get: () => typeof route.query.channel === 'string' && route.query.channel.length <= 64 ? route.query.channel : '',
    set: (channel: string) => {
      void router.replace({ query: { ...route.query, channel: channel || undefined, [toValue(pageKey)]: undefined } });
    },
  });
}
