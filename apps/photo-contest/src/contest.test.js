import assert from 'node:assert/strict';
import test from 'node:test';
import {
	contestMonth, fitWithin, isRatingOpen, newestFirst, rankPhotos, ratingDeadline, uploadsLeft,
} from './contest.js';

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

test('rating closes at the start of the 6th of the next month in Toronto', () => {
	assert.equal(ratingDeadline('2026-12').toISOString(), '2027-01-06T17:00:00.000Z');
	assert.equal(ratingDeadline('2027-03').toISOString(), '2027-04-06T16:00:00.000Z');
	// Daylight time ends on the first Sunday of November: Nov 7, 2027, but Nov 1, 2026.
	assert.equal(ratingDeadline('2027-10').toISOString(), '2027-11-06T16:00:00.000Z');
	assert.equal(ratingDeadline('2026-10').toISOString(), '2026-11-06T17:00:00.000Z');
	assert.equal(isRatingOpen('2026-12', new Date('2027-01-06T04:59:00Z')), true);
	assert.equal(isRatingOpen('2026-12', new Date('2027-01-06T17:00:00Z')), false);
});

test('photos rank by average, then rating count, and equal pairs are tied', () => {
	const photos = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
	const rate = (photoId, ...stars) => stars.map((value) => ({ photoId, stars: value }));
	const ranked = rankPhotos(photos, [
		...rate('a', 4, 5), ...rate('b', 5), ...rate('c', 5, 4), ...rate('d', 5, 5, 4, 4),
	]);
	assert.deepEqual(ranked.map((p) => [p.id, p.average, p.count, p.tied]), [
		['b', 5, 1, false], ['d', 4.5, 4, false], ['a', 4.5, 2, true], ['c', 4.5, 2, true],
	]);
});
