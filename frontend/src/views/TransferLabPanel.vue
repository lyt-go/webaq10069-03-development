<template>
  <section class="transfer-lab" data-testid="transfer-lab">
    <h3>实际传输对照</h3>
    <p class="panel-desc">
      对同一构建的脚本分别走「不压缩」与「gzip」两次真实下载，各自标出实际编码、响应体积与解码后体积；
      两笔记录用内容指纹指出是否同一发布内容。确认节省量请到「版本对比」页发起。
    </p>
    <div class="lab-controls">
      <label class="lab-field">
        <span>脚本路径</span>
        <input v-model="scriptPath" data-testid="transfer-path" placeholder="/assets/index-xxxx.js" />
      </label>
      <label class="lab-check">
        <input v-model="holdGzip" type="checkbox" data-testid="transfer-hold" />
        挂起 gzip 响应（手动放行）
      </label>
      <button class="btn primary" data-testid="start-transfer" type="button" :disabled="!scriptPath.trim()" @click="start">
        发起实际传输对照
      </button>
    </div>
    <p v-if="message" class="lab-message" data-testid="transfer-message">{{ message }}</p>

    <div v-for="session in sessionsDesc" :key="session.id" class="transfer-session" :data-testid="`session-${session.id}`">
      <header class="session-head">
        <strong>实验 {{ session.id }}</strong>
        <span class="session-path">{{ session.path }}</span>
        <span class="session-time">{{ formatTime(session.createdAt) }}</span>
        <span class="pair-badge" :data-state="pairStateOf(session)">{{ pairStateLabel(pairStateOf(session)) }}</span>
      </header>
      <TransferLegsTable :session="session" releasable @release="release" />
    </div>
    <p v-if="!sessionsDesc.length" class="empty-hint">尚未发起实际传输对照。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import { detectMainScriptPath, releaseTransferHold, startTransferComparison } from '@/api/transfer-service'
import { transferLabStore } from '@/data/transfer-lab'
import { pairStateLabel, sessionPairState } from '@/domain/transfer'
import type { TransferSession } from '@/domain/transfer'
import TransferLegsTable from '@/views/TransferLegsTable.vue'

const scriptPath = ref('')
const holdGzip = ref(true)
const message = ref('')

// 新旧实验都列出来：旧实验收到过的实际响应随时可查回
const sessionsDesc = computed(() => [...transferLabStore.sessions].sort((a, b) => b.createdAt - a.createdAt))

onMounted(() => {
  if (!scriptPath.value) {
    scriptPath.value = detectMainScriptPath()
  }
})

function pairStateOf(session: TransferSession) {
  return sessionPairState(session)
}

function formatTime(value: number): string {
  return new Date(value).toLocaleString('zh-CN', { hour12: false })
}

function start() {
  const path = scriptPath.value.trim()
  if (!path) return
  const session = startTransferComparison(path, { holdGzip: holdGzip.value })
  message.value = `已发起实验 ${session.id}：${path} 正在按不压缩与 gzip 各下载一次`
}

async function release(sessionId: string) {
  const result = await releaseTransferHold(sessionId)
  message.value = result.message
}
</script>
