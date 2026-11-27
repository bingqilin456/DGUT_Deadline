/**
 * 任务清单提醒（v5）单测。
 *
 * 守的几条：
 *  1. **默认关闭**：未传 taskThresholds 时，一条任务提醒都不产出；
 *  2. 只有日期（dueTime=null）时，只做 >=1 天的提醒（不猜时刻）；
 *  3. 已完成 / 无日期 的任务永不提醒；
 *  4. 改期后旧键失效（键里含到期时刻）；
 *  5. 任务键与作业/考试键物理隔离，不互相吃掉；
 *  6. 文案不能说「提交」，且纯日期时不得显示 00:00。
 */

import { describe, expect, it } from 'vitest';
import type { TaskItem } from '@dgut-deadline/shared';
import {
  planReminders,
  reminderText,
  taskReminderKey,
  type PlanContext,
} from '../reminder/planner.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** 2026-11-27 14:00 +08:00。 */
const NOW = Date.parse('2026-11-27T14:00:00+08:00');

function task(patch: Partial<TaskItem> = {}): TaskItem {
  return {
    id: 't1',
    title: '复习数据库',
    courseName: '数据库系统原理',
    dueDate: '2026-11-27',
    dueTime: '18:00',
    priority: 'normal',
    estimateMin: null,
    source: 'manual',
    linkedItemId: null,
    subtasks: [],
    done: false,
    doneAt: null,
    createdAt: '2026-11-20T00:00:00+08:00',
    updatedAt: '2026-11-20T00:00:00+08:00',
    ...patch,
  };
}

function ctx(patch: Partial<PlanContext> = {}): PlanContext {
  return {
    nowMs: NOW,
    thresholdsHours: [],
    examThresholds: [],
    notifyUnknownStatus: true,
    firedKeys: new Set<string>(),
    quietHours: { enabled: false, start: '23:00', end: '07:00' },
    ...patch,
  };
}

const ALL_ON = [
  { minutesBefore: 1440, enabled: true, urgent: false },
  { minutesBefore: 120, enabled: true, urgent: false },
  { minutesBefore: 30, enabled: true, urgent: true },
  { minutesBefore: 0, enabled: true, urgent: true },
];

describe('【核心】任务提醒默认关闭', () => {
  it('未传 taskThresholds ⇒ 一条任务提醒都不产生', () => {
    const out = planReminders([], ctx(), { tasks: [task()] });
    expect(out).toEqual([]);
  });

  it('taskThresholds 为空数组 ⇒ 同样不产生', () => {
    const out = planReminders([], ctx({ taskThresholds: [] }), { tasks: [task()] });
    expect(out).toEqual([]);
  });

  it('未传 tasks（开关关闭时调度器的真实路径）⇒ 不产生', () => {
    const out = planReminders([], ctx({ taskThresholds: ALL_ON }), {});
    expect(out).toEqual([]);
  });

  it('开启后按阈值产生到期提醒', () => {
    // 16:00 到期，现在 14:00 ⇒ 「提前 2 小时」正好此刻到期
    const out = planReminders(
      [],
      ctx({ taskThresholds: [{ minutesBefore: 120, enabled: true, urgent: false }] }),
      { tasks: [task({ dueTime: '16:00' })] },
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      kind: 'task',
      assignmentId: 't1',
      thresholdMinutes: 120,
      urgent: false,
      certainty: 'definite',
    });
  });
});

describe('任务提醒的跳过规则', () => {
  it('已完成的任务不提醒（哪怕时间已到）', () => {
    const done = task({ done: true, doneAt: '2026-11-27T10:00:00+08:00' });
    const out = planReminders([], ctx({ taskThresholds: ALL_ON }), { tasks: [done] });
    expect(out).toEqual([]);
  });

  it('没有日期的任务不提醒', () => {
    const out = planReminders([], ctx({ taskThresholds: ALL_ON }), {
      tasks: [task({ dueDate: null, dueTime: null })],
    });
    expect(out).toEqual([]);
  });

  it('逾期超过 24 小时不补发（避免通知轰炸）', () => {
    // 昨天 18:00 到期，现在已过 20 小时 ⇒ 仍在 grace 内
    const recent = task({ dueDate: '2026-11-26', dueTime: '18:00' });
    expect(planReminders([], ctx({ taskThresholds: ALL_ON }), { tasks: [recent] }).length).toBeGreaterThan(0);

    // 前天 09:00 到期 ⇒ 超过 24h，不补
    const old = task({ dueDate: '2026-11-25', dueTime: '09:00' });
    expect(planReminders([], ctx({ taskThresholds: ALL_ON }), { tasks: [old] })).toEqual([]);
  });

  it('未到触发时间的不产生（fireAt 在未来）', () => {
    // 明天 09:00 到期，提前 120 分/30 分/0 分都还没到；只有提前 1440 分刚好…
    const tomorrow = task({ dueDate: '2026-11-28', dueTime: '09:00' });
    const out = planReminders([], ctx({ taskThresholds: ALL_ON }), { tasks: [tomorrow] });
    // 11-28 09:00 - 1 天 = 11-27 09:00 < now(14:00) ⇒ 提前 1 天那条应触发
    expect(out.map((r) => r.thresholdMinutes)).toEqual([1440]);
  });

  it('已关闭的阈值不参与', () => {
    const out = planReminders(
      [],
      ctx({ taskThresholds: [{ minutesBefore: 120, enabled: false, urgent: false }] }),
      { tasks: [task()] },
    );
    expect(out).toEqual([]);
  });
});

