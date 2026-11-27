<script setup lang="ts">
/**
 * 任务清单页（用户 2026-11-26 验收的 HTML 原型 → Vue 实现）。
 *
 * 状态归属：
 *  - 任务真身在主进程 store（`snap.tasks`），本组件只持有"正在编辑的草稿"。
 *  - 每次增删改都**全量提交** `saveTasks`，用主进程返回的快照覆盖本地视图，
 *    保证 UI 显示的一定是"真正存下来的"（归一化可能丢弃坏条目）。
 *
 * 与平台数据的边界（红线 1/3）：
 *  - 勾选完成只改本地任务，**绝不**触发 openAssignment / 回写提交状态；
 *  - 「来自平台」只读取标题/课程/截止时间，加入后两边各自独立。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { AppSnapshot, UiAssignment } from '../../../shared/ipc';
import type { TaskItem, TaskPriority } from '@dgut-deadline/shared';
import TaskRow from './TaskRow.vue';
import TaskRail from './TaskRail.vue';
import TaskEditorDialog from './TaskEditorDialog.vue';
import {
  TASK_FILTERS,
  buildGroups,
  importCandidates,
  matchesFilter,
  newTaskId,
  nowIso,
  shanghaiDateKey,
  todayHeading,
  todayProgress,
  type TaskFilter,
} from '../logic/task-view';

const props = defineProps<{
  snap: AppSnapshot;
  nowMs: number;
}>();

const emit = defineEmits<{ toast: [message: string, actionLabel?: string, undo?: () => void] }>();

const tasks = ref<TaskItem[]>(props.snap.tasks);
const filter = ref<TaskFilter>('all');
const doneOpen = ref(false);
const expanded = ref<Set<string>>(new Set());
const subAddFor = ref<string | null>(null);
const completing = ref<Set<string>>(new Set());
const quickInput = ref<HTMLInputElement | null>(null);
const saving = ref(false);

const editorOpen = ref(false);
const editing = ref<TaskItem | null>(null);

/** 主进程推来新快照时同步（同步、改设置、别的窗口写入都会走到这里）。 */
watch(
  () => props.snap.tasks,
  (next) => {
    tasks.value = next;
  },
);

const groups = computed(() => buildGroups(tasks.value, filter.value, props.nowMs, doneOpen.value));
const progress = computed(() => todayProgress(tasks.value, props.nowMs));
const filteredCount = computed(() =>
  tasks.value.filter((t) => matchesFilter(t, filter.value, props.nowMs)).length,
);

const counts = computed(() => {
  const c: Record<TaskFilter, number> = { all: 0, today: 0, week: 0, platform: 0, done: 0 };
  for (const f of TASK_FILTERS) {
    c[f.id] = tasks.value.filter((t) => matchesFilter(t, f.id, props.nowMs)).length;
  }
  return c;
});

/** 课程候选：已有任务的课程 + 平台上的课程，去重排序。 */
const courseOptions = computed(() => {
  const set = new Set<string>();
  for (const t of tasks.value) if (t.courseName) set.add(t.courseName);
  for (const a of props.snap.assignments) if (a.courseName) set.add(a.courseName);
  return [...set].sort((x, y) => x.localeCompare(y, 'zh-CN'));
});

const candidates = computed(() =>
  importCandidates(props.snap.assignments as UiAssignment[], tasks.value),
);

/** 平台是否"确实读到过数据"：全失败时不能把空候选说成"已全部加入"。 */
const platformReady = computed(
  () => props.snap.browserReady && !props.snap.allFailed && props.snap.assignments.length > 0,
);

const defaultDate = computed(() => shanghaiDateKey(props.nowMs));
const heading = computed(() => todayHeading(props.nowMs));
const todayStats = computed(() => progress.value);

const hasAnyTask = computed(() => tasks.value.length > 0);
const ledgerEmpty = computed(() => filteredCount.value === 0);

/* ── 持久化 ─────────────────────────────────────────────── */

