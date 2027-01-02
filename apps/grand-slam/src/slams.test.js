import assert from 'node:assert/strict';
import test from 'node:test';
import {
	DRAWS, drawPoints, formatPoints, leaderboard, parsePlayers, phase, pickProblem, seasonTable, torontoInstant,
} from './slams.js';

const men = DRAWS.find((draw) => draw.key === 'men');
const women = DRAWS.find((draw) => draw.key === 'women');

test('scoring: a point per right finalist and for the champion; the exact score counts fully only with both finalists', () => {
	const result = { finalists: ['Sinner', 'Alcaraz'], champion: 'Alcaraz', score: '3:1' };
	assert.equal(drawPoints({ finalists: ['Alcaraz', 'Sinner'], champion: 'Alcaraz', score: '3:1' }, result), 4);
	assert.equal(drawPoints({ finalists: ['Alcaraz', 'Sinner'], champion: 'Sinner', score: '3:1' }, result), 3);
	assert.equal(drawPoints({ finalists: ['Alcaraz', 'Zverev'], champion: 'Alcaraz', score: '3:1' }, result), 2.5);
	assert.equal(drawPoints({ finalists: ['Djokovic', 'Zverev'], champion: 'Zverev', score: '3:1' }, result), 0);
	assert.equal(drawPoints(undefined, result), 0);
	assert.equal(drawPoints({ finalists: ['Alcaraz', 'Sinner'], champion: 'Alcaraz', score: '3:1' }, undefined), 0);
	assert.deepEqual([formatPoints(2.5), formatPoints(0.5), formatPoints(3)], ['2½', '½', '3']);
});

test('leaderboard: most points first, ties go to the earlier entry; the season adds up published Slams', () => {
	const result = {
		women: { finalists: ['Sabalenka', 'Swiatek'], champion: 'Swiatek', score: '2:1' },
		men: { finalists: ['Sinner', 'Alcaraz'], champion: 'Sinner', score: '3:0' },
	};
	const pick = (champion) => ({ finalists: ['Sinner', 'Alcaraz'], champion, score: '3:0' });
	const rows = leaderboard([
		{ pid: 'late', name: 'Kim', picks: { men: pick('Sinner') }, at: 200 },
		{ pid: 'early', name: 'Pat', picks: { men: pick('Sinner') }, at: 100 },
		{ pid: 'both', name: 'Sam', picks: { men: pick('Alcaraz'), women: { finalists: ['Swiatek', 'Gauff'], champion: 'Swiatek', score: '2:1' } }, at: 300 },
	], result);
	assert.deepEqual(rows.map((row) => [row.rank, row.name, row.points]), [[1, 'Sam', 5.5], [2, 'Pat', 4], [3, 'Kim', 4]]);
	assert.equal(rows[0].women, 2.5);

	const season = seasonTable([
		{ key: 'ao', status: 'done', leaderboard: [{ pid: 'a', name: 'Pat', points: 4 }, { pid: 'b', name: 'Kim', points: 6 }] },
		{ key: 'rg', status: 'done', leaderboard: [{ pid: 'a', name: 'Pat L.', points: 2 }] },
		{ key: 'wim', status: 'open', leaderboard: [{ pid: 'b', name: 'Kim', points: 9 }] },
	]);
	assert.deepEqual(season.map((row) => [row.rank, row.name, row.points]), [[1, 'Kim', 6], [1, 'Pat L.', 6]]);
	assert.deepEqual(season.find((row) => row.pid === 'a').slams, { ao: 4, rg: 2 });
});

test('players are one per line, 8 to 16, without duplicates; picks must fit them', () => {
	assert.deepEqual(parsePlayers(' Sinner \n\nsinner\nAlcaraz').players, ['Sinner', 'Alcaraz']);
	assert.match(parsePlayers('A\nB\nC').problem, /8 to 16/);
	assert.equal(parsePlayers('').problem, '');
	const players = Array.from({ length: 8 }, (_, index) => `P${index}`);
	assert.equal(parsePlayers(players.join('\n')).problem, '');
	assert.equal(pickProblem({ finalists: ['P0', 'P1'], champion: 'P1', score: '3:2' }, players, men), '');
	assert.match(pickProblem({ finalists: ['P0', 'P0'], champion: 'P0', score: '3:2' }, players, men), /different/);
	assert.match(pickProblem({ finalists: ['P0', 'X'], champion: 'P0', score: '3:2' }, players, men), /from the list/);
	assert.match(pickProblem({ finalists: ['P0', 'P1'], champion: 'P2', score: '3:2' }, players, men), /champion/);
	assert.match(pickProblem({ finalists: ['P0', 'P1'], champion: 'P0', score: '3:2' }, players, women), /score/);
});

test('rounds open until the lock time, and lock times follow Toronto’s clock', () => {
	const lockAt = torontoInstant('2027-07-08', '09:00');
	assert.equal(lockAt.toISOString(), '2027-07-08T13:00:00.000Z');
	assert.equal(torontoInstant('2027-01-20', '19:30').toISOString(), '2027-01-21T00:30:00.000Z');
	assert.equal(phase({ status: 'open', lockAt }, lockAt.getTime() - 1), 'open');
	assert.equal(phase({ status: 'open', lockAt }, lockAt.getTime()), 'locked');
	assert.equal(phase({ status: 'planned' }), 'planned');
	assert.equal(phase({ status: 'done', lockAt }), 'done');
});
