import {
  getSession,
  markSessionActive,
  markSessionSettled,
  nextSessionId,
  patchLeg,
  upsertSession,
} from '@/data/transfer-lab'
import type { LegMode, TransferSession } from '@/domain/transfer'

// 实际传输对照的传输管理器。
// 关键约定：fetch 逻辑在模块级，不挂在任何 Vue 组件上——
// 只关闭压缩实验页（路由卸载）时，已经发出的 gzip 响应仍能收完并落盘。

/** 当前构建的主脚本路径（生产版是 /assets/index-xxxx.js，开发时是 /src/main.ts） */
export function detectMainScriptPath(): string {
  if (typeof document === 'undefined') return ''
  const scripts = Array.from(document.querySelectorAll('script[src]')) as HTMLScriptElement[]
  const sameOrigin = scripts.filter((script) => {
    try {
      return new URL(script.src).origin === window.location.origin
    } catch {
      return false
    }
  })
  const picked =
    sameOrigin.find((script) => script.type === 'module' && new URL(script.src).pathname.includes('/assets/')) ??
    sameOrigin.find((script) => script.type === 'module') ??
    sameOrigin[0]
  return picked ? new URL(picked.src).pathname : ''
}

/** 发起一次实际传输对照：同一路径分别按不压缩与 gzip 各下载一次 */
export function startTransferComparison(scriptPath: string, options: { holdGzip: boolean }): TransferSession {
  const id = nextSessionId()
  const now = Date.now()
  const session: TransferSession = {
    id,
    path: scriptPath,
    createdAt: now,
    legs: {
      identity: {
        mode: 'identity',
        url: '',
        state: 'pending',
        encoding: '',
        responseBytes: 0,
        decodedBytes: 0,
        contentHash: '',
        held: false,
        startedAt: now,
      },
      gzip: {
        mode: 'gzip',
        url: '',
        state: 'pending',
        encoding: '',
        responseBytes: 0,
        decodedBytes: 0,
        contentHash: '',
        held: options.holdGzip,
        startedAt: now,
      },
    },
  }
  upsertSession(session)
  markSessionActive(id)
  void runLeg(id, 'identity', scriptPath, false)
  void runLeg(id, 'gzip', scriptPath, options.holdGzip)
  return session
}

/** 放行被服务端挂起的传输正文 */
export async function releaseTransferHold(sessionId: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`/__transfer__/release?key=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
    if (!res.ok) return { ok: false, message: `放行失败：HTTP ${res.status}` }
    for (const mode of ['identity', 'gzip'] as LegMode[]) {
      const leg = getSession(sessionId)?.legs[mode]
      if (leg?.held) patchLeg(sessionId, mode, { held: false })
    }
    return { ok: true, message: `已放行 ${sessionId} 挂起的传输` }
  } catch (error) {
    return { ok: false, message: `放行失败：${error instanceof Error ? error.message : String(error)}` }
  }
}

async function runLeg(sessionId: string, mode: LegMode, scriptPath: string, hold: boolean): Promise<void> {
  const params = new URLSearchParams({ path: scriptPath, mode })
  if (hold) params.set('hold', sessionId)
  const url = `/__transfer__/fetch?${params.toString()}`
  patchLeg(sessionId, mode, { url, held: hold })
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin' })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} ${text.slice(0, 80)}`.trim())
    }
    const encoding = (res.headers.get('content-encoding') ?? 'identity').toLowerCase()
    const responseBytes = Number(res.headers.get('content-length') ?? '0') || 0
    patchLeg(sessionId, mode, { state: 'headers', encoding, responseBytes })
    if (!res.body) throw new Error('响应没有可读取的内容流')
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let decodedBytes = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.byteLength) {
        chunks.push(value)
        decodedBytes += value.byteLength
      }
    }
    const contentHash = await hashChunks(chunks, decodedBytes)
    patchLeg(sessionId, mode, {
      state: 'done',
      decodedBytes,
      contentHash,
      held: false,
      finishedAt: Date.now(),
    })
  } catch (error) {
    patchLeg(sessionId, mode, {
      state: 'error',
      held: false,
      error: error instanceof Error ? error.message : String(error),
      finishedAt: Date.now(),
    })
  } finally {
    settleIfDone(sessionId)
  }
}

function settleIfDone(sessionId: string): void {
  const session = getSession(sessionId)
  if (!session) {
    markSessionSettled(sessionId)
    return
  }
  const settled = (['identity', 'gzip'] as LegMode[]).every((mode) => {
    const state = session.legs[mode]?.state
    return state === 'done' || state === 'error'
  })
  if (settled) markSessionSettled(sessionId)
}

async function hashChunks(chunks: Uint8Array[], total: number): Promise<string> {
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', merged.buffer as ArrayBuffer)
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  }
  // 非安全上下文兜底：FNV-1a，仅用于同一次对照内的内容一致性判断
  let hash = 0x811c9dc5
  for (const byte of merged) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
