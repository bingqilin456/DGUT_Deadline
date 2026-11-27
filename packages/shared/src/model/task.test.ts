/**
 * 「任务清单」纯逻辑单测。
 *
 * 重点保护的红线（与 AGENTS.md 同源）：
 *  1. **只给日期时不得补 23:59**，也不得因此把当天的任务判成"已逾期"；
 *  2. 没有日期就是 null，绝不猜一个日期出来；
 *  3. 分组边界按**上海日历日**，不随运行机器时区漂移；
 *  4. normalizeTasks 对脏数据只丢弃坏条目，不整份清空、不抛错；
 *  5. 已完成任务的 `done` 是本地事实，**不映射成任何平台的提交状态**。
 */

import { describe, expect, it } from 'vitest';
import {
  TASK_GROUPS,
  TASK_LIMITS,
  bucketTasks,
  compareTasks,
  humanSpan,
  nextDeadline,
  normalizeTasks,
  parseDateKey,
  rulerPoints,
  shanghaiDateKey,
  taskDayDiff,
  taskDueLabel,
  taskDueMs,
  taskGroupOf,
  tasksOfToday,
  todayProgress,
  weekRange,
  type TaskItem,
} from './task.js';

/** 用固定的"现在"做基准，避免测试随真实时钟漂移。2026-11-26 17:15 +08:00（周四）。 */
const NOW = Date.parse('2026-11-26T17:15:00+08:00');

function task(patch: Partial<TaskItem> = {}): TaskItem {
  const base: TaskItem = {
    id: 't1',
    title: '任务',
    courseName: null,
    dueDate: null,
    dueTime: null,
    priority: 'normal',
    estimateMin: null,
    source: 'manual',
    linkedItemId: null,
    subtasks: [],
    done: false,
    doneAt: null,
    createdAt: '2026-11-20T00:00:00+08:00',
    updatedAt: '2026-11-20T00:00:00+08:00',
  };
  return { ...base, ...patch };
}

describe('日期/时刻的表示', () => {
  it('解析 YYYY-MM-DD，并拒绝不存在的日期（2 月 30 日）', () => {
    expect(parseDateKey('2026-11-26')).toEqual({ y: 2026, mo: 11, d: 26 });
    expect(parseDateKey('2026-02-30')).toBeNull();
    expect(parseDateKey('2026-13-01')).toBeNull();
    expect(parseDateKey('2026/11/26')).toBeNull();
    expect(parseDateKey('')).toBeNull();
  });

  it('只有日期时，dueMs 落在该日 00:00（上海），不是 23:59', () => {
    const ms = taskDueMs(task({ dueDate: '2026-11-26', dueTime: null }));
    expect(ms).toBe(Date.parse('2026-11-26T00:00:00+08:00'));
    // 明确断言「不是 23:59」——这是 AGENTS.md 里的关键不变量
    expect(ms).not.toBe(Date.parse('2026-11-26T23:59:00+08:00'));
  });

  it('有时刻时用该时刻', () => {
    const ms = taskDueMs(task({ dueDate: '2026-11-26', dueTime: '18:00' }));
    expect(ms).toBe(Date.parse('2026-11-26T18:00:00+08:00'));
  });

  it('没有日期 ⇒ null（不猜）', () => {
    expect(taskDueMs(task({ dueDate: null }))).toBeNull();
  });

  it('上海日历日不受运行机器时区影响', () => {
    // 2026-11-26T16:30Z = 2026-11-27 00:30 上海 ⇒ 日期键必须是 27 日
    expect(shanghaiDateKey(Date.parse('2026-11-26T16:30:00Z'))).toBe('2026-11-27');
    expect(shanghaiDateKey(NOW)).toBe('2026-11-26');
  });
});

