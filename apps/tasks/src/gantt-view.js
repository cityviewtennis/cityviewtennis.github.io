import { element } from '../../shared/dom.js';
import { addDays, dayOffset, dayWidth, ganttRange, ganttRows } from './gantt.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function scaleHeader(range, width) {
	const scale = element('div', 'gantt-track gantt-head');
	for (let i = 0; i < range.days; i++) {
		const date = addDays(range.start, i);
		const day = Number(date.slice(8));
		if (i === 0 || day === 1) {
			const month = element('span', 'gantt-month', `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`);
			month.style.left = `${i * width}px`;
			scale.append(month);
		}
		// Every day when there's room, otherwise Mondays only.
		const monday = new Date(`${date}T00:00:00Z`).getUTCDay() === 1;
		if (width >= 18 || (width >= 9 && monday)) {
			const label = element('span', 'gantt-day', String(day));
			label.style.left = `${i * width}px`;
			label.style.width = `${Math.max(width, 18)}px`;
			scale.append(label);
		}
	}
	return scale;
}

// Draws the chart into container; returns the number of rows shown.
export function renderGantt(container, tasks, { today, includeDone, statusLabel, onSelect }) {
	const rows = ganttRows(tasks, { today, includeDone });
	if (!rows.length) {
		container.replaceChildren();
		return 0;
	}
	const range = ganttRange(rows, today);
	const width = dayWidth(range.days);
	const todayIndex = dayOffset(range.start, today);
	const showToday = todayIndex >= 0 && todayIndex < range.days;

	const grid = element('div', 'gantt-grid');
	grid.style.setProperty('--day', `${width}px`);
	grid.style.setProperty('--timeline', `${range.days * width}px`);
	grid.append(element('div', 'gantt-label gantt-head', 'Task'), scaleHeader(range, width));

	for (const row of rows) {
		const { task } = row;
		const label = element('div', row.level ? 'gantt-label gantt-sub' : 'gantt-label');
		label.title = `${task.number} · ${task.title}`;
		label.append(element('span', 'gantt-number', task.number), element('span', 'gantt-title', task.title));

		const track = element('div', 'gantt-track');
		if (showToday) {
			const line = element('div', 'gantt-today');
			line.style.left = `${todayIndex * width + width / 2 - 1}px`;
			track.append(line);
		}
		const classes = ['gantt-bar', `gantt-${(task.status || 'pending').toLowerCase()}`];
		if (row.summary) classes.push('gantt-summary');
		if (row.overdue) classes.push('gantt-overdue');
		const bar = element('button', classes.join(' '));
		bar.type = 'button';
		bar.style.left = `${dayOffset(range.start, row.start) * width}px`;
		bar.style.width = `${Math.max((dayOffset(row.start, row.end) + 1) * width, 6)}px`;
		const status = statusLabel(task.status);
		const when = row.start === row.end ? row.start : `${row.start} → ${row.end}`;
		const span = row.summary ? ', including subtasks' : '';
		bar.title = `${task.number} ${task.title}\n${when}${span} · ${status}${row.overdue ? ' · overdue' : ''}`;
		bar.setAttribute('aria-label', `${task.number} ${task.title}, ${when}${span}, ${status}${row.overdue ? ', overdue' : ''}`);
		bar.addEventListener('click', () => onSelect(task));
		track.append(bar);
		grid.append(label, track);
	}
	container.replaceChildren(grid);
	if (showToday) container.scrollLeft = Math.max(0, (todayIndex - 3) * width);
	return rows.length;
}
