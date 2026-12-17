<script setup lang="ts">
import { PLATFORMS, PLATFORM_LABEL, type Platform, type PublishChannel } from '~/types';

const props = defineProps<{ returnTo: '/channels' | '/publishing'; manualOpen?: boolean }>();
const emit = defineEmits<{ connected: [channel: PublishChannel] }>();
const busy = defineModel<boolean>('busy', { default: false });
const startingFacebook = ref(false);
const platform = ref<Platform>('tiktok');
const name = ref('');
const account = ref('');
const accessToken = ref('');
const platformId = useId();
const platformOptions = PLATFORMS.map((item) => ({ value: item, label: PLATFORM_LABEL[item] }));

async function connectFacebook(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  startingFacebook.value = true;
  try {
    const { url } = await channelApi.facebookStart(props.returnTo);
    window.location.assign(url);
  } catch {
    // Interceptor hiển thị lỗi từ API.
  } finally {
    busy.value = false;
    startingFacebook.value = false;
  }
}

async function connect(): Promise<void> {
  const channelName = name.value.trim();
  const token = accessToken.value.trim();
  if (!channelName || !token || busy.value) return;
  busy.value = true;
  try {
    const channel = await channelApi.connect({
      platform: platform.value,
      name: channelName,
      account: account.value.trim() || undefined,
      accessToken: token,
    });
    name.value = '';
    account.value = '';
    accessToken.value = '';
    message.success(`Đã kết nối kênh “${channel.name}”.`);
    emit('connected', channel);
  } catch {
    // Interceptor hiển thị lỗi từ API.
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="space-y-4">
    <button type="button" class="btn btn-primary w-full" :disabled="busy" @click="connectFacebook">
      <AppIcon :name="startingFacebook ? 'rotate-ccw' : 'link'" :size="16" :class="startingFacebook ? 'animate-spin' : ''" />
      {{ startingFacebook ? 'Đang mở Facebook…' : 'Kết nối Facebook' }}
    </button>

    <details :open="manualOpen" class="rounded-lg border border-line p-3">
      <summary class="cursor-pointer text-[0.9rem] font-semibold">Kết nối thủ công</summary>
      <form class="mt-3 grid gap-3" @submit.prevent="connect">
        <div>
          <label :for="platformId" class="form-label">Nền tảng</label>
          <AppSelect v-model="platform" :button-id="platformId" aria-label="Nền tảng" :options="platformOptions" class="w-full" :disabled="busy" />
        </div>
        <label>
          <span class="form-label">Tên kênh</span>
          <input v-model="name" class="field w-full" placeholder="Ví dụ: TikTok chính" maxlength="80" required :disabled="busy" />
        </label>
        <label>
          <span class="form-label">Tài khoản (tùy chọn)</span>
          <input v-model="account" class="field w-full" placeholder="@tentaikhoan" maxlength="80" :disabled="busy" />
        </label>
        <label>
          <span class="form-label">Access token</span>
          <input v-model="accessToken" class="field w-full" type="password" autocomplete="off" maxlength="4000" required :disabled="busy" />
        </label>
        <p class="text-[0.78rem] text-muted">Hiện hỗ trợ đăng trực tiếp lên Facebook.</p>
        <button type="submit" class="btn w-full" :disabled="busy || !name.trim() || !accessToken.trim()">
          <AppIcon name="plus" :size="16" /> {{ busy && !startingFacebook ? 'Đang kết nối…' : 'Thêm kênh' }}
        </button>
      </form>
    </details>
  </div>
</template>