describe('分组（taskGroupOf）', () => {
  it('只有日期且就是今天：算「今天」，即使现在是深夜也不算逾期', () => {
    const lateNight = Date.parse('2026-11-26T23:59:00+08:00');
    const t = task({ dueDate: '2026-11-26' });
    expect(taskGroupOf(t, lateNight)).toBe('today');
  });

  it('带时刻且已过：算「已逾期」', () => {
    const t = task({ dueDate: '2026-11-26', dueTime: '17:00' });
    expect(taskGroupOf(t, NOW)).toBe('overdue');
  });

  it('带时刻但还没到：算「今天」', () => {
    const t = task({ dueDate: '2026-11-26', dueTime: '18:00' });
    expect(taskGroupOf(t, NOW)).toBe('today');
  });

  it('昨天/明天/本周/之后 各归各组', () => {
    expect(taskGroupOf(task({ dueDate: '2026-11-25' }), NOW)).toBe('overdue');
    expect(taskGroupOf(task({ dueDate: '2026-11-27' }), NOW)).toBe('tomorrow');
    // 2026-11-26 是周四，本周到周日 11-29
    expect(taskGroupOf(task({ dueDate: '2026-11-29' }), NOW)).toBe('week');
    expect(taskGroupOf(task({ dueDate: '2026-11-30' }), NOW)).toBe('later');
  });

  it('已完成的任务一律进「已完成」，不再看日期（避免逾期已完成的红条）', () => {
    const t = task({ dueDate: '2026-11-01', done: true, doneAt: '2026-11-02T00:00:00+08:00' });
    expect(taskGroupOf(t, NOW)).toBe('done');
  });

  it('没有日期 ⇒ 「无日期」', () => {
    expect(taskGroupOf(task({ dueDate: null }), NOW)).toBe('nodate');
  });
});

describe('本周边界（周一 → 周日）', () => {
  it('周四算出本周一到周日', () => {
    expect(weekRange(NOW)).toEqual({ startKey: '2026-11-23', endKey: '2026-11-29' });
  });

  it('周日仍属于本周（不是下一周）', () => {
    const sunday = Date.parse('2026-11-29T12:00:00+08:00');
    expect(weekRange(sunday)).toEqual({ startKey: '2026-11-23', endKey: '2026-11-29' });
  });
});

describe('剩余文案（taskDueLabel）', () => {
  it('只有日期时必须带「仅日期」后缀', () => {
    const l = taskDueLabel(task({ dueDate: '2026-11-28' }), NOW);
    expect(l.primary).toBe('还有 2 天');
    expect(l.secondary).toContain('仅日期');
    expect(l.secondary).not.toContain('23:59');
  });

  it('今天只有日期：文案是「今天内完成」，不是某个具体时刻', () => {
    const l = taskDueLabel(task({ dueDate: '2026-11-26' }), NOW);
    expect(l.primary).toBe('今天内完成');
    expect(l.urgency).toBe('soon');
  });

  it('带时刻的今天任务给出小时分钟', () => {
    const l = taskDueLabel(task({ dueDate: '2026-11-26', dueTime: '20:45' }), NOW);
    expect(l.primary).toBe('剩 3 小时 30 分');
    expect(l.secondary).toBe('今天 20:45');
  });

  it('一小时内用分钟', () => {
    const l = taskDueLabel(task({ dueDate: '2026-11-26', dueTime: '17:45' }), NOW);
    expect(l.primary).toBe('剩 30 分钟');
    expect(l.urgency).toBe('soon');
  });

  it('已过时刻：已逾期 + overdue', () => {
    const l = taskDueLabel(task({ dueDate: '2026-11-26', dueTime: '16:00' }), NOW);
    expect(l.primary).toContain('已逾期');
    expect(l.urgency).toBe('overdue');
  });

  it('完成的显示完成时间，不再显示剩余', () => {
    const l = taskDueLabel(
      task({ dueDate: '2026-11-26', dueTime: '10:00', done: true, doneAt: '2026-11-26T15:41:00+08:00' }),
      NOW,
    );
    expect(l.primary).toBe('已完成');
    expect(l.secondary).toBe('15:41 完成');
  });
});

describe('humanSpan', () => {
  it('天 + 小时 / 小时 + 分 / 纯分钟', () => {
    expect(humanSpan(2 * 86400000 + 3 * 3600000)).toBe('2 天 3 小时');
    expect(humanSpan(3600000 + 5 * 60000)).toBe('1 小时 5 分');
    expect(humanSpan(5 * 60000)).toBe('5 分钟');
    expect(humanSpan(0)).toBe('1 分钟');
  });
});

describe('排序', () => {
  it('截止早的在前；无日期置底；同期按重要优先', () => {
    const a = task({ id: 'a', title: 'A', dueDate: '2026-11-28' });
    const b = task({ id: 'b', title: 'B', dueDate: '2026-11-27' });
    const c = task({ id: 'c', title: 'C', dueDate: null });
    const d = task({ id: 'd', title: 'D', dueDate: '2026-11-27', priority: 'high' });
    const sorted = [a, b, c, d].sort(compareTasks).map((x) => x.id);
    expect(sorted).toEqual(['d', 'b', 'a', 'c']);
  });
});

