# 任务清单（TASKS）

图例：✅ 完成并验证 · 🟡 已实现未验证 · ⏳ 未开始 · ❌ 阻塞

---

## 阶段 0：可行性验证与工程初始化

| # | 任务 | 状态 | 证据 |
|---|---|---|---|
| 0.1 | DNS / 端口 / TLS 可达性探测 | ✅ | PLATFORM_FINDINGS §1 |
| 0.2 | hw 前端 bundle 反查登录方式 | ✅ | 定位到 CAS OAuth2 client_id |
| 0.3 | LMS config.js 反查子系统域名 | ✅ | 定位到 `homework.dgut.edu.cn` |
| 0.4 | 受控 Edge 会话管理器 | ✅ | `src/main/browser/session.ts` |
| 0.5 | hw 真实登录 + 采集 | ✅ | 14 条真实作业 |
| 0.6 | hw 字段语义确认（修正 `deadline` 假设） | ✅ | ADR-004 |
| 0.7 | hw 适配器 + 归一化 | ✅ | `hw-source.ts` |
| 0.8 | LMS 适配器（诚实降级） | ✅ | 抛 `UnverifiedEndpointError` |
| 0.9 | 领域模型 + 日期归一化 | ✅ | `packages/shared` |
| 0.10 | 单测（97 个） | ✅ | TESTING §2 |
| 0.11 | Electron 工程 + 构建 | ✅ | TESTING §4 |
| 0.12 | 启动 + UI 渲染验证 | ✅ | TESTING §5、§6 |
| 0.13 | 真实数据端到端渲染 | ✅ | TESTING §7 |
| 0.14 | 文档套件 | ✅ | `docs/` |
| 0.15 | LMS 作业接口 | ✅ 已破解并验证 |

---

## 阶段 1：桌面 UI 与数据层

| # | 任务 | 状态 |
|---|---|---|
| 1.1 | 主进程 + 安全 IPC | ✅ |
| 1.2 | preload 白名单 | ✅ |
| 1.3 | 作业列表页（排序/统计/跳转） | ✅ |
| 1.4 | 设置页（阈值/频率/静默/自启/主题） | ✅ |
| 1.5 | 平台连接状态组件 | ✅ |
| 1.6 | 空/加载/异常状态 | ✅ |
| 1.7 | electron-store 持久化 + 迁移 | ✅ |
| 1.8 | 深色模式 | ✅ |
| 1.9 | 诊断信息导出（脱敏） | ✅ |
| 1.10 | 长标题 tooltip / 键盘可达 | ✅ |
| 1.11 | 演示数据模式（带「演示」标识） | ✅ 端到端验证 |
| 1.12 | 100/125/150/200% 缩放验证 | ✅ 端到端验证无溢出 |

---

## 阶段 2：双平台真实只读同步

| # | 任务 | 状态 |
|---|---|---|
| 2.1 | hw 受控登录 + 会话持久化 | ✅ |
| 2.2 | hw 全部作业读取（分页） | ✅ |
| 2.3 | hw 截止时间归一化 | ✅ |
| 2.4 | hw 提交状态归一化 | ✅ |
| 2.5 | hw 错误分类 | ✅ |
| 2.6 | LMS 受控登录 | ✅ 五段链路打通 |
| 2.7 | LMS 课程列表 | ✅ 25 门课程 |
| 2.8 | LMS 作业接口 | ✅ `/courseapi/homeworks/student/v2?ocId=` |
| 2.9 | LMS 作业归一化 | ✅ 121 条真实作业 |
| 2.10 | 请求频率限制 / 指数退避 | ✅ 19 个单测 |
| 2.11 | 页面结构变更检测 | ✅ 分类为 structure_changed，保留旧缓存 |

---

## 阶段 3：提醒与可靠性

