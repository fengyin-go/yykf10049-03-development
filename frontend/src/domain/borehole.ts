import type { EntryRow } from '@/data/types'

export const MODULE = 'borehole'
export const ENTITY = '钻孔'
export const NAME = '钻孔记录'
export const OPERATION_TERM = '钻孔确认'
export const FIELDS = ['钻孔编号', '开孔直径', '终孔深度', '钻探日期', '负责人', '附注', '孔底更正说明']
export const REQUIRED_FIELDS = ['钻孔编号', '开孔直径', '终孔深度']
export const STATUS_ORDER = ['草稿', '待确认', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = {
  钻孔确认: '已确认',
  提交确认: '待确认',
  撤回记录: '已撤回',
}

// 孔底（终孔深度）以米计，允许整数或小数，解析不出来就视为无效。
export function parseDepth(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null
  const num = Number(String(value).trim())
  return Number.isFinite(num) && num >= 0 ? num : null
}

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  if (!missing.includes('终孔深度') && parseDepth(values['终孔深度']) === null) {
    missing.push('终孔深度（需为不小于 0 的米数）')
  }
  return missing
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

// 找到某井孔当前的钻孔记录（同编号取最新一条），孔底更正只改最新口径。
export function findBorehole(rows: EntryRow[], boreholeNo: string): EntryRow | undefined {
  const matched = rows.filter((row) => String(row['钻孔编号'] ?? '').trim() === boreholeNo.trim())
  return matched.length ? matched[matched.length - 1] : undefined
}

export function bottomDepth(rows: EntryRow[], boreholeNo: string): number | null {
  const row = findBorehole(rows, boreholeNo)
  return row ? parseDepth(row['终孔深度']) : null
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
