<template>
  <section class="page" data-module="borehole">
    <header class="page-head">
      <div>
        <h2>钻孔记录</h2>
        <p class="page-desc">
          维护井孔与孔底（终孔深度）口径；孔底更正后，越界复测与原始采样保留读数并标注原因，复测申请结果同步为钻孔待办。
        </p>
      </div>
      <div class="page-actions">
        <RouterLink class="btn" to="/water_retest">打开深度复测视图</RouterLink>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">钻孔总数</span>
        <strong class="stat-value">{{ boreholes.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">待办总数</span>
        <strong class="stat-value">{{ todos.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">待派发待办</span>
        <strong class="stat-value">{{ countTodo('待派发') }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">工位占用待办</span>
        <strong class="stat-value">{{ todos.filter((row) => row['工位状态'] === '工位占用').length }}</strong>
      </article>
    </div>

    <h3 class="section-title">孔底更正</h3>
    <form class="analysis-form" @submit.prevent="submitCorrection">
      <label>
        井孔
        <select v-model="form.boreholeId" data-testid="correct-borehole">
          <option v-for="row in boreholes" :key="String(row.id)" :value="Number(row.id)">
            {{ row['钻孔编号'] }}（当前孔底 {{ row['终孔深度'] }} m）
          </option>
        </select>
      </label>
      <label>
        更正后孔底（m）
        <input v-model="form.newBottom" data-testid="correct-bottom" type="number" min="0" step="0.5" placeholder="如 5" />
      </label>
      <label class="grow">
        更正说明（可选）
        <input v-model="form.note" data-testid="correct-note" placeholder="如 现场核实孔底实际为 5m" />
      </label>
      <button class="btn primary" data-testid="submit-correction" type="submit">提交孔底更正</button>
    </form>
    <p v-if="message" :class="messageOk ? 'ok-text' : 'error-text'" data-testid="borehole-message">{{ message }}</p>

    <h3 class="section-title">钻孔清单</h3>
    <div class="table-scroll">
      <table class="data-table" data-testid="borehole-table">
        <thead>
          <tr><th>钻孔编号</th><th>开孔直径</th><th>终孔深度</th><th>钻探日期</th><th>负责人</th><th>孔底更正说明</th><th>状态</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in boreholes" :key="String(row.id)" :data-testid="`borehole-row-${row.id}`">
            <td>{{ row['钻孔编号'] }}</td>
            <td>{{ row['开孔直径'] }}</td>
            <td>{{ row['终孔深度'] }} m</td>
            <td>{{ row['钻探日期'] }}</td>
            <td>{{ row['负责人'] }}</td>
            <td>{{ row['孔底更正说明'] || '—' }}</td>
            <td>
              {{ row.status }}
              <span v-if="row.abnormal" class="badge warn">异常</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <h3 class="section-title">钻孔待办（由深度复测申请结果同步）</h3>
    <div class="table-scroll">
      <table class="data-table" data-testid="todo-table">
        <thead>
          <tr><th>待办编号</th><th>井孔</th><th>关联复测</th><th>深度</th><th>原始瓶号</th><th>工位状态</th><th>待办状态</th><th>附注</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in todos" :key="String(row.id)" :data-testid="`todo-row-${row.id}`" :data-status="String(row.status)">
            <td>{{ row['待办编号'] }}</td>
            <td>{{ row['钻孔编号'] }}</td>
            <td>{{ row['关联复测'] }}</td>
            <td>{{ row['采样深度'] }} m</td>
            <td>{{ row['原始瓶号'] }}</td>
            <td>
              <span :class="row['工位状态'] === '工位占用' ? 'badge warn' : 'badge ok'">{{ row['工位状态'] }}</span>
            </td>
            <td>{{ row['待办状态'] }}</td>
            <td class="reason-cell">{{ row['附注'] || '—' }}</td>
          </tr>
          <tr v-if="!todos.length">
            <td colspan="8" class="empty-state">暂无钻孔待办，发起并派发复测后会自动同步到这里。</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { correctBoreholeBottom, loadBoreholes, loadBoreholeTodos } from '@/api/retest-service'
import type { EntryRow } from '@/data/types'

const boreholes = ref<EntryRow[]>([])
const todos = ref<EntryRow[]>([])
const form = ref({ boreholeId: 0, newBottom: '', note: '' })
const message = ref('')
const messageOk = ref(true)

function countTodo(status: string): number {
  return todos.value.filter((row) => String(row.status) === status).length
}

async function submitCorrection() {
  message.value = ''
  if (!form.value.boreholeId) {
    messageOk.value = false
    message.value = '请先选择要更正的井孔'
    return
  }
  const result = correctBoreholeBottom(form.value.boreholeId, form.value.newBottom, form.value.note)
  messageOk.value = result.ok
  message.value = result.message
  if (result.ok) {
    form.value.newBottom = ''
    form.value.note = ''
    await reload()
  }
}

async function reload() {
  boreholes.value = loadBoreholes()
  todos.value = loadBoreholeTodos()
  if (!form.value.boreholeId && boreholes.value.length) {
    const z12 = boreholes.value.find((row) => row['钻孔编号'] === 'Z12')
    form.value.boreholeId = Number((z12 ?? boreholes.value[0]).id)
  }
}

onMounted(reload)
</script>

<style scoped>
.section-title { font-size: 16px; margin: 18px 0 10px; }
.analysis-form .grow { flex: 1; min-width: 220px; }
.badge { border-radius: 999px; padding: 2px 8px; font-size: 11px; }
.badge.warn { background: #fee2e2; color: #991b1b; }
.badge.ok { background: #dcfce7; color: #166534; }
.reason-cell { max-width: 260px; color: #991b1b; }
.ok-text { color: #166534; }
</style>
