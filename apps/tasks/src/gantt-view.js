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

// Finish-to-start arrows from each dependency's bar end to the dependent bar's start.
// Red when the dependent item is planned to start before its dependency is due.
function drawDependencies(grid, bars, conflict) {
	const svgNs = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(svgNs, 'svg');
	svg.classList.add('gantt-links');
	svg.setAttribute('width', String(grid.scrollWidth));
	svg.setAttribute('height', String(grid.scrollHeight));
	svg.setAttribute('aria-hidden', 'true');
	const defs = document.createElementNS(svgNs, 'defs');
	for (const name of ['ok', 'late']) {
		const marker = document.createElementNS(svgNs, 'marker');
		marker.id = `gantt-arrow-${name}`;
		for (const [key, value] of Object.entries({ viewBox: '0 0 6 6', refX: '6', refY: '3', markerWidth: '6', markerHeight: '6', orient: 'auto' })) {
			marker.setAttribute(key, value);
		}
		const tip = document.createElementNS(svgNs, 'path');
		tip.setAttribute('d', 'M0,0 L6,3 L0,6 Z');
		tip.classList.add(`gantt-link-${name}`);
		marker.append(tip);
		defs.append(marker);
	}
	svg.append(defs);
	const box = (bar) => {
		const track = bar.parentElement;
		const left = track.offsetLeft + bar.offsetLeft;
		const top = track.offsetTop + bar.offsetTop + bar.offsetHeight / 2;
		return { left, right: left + bar.offsetWidth, middle: top };
	};
	let count = 0;
	for (const { task, bar } of bars.values()) {
		for (const number of task.dependsOn ?? []) {
			const from = bars.get(number);
			if (!from) continue;
			const a = box(from.bar);
			const b = box(bar);
			const late = conflict(task, from.task);
			const path = document.createElementNS(svgNs, 'path');
			const turn = Math.max(a.right + 6, Math.min(b.left - 6, a.right + 12));
			path.setAttribute('d', `M${a.right},${a.middle} H${turn} V${b.middle} H${b.left - 1}`);
			path.classList.add('gantt-link', late ? 'gantt-link-late' : 'gantt-link-ok');
			path.setAttribute('marker-end', `url(#gantt-arrow-${late ? 'late' : 'ok'})`);
			svg.append(path);
			count++;
		}
	}
	if (count) grid.append(svg);
}

// Draws the chart into container; returns the number of rows shown.
// Optional: done (finished statuses), statusClass(status) for the bar colour, and
// conflict(task, dependency) to draw dependency arrows (true marks a late one).
export function renderGantt(container, tasks, { today, includeDone, statusLabel, onSelect, done, statusClass, conflict }) {
	const rows = ganttRows(tasks, { today, includeDone, done });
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
	const bars = new Map();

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
		const classes = ['gantt-bar', `gantt-${statusClass ? statusClass(task.status) : (task.status || 'pending').toLowerCase()}`];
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
		bars.set(task.number, { task, bar });
	}
	container.replaceChildren(grid);
	if (conflict) drawDependencies(grid, bars, conflict);
	if (showToday) container.scrollLeft = Math.max(0, (todayIndex - 3) * width);
	return rows.length;
}
