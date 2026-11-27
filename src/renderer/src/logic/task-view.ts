/**
 * 渲染层「任务清单」的视图逻辑。
 *
 * 纯计算都放在 `@dgut-deadline/shared`（packages/shared/src/model/task.ts），
 * 这里只做**渲染进程专有的**事情：
 *   - 分组顺序 / 折叠状态
 *   - 从平台数据里挑出「还没加入清单」的候选
 *   - 各种展示用的小工具（日历日文案、主题名）
 *
 * 为什么不再复制一份分组算法：分组里的「只有日期不算逾期」「按上海日历日」
 * 都是红线级细节，两份实现必然漂移（本项目已经因此踩过考试阶段的坑）。
 */

import type { UiAssignment } from '../../../shared/ipc';
import {
  TASK_GROUPS,
  type TaskGroup,
  type TaskItem,
  type TaskSource,
  type TodayProgress,
  type TaskDueLabel,
  bucketTasks,
  formatDateKey,
  nextDeadline,
  relativeDayWord,
  rulerPoints,
  shanghaiDateKey,
  taskDayDiff,
  taskDueLabel,
  taskGroupOf,
  todayProgress,
  type RulerPoint,
} from '@dgut-deadline/shared';

export {
  TASK_GROUPS,
  bucketTasks,
  formatDateKey,
  nextDeadline,
  relativeDayWord,
  rulerPoints,
  shanghaiDateKey,
  taskDayDiff,
  taskDueLabel,
  taskGroupOf,
  todayProgress,
};
export type { TaskDueLabel, TaskGroup, TaskItem, TaskSource, TodayProgress, RulerPoint };

/** 筛选 Tab。 */
export type TaskFilter = 'all' | 'today' | 'week' | 'platform' | 'done';

export const TASK_FILTERS: { id: TaskFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'today', label: '今天' },
  { id: 'week', label: '本周' },
  { id: 'platform', label: '来自平台' },
  { id: 'done', label: '已完成' },
];

/** 分组展示定义（顺序即渲染顺序；空组不渲染）。 */
export interface GroupView {
  group: TaskGroup;
  label: string;
  tasks: TaskItem[];
  /** 「今天」组右侧的 x/y 完成；其它组为 null。 */
  todayDone: number | null;
  todayTotal: number | null;
  danger: boolean;
  collapsible: boolean;
  collapsed: boolean;
}

/** 某天是周几，用于标题旁「11月26日 星期四」。 */
const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;

