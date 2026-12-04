import { saveRows, listRows } from '@/data/local-store'
import type { ActionResult, EntryRow } from '@/data/types'
import * as retestDomain from '@/domain/water_retest'
import * as sampleDomain from '@/domain/water_sample'
import * as boreholeDomain from '@/domain/borehole'
import * as todoDomain from '@/domain/borehole_todo'

function nextId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

// 把一条复测的最新口径同步到钻孔待办：同复测编号只保留一条待办。
function syncTodo(retest: EntryRow): void {
  const todos = listRows(todoDomain.MODULE)
  const todo = todoDomain.todoFromRetest(retest)
  const index = todos.findIndex((row) => String(row['关联复测']) === String(retest['复测编号']))
  const next = [...todos]
  if (index >= 0) {
    next[index] = { ...todo, id: next[index].id }
  } else {
    next.push({ ...todo, id: nextId(todos) })
  }
  saveRows(todoDomain.MODULE, next)
}

// 从水样瓶发起深度复测：同深度两瓶各自独立建单，原始读数与瓶号带过去。
export function openRetest(sampleId: number): ActionResult {
  const samples = listRows(sampleDomain.MODULE)
  const sample = samples.find((row) => Number(row.id) === sampleId)
  if (!sample) return { ok: false, message: `没有找到编号为 ${sampleId} 的水样` }

  const boreholes = listRows(boreholeDomain.MODULE)
  const check = sampleDomain.canOpenRetest(sample, boreholes)
  if (!check.ok) return check

  const retests = listRows(retestDomain.MODULE)
  const bottle = sampleDomain.bottleNo(sample)
  const duplicate = retests.find(
    (row) =>
      String(row['原始瓶号']) === bottle &&
      retestDomain.ACTIVE_STATUS.has(String(row.status)),
  )
  if (duplicate) {
    return { ok: false, message: `瓶号 ${bottle} 已存在进行中的复测单 ${String(duplicate['复测编号'])}` }
  }

  const retestNo = `RT-${bottle}`
  const retest: EntryRow = {
    id: nextId(retests),
    status: '待派发',
    pending: true,
    abnormal: false,
    复测编号: retestNo,
    钻孔编号: sampleDomain.boreholeNoOf(sample),
    采样深度: String(sample['采样深度'] ?? ''),
    原始瓶号: bottle,
    原始读数: String(sample['浊度值NTU'] ?? ''),
    复测读数: '',
    占用工位: '工位已释放',
    阻塞原因: '',
    负责人: String(sample['负责人'] ?? ''),
    附注: '',
  }
  saveRows(retestDomain.MODULE, [...retests, retest])
  syncTodo(retest)

  const nextSamples = samples.map((row) =>
    Number(row.id) === sampleId
      ? { ...row, status: '复测中', pending: true, abnormal: false }
      : row,
  )
  saveRows(sampleDomain.MODULE, nextSamples)
  return { ok: true, message: `瓶号 ${bottle} 已发起复测，复测单 ${retestNo} 待派发` }
}

// 水样工作台动作入口：发起 / 回填都转到这里，保证与深度复测视图同一套规则。
export function runSampleRetestAction(sampleId: number, action: string): ActionResult {
  if (action === '发起复测') return openRetest(sampleId)
  if (action === '回填复测') {
    const samples = listRows(sampleDomain.MODULE)
    const sample = samples.find((row) => Number(row.id) === sampleId)
    if (!sample) return { ok: false, message: `没有找到编号为 ${sampleId} 的水样` }
    const bottle = sampleDomain.bottleNo(sample)
    const retests = listRows(retestDomain.MODULE)
    const target = retests.find((row) => String(row['原始瓶号']) === bottle)
    if (!target) return { ok: false, message: `瓶号 ${bottle} 还没有复测单，请先发起复测` }
    const reading = String(sample['复测读数NTU'] ?? '').trim()
    return completeRetest(Number(target.id), reading)
  }
  return { ok: false, message: `水样没有登记「${action}」这个动作` }
}

