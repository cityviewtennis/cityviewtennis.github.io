import assert from 'node:assert/strict';
import test from 'node:test';
import { gameCalls, gameNote, pressure, scoreLine, scoreMatch, setColumns } from './score.js';

// Each letter is a game won to love by that side.
const games = (winners) => [...winners].map((side) => side.repeat(4)).join('');
const alternate = (count, first = 'A') => Array.from({ length: count }, (_, i) => ((i % 2 === 0) === (first === 'A') ? 'A' : 'B')).join('');

test('game calls go 15, 30, 40, deuce and advantage, or a deciding point with no-ad', () => {
	const options = { format: 'bo3' };
	assert.deepEqual(gameCalls(scoreMatch(options, 'AB')), { a: '15', b: '15' });
	const deuce = scoreMatch(options, 'AAABBB');
	assert.deepEqual(gameCalls(deuce), { a: '40', b: '40' });
	assert.equal(gameNote(deuce), 'Deuce');
	assert.deepEqual(gameCalls(scoreMatch(options, 'AAABBBB')), { a: '40', b: 'AD' });
	assert.deepEqual(gameCalls(scoreMatch(options, 'AAABBBBA')), { a: '40', b: '40' });
	assert.deepEqual(scoreMatch(options, 'AAABBBBAAA').set, { a: 1, b: 0 });

	const noAd = { format: 'bo3', noAd: true };
	assert.equal(gameNote(scoreMatch(noAd, 'AAABBB')), 'Deciding point');
	assert.deepEqual(scoreMatch(noAd, 'AAABBBB').set, { a: 0, b: 1 });
});

test('serve alternates each game, ends change after odd games, with no rest after the first game', () => {
	const options = { format: 'bo3', firstServer: 'B' };
	const first = scoreMatch(options, games('A'));
	assert.equal(first.server, 'A');
	assert.equal(first.last.broken, true);
	assert.equal(first.last.changeEnds, true);
	assert.equal(first.last.breakSeconds, 0);
	assert.equal(scoreMatch(options, games('AB')).last.changeEnds, false);
	const third = scoreMatch(options, games('ABA'));
	assert.equal(third.server, 'A');
	assert.deepEqual([third.last.changeEnds, third.last.breakSeconds], [true, 90]);
});

test('a set ends at 6 games with a 2-game lead, with a set break and a change of ends after an odd total', () => {
	const options = { format: 'bo3' };
	const sixFour = scoreMatch(options, games('AAAABBBBAA'));
	assert.deepEqual(sixFour.sets, [{ a: 6, b: 4, winner: 'A' }]);
	assert.deepEqual([sixFour.last.set, sixFour.last.changeEnds, sixFour.last.breakSeconds], [true, false, 120]);
	assert.deepEqual(scoreMatch(options, games('AAAAABBBBBA')).set, { a: 6, b: 5 });
	const sevenFive = scoreMatch(options, games('AAAAABBBBBAA'));
	assert.deepEqual(sevenFive.sets[0], { a: 7, b: 5, winner: 'A' });
	assert.equal(sevenFive.last.changeEnds, false);
	assert.equal(scoreMatch(options, games('AAAAAA') + games('B')).last.breakSeconds, 0);
	const sixThree = scoreMatch(options, games('AAABBBAAA'));
	assert.deepEqual([sixThree.last.changeEnds, sixThree.last.breakSeconds], [true, 120]);
});

test('a tie-break at 6-6 goes to 7 by 2, serves one then two each, and changes ends every 6 points', () => {
	const options = { format: 'bo3', firstServer: 'A' };
	const sixAll = games(alternate(12));
	const start = scoreMatch(options, sixAll);
	assert.deepEqual(start.tiebreak, { to: 7, match: false, a: 0, b: 0, first: 'A' });
	assert.equal(gameNote(start), 'Tie-break');
	const servers = [];
	for (let i = 0; i < 6; i += 1) servers.push(scoreMatch(options, sixAll + 'A'.repeat(i)).server);
	assert.deepEqual(servers, ['A', 'B', 'B', 'A', 'A', 'B']);
	assert.equal(scoreMatch(options, `${sixAll}AAABBB`).last.changeEnds, true);
	assert.deepEqual(gameCalls(scoreMatch(options, `${sixAll}AAABB`)), { a: '3', b: '2' });

	const won = scoreMatch(options, `${sixAll}AAAAABBBBBAA`);
	assert.deepEqual(won.sets[0], { a: 7, b: 6, tiebreak: { a: 7, b: 5 }, winner: 'A' });
	assert.deepEqual([won.last.changeEnds, won.last.breakSeconds], [true, 120]);
	assert.equal(won.server, 'B');
	assert.equal(scoreLine(won), '7-6(5)');
	assert.equal(scoreMatch(options, `${sixAll}AAAAAAB`).sets.length, 0);
});

