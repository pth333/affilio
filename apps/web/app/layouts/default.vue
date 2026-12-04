<script setup lang="ts">
import { useReviewStore } from '~/stores/review';
import { useVideoCreateStore } from '~/stores/videoCreate';

const sidebarOpen = ref(false);
const videoCreate = useVideoCreateStore();
const reviewStore = useReviewStore();

function handleVideoCreated(count: number): void {
  videoCreate.markCreated(count);
  void reviewStore.refreshInbox();
}
</script>

<template>
  <div class="min-h-dvh">
    <AppSidebar :open="sidebarOpen" @close="sidebarOpen = false" />
    <div class="lg:pl-[240px]">
      <AppTopbar @menu="sidebarOpen = true" />
      <main class="mx-auto max-w-[1360px] px-4 py-7 md:px-8">
        <slot />
      </main>
    </div>

    <CreateVideoDialog :open="videoCreate.open" @close="videoCreate.hide" @created="handleVideoCreated" />
    <ConfirmDialog />
  </div>
</template>
