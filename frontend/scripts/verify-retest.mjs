// 端到端规则验证：用内存版 local-store 跑通 Z12 深度复测全流程。
// 运行：node scripts/verify-retest.mjs（在 frontend 目录下，依赖已在 devDependencies 的 esbuild）
import { build } from 'esbuild'
import { writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

const storePlugin = {
  name: 'memory-store',
  setup(build) {
    build.onResolve({ filter: /^@\/data\/local-store$/ }, () => ({
      path: 'memory-local-store',
      namespace: 'mem',
    }))
    build.onResolve({ filter: /^@\// }, (args) => {
      const base = join(process.cwd(), 'src', args.path.slice(2))
      if (existsSync(base + '.ts')) return { path: base + '.ts' }
      return { path: join(base, 'index.ts') }
    })
    build.onLoad({ filter: /.*/, namespace: 'mem' }, () => ({
      contents: `
        let mem = {}
        const seed = (await import('@/data/seed')).SEED_ROWS
        function clone(v){ return JSON.parse(JSON.stringify(v)) }
        function allRows(){ return mem }
        function listRows(key){ return mem[key] ?? (mem[key] = clone(seed[key] ?? [])) }
        function saveRows(key, rows){ mem[key] = rows }
        function resetRows(key){ const rows = clone(seed[key] ?? []); saveRows(key, rows); return rows }
        function storageKey(){ return 'mem' }
        export { allRows, listRows, saveRows, resetRows, storageKey }
      `,
      loader: 'ts',
    }))
  },
}

const testSource = `
import { createEntry } from '@/api/local-service'
import {
  openRetest, runRetestAction, correctBoreholeBottom,
  loadRetestBoard, loadCurve, loadBoreholeTodos, listBoreholes,
} from '@/api/retest-service'
import { listRows } from '@/data/local-store'

let pass = 0, fail = 0
function check(name, cond, extra='') {
  if (cond) { pass++; console.log('  ✓', name) }
  else { fail++; console.log('  ✗', name, extra) }
}
function sampleId(no){ return listRows('water_sample').find(r => r['水样编号'] === no).id }
function retestId(no){ return listRows('water_retest').find(r => r['复测编号'] === no).id }
function findTodo(no){ return listRows('borehole_todo').find(r => r['关联复测'] === no) }

console.log('\\n[1] Z12 4m 登记 W4a/W4b，读数 2 和 7，同深度两瓶各自保留')
createEntry('water_sample', { '水样编号':'W4a','钻孔编号':'Z12','采样深度':'4','浊度值NTU':'2','复测读数NTU':'','越界原因':'','负责人':'队员甲','附注':'' })
createEntry('water_sample', { '水样编号':'W4b','钻孔编号':'Z12','采样深度':'4','浊度值NTU':'7','复测读数NTU':'','越界原因':'','负责人':'队员甲','附注':'' })
const samples = listRows('water_sample')
const w4a = samples.find(r => r['水样编号']==='W4a')
const w4b = samples.find(r => r['水样编号']==='W4b')
check('W4a 读数为 2', String(w4a['浊度值NTU'])==='2', JSON.stringify(w4a))
check('W4b 读数为 7', String(w4b['浊度值NTU'])==='7', JSON.stringify(w4b))
check('同深度 4m 有两瓶', samples.filter(r=>String(r['采样深度'])==='4').length >= 2)

console.log('\\n[2] W4a、W4b 分别可发起复测（初始孔底 8m，4m 在孔底以内）')
const rA = openRetest(sampleId('W4a'))
const rB = openRetest(sampleId('W4b'))
check('W4a 发起复测成功', rA.ok, rA.message)
check('W4b 发起复测成功', rB.ok, rB.message)
check('生成两条独立复测单', !!listRows('water_retest').find(r=>r['复测编号']==='RT-W4a') && !!listRows('water_retest').find(r=>r['复测编号']==='RT-W4b'))
check('复测申请结果已同步钻孔待办', !!findTodo('RT-W4a') && !!findTodo('RT-W4b'))

console.log('\\n[3] W6(6m) 复测已领取占当天唯一工位；待派发的 W4 系列不能派发')
const w6 = listRows('water_retest').find(r=>r['复测编号']==='RT-W6')
check('RT-W6 为已领取且占工位', String(w6.status)==='已领取' && w6['占用工位']==='工位占用', JSON.stringify(w6))
const blockedDispatch = runRetestAction(retestId('RT-W4b'), '派发复测')
check('工位被占时派发 W4b 被拒', !blockedDispatch.ok && blockedDispatch.message.includes('工位'), blockedDispatch.message)
const boardBefore = loadRetestBoard('Z12')
const w4bCard = boardBefore.find(c=>c.row['复测编号']==='RT-W4b')
check('看板区分：W4b 显示工位已释放但受 W6 现场占用阻塞',
  w4bCard.stationOccupied === true &&
  w4bCard.available.some(a=>a.action==='派发复测' && a.enabled===false && a.reason.includes('工位')),
  JSON.stringify(w4bCard.available))

console.log('\\n[4] 孔底由 8m 更正为 5m：W6 越界但保留读数与原因，禁止继续下探')
const z12 = listBoreholes().find(r=>r['钻孔编号']==='Z12')
const corr = correctBoreholeBottom(z12.id, '5', '现场核实孔底实际为 5m')
check('孔底更正成功', corr.ok, corr.message)
check('Z12 孔底变为 5m', String(listBoreholes().find(r=>r['钻孔编号']==='Z12')['终孔深度'])==='5')
const w6After = listRows('water_retest').find(r=>r['复测编号']==='RT-W6')
check('W6 复测转为越界阻塞但仍占工位', String(w6After.status)==='越界阻塞' && w6After['占用工位']==='工位占用', JSON.stringify(w6After))
check('W6 阻塞原因记录越界', String(w6After['阻塞原因']).includes('越界'), w6After['阻塞原因'])
const w6Bottle = listRows('water_sample').find(r=>r['水样编号']==='W6')
check('越界原始采样 W6 保留读数 9', String(w6Bottle['浊度值NTU'])==='9')
check('W6 状态为已越界并带越界原因', String(w6Bottle.status)==='已越界' && String(w6Bottle['越界原因']).includes('5'), JSON.stringify(w6Bottle))
check('待派发 W4 复测仍在孔底以内（4m<=5m），未被越界冻结',
  listRows('water_retest').filter(r=>String(r['采样深度'])==='4').every(r=>String(r.status)==='待派发'))

console.log('\\n[5] 并发口径：越界的 W6 不能实际下探，只有孔底以内任务可继续')
const w6Dive = runRetestAction(retestId('RT-W6'), '本次下探')
check('越界 W6 下探被拒', !w6Dive.ok && w6Dive.message.includes('孔底'), w6Dive.message)
const w4aDiveEarly = runRetestAction(retestId('RT-W4a'), '本次下探')
check('待派发的 W4a 不能直接下探（须先领取/派发）', !w4aDiveEarly.ok, w4aDiveEarly.message)

console.log('\\n[6] 现场队员从原单终止越界 W6，释放工位')
const terminate = runRetestAction(retestId('RT-W6'), '确认终止')
check('终止 W6 成功', terminate.ok, terminate.message)
check('终止后工位释放', listRows('water_retest').find(r=>r['复测编号']==='RT-W6')['占用工位']==='工位已释放')
const w6Todo = findTodo('RT-W6')
check('终止结果同步钻孔待办', String(w6Todo['待办状态'])==='已终止' && w6Todo['工位状态']==='工位已释放', JSON.stringify(w6Todo))
const w6Bottle2 = listRows('water_sample').find(r=>r['水样编号']==='W6')
check('越界 W6 终止后仍保留「已越界」、读数与越界原因',
  String(w6Bottle2.status)==='已越界' && String(w6Bottle2['浊度值NTU'])==='9' && String(w6Bottle2['越界原因']).includes('5'),
  JSON.stringify(w6Bottle2))

console.log('\\n[7] 负责人现在可派发 4m 复测；先派 W4b')
const dispatchB = runRetestAction(retestId('RT-W4b'), '派发复测')
check('工位释放后派发 W4b 成功', dispatchB.ok, dispatchB.message)
check('派发后 W4b 占工位', listRows('water_retest').find(r=>r['复测编号']==='RT-W4b')['占用工位']==='工位占用')
const dispatchAAgain = runRetestAction(retestId('RT-W4a'), '派发复测')
check('唯一工位下 W4a 仍不能派发', !dispatchAAgain.ok && dispatchAAgain.message.includes('工位'), dispatchAAgain.message)

console.log('\\n[8] 实际办理复测：孔底以内才可下探，然后回填')
const diveB = runRetestAction(retestId('RT-W4b'), '本次下探')
check('W4b(4m<=5m) 可本次下探', diveB.ok, diveB.message)
const backfillNoReading = runRetestAction(retestId('RT-W4b'), '完成回填', '')
check('无读数回填被拒', !backfillNoReading.ok, backfillNoReading.message)
const backfill = runRetestAction(retestId('RT-W4b'), '完成回填', '12')
check('W4b 回填读数 12 成功', backfill.ok, backfill.message)
const w4bAfter = listRows('water_sample').find(r=>r['水样编号']==='W4b')
check('水样 W4b 回填复测读数为 12', String(w4bAfter['复测读数NTU'])==='12' && String(w4bAfter.status)==='已回填', JSON.stringify(w4bAfter))
const w4aAfter = listRows('water_sample').find(r=>r['水样编号']==='W4a')
check('W4a 原始读数 2 保留不变', String(w4aAfter['浊度值NTU'])==='2' && String(w4aAfter['复测读数NTU'])==='', JSON.stringify(w4aAfter))
const todoB = findTodo('RT-W4b')
check('W4b 回填同步待办为已回填', String(todoB['待办状态'])==='已回填' && todoB['工位状态']==='工位已释放', JSON.stringify(todoB))

console.log('\\n[9] 取样曲线按井孔分层、两瓶并列、越界点带原因')
const curve = loadCurve('Z12')
check('曲线含 Z12 分组且孔底为 5m', curve.length===1 && curve[0].bottom===5, JSON.stringify(curve[0]?.bottom))
const point4 = curve[0].points.find(p=>p.depth===4)
const point6 = curve[0].points.find(p=>p.depth===6)
check('4m 分层点含 W4a、W4b 两瓶', point4 && point4.bottles.map(b=>b['水样编号']).sort().join(',')==='W4a,W4b')
check('6m 分层点标记越界并带原因', point6 && point6.outOfBounds===true && point6.reason.includes('5'))

console.log('\\n[10] 交还工位路径：另起一个待派发复测领取后交还')
const dispatchA = runRetestAction(retestId('RT-W4a'), '派发复测')
check('W4b 完成后工位释放，W4a 可派发', dispatchA.ok, dispatchA.message)
const handback = runRetestAction(retestId('RT-W4a'), '交还工位')
check('领取未下探可交还工位', handback.ok, handback.message)
check('交还后状态为已交还、工位释放', (()=>{const r=listRows('water_retest').find(x=>x['复测编号']==='RT-W4a');return String(r.status)==='已交还'&&r['占用工位']==='工位已释放'})())
check('交还同步待办', String(findTodo('RT-W4a')['待办状态'])==='已交还')

console.log('\\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项')
if (fail > 0) process.exit(1)
`

const tmpDir = join(process.cwd(), 'node_modules', '.verify-tmp')
mkdirSync(tmpDir, { recursive: true })
const entry = join(tmpDir, 'verify.ts')
writeFileSync(entry, testSource)

try {
  await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: join(tmpDir, 'verify.mjs'),
    plugins: [storePlugin],
    logLevel: 'warning',
  })
  await import(join(tmpDir, 'verify.mjs'))
} finally {
  rmSync(tmpDir, { recursive: true, force: true })
}
