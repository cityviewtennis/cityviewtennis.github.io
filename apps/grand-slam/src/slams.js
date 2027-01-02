// Grand Slam Guess: the four Slams, the scoring and the leaderboards. No Firebase here, so it's easy to test.
export const SLAMS = [
	{ key: 'ao', name: 'Australian Open' },
	{ key: 'rg', name: 'Roland-Garros' },
	{ key: 'wim', name: 'Wimbledon' },
	{ key: 'uso', name: 'US Open' },
];

// Women's finals are best of 3 sets, men's best of 5. A score is the champion's sets first.
export const DRAWS = [
	{ key: 'women', label: 'Women’s singles', scores: ['2:0', '2:1'] },
	{ key: 'men', label: 'Men’s singles', scores: ['3:0', '3:1', '3:2'] },
];

export const MIN_PLAYERS = 8;
export const MAX_PLAYERS = 16;
export const PRIZE_LENGTH = 200;
export const PLAYER_NAME_LENGTH = 40;
export const TIME_ZONE = 'America/Toronto';

export const slamId = (year, key) => `${year}-${key}`;
export const slamName = (key, year) => `${SLAMS.find((slam) => slam.key === key)?.name ?? key} ${year}`;

// One player per line, in any order. A draw can be left empty while its players aren't known yet.
export function parsePlayers(text) {
	const seen = new Set();
	const players = [];
	for (const line of String(text ?? '').split('\n')) {
		const name = line.trim().replace(/\s+/g, ' ');
		if (!name || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		players.push(name);
	}
	let problem = '';
	if (players.some((name) => name.length > PLAYER_NAME_LENGTH)) problem = `Keep each name to ${PLAYER_NAME_LENGTH} characters.`;
	else if (players.length && (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS)) {
		problem = `Enter ${MIN_PLAYERS} to ${MAX_PLAYERS} players (the top 8 or top 16), one per line.`;
	}
	return { players, problem };
}

// 'planned' (being set up), 'open' (taking guesses), 'locked' (waiting for the finals) or 'done'.
export function phase(slam, now = Date.now()) {
	if (slam?.status === 'done') return 'done';
	if (slam?.status === 'open') return slam.lockAt && now < slam.lockAt.getTime() ? 'open' : 'locked';
	return 'planned';
}

// A member's pick for one draw is complete and fits the players and scores.
export function pickProblem(pick, players, draw) {
	const [first, second] = pick?.finalists ?? [];
	if (!first || !second) return 'Pick both finalists.';
	if (first === second) return 'Pick two different finalists.';
	if (!players.includes(first) || !players.includes(second)) return 'Pick finalists from the list.';
	if (!pick.finalists.includes(pick.champion)) return 'Pick the champion from your two finalists.';
	if (!draw.scores.includes(pick.score)) return 'Pick the score of the final.';
	return '';
}

// Each right finalist is 1 point and the right champion 1 point. The exact score is 1 point when both
// finalists are right, ½ when one is, and nothing when neither is.
export function drawPoints(pick, result) {
	if (!pick || !result?.finalists?.length) return 0;
	const right = (pick.finalists ?? []).filter((name) => result.finalists.includes(name)).length;
	let points = right;
	if (pick.champion && pick.champion === result.champion) points += 1;
	if (pick.score && pick.score === result.score) points += right === 2 ? 1 : right === 1 ? 0.5 : 0;
	return points;
}

export function slamPoints(picks = {}, result = {}) {
	const byDraw = Object.fromEntries(DRAWS.map((draw) => [draw.key, drawPoints(picks[draw.key], result[draw.key])]));
	return { ...byDraw, total: DRAWS.reduce((sum, draw) => sum + byDraw[draw.key], 0) };
}

// Guesses: [{ pid, name, picks, at }], where at is the time of the member's last change. Ties go to the
// earlier entry, so every place is distinct.
export function leaderboard(guesses, result) {
	return guesses
		.map((guess) => {
			const points = slamPoints(guess.picks, result);
			return { pid: guess.pid, name: guess.name, points: points.total, women: points.women, men: points.men, at: guess.at };
		})
		.sort((a, b) => b.points - a.points || a.at - b.at)
		.map((row, index) => ({ ...row, rank: index + 1 }));
}

// The season: points added up over the year's published Slams, matched by pid. Equal totals share a place.
export function seasonTable(slams) {
	const people = new Map();
	for (const slam of slams) {
		if (slam.status !== 'done') continue;
		for (const row of slam.leaderboard ?? []) {
			const person = people.get(row.pid) ?? { pid: row.pid, name: row.name, points: 0, slams: {} };
			person.name = row.name || person.name;
			person.points += row.points;
			person.slams[slam.key] = row.points;
			people.set(row.pid, person);
		}
	}
	const rows = [...people.values()].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
	return rows.map((row) => ({ ...row, rank: 1 + rows.filter((other) => other.points > row.points).length }));
}

export function formatPoints(points) {
	const whole = Math.floor(points);
	if (points === whole) return String(whole);
	return whole ? `${whole}½` : '½';
}

// The instant of a date and time on Toronto's clock, whichever of EST or EDT applies.
export function torontoInstant(date, time) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time ?? '')) return null;
	const [year, month, day] = date.split('-').map(Number);
	const [hour, minute] = time.split(':').map(Number);
	for (const offset of [4, 5]) {
		const candidate = new Date(Date.UTC(year, month - 1, day, hour + offset, minute));
		const shown = torontoParts(candidate);
		if (shown.time === time && shown.date === date) return candidate;
	}
	return new Date(Date.UTC(year, month - 1, day, hour + 5, minute));
}

export function torontoParts(instant) {
	const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
		timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
	}).formatToParts(instant).map(({ type, value }) => [type, value]));
	return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function formatWhen(instant) {
	return new Intl.DateTimeFormat('en-CA', {
		timeZone: TIME_ZONE, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
	}).format(instant);
}

export function formatDay(isoDate) {
	return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
		.format(new Date(`${isoDate}T00:00:00Z`));
}
