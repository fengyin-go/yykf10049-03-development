import type { EntryRow } from '@/data/types'
import { bottomDepth, parseDepth } from './borehole'

export const MODULE = 'water_retest'
export const ENTITY = '水样复测'
export const NAME = '深度复测'
export const FIELDS = [
  '复测编号',
  '钻孔编号',
  '采样深度',
  '原始瓶号',
  '原始读数',
  '复测读数',
  '占用工位',
  '阻塞原因',
  '负责人',
  '附注',
]
export const REQUIRED_FIELDS = ['复测编号', '钻孔编号', '采样深度', '原始瓶号']
export const STATUS_ORDER = [
  '待派发',
  '已领取',
  '已下探',
  '已回填',
  '已终止',
  '已交还',
  '越界阻塞',
]
export const ACTION_RULES: Record<string, string> = {
  派发复测: '已领取',
  领取复测: '已领取',
  本次下探: '已下探',
  完成回填: '已回填',
  确认终止: '已终止',
  交还工位: '已交还',
}

// 仍占用当天唯一工位的状态：领取后未下探、或已下探未回填，都占着工位。
export const STATION_OCCUPIED_STATUS = new Set(['已领取', '已下探'])
// 仍可实际安排下探的活动任务。
export const ACTIVE_STATUS = new Set(['待派发', '已领取', '已下探'])
export const TERMINAL_STATUS = new Set(['已回填', '已终止', '已交还', '越界阻塞'])

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function retestDepth(row: EntryRow): number | null {
  return parseDepth(row['采样深度'])
}

export function boreholeNoOf(row: EntryRow): string {
  return String(row['钻孔编号'] ?? '').trim()
}

export function isStationOccupied(rows: EntryRow[], boreholeNo: string): boolean {
  return rows.some(
    (row) =>
      boreholeNoOf(row) === boreholeNo && STATION_OCCUPIED_STATUS.has(String(row.status)),
  )
}

export function stationHolder(rows: EntryRow[], boreholeNo: string): EntryRow | undefined {
  return rows.find(
    (row) =>
      boreholeNoOf(row) === boreholeNo && STATION_OCCUPIED_STATUS.has(String(row.status)),
  )
}

// 孔底更正与复测领取并发时的口径：以更正后的孔底为准，越界任务一律不能继续占用下探。
export function withinBottom(row: EntryRow, boreholes: EntryRow[]): boolean {
  const depth = retestDepth(row)
  const bottom = bottomDepth(boreholes, boreholeNoOf(row))
  if (depth === null || bottom === null) return false
  return depth <= bottom
}

export function blockReason(row: EntryRow, boreholes: EntryRow[]): string {
  const depth = retestDepth(row)
  const bottom = bottomDepth(boreholes, boreholeNoOf(row))
  if (depth === null) return '复测深度无效'
  if (bottom === null) return `缺少钻孔 ${boreholeNoOf(row)} 的孔底口径`
  return `目标深度 ${depth} m 超出更正后孔底 ${bottom} m，禁止下探`
}

export type RetestCard = {
  row: EntryRow
  depth: number | null
  withinBottom: boolean
  bottom: number | null
  stationOccupied: boolean
  holder: EntryRow | undefined
  blocked: boolean
  blockNote: string
  // 可执行的下一个动作及被拦原因（按钮置灰时给出说明）。
  available: { action: string; enabled: boolean; reason: string }[]
}

