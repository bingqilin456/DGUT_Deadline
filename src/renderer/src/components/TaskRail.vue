<script setup lang="ts">
/**
 * 任务清单右侧栏：今日进度 / 今日刻度 / 来自平台。
 *
 * 三块都是"看一眼就该明白"的信息，不承载任何写入操作（唯一动作是「加入」，
 * 且它只是复制一份到清单，不碰平台数据）。
 */
import { computed } from 'vue';
import type { TaskItem } from '@dgut-deadline/shared';
import {
  formatDateKey,
  nextDeadline,
  relativeDayWord,
  rulerPoints,
  taskDayDiff,
  todayProgress,
  type ImportCandidate,
} from '../logic/task-view';

const props = defineProps<{
  tasks: TaskItem[];
  nowMs: number;
  candidates: ImportCandidate[];
  /** 平台是否可读（不可读时不能把"读不到"渲染成"全部加入完了"）。 */
  platformReady: boolean;
}>();

const emit = defineEmits<{ join: [id: string]; demoReset: [] }>();

const progress = computed(() => todayProgress(props.tasks, props.nowMs));

/** 环形进度：半径 34，周长 2πr。 */
const RING_R = 34;
const RING_C = 2 * Math.PI * RING_R;
const ringOffset = computed(() => {
  const p = progress.value;
  if (p.total === 0) return RING_C;
  return RING_C * (1 - p.pct / 100);
});

const next = computed(() => nextDeadline(props.tasks, props.nowMs));

const nextView = computed(() => {
  const nd = next.value;
  if (!nd) return null;
  const t = nd.task;
  const diff = taskDayDiff(t, props.nowMs);
  const word = relativeDayWord(diff);
  const when = t.dueTime
    ? `${word ?? formatDateKey(t.dueDate!)} ${t.dueTime}`
    : `${word ?? formatDateKey(t.dueDate!)}（仅日期）`;
  let remain: string;
  if (nd.atMs !== null) {
    const left = nd.atMs - props.nowMs;
    if (left < 3_600_000) remain = `还剩 ${Math.max(1, Math.floor(left / 60_000))} 分钟`;
    else {
      const h = Math.floor(left / 3_600_000);
      const m = Math.floor((left % 3_600_000) / 60_000);
      remain = m > 0 ? `还剩 ${h} 小时 ${m} 分` : `还剩 ${h} 小时`;
    }
  } else {
    const d = diff ?? 0;
    remain = d <= 0 ? '今天内完成' : `还有 ${d} 天`;
  }
  return { when, remain, overdueSoon: nd.atMs !== null && nd.atMs - props.nowMs < 3 * 3_600_000 };
});

/** 刻度轴：06:00 – 24:00。 */
const RULER_START = 6;
const RULER_END = 24;
const RULER_TOP = 12;
const RULER_H = 206;
const yPx = (hour: number): number =>
  RULER_TOP + ((hour - RULER_START) / (RULER_END - RULER_START)) * RULER_H;

const ticks = [6, 12, 18, 24].map((h) => ({ h, label: `${String(h).padStart(2, '0')}:00`, top: yPx(h) }));

