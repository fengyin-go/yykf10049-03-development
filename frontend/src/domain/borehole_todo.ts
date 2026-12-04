import type { EntryRow } from '@/data/types'
import { STATION_OCCUPIED_STATUS, TERMINAL_STATUS } from './water_retest'

export const MODULE = 'borehole_todo'
export const ENTITY = '钻孔待办'
export const NAME = '钻孔待办'
export const FIELDS = [
  '待办编号',
  '钻孔编号',
  '关联复测',
  '采样深度',
  '原始瓶号',
  '工位状态',
  '待办状态',
  '负责人',
  '附注',
]
export const REQUIRED_FIELDS = ['待办编号', '钻孔编号', '关联复测']
export const STATUS_ORDER = [
  '待派发',
  '已领取',
  '已下探',
  '已回填',
  '已终止',
  '已交还',
  '越界阻塞',
]
export const ACTION_RULES: Record<string, string> = { 待办确认: '已回填' }

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

// 复测状态翻译成钻孔待办里的工位口径，负责人据此判断能否派下一个复测点。
export function stationState(retestStatus: string): string {
  if (STATION_OCCUPIED_STATUS.has(retestStatus)) return '工位占用'
  if (retestStatus === '待派发') return '工位已释放'
  if (retestStatus === '越界阻塞') return '越界阻塞'
  return '工位已释放'
}

// 一条复测对应一条待办：以复测编号稳定关联，反复同步只更新不新增。
export function todoIdFor(retestNo: string): string {
  return `TODO-${retestNo}`
}

export function todoFromRetest(row: EntryRow): EntryRow {
  const status = String(row.status)
  return {
    id: 0,
    status,
    pending: !TERMINAL_STATUS.has(status),
    abnormal: status === '越界阻塞',
    待办编号: todoIdFor(String(row['复测编号'] ?? '')),
    钻孔编号: String(row['钻孔编号'] ?? ''),
    关联复测: String(row['复测编号'] ?? ''),
    采样深度: String(row['采样深度'] ?? ''),
    原始瓶号: String(row['原始瓶号'] ?? ''),
    工位状态: stationState(status),
    待办状态: status,
    负责人: String(row['负责人'] ?? ''),
    附注: String(row['阻塞原因'] ?? row['附注'] ?? ''),
  }
}

export function todosForBorehole(rows: EntryRow[], boreholeNo: string): EntryRow[] {
  return rows.filter((row) => String(row['钻孔编号'] ?? '').trim() === boreholeNo.trim())
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}同步记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