// 复测状态机：每个动作先过领域守卫（孔底以内、唯一工位、当前状态），再落盘同步待办。
export function runRetestAction(retestId: number, action: string, reading = ''): ActionResult {
  const rows = listRows(retestDomain.MODULE)
  const index = rows.findIndex((row) => Number(row.id) === retestId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${retestId} 的复测单` }
  const row = rows[index]
  const boreholes = listRows(boreholeDomain.MODULE)
  const guard = retestDomain.guard(action, row, rows, boreholes)
  if (!guard.ok) return guard

  const target = retestDomain.actionTarget(action)!
  const updated: EntryRow = { ...row, status: target }
  const no = retestDomain.boreholeNoOf(row)
  const stillOccupied = retestDomain.STATION_OCCUPIED_STATUS.has(target)
  updated['占用工位'] = stillOccupied ? '工位占用' : '工位已释放'
  updated.pending = !retestDomain.TERMINAL_STATUS.has(target)
  updated.abnormal = target === '越界阻塞' || action === '确认终止'

  if (action === '完成回填') {
    const value = reading.trim()
    if (!value || !Number.isFinite(Number(value))) {
      return { ok: false, message: '完成回填前请填写有效的复测读数' }
    }
    updated['复测读数'] = value
  }
  if (action === '确认终止' || action === '交还工位') {
    updated['阻塞原因'] = row['阻塞原因'] ?? ''
  }

  const next = [...rows]
  next[index] = updated
  saveRows(retestDomain.MODULE, next)
  syncTodo(updated)

  if (action === '完成回填') {
    backfillSample(updated)
  }
  if (action === '确认终止' || action === '交还工位') {
    releaseSample(updated)
  }
  return { ok: true, message: `复测单 ${String(updated['复测编号'])} 已${action}，当前状态「${target}」` }
}

// 回填：复测读数写回对应瓶号，原始浊度读数保留不动；同深度另一瓶不受影响。
function backfillSample(retest: EntryRow): void {
  const bottle = String(retest['原始瓶号'])
  const samples = listRows(sampleDomain.MODULE)
  const next = samples.map((row) =>
    sampleDomain.bottleNo(row) === bottle
      ? {
          ...row,
          复测读数NTU: String(retest['复测读数'] ?? ''),
          status: '已回填',
          pending: false,
        }
      : row,
  )
  saveRows(sampleDomain.MODULE, next)
}

// 终止/交还后瓶子退出复测流程，回到已确认，读数仍保留。
function releaseSample(retest: EntryRow): void {
  const bottle = String(retest['原始瓶号'])
  const samples = listRows(sampleDomain.MODULE)
  const next = samples.map((row) =>
    sampleDomain.bottleNo(row) === bottle && String(row.status) === '复测中'
      ? { ...row, status: '已确认', pending: false }
      : row,
  )
  saveRows(sampleDomain.MODULE, next)
}

export function completeRetest(retestId: number, reading: string): ActionResult {
  const rows = listRows(retestDomain.MODULE)
  const target = rows.find((row) => Number(row.id) === retestId)
  if (!target) return { ok: false, message: `没有找到编号为 ${retestId} 的复测单` }
  if (String(target.status) !== '已下探') {
    // 允许从已下探直接回填；若还没下探，给出明确的下一步提示。
    return runRetestAction(retestId, '完成回填', reading)
  }
  return runRetestAction(retestId, '完成回填', reading)
}

// 孔底更正：改最新孔底，并把因此越界的活动复测/原始采样标记出来，记录与读数一律保留。
export function correctBoreholeBottom(
  boreholeId: number,
  newBottomRaw: string,
  note: string,
): ActionResult {
  const newBottom = boreholeDomain.parseDepth(newBottomRaw)
  if (newBottom === null) {
    return { ok: false, message: '更正后的孔底深度需为不小于 0 的米数' }
  }
  const boreholes = listRows(boreholeDomain.MODULE)
  const index = boreholes.findIndex((row) => Number(row.id) === boreholeId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${boreholeId} 的钻孔` }
  const previous = boreholeDomain.parseDepth(boreholes[index]['终孔深度'])
  const updated: EntryRow = {
    ...boreholes[index],
    终孔深度: String(newBottom),
    孔底更正说明:
      note.trim() ||
      (previous === null
        ? `孔底口径登记为 ${newBottom} m`
        : `孔底由 ${previous} m 更正为 ${newBottom} m`),
  }
  const nextBoreholes = [...boreholes]
  nextBoreholes[index] = updated
  saveRows(boreholeDomain.MODULE, nextBoreholes)

  const no = String(updated['钻孔编号'])
  // 越界的活动复测：领取未下探的保留现场占用，但标成越界阻塞，禁止继续下探。
  const retests = listRows(retestDomain.MODULE)
  const nextRetests = retests.map((row) => {
    if (retestDomain.boreholeNoOf(row) !== no) return row
    if (!retestDomain.ACTIVE_STATUS.has(String(row.status))) return row
    const depth = retestDomain.retestDepth(row)
    if (depth === null || depth <= newBottom) return row
    const reason = `孔底更正为 ${newBottom} m 后，目标深度 ${depth} m 越界，禁止下探`
    const blocked: EntryRow = {
      ...row,
      阻塞原因: reason,
      abnormal: true,
    }
    // 待派发直接阻塞；已领取/已下探仍占工位，等队员终止或交还，状态置为越界阻塞。
    if (String(row.status) === '待派发') {
      blocked.status = '越界阻塞'
      blocked.pending = true
      blocked['占用工位'] = '工位已释放'
    } else {
      blocked.status = '越界阻塞'
      blocked.pending = true
      blocked['占用工位'] = '工位占用'
    }
    return blocked
  })
  saveRows(retestDomain.MODULE, nextRetests)
  nextRetests
    .filter((row) => retestDomain.boreholeNoOf(row) === no)
    .forEach(syncTodo)

  // 越界的原始采样：读数、瓶号原样保留，只补越界原因并标记异常。
  const samples = listRows(sampleDomain.MODULE)
  const nextSamples = samples.map((row) => {
    if (sampleDomain.boreholeNoOf(row) !== no) return row
    const depth = sampleDomain.depthOf(row)
    if (depth === null || depth <= newBottom) return row
    const reason = sampleDomain.outOfBoundsReason(depth, newBottom)
    return {
      ...row,
      越界原因: reason,
      status: '已越界',
      abnormal: true,
      pending: false,
    }
  })
  saveRows(sampleDomain.MODULE, nextSamples)

  return {
    ok: true,
    message: `钻孔 ${no} 孔底已更正为 ${newBottom} m，越界记录已标注且读数保留`,
  }
}

export type RetestBoard = ReturnType<typeof retestDomain.retestBoard>

export function loadRetestBoard(boreholeNo?: string) {
  return retestDomain.retestBoard(
    listRows(retestDomain.MODULE),
    listRows(boreholeDomain.MODULE),
    boreholeNo,
  )
}

export function loadCurve(boreholeNo?: string) {
  const groups = sampleDomain.samplingCurve(
    listRows(sampleDomain.MODULE),
    listRows(boreholeDomain.MODULE),
  )
  return boreholeNo ? groups.filter((group) => group.boreholeNo === boreholeNo) : groups
}

export function loadBoreholeTodos(boreholeNo?: string): EntryRow[] {
  const todos = listRows(todoDomain.MODULE)
  return boreholeNo ? todoDomain.todosForBorehole(todos, boreholeNo) : todos
}

export function listBoreholes(): EntryRow[] {
  return listRows(boreholeDomain.MODULE)
}

// 视图里按「钻孔」语义读取，保留一个直观别名。
export const loadBoreholes = listBoreholes
