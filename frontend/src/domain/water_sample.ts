import type { EntryRow } from '@/data/types'
import { bottomDepth, parseDepth } from './borehole'

export const MODULE = 'water_sample'
export const ENTITY = '水样'
export const NAME = '水样采集'
export const OPERATION_TERM = '水样确认'
export const FIELDS = [
  '水样编号',
  '钻孔编号',
  '采样深度',
  '浊度值NTU',
  '复测读数NTU',
  '越界原因',
  '负责人',
  '附注',
]
export const REQUIRED_FIELDS = ['水样编号', '钻孔编号', '采样深度', '浊度值NTU']
export const STATUS_ORDER = ['草稿', '待确认', '已确认', '复测中', '已回填', '已撤回', '已越界']
export const ACTION_RULES: Record<string, string> = {
  水样确认: '已确认',
  提交确认: '待确认',
  撤回记录: '已撤回',
  发起复测: '复测中',
  回填复测: '已回填',
}

// 复测要占用水样复测工位，已在复测流程里的瓶子不能重复发起。
const ACTIVE_RETEST_STATUS = new Set(['复测中'])

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  if (!missing.includes('采样深度') && parseDepth(values['采样深度']) === null) {
    missing.push('采样深度（需为不小于 0 的米数）')
  }
  if (!missing.includes('浊度值NTU') && !Number.isFinite(Number(values['浊度值NTU']?.trim()))) {
    missing.push('浊度值NTU（需为数值读数）')
  }
  return missing
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function bottleNo(row: EntryRow): string {
  return String(row['水样编号'] ?? '').trim()
}

export function boreholeNoOf(row: EntryRow): string {
  return String(row['钻孔编号'] ?? '').trim()
}

export function depthOf(row: EntryRow): number | null {
  return parseDepth(row['采样深度'])
}

export function readingOf(row: EntryRow): number | null {
  const raw = String(row['浊度值NTU'] ?? '').trim()
  if (raw === '') return null
  const num = Number(raw)
  return Number.isFinite(num) ? num : null
}

// 目标深度超出更正后的孔底即为越界；孔底缺失时不擅自判定，留给上层提示。
export function isOutOfBounds(depth: number, bottom: number | null): boolean {
  return bottom !== null && depth > bottom
}

export function outOfBoundsReason(depth: number, bottom: number | null): string {
  return bottom === null
    ? `目标深度 ${depth} m 缺少孔底口径，无法确认是否可下探`
    : `目标深度 ${depth} m 超出更正后孔底 ${bottom} m，原始采样仅留存不下探`
}

export type CurvePoint = {
  depth: number
  invalid: boolean
  bottom: number | null
  outOfBounds: boolean
  reason: string
  bottles: EntryRow[]
}

export type CurveGroup = {
  boreholeNo: string
  bottom: number | null
  points: CurvePoint[]
}

// 取样曲线：按井孔分层，同一深度的多次取瓶各自保留读数和瓶号。
export function samplingCurve(rows: EntryRow[], boreholes: EntryRow[]): CurveGroup[] {
  const groups = new Map<string, EntryRow[]>()
  for (const row of rows) {
    const key = boreholeNoOf(row)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  return [...groups.entries()].map(([boreholeNo, bottles]) => {
    const bottom = bottomDepth(boreholes, boreholeNo)
    const byDepth = new Map<number, EntryRow[]>()
    for (const row of bottles) {
      const depth = depthOf(row)
      const key = depth ?? Number.NaN
      if (!byDepth.has(key)) byDepth.set(key, [])
      byDepth.get(key)!.push(row)
    }
    const points: CurvePoint[] = [...byDepth.entries()]
      .sort(([a], [b]) => (Number.isNaN(a) ? 1 : Number.isNaN(b) ? -1 : a - b))
      .map(([depth, depthBottles]) => {
        const invalid = Number.isNaN(depth)
        const outOfBounds = !invalid && isOutOfBounds(depth, bottom)
        return {
          depth: invalid ? 0 : depth,
          invalid,
          bottom,
          outOfBounds,
          reason: invalid || !outOfBounds ? '' : outOfBoundsReason(depth, bottom),
          bottles: depthBottles,
        }
      })
    return { boreholeNo, bottom, points }
  })
}

// 一瓶水能否发起复测：流程未占用、深度可解析；越界瓶子只留存，不再开复测。
export function canOpenRetest(
  row: EntryRow,
  boreholes: EntryRow[],
): { ok: boolean; message: string } {
  if (ACTIVE_RETEST_STATUS.has(String(row.status))) {
    return { ok: false, message: `瓶号 ${bottleNo(row)} 的复测已在流程中，不能重复发起` }
  }
  if (String(row.status) === '已回填') {
    return { ok: false, message: `瓶号 ${bottleNo(row)} 已回填复测读数，无需再次发起` }
  }
  const depth = depthOf(row)
  if (depth === null) {
    return { ok: false, message: `瓶号 ${bottleNo(row)} 采样深度无效，无法发起复测` }
  }
  const bottom = bottomDepth(boreholes, boreholeNoOf(row))
  if (isOutOfBounds(depth, bottom)) {
    return { ok: false, message: outOfBoundsReason(depth, bottom) }
  }
  return { ok: true, message: '' }
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}瓶号与复测状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
