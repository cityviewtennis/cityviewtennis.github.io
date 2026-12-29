import { nestTasks } from './task-list.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DONE = ['COMPLETED', 'CANCELLED'];

function validDate(value) {
	return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

const earliest = (dates) => dates.reduce((a, b) => (b < a ? b : a));
const latest = (dates) => dates.reduce((a, b) => (b > a ? b : a));

// Whole days from one yyyy-mm-dd date to another (UTC, so no daylight-saving drift).
export function dayOffset(from, to) {
	return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function addDays(date, days) {
	return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

// One row per task in list order. A main task's bar spans its own dates and all its shown subtasks.
// done lists the statuses that count as finished (hidden unless includeDone, never overdue).
export function ganttRows(tasks, { today, includeDone = false, done = DONE }) {
	const shown = tasks.filter((task) => (includeDone || !done.includes(task.status))
		&& validDate(task.estStartDate) && validDate(task.estCompleteDate));
	const row = (task, level, start, end, summary) => ({
		task, level, start, end, summary, overdue: !done.includes(task.status) && end < today,
	});
	const rows = [];
	for (const { task, subtasks } of nestTasks(shown)) {
		const span = [task, ...subtasks];
		const end = latest(span.map((item) => latest([item.estStartDate, item.estCompleteDate])));
		rows.push(row(task, 0, earliest(span.map((item) => item.estStartDate)), end, subtasks.length > 0));
		for (const sub of subtasks) {
			rows.push(row(sub, 1, sub.estStartDate, latest([sub.estStartDate, sub.estCompleteDate]), false));
		}
	}
	return rows;
}

// The chart covers every bar, plus today when it falls within two weeks of them.
export function ganttRange(rows, today) {
	let start = earliest(rows.map((row) => row.start));
	let end = latest(rows.map((row) => row.end));
	if (today < start && dayOffset(today, start) <= 14) start = today;
	if (today > end && dayOffset(end, today) <= 14) end = today;
	start = addDays(start, -1);
	end = addDays(end, 1);
	return { start, end, days: dayOffset(start, end) + 1 };
}

// Pixels per day: wide enough to read on short schedules, compact on long ones.
export function dayWidth(days) {
	if (days <= 21) return 28;
	if (days <= 60) return 18;
	if (days <= 150) return 9;
	return 4;
}
