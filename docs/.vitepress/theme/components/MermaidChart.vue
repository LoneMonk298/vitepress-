<template>
  <div ref="root" class="mma"></div>
</template>

<script setup lang="ts">
import { ref, onMounted, watch } from 'vue'
import { useData } from 'vitepress'

const props = defineProps<{ code: string }>()
const { isDark } = useData()
const root = ref<HTMLElement | null>(null)

async function draw() {
  if (!root.value) return
  const mermaid = (await import('mermaid')).default
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    theme: isDark.value ? 'dark' : 'neutral',
    flowchart: { useMaxWidth: true, htmlLabels: true, curve: 'basis' },
  })
  const id = 'mma' + Math.random().toString(36).slice(2)
  try {
    const { svg } = await mermaid.render(id, props.code)
    root.value.innerHTML = svg
    root.value.querySelectorAll('a').forEach((a) => {
      const h = a.getAttribute('xlink:href') || a.getAttribute('href') || ''
      if (h.startsWith('#v-')) {
        a.setAttribute('href', h)
        a.setAttribute('xlink:href', h)
      }
    })
  } catch (e) {
    root.value.innerHTML =
      '<pre style="color:#c00;font-size:12px;white-space:pre-wrap">导图渲染失败：' +
      String(e).slice(0, 200) +
      '</pre>'
  }
}

onMounted(draw)
watch(isDark, draw)
watch(() => props.code, draw)
</script>

<style scoped>
.mma {
  margin: 16px 0;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
}
.mma :deep(svg) {
  max-width: 100%;
  height: auto;
}
.mma :deep(a) {
  cursor: pointer;
}
.mma :deep(a:hover rect),
.mma :deep(a:hover polygon) {
  stroke: var(--vp-c-brand-1) !important;
  stroke-width: 2px !important;
}
</style>
