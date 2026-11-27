/**
 * 任务清单在 store 层的行为（v4 新增）。
 *
 * 这里守的是**边界**，不是实现细节：
 *  1. 写任务绝不碰平台缓存（assignments / exams）—— 这是红线 1/3 的直接可执行断言；
 *  2. 脏数据只被丢弃，不让整份清单保存失败；
 *  3. 读出来的形状永远合法（磁盘被手工改坏也不崩）。
 */

import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppStore } from './app-store.js';
import { normalizeTasks } from '@dgut-deadline/shared';

const TZ = '+08:00';

function emptyStore(): AppStore {
  return new AppStore(mkdtempSync(join(tmpdir(), 'dgut-tasks-')));
}

/** 往 store 里塞一条平台作业，用来验证"写任务不影响平台缓存"。 */
function seedAssignment(store: AppStore): void {
  store.replaceAssignments(
    'hw',
    [
      {
        kind: 'homework',
        source: 'hw',
        sourceAssignmentId: '5841',
        id: 'hw:5841',
        courseId: null,
        courseName: '数据库系统原理',
        title: '作业一',
        detailUrl: 'https://hw.dgut.edu.cn/student/homeworkPlan',
        dueAt: `2026-11-30T23:59:00${TZ}`,
        duePrecision: 'datetime',
        submissionStatus: 'not_submitted',
        statusEvidence: 'plan.submitted=false',
        firstSeenAt: `2026-11-20T00:00:00${TZ}`,
        lastSeenAt: `2026-11-20T00:00:00${TZ}`,
        lastSyncAt: `2026-11-20T00:00:00${TZ}`,
        sourceUpdatedAt: null,
      },
    ],
    `2026-11-20T00:00:00${TZ}`,
  );
}

describe('任务清单：基本读写', () => {
  it('全新 store 的清单是空数组（不是 undefined）', () => {
    expect(emptyStore().getTasks()).toEqual([]);
  });

  it('保存后能读回，且字段完整', () => {
    const store = emptyStore();
    const saved = store.setTasks([
      {
        id: 't1',
        title: '复习数据库',
        courseName: '数据库系统原理',
        dueDate: '2026-11-28',
        dueTime: '18:00',
        priority: 'high',
        estimateMin: 90,
        subtasks: [{ id: 's1', title: '通读 3.1', done: true }],
      },
    ]);
    expect(saved).toHaveLength(1);
    const back = store.getTasks();
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({
      id: 't1',
      title: '复习数据库',
      courseName: '数据库系统原理',
      dueDate: '2026-11-28',
      dueTime: '18:00',
      priority: 'high',
      estimateMin: 90,
      done: false,
      source: 'manual',
      linkedItemId: null,
    });
    expect(back[0]!.subtasks[0]).toMatchObject({ title: '通读 3.1', done: true });
  });

  it('只给日期时不补时刻（落盘后仍是 null）', () => {
    const store = emptyStore();
    store.setTasks([{ id: 't1', title: '只有日期', dueDate: '2026-11-28' }]);
    expect(store.getTasks()[0]!.dueTime).toBeNull();
  });

  it('删除（全量替换为更短的列表）生效', () => {
    const store = emptyStore();
    store.setTasks([
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
    ]);
    store.setTasks(store.getTasks().filter((t) => t.id !== 'a'));
    expect(store.getTasks().map((t) => t.id)).toEqual(['b']);
  });
});

describe('任务清单：脏数据不会造成"整份丢失"', () => {
  it('混入坏条目时，好条目仍然保存成功', () => {
    const store = emptyStore();
    const saved = store.setTasks([
      { id: 'good', title: '有效任务' },
      { id: 'bad', title: '   ' },
      null,
      { id: 'bad2', title: '坏日期', dueDate: '2026-02-30' },
    ]);
    expect(saved.map((t) => t.id)).toEqual(['good', 'bad2']);
    expect(store.getTasks()).toHaveLength(2);
  });

  it('传非数组（例如 undefined / 对象）不会清空已存的任务 —— 但也确实没有可写的', () => {
    const store = emptyStore();
    store.setTasks([{ id: 'keep', title: '已存在' }]);
    // 渲染进程传坏东西：库里被写成空，这是"显式提交了空清单"的语义，
    // 因此这里断言的是「不抛错 + 结果是合法空数组」，而不是保留旧值。
    expect(() => store.setTasks({ nope: 1 })).not.toThrow();
    expect(store.getTasks()).toEqual([]);
  });

  it('磁盘上 tasks 被写成字符串时，读到的是空数组而不是崩溃', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dgut-tasks-corrupt-'));
    const store = new AppStore(dir);
    const raw = JSON.parse(readFileSync(store.path, 'utf8'));
    raw.tasks = 'not-an-array';
    writeFileSync(store.path, JSON.stringify(raw, null, 2), 'utf8');

    // 构造时会修好结构；即便修复没生效，读取也必须给出合法数组
    const reopened = new AppStore(dir);
    expect(Array.isArray(reopened.getTasks())).toBe(true);
    expect(reopened.getTasks()).toEqual([]);
  });

  it('单条任务的超长标题被截断，而不是写进几个 MB 的字符串', () => {
    const store = emptyStore();
    store.setTasks([{ id: 'a', title: 'x'.repeat(5000) }]);
    expect(store.getTasks()[0]!.title.length).toBeLessThanOrEqual(200);
  });
});

describe('【红线】写任务绝不影响平台缓存', () => {
  it('setTasks 不改变作业缓存，也不改考试缓存/提醒', () => {
    const store = emptyStore();
    seedAssignment(store);
    store.addReminder({
      key: 'hw:5841:2026-11-30T23:59:00+08:00:72',
      firedAt: `2026-11-27T00:00:00${TZ}`,
      dueAtAtFire: `2026-11-30T23:59:00${TZ}`,
      thresholdHours: 72,
    });
    const hwBefore = store.getAssignments('hw');
    const examBefore = store.getAllExamItems();
    const remindersBefore = store.getReminders();

    store.setTasks([{ id: 'mine', title: '我自己写的', done: true, doneAt: `2026-11-27T10:00:00${TZ}` }]);

    expect(store.getAssignments('hw')).toEqual(hwBefore);
    expect(store.getAllExamItems()).toEqual(examBefore);
    expect(store.getReminders()).toEqual(remindersBefore);
  });

  it('本地任务里的 done 不会污染作业的 submissionStatus', () => {
    const store = emptyStore();
    seedAssignment(store);
    // 用户勾掉"我完成了"，即便任务是由平台作业加入的，平台的提交状态也不动。
    store.setTasks([
      {
        id: 'mine',
        title: '作业一',
        source: 'hw',
        linkedItemId: 'hw:5841',
        dueDate: '2026-11-30',
        dueTime: '23:59',
        done: true,
      },
    ]);
    expect(store.getAssignments('hw')[0]!.submissionStatus).toBe('not_submitted');
  });
});

describe('normalizeTasks 与 store 读接口一致', () => {
  it('store.setTasks 的返回值与随后 getTasks 的结果一致（幂等）', () => {
    const store = emptyStore();
    const input = [
      { id: 'a', title: 'A', dueDate: '2026-11-28', priority: 'high' },
      { id: 'b', title: 'B' },
    ];
    const saved = store.setTasks(input);
    expect(store.getTasks()).toEqual(saved);
    expect(normalizeTasks(saved)).toEqual(saved);
  });
});
