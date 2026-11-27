/**
 * 「任务清单」领域模型（用户 2026-11-26 决策：在作业列表之外，另加一份**自己写**的待办清单）。
 *
 * ══════════════════════════════════════════════════════════════════════
 * 为什么它是**独立模型**，而不是给 Assignment 加一个 `done` 字段
 * ══════════════════════════════════════════════════════════════════════
 * 1. 红线 1/3：平台数据是**只读事实**，本地清单是**用户自己的待办**。两者混在一个类型里，
 *    迟早会写出「完成任务 => 回写平台已提交」这种伪造。
 * 2. `Assignment.submissionStatus` 只能来自平台字段；本文件的 `done` 只是"我做完这件事了"，
 *    语义完全不同，因此**不复用**、也不参与任何提交状态统计。
 * 3. 列表实体是判别联合 `Assignment | ExamItem`，塞进去会污染 `kind` 穷尽检查。
 *
 * ══════════════════════════════════════════════════════════════════════
 * 时间表示（与 packages/shared/model/datetime.ts 同一套约定）
 * ══════════════════════════════════════════════════════════════════════
 *  - 统一按 Asia/Shanghai（固定 +08:00，无夏令时）展示与计算。
 *  - 任务的时间拆成「日期」+「时刻」两个字段，**不是一个 ISO 字符串**：
 *    这样「只有日期没有时间」可以如实表达为 `dueTime: null`，
 *    不可能被某个 `new Date(...)` 顺手补成 23:59 或 00:00（红线：不把不确定伪装成确定）。
 *  - 没有日期 ⇒ `dueDate: null, dueTime: null`。
 *  - **绝不**用 23:59 当"只有日期"的隐含时刻；分组与提醒都明确带 `（仅日期）` 文案。
 */

import type { SourceId } from './assignment.js';

/** 任务来源：手写，或从某个平台的截止时间「加入」而来。 */
export const TASK_SOURCES = ['manual', 'hw', 'ulearning'] as const;
export type TaskSource = (typeof TASK_SOURCES)[number];

export type TaskPriority = 'normal' | 'high';

export interface TaskSubtask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskItem {
  id: string;
  title: string;
  /** 课程名；未分类为 null（不编造"未分类"字样，展示层决定怎么写）。 */
  courseName: string | null;
  /**
   * 截止日期 `YYYY-MM-DD`（Asia/Shanghai 日历日）。null = 没有截止日期。
   * 只校验形态与真实性，不做"补一个月"之类的猜测。
   */
  dueDate: string | null;
  /** 截止时刻 `HH:mm`（24 小时制）。null = 只有日期，**不补任何默认时刻**。 */
  dueTime: string | null;
  priority: TaskPriority;
  /** 预计用时（分钟）；null = 未填。 */
  estimateMin: number | null;
  source: TaskSource;
  /**
   * 来源平台条目的 id（`${source}:${sourceAssignmentId}`），仅 source !== 'manual' 时有值。
   * 用途：显示「来自平台」徽标，且**仅用于展示**；不据此回写任何平台状态。
   */
  linkedItemId: string | null;
  subtasks: TaskSubtask[];
  done: boolean;
  doneAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** 演示数据标记（演示模式下的虚构任务，UI 必须显著标注）。 */
  isDemo?: boolean;
}

/** 分组：逾期 → 今天 → 明天 → 本周 → 之后 → 无日期 → 已完成。 */
export const TASK_GROUPS = ['overdue', 'today', 'tomorrow', 'week', 'later', 'nodate', 'done'] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];

export const TASK_GROUP_LABELS: Record<TaskGroup, string> = {
  overdue: '已逾期',
  today: '今天',
  tomorrow: '明天',
  week: '本周',
  later: '之后',
  nodate: '无日期',
  done: '已完成',
};

/** Asia/Shanghai 固定偏移（无夏令时，可安全做纯数值运算）。 */
const TZ_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 某个时刻所在的上海日历日 00:00 对应的毫秒时间戳。 */
export function shanghaiDayStartMs(nowMs: number): number {
  const d = new Date(nowMs + TZ_MS);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - TZ_MS;
}

