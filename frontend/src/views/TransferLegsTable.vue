<template>
  <table class="leg-table">
    <thead>
      <tr>
        <th>下载方式</th>
        <th>实际编码</th>
        <th>响应体积</th>
        <th>解码后体积</th>
        <th>内容指纹</th>
        <th>状态</th>
        <th v-if="releasable">操作</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="mode in LEG_MODES" :key="mode" :data-testid="`leg-${session.id}-${mode}`">
        <td>{{ LEG_MODE_LABEL[mode] }}</td>
        <td>{{ legOf(mode)?.encoding || '—' }}</td>
        <td>{{ sizeOf(mode, 'response') }}</td>
        <td>{{ sizeOf(mode, 'decoded') }}</td>
        <td>{{ hashOf(mode) }}</td>
        <td>{{ legStateLabel(legOf(mode)) }}</td>
        <td v-if="releasable">
          <button
            v-if="legOf(mode)?.held"
            class="link"
            type="button"
            :data-testid="`release-${session.id}`"
            @click="emit('release', session.id)"
          >
            放行
          </button>
          <span v-else>—</span>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<script setup lang="ts">
import {
  LEG_MODES,
  LEG_MODE_LABEL,
  formatBytes,
  legStateLabel,
  shortHash,
} from '@/domain/transfer'
import type { TransferLeg, TransferSession } from '@/domain/transfer'

const props = withDefaults(defineProps<{ session: TransferSession; releasable?: boolean }>(), {
  releasable: false,
})

const emit = defineEmits<{ (e: 'release', sessionId: string): void }>()

function legOf(mode: (typeof LEG_MODES)[number]): TransferLeg | undefined {
  return props.session.legs[mode]
}

function sizeOf(mode: (typeof LEG_MODES)[number], kind: 'response' | 'decoded'): string {
  const leg = legOf(mode)
  if (!leg) return '—'
  if (kind === 'response') {
    return leg.state === 'headers' || leg.state === 'done' ? formatBytes(leg.responseBytes) : '—'
  }
  return leg.state === 'done' ? formatBytes(leg.decodedBytes) : '—'
}

function hashOf(mode: (typeof LEG_MODES)[number]): string {
  const leg = legOf(mode)
  return leg && leg.state === 'done' ? shortHash(leg.contentHash) : '—'
}
</script>
