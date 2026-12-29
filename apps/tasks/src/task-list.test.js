import assert from 'node:assert/strict';
import test from 'node:test';
import { checkTaskDates, mergeTask, nestTasks } from './task-list.js';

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

test('a saved task replaces its old copy in server order and keeps the photo previews shown', () => {
	const thumb = 'data:image/jpeg;base64,AAAA';
	const tasks = [
		{ number: 'TT-2027-00002-00', status: '', attachments: [{ name: 'net.jpg', thumb }] },
		{ number: 'TT-2027-00002-01', status: '', attachments: [] },
		{ number: 'TT-2027-00001-00', status: '', attachments: [] },
	];
	const started = mergeTask(tasks, { number: 'TT-2027-00002-00', status: 'STARTED', attachments: [{ name: 'net.jpg' }] });
	assert.deepEqual(started.map((task) => task.number), ['TT-2027-00002-00', 'TT-2027-00002-01', 'TT-2027-00001-00']);
	assert.equal(started[0].status, 'STARTED');
	assert.equal(started[0].attachments[0].thumb, thumb);

	const added = mergeTask(started, { number: 'TT-2027-00003-00', status: '', attachments: [] });
	const sub = mergeTask(added, { number: 'TT-2027-00002-02', status: '', attachments: [] });
	assert.deepEqual(sub.map((task) => task.number), [
		'TT-2027-00003-00', 'TT-2027-00002-00', 'TT-2027-00002-01', 'TT-2027-00002-02', 'TT-2027-00001-00',
	]);
});
