import assert from 'node:assert/strict';
import test from 'node:test';
import { contestMonth, fitWithin, newestFirst, uploadsLeft } from './contest.js';

test('the contest month follows Toronto time', () => {
	assert.equal(contestMonth(new Date('2027-02-01T04:30:00Z')), '2027-01');
	assert.equal(contestMonth(new Date('2027-02-01T05:30:00Z')), '2027-02');
	assert.equal(contestMonth(new Date('2027-07-01T03:30:00Z')), '2027-06');
	assert.equal(contestMonth(new Date('2027-07-01T04:30:00Z')), '2027-07');
});

test('display copies shrink to fit and never grow', () => {
	assert.deepEqual(fitWithin(4032, 3024, 2048), { width: 2048, height: 1536 });
	assert.deepEqual(fitWithin(3000, 4000, 2048), { width: 1536, height: 2048 });
	assert.deepEqual(fitWithin(800, 600, 2048), { width: 800, height: 600 });
});

test('uploads left and newest-first order', () => {
	assert.equal(uploadsLeft(undefined), 30);
	assert.equal(uploadsLeft(29), 1);
	assert.equal(uploadsLeft(31), 0);
	const at = (ms) => ({ toMillis: () => ms });
	assert.deepEqual(newestFirst([{ id: 'a', createdAt: at(1) }, { id: 'b' }, { id: 'c', createdAt: at(2) }]).map((p) => p.id), ['b', 'c', 'a']);
});
