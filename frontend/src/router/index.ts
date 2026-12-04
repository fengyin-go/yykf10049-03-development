import { createRouter, createWebHistory } from 'vue-router'

import BoreholeView from '@/views/BoreholeView.vue'
import Overview from '@/views/Overview.vue'
import RetestView from '@/views/RetestView.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    // 深度复测与钻孔记录有专用视图（取样曲线、孔底更正、钻孔待办），优先于通用工作台匹配。
    { path: '/water_retest', name: 'water-retest', component: RetestView },
    { path: '/borehole', name: 'borehole-manage', component: BoreholeView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
