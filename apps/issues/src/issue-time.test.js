import assert from 'node:assert/strict';
import test from 'node:test';
import { checkReportedOn, checkResolvedOn } from './issue-time.js';

const now = { date: '2027-01-03', minutes: 12 * 60 };

test('reported date and time: now or up to 14 days back, never in the future', () => {
	assert.equal(checkReportedOn({ date: '2027-01-03', time: '12:00' }, now), null);
	assert.equal(checkReportedOn({ date: '2026-12-20', time: '23:59' }, now), null);
	assert.match(checkReportedOn({ date: '2026-12-19', time: '08:00' }, now), /last 14 days/);
	assert.match(checkReportedOn({ date: '2027-01-03', time: '12:01' }, now), /future/);
	assert.match(checkReportedOn({ date: '2027-01-03', time: '' }, now), /Enter/);
});

test('resolved date and time must fall between the report and now', () => {
	assert.equal(checkResolvedOn({ date: '2027-01-03', time: '11:00' }, '2027-01-02 09:30', now), null);
	assert.match(checkResolvedOn({ date: '2027-01-02', time: '09:29' }, '2027-01-02 09:30', now), /before/);
	assert.match(checkResolvedOn({ date: '2027-01-04', time: '08:00' }, '2027-01-02 09:30', now), /future/);
});