const nowHour = computed(() => {
  const d = new Date(props.nowMs + 8 * 3_600_000);
  return d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
});
const nowTop = computed(() => (nowHour.value >= RULER_START && nowHour.value <= RULER_END ? yPx(nowHour.value) : null));
const nowLabel = computed(() => {
  const d = new Date(props.nowMs + 8 * 3_600_000);
  return `现在 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
});

interface Pin {
  id: string;
  title: string;
  time: string;
  top: number;
  dotCls: string;
  done: boolean;
  /** 标签相对圆点的纵向偏移（防重叠时被往下推）。 */
  labelOffset: number;
}

/** 标签防重叠：两个截止靠得太近时，把后一个标签往下推（圆点仍落在准确时刻）。 */
const pins = computed<Pin[]>(() => {
  const pts = rulerPoints(props.tasks, props.nowMs);
  let lastLabelY = -99;
  const out: Pin[] = [];
  for (const p of pts) {
    const top = yPx(p.hour);
    const t = p.task;
    const dotCls = t.done
      ? 'done'
      : p.atMs < props.nowMs
        ? 'overdue'
        : p.atMs - props.nowMs < 3 * 3_600_000
          ? 'soon'
          : '';
    let labelY = top - 8;
    if (labelY - lastLabelY < 14) labelY = lastLabelY + 14;
    lastLabelY = labelY;
    out.push({
      id: t.id,
      title: t.title,
      time: t.dueTime ?? '',
      top,
      dotCls,
      done: t.done,
      labelOffset: labelY - top,
    });
  }
  return out;
});

const platformEmpty = computed(() => props.platformReady && props.candidates.length === 0);

function candidateWhen(c: ImportCandidate): string {
  const diff = c.dueDate ? taskDayDiff({ dueDate: c.dueDate }, props.nowMs) : null;
  const word = relativeDayWord(diff);
  const day = c.dueDate ? (word ?? formatDateKey(c.dueDate)) : '无截止';
  return c.dueTime ? `${day} ${c.dueTime}` : `${day}（仅日期）`;
}</script>

<template>
  <aside class="rail" aria-label="今日概览">
    <!-- 今日进度 -->
    <section class="rail-sec">
      <div class="rail-label"><span>今日进度</span></div>
      <div class="ring-wrap">
        <div class="ring">
          <svg viewBox="0 0 82 82" aria-hidden="true">
            <circle class="ring-track" cx="41" cy="41" :r="RING_R" />
            <circle
              class="ring-bar"
              cx="41"
              cy="41"
              :r="RING_R"
              :style="{ strokeDasharray: `${RING_C}`, strokeDashoffset: `${ringOffset}` }"
            />
          </svg>
          <div class="ring-num">
            <span>{{ progress.total ? progress.pct : '—' }}</span>
            <small v-if="progress.total">%</small>
          </div>
        </div>
        <div class="ring-body">
          <div class="ring-line">
            <template v-if="progress.total">
              已完成 <b class="ok">{{ progress.done }}</b> / {{ progress.total }} 项
            </template>
            <template v-else>今天还没有任务</template>
          </div>
          <div class="next-due" :class="{ calm: !nextView }">
            <div class="nd-label">最近截止</div>
            <template v-if="nextView">
              <div class="nd-main">{{ nextView.when }}</div>
              <div class="nd-sub" :class="{ warn: nextView.overdueSoon }">{{ nextView.remain }}</div>
            </template>
            <div v-else class="nd-sub">暂时没有临近的截止</div>
          </div>
        </div>
      </div>
    </section>

    <!-- 今日刻度 -->
    <section class="rail-sec">
      <div class="rail-label"><span>今日刻度</span><span class="rail-hint">06:00 – 24:00</span></div>
      <div class="ruler" role="img" :aria-label="`今日刻度：${pins.length} 个带时刻的截止`">
        <div v-for="t in ticks" :key="t.h" class="tick" :style="{ top: `${t.top.toFixed(1)}px` }">
          <span>{{ t.label }}</span>
        </div>
        <div v-if="nowTop !== null" class="now" :style="{ top: `${nowTop.toFixed(1)}px` }">
          <span class="now-label">{{ nowLabel }}</span>
        </div>
        <div
          v-for="p in pins"
          :key="p.id"
          class="pin"
          :class="p.dotCls"
          :style="{ top: `${p.top.toFixed(1)}px` }"
        >
          <span class="pin-dot" />
          <span class="pin-label" :style="{ top: `${p.labelOffset.toFixed(1)}px` }">
            <span class="pin-time">{{ p.time }}</span>
            <span class="pin-title" :title="p.title">{{ p.title }}</span>
          </span>
        </div>
        <div v-if="pins.length === 0" class="ruler-empty">今天没有带时刻的截止</div>
      </div>
    </section>

    <!-- 来自平台 -->
    <section class="rail-sec">
      <div class="rail-label">
        <span>来自平台</span>
        <span v-if="platformReady" class="rail-hint">
          {{ candidates.length ? `${candidates.length} 项待加入` : '已全部加入' }}
        </span>
        <span v-else class="rail-hint">平台暂不可读</span>
      </div>
      <p class="rail-note">同步到的截止时间。加入清单后，就能排进今天的计划里。</p>

      <div v-if="!platformReady" class="imp-empty">
        还没有读到平台数据。先在上方完成登录并同步，这里不会把「读不到」显示成「没有」。
      </div>
      <div v-else-if="platformEmpty" class="imp-empty">平台上的截止时间都已加入清单。</div>
      <div v-else>
        <div v-for="c in candidates" :key="c.id" class="imp">
          <div class="imp-main">
            <div class="imp-title" :title="c.title">{{ c.title }}</div>
            <div class="imp-meta">
              <span class="src-badge" :class="c.source">{{ c.source === 'hw' ? '作业平台' : '优学院' }}</span>
              <span>{{ candidateWhen(c) }}</span>
            </div>
          </div>
          <button
            class="btn-join"
            type="button"
            :aria-label="`把「${c.title}」加入清单`"
            @click="emit('join', c.id)"
          >
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            加入
          </button>
        </div>
      </div>
    </section>

    <div class="rail-foot">
      <span>数据只保存在本机</span>
      <button v-if="tasks.length === 0" class="text-btn" type="button" @click="emit('demoReset')">
        载入示例任务
      </button>
    </div>
  </aside>
</template>

<style scoped>
.rail {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow);
  overflow: hidden;
}
.rail-sec { padding: 15px 16px; border-bottom: 1px solid var(--border); }
.rail-label {
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
  font-size: 12px; font-weight: 600; color: var(--text-2);
}
.rail-hint { font-size: 10.5px; font-weight: 400; color: var(--text-3); font-variant-numeric: tabular-nums; }

/* 进度环 */
.ring-wrap { display: flex; align-items: center; gap: 14px; margin-top: 12px; }
.ring { position: relative; width: 82px; height: 82px; flex: 0 0 auto; }
.ring svg { width: 82px; height: 82px; transform: rotate(-90deg); }
.ring-track { fill: none; stroke: var(--border); stroke-width: 6; }
.ring-bar {
  fill: none; stroke: var(--ok); stroke-width: 6; stroke-linecap: round;
  transition: stroke-dashoffset 520ms cubic-bezier(.2, .7, .2, 1);
}
.ring-num {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  font-family: 'Bahnschrift SemiCondensed', 'Bahnschrift', 'Segoe UI Variable Display', 'Segoe UI', sans-serif;
  font-size: 25px; font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.ring-num small { font-size: 11px; font-weight: 400; color: var(--text-3); margin-left: 1px; margin-top: 7px; }
.ring-body { min-width: 0; flex: 1; }
.ring-line { font-size: 12.5px; color: var(--text-3); }
.ring-line b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
.ring-line b.ok { color: var(--ok); }
.next-due { margin-top: 8px; padding-left: 9px; border-left: 2px solid var(--warn); }
.next-due.calm { border-left-color: var(--border); }
.next-due .nd-label { font-size: 10.5px; color: var(--text-3); }
.next-due .nd-main { font-size: 12.5px; font-weight: 600; color: var(--text); font-variant-numeric: tabular-nums; }
.next-due .nd-sub { font-size: 11px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.next-due .nd-sub.warn { color: var(--warn); }

/* 刻度轴 */
.ruler { position: relative; height: 232px; margin-top: 13px; }
.tick {
  position: absolute; left: 37px; right: 0; height: 1px;
  background: color-mix(in srgb, var(--border) 80%, transparent);
}
.tick span {
  position: absolute; right: calc(100% + 8px); top: -6px;
  font-family: 'Cascadia Mono', 'Consolas', monospace;
  font-size: 10px; color: var(--text-3);
  background: var(--panel); padding: 0 1px; line-height: 1;
}
.now {
  position: absolute; left: 37px; right: 0; height: 0;
  border-top: 1px dashed var(--brand); opacity: .85;
}
.now::before {
  content: ''; position: absolute; left: -3px; top: -4px;
  width: 7px; height: 7px; border-radius: 50%;
  background: var(--brand); box-shadow: 0 0 0 3px var(--panel);
}
.now-label {
  position: absolute; right: 0; top: -15px;
  font-size: 10.5px; color: var(--brand); font-variant-numeric: tabular-nums;
  background: var(--panel); padding: 0 3px; border-radius: 2px;
}
.pin { position: absolute; left: 37px; right: 0; height: 0; }
.pin-dot {
  position: absolute; left: -4px; top: -4px;
  width: 8px; height: 8px; border-radius: 50%;
  background: var(--brand); box-shadow: 0 0 0 3px var(--panel);
}
.pin.soon .pin-dot { background: var(--warn); }
.pin.overdue .pin-dot { background: var(--danger); }
.pin.done .pin-dot { background: var(--ok); }
.pin-label {
  position: absolute; left: 12px; right: 58px;
  display: flex; align-items: baseline; gap: 6px; min-width: 0;
}
.pin-time {
  flex: 0 0 auto;
  font-family: 'Cascadia Mono', 'Consolas', monospace;
  font-size: 10px; color: var(--text-3); font-variant-numeric: tabular-nums;
}
.pin-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--text-2); }
.pin.done .pin-title { color: var(--text-3); text-decoration: line-through; }
.ruler-empty { position: absolute; left: 37px; right: 0; bottom: 22px; text-align: center; font-size: 11.5px; color: var(--text-3); }

/* 来自平台 */
.rail-note { margin: 6px 0 2px; font-size: 11px; line-height: 1.55; color: var(--text-3); }
.imp { display: flex; align-items: center; gap: 10px; padding: 10px 0 9px; border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent); }
.imp:first-child { border-top: 0; padding-top: 8px; }
.imp-main { flex: 1; min-width: 0; }
.imp-title { font-size: 12.5px; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.imp-meta {
  display: flex; align-items: center; gap: 6px; margin-top: 2px;
  font-size: 10.5px; color: var(--text-3); font-variant-numeric: tabular-nums; min-width: 0;
}
.src-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; }
.src-badge::before { content: ''; width: 4px; height: 4px; border-radius: 50%; background: var(--text-3); }
.src-badge.hw::before { background: var(--brand); }
.src-badge.ulearning::before { background: var(--exam); }
.btn-join {
  display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto;
  height: 26px; padding: 0 8px; border-radius: 5px;
  font-size: 11.5px; color: var(--brand);
  border: 1px solid color-mix(in srgb, var(--brand) 30%, var(--border));
  background: transparent;
  transition: background-color 120ms, border-color 120ms;
  cursor: pointer;
}
.btn-join:hover { background: var(--brand-soft); border-color: var(--brand); }
.btn-join .icon { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2; }
.imp-empty { margin: 10px 0 2px; font-size: 11.5px; line-height: 1.6; color: var(--text-3); }
.rail-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 16px; font-size: 10.5px; color: var(--text-3);
}
.text-btn { color: var(--text-3); font-size: 10.5px; border-radius: 4px; padding: 2px 4px; }
.text-btn:hover { color: var(--text-2); text-decoration: underline; }
</style>
