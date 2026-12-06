<script setup lang="ts">
// Select tự làm dùng chung toàn app: nút gọn + menu xổ có mô tả/check, không dùng <select> mặc định.
// Menu teleport ra body và định vị fixed để không bị cắt bởi card `overflow-hidden` hay modal.
export interface AppSelectOption {
  value: string | number;
  label: string;
  description?: string;
  disabled?: boolean;
}

const props = withDefaults(
  defineProps<{
    modelValue?: string | number | null;
    options: AppSelectOption[];
    placeholder?: string;
    disabled?: boolean;
    ariaLabel?: string;
    buttonId?: string;
    /** Class thêm cho nút (chiều cao, width…). */
    buttonClass?: string;
    /** Class thêm cho menu. */
    menuClass?: string;
  }>(),
  { modelValue: null, placeholder: 'Chọn…', disabled: false, ariaLabel: '', buttonId: undefined, buttonClass: '', menuClass: '' },
);

const emit = defineEmits<{
  'update:modelValue': [value: string | number];
  change: [value: string | number];
}>();

const root = ref<HTMLElement | null>(null);
const button = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);
const open = ref(false);
/** Vị trí menu (fixed) tính lại mỗi lần mở/scroll/resize. */
const position = ref({ top: 0, bottom: null as number | null, left: 0, minWidth: 0, maxHeight: 320 });

const selected = computed(() => {
  const value = props.modelValue;
  if (value === null || value === undefined) return null;
  return props.options.find((option) => String(option.value) === String(value)) ?? null;
});

/** Đặt menu dưới nút; không đủ chỗ thì lật lên trên và giới hạn chiều cao theo viewport. */
function placeMenu(): void {
  const rect = button.value?.getBoundingClientRect();
  if (!rect) return;
  const gap = 4;
  const edge = 12;
  const menuHeight = menu.value?.offsetHeight ?? 200;
  const spaceBelow = window.innerHeight - rect.bottom - edge;
  const spaceAbove = rect.top - edge;
  // Chỉ lật lên khi menu thật sự không vừa bên dưới. Menu ngắn vẫn mở xuống.
  const openUp = spaceBelow < Math.min(menuHeight, 240) && spaceAbove > spaceBelow;
  const maxHeight = Math.max(160, Math.min(340, openUp ? spaceAbove : spaceBelow));
  const left = Math.min(Math.max(edge, rect.left), Math.max(edge, window.innerWidth - Math.min(rect.width, 320) - edge));
  position.value = {
    // Khi lật lên, neo theo `bottom` để menu sát nút dù chiều cao thực nhỏ hơn maxHeight.
    top: openUp ? 0 : rect.bottom + gap,
    bottom: openUp ? window.innerHeight - rect.top + gap : null,
    left,
    minWidth: rect.width,
    maxHeight,
  };
}

async function toggle(): Promise<void> {
  if (props.disabled) return;
  open.value = !open.value;
  if (!open.value) return;
  await nextTick();
  placeMenu();
}

function close(): void {
  open.value = false;
}

function choose(option: AppSelectOption): void {
  if (option.disabled) return;
  close();
  if (String(option.value) === String(props.modelValue ?? '')) return;
  emit('update:modelValue', option.value);
  emit('change', option.value);
}

function onOutsideClick(event: MouseEvent): void {
  const target = event.target as Node;
  if (root.value?.contains(target) || menu.value?.contains(target)) return;
  close();
}

function onEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape' && open.value) close();
}

function onViewportChange(): void {
  if (open.value) placeMenu();
}

onMounted(() => {
  document.addEventListener('click', onOutsideClick);
  document.addEventListener('keydown', onEscape);
  window.addEventListener('resize', onViewportChange);
  // capture: bắt cả scroll của container con (bảng, sidebar…) để menu bám đúng nút.
  window.addEventListener('scroll', onViewportChange, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onOutsideClick);
  document.removeEventListener('keydown', onEscape);
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('scroll', onViewportChange, true);
});
</script>

<template>
  <div ref="root" class="relative">
    <button
      :id="props.buttonId"
      ref="button"
      type="button"
      class="field flex h-9 w-full items-center justify-between gap-2 px-3 text-left disabled:cursor-not-allowed disabled:opacity-60"
      :class="props.buttonClass"
      :disabled="props.disabled"
      :aria-label="props.ariaLabel || undefined"
      :aria-expanded="open"
      aria-haspopup="listbox"
      @click="toggle"
    >
      <span class="min-w-0 truncate" :class="selected ? '' : 'text-muted'">
        {{ selected?.label ?? props.placeholder }}
      </span>
      <AppIcon
        name="chevron-down"
        :size="15"
        class="shrink-0 text-muted transition-transform"
        :class="open ? 'rotate-180' : ''"
      />
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        ref="menu"
        class="fixed z-[60] w-max max-w-[min(360px,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-[0_18px_45px_-15px_#2c211c66]"
        :class="props.menuClass"
        :style="{
          top: position.bottom === null ? `${position.top}px` : 'auto',
          bottom: position.bottom === null ? 'auto' : `${position.bottom}px`,
          left: `${position.left}px`,
          minWidth: `${position.minWidth}px`,
          maxHeight: `${position.maxHeight}px`,
        }"
        role="listbox"
        :aria-label="props.ariaLabel || undefined"
      >
        <button
          v-for="option in props.options"
          :key="String(option.value)"
          type="button"
          class="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors disabled:opacity-50"
          :class="String(option.value) === String(props.modelValue ?? '') ? 'bg-primary-soft/70' : 'hover:bg-hover'"
          role="option"
          :disabled="option.disabled"
          :aria-selected="String(option.value) === String(props.modelValue ?? '')"
          @click="choose(option)"
        >
          <span class="mt-0.5 grid size-4 shrink-0 place-items-center text-primary">
            <AppIcon v-if="String(option.value) === String(props.modelValue ?? '')" name="check" :size="14" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block text-[0.83rem] font-medium">{{ option.label }}</span>
            <span v-if="option.description" class="mt-0.5 block text-[0.72rem] leading-snug text-muted">
              {{ option.description }}
            </span>
          </span>
        </button>
        <p v-if="props.options.length === 0" class="px-3 py-2 text-[0.82rem] text-muted">Không có lựa chọn</p>
      </div>
    </Teleport>
  </div>
</template>
