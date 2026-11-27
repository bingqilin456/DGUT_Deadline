<script setup lang="ts">
/**
 * 任务编辑器（新建 / 编辑共用）。
 *
 * 用原生 `<dialog>`：自带焦点陷阱与 Esc 关闭，不需要自己造遮罩层。
 *
 * 红线特意的处理：
 *  - 「截止时间」在没填日期时禁用，并在提示里写明「只填日期也可以，不会自动补成 23:59」；
 *  - 日期/时刻是**两个独立输入**，不会因为选日期就偷偷塞一个 23:59。
 */
import { computed, nextTick, ref, watch } from 'vue';
import type { TaskItem, TaskPriority } from '@dgut-deadline/shared';
import { TASK_LIMITS } from '@dgut-deadline/shared';

const props = defineProps<{
  open: boolean;
  /** 传入任务 = 编辑；null = 新建。 */
  editing: TaskItem | null;
  /** 新建时的默认日期（今天的日期键）。 */
  defaultDate: string | null;
  /** 课程下拉候选（来自已有任务 + 平台数据）。 */
  courseOptions: string[];
}>();

const emit = defineEmits<{
  save: [value: {
    title: string;
    courseName: string | null;
    dueDate: string | null;
    dueTime: string | null;
    priority: TaskPriority;
    estimateMin: number | null;
  }];
  remove: [];
  close: [];
}>();

const dialogEl = ref<HTMLDialogElement | null>(null);
const titleEl = ref<HTMLInputElement | null>(null);

const title = ref('');
const course = ref('');
const dueDate = ref('');
const dueTime = ref('');
const priority = ref<TaskPriority>('normal');
const estimate = ref('');
const error = ref('');
const titleInvalid = ref(false);

const isEditing = computed(() => props.editing !== null);
const heading = computed(() => (isEditing.value ? '编辑任务' : '新建任务'));
const submitLabel = computed(() => (isEditing.value ? '保存' : '添加'));

/** 每次打开时把表单填成目标任务的状态（而不是沿用上一次的残留）。 */
watch(
  () => props.open,
  async (open) => {
    const el = dialogEl.value;
    if (!el) return;
    if (!open) {
      if (el.open) el.close();
      return;
    }
    const t = props.editing;
    title.value = t?.title ?? '';
    course.value = t?.courseName ?? '';
    dueDate.value = t?.dueDate ?? props.defaultDate ?? '';
    dueTime.value = t?.dueTime ?? '';
    priority.value = t?.priority ?? 'normal';
    estimate.value = t?.estimateMin ? String(t.estimateMin) : '';
    error.value = '';
    titleInvalid.value = false;
    if (!el.open) el.showModal();
    await nextTick();
    titleEl.value?.focus();
    titleEl.value?.select();
  },
);

function onDateChange(): void {
  // 清掉日期就同时清时刻，避免留下「没有日期却有时刻」的非法组合。
  if (!dueDate.value) dueTime.value = '';
}

function submit(): void {
  const value = title.value.trim();
  if (!value) {
    titleInvalid.value = true;
    error.value = '先写一件要做的事。';
    titleEl.value?.focus();
    return;
  }
  const est = Number(estimate.value);
  emit('save', {
    title: value,
    courseName: course.value.trim() || null,
    dueDate: dueDate.value || null,
    // 没有日期时时刻一定为空；有日期但没填时刻就是 null（不补默认值）。
    dueTime: dueDate.value ? (dueTime.value || null) : null,
    priority: priority.value,
    estimateMin: Number.isFinite(est) && est > 0 ? Math.round(est) : null,
  });
}

function cancel(): void {
  emit('close');
}

/** 点击遮罩关闭（dialog 自身元素被点到的情形）。 */
function onDialogClick(e: MouseEvent): void {
  if (e.target === dialogEl.value) cancel();
}
</script>

