import { element } from '../../shared/dom.js';
import { activeTimer, clock, reminders, timeRange } from './schedule.js';
import { FORMATS, gameCalls, gameNote, pressure, scoreMatch, setColumns } from './score.js';

export function matchOptions(match) {
	return { format: match.format, noAd: match.noAd, firstServer: match.firstServer, balls: match.balls };
}

export function sideName(match, side) {
	return (side === 'A' ? match.sideA : match.sideB) || (side === 'A' ? 'Player 1' : 'Player 2');
}

export function statusLabel(match, score) {
	if (match.status === 'finished') return score.winner ? 'Final' : 'Ended';
	if (match.status === 'live') return 'Live';
	return 'Scheduled';
}

function row(match, score, side, columns) {
	const k = side === 'A' ? 'a' : 'b';
	const calls = gameCalls(score);
	const classes = ['sk-row'];
	if (score.server === side && match.status === 'live') classes.push('is-serving');
	if (score.winner === side) classes.push('is-winner');
	const node = element('div', classes.join(' '));
	const serve = element('span', 'sk-serve');
	serve.setAttribute('aria-hidden', 'true');
	const name = element('span', 'sk-name', sideName(match, side));
	if (score.winner === side) name.append(element('span', 'sk-check', ' ✓'));
	const sets = element('span', 'sk-sets');
	for (const column of columns) {
		const cell = element('span', `sk-set${column.current ? ' is-current' : ''}${column.winner === side ? ' is-won' : ''}`, String(column[k]));
		if (column.tiebreak != null && column.winner !== side) cell.append(element('sup', '', String(column.tiebreak)));
		sets.append(cell);
	}
	node.append(serve, name, sets);
	if (!score.winner && match.status !== 'finished') node.append(element('span', 'sk-game', calls[k]));
	return node;
}

export function renderBoard(node, match, now = Date.now()) {
	const options = matchOptions(match);
	const score = scoreMatch(options, match.points);
	const head = element('div', 'sk-board-head');
	head.append(
		element('span', 'sk-court', `Court ${match.court}`),
		element('span', 'sk-when', timeRange(match.startHour, match.hours)),
		element('span', `sk-status sk-status-${match.status}`, statusLabel(match, score)),
	);
	if (match.private) head.append(element('span', 'sk-status sk-status-private', 'Private'));
	const format = element('p', 'sk-format', `${FORMATS[match.format]?.label ?? ''}${match.noAd ? ' · No-ad' : ''} · Umpire ${match.umpireName || match.umpireEmail}`);

	const columns = setColumns(score);
	const rows = element('div', 'sk-rows');
	rows.append(row(match, score, 'A', columns), row(match, score, 'B', columns));

	const foot = element('div', 'sk-board-foot');
	if (match.status === 'live') {
		const note = gameNote(score);
		if (note) foot.append(element('span', 'sk-chip', note));
		for (const call of pressure(options, match.points)) {
			foot.append(element('span', 'sk-chip sk-chip-hot', `${call.kind} · ${sideName(match, call.side)}`));
		}
		for (const text of reminders(match, score, now)) foot.append(element('span', 'sk-chip sk-chip-info', text));
		const timer = activeTimer(match, score, now);
		if (timer) foot.append(element('span', 'sk-chip sk-chip-timer', `${timer.label} ${clock(timer.remaining)}`));
	} else if (match.status === 'scheduled') {
		foot.append(element('span', 'sk-chip', 'Waiting for the umpire to start'));
	} else if (score.winner) {
		foot.append(element('span', 'sk-chip sk-chip-hot', `${sideName(match, score.winner)} wins`));
	}
	node.replaceChildren(head, format, rows, foot);
	return score;
}