export function todayHeading(nowMs: number): string {
  // 用上海日历日反推，避免宿主时区不同导致"今天"错一天。
  const d = new Date(Date.parse(`${shanghaiDateKey(nowMs)}T00:00:00+08:00`) + 8 * 3600 * 1000);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${WEEKDAYS[d.getUTCDay()]}`;
}

/** 筛选判定。全部逻辑只依赖任务自身字段，不看平台数据。 */
export function matchesFilter(t: TaskItem, filter: TaskFilter, nowMs: number): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'done':
      return t.done;
    case 'platform':
      return t.source !== 'manual';
    case 'today':
      return t.dueDate === shanghaiDateKey(nowMs);
    case 'week': {
      if (!t.dueDate) return false;
      const diff = taskDayDiff(t, nowMs);
      return diff !== null && diff >= 0 && taskGroupOf(t, nowMs) !== 'later';
    }
  }
}

/** 组装分组视图。已完成组可以折叠，其它组始终展开。 */
export function buildGroups(
  tasks: readonly TaskItem[],
  filter: TaskFilter,
  nowMs: number,
  doneOpen: boolean,
): GroupView[] {
  const visible = tasks.filter((t) => matchesFilter(t, filter, nowMs));
  const buckets = bucketTasks(visible, nowMs);
  const progress = todayProgress(tasks, nowMs);
  const expandedDone = filter === 'done' ? true : doneOpen;

  return buckets.map((b) => ({
    group: b.group,
    label: GROUP_LABELS[b.group],
    tasks: b.tasks,
    todayDone: b.group === 'today' ? progress.done : null,
    todayTotal: b.group === 'today' ? progress.total : null,
    danger: b.group === 'overdue',
    collapsible: b.group === 'done',
    collapsed: b.group === 'done' ? !expandedDone : false,
  }));
}

const GROUP_LABELS: Record<TaskGroup, string> = {
  overdue: '已逾期',
  today: '今天',
  tomorrow: '明天',
  week: '本周',
  later: '之后',
  nodate: '无日期',
  done: '已完成',
};

/** 「来自平台」候选：平台条目里尚未被加入清单的。 */
export interface ImportCandidate {
  id: string;
  title: string;
  courseName: string | null;
  /** 截止日期键；null 表示平台没给可用的日期。 */
  dueDate: string | null;
  /** `HH:mm`；null 表示只有日期（平台未给出时刻）。 */
  dueTime: string | null;
  source: TaskSource;
  /** 悬停说明：这条来自哪个平台、原本是什么类型。 */
  hint: string;
}

/**
 * 从平台数据组装候选。
 *
 * ⚠️ 只读：这里绝不修改 assignments，也不据标题猜类型；
 * `kind` 决定它是"作业"还是"考试"（用户 2026-11-11 决策：按接口来源分类）。
 */
export function importCandidates(
  assignments: readonly UiAssignment[],
  tasks: readonly TaskItem[],
): ImportCandidate[] {
  const linked = new Set(
    tasks.map((t) => t.linkedItemId).filter((x): x is string => typeof x === 'string' && x.length > 0),
  );

  const out: ImportCandidate[] = [];
  for (const a of assignments) {
    if (linked.has(a.id)) continue;
    // 已完成/已交卷的条目没必要再"加入待办"：它们已经结束，加进来只会占地方。
    const finished =
      a.kind === 'exam' ? a.attendance === 'submitted' : a.submissionStatus === 'submitted';
    if (finished) continue;

    const anchor = a.kind === 'exam' ? a.startsAt : a.dueAt;
    const parsed = splitPlatformTime(anchor, a.kind === 'exam' ? 'datetime' : a.duePrecision);
    if (!parsed) continue;

    out.push({
      id: a.id,
      title: a.title,
      courseName: a.courseName,
      dueDate: parsed.date,
      dueTime: parsed.time,
      source: a.source === 'hw' ? 'hw' : 'ulearning',
      hint: `${a.kind === 'exam' ? '考试' : '作业'}来自${a.sourceLabel}`,
    });
  }

  // 最近的在前：用户最可能先加"明天要交的"。
  return out.sort((x, y) => {
    const xk = `${x.dueDate ?? '9999'} ${x.dueTime ?? '99:99'}`;
    const yk = `${y.dueDate ?? '9999'} ${y.dueTime ?? '99:99'}`;
    return xk < yk ? -1 : xk > yk ? 1 : x.title.localeCompare(y.title, 'zh-CN');
  });
}

/**
 * 平台 ISO 时间 → 上海日历日 + 时刻。
 *
 * 精度为 `date` 时**必须**把时刻剥成 null（红线：只给日期不得补 23:59）；
 * 精度为 `none`/解析失败返回 null（不猜）。
 */
export function splitPlatformTime(
  iso: string | null,
  precision: 'datetime' | 'date' | 'none',
): { date: string; time: string | null } | null {
  if (!iso || precision === 'none') return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const shifted = new Date(ms + 8 * 3600 * 1000);
  const date = `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(
    shifted.getUTCDate(),
  ).padStart(2, '0')}`;
  if (precision === 'date') return { date, time: null };
  const time = `${String(shifted.getUTCHours()).padStart(2, '0')}:${String(shifted.getUTCMinutes()).padStart(2, '0')}`;
  return { date, time };
}

/** 生成任务 id（不需要密码学随机：本地唯一即可）。 */
export function newTaskId(): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `t${Date.now().toString(36)}${rnd}`;
}

/** 当前时刻的 ISO（本地任务时间一律存 ISO，便于排序与迁移）。 */
export function nowIso(): string {
  return new Date().toISOString();
}

/** 任务来源徽标文案（与平台徽标同一套词表）。 */
export function sourceText(source: TaskSource): string {
  if (source === 'hw') return '作业平台';
  if (source === 'ulearning') return '优学院';
  return '手写';
}

/** 供模板用的紧凑摘要（避免模板里堆表达式）。 */
export interface TaskRowView {
  due: TaskDueLabel;
  completedToday: boolean;
  subtaskDone: number;
  subtaskTotal: number;
  isOverdue: boolean;
  isSoon: boolean;
}

export function rowView(t: TaskItem, nowMs: number): TaskRowView {
  const due = taskDueLabel(t, nowMs);
  const doneAt = t.doneAt ? Date.parse(t.doneAt) : NaN;
  return {
    due,
    completedToday: t.done && !Number.isNaN(doneAt) && shanghaiDateKey(doneAt) === shanghaiDateKey(nowMs),
    subtaskDone: t.subtasks.filter((s) => s.done).length,
    subtaskTotal: t.subtasks.length,
    isOverdue: due.urgency === 'overdue',
    isSoon: due.urgency === 'soon',
  };
}
