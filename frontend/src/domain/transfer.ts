// 实际传输对照：同一构建的脚本分别走「不压缩」与「gzip」两次真实下载的实测模型与纯逻辑。
// 网络收发在 src/api/transfer-service.ts，持久化在 src/data/transfer-lab.ts。

export type LegMode = 'identity' | 'gzip'

// pending：请求已发出，响应头未到；headers：响应头已到、正文仍在传输；done：收齐；error：失败
export type LegState = 'pending' | 'headers' | 'done' | 'error'

export interface TransferLeg {
  mode: LegMode
  url: string
  state: LegState
  /** 实际编码（响应头 Content-Encoding），收到响应头后才有值 */
  encoding: string
  /** 响应体积（线上字节数，来自 Content-Length） */
  responseBytes: number
  /** 解码后体积（浏览器解码后的字节数） */
  decodedBytes: number
  /** 解码后内容指纹（SHA-256），用来指出两笔记录是否同一发布内容 */
  contentHash: string
  /** 正文是否被服务端挂起（等待放行） */
  held: boolean
  error?: string
  startedAt: number
  finishedAt?: number
}

export interface TransferSession {
  /** 实验编号，确认单按它绑定实测，绝不按路径或内容去找别的实验 */
  id: string
  /** 同一路径的两次下载 */
  path: string
  createdAt: number
  legs: Partial<Record<LegMode, TransferLeg>>
}

export const LEG_MODE_LABEL: Record<LegMode, string> = {
  identity: '不压缩',
  gzip: 'gzip',
}

export const LEG_MODES: LegMode[] = ['identity', 'gzip']

export function legStateLabel(leg: TransferLeg | undefined): string {
  if (!leg) return '未发起'
  switch (leg.state) {
    case 'pending':
      return '请求已发出'
    case 'headers':
      return leg.held ? '传输中（已挂起待放行）' : '传输中'
    case 'done':
      return '已完成'
    case 'error':
      return '传输失败'
  }
}

/** 还没收齐的项目：用于确认单的「缺项」展示 */
export function sessionMissingItems(session: TransferSession): string[] {
  const items: string[] = []
  for (const mode of LEG_MODES) {
    const leg = session.legs[mode]
    const label = LEG_MODE_LABEL[mode]
    if (!leg) {
      items.push(`${label}实测未发起`)
    } else if (leg.state === 'pending' || leg.state === 'headers') {
      items.push(`${label}实测未传完`)
    } else if (leg.state === 'error') {
      items.push(`${label}实测失败（${leg.error ?? '未知错误'}）`)
    }
  }
  return items
}

export type PairState = 'pending' | 'mismatch' | 'matched'

/** 两笔实测是否收齐、是否同一发布内容（解码后指纹与体积都一致） */
export function sessionPairState(session: TransferSession): PairState {
  const identity = session.legs.identity
  const gzip = session.legs.gzip
  if (!identity || !gzip || identity.state !== 'done' || gzip.state !== 'done') return 'pending'
  return identity.contentHash === gzip.contentHash && identity.decodedBytes === gzip.decodedBytes
    ? 'matched'
    : 'mismatch'
}

export function pairStateLabel(state: PairState): string {
  switch (state) {
    case 'matched':
      return '同一发布内容'
    case 'mismatch':
      return '路径同名但内容不同'
    case 'pending':
      return '待收齐'
  }
}

/** 实际节省 = 两次响应体积相差的字节；只有同一发布内容的对照才有节省量 */
export function sessionSavingsBytes(session: TransferSession): number | null {
  if (sessionPairState(session) !== 'matched') return null
  return (session.legs.identity?.responseBytes ?? 0) - (session.legs.gzip?.responseBytes ?? 0)
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) < 1024) return `${value}B`
  return `${(value / 1024).toFixed(1)}KB`
}

export function shortHash(hash: string): string {
  return hash ? hash.slice(0, 12) : '—'
}
