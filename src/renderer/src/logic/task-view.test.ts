/**
 * 任务清单视图逻辑单测（渲染层专有部分）。
 *
 * shared 里的分组/文案已经有单测（packages/shared/src/model/task.test.ts），
 * 这里只测**这一层新增的东西**：
 *  - 筛选（全部/今天/本周/来自平台/已完成）的语义；
 *  - 分组的折叠状态；
 *  - 「来自平台」候选的挑选规则（红线：已提交/已交卷的不再当待办，
 *    只有日期时时刻必须是 null）。
 */

import { describe, expect, it } from 'vitest';
import type { UiAssignment } from '../../../shared/ipc';
import type { TaskItem } from '@dgut-deadline/shared';
import {
  buildGroups,
  importCandidates,
  matchesFilter,
  splitPlatformTime,
  todayHeading,
  type TaskFilter,
} from './task-view';

const NOW = Date.parse('2026-11-26T17:15:00+08:00'); // 周四

function task(patch: Partial<TaskItem> = {}): TaskItem {
  return {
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
    ...patch,
  };
}

/** 造一条平台作业（字段形状与真实 UiAssignment 一致）。 */
function platformHomework(patch: Record<string, unknown> = {}): UiAssignment {
  return {
    kind: 'homework',
    source: 'hw',
    sourceAssignmentId: '5841',
    id: 'hw:5841',
    courseId: null,
    courseName: '数据库系统原理',
    title: '作业一',
    detailUrl: null,
    dueAt: '2026-11-28T23:59:00+08:00',
    duePrecision: 'datetime',
    submissionStatus: 'not_submitted',
    statusEvidence: 'plan.submitted=false',
    firstSeenAt: '2026-11-20T00:00:00+08:00',
    lastSeenAt: '2026-11-20T00:00:00+08:00',
    lastSyncAt: '2026-11-20T00:00:00+08:00',
    sourceUpdatedAt: null,
    sourceLabel: '莞工作业平台',
    overridden: false,
    ...patch,
  } as UiAssignment;
}

function platformExam(patch: Record<string, unknown> = {}): UiAssignment {
  return {
    kind: 'exam',
    source: 'ulearning',
    sourceAssignmentId: 'exam:1@1763000000000',
    id: 'ulearning:exam:1@1763000000000',
    courseId: null,
    courseName: '数据库系统原理',
    title: '期中考试',
    detailUrl: null,
    examId: '1',
    startsAt: '2026-12-01T09:00:00+08:00',
    endsAt: '2026-12-01T11:00:00+08:00',
    timePrecision: 'datetime',
    venue: null,
    attendance: 'not_submitted',
    attendanceEvidence: 'answerTimes=0',
    firstSeenAt: '2026-11-20T00:00:00+08:00',
    lastSeenAt: '2026-11-20T00:00:00+08:00',
    lastSyncAt: '2026-11-20T00:00:00+08:00',
    sourceUpdatedAt: null,
    sourceLabel: '优学院 LMS',
    overridden: false,
    ...patch,
  } as UiAssignment;
}

describe('todayHeading', () => {
  it('给出「11月26日 星期四」这种当天标题', () => {
    expect(todayHeading(NOW)).toBe('11月26日 星期四');
  });
});

describe('筛选（matchesFilter）', () => {
  const cases: { filter: TaskFilter; task: TaskItem; expect: boolean; why: string }[] = [
    { filter: 'all', task: task(), expect: true, why: '全部包含任何任务' },
    {
      filter: 'today',
      task: task({ dueDate: '2026-11-26' }),
      expect: true,
      why: '今天：按上海日期键匹配',
    },
    { filter: 'today', task: task({ dueDate: '2026-11-27' }), expect: false, why: '明天不算今天' },
    { filter: 'today', task: task({ dueDate: null }), expect: false, why: '无日期不算今天' },
    {
      filter: 'week',
      task: task({ dueDate: '2026-11-26' }),
      expect: true,
      why: '本周：今天在内',
    },
    {
      filter: 'week',
      task: task({ dueDate: '2026-11-29' }),
      expect: true,
      why: '本周：周日仍在本周',
    },
    {
      filter: 'week',
      task: task({ dueDate: '2026-11-30' }),
      expect: false,
      why: '本周：下周一不在本周',
    },
    {
      filter: 'week',
      task: task({ dueDate: '2026-11-25' }),
      expect: false,
      why: '本周：已经过去的日期不算"本周要做"',
    },
    {
      filter: 'platform',
      task: task({ source: 'hw', linkedItemId: 'hw:1' }),
      expect: true,
      why: '来自平台：平台来源',
    },
    { filter: 'platform', task: task({ source: 'manual' }), expect: false, why: '来自平台：手写不算' },
    { filter: 'done', task: task({ done: true }), expect: true, why: '已完成' },
    { filter: 'done', task: task({ done: false }), expect: false, why: '未完成不算已完成' },
  ];

  it.each(cases)('$filter / $why', ({ filter, task: t, expect: want }) => {
    expect(matchesFilter(t, filter, NOW)).toBe(want);
  });
});

