// Court times and timers for the Scorekeeper page. The server enforces the same limits.
export const COURTS = [1, 2, 3, 4, 5];
export const FIRST_HOUR = 7;
export const LAST_HOUR = 22;
export const MEMBER_HOURS = [1, 2];
export const OWNER_HOURS = [1, 2, 3, 4];
// Reminders such as "Change ends" stay up this long after a point when there's no break to count down.
const REMINDER_SECONDS = 60;

export function hourLabel(hour) {
	const h = hour % 24;
	return `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
}

export function timeRange(startHour, hours) {
	return `${hourLabel(startHour)} – ${hourLabel(startHour + hours)}`;
}

function claimedHours(matches, court) {
	const taken = new Set();
	for (const match of matches) {
		if (match.court !== court) continue;
		for (let hour = match.startHour; hour < match.startHour + match.hours; hour += 1) taken.add(hour);
	}
	return taken;
}

// Start hours that fit on this court: every hour free, ending by midnight, and not already over today.
export function startOptions({ matches, court, hours, currentHour = null }) {
	const taken = claimedHours(matches, court);
	const options = [];
	for (let start = FIRST_HOUR; start <= LAST_HOUR; start += 1) {
		if (start + hours > 24) continue;
		if (currentHour != null && start + hours <= currentHour) continue;
		let free = true;
		for (let hour = start; hour < start + hours; hour += 1) if (taken.has(hour)) free = false;
		if (free) options.push(start);
	}
	return options;
}

// Private matches the viewer can't read still hold their court: each claimed hour is a scoreSlots
// document ({date}_{court}_{HH}, with its matchId). Matches not already listed become placeholders.
export function privateStubs(slots, matches) {
	const listed = new Set(matches.map((match) => match.id));
	const byMatch = new Map();
	for (const slot of slots) {
		if (!slot.matchId || listed.has(slot.matchId)) continue;
		const hour = Number(slot.id.split('_').pop());
		const stub = byMatch.get(slot.matchId) ?? { id: slot.matchId, court: slot.court, startHour: hour, hours: 0, private: true, stub: true };
		stub.startHour = Math.min(stub.startHour, hour);
		stub.hours += 1;
		byMatch.set(slot.matchId, stub);
	}
	return [...byMatch.values()];
}

// One row per hour, one cell per court: the match that claimed it, or null.
export function courtGrid(matches) {
	const rows = [];
	for (let hour = FIRST_HOUR; hour < 24; hour += 1) {
		rows.push({
			hour,
			cells: COURTS.map((court) => matches.find((match) => match.court === court
				&& hour >= match.startHour && hour < match.startHour + match.hours) ?? null),
		});
	}
	return rows;
}

export function clock(seconds) {
	const whole = Math.max(0, Math.ceil(seconds));
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// The umpire's timer if one is running, otherwise the break after the last point.
export function activeTimer(match, score, now) {
	const timerEnd = match.timer?.endsAt?.getTime?.();
	if (timerEnd && timerEnd > now) return { label: match.timer.label, remaining: (timerEnd - now) / 1000 };
	const last = match.lastPointAt?.getTime?.();
	if (!last || !score.last?.breakSeconds || score.winner) return null;
	const remaining = score.last.breakSeconds - (now - last) / 1000;
	if (remaining <= 0) return null;
	return { label: score.last.set ? 'Set break' : 'Changeover', remaining };
}

// Reminders for the umpire and viewers after the last point.
export function reminders(match, score, now) {
	const last = match.lastPointAt?.getTime?.();
	if (!last || !score.last || score.winner) return [];
	const seconds = (now - last) / 1000;
	if (seconds > Math.max(REMINDER_SECONDS, score.last.breakSeconds)) return [];
	const notes = [];
	if (score.last.changeEnds) notes.push(score.last.breakSeconds ? 'Change ends' : 'Change ends, no rest');
	if (score.last.newBalls) notes.push('New balls');
	return notes;
}
