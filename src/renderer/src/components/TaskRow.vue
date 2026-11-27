<script setup lang="ts">
/**
 * 单条任务行。
 *
 * 行为约定（与 HTML 原型一致，原型已由用户 2026-11-26 验收）：
 *  - 圆圈勾选：播完划线动画后沉到「已完成」，动画期间由外部 `completing` 控制；
 *  - 子任务默认折叠，展开后可直接勾选/删除/新增；
 *  - 右侧「剩余」文案全部来自 shared 的 taskDueLabel（红线：只有日期时必带「仅日期」）；
 *  - 悬停才显示编辑/删除，键盘 Tab 到按钮时同样显示（:focus-within）。
 */
import { computed } from 'vue';
import type { TaskItem } from '@dgut-deadline/shared';
import { rowView, sourceText } from '../logic/task-view';

const props = defineProps<{
  task: TaskItem;
  nowMs: number;
  expanded: boolean;
  subAddOpen: boolean;
  completing: boolean;
}>();

const emit = defineEmits<{
  toggle: [];
  'toggle-expand': [];
  'toggle-sub': [subtaskId: string];
  'add-sub': [title: string];
  'delete-sub': [subtaskId: string];
  'open-sub-add': [];
  'cancel-sub-add': [];
  edit: [];
  remove: [];
}>();

const view = computed(() => rowView(props.task, props.nowMs));

/** 子任务输入框：回车提交、Esc 取消。 */
function onSubInputKey(e: KeyboardEvent): void {
  const el = e.target as HTMLInputElement;
  if (e.key === 'Enter') {
    e.preventDefault();
    const title = el.value.trim();
    if (title) emit('add-sub', title);
    el.value = '';
  } else if (e.key === 'Escape') {
    e.preventDefault();
    emit('cancel-sub-add');
  }
}

/** 失焦关闭输入框：焦点若仍在本行子任务区（例如点了「添加子任务」），就不关。 */
function onSubInputBlur(): void {
  window.setTimeout(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !active.closest('.subtasks')) emit('cancel-sub-add');
  }, 0);
}

/** 展开且需要输入时自动聚焦。 */
function focusInput(el: unknown): void {
  (el as HTMLInputElement | null)?.focus();
}
</script>

<template>
  <div
    class="task"
    :class="{
      done: task.done,
      'is-overdue': view.isOverdue && !task.done,
      'is-completing': completing,
    }"
    :data-task-id="task.id"
  >
    <button
      class="check"
      :class="{ checked: task.done || completing }"
      type="button"
      role="checkbox"
      :aria-checked="task.done"
      :aria-label="task.done ? `标记为未完成：${task.title}` : `标记为已完成：${task.title}`"
      @click="emit('toggle')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8" /></svg>
    </button>

    <div class="task-main">
      <div class="task-title-line">
        <span v-if="task.priority === 'high'" class="prio" title="重要" aria-hidden="true" />
        <span class="task-title" :title="task.title">{{ task.title }}</span>
        <!--
          还没有子任务时也要留入口：否则「0 个子任务」的行永远打不开子任务区，
          第一个子任务根本加不进去（原型阶段遗漏的交互缺口）。
          平时隐身，悬停/键盘聚焦才出现，避免每行都挂一个按钮。
        -->
        <button
          v-if="!view.subtaskTotal && !task.done"
          class="sub-add-inline"
          type="button"
          aria-label="为此任务添加子任务"
          @click="emit('open-sub-add')"
        >
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          子任务
        </button>
      </div>

      <div v-if="task.courseName || task.source !== 'manual' || view.subtaskTotal || task.estimateMin || task.priority === 'high'" class="task-meta">
        <span v-if="task.courseName" class="course-tag" :title="task.courseName">{{ task.courseName }}</span>
        <span
          v-if="task.source !== 'manual'"
          class="src-badge"
          :class="task.source"
          title="从平台同步的截止时间加入；勾选完成只影响本清单，不会改变平台上的提交状态"
        >
          {{ sourceText(task.source) }}
        </span>
        <button
          v-if="view.subtaskTotal"
          class="sub-toggle"
          type="button"
          :aria-expanded="expanded"
          title="展开或收起子任务"
          @click="emit('toggle-expand')"
        >
          <svg class="chev" :class="{ open: expanded }" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m7 9.5 5 5 5-5" />
          </svg>
          子任务 {{ view.subtaskDone }}/{{ view.subtaskTotal }}
        </button>
        <span v-if="task.estimateMin" class="meta-estimate">约 {{ task.estimateMin }} 分钟</span>
        <span v-if="task.priority === 'high'" class="meta-hi">重要</span>
      </div>

      <div v-if="expanded" class="subtasks">        <div
          v-for="sub in task.subtasks"
          :key="sub.id"
          class="subtask"
          :class="{ done: sub.done }"
        >
          <button
            class="sub-check"
            :class="{ checked: sub.done }"
            type="button"
            role="checkbox"
            :aria-checked="sub.done"
            :aria-label="`${sub.done ? '取消完成' : '完成'}：${sub.title}`"
            @click="emit('toggle-sub', sub.id)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8" /></svg>
          </button>
          <span class="sub-title">{{ sub.title }}</span>
          <button
            class="icon-btn sub-del"
            type="button"
            aria-label="删除子任务"
            title="删除子任务"
            @click="emit('delete-sub', sub.id)"
          >
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>

        <div v-if="subAddOpen" class="sub-add">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          <input
            :ref="focusInput"
            class="sub-add-input"
            type="text"
            maxlength="120"
            placeholder="子任务，回车添加"
            aria-label="新增子任务"
            @keydown="onSubInputKey"
            @blur="onSubInputBlur"
          />
        </div>
        <button v-else class="sub-add-btn" type="button" @click="emit('open-sub-add')">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          添加子任务
        </button>
      </div>
    </div>

    <div class="task-side" :class="[view.due.urgency, { 'done-side': task.done }]">
      <div class="due-main">{{ view.due.primary }}</div>
      <div v-if="view.due.secondary" class="due-sub">{{ view.due.secondary }}</div>
    </div>

    <div class="task-actions">
      <button class="icon-btn" type="button" aria-label="编辑任务" title="编辑" @click="emit('edit')">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" />
          <path d="m13.5 6.5 4 4" />
        </svg>
      </button>
      <button
        class="icon-btn danger-hover"
        type="button"
        aria-label="删除任务"
        title="删除"
        @click="emit('remove')"
      >
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.task {
  position: relative;
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr) 122px 56px;
  gap: 10px;
  align-items: start;
  padding: 11px 14px 11px 16px;
  border-bottom: 1px solid var(--border);
  transition: background-color 120ms;
}
.task:last-child { border-bottom: 0; }
.task:hover { background: color-mix(in srgb, var(--panel) 88%, var(--brand)); }
.task.is-overdue::before {
  content: '';
  position: absolute; left: 0; top: 9px; bottom: 9px;
  width: 2px; border-radius: 0 2px 2px 0;
  background: var(--danger);
}
.task.is-overdue .check { border-color: color-mix(in srgb, var(--danger) 62%, var(--border-control)); }
.task.done .task-title { color: var(--text-3); }
.task.done .course-tag { color: var(--text-3); }
.task.done .task-side { color: var(--text-3); }
.task.is-completing { background: color-mix(in srgb, var(--panel) 86%, var(--ok)); }