| # | 任务 | 状态 |
|---|---|---|
| 3.1 | 阈值计算（72/24/3） | ✅ |
| 3.2 | 幂等键去重 | ✅ |
| 3.3 | 已提交不提醒 | ✅ |
| 3.4 | 改期重算 | ✅ |
| 3.5 | 未知状态低确定性提醒 | ✅ |
| 3.6 | 静默时段跨零点 | ✅ |
| 3.7 | 补偿提醒 + 防轰炸 | ✅ 端到端验证 |
| 3.8 | 接线到 Windows Notification | ✅ |
| 3.9 | 通知点击跳转（allowlist 校验） | ✅ |
| 3.10 | 休眠恢复监听（powerMonitor） | ✅ 端到端验证 |
| 3.11 | 测试通知按钮 + 勿扰排查提示 | ✅ |
| 3.12 | 提醒引擎端到端 | ✅ PASS |
| 3.13 | 托盘驻留端到端 | ✅ PASS（修复了僵尸进程缺陷） |
| 3.14 | 开机自启（注册表客观验证） | ✅ PASS，项名「莞工 Deadline」 |
| 3.15 | DPI 100/125/150/200% | ✅ PASS，无溢出 |
| 3.16 | 断网失败保留缓存 | ✅ PASS |
| 3.17 | Toast 肉眼可见 | ⚠️ 系统勿扰模式阻塞（非应用问题） |

---

## 阶段 4：安装包与验收

| # | 任务 | 状态 |
|---|---|---|
| 4.1 | electron-builder NSIS 配置 | ✅ |
| 4.2 | 应用图标（日历+对勾） | ✅ |
| 4.3 | 托盘图标 + 强引用防回收 | ✅ |
| 4.4 | Playwright ASAR 解包 | ✅ 实测通过 |
| 4.5 | preload CJS 修复 | ✅ 实测通过 |
| 4.6 | 静默安装 / 卸载 | ✅ exit 0 |
| 4.7 | 安装版功能验收（7 项） | ✅ PASS |
| 4.8 | 卸载保留用户数据 | ✅ |
| 4.9 | 重装后数据恢复 | ✅ |
| 4.10 | SHA-256 摘要 | ✅ |
| 4.11 | 安全复查 | ✅ 无凭证泄漏 |
| 4.12 | 一键验收脚本 | ✅ **16/16** |
| 4.13 | 平台链路诊断面板 | ✅ 精确报出卡点 |
| 4.14 | LMS 故障报告（可提交学校） | ✅ `docs/LMS-INCIDENT-REPORT.md` |
| 4.15 | 代码签名 | ❌ 无证书 |

---

## 阶段 5：优学院考试接入（2026-11-11）

用户需求：「把优学院的『考试』也纳入提醒范畴」。计划见 `docs/LMS-EXAM-PLAN.md`。

| # | 任务 | 状态 | 证据 |
|---|---|---|---|
| 5.1 | 考试接口与字段调研（只读） | ✅ | `investigation/lms/exam-evidence.md`（§A 实测 / §B 代码证据 / §C 未知） |
| 5.2 | 纠正「一子系统一子域」错误认知 | ✅ | DGUT 为单主机+路径前缀；`homework.dgut.edu.cn` 实测 302→404 |
| 5.3 | 判别联合模型（作业/考试分型） | ✅ | `packages/shared/src/model/assignment.ts` |
| 5.4 | 考试提醒（分钟级阈值、场次为粒度） | ✅ | `src/main/reminder/planner.ts` + `examThresholds` |
| 5.5 | 修复提醒键撞车（ADR-007 漏洞） | ✅ | 键改基于 `item.id`；作业旧键逐字节不变，无需清理历史 |
| 5.6 | per-kind 同步与拆键缓存 | ✅ | `exams.*` 与 `assignments.*` 分离，考试失败不动作业 |
| 5.7 | 修复 `warnings: []` 写死的既有缺陷 | ✅ | 适配器 partial 警告可透传到 UI/诊断 |
| 5.8 | UI：类型 Tab + 考试徽标/状态文案 | ✅ | 考试状态只出现「未知/未开始/进行中/已结束」，禁「未参加」 |
| 5.9 | schema v2 → v3 迁移 | ✅ | 真实 store 副本验证：121+20 条不变、kind 补齐、reminders 保留 |
| 5.10 | 考试适配器 `listExams()` | 🟡 代码完成，**接口未验证** | 真实响应未拿到；**默认开启**（用户 2026-11-11 决策），失败时显示「同步失败」不是「0 场考试」 |
| 5.11 | 考试端到端（合成夹具） | ✅ | `scripts/exam-e2e.mjs` 12/12 PASS |
| 5.12 | 真实考试响应验证 | ⏳ 待登录 | 见下方 B3 |

---

## 阶段 6：任务清单与任务提醒（2026-11-26 / 11-27）

用户需求：「加一个精美的任务清单功能」（11-26）；「加入提醒，让用户可以自行选择是否开启，默认不开启」（11-27）。
原型归档：`docs/prototype/task-checklist.html`（单文件、无外部资源、可直接双击）。