// 深度复测视图的「可办复测点」：把孔底、工位、占用者一并算好，页面不写业务判断。
export function retestBoard(
  rows: EntryRow[],
  boreholes: EntryRow[],
  boreholeNo?: string,
): RetestCard[] {
  return rows
    .filter((row) => !boreholeNo || boreholeNoOf(row) === boreholeNo)
    .map((row) => {
      const no = boreholeNoOf(row)
      const depth = retestDepth(row)
      const bottom = bottomDepth(boreholes, no)
      const inBound = depth !== null && bottom !== null && depth <= bottom
      const holder = stationHolder(rows, no)
      const stationOccupied = holder !== undefined
      const status = String(row.status)
      const blocked = !inBound && ACTIVE_STATUS.has(status)
      const blockNote = blocked ? blockReason(row, boreholes) : String(row['阻塞原因'] ?? '')

      const available: RetestCard['available'] = []
      if (status === '待派发') {
        if (!inBound) {
          available.push({ action: '派发复测', enabled: false, reason: blockNote })
        } else if (stationOccupied) {
          available.push({
            action: '派发复测',
            enabled: false,
            reason: `工位被 ${String(holder!['复测编号'])}（${String(holder!.status)}）占用，须先结束该现场占用`,
          })
        } else {
          available.push({ action: '派发复测', enabled: true, reason: '' })
        }
      }
      if (status === '已领取') {
        if (!inBound) {
          available.push({ action: '本次下探', enabled: false, reason: blockNote })
          available.push({ action: '确认终止', enabled: true, reason: '' })
          available.push({ action: '交还工位', enabled: true, reason: '' })
        } else {
          available.push({ action: '本次下探', enabled: true, reason: '' })
          available.push({ action: '确认终止', enabled: true, reason: '' })
          available.push({ action: '交还工位', enabled: true, reason: '' })
        }
      }
      if (status === '已下探') {
        available.push({ action: '完成回填', enabled: inBound, reason: inBound ? '' : blockNote })
        available.push({ action: '确认终止', enabled: true, reason: '' })
      }
      if (status === '越界阻塞') {
        const occupied = String(row['占用工位'] ?? '') === '工位占用'
        if (occupied) {
          available.push({ action: '确认终止', enabled: true, reason: '' })
          available.push({ action: '交还工位', enabled: true, reason: '' })
        } else {
          available.push({ action: '流程结束', enabled: false, reason: blockNote || '越界阻塞，待派发已冻结' })
        }
      }
      if (TERMINAL_STATUS.has(status) && status !== '越界阻塞') {
        available.push({ action: '流程结束', enabled: false, reason: `已处于「${status}」` })
      }
      return { row, depth, withinBottom: inBound, bottom, stationOccupied, holder, blocked, blockNote, available }
    })
}

// 各动作的领域守卫；服务层在落盘前调用，返回拦截原因。
export function guard(
  action: string,
  row: EntryRow,
  allRetests: EntryRow[],
  boreholes: EntryRow[],
): { ok: boolean; message: string } {
  const status = String(row.status)
  const no = boreholeNoOf(row)
  const inBound = withinBottom(row, boreholes)
  switch (action) {
    case '派发复测': {
      if (status !== '待派发') return { ok: false, message: `仅待派发复测可派发，当前「${status}」` }
      if (!inBound) return { ok: false, message: blockReason(row, boreholes) }
      const holder = stationHolder(allRetests, no)
      if (holder) {
        return {
          ok: false,
          message: `当天唯一工位已被 ${String(holder['复测编号'])} 占用，须先结束该现场占用`,
        }
      }
      return { ok: true, message: '' }
    }
    case '领取复测': {
      if (status !== '待派发') return { ok: false, message: `仅待派发复测可领取，当前「${status}」` }
      if (!inBound) return { ok: false, message: blockReason(row, boreholes) }
      if (stationHolder(allRetests, no)) {
        return { ok: false, message: '当天唯一工位已被占用，无法再领取复测' }
      }
      return { ok: true, message: '' }
    }
    case '本次下探': {
      // 孔底口径优先：越界任务（含更正后被冻结的领取单）一律先拦下并说明孔底原因。
      if (!inBound) return { ok: false, message: blockReason(row, boreholes) }
      if (status !== '已领取') return { ok: false, message: `仅已领取复测可下探，当前「${status}」` }
      return { ok: true, message: '' }
    }
    case '完成回填': {
      if (!inBound) return { ok: false, message: blockReason(row, boreholes) }
      if (status !== '已下探') return { ok: false, message: `仅已下探复测可回填，当前「${status}」` }
      return { ok: true, message: '' }
    }
    case '确认终止': {
      // 孔底更正后越界阻塞、但工位仍被现场占用的任务，也要能终止释放。
      if (!['已领取', '已下探', '越界阻塞'].includes(status)) {
        return { ok: false, message: `仅占用工位的复测可终止，当前「${status}」` }
      }
      if (status === '越界阻塞' && String(row['占用工位'] ?? '') !== '工位占用') {
        return { ok: false, message: '该复测未占用工位，无需终止' }
      }
      return { ok: true, message: '' }
    }
    case '交还工位': {
      // 领取未下探（含更正后越界阻塞但仍占用工位）的复测可交还。
      if (!['已领取', '越界阻塞'].includes(status)) {
        return { ok: false, message: `仅领取未下探的复测可交还工位，当前「${status}」` }
      }
      if (status === '越界阻塞' && String(row['占用工位'] ?? '') !== '工位占用') {
        return { ok: false, message: '该复测未占用工位，无需交还' }
      }
      return { ok: true, message: '' }
    }
    default:
      return { ok: false, message: `未登记的复测动作「${action}」` }
  }
}

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  if (!missing.includes('采样深度') && parseDepth(values['采样深度']) === null) {
    missing.push('采样深度（需为不小于 0 的米数）')
  }
  return missing
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}深度复测看板`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
    stationOccupied: rows.filter((row) => STATION_OCCUPIED_STATUS.has(String(row.status))).length,
  }
}
