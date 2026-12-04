<template>
  <section class="page" data-module="water_retest">
    <header class="page-head">
      <div>
        <h2>深度复测</h2>
        <p class="page-desc">
          同一井孔分层取样的复测视图：取样曲线展示各瓶读数，复测点按更正后孔底与当天唯一工位判定可办性。
        </p>
      </div>
      <div class="page-actions">
        <RouterLink class="btn" to="/water_sample">前往水样采集登记</RouterLink>
      </div>
    </header>

    <form class="filter-bar" @submit.prevent="reload">
      <label class="filter-item">
        <span>井孔</span>
        <select v-model="boreholeNo" data-testid="select-borehole" @change="reload">
          <option value="">全部井孔</option>
          <option v-for="item in boreholes" :key="String(item.id)" :value="String(item['钻孔编号'])">
            {{ item['钻孔编号'] }}（孔底 {{ item['终孔深度'] }} m）
          </option>
        </select>
      </label>
      <button class="btn" data-testid="query-retest" type="submit">刷新视图</button>
    </form>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">复测点总数</span>
        <strong class="stat-value">{{ board.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">待派发</span>
        <strong class="stat-value">{{ countStatus('待派发') }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">工位占用中</span>
        <strong class="stat-value">{{ occupiedCount }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">越界阻塞</span>
        <strong class="stat-value">{{ countStatus('越界阻塞') }}</strong>
      </article>
    </div>

    <h3 class="section-title">取样曲线（按井孔分层，各瓶独立读数）</h3>
    <div v-for="group in curve" :key="group.boreholeNo" class="curve-card" data-testid="curve-card">
      <header class="curve-head">
        <strong>{{ group.boreholeNo }}</strong>
        <span class="legend-item">孔底 {{ group.bottom === null ? '未登记' : `${group.bottom} m` }}</span>
        <span class="legend-item">分层点 {{ group.points.length }}</span>
      </header>
      <div class="curve-body">
        <svg class="curve-svg" :viewBox="`0 0 ${svgWidth} ${svgHeight}`" role="img" :aria-label="`${group.boreholeNo} 取样曲线`">
          <line
            v-if="group.bottom !== null"
            class="bottom-line"
            :x1="axisX"
            :x2="svgWidth - 20"
            :y1="depthY(group.bottom)"
            :y2="depthY(group.bottom)"
          />
          <text
            v-if="group.bottom !== null"
            class="bottom-text"
            :x="axisX + 4"
            :y="depthY(group.bottom) - 5"
          >孔底 {{ group.bottom }} m</text>
          <line class="axis-line" :x1="axisX" :x2="axisX" y1="20" :y2="svgHeight - 30" />
          <g v-for="point in group.points" :key="point.depth">
            <line
              class="depth-guide"
              :x1="axisX"
              :x2="svgWidth - 20"
              :y1="depthY(point.depth)"
              :y2="depthY(point.depth)"
            />
            <circle
              v-for="(bottle, bottleIndex) in point.bottles"
              :key="String(bottle.id)"
              class="curve-dot"
              :class="{ oob: point.outOfBounds }"
              :cx="axisX + 60 + bottleIndex * 70"
              :cy="depthY(point.depth)"
              r="9"
            />
            <text
              v-for="(bottle, bottleIndex) in point.bottles"
              :key="`label-${String(bottle.id)}`"
              class="dot-label"
              :class="{ oob: point.outOfBounds }"
              :x="axisX + 60 + bottleIndex * 70"
              :y="depthY(point.depth) + 28"
              text-anchor="middle"
            >{{ bottle['水样编号'] }}·{{ bottle['浊度值NTU'] }}</text>
          </g>
          <text v-for="tick in depthTicks(group)" :key="`tick-${tick}`" class="axis-text" :x="axisX - 10" :y="depthY(tick) + 4" text-anchor="end">
            {{ tick }}m
          </text>
        </svg>
        <ul v-if="group.points.some((p) => p.outOfBounds)" class="oob-notes">
          <li v-for="point in group.points.filter((p) => p.outOfBounds)" :key="point.depth" data-testid="oob-note">
            {{ point.depth }} m：{{ point.reason }}
          </li>
        </ul>
      </div>
    </div>
    <p v-if="!curve.length" class="empty-state">当前井孔还没有分层水样，可先到水样采集登记瓶号与读数。</p>

    <h3 class="section-title">可办复测点</h3>
    <div class="table-scroll">
      <table class="data-table" data-testid="retest-table">
        <thead>
          <tr>
            <th>复测编号</th><th>井孔</th><th>深度</th><th>原始瓶号</th><th>原始读数</th>
            <th>孔底口径</th><th>工位状态</th><th>当前状态</th><th>阻塞/越界说明</th><th>可执行动作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="card in board" :key="String(card.row.id)" :data-testid="`retest-row-${card.row.id}`" :data-status="String(card.row.status)">
            <td>{{ card.row['复测编号'] }}</td>
            <td>{{ card.row['钻孔编号'] }}</td>
            <td>{{ card.row['采样深度'] }} m</td>
            <td>{{ card.row['原始瓶号'] }}</td>
            <td>{{ card.row['原始读数'] }}</td>
            <td>{{ card.bottom === null ? '未登记' : `${card.bottom} m` }}<br />
              <span :class="card.withinBottom ? 'badge ok' : 'badge warn'">{{ card.withinBottom ? '孔底以内' : '超出孔底' }}</span>
            </td>
            <td>
              <span :class="card.stationOccupied ? 'badge warn' : 'badge ok'">
                {{ card.stationOccupied ? `占用：${card.holder?.['复测编号']}` : '已释放' }}
              </span>
            </td>
            <td>{{ card.row.status }}</td>
            <td class="reason-cell">{{ card.blockNote || '—' }}</td>
            <td class="row-actions">
              <template v-for="item in card.available" :key="item.action">
                <button
                  v-if="item.action !== '流程结束'"
                  class="link"
                  type="button"
                  :disabled="!item.enabled"
                  :title="item.reason"
                  :data-testid="`retest-action-${card.row.id}-${item.action}`"
                  @click="apply(card, item.action)"
                >{{ item.action }}</button>
                <span v-else class="muted-text">{{ item.reason }}</span>
              </template>
              <input
                v-if="card.row.status === '已下探'"
                v-model="readings[String(card.row.id)]"
                class="reading-input"
                data-testid="retest-reading"
                type="number"
                placeholder="复测读数"
              />
            </td>
          </tr>
          <tr v-if="!board.length">
            <td colspan="10" class="empty-state">暂无复测点，从水样采集对具体瓶号发起复测后会出现在这里。</td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="page-foot">
      <span>规则：仅孔底以内可安排本次下探；当天唯一工位被占用时须先终止或交还；越界原始采样保留读数与原因。</span>
      <span v-if="message" :class="messageOk ? 'ok-text' : 'error-text'" data-testid="retest-message">{{ message }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  loadBoreholes,
  loadCurve,
  loadRetestBoard,
  runRetestAction,
} from '@/api/retest-service'
import type { RetestBoard } from '@/api/retest-service'
import type { EntryRow } from '@/data/types'

const boreholes = ref<EntryRow[]>([])
const board = ref<RetestBoard>([])
const curve = ref<ReturnType<typeof loadCurve>>([])
const boreholeNo = ref('Z12')
const readings = ref<Record<string, string>>({})
const message = ref('')
const messageOk = ref(true)

const axisX = 46
const svgWidth = 520
const svgHeight = 300
const topPad = 28
const bottomPad = 42

const maxDepth = computed(() => {
  const values = curve.value
    .flatMap((group) => group.points.map((point) => point.depth))
    .concat(boreholes.value.map((row) => Number(row['终孔深度']) || 0))
  return Math.max(8, ...values)
})

function depthY(depth: number): number {
  const usable = svgHeight - topPad - bottomPad
  return topPad + (depth / maxDepth.value) * usable
}

function depthTicks(group: { bottom: number | null }): number[] {
  const top = Math.ceil(Math.max(maxDepth.value, group.bottom ?? 0))
  const ticks: number[] = []
  for (let value = 0; value <= top; value += 2) ticks.push(value)
  return ticks
}

const occupiedCount = computed(
  () => board.value.filter((card) => card.stationOccupied).length,
)

function countStatus(status: string): number {
  return board.value.filter((card) => String(card.row.status) === status).length
}

async function apply(card: RetestBoard[number], action: string) {
  message.value = ''
  const reading = readings.value[String(card.row.id)] ?? ''
  const result = runRetestAction(Number(card.row.id), action, reading)
  messageOk.value = result.ok
  message.value = result.message
  if (result.ok) {
    readings.value[String(card.row.id)] = ''
    await reload()
  }
}

async function reload() {
  boreholes.value = loadBoreholes()
  board.value = loadRetestBoard(boreholeNo.value || undefined)
  curve.value = loadCurve(boreholeNo.value || undefined)
}

onMounted(reload)
</script>

<style scoped>
.section-title { font-size: 16px; margin: 18px 0 10px; }
.curve-card { background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 14px; margin-bottom: 14px; }
.curve-head { display: flex; gap: 10px; align-items: center; margin-bottom: 8px; }
.curve-svg { width: 100%; height: auto; max-height: 360px; }
.axis-line { stroke: #50665e; stroke-width: 1.5; }
.axis-text { font-size: 11px; fill: #50665e; }
.depth-guide { stroke: #e2e8e2; stroke-width: 1; stroke-dasharray: 4 4; }
.curve-dot { fill: #1f6feb; stroke: #0f3a85; stroke-width: 1.5; }
.curve-dot.oob { fill: #ef4444; stroke: #991b1b; }
.dot-label { font-size: 11px; fill: #192e27; }
.dot-label.oob { fill: #b42318; font-weight: 700; }
.bottom-line { stroke: #b45309; stroke-width: 2; stroke-dasharray: 7 5; }
.bottom-text { font-size: 11px; fill: #b45309; font-weight: 700; }
.oob-notes { margin: 8px 0 0; padding-left: 18px; color: #b42318; font-size: 12px; }
.badge { border-radius: 999px; padding: 2px 8px; font-size: 11px; white-space: nowrap; }
.badge.ok { background: #dcfce7; color: #166534; }
.badge.warn { background: #fee2e2; color: #991b1b; }
.reason-cell { max-width: 240px; color: #991b1b; }
.reading-input { width: 92px; margin-left: 6px; padding: 6px; border: 1px solid #9eafa4; border-radius: 6px; }
.muted-text { color: var(--muted); font-size: 12px; }
.ok-text { color: #166534; }
</style>
