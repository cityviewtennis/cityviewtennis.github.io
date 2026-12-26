import assert from 'node:assert/strict';
import test from 'node:test';
import { checkShift, formatDuration, roundToFive, torontoNow } from './work-time.js';

const now = { date: '2027-01-15', minutes: 12 * 60 };
const shift = (overrides) => checkShift({ workDate: '2027-01-15', startTime: '09:00', endTime: '10:00', ...overrides }, now);

test('uses the Toronto date and time, not UTC', () => {
	assert.deepEqual(torontoNow(new Date('2027-01-16T03:30:00Z')), { date: '2027-01-15', minutes: 22 * 60 + 30 });
});

test('rounds picked times to the nearest five minutes', () => {
	assert.equal(roundToFive('09:07'), '09:05');
	assert.equal(roundToFive('09:08'), '09:10');
	assert.equal(roundToFive('23:58'), '23:55');
});

test('formats durations as hours and minutes', () => {
	assert.equal(formatDuration(45), '45 min');
	assert.equal(formatDuration(120), '2 h');
	assert.equal(formatDuration(95), '1 h 35 min');
});

test('allows today and up to 14 days back, but not future dates or times', () => {
	assert.equal(shift({}), null);
	assert.equal(shift({ workDate: '2027-01-01' }), null);
	assert.match(shift({ workDate: '2026-12-31' }), /last 14 days/);
	assert.match(shift({ workDate: '2027-01-16' }), /future/);
	assert.match(shift({ endTime: '12:05' }), /future/);
	assert.equal(shift({ workDate: '2027-01-14', endTime: '23:00' }), null);
	assert.match(shift({ endTime: '09:00' }), /after start/);
});