describe('分组视图（buildGroups）', () => {
  it('只渲染非空分组，且顺序固定', () => {
    const list = [
      task({ id: '1', dueDate: '2026-11-26', dueTime: '20:00' }),
      task({ id: '2', dueDate: '2026-11-25' }),
      task({ id: '3', done: true, doneAt: '2026-11-26T10:00:00+08:00' }),
    ];
    expect(buildGroups(list, 'all', NOW, false).map((g) => g.group)).toEqual([
      'overdue',
      'today',
      'done',
    ]);
  });

  it('「今天」组带完成计数，「已逾期」组标 danger', () => {
    const list = [
      task({ id: '1', dueDate: '2026-11-26', done: true, doneAt: '2026-11-26T10:00:00+08:00' }),
      task({ id: '2', dueDate: '2026-11-26' }),
      task({ id: '3', dueDate: '2026-11-25' }),
    ];
    const groups = buildGroups(list, 'all', NOW, false);
    const today = groups.find((g) => g.group === 'today')!;
    expect(today.todayDone).toBe(1);
    expect(today.todayTotal).toBe(2);
    expect(groups.find((g) => g.group === 'overdue')!.danger).toBe(true);
    expect(groups.find((g) => g.group === 'today')!.danger).toBe(false);
  });

  it('已完成组默认折叠；切换到「已完成」筛选时强制展开', () => {
    const list = [task({ id: '1', done: true, doneAt: '2026-11-26T10:00:00+08:00' })];
    expect(buildGroups(list, 'all', NOW, false)[0]!.collapsed).toBe(true);
    expect(buildGroups(list, 'all', NOW, true)[0]!.collapsed).toBe(false);
    expect(buildGroups(list, 'done', NOW, false)[0]!.collapsed).toBe(false);
  });

  it('筛选后分组里只剩匹配的任务', () => {
    const list = [
      task({ id: 'm', dueDate: '2026-11-26' }),
      task({ id: 'p', dueDate: '2026-11-26', source: 'hw', linkedItemId: 'hw:1' }),
    ];
    const groups = buildGroups(list, 'platform', NOW, false);
    const all = groups.flatMap((g) => g.tasks.map((t) => t.id));
    expect(all).toEqual(['p']);
  });
});

describe('splitPlatformTime', () => {
  it('datetime 精度拆出日期与时刻', () => {
    expect(splitPlatformTime('2026-11-28T23:59:00+08:00', 'datetime')).toEqual({
      date: '2026-11-28',
      time: '23:59',
    });
  });

  it('【关键】date 精度必须把时刻剥成 null（不补 23:59）', () => {
    expect(splitPlatformTime('2026-11-28T00:00:00+08:00', 'date')).toEqual({
      date: '2026-11-28',
      time: null,
    });
  });

  it('none / null / 坏字符串 一律返回 null（不猜）', () => {
    expect(splitPlatformTime(null, 'datetime')).toBeNull();
    expect(splitPlatformTime('2026-11-28T23:59:00+08:00', 'none')).toBeNull();
    expect(splitPlatformTime('not-a-date', 'datetime')).toBeNull();
  });

  it('UTC 时间会换算成上海时间（不是直接截字符串）', () => {
    // 2026-11-28T16:30Z = 2026-11-29 00:30 上海
    expect(splitPlatformTime('2026-11-28T16:30:00Z', 'datetime')).toEqual({
      date: '2026-11-29',
      time: '00:30',
    });
  });
});

describe('来自平台候选（importCandidates）', () => {
  it('未提交作业会成为候选，并带上日期时刻与来源', () => {
    const out = importCandidates([platformHomework()], []);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: 'hw:5841',
      title: '作业一',
      dueDate: '2026-11-28',
      dueTime: '23:59',
      source: 'hw',
    });
  });

  it('【关键】已提交的作业不出现在候选里（已经结束，不该再当待办）', () => {
    const out = importCandidates([platformHomework({ submissionStatus: 'submitted' })], []);
    expect(out).toEqual([]);
  });

  it('已交卷的考试不出现在候选里', () => {
    const out = importCandidates([platformExam({ attendance: 'submitted' })], []);
    expect(out).toEqual([]);
  });

  it('未交卷考试会作为候选，锚点是开考时间', () => {
    const out = importCandidates([platformExam()], []);
    expect(out[0]).toMatchObject({ dueDate: '2026-12-01', dueTime: '09:00', source: 'ulearning' });
  });

  it('已经加入过清单的条目不再出现（按 linkedItemId 去重）', () => {
    const out = importCandidates(
      [platformHomework()],
      [task({ id: 'mine', source: 'hw', linkedItemId: 'hw:5841' })],
    );
    expect(out).toEqual([]);
  });

  it('平台只给日期（duePrecision=date）时，候选的时刻必须是 null', () => {
    const out = importCandidates(
      [platformHomework({ duePrecision: 'date', dueAt: '2026-11-28T00:00:00+08:00' })],
      [],
    );
    expect(out[0]!.dueDate).toBe('2026-11-28');
    expect(out[0]!.dueTime).toBeNull();
  });

  it('时间未知（dueAt=null）的条目不会成为候选 —— 没有时间就没法排进计划', () => {
    const out = importCandidates([platformHomework({ dueAt: null, duePrecision: 'none' })], []);
    expect(out).toEqual([]);
  });

  it('按截止时间最近的在前', () => {
    const out = importCandidates(
      [
        platformHomework({ id: 'late', sourceAssignmentId: '2', dueAt: '2026-12-10T23:59:00+08:00' }),
        platformHomework({ id: 'soon', sourceAssignmentId: '1', dueAt: '2026-11-27T12:00:00+08:00' }),
      ],
      [],
    );
    expect(out.map((c) => c.id)).toEqual(['soon', 'late']);
  });

  it('候选里带 hint 说明来源与类型（不靠标题猜）', () => {
    expect(importCandidates([platformHomework()], [])[0]!.hint).toContain('作业');
    expect(importCandidates([platformExam()], [])[0]!.hint).toContain('考试');
  });
});
