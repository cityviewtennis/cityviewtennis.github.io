import assert from 'node:assert/strict';
import test from 'node:test';
import { activeTimer, clock, courtGrid, hourLabel, privateStubs, reminders, startOptions, timeRange } from './schedule.js';
import { scoreMatch } from './score.js';

test('claimed hours of matches the viewer can’t read become private placeholders', () => {
	const slots = [
		{ id: '2027-07-01_2_19', matchId: 'p1', court: 2 },
		{ id: '2027-07-01_2_18', matchId: 'p1', court: 2 },
		{ id: '2027-07-01_4_09', matchId: 'm1', court: 4 },
	];
	assert.deepEqual(privateStubs(slots, [{ id: 'm1' }]), [{ id: 'p1', court: 2, startHour: 18, hours: 2, private: true, stub: true }]);
	assert.deepEqual(startOptions({ matches: privateStubs(slots, []), court: 2, hours: 1 }).slice(10, 13), [17, 20, 21]);
});

test('hour labels and ranges', () => {
	assert.equal(hourLabel(7), '7 am');
	assert.equal(hourLabel(12), '12 pm');
	assert.equal(hourLabel(22), '10 pm');
	assert.equal(timeRange(22, 2), '10 pm – 12 am');
	assert.equal(clock(89.2), '1:30');
	assert.equal(clock(-3), '0:00');
});

test('start times skip claimed hours, past hours and anything past midnight', () => {
	const matches = [{ court: 2, startHour: 10, hours: 2 }, { court: 3, startHour: 8, hours: 1 }];
	const two = startOptions({ matches, court: 2, hours: 2 });
	assert.ok(!two.includes(9) && !two.includes(10) && !two.includes(11));
	assert.ok(two.includes(8) && two.includes(12) && two.includes(22));
	assert.ok(!two.includes(23));
	assert.deepEqual(startOptions({ matches, court: 2, hours: 1, currentHour: 20 }), [20, 21, 22]);
	const grid = courtGrid(matches);
	assert.equal(grid[0].hour, 7);
	assert.equal(grid[4].cells[1], matches[0]);
	assert.equal(grid[5].cells[1], null);
});

test('break timers count down after changeovers and set ends; the umpire’s timer comes first', () => {
	const options = { format: 'bo3' };
	const lastPointAt = new Date(1_000_000);
	const at = (seconds) => 1_000_000 + seconds * 1000;
	const third = scoreMatch(options, 'AAAABBBBAAAA');
	assert.deepEqual(activeTimer({ lastPointAt }, third, at(30)), { label: 'Changeover', remaining: 60 });
	assert.equal(activeTimer({ lastPointAt }, third, at(91)), null);
	assert.deepEqual(reminders({ lastPointAt }, third, at(30)), ['Change ends']);
	const first = scoreMatch(options, 'AAAA');
	assert.equal(activeTimer({ lastPointAt }, first, at(1)), null);
	assert.deepEqual(reminders({ lastPointAt }, first, at(59)), ['Change ends, no rest']);
	assert.deepEqual(reminders({ lastPointAt }, first, at(61)), []);
	const timer = { label: 'Warm-up', endsAt: new Date(at(300)) };
	assert.deepEqual(activeTimer({ lastPointAt, timer }, third, at(30)), { label: 'Warm-up', remaining: 270 });
});