<template>
  <dialog ref="dialogEl" class="task-editor" @click="onDialogClick" @close="cancel">
    <form class="panel" @submit.prevent="submit">
      <h2 class="dialog-title">{{ heading }}</h2>

      <div class="form-grid">
        <div class="f-field f-full">
          <label for="task-title">任务内容</label>
          <input
            id="task-title"
            ref="titleEl"
            v-model="title"
            type="text"
            :maxlength="TASK_LIMITS.maxTitle"
            placeholder="例如：复习数据库第三章"
            :class="{ invalid: titleInvalid }"
            @input="titleInvalid = false; error = ''"
          />
        </div>

        <div class="f-field">
          <label for="task-course">课程（可选）</label>
          <input
            id="task-course"
            v-model="course"
            type="text"
            :maxlength="TASK_LIMITS.maxCourse"
            list="task-course-list"
            placeholder="选填"
          />
          <datalist id="task-course-list">
            <option v-for="c in courseOptions" :key="c" :value="c" />
          </datalist>
        </div>

        <div class="f-field">
          <label for="task-date">截止日期（可选）</label>
          <input id="task-date" v-model="dueDate" type="date" @change="onDateChange" />
        </div>

        <div class="f-field">
          <label for="task-time">截止时间（可选）</label>
          <input id="task-time" v-model="dueTime" type="time" :disabled="!dueDate" />
          <span class="f-hint">只填日期也可以，不会自动补成 23:59</span>
        </div>

        <div class="f-field">
          <label>优先级</label>
          <div class="segmented" role="group" aria-label="优先级">
            <button
              type="button"
              :aria-pressed="priority === 'normal'"
              @click="priority = 'normal'"
            >普通</button>
            <button
              type="button"
              :aria-pressed="priority === 'high'"
              @click="priority = 'high'"
            >重要</button>
          </div>
        </div>

        <div class="f-field">
          <label for="task-estimate">预计用时</label>
          <div class="f-inline">
            <input
              id="task-estimate"
              v-model="estimate"
              type="number"
              min="1"
              :max="TASK_LIMITS.maxEstimateMin"
              inputmode="numeric"
              placeholder="选填"
            />
            <span class="unit">分钟</span>
          </div>
        </div>
      </div>

      <div class="form-err" role="alert">{{ error }}</div>

      <div class="dialog-foot">
        <button v-if="isEditing" type="button" class="btn-danger-text" @click="emit('remove')">
          删除任务
        </button>
        <div class="ft-right">
          <button type="button" class="btn-ghost" @click="cancel">取消</button>
          <button type="submit" class="btn-submit">{{ submitLabel }}</button>
        </div>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.task-editor {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  max-width: none;
  max-height: none;
}
.task-editor::backdrop {
  background: #0000007a;
  backdrop-filter: blur(3px);
}
.panel {
  width: min(452px, calc(100vw - 40px));
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 18px 48px #00000059, 0 2px 8px #00000033;
  padding: 18px 20px 16px;
}
.dialog-title { font-size: 16px; font-weight: 600; margin: 0 0 14px; }

.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.f-full { grid-column: 1 / -1; }
.f-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.f-field > label { font-size: 11.5px; color: var(--text-3); }
.f-field input {
  width: 100%; height: 34px; padding: 0 9px;
  border-radius: 6px;
  background: var(--input);
  border: 1px solid var(--border-control);
  border-bottom-width: 2px;
  font-size: 13px; outline: none;
  color: var(--text);
  transition: border-color 120ms;
}
.f-field input:hover:not(:disabled) { border-bottom-color: var(--text-2); }
.f-field input:focus { border-color: var(--brand); border-bottom-color: var(--brand); }
.f-field input:disabled { opacity: .55; }
.f-field input.invalid { border-color: var(--danger); border-bottom-color: var(--danger); }
.f-field .f-hint { font-size: 10.5px; color: var(--text-3); }
.f-inline { display: flex; align-items: center; gap: 6px; }
.f-inline input { flex: 1; }
.f-inline .unit { font-size: 11.5px; color: var(--text-3); white-space: nowrap; }

.segmented {
  display: inline-flex; gap: 2px; padding: 2px;
  border-radius: 7px; background: var(--input); border: 1px solid var(--border);
  height: 34px;
}
.segmented button { flex: 1; padding: 0 10px; border-radius: 5px; font-size: 12.5px; color: var(--text-2); }
.segmented button:hover { background: var(--panel-raised); }
.segmented button[aria-pressed='true'] { color: var(--brand); background: var(--brand-soft); font-weight: 600; }

.form-err { min-height: 16px; font-size: 11.5px; color: var(--danger); margin-top: 8px; }
.dialog-foot { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.btn-ghost, .btn-submit {
  height: 32px; padding: 0 14px; border-radius: 6px; font-size: 12.5px;
  border: 1px solid var(--border-control);
  background: var(--panel-raised); color: var(--text);
}
.btn-ghost:hover { background: var(--brand-soft); border-color: var(--brand); }
.btn-submit { background: var(--brand); border-color: var(--brand); color: var(--primary-text); font-weight: 600; }
.btn-submit:hover { filter: brightness(.94); }
.btn-danger-text { color: var(--danger); font-size: 12.5px; padding: 4px 8px; border-radius: 4px; }
.btn-danger-text:hover { background: var(--danger-soft); }
.ft-right { margin-left: auto; display: flex; gap: 8px; }

@media (max-width: 640px) {
  .form-grid { grid-template-columns: 1fr; }
}
</style>