/* 勾选圈 */
.check {
  display: grid; place-items: center;
  width: 20px; height: 20px; margin-top: 2px;
  border-radius: 50%;
  border: 1.5px solid var(--border-control);
  color: var(--bg);
  background: transparent;
  transition: background-color 140ms, border-color 140ms, box-shadow 140ms;
}
.check:hover { border-color: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft); }
.check svg {
  width: 12px; height: 12px;
  fill: none; stroke: currentColor; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round;
  opacity: 0; transform: scale(.55);
  transition: opacity 160ms, transform 200ms cubic-bezier(.2, .9, .3, 1.35);
}
.check.checked { background: var(--ok); border-color: var(--ok); }
.check.checked svg { opacity: 1; transform: scale(1); }

.task-main { min-width: 0; }
.task-title-line { display: flex; align-items: center; gap: 7px; min-width: 0; }
.prio { flex: 0 0 auto; width: 3px; height: 14px; border-radius: 2px; background: var(--warn); }
.task-title {
  position: relative; min-width: 0;
  font-size: 14px; line-height: 1.45; font-weight: 500;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  transition: color 160ms;
}
.task-title::after {
  content: ''; position: absolute; left: 0; right: 0; top: 55%;
  height: 1px; background: currentColor;
  transform: scaleX(0); transform-origin: left;
  transition: transform 220ms ease;
}
.task.done .task-title::after, .task.is-completing .task-title::after { transform: scaleX(1); }
.task.is-completing .task-title { color: var(--text-3); }