| # | 任务 | 状态 | 证据 |
|---|---|---|---|
| 6.1 | HTML 原型（分组台账 / 今日刻度 / 来自平台 / 完成动画） | ✅ | `docs/prototype/task-checklist.html`，1180/900/760/480 四档截图核对 |
| 6.2 | 用户验收原型 | ✅ | 2026-11-26 用户回复「可以就这样接进去」 |
| 6.3 | 领域模型（`TaskItem` / 分组 / 剩余文案 / 归一化） | ✅ | `packages/shared/src/model/task.ts` + 39 单测 |
| 6.4 | store schema v3 → v4（新增 `tasks`，纯追加） | ✅ | `src/main/store/app-store.ts`；迁移测试断言旧数据零变化 |
| 6.5 | IPC `app:saveTasks`（全量提交 + 主进程重新归一化） | ✅ | `src/shared/ipc.ts`、`src/main/index.ts`、preload 白名单 |
| 6.6 | Vue 界面（清单页 / 任务行 / 编辑对话框 / 右侧栏） | ✅ | `src/renderer/src/components/Task*` |
| 6.7 | 视图逻辑单测（筛选 / 分组折叠 / 平台候选） | ✅ | `src/renderer/src/logic/task-view.test.ts`（30 条） |
| 6.8 | 端到端（`scripts/checklist-e2e.mjs`） | ✅ | 20/20 PASS，含「本地完成不改平台提交状态」红线断言 |
| 6.9 | 旧 UI 回归（`scripts/fluent-ui-e2e.mjs`） | ✅ | 6/6 PASS，原有列表页行为逐条不变 |
| 6.10 | 任务提醒阈值（分钟级，独立一套） | ✅ | `src/shared/thresholds.ts` 的 `TaskThresholdSetting` + `normalizeTaskThresholds` |
| 6.11 | 任务提醒默认**关闭** + 设置页开关 | ✅ | `settings.taskReminderEnabled = false`；迁移测试断言「绝不补成 true」 |
| 6.12 | planner / scheduler 接线 | ✅ | `planTaskReminders` + `taskReminderKey`；关闭时不传 tasks、零计算 |
| 6.13 | 任务提醒单测 | ✅ | `src/main/reminder/task-planner.test.ts`（19 条） |
| 6.14 | schema v4 → v5 迁移 | ✅ | 只追加两个设置字段；迁移测试 2 条 |

### 这一阶段修掉的真实缺陷

| 缺陷 | 表现 | 根因 | 修复 |
|---|---|---|---|
| Vue 响应式对象过不了 IPC 桥 | 点「勾选/新建」后界面一切正常，**实际一条都没存**（重开就没了） | `ref()` 里的对象是 Proxy，`contextBridge` 用 structuredClone 克隆时抛 `An object could not be cloned.`；错误被 toast 吃掉 | 提交前 `JSON.parse(JSON.stringify(...))` 脱壳，见 `TaskChecklistView.vue` 的 `toPlainTasks` |
| 0 子任务的行加不进第一条子任务 | 行内没有入口，永远打不开子任务区 | 原型只给了「子任务 0/0」按钮，而它只在**已有**子任务时渲染 | 标题行加悬停显示的「＋子任务」入口，`TaskRow.vue` |
| 全局按钮继承 UA 深灰底 | 「已完成」分组头在深色主题下露出一块深灰方块 | `main.css` 只覆盖了 `.btn`，原生 `<button>` 默认 `background: buttonface` | 全局 `button { background: none; border: 0; }` 基线 |
| `reminder-e2e.mjs` 因环境变量假失败 | 报 "does not provide an export named 'BrowserWindow'" | 该脚本漏了 `delete env.ELECTRON_RUN_AS_NODE`（项目已知坑） | 补上删除语句 |

---

## 当前阻塞项

| # | 阻塞 | 性质 | 说明 |
|---|---|---|---|
| B1 | ~~优学院登录~~ | ✅ 已解决 | 五段链路全部打通，121 条真实作业 |
| B2 | Windows 处于「请勿打扰」 | 系统设置 | 通知已进通知中心但不弹横幅，关闭勿扰即可 |
| B3 | 优学院考试列表真实响应未拿到 | **平台侧** | 会话需重新登录。考试同步默认已开启，因此当前同步时考试那个 kind 会显示「同步失败」。拿到真实响应后跑 `node scripts/probe-lms-exam.mjs --profile <profile副本>` 即可定字段 |
