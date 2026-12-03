<template>
  <Teleport to="body">
    <div v-if="open" class="osv-mask" @click.self="close">
      <aside class="osv-panel" :class="{ 'osv-full': full }">
        <header class="osv-head">
          <span class="osv-badge">B 站</span>
          <div class="osv-title">
            <b>{{ current ? current.node : '视频' }}</b>
            <small v-if="current">{{ current.ch }} · {{ current.title }}</small>
          </div>
          <a
            v-if="current"
            class="osv-ico"
            :href="'https://www.bilibili.com/video/' + current.bv"
            target="_blank"
            rel="noopener"
            title="去 B 站打开"
          >↗</a>
          <button class="osv-ico" :title="full ? '退出全屏' : '全屏'" @click="toggleFull">⤢</button>
          <button class="osv-ico" title="关闭" @click="close">✕</button>
        </header>

        <div v-if="current" class="osv-player">
          <iframe
            :src="src"
            allow="autoplay; fullscreen"
            frameborder="0"
            scrolling="no"
            referrerpolicy="no-referrer"
          ></iframe>
        </div>
        <div v-else class="osv-empty">点思维导图里带 ▶ 的节点，或从下面清单里挑一条</div>

        <div class="osv-tools">
          <input v-model="q" class="osv-search" placeholder="搜索考点 / 视频 / 章节" />
          <span class="osv-count">{{ filtered.length }} 条</span>
        </div>

        <ul class="osv-list">
          <li
            v-for="v in filtered"
            :key="v.key + v.bv"
            :class="{ on: current && current.key === v.key }"
            @click="play(v)"
          >
            <div class="osv-li-top">
              <span class="osv-ch">{{ v.ch }}</span>
              <span class="osv-nm">{{ v.node }}</span>
            </div>
            <div class="osv-li-title">{{ v.title }}</div>
            <div v-if="v.note" class="osv-li-note">{{ v.note }}</div>
          </li>
        </ul>
      </aside>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { data as videos } from '../../../courses/os408/videos.data.js'

type Video = { key: string; bv: string; ch: string; node: string; title: string; note: string }

const all = computed<Video[]>(() => (videos as Video[]) || [])
const open = ref(false)
const full = ref(false)
const q = ref('')
const current = ref<Video | null>(null)

const src = computed(() => {
  if (!current.value) return ''
  const bv = current.value.bv
  return `https://player.bilibili.com/player.html?bvid=${bv}&page=1&autoplay=1&high_quality=1&danmaku=1&as_wide=1`
})

const filtered = computed(() => {
  const kw = q.value.trim().toLowerCase()
  if (!kw) return all.value
  return all.value.filter((v) =>
    [v.node, v.title, v.ch, v.note, v.bv].join(' ').toLowerCase().includes(kw),
  )
})

function openByKey(key: string) {
  const hit = all.value.find((v) => v.key === key)
  current.value = hit || null
  open.value = true
  lockBody(true)
}

function play(v: Video) {
  current.value = v
}

function close() {
  open.value = false
  full.value = false
  current.value = null
  lockBody(false)
}

function toggleFull() {
  full.value = !full.value
}

function lockBody(on: boolean) {
  if (typeof document === 'undefined') return
  document.body.style.overflow = on ? 'hidden' : ''
}

function onVideoEvent(e: Event) {
  const key = (e as CustomEvent).detail?.key
  if (key) openByKey(String(key))
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) close()
}

onMounted(() => {
  window.addEventListener('os-video', onVideoEvent as EventListener)
  window.addEventListener('keydown', onKeydown)
  // 支持深链：?v=<key> 直接打开对应视频
  const key = new URLSearchParams(window.location.search).get('v')
  if (key) openByKey(key)
})

onBeforeUnmount(() => {
  window.removeEventListener('os-video', onVideoEvent as EventListener)
  window.removeEventListener('keydown', onKeydown)
  lockBody(false)
})
</script>

<style scoped>
.osv-mask {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(2px);
}
.osv-panel {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(440px, 94vw);
  display: flex;
  flex-direction: column;
  background: var(--vp-c-bg);
  border-left: 1px solid var(--vp-c-divider);
  box-shadow: -8px 0 32px rgba(0, 0, 0, 0.18);
  animation: osv-in 0.22s ease-out;
}
@keyframes osv-in {
  from {
    transform: translateX(24px);
    opacity: 0.4;
  }
  to {
    transform: none;
    opacity: 1;
  }
}
.osv-full {
  left: 0;
  width: auto;
  border-left: none;
}
.osv-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 10px 10px 14px;
  border-bottom: 1px solid var(--vp-c-divider);
  flex-shrink: 0;
}
.osv-badge {
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  background: #fb7299;
  border-radius: 4px;
  padding: 2px 5px;
  flex-shrink: 0;
}
.osv-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.osv-title b {
  font-size: 14px;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.osv-title small {
  font-size: 12px;
  color: var(--vp-c-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.osv-ico {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--vp-c-text-2);
  font-size: 15px;
  cursor: pointer;
  flex-shrink: 0;
}
.osv-ico:hover {
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
}
a.osv-ico {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-decoration: none;
  font-size: 16px;
}
.osv-player {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #000;
  flex-shrink: 0;
}
.osv-player iframe {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
}
.osv-full .osv-player {
  flex: 1;
  aspect-ratio: auto;
}
.osv-empty {
  padding: 14px 16px;
  font-size: 13px;
  color: var(--vp-c-text-2);
  border-bottom: 1px solid var(--vp-c-divider);
  flex-shrink: 0;
}
.osv-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  flex-shrink: 0;
}
.osv-search {
  flex: 1;
  height: 32px;
  padding: 0 10px;
  font-size: 13px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-alt);
  color: var(--vp-c-text-1);
  outline: none;
}
.osv-search:focus {
  border-color: var(--vp-c-brand-1);
}
.osv-count {
  font-size: 12px;
  color: var(--vp-c-text-3);
  flex-shrink: 0;
}
.osv-list {
  flex: 1;
  overflow-y: auto;
  margin: 0;
  padding: 0 10px 16px;
  list-style: none;
}
.osv-list li {
  padding: 9px 10px;
  border-radius: 8px;
  cursor: pointer;
  border: 1px solid transparent;
}
.osv-list li:hover {
  background: var(--vp-c-bg-soft);
}
.osv-list li.on {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}
.osv-li-top {
  display: flex;
  align-items: center;
  gap: 6px;
}
.osv-ch {
  font-size: 11px;
  color: var(--vp-c-text-3);
  flex-shrink: 0;
}
.osv-nm {
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}
.osv-li-title {
  font-size: 12px;
  color: var(--vp-c-text-2);
  margin-top: 3px;
  line-height: 1.45;
}
.osv-li-note {
  font-size: 11px;
  color: var(--vp-c-text-3);
  margin-top: 2px;
}
@media (max-width: 820px) {
  .osv-panel {
    top: auto;
    left: 0;
    right: 0;
    bottom: 0;
    width: auto;
    height: 82vh;
    border-left: none;
    border-top-left-radius: 14px;
    border-top-right-radius: 14px;
    box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.2);
  }
}
</style>
