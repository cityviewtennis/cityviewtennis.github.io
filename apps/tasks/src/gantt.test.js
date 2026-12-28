import assert from 'node:assert/strict';
import test from 'node:test';
import { dayOffset, ganttRange, ganttRows } from './gantt.js';

const task = (number, parent, estStartDate, estCompleteDate, status = '') => ({
	number, parent, estStartDate, estCompleteDate, status,
});
const today = '2027-01-10';

test('a main task bar spans its subtasks, and subtasks follow it', () => {
	const rows = ganttRows([
		task('TT-2027-00002-00', '', '2027-01-12', '2027-01-12'),
		task('TT-2027-00002-01', 'TT-2027-00002-00', '2027-01-08', '2027-01-09'),
		task('TT-2027-00002-02', 'TT-2027-00002-00', '2027-01-13', '2027-01-20', 'STARTED'),
		task('TT-2027-00001-00', '', '2027-01-05', '2027-01-06'),
	], { today });
	assert.deepEqual(rows.map((row) => [row.task.number, row.level, row.start, row.end, row.summary, row.overdue]), [
		['TT-2027-00002-00', 0, '2027-01-08', '2027-01-20', true, false],
		['TT-2027-00002-01', 1, '2027-01-08', '2027-01-09', false, true],
		['TT-2027-00002-02', 1, '2027-01-13', '2027-01-20', false, false],
		['TT-2027-00001-00', 0, '2027-01-05', '2027-01-06', false, true],
	]);
});

test('completed and cancelled tasks are hidden unless asked for, and never overdue', () => {
	const tasks = [
		task('TT-2027-00001-00', '', '2027-01-01', '2027-01-02', 'COMPLETED'),
		task('TT-2027-00002-00', '', '2027-01-01', 'bad-date'),
	];
	assert.equal(ganttRows(tasks, { today }).length, 0);
	const rows = ganttRows(tasks, { today, includeDone: true });
	assert.deepEqual(rows.map((row) => [row.task.number, row.overdue]), [['TT-2027-00001-00', false]]);
});

test('the range pads a day each side and pulls in a nearby today', () => {
	const rows = [{ start: '2027-01-20', end: '2027-01-22' }];
	assert.deepEqual(ganttRange(rows, today), { start: '2027-01-09', end: '2027-01-23', days: 15 });
	assert.deepEqual(ganttRange(rows, '2026-12-01'), { start: '2027-01-19', end: '2027-01-23', days: 5 });
	assert.equal(dayOffset('2027-03-13', '2027-03-15'), 2, 'daylight saving does not shift days');
});