describe('分组装桶（bucketTasks）', () => {
  it('空组被丢弃，组顺序固定为 逾期→今天→明天→本周→之后→无日期→已完成', () => {
    const list = [
      task({ id: '1', dueDate: '2026-11-26', dueTime: '20:00' }),
      task({ id: '2', dueDate: '2026-11-25' }),
      task({ id: '3', dueDate: null }),
      task({ id: '4', done: true, dueDate: '2026-11-01' }),
    ];
    const buckets = bucketTasks(list, NOW);
    expect(buckets.map((b) => b.group)).toEqual(['overdue', 'today', 'nodate', 'done']);
    // 顺序必须与 TASK_GROUPS 的声明顺序一致
    const order = buckets.map((b) => TASK_GROUPS.indexOf(b.group));
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });

  it('已完成按完成时间倒序', () => {
    const list = [
      task({ id: 'old', done: true, doneAt: '2026-11-20T00:00:00+08:00' }),
      task({ id: 'new', done: true, doneAt: '2026-11-26T00:00:00+08:00' }),
    ];
    expect(bucketTasks(list, NOW)[0]!.tasks.map((t) => t.id)).toEqual(['new', 'old']);
  });
});

describe('今日进度', () => {
  it('只统计今天的任务，完成比例取整', () => {
    const list = [
      task({ id: '1', dueDate: '2026-11-26', done: true, doneAt: '2026-11-26T10:00:00+08:00' }),
      task({ id: '2', dueDate: '2026-11-26' }),
      task({ id: '3', dueDate: '2026-11-26' }),
      task({ id: '4', dueDate: '2026-11-27' }),
    ];
    expect(todayProgress(list, NOW)).toEqual({ total: 3, done: 1, pct: 33 });
    expect(tasksOfToday(list, NOW).map((t) => t.id)).toEqual(['1', '2', '3']);
  });

  it('今天没有任务时 pct=0（由 UI 决定显示「—」）', () => {
    expect(todayProgress([task({ dueDate: '2026-11-30' })], NOW)).toEqual({ total: 0, done: 0, pct: 0 });
  });
});

describe('最近截止（nextDeadline）', () => {
  it('带时刻的优先，且跳过已过期的', () => {
    const list = [
      task({ id: 'past', dueDate: '2026-11-26', dueTime: '10:00' }),
      task({ id: 'soon', dueDate: '2026-11-26', dueTime: '18:00' }),
      task({ id: 'dateOnly', dueDate: '2026-11-25' }),
    ];
    const nd = nextDeadline(list, NOW);
    expect(nd?.task.id).toBe('soon');
    expect(nd?.atMs).toBe(Date.parse('2026-11-26T18:00:00+08:00'));
  });

  it('没有可用的带时刻任务时，退化为只有日期的未来任务（atMs=null）', () => {
    const list = [task({ id: 'd', dueDate: '2026-11-28' })];
    const nd = nextDeadline(list, NOW);
    expect(nd?.task.id).toBe('d');
    expect(nd?.atMs).toBeNull();
  });

  it('没有候选 ⇒ null', () => {
    expect(nextDeadline([task({ dueDate: null })], NOW)).toBeNull();
  });
});

describe('今日刻度（rulerPoints）', () => {
  it('只收今天且带时刻的，按小时排序，hour 是当日 0–24 的浮点数', () => {
    const list = [
      task({ id: 'b', dueDate: '2026-11-26', dueTime: '18:00' }),
      task({ id: 'a', dueDate: '2026-11-26', dueTime: '09:30' }),
      task({ id: 'c', dueDate: '2026-11-26' }), // 只有日期：不上轴
      task({ id: 'd', dueDate: '2026-11-27', dueTime: '09:00' }), // 不是今天
    ];
    const pts = rulerPoints(list, NOW);
    expect(pts.map((p) => p.task.id)).toEqual(['a', 'b']);
    expect(pts[0]!.hour).toBeCloseTo(9.5, 5);
    expect(pts[1]!.hour).toBeCloseTo(18, 5);
  });
});

