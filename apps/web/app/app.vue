<script setup lang="ts">
// Áp dụng giao diện sáng/tối đã lưu ngay khi mở app.
useTheme();

// Tiêu đề tab lấy từ definePageMeta({ title }) của trang hiện tại.
const route = useRoute();
const pageTitle = computed(() => (typeof route.meta.title === 'string' ? route.meta.title : ''));
useHead({
  title: computed(() => (pageTitle.value ? `${pageTitle.value} · Affilio` : 'Affilio')),
});
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <AppMessage />
</template>
