import type { EntryRow } from '@/data/types'

export const MODULE = 'compare2'
export const ENTITY = '版本对比'
export const NAME = '版本对比'
export const OPERATION_TERM = "生成对比"
export const FIELDS = ["基准版本", "对比版本", "体积差异", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["基准版本", "对比版本", "体积差异"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"生成对比": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

const SEMVER_RE = /^\d+\.\d+\.\d+(-\w+)?$/

function parseDelta(value: string): number | null {
  const trimmed = value.trim()
  // 匹配 +123KB, -45KB, +1.2MB, -45123B 等格式（B 为字节，折算成 KB）
  const match = trimmed.match(/^([+-]?)([\d.]+)\s*(mb|kb|b)?$/i)
  if (!match) {
    const num = Number(trimmed)
    return isNaN(num) ? null : num
  }
  const sign = match[1] === '-' ? -1 : 1
  const val = parseFloat(match[2])
  const unit = (match[3] || '').toLowerCase()
  const factor = unit === 'mb' ? 1024 : unit === 'b' ? 1 / 1024 : 1
  return sign * val * factor
}

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) {
      errors.push(field)
    }
  }
  if (values['基准版本']?.trim() && !SEMVER_RE.test(values['基准版本'].trim())) {
    errors.push('基准版本需符合语义化版本格式，如 1.2.3')
  }
  if (values['对比版本']?.trim() && !SEMVER_RE.test(values['对比版本'].trim())) {
    errors.push('对比版本需符合语义化版本格式，如 1.2.3')
  }
  if (values['基准版本']?.trim() && values['对比版本']?.trim() && values['基准版本'].trim() === values['对比版本'].trim()) {
    errors.push('基准版本与对比版本不能相同')
  }
  if (values['体积差异']?.trim() && parseDelta(values['体积差异'].trim()) === null) {
    errors.push('体积差异格式错误，支持 +123KB、-45KB 或 -45123B')
  }
  if (values['登记编号']?.trim() && !/^COMP-\d{4}$/.test(values['登记编号'].trim())) {
    errors.push('登记编号格式需为 COMP-XXXX')
  }
  return errors
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

// 动作前置校验：实际传输对照生成的对比单若标记了缺项，不能确认节省量
export function actionGuard(action: string, row: EntryRow): string | null {
  if (action === '生成对比') {
    const missing = String(row['缺项'] ?? '').trim()
    if (missing) {
      return `该对比单存在缺项（${missing}），不能确认节省量`
    }
  }
  return null
}

export function domainSnapshot(rows: EntryRow[]) {
  const byStatus = Object.fromEntries(
    STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
  )
  let totalIncrease = 0
  let totalDecrease = 0
  let increaseCount = 0
  let decreaseCount = 0
  for (const row of rows) {
    const delta = parseDelta(String(row['体积差异'] ?? '')) || 0
    if (delta > 0) { totalIncrease += delta; increaseCount++ }
    if (delta < 0) { totalDecrease += Math.abs(delta); decreaseCount++ }
  }
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus,
    totalIncrease,
    totalDecrease,
    netChange: totalIncrease - totalDecrease,
    increaseCount,
    decreaseCount,
  }
}

// 按版本对分组统计
export function compareByVersionPair(rows: EntryRow[]): { from: string; to: string; delta: number }[] {
  return rows.map(r => ({
    from: String(r['基准版本'] ?? ''),
    to: String(r['对比版本'] ?? ''),
    delta: parseDelta(String(r['体积差异'] ?? '')) || 0,
  })).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
}

// 找出体积增加最多的对比
export function topIncreases(rows: EntryRow[], topN = 5): { from: string; to: string; increase: number }[] {
  return rows
    .map(r => {
      const delta = parseDelta(String(r['体积差异'] ?? '')) || 0
      return {
        from: String(r['基准版本'] ?? ''),
        to: String(r['对比版本'] ?? ''),
        increase: delta,
      }
    })
    .filter(r => r.increase > 0)
    .sort((a, b) => b.increase - a.increase)
    .slice(0, topN)
}

// 找出体积减少最多的对比
export function topDecreases(rows: EntryRow[], topN = 5): { from: string; to: string; decrease: number }[] {
  return rows
    .map(r => {
      const delta = parseDelta(String(r['体积差异'] ?? '')) || 0
      return {
        from: String(r['基准版本'] ?? ''),
        to: String(r['对比版本'] ?? ''),
        decrease: Math.abs(delta),
      }
    })
    .filter(r => r.decrease > 0)
    .sort((a, b) => b.decrease - a.decrease)
    .slice(0, topN)
}

// 按负责人统计
export function comparesByOwner(rows: EntryRow[]): Record<string, number> {
  const dist: Record<string, number> = {}
  for (const row of rows) {
    const owner = String(row['负责人'] ?? '未知')
    dist[owner] = (dist[owner] || 0) + 1
  }
  return dist
}

// 字符串比较版本号排序
export function versionNumbers(rows: EntryRow[]): string[] {
  return [...new Set(rows.flatMap(r => [String(r['基准版本'] ?? ''), String(r['对比版本'] ?? '')]))]
    .filter(Boolean)
    .sort((a, b) => {
      const pa = a.split('.').map(Number)
      const pb = b.split('.').map(Number)
      for (let i = 0; i < 3; i++) {
        if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0)
      }
      return 0
    })
}

// 跨模块：检查版本对比是否覆盖了已登记的版本
export function checkVersionCoverage(rows: EntryRow[], moduleRows: EntryRow[]): { covered: string[]; uncovered: string[] } {
  const comparedVersions = new Set(rows.flatMap(r => [String(r['基准版本'] ?? ''), String(r['对比版本'] ?? '')]))
  const registeredVersions = new Set(moduleRows.map(r => String(r['生效版本'] ?? '')))
  const covered = [...registeredVersions].filter(v => comparedVersions.has(v))
  const uncovered = [...registeredVersions].filter(v => !comparedVersions.has(v))
  return { covered, uncovered }
}