describe('【关键】normalizeTasks 只丢坏条目，不整份清空', () => {
  it('空/非数组输入 → 空数组，不抛错', () => {
    expect(normalizeTasks(undefined)).toEqual([]);
    expect(normalizeTasks(null)).toEqual([]);
    expect(normalizeTasks('nope')).toEqual([]);
    expect(normalizeTasks({ a: 1 })).toEqual([]);
  });

  it('脏任务被丢弃，好任务被保留', () => {
    const out = normalizeTasks([
      { id: 'ok', title: '有效的任务', dueDate: '2026-11-28', dueTime: '12:30' },
      { id: 'noTitle', title: '   ' },
      null,
      'garbage',
      { id: 'badDate', title: '坏日期', dueDate: '2026-02-30', dueTime: '25:00' },
    ]);
    expect(out.map((t) => t.id)).toEqual(['ok', 'badDate']);
    // 非法日期 ⇒ 当作没有日期，而不是留一个坏字符串或猜一个日期
    expect(out[1]!.dueDate).toBeNull();
    expect(out[1]!.dueTime).toBeNull();
  });

  it('没给时间就保持 null，绝不补 23:59', () => {
    const [t] = normalizeTasks([{ id: 'x', title: '只有日期', dueDate: '2026-11-28' }]);
    expect(t!.dueDate).toBe('2026-11-28');
    expect(t!.dueTime).toBeNull();
  });

  it('给日期但时间非法 ⇒ 时间置 null，日期保留', () => {
    const [t] = normalizeTasks([{ id: 'x', title: 'T', dueDate: '2026-11-28', dueTime: '9:00' }]);
    expect(t!.dueDate).toBe('2026-11-28');
    expect(t!.dueTime).toBeNull();
  });

  it('id 冲突时自动改号，避免「勾选/删除」作用到错误条目', () => {
    const out = normalizeTasks([
      { id: 'dup', title: 'A' },
      { id: 'dup', title: 'B' },
    ]);
    expect(out).toHaveLength(2);
    expect(new Set(out.map((t) => t.id)).size).toBe(2);
  });

  it('长度与数量上限生效（防止一条脏输入撑爆存储）', () => {
    const longTitle = 'x'.repeat(500);
    const [t] = normalizeTasks([{ id: 'a', title: longTitle }]);
    expect(t!.title).toHaveLength(TASK_LIMITS.maxTitle);

    const many = Array.from({ length: TASK_LIMITS.maxTasks + 20 }, (_, i) => ({ id: `t${i}`, title: `T${i}` }));
    expect(normalizeTasks(many)).toHaveLength(TASK_LIMITS.maxTasks);
  });

  it('完成状态会带出 doneAt；未完成则 doneAt 必为 null（不留陈旧时间）', () => {
    const out = normalizeTasks([
      { id: 'a', title: 'A', done: true },
      { id: 'b', title: 'B', done: false, doneAt: '2026-01-01T00:00:00+08:00' },
    ]);
    expect(out[0]!.doneAt).not.toBeNull();
    expect(out[1]!.doneAt).toBeNull();
  });

  it('平台来源任务保留 linkedItemId；手写任务的 linkedItemId 恒为 null', () => {
    const out = normalizeTasks([
      { id: 'a', title: 'A', source: 'hw', linkedItemId: 'hw:123' },
      { id: 'b', title: 'B', source: 'manual', linkedItemId: 'hw:456' },
      { id: 'c', title: 'C', source: 'unknown-source', linkedItemId: 'x' },
    ]);
    expect(out[0]!.source).toBe('hw');
    expect(out[0]!.linkedItemId).toBe('hw:123');
    expect(out[1]!.source).toBe('manual');
    expect(out[1]!.linkedItemId).toBeNull();
    // 未知来源降级为手写，而不是保留一个不存在的枚举值
    expect(out[2]!.source).toBe('manual');
  });

  it('预计用时被限制在合理范围，且不接受 0 / 负数', () => {
    const out = normalizeTasks([
      { id: 'a', title: 'A', estimateMin: 0 },
      { id: 'b', title: 'B', estimateMin: -5 },
      { id: 'c', title: 'C', estimateMin: 999999 },
    ]);
    expect(out[0]!.estimateMin).toBeNull();
    expect(out[1]!.estimateMin).toBeNull();
    expect(out[2]!.estimateMin).toBe(TASK_LIMITS.maxEstimateMin);
  });
});

describe('taskDayDiff', () => {
  it('跨日按日历日计算，不受时刻影响', () => {
    expect(taskDayDiff(task({ dueDate: '2026-11-26' }), NOW)).toBe(0);
    expect(taskDayDiff(task({ dueDate: '2026-11-27' }), NOW)).toBe(1);
    expect(taskDayDiff(task({ dueDate: '2026-11-25' }), NOW)).toBe(-1);
    expect(taskDayDiff(task({ dueDate: null }), NOW)).toBeNull();
  });
});
