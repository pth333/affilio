<script setup lang="ts">
const props = defineProps<{ open: boolean; title: string; busy?: boolean }>();
const emit = defineEmits<{ close: [] }>();

const panel = ref<HTMLElement | null>(null);
let modalId: number | null = null;

function requestClose(): void {
  if (props.open && !props.busy) emit('close');
}

function handleEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape' && modalId !== null && isTopModal(modalId)) requestClose();
}

watch(() => props.open, async (open) => {
  if (open) {
    modalId = pushModal();
    await nextTick();
    panel.value?.focus();
  } else if (modalId !== null) {
    popModal(modalId);
    modalId = null;
  }
}, { immediate: true });

onMounted(() => window.addEventListener('keydown', handleEscape));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleEscape);
  if (modalId !== null) popModal(modalId);
});
</script>

<template>
  <Teleport to="body">
    <Transition enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition-opacity duration-200" leave-active-class="transition-opacity duration-200">
      <div v-if="open" class="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" @click="requestClose" />
    </Transition>
    <Transition
      enter-from-class="translate-x-full"
      leave-to-class="translate-x-full"
      enter-active-class="transition-transform duration-300 ease-out"
      leave-active-class="transition-transform duration-200 ease-in"
    >
      <aside
        v-if="open"
        ref="panel"
        class="fixed inset-y-0 right-0 z-50 flex w-full max-w-[440px] flex-col border-l border-line bg-surface shadow-2xl outline-none"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        tabindex="-1"
      >
        <header class="border-b border-line px-6 pt-6 pb-5">
          <div class="flex items-start gap-3">
            <slot name="heading">
              <h2 class="min-w-0 flex-1 truncate text-[1.2rem] font-bold tracking-[-0.01em]">{{ title }}</h2>
            </slot>
            <button type="button" class="icon-btn -mt-1 -mr-2" aria-label="Đóng" :disabled="busy" @click="requestClose">
              <AppIcon name="x" :size="18" />
            </button>
          </div>
          <slot name="header-details" />
        </header>

        <div class="flex-1 overflow-y-auto px-6 py-5">
          <slot />
        </div>

        <footer v-if="$slots.footer" class="border-t border-line px-6 py-3 text-[0.8rem] text-muted">
          <slot name="footer" />
        </footer>
      </aside>
    </Transition>
  </Teleport>
</template>
