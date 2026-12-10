import { reactive } from 'vue'

import type { LegMode, TransferLeg, TransferSession } from '@/domain/transfer'

// 实际传输对照的本地持久化与共享状态。
// 状态放在模块级 reactive 对象里：压缩实验页被关掉（路由卸载）时，
// 传输管理器照样持有它，已经发出的 gzip 响应可以继续收完；
// 每次变更同步写 localStorage，刷新、重开浏览器都能查回旧实验的实测。

const STORAGE_KEY = 'chunk-station:transfer-lab'

function readPersisted(): TransferSession[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as { sessions?: TransferSession[] }
    return Array.isArray(parsed?.sessions) ? parsed.sessions : []
  } catch {
    return []
  }
}

export const transferLabStore = reactive<{ sessions: TransferSession[] }>({
  sessions: readPersisted(),
})

function persist(): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ sessions: transferLabStore.sessions }))
}

// 本页签正在收发中的实验：其他页签通过 storage 事件同步时，不覆盖这些实验的本地在途状态
const localActiveSessions = new Set<string>()

export function markSessionActive(sessionId: string): void {
  localActiveSessions.add(sessionId)
}

export function markSessionSettled(sessionId: string): void {
  localActiveSessions.delete(sessionId)
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return
    const incoming = readPersisted()
    const merged = [...incoming]
    for (const local of transferLabStore.sessions) {
      if (!localActiveSessions.has(local.id)) continue
      const index = merged.findIndex((item) => item.id === local.id)
      if (index >= 0) merged[index] = local
      else merged.push(local)
    }
    transferLabStore.sessions.splice(0, transferLabStore.sessions.length, ...merged)
  })
}

export function getSession(sessionId: string): TransferSession | undefined {
  return transferLabStore.sessions.find((session) => session.id === sessionId)
}

export function upsertSession(session: TransferSession): void {
  const index = transferLabStore.sessions.findIndex((item) => item.id === session.id)
  if (index >= 0) transferLabStore.sessions[index] = session
  else transferLabStore.sessions.push(session)
  persist()
}

export function patchLeg(sessionId: string, mode: LegMode, patch: Partial<TransferLeg>): void {
  const leg = getSession(sessionId)?.legs[mode]
  if (!leg) return
  Object.assign(leg, patch)
  persist()
}

export function nextSessionId(): string {
  const max = transferLabStore.sessions.reduce((acc, session) => {
    const match = session.id.match(/^XFER-(\d+)$/)
    return match ? Math.max(acc, Number(match[1])) : acc
  }, 0)
  return `XFER-${String(max + 1).padStart(4, '0')}`
}

export function transferLabStorageKey(): string {
  return STORAGE_KEY
}
