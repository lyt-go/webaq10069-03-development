<template>
  <section class="transfer-lab" data-testid="compare-transfer">
    <h3>实际传输对照确认</h3>
    <p class="panel-desc">
      选择压缩实验页发起的传输实验，用该实验自己收到的两笔实测确认节省量；
      未收齐时对比单会标记缺项，收齐后选回原实验重提确认即可，无需重新下载。
    </p>
    <div class="lab-controls">
      <label class="lab-field">
        <span>选择实验</span>
        <select v-model="selectedId" data-testid="select-session">
          <option value="" disabled>选择传输实验</option>
          <option v-for="session in sessionsDesc" :key="session.id" :value="session.id">
            {{ session.id }} · {{ session.path }} · {{ pairStateLabel(sessionPairState(session)) }}
          </option>
        </select>
      </label>
      <button
        class="btn primary"
        data-testid="confirm-transfer"
        type="button"
        :disabled="!selectedId"
        @click="confirm"
      >
        {{ boundRecord ? '重提确认' : '发起确认这笔对照' }}
      </button>
    </div>
    <p v-if="message" class="lab-message" :class="{ 'error-text': failed }" data-testid="confirm-message">{{ message }}</p>

    <div v-if="selectedSession" class="transfer-session" :data-testid="`compare-session-${selectedSession.id}`">
      <header class="session-head">
        <strong>实验 {{ selectedSession.id }}</strong>
        <span class="session-path">{{ selectedSession.path }}</span>
        <span class="pair-badge" :data-state="sessionPairState(selectedSession)">
          {{ pairStateLabel(sessionPairState(selectedSession)) }}
        </span>
      </header>
      <TransferLegsTable :session="selectedSession" />
    </div>

    <div v-if="boundRecord" class="bound-record" data-testid="bound-record">
      <p>
        对比单 <strong>{{ boundRecord['登记编号'] }}</strong> · 状态 {{ boundRecord.status }}
        <template v-if="boundRecord['体积差异']"> · 体积差异 {{ boundRecord['体积差异'] }}</template>
      </p>
      <p v-if="boundRecord['缺项']" class="error-text" data-testid="bound-missing">{{ boundRecord['缺项'] }}</p>
      <dl v-if="boundRecord.status === '已确认'" class="review-list" data-testid="bound-review">
        <dt>不压缩实测</dt>
        <dd>编码 {{ boundRecord['未压缩编码'] }} · 响应 {{ boundRecord['未压缩响应字节'] }}B · 解码后 {{ boundRecord['未压缩解码字节'] }}B</dd>
        <dt>gzip 实测</dt>
        <dd>编码 {{ boundRecord['压缩编码'] }} · 响应 {{ boundRecord['压缩响应字节'] }}B · 解码后 {{ boundRecord['压缩解码字节'] }}B</dd>
        <dt>实际节省</dt>
        <dd>{{ boundRecord['节省字节'] }}B（内容指纹 {{ shortHash(String(boundRecord['内容指纹'] ?? '')) }}）</dd>
      </dl>
    </div>
    <p v-if="!sessionsDesc.length" class="empty-hint">还没有传输实验，请先到「压缩实验」页发起实际传输对照。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { confirmTransferComparison, transferRecordFor } from '@/api/local-service'
import { transferLabStore } from '@/data/transfer-lab'
import { pairStateLabel, sessionPairState, shortHash } from '@/domain/transfer'
import TransferLegsTable from '@/views/TransferLegsTable.vue'

const emit = defineEmits<{ (e: 'changed'): void }>()

const SELECT_KEY = 'chunk-station:compare-selected-session'

const selectedId = ref(
  typeof window !== 'undefined' ? window.localStorage.getItem(SELECT_KEY) ?? '' : '',
)
const message = ref('')
const failed = ref(false)

const sessionsDesc = computed(() => [...transferLabStore.sessions].sort((a, b) => b.createdAt - a.createdAt))
const selectedSession = computed(() => transferLabStore.sessions.find((session) => session.id === selectedId.value))
// 刷新后仍保留当时采用的实验与节省量：确认单与选择都落在 localStorage
const recordVersion = ref(0)
const boundRecord = computed(() => {
  recordVersion.value
  return selectedId.value ? transferRecordFor(selectedId.value) : undefined
})

watch(selectedId, (value) => {
  if (typeof window !== 'undefined') window.localStorage.setItem(SELECT_KEY, value)
})

onMounted(() => {
  if (!selectedId.value || !transferLabStore.sessions.some((session) => session.id === selectedId.value)) {
    selectedId.value = sessionsDesc.value[0]?.id ?? ''
  }
})

// 页开着期间新发起的实验自动成为当前选择；确认旧实验时需经办人选回旧实验
const knownIds = new Set(transferLabStore.sessions.map((session) => session.id))
watch(
  () => transferLabStore.sessions.length,
  () => {
    for (const session of transferLabStore.sessions) {
      if (!knownIds.has(session.id)) {
        knownIds.add(session.id)
        selectedId.value = session.id
      }
    }
  },
)

function confirm() {
  if (!selectedId.value) return
  const result = confirmTransferComparison(selectedId.value)
  message.value = result.message
  failed.value = !result.ok
  recordVersion.value++
  emit('changed')
}
</script>