describe('【红线】只有日期时不得伪造时刻', () => {
  it('只有日期的任务只对 >= 1 天的阈值提醒', () => {
    // 今天只有日期（无时刻），现在 14:00。提前 30 分 / 0 分都无法定位 ⇒ 必须跳过。
    const dateOnly = task({ dueDate: '2026-11-27', dueTime: null });
    const out = planReminders([], ctx({ taskThresholds: ALL_ON }), { tasks: [dateOnly] });
    // 提前 1 天 = 昨天 00:00 已过 ⇒ 触发；提前 2 小时 = 今天 22:00 未来 ⇒ 不触发
    expect(out.map((r) => r.thresholdMinutes)).toEqual([1440]);
  });

  it('只有日期时，dueAt 不是伪造的 23:59 时间戳', () => {
    const dateOnly = task({ dueDate: '2026-11-27', dueTime: null });
    const [r] = planReminders([], ctx({ taskThresholds: ALL_ON }), { tasks: [dateOnly] });
    expect(r!.dueAt).toBe('2026-11-27');
    expect(r!.dueAt).not.toContain('23:59');
  });

  it('只有日期的文案不显示 00:00，只说日期', () => {
    const dateOnly = task({ dueDate: '2026-11-27', dueTime: null });
    const [r] = planReminders([], ctx({ taskThresholds: ALL_ON }), { tasks: [dateOnly] });
    const text = reminderText(r!);
    expect(text.body).toContain('2026');
    expect(text.body).not.toContain('00:00');
  });
});

describe('任务提醒键与文案', () => {
  it('改期后键失效（键含到期毫秒）', () => {
    const a = task({ dueTime: '18:00' });
    const b = task({ dueTime: '19:00' });
    const dueA = Date.parse('2026-11-27T18:00:00+08:00');
    const dueB = Date.parse('2026-11-27T19:00:00+08:00');
    expect(taskReminderKey(a, dueA, 120)).not.toBe(taskReminderKey(b, dueB, 120));
  });

  it('任务键带 task: 前缀，不会被 clearRemindersForItem 的作业前缀误伤', () => {
    const key = taskReminderKey(task(), NOW + 4 * HOUR, 120);
    expect(key.startsWith('task:')).toBe(true);
    // 清作业 hw:5841 时前缀是 'hw:5841:'，不可能匹配到 task:
    expect(key.startsWith('hw:')).toBe(false);
    expect(key.startsWith('ulearning:')).toBe(false);
  });

  it('已触发过的键被去重', () => {
    const due = NOW + 2 * HOUR; // 16:00
    const t = task({ dueTime: '16:00' });
    const key = taskReminderKey(t, due, 120);
    const out = planReminders(
      [],
      ctx({ taskThresholds: [{ minutesBefore: 120, enabled: true, urgent: false }], firedKeys: new Set([key]) }),
      { tasks: [t] },
    );
    expect(out).toEqual([]);
  });

  it('文案说的是「任务」而不是「提交」（不暗示平台动作）', () => {
    const out = planReminders([], ctx({ taskThresholds: ALL_ON }), { tasks: [task()] });
    const all = out.map((r) => `${reminderText(r).title} ${reminderText(r).body}`).join(' ');
    expect(all).toContain('任务');
    expect(all).not.toContain('提交');
    expect(all).not.toContain('作业');
  });

  it('紧急阈值用 ⚠️ 措辞', () => {
    const out = planReminders(
      [],
      ctx({ taskThresholds: [{ minutesBefore: 120, enabled: true, urgent: true }] }),
      { tasks: [task({ dueTime: '16:00' })] },
    );
    expect(out).toHaveLength(1);
    expect(reminderText(out[0]!).title).toContain('⚠️');
  });

  it('到期时刻（0 分钟）的文案是「任务到时间了」', () => {
    // 现在正好 18:00
    const at = Date.parse('2026-11-27T18:00:00+08:00');
    const out = planReminders([], ctx({ nowMs: at, taskThresholds: [{ minutesBefore: 0, enabled: true, urgent: true }] }), {
      tasks: [task()],
    });
    expect(out).toHaveLength(1);
    expect(reminderText(out[0]!).title).toBe('任务到时间了');
  });
});

describe('任务提醒不影响作业/考试', () => {
  it('同一份 planReminders 调用里，作业提醒照常产出', () => {
    const homework = {
      kind: 'homework' as const,
      source: 'hw' as const,
      sourceAssignmentId: '5841',
      id: 'hw:5841',
      courseId: null,
      courseName: '数据库',
      title: '作业一',
      detailUrl: null,
      dueAt: '2026-11-27T16:00:00+08:00',
      duePrecision: 'datetime' as const,
      submissionStatus: 'not_submitted' as const,
      statusEvidence: 'test',
      firstSeenAt: '2026-11-20T00:00:00+08:00',
      lastSeenAt: '2026-11-20T00:00:00+08:00',
      lastSyncAt: '2026-11-20T00:00:00+08:00',
      sourceUpdatedAt: null,
    };
    const out = planReminders(
      [homework],
      ctx({
        thresholdsHours: [{ hours: 3, enabled: true, urgent: true }],
        taskThresholds: ALL_ON,
      }),
      { tasks: [task()] },
    );
    const kinds = out.map((r) => r.kind).sort();
    expect(kinds).toEqual(['homework', 'task']);
  });
});