/** `YYYY-MM-DD`（上海日历日）。 */
export function shanghaiDateKey(ms: number): string {
  const d = new Date(ms + TZ_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** 解析 `YYYY-MM-DD`，并校验该日真实存在（2 月 30 日判非法）。 */
export function parseDateKey(raw: string): { y: number; mo: number; d: number } | null {
  const m = DATE_KEY_RE.exec(raw);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return { y, mo, d };
}

/** 把「日期 + 时刻」折算成毫秒；时刻缺失时用该日 00:00（仅供排序定位，不展示成"截止 00:00"）。 */
export function taskDueMs(t: Pick<TaskItem, 'dueDate' | 'dueTime'>): number | null {
  if (!t.dueDate) return null;
  const p = parseDateKey(t.dueDate);
  if (!p) return null;
  const [h, mi] = t.dueTime ? t.dueTime.split(':').map(Number) : [0, 0];
  return Date.UTC(p.y, p.mo - 1, p.d, h!, mi!) - TZ_MS;
}

/** 与"今天"相差的日历天数（正数=将来）。无日期返回 null。 */
export function taskDayDiff(t: Pick<TaskItem, 'dueDate'>, nowMs: number): number | null {
  if (!t.dueDate) return null;
  const p = parseDateKey(t.dueDate);
  if (!p) return null;
  const dayStart = Date.UTC(p.y, p.mo - 1, p.d) - TZ_MS;
  return Math.round((dayStart - shanghaiDayStartMs(nowMs)) / DAY_MS);
}

/** 周一到周日（上海日历）的日期键，用于「本周」分组边界。 */
export function weekRange(nowMs: number): { startKey: string; endKey: string } {
  const todayStart = shanghaiDayStartMs(nowMs);
  const dow = new Date(todayStart + TZ_MS).getUTCDay(); // 0=周日
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  const start = todayStart + offsetToMonday * DAY_MS;
  return { startKey: shanghaiDateKey(start), endKey: shanghaiDateKey(start + 6 * DAY_MS) };
}

/**
 * 分组。
 *
 * 关键取舍（有意为之，别"优化"掉）：
 *  - **先按日期字符串比较，再看时刻**：只有日期的任务在当天永远不会变成"已逾期"，
 *    否则用户晚上 8 点看到"今天内完成"的任务被染红，会以为是漏期。
 *  - 跨过当天 24:00 才逾期。
 *  - 带时刻的任务一旦过了那个时刻就算逾期（有精确证据才敢判）。
 */
export function taskGroupOf(t: TaskItem, nowMs: number): TaskGroup {
  if (t.done) return 'done';
  if (!t.dueDate) return 'nodate';

  const diff = taskDayDiff(t, nowMs);
  if (diff === null) return 'nodate';
  if (diff < 0) return 'overdue';
  if (diff > 0) {
    if (diff === 1) return 'tomorrow';
    const { endKey } = weekRange(nowMs);
    if (t.dueDate <= endKey) return 'week';
    return 'later';
  }
  // 当天：带时刻且已过 ⇒ 逾期；只有日期 ⇒ 今天内完成。
  if (t.dueTime) {
    const at = taskDueMs(t);
    if (at !== null && at < nowMs) return 'overdue';
  }
  return 'today';
}

export type TaskUrgency = '' | 'soon' | 'overdue';

export interface TaskDueLabel {
  /** 右侧主文案，例如「剩 2 小时 15 分」「还有 3 天」。 */
  primary: string;
  /** 右侧次文案：绝对日期时刻，或完成时间。 */
  secondary: string;
  urgency: TaskUrgency;
}

/** 中文短日期：`11月26日`。 */
export function formatDateKey(key: string): string {
  const p = parseDateKey(key);
  return p ? `${p.mo}月${p.d}日` : key;
}

/** 相对今天的天数说成人话；超出 ±2 天返回 null（由调用方退化到绝对日期）。 */
export function relativeDayWord(diff: number | null): string | null {
  if (diff === null) return null;
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  return null;
}

/** 时长文案（中文，最多两个单位）。 */
export function humanSpan(ms: number): string {
  const abs = Math.abs(ms);
  if (abs >= DAY_MS) {
    const d = Math.floor(abs / DAY_MS);
    const h = Math.floor((abs % DAY_MS) / HOUR_MS);
    return h > 0 ? `${d} 天 ${h} 小时` : `${d} 天`;
  }
  if (abs >= HOUR_MS) {
    const h = Math.floor(abs / HOUR_MS);
    const m = Math.floor((abs % HOUR_MS) / MINUTE_MS);
    return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
  }
  return `${Math.max(1, Math.floor(abs / MINUTE_MS))} 分钟`;
}

/**
 * 右侧「剩余」文案。
 *
 * 只有日期时**必须**带「仅日期」后缀（与 datetime.formatRemaining 同一套红线约定），
 * 让用户一眼知道"平台/我没给具体几点"，而不是以为 23:59 是已知事实。
 */
export function taskDueLabel(t: TaskItem, nowMs: number): TaskDueLabel {
  if (t.done) {
    const at = t.doneAt ? Date.parse(t.doneAt) : NaN;
    let secondary = '';
    if (!Number.isNaN(at)) {
      const sameDay = shanghaiDateKey(at) === shanghaiDateKey(nowMs);
      secondary = sameDay
        ? `${pad2(new Date(at + TZ_MS).getUTCHours())}:${pad2(new Date(at + TZ_MS).getUTCMinutes())} 完成`
        : `${formatDateKey(shanghaiDateKey(at))} 完成`;
    }
    return { primary: '已完成', secondary, urgency: '' };
  }

  if (!t.dueDate) return { primary: '无截止', secondary: '待安排', urgency: '' };

  const diff = taskDayDiff(t, nowMs) ?? 0;
  const word = relativeDayWord(diff);
  const dayText = word ?? formatDateKey(t.dueDate);

  if (!t.dueTime) {
    const suffix = '（仅日期）';
    if (diff < 0) {
      return {
        primary: `已逾期 ${-diff} 天`,
        secondary: `${dayText}${suffix}`,
        urgency: 'overdue',
      };
    }
    if (diff === 0) return { primary: '今天内完成', secondary: `今天${suffix}`, urgency: 'soon' };
    return {
      primary: `还有 ${diff} 天`,
      secondary: `${dayText}${suffix}`,
      urgency: diff <= 2 ? 'soon' : '',
    };
  }

  const at = taskDueMs(t);
  const secondary = `${word ? `${word} ` : `${formatDateKey(t.dueDate)} `}${t.dueTime}`;
  if (at === null) return { primary: '时间待确认', secondary, urgency: '' };

  const left = at - nowMs;
  if (left < 0) {
    return { primary: `已逾期 ${humanSpan(left)}`, secondary, urgency: 'overdue' };
  }
  if (left < HOUR_MS) {
    return { primary: `剩 ${Math.max(1, Math.floor(left / MINUTE_MS))} 分钟`, secondary, urgency: 'soon' };
  }
  if (left < DAY_MS) return { primary: `剩 ${humanSpan(left)}`, secondary, urgency: 'soon' };
  return { primary: `还有 ${Math.ceil(left / DAY_MS)} 天`, secondary, urgency: '' };
}

/** 未完成任务的排序：截止早的在前，无日期置底；同日同时刻按优先级。 */
export function compareTasks(a: TaskItem, b: TaskItem): number {
  const ad = a.dueDate ? (taskDueMs(a) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
  const bd = b.dueDate ? (taskDueMs(b) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
  if (ad !== bd) return ad - bd;
  const pr = (x: TaskItem): number => (x.priority === 'high' ? 0 : 1);
  if (pr(a) !== pr(b)) return pr(a) - pr(b);
  return a.title.localeCompare(b.title, 'zh-CN');
}

/** 已完成任务排序：最近完成的在前。 */
export function compareDoneTasks(a: TaskItem, b: TaskItem): number {
  const at = a.doneAt ? Date.parse(a.doneAt) : 0;
  const bt = b.doneAt ? Date.parse(b.doneAt) : 0;
  if (at !== bt) return bt - at;
  return a.title.localeCompare(b.title, 'zh-CN');
}

/** 按分组切好的结果（空组由调用方决定是否隐藏）。 */
export interface TaskGroupBucket {
  group: TaskGroup;
  tasks: TaskItem[];
}

export function bucketTasks(list: readonly TaskItem[], nowMs: number): TaskGroupBucket[] {
  const buckets = new Map<TaskGroup, TaskItem[]>();
  for (const g of TASK_GROUPS) buckets.set(g, []);
  for (const t of list) buckets.get(taskGroupOf(t, nowMs))!.push(t);
  for (const [g, arr] of buckets) {
    arr.sort(g === 'done' ? compareDoneTasks : compareTasks);
  }
  return TASK_GROUPS.map((group) => ({ group, tasks: buckets.get(group)! })).filter((b) => b.tasks.length > 0);
}

/** 今天的任务（按日期键匹配；已完成也算，进度环要用）。 */
export function tasksOfToday(list: readonly TaskItem[], nowMs: number): TaskItem[] {
  const today = shanghaiDateKey(nowMs);
  return list.filter((t) => t.dueDate === today);
}

export interface TodayProgress {
  total: number;
  done: number;
  /** 0–100 的整数；total=0 时为 0（调用方负责显示"—"而不是 "0%"）。 */
  pct: number;
}

export function todayProgress(list: readonly TaskItem[], nowMs: number): TodayProgress {
  const todays = tasksOfToday(list, nowMs);
  const done = todays.filter((t) => t.done).length;
  const total = todays.length;
  return { total, done, pct: total === 0 ? 0 : Math.round((done / total) * 100) };
}

/** 最近的未完成截止（带时刻的优先按时刻，其次只有日期的任务）。 */
export function nextDeadline(
  list: readonly TaskItem[],
  nowMs: number,
): { task: TaskItem; atMs: number | null } | null {
  const pending = list.filter((t) => !t.done && t.dueDate);
  const timed = pending
    .filter((t) => t.dueTime !== null)
    .map((t) => ({ task: t, atMs: taskDueMs(t) }))
    .filter((x): x is { task: TaskItem; atMs: number } => x.atMs !== null && x.atMs >= nowMs)
    .sort((a, b) => a.atMs - b.atMs);
  if (timed.length > 0) return timed[0]!;

  const dateOnly = pending
    .filter((t) => t.dueTime === null && (taskDayDiff(t, nowMs) ?? 0) >= 0)
    .sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : 1));
  if (dateOnly.length > 0) return { task: dateOnly[0]!, atMs: null };
  return null;
}

/** 今日刻度轴上的点（只收带时刻的今日任务）。 */
export interface RulerPoint {
  task: TaskItem;
  atMs: number;
  /** 自当日 00:00 起的小时数（0–24，含小数）。 */
  hour: number;
}

export function rulerPoints(list: readonly TaskItem[], nowMs: number): RulerPoint[] {
  const dayStart = shanghaiDayStartMs(nowMs);
  return tasksOfToday(list, nowMs)
    .filter((t) => t.dueTime !== null)
    .map((t) => {
      const atMs = taskDueMs(t);
      if (atMs === null) return null;
      return { task: t, atMs, hour: (atMs - dayStart) / HOUR_MS };
    })
    .filter((x): x is RulerPoint => x !== null)
    .sort((a, b) => a.hour - b.hour);
}

// ══════════════════════════════════════════════════════════════════════
// 校验 / 归一化（主进程落盘前必须过一遍：渲染进程不可信）
// ══════════════════════════════════════════════════════════════════════

export const TASK_LIMITS = {
  maxTasks: 500,
  maxTitle: 200,
  maxCourse: 60,
  maxSubtasks: 50,
  maxSubtaskTitle: 120,
  maxEstimateMin: 24 * 60,
} as const;

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

function asIso(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const t = Date.parse(value);
  return Number.isNaN(t) ? fallback : new Date(t).toISOString();
}

function normSubtask(raw: unknown, index: number): TaskSubtask | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r['title'] === 'string' ? r['title'].trim() : '';
  if (!title) return null;
  const idRaw = typeof r['id'] === 'string' && r['id'].trim() ? r['id'].trim() : `s${index}`;
  return {
    id: clip(idRaw, 64),
    title: clip(title, TASK_LIMITS.maxSubtaskTitle),
    done: r['done'] === true,
  };
}

function normTask(raw: unknown, nowIso: string, index: number): TaskItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const title = typeof r['title'] === 'string' ? r['title'].trim() : '';
  if (!title) return null;

  const dueDateRaw = typeof r['dueDate'] === 'string' ? r['dueDate'].trim() : '';
  // 日期非法 ⇒ 当作"没有日期"，绝不留一个坏字符串进存储（也绝不猜一个日期出来）。
  const dueDate = dueDateRaw && parseDateKey(dueDateRaw) ? dueDateRaw : null;

  const dueTimeRaw = typeof r['dueTime'] === 'string' ? r['dueTime'].trim() : '';
  const dueTime = dueDate && TIME_RE.test(dueTimeRaw) ? dueTimeRaw : null;

  const sourceRaw = typeof r['source'] === 'string' ? r['source'] : 'manual';
  const source: TaskSource = (TASK_SOURCES as readonly string[]).includes(sourceRaw)
    ? (sourceRaw as TaskSource)
    : 'manual';

  const done = r['done'] === true;
  const idRaw = typeof r['id'] === 'string' && r['id'].trim() ? r['id'].trim() : `t${index}`;

  const courseRaw = typeof r['courseName'] === 'string' ? r['courseName'].trim() : '';
  const estimate = typeof r['estimateMin'] === 'number' && Number.isFinite(r['estimateMin'])
    ? Math.round(r['estimateMin'])
    : null;

  const linkedRaw = typeof r['linkedItemId'] === 'string' ? r['linkedItemId'].trim() : '';
  const subtasksRaw = Array.isArray(r['subtasks']) ? r['subtasks'] : [];

  const subtasks = subtasksRaw
    .slice(0, TASK_LIMITS.maxSubtasks)
    .map((s, i) => normSubtask(s, i))
    .filter((s): s is TaskSubtask => s !== null);

  return {
    id: clip(idRaw, 64),
    title: clip(title, TASK_LIMITS.maxTitle),
    courseName: courseRaw ? clip(courseRaw, TASK_LIMITS.maxCourse) : null,
    dueDate,
    dueTime,
    priority: r['priority'] === 'high' ? 'high' : 'normal',
    estimateMin:
      estimate !== null && estimate > 0 ? Math.min(estimate, TASK_LIMITS.maxEstimateMin) : null,
    source,
    linkedItemId: source !== 'manual' && linkedRaw ? clip(linkedRaw, 128) : null,
    subtasks,
    done,
    doneAt: done ? asIso(r['doneAt'], nowIso) : null,
    createdAt: asIso(r['createdAt'], nowIso),
    updatedAt: asIso(r['updatedAt'], nowIso),
  };
}

