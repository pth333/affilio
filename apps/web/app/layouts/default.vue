<script setup lang="ts">
import { useReviewStore } from '~/stores/review';
import { useVideoCreateStore } from '~/stores/videoCreate';

const sidebarOpen = ref(false);
const route = useRoute();
const videoCreate = useVideoCreateStore();
const reviewStore = useReviewStore();

async function handleVideoCreated(count: number, showVideos = false): Promise<void> {
  videoCreate.markCreated(count);
  void reviewStore.refreshInbox();
  if (showVideos && route.path !== '/videos') await navigateTo('/videos');
}
</script>

<template>
  <div class="min-h-dvh">
    <AppSidebar :open="sidebarOpen" @close="sidebarOpen = false" />
    <div class="lg:pl-[240px]">
      <AppTopbar @menu="sidebarOpen = true" />
      <main class="mx-auto max-w-[1560px] px-4 py-7 md:px-8">
        <slot />
      </main>
    </div>

    <CreateVideoDialog :open="videoCreate.open" :preset="videoCreate.preset" @close="videoCreate.hide" @created="handleVideoCreated" />
    <ConfirmDialog />
  </div>
</template>
