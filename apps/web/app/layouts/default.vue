<script setup lang="ts">
import { useReviewStore } from '~/stores/review';
import { useVideoCreateStore } from '~/stores/videoCreate';

const sidebarOpen = ref(false);
const route = useRoute();
const fitViewport = computed(() => route.meta.fitViewport === true);
const videoCreate = useVideoCreateStore();
const reviewStore = useReviewStore();

async function handleVideoCreated(count: number, showVideos = false, batchId?: string): Promise<void> {
  videoCreate.markCreated(count);
  void reviewStore.refreshInbox();
  if (batchId) await navigateTo({ path: '/videos/batches', query: { batch: batchId } });
  else if (showVideos && route.path !== '/videos') await navigateTo('/videos');
}
</script>

<template>
  <div class="min-h-dvh">
    <AppSidebar :open="sidebarOpen" @close="sidebarOpen = false" />
    <div class="lg:pl-[240px]" :class="fitViewport && 'xl:flex xl:h-dvh xl:min-h-[580px] xl:flex-col'">
      <AppTopbar class="shrink-0" @menu="sidebarOpen = true" />
      <main
        class="mx-auto w-full max-w-[1560px] px-4 md:px-8"
        :class="fitViewport ? 'py-4 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col' : 'py-7'"
      >
        <slot />
      </main>
    </div>

    <CreateVideoDialog :open="videoCreate.open" :preset="videoCreate.preset" @close="videoCreate.hide" @created="handleVideoCreated" />
    <ConfirmDialog />
  </div>
</template>