/**
 * 归一化任意输入为合法任务列表。
 *
 * 设计原则：**永不抛错**。渲染进程传来的东西一律当作不可信数据，
 * 坏条目直接丢弃而不是让整个保存失败（否则一条脏数据会让用户整份清单写不进去）。
 * 但丢弃不能悄悄扩大到"全部清空"：只要有一条能解析，就保留那一条。
 */
export function normalizeTasks(input: unknown): TaskItem[] {
  if (!Array.isArray(input)) return [];
  const nowIso = new Date().toISOString();
  const seen = new Set<string>();
  const out: TaskItem[] = [];
  for (const raw of input.slice(0, TASK_LIMITS.maxTasks)) {
    const t = normTask(raw, nowIso, out.length);
    if (!t) continue;
    // id 冲突会让「删除/勾选」作用到错误条目，这里直接重新发一个。
    if (seen.has(t.id)) t.id = `${t.id}-${out.length}`;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

/** 任务来源的展示文案（与平台徽标同一套词表）。 */
export function taskSourceLabel(source: TaskSource): string {
  if (source === 'hw') return '作业平台';
  if (source === 'ulearning') return '优学院';
  return '手写';
}

/** 平台条目 → 任务的来源标签（供「来自平台」列表使用）。 */
export function sourceIdToTaskSource(source: SourceId): TaskSource {
  return source === 'hw' ? 'hw' : 'ulearning';
}
