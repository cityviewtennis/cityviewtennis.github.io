// Generated from scorekeeper/src/score.js by `npm run sync-score`. Don't edit by hand.
const ScoreRules_ = (() => {
	// Tennis scoring, replayed from the string of point winners ("A" or "B"), so undo just drops the last one.

	const FORMATS = {
		bo3: { label: 'Best of 3 sets', setsToWin: 2, games: 6 },
		bo3mtb: { label: 'Best of 3 sets, match tie-break (to 10) for the 3rd', setsToWin: 2, games: 6, matchTiebreak: true },
		one: { label: 'One set to 6', setsToWin: 1, games: 6 },
		pro8: { label: 'Pro set to 8', setsToWin: 1, games: 8 },
	};

	// New balls after the first games (the warm-up counts as two), then every few games.
	const BALLS = {
		none: { label: 'No ball change' },
		'7-9': { label: 'After 7 games, then every 9', first: 7, every: 9 },
		'9-11': { label: 'After 9 games, then every 11', first: 9, every: 11 },
	};

	const CHANGEOVER_SECONDS = 90;
	const SET_BREAK_SECONDS = 120;

	const GAME_CALLS = ['0', '15', '30', '40'];
	const other = (side) => (side === 'A' ? 'B' : 'A');
	const key = (side) => (side === 'A' ? 'a' : 'b');

	function scoreMatch({ format = 'bo3', noAd = false, firstServer = 'A', balls = 'none' } = {}, points = '') {
		const rules = FORMATS[format] ?? FORMATS.bo3;
		const ballPlan = BALLS[balls] ?? BALLS.none;
		const sets = [];
		const setsWon = { a: 0, b: 0 };
		let set = { a: 0, b: 0 };
		let game = { a: 0, b: 0 };
		let tiebreak = null;
		let server = firstServer === 'B' ? 'B' : 'A';
		let winner = null;
		let gamesPlayed = 0;
		let nextBalls = ballPlan.first ?? Infinity;
		let ballsLate = false;
		let played = 0;
		let last = null;

		for (const side of points) {
			if (winner || (side !== 'A' && side !== 'B')) break;
			played += 1;
			const event = { side, game: false, set: false, broken: false, changeEnds: false, breakSeconds: 0, newBalls: false };
			const s = key(side);
			const o = key(other(side));

			if (tiebreak) {
				tiebreak[s] += 1;
				if (tiebreak[s] >= tiebreak.to && tiebreak[s] - tiebreak[o] >= 2) {
					event.game = true;
					event.set = true;
					const record = tiebreak.match
						? { a: 0, b: 0, tiebreak: { a: tiebreak.a, b: tiebreak.b }, matchTiebreak: true }
						: { a: set.a, b: set.b, tiebreak: { a: tiebreak.a, b: tiebreak.b } };
					record[s] += 1;
					record.winner = side;
					sets.push(record);
					setsWon[s] += 1;
					// The player who received first in the tie-break serves the next set.
					server = other(tiebreak.first);
					// A 7-6 set has an odd number of games, so the players change ends.
					event.changeEnds = !tiebreak.match;
					event.breakSeconds = SET_BREAK_SECONDS;
					tiebreak = null;
					set = { a: 0, b: 0 };
				} else if ((tiebreak.a + tiebreak.b) % 6 === 0) {
					event.changeEnds = true;
				}
			} else {
				game[s] += 1;
				if (game[s] >= 4 && (game[s] - game[o] >= 2 || noAd)) {
					event.game = true;
					event.broken = side !== server;
					game = { a: 0, b: 0 };
					set[s] += 1;
					server = other(server);
					const inSet = set.a + set.b;
					event.changeEnds = inSet % 2 === 1;
					if (set[s] >= rules.games && set[s] - set[o] >= 2) {
						event.set = true;
						sets.push({ a: set.a, b: set.b, winner: side });
						setsWon[s] += 1;
						event.breakSeconds = SET_BREAK_SECONDS;
						set = { a: 0, b: 0 };
					} else {
						if (set.a === rules.games && set.b === rules.games) tiebreak = { to: 7, match: false, a: 0, b: 0, first: server };
						// No rest after the first game of a set.
						event.breakSeconds = event.changeEnds && inSet > 1 ? CHANGEOVER_SECONDS : 0;
					}
				}
			}

			if (event.set) {
				if (setsWon[s] >= rules.setsToWin) {
					winner = side;
					event.changeEnds = false;
					event.breakSeconds = 0;
				} else if (rules.matchTiebreak && setsWon.a === rules.setsToWin - 1 && setsWon.b === rules.setsToWin - 1) {
					tiebreak = { to: 10, match: true, a: 0, b: 0, first: server };
				}
			}

			if (event.game && !winner) {
				gamesPlayed += 1;
				// New balls never come in for a tie-break; they wait until after the next set's first game.
				if (gamesPlayed >= nextBalls) {
					if (tiebreak) {
						ballsLate = true;
					} else if (!ballsLate || set.a + set.b === 1) {
						event.newBalls = true;
						ballsLate = false;
						nextBalls = gamesPlayed + ballPlan.every;
					}
				}
			}
			last = event;
		}

		let currentServer = server;
		if (tiebreak) {
			const done = tiebreak.a + tiebreak.b;
			// Tie-break serve: one point, then two each.
			currentServer = Math.floor((done + 1) / 2) % 2 === 0 ? tiebreak.first : other(tiebreak.first);
		}

		return {
			sets,
			set,
			setsWon,
			game,
			tiebreak,
			server: winner ? null : currentServer,
			winner,
			gamesPlayed,
			played,
			last,
			noAd,
		};
	}

	// What the scoreboard shows for the current game: "15", "40", "AD", or tie-break points.
	function gameCalls(score) {
		if (score.winner) return { a: '', b: '' };
		if (score.tiebreak) return { a: String(score.tiebreak.a), b: String(score.tiebreak.b) };
		const { a, b } = score.game;
		if (a >= 3 && b >= 3) {
			if (a === b) return { a: '40', b: '40' };
			return a > b ? { a: 'AD', b: '40' } : { a: '40', b: 'AD' };
		}
		return { a: GAME_CALLS[a], b: GAME_CALLS[b] };
	}

	// A short note about the game in play, such as "Deuce" or "Tie-break".
	function gameNote(score) {
		if (score.winner) return '';
		if (score.tiebreak) return score.tiebreak.match ? 'Match tie-break' : 'Tie-break';
		const { a, b } = score.game;
		if (a >= 3 && a === b) return score.noAd ? 'Deciding point' : 'Deuce';
		return '';
	}

	// For each side, what winning the next point would mean: match, set, break or game point.
	function pressure(options, points) {
		const now = scoreMatch(options, points);
		if (now.winner) return [];
		const calls = [];
		for (const side of ['A', 'B']) {
			const next = scoreMatch(options, points + side);
			let kind = '';
			if (next.winner) kind = 'Match point';
			else if (next.last?.set) kind = 'Set point';
			else if (next.last?.game && !now.tiebreak) kind = side === now.server ? 'Game point' : 'Break point';
			if (kind) calls.push({ side, kind });
		}
		return calls;
	}

	// Set columns for the scoreboard: finished sets, then the set in play.
	function setColumns(score) {
		const columns = score.sets.map((set) => ({
			a: set.matchTiebreak ? set.tiebreak.a : set.a,
			b: set.matchTiebreak ? set.tiebreak.b : set.b,
			// The loser's tie-break points, shown small, as in "7-6(4)".
			tiebreak: set.tiebreak && !set.matchTiebreak ? Math.min(set.tiebreak.a, set.tiebreak.b) : null,
			matchTiebreak: Boolean(set.matchTiebreak),
			winner: set.winner,
			current: false,
		}));
		if (!score.winner) {
			const matchTiebreak = Boolean(score.tiebreak?.match);
			const { a, b } = matchTiebreak ? score.tiebreak : score.set;
			columns.push({ a, b, tiebreak: null, matchTiebreak, winner: null, current: true });
		}
		return columns;
	}

	// "6-4 3-6 [10-7]" for lists and results.
	function scoreLine(score) {
		return setColumns(score)
			.filter((column) => !column.current || column.a + column.b > 0)
			.map((column) => (column.matchTiebreak
				? `[${column.a}-${column.b}]`
				: `${column.a}-${column.b}${column.tiebreak != null ? `(${column.tiebreak})` : ''}`))
			.join(' ');
	}

	return { FORMATS, BALLS, scoreMatch, setColumns, scoreLine };
})();