/**
 * 提交到主进程。失败时不静默：把错误抛给上层提示，并保留本地状态（不假装成功）。
 *
 * ⚠️ 必须先把响应式对象"脱壳"成纯 JSON 再传 IPC：
 * `ref([])` 里的对象是 Vue 的 Proxy，而 contextBridge / structuredClone
 * **不能克隆 Proxy**（实测报 "An object could not be cloned."）。
 * 若直接把 `tasks.value` 丢过桥，保存会静默失败、界面却一切正常 —— 最难查的那类 bug。
 */
async function persist(): Promise<void> {
  saving.value = true;
  try {
    const plain = toPlainTasks(tasks.value);
    const snap = await window.dgut.saveTasks(plain);
    tasks.value = snap.tasks;
  } catch (e) {
    emit('toast', `任务保存失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    saving.value = false;
  }
}

/**
 * 响应式任务数组 → 可结构化克隆的纯数据。
 *
 * 用 JSON 往返而不是手写映射：任务形状是纯 JSON（无 Date / Map / 函数），
 * 手写映射会遗漏未来新增的字段（子任务、isDemo 等），JSON 往返一次就能覆盖。
 */
function toPlainTasks(list: readonly TaskItem[]): TaskItem[] {
  return JSON.parse(JSON.stringify(list)) as TaskItem[];
}

/** 本地立即生效 + 异步落盘（勾选这种高频操作不该等 IPC 往返）。 */
function persistSoon(): void {
  void persist();
}

/* ── 增删改 ─────────────────────────────────────────────── */

function addTask(input: {
  title: string;
  courseName: string | null;
  dueDate: string | null;
  dueTime: string | null;
  priority: TaskPriority;
  estimateMin: number | null;
  source?: TaskItem['source'];
  linkedItemId?: string | null;
}): TaskItem {
  const iso = nowIso();
  const task: TaskItem = {
    id: newTaskId(),
    title: input.title,
    courseName: input.courseName,
    dueDate: input.dueDate,
    dueTime: input.dueTime,
    priority: input.priority,
    estimateMin: input.estimateMin,
    source: input.source ?? 'manual',
    linkedItemId: input.linkedItemId ?? null,
    subtasks: [],
    done: false,
    doneAt: null,
    createdAt: iso,
    updatedAt: iso,
  };
  tasks.value = [...tasks.value, task];
  return task;
}

function quickAdd(): void {
  const el = quickInput.value;
  if (!el) return;
  const title = el.value.trim();
  if (!title) {
    el.focus();
    return;
  }
  // 快速添加 = 「今天」的一件事，但**不带时刻**（不替用户编一个 23:59）。
  const task = addTask({
    title,
    courseName: null,
    dueDate: defaultDate.value,
    dueTime: null,
    priority: 'normal',
    estimateMin: null,
  });
  el.value = '';
  if (filter.value === 'done') filter.value = 'all';
  persistSoon();
  emit('toast', '已加入今天的清单', '补充时间', () => {
    editing.value = task;
    editorOpen.value = true;
  });
  el.focus();
}

function toggleTask(id: string): void {
  const t = tasks.value.find((x) => x.id === id);
  if (!t) return;

  if (!t.done) {
    // 完成动画：先让行变绿+划线 360ms，再沉到「已完成」组，避免"点了就消失"。
    completing.value = new Set(completing.value).add(id);
    expanded.value.delete(id);
    window.setTimeout(() => {
      const target = tasks.value.find((x) => x.id === id);
      if (target) target.done = true;
      if (target) target.doneAt = nowIso();
      tasks.value = [...tasks.value];
      const next = new Set(completing.value);
      next.delete(id);
      completing.value = next;
      persistSoon();
    }, 360);
    return;
  }

  t.done = false;
  t.doneAt = null;
  tasks.value = [...tasks.value];
  persistSoon();
  emit('toast', '已恢复为未完成');
}

function toggleExpand(id: string): void {
  const next = new Set(expanded.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expanded.value = next;
  if (!next.has(id)) subAddFor.value = null;
}

function toggleSubtask(id: string, subId: string): void {
  const t = tasks.value.find((x) => x.id === id);
  const s = t?.subtasks.find((x) => x.id === subId);
  if (!s) return;
  s.done = !s.done;
  tasks.value = [...tasks.value];
  persistSoon();
}

function addSubtask(id: string, title: string): void {
  const t = tasks.value.find((x) => x.id === id);
  const text = title.trim();
  if (!t || !text) return;
  t.subtasks = [...t.subtasks, { id: `s${Date.now().toString(36)}`, title: text, done: false }];
  tasks.value = [...tasks.value];
  persistSoon();
}

function deleteSubtask(id: string, subId: string): void {
  const t = tasks.value.find((x) => x.id === id);
  if (!t) return;
  t.subtasks = t.subtasks.filter((s) => s.id !== subId);
  tasks.value = [...tasks.value];
  persistSoon();
}

function removeTask(id: string): void {
  const removed = tasks.value.find((t) => t.id === id);
  if (!removed) return;
  tasks.value = tasks.value.filter((t) => t.id !== id);
  expanded.value.delete(id);
  persistSoon();
  emit('toast', `已删除「${removed.title}」`, '撤销', () => {
    tasks.value = [...tasks.value, removed];
    persistSoon();
  });
}

/* ── 对话框 ─────────────────────────────────────────────── */

function openNew(): void {
  editing.value = null;
  editorOpen.value = true;
}

function openEdit(t: TaskItem): void {
  editing.value = t;
  editorOpen.value = true;
}

function closeEditor(): void {
  editorOpen.value = false;
  editing.value = null;
}

function saveEditor(value: {
  title: string;
  courseName: string | null;
  dueDate: string | null;
  dueTime: string | null;
  priority: TaskPriority;
  estimateMin: number | null;
}): void {
  const target = editing.value;
  if (target) {
    const idx = tasks.value.findIndex((t) => t.id === target.id);
    if (idx >= 0) {
      const next = [...tasks.value];
      next[idx] = { ...next[idx]!, ...value, updatedAt: nowIso() };
      tasks.value = next;
    }
    closeEditor();
    persistSoon();
    emit('toast', '已保存修改');
    return;
  }
  addTask(value);
  if (filter.value === 'done') filter.value = 'all';
  closeEditor();
  persistSoon();
  emit('toast', '任务已添加');
}

function deleteFromEditor(): void {
  const target = editing.value;
  closeEditor();
  if (target) removeTask(target.id);
}

/* ── 来自平台 ───────────────────────────────────────────── */

function joinCandidate(id: string): void {
  const c = candidates.value.find((x) => x.id === id);
  if (!c) return;
  const task = addTask({
    title: c.title,
    courseName: c.courseName,
    dueDate: c.dueDate,
    dueTime: c.dueTime,
    priority: 'normal',
    estimateMin: null,
    source: c.source,
    linkedItemId: c.id,
  });
  persistSoon();
  emit('toast', `已加入清单：${c.title}`, '撤销', () => {
    tasks.value = tasks.value.filter((t) => t.id !== task.id);
    persistSoon();
  });
}

/* ── 示例任务（只在清单为空时提供，避免污染真实清单）───────── */

function loadSampleTasks(): void {
  const base = defaultDate.value;
  const dayOffset = (n: number): string => {
    const d = new Date(`${base}T00:00:00+08:00`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const iso = nowIso();
  const mk = (
    title: string,
    course: string | null,
    dueDate: string | null,
    dueTime: string | null,
    extra: Partial<TaskItem> = {},
  ): TaskItem => ({
    id: newTaskId(),
    title,
    courseName: course,
    dueDate,
    dueTime,
    priority: 'normal',
    estimateMin: null,
    source: 'manual',
    linkedItemId: null,
    subtasks: [],
    done: false,
    doneAt: null,
    createdAt: iso,
    updatedAt: iso,
    ...extra,
  });
  tasks.value = [
    mk('复习《数据库系统原理》第三章：事务与并发控制', '数据库系统原理', base, '18:00', {
      priority: 'high',
      estimateMin: 90,
      subtasks: [
        { id: 's1', title: '通读 3.1 – 3.3 节', done: true },
        { id: 's2', title: '手推两道 2PL 调度', done: false },
        { id: 's3', title: '整理隔离级别对比表', done: false },
      ],
    }),
    mk('大学物理实验报告（示波器）', '大学物理', base, '23:30', { estimateMin: 60 }),
    mk('背 60 个四级单词', '英语', base, '22:00', { estimateMin: 25 }),
    mk('整理 12 月复习计划', null, dayOffset(3), null, { estimateMin: 30 }),
    mk('预约图书馆研讨间', null, null, null),
  ];
  persistSoon();
  emit('toast', '已载入 5 条示例任务，可随时删除');
}

/* ── 键盘 ───────────────────────────────────────────────── */

function onGlobalKey(e: KeyboardEvent): void {
  const target = e.target as HTMLElement | null;
  const typing =
    !!target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable);
  if (e.key === '/' && !typing && !editorOpen.value) {
    e.preventDefault();
    quickInput.value?.focus();
    return;
  }
  if (e.key === 'Escape' && !editorOpen.value) {
    if (subAddFor.value) {
      subAddFor.value = null;
      return;
    }
    if (document.activeElement === quickInput.value) {
      if (quickInput.value) quickInput.value.value = '';
      quickInput.value?.blur();
    }
  }
}

onMounted(() => document.addEventListener('keydown', onGlobalKey));
onUnmounted(() => document.removeEventListener('keydown', onGlobalKey));

function setFilter(f: TaskFilter): void {
  filter.value = f;
  if (f === 'done') doneOpen.value = true;
}
</script>

<template>
  <div class="checklist-page">
    <div class="col-list">
      <div class="lede">
        <div class="lede-head">
          <h1>任务清单</h1>
          <span class="lede-date">{{ heading }}</span>
        </div>
        <div class="daybar" aria-hidden="true">
          <template v-if="todayStats.total">
            <span
              v-for="t in tasks.filter((x) => x.dueDate === defaultDate)"
              :key="t.id"
              class="seg"
              :class="{ ok: t.done }"
              :title="t.title"
            />
          </template>
          <span v-else class="seg empty" />
        </div>
        <div class="lede-sub">
          <template v-if="todayStats.total">
            今天 <b>{{ todayStats.total }}</b> 项，已完成 <b>{{ todayStats.done }}</b> 项
            <span v-if="todayStats.done === todayStats.total" class="all-done">
              <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8" /></svg>
              都做完了
            </span>
          </template>
          <template v-else>
            今天还没有安排。按 <kbd>/</kbd> 或点「新建任务」加一件。
          </template>
        </div>
      </div>

      <div class="toolbar">
        <div class="chips" role="group" aria-label="筛选任务">
          <button
            v-for="f in TASK_FILTERS"
            :key="f.id"
            class="chip"
            type="button"
            :aria-pressed="filter === f.id"
            @click="setFilter(f.id)"
          >
            {{ f.label }}<span class="n">{{ counts[f.id] }}</span>
          </button>
        </div>
        <button class="btn-new" type="button" @click="openNew">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          新建任务
        </button>
      </div>

      <div class="ledger" :aria-busy="saving">
        <form class="quick-row" autocomplete="off" @submit.prevent="quickAdd">
          <span class="quick-plus" aria-hidden="true">
            <svg class="icon" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
          </span>
          <input
            ref="quickInput"
            class="quick-input"
            type="text"
            placeholder="记一件要做的事，回车加入今天"
            aria-label="快速添加任务"
          />
          <kbd>/</kbd>
        </form>

        <div v-if="!hasAnyTask" class="ledger-empty">
          <div class="badge-round" aria-hidden="true">
            <svg class="icon" viewBox="0 0 24 24"><path d="M4 13h4l2 3h4l2-3h4" /><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5l2.5-8z" /></svg>
          </div>
          <p>清单还是空的。上面写一句就有一件事，或者从右侧「来自平台」加入已同步的截止时间。</p>
        </div>

        <div v-else-if="ledgerEmpty" class="ledger-empty">
          <div class="badge-round" aria-hidden="true">
            <svg class="icon" viewBox="0 0 24 24"><path d="M4 13h4l2 3h4l2-3h4" /><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5l2.5-8z" /></svg>
          </div>
          <p>这个筛选下没有任务。</p>
          <button class="btn-ghost" type="button" @click="setFilter('all')">显示全部</button>
        </div>

        <section v-for="g in groups" :key="g.group" class="group">
          <button
            v-if="g.collapsible"
            class="group-head done-head"
            type="button"
            :aria-expanded="!g.collapsed"
            @click="doneOpen = !doneOpen"
          >
            <span class="g-label">{{ g.label }}</span>
            <span class="g-count">{{ g.tasks.length }}</span>
            <svg class="chev" :class="{ up: !g.collapsed }" viewBox="0 0 24 24" aria-hidden="true">
              <path d="m7 9.5 5 5 5-5" />
            </svg>
          </button>
          <div v-else class="group-head">
            <span class="g-label" :class="{ danger: g.danger }">
              <svg v-if="g.danger" class="icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3 2.8 20h18.4L12 3z" /><path d="M12 9.5v4.5M12 17.2v.3" />
              </svg>
              {{ g.label }}
            </span>
            <span class="g-count">{{ g.tasks.length }} 项</span>
            <span v-if="g.todayDone !== null" class="g-extra">已完成 {{ g.todayDone }}</span>
          </div>

          <div v-show="!g.collapsed" class="group-body">
            <TaskRow
              v-for="t in g.tasks"
              :key="t.id"
              :task="t"
              :now-ms="nowMs"
              :expanded="expanded.has(t.id)"
              :sub-add-open="subAddFor === t.id"
              :completing="completing.has(t.id)"
              @toggle="toggleTask(t.id)"
              @toggle-expand="toggleExpand(t.id)"
              @toggle-sub="(sid) => toggleSubtask(t.id, sid)"
              @add-sub="(title) => addSubtask(t.id, title)"
              @delete-sub="(sid) => deleteSubtask(t.id, sid)"
              @open-sub-add="subAddFor = t.id; expanded = new Set(expanded).add(t.id)"
              @cancel-sub-add="subAddFor = null"
              @edit="openEdit(t)"
              @remove="removeTask(t.id)"
            />
          </div>
        </section>
      </div>
    </div>

    <TaskRail
      :tasks="tasks"
      :now-ms="nowMs"
      :candidates="candidates"
      :platform-ready="platformReady"
      @join="joinCandidate"
      @demo-reset="loadSampleTasks"
    />

    <TaskEditorDialog
      :open="editorOpen"
      :editing="editing"
      :default-date="defaultDate"
      :course-options="courseOptions"
      @save="saveEditor"
      @remove="deleteFromEditor"
      @close="closeEditor"
    />
  </div>
</template>

<style scoped>
.checklist-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 20px;
  align-items: start;
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
}
.col-list { min-width: 0; }

/* 标题区 */
.lede { margin-bottom: 16px; }
.lede-head { display: flex; align-items: baseline; gap: 12px; justify-content: space-between; }
h1 { font-size: 21px; line-height: 1.3; font-weight: 600; margin: 0; letter-spacing: .01em; }
.lede-date { font-size: 12.5px; color: var(--text-3); white-space: nowrap; font-variant-numeric: tabular-nums; }
.daybar { display: flex; gap: 3px; height: 4px; margin: 11px 0 9px; }
.daybar .seg {
  flex: 1 1 0; min-width: 8px; height: 100%; border-radius: 2px;
  background: color-mix(in srgb, var(--text-3) 32%, transparent);
}
.daybar .seg.ok { background: var(--ok); }
.daybar .seg.empty { flex: 1; opacity: .5; }
.lede-sub {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  font-size: 12.5px; color: var(--text-3);
}
.lede-sub b { color: var(--text-2); font-weight: 600; font-variant-numeric: tabular-nums; }
.all-done { display: inline-flex; align-items: center; gap: 5px; color: var(--ok); font-weight: 600; }
.all-done .icon { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; }

/* 工具条 */
.toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.chips { display: flex; gap: 6px; flex-wrap: wrap; }
.chip {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 11px; border-radius: 6px;
  font-size: 12.5px; color: var(--text-2);
  background: var(--panel);
  border: 1px solid var(--border);
  transition: background-color 120ms, border-color 120ms, color 120ms;
}
.chip:hover { background: var(--panel-raised); color: var(--text); }
.chip[aria-pressed='true'] {
  color: var(--brand);
  background: var(--brand-soft);
  border-color: color-mix(in srgb, var(--brand) 38%, var(--border));
  font-weight: 600;
}
.chip .n { font-size: 11px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.chip[aria-pressed='true'] .n { color: color-mix(in srgb, var(--brand) 72%, var(--text-3)); }
.btn-new {
  margin-left: auto;
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 12px; border-radius: 6px;
  font-size: 12.5px; font-weight: 600;
  color: var(--primary-text); background: var(--brand);
  border: 1px solid var(--brand);
  transition: filter 120ms;
}
.btn-new:hover { filter: brightness(.94); }
.btn-new:active { filter: brightness(.86); }
.btn-new .icon { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 2; }

/* 台账（ledger）：整块连续，不做卡片堆叠 */
.ledger {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow);
  overflow: hidden;
}
.quick-row {
  display: flex; align-items: center; gap: 10px;
  height: 48px; padding: 0 14px;
  border-bottom: 1px solid var(--border);
  transition: background-color 120ms;
}
.quick-row:focus-within { background: color-mix(in srgb, var(--panel) 82%, var(--brand)); }
.quick-plus {
  display: grid; place-items: center;
  width: 22px; height: 22px; border-radius: 6px;
  color: var(--text-3); flex: 0 0 auto;
}
.quick-row:focus-within .quick-plus { color: var(--brand); background: var(--brand-soft); }
.quick-plus .icon { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 2; }
.quick-input { flex: 1; min-width: 0; border: 0; background: transparent; height: 100%; font-size: 13.5px; outline: none; color: var(--text); }
.quick-input::placeholder { color: var(--text-3); opacity: 1; }
kbd {
  font-family: 'Cascadia Mono', 'Consolas', monospace; font-size: 10.5px;
  padding: 1px 5px; border-radius: 4px;
  color: var(--text-3); background: var(--panel-raised);
  border: 1px solid var(--border);
}
.quick-row:focus-within kbd { opacity: 0; }

/* 分组头 */
.group + .group { border-top: 1px solid var(--border); }
.group-head {
  display: flex; align-items: center; gap: 8px;
  min-height: 38px; padding: 0 14px;
  background: color-mix(in srgb, var(--panel) 46%, var(--panel-raised));
  border-bottom: 1px solid var(--border);
}
.group-head.done-head { width: 100%; text-align: left; transition: background-color 120ms; }
.group-head.done-head:hover { background: var(--panel-raised); }
.g-label { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; color: var(--text-2); }
.g-label.danger { color: var(--danger); }
.g-label .icon { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.9; }
.g-count { font-size: 11.5px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.g-extra { margin-left: auto; font-size: 11.5px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.done-head .chev {
  margin-left: auto; width: 14px; height: 14px;
  fill: none; stroke: var(--text-3); stroke-width: 2;
  transition: transform 160ms;
}
.done-head .chev.up { transform: rotate(180deg); }

/* 空状态 */
.ledger-empty { padding: 34px 16px 38px; text-align: center; color: var(--text-3); }
.ledger-empty .badge-round {
  display: inline-grid; place-items: center;
  width: 42px; height: 42px; border-radius: 50%;
  color: var(--text-3); background: var(--panel-raised); border: 1px solid var(--border);
  margin-bottom: 10px;
}
.ledger-empty .badge-round .icon { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.6; }
.ledger-empty p { margin: 0 0 10px; font-size: 12.5px; line-height: 1.6; }
.btn-ghost {
  height: 28px; padding: 0 12px; border-radius: 6px;
  font-size: 12px; color: var(--text-2);
  background: var(--panel-raised); border: 1px solid var(--border);
}
.btn-ghost:hover { border-color: var(--brand); color: var(--brand); }

@media (max-width: 1080px) {
  .checklist-page { grid-template-columns: minmax(0, 1fr) 296px; gap: 16px; }
}
@media (max-width: 900px) {
  .checklist-page { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .chip { padding-inline: 9px; }
  .btn-new { margin-left: 0; }
}
</style>
