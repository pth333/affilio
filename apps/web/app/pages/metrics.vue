<script setup lang="ts">
definePageMeta({
  middleware(to) {
    const { page, ...query } = to.query;
    return navigateTo({ path: '/publishing', query: { ...query, tab: 'metrics', metricsPage: query.metricsPage ?? page } }, { replace: true });
  },
});
</script>

<template>
  <div />
</template>