.task-meta {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-top: 3px; font-size: 11.5px; color: var(--text-3); min-height: 17px;
}
.course-tag {
  max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  padding: 0 6px; height: 18px; line-height: 18px;
  border-radius: 4px; color: var(--text-2); background: var(--panel-raised);
  font-size: 11px;
}
.src-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: var(--text-2); }
.src-badge::before { content: ''; width: 4px; height: 4px; border-radius: 50%; background: var(--text-3); }
.src-badge.hw::before { background: var(--brand); }
.src-badge.ulearning::before { background: var(--exam); }
.sub-toggle {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 1px 5px; border-radius: 4px;
  color: var(--text-3); font-size: 11.5px;
  transition: background-color 120ms, color 120ms;
}
.sub-toggle:hover { background: var(--panel-raised); color: var(--text-2); }
.sub-toggle .chev { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; transition: transform 160ms; }
.sub-toggle .chev.open { transform: rotate(180deg); }
.meta-estimate { font-variant-numeric: tabular-nums; }
.meta-hi { color: var(--warn); }
/* 「加子任务」入口：无子任务时才出现，平时不占视觉重量 */
.sub-add-inline {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 11.5px;
  color: var(--text-3);
  opacity: 0;
  transition: opacity 120ms, background-color 120ms, color 120ms;
}
.task:hover .sub-add-inline,
.task:focus-within .sub-add-inline { opacity: 1; }
.sub-add-inline:hover { background: var(--panel-raised); color: var(--text-2); }
.sub-add-inline .icon { width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-width: 2; }
@media (hover: none) {
  /* 触屏没有 hover：直接常显，否则永远点不到 */
  .sub-add-inline { opacity: 1; }
}

.task-side { text-align: right; min-width: 0; padding-top: 1px; }
.due-main { font-size: 12.5px; font-weight: 600; color: var(--text-2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.due-sub { margin-top: 1px; font-size: 11px; color: var(--text-3); white-space: nowrap; font-variant-numeric: tabular-nums; }
.task-side.soon .due-main { color: var(--warn); }
.task-side.overdue .due-main { color: var(--danger); }
.task-side.done-side .due-main { color: var(--text-3); font-weight: 400; }

.task-actions { display: flex; justify-content: flex-end; opacity: 0; transition: opacity 120ms; }
.task:hover .task-actions, .task:focus-within .task-actions { opacity: 1; }
.icon-btn {
  display: inline-grid; place-items: center;
  width: 26px; height: 26px; border-radius: 6px;
  color: var(--text-3); background: transparent; border: 1px solid transparent;
  transition: background-color 120ms, color 120ms;
  cursor: pointer;
}
.icon-btn:hover { background: var(--panel-raised); color: var(--text); }
.icon-btn.danger-hover:hover { color: var(--danger); background: var(--danger-soft); }
.icon-btn .icon { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }

/* 子任务 */
.subtasks {
  margin: 8px 0 1px; padding: 8px 10px 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--panel-raised) 62%, transparent);
  border: 1px solid var(--border);
}
.subtask { display: flex; align-items: center; gap: 8px; min-height: 26px; }
.subtask + .subtask { border-top: 1px dashed color-mix(in srgb, var(--border) 65%, transparent); }
.sub-check {
  display: grid; place-items: center; flex: 0 0 auto;
  width: 16px; height: 16px; border-radius: 50%;
  border: 1.5px solid var(--border-control);
  color: var(--bg); background: transparent;
  transition: background-color 140ms, border-color 140ms;
  cursor: pointer;
}
.sub-check:hover { border-color: var(--brand); }
.sub-check svg {
  width: 9px; height: 9px; fill: none; stroke: currentColor; stroke-width: 3;
  stroke-linecap: round; stroke-linejoin: round;
  opacity: 0; transform: scale(.5);
  transition: opacity 150ms, transform 180ms;
}
.sub-check.checked { background: var(--ok); border-color: var(--ok); }
.sub-check.checked svg { opacity: 1; transform: scale(1); }
.sub-title { flex: 1; min-width: 0; font-size: 12.5px; color: var(--text-2); overflow-wrap: anywhere; }
.subtask.done .sub-title { color: var(--text-3); text-decoration: line-through; }
.sub-del { opacity: 0; width: 22px; height: 22px; }
.sub-del .icon { width: 12px; height: 12px; }
.subtask:hover .sub-del, .sub-del:focus-visible { opacity: 1; }
.sub-add { display: flex; align-items: center; gap: 7px; padding: 4px 0 2px; color: var(--text-3); }
.sub-add .icon { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; }
.sub-add input {
  flex: 1; min-width: 0; height: 26px;
  background: transparent; border: 0; border-bottom: 1px solid var(--border-control);
  font-size: 12.5px; color: var(--text); outline: none; padding: 0 2px;
}
.sub-add input:focus { border-bottom-color: var(--brand); }
.sub-add-btn {
  display: inline-flex; align-items: center; gap: 5px;
  margin-top: 5px; padding: 3px 4px; border-radius: 4px;
  font-size: 11.5px; color: var(--text-3);
}
.sub-add-btn:hover { color: var(--text-2); background: var(--panel-raised); }
.sub-add-btn .icon { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; }

@media (max-width: 1080px) {
  .task { grid-template-columns: 22px minmax(0, 1fr) 112px 52px; gap: 8px; }
  .course-tag { max-width: 140px; }
}
@media (max-width: 640px) {
  .task { grid-template-columns: 22px minmax(0, 1fr) 96px; padding-inline: 12px; }
  .task-actions { display: none; }
  .due-main { font-size: 11.5px; }
}
</style>
