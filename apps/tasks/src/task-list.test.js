import assert from 'node:assert/strict';
import test from 'node:test';
import { checkTaskDates, nestTasks } from './task-list.js';

test('nests subtasks under their main task and keeps orphans on their own', () => {
	const groups = nestTasks([
		{ number: 'TT-2027-00002-00', parent: '' },
		{ number: 'TT-2027-00002-01', parent: 'TT-2027-00002-00' },
		{ number: 'TT-2027-00001-03', parent: 'TT-2027-00001-00' },
	]);
	assert.deepEqual(groups.map(({ task, subtasks }) => [task.number, subtasks.map((sub) => sub.number)]), [
		['TT-2027-00002-00', ['TT-2027-00002-01']],
		['TT-2027-00001-03', []],
	]);
});

test('the start time is optional and completion can’t come before the start', () => {
	const dates = { estStartDate: '2027-01-05', estStartTime: '', estCompleteDate: '2027-01-05' };
	assert.equal(checkTaskDates(dates), null);
	assert.match(checkTaskDates({ ...dates, estStartTime: '9:5' }), /valid start time/);
	assert.match(checkTaskDates({ ...dates, estCompleteDate: '2027-01-04' }), /can’t be before/);
	assert.match(checkTaskDates({ ...dates, estCompleteDate: '' }), /complete date/);
});