test('best of 3 with a match tie-break to 10 in place of the third set', () => {
	const options = { format: 'bo3mtb' };
	const oneAll = games('AAAAAA') + games('BBBBBB');
	const decider = scoreMatch(options, oneAll);
	assert.equal(decider.tiebreak.to, 10);
	assert.equal(gameNote(decider), 'Match tie-break');
	assert.equal(decider.last.changeEnds, false);
	assert.deepEqual(setColumns(decider).at(-1), { a: 0, b: 0, tiebreak: null, matchTiebreak: true, winner: null, current: true });
	const almost = scoreMatch(options, `${oneAll}${'AB'.repeat(9)}A`);
	assert.equal(almost.winner, null);
	const done = scoreMatch(options, `${oneAll}${'AB'.repeat(9)}AA`);
	assert.equal(done.winner, 'A');
	assert.equal(done.server, null);
	assert.equal(scoreLine(done), '6-0 0-6 [11-9]');
	assert.equal(scoreMatch(options, `${oneAll}AAAAAAAAAA`).winner, 'A');
	assert.equal(scoreMatch(options, `${oneAll}AAAAAAAAAAB`).played, oneAll.length + 10);
});

test('full third set, one set and pro set formats', () => {
	const threeSets = scoreMatch({ format: 'bo3' }, games('AAAAAA') + games('BBBBBB') + games('AAAAA'));
	assert.equal(threeSets.tiebreak, null);
	assert.deepEqual(threeSets.set, { a: 5, b: 0 });
	assert.equal(scoreMatch({ format: 'bo3' }, games('AAAAAA') + games('BBBBBB') + games('AAAAAA')).winner, 'A');
	assert.equal(scoreMatch({ format: 'one' }, games('AAAAAA')).winner, 'A');
	assert.equal(scoreMatch({ format: 'pro8' }, games('AAAAAA')).winner, null);
	assert.equal(scoreMatch({ format: 'pro8' }, games('AAAAAAAA')).winner, 'A');
	assert.equal(scoreMatch({ format: 'pro8' }, games(alternate(16))).tiebreak.to, 7);
});

test('new balls after 7 games then every 9, never before a tie-break', () => {
	const options = { format: 'bo3', balls: '7-9' };
	const flags = (sequence) => [...sequence].map((_, i) => scoreMatch(options, games(sequence.slice(0, i + 1))).last.newBalls);
	const calls = flags('AAAAAABBBBBBAAAA');
	assert.deepEqual(calls.flatMap((flag, i) => (flag ? [i + 1] : [])), [7, 16]);
	assert.equal(scoreMatch({ format: 'bo3' }, games('AAAAAAA')).last.newBalls, false);
	// At 8-8 in a pro set the 16th game is due, but the tie-break keeps the old balls.
	assert.equal(scoreMatch({ format: 'pro8', balls: '7-9' }, games(alternate(16))).last.newBalls, false);
});

test('game, break, set and match points for the next point', () => {
	const options = { format: 'one', firstServer: 'A' };
	assert.deepEqual(pressure(options, 'AAA'), [{ side: 'A', kind: 'Game point' }]);
	assert.deepEqual(pressure(options, 'BBB'), [{ side: 'B', kind: 'Break point' }]);
	assert.deepEqual(pressure({ ...options, noAd: true }, 'AAABBB'), [
		{ side: 'A', kind: 'Game point' }, { side: 'B', kind: 'Break point' },
	]);
	assert.deepEqual(pressure(options, `${games('AAAA')}BBB`), [{ side: 'B', kind: 'Break point' }]);
	assert.deepEqual(pressure(options, `${games('AAAAA')}BBB`), [{ side: 'B', kind: 'Game point' }]);
	assert.deepEqual(pressure(options, `${games('AAAAA')}AAA`), [{ side: 'A', kind: 'Match point' }]);
	assert.deepEqual(pressure({ format: 'bo3' }, `${games('AAAAA')}AAA`), [{ side: 'A', kind: 'Set point' }]);
	assert.deepEqual(pressure(options, `${games(alternate(12))}AAAAAA`), [{ side: 'A', kind: 'Match point' }]);
	assert.deepEqual(pressure(options, `${games(alternate(12))}AAA`), []);
	assert.deepEqual(pressure(options, games('AAAAAA')), []);
});
