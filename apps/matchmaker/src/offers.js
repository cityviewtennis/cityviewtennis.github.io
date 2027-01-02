// Matchmaker helpers: time slot choices, levels, labels, and the contact check the backend and
// firestore.rules repeat (emails, links and phone numbers wait until both sides release).
export const TIME_ZONE = 'America/Toronto';
export const WINDOW_HOURS = 73;
export const FIRST_HOUR = 7;
export const LAST_HOUR = 22;
export const MAX_SLOTS = 5;
export const LEVELS = [1, 1.5, 2, 2.5, 3, 3.5, 4];
export const MATCH_TYPES = { singles: 'Singles', doubles: 'Doubles', either: 'Singles or doubles' };
export const CONTACT_PATTERN = /@|https?:\/\/|www[.]|[.](com|ca|net|org)([^a-z]|$)|[0-9][0-9 ().-]{7,}[0-9]/i;

export function hasContact(text) {
	return CONTACT_PATTERN.test(String(text ?? ''));
}

export function levelLabel(level) {
	return Number(level).toFixed(1);
}

function torontoParts(date) {
	const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
		timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
	}).formatToParts(date).map((part) => [part.type, part.value]));
	return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

// The instant of a whole hour on a Toronto date (7am to 10pm never falls in a daylight saving change).
export function torontoHour(date, hour) {
	const [year, month, day] = date.split('-').map(Number);
	for (const offset of [4, 5]) {
		const candidate = new Date(Date.UTC(year, month - 1, day, hour + offset));
		if (torontoParts(candidate).hour === hour) return candidate;
	}
	return new Date(Date.UTC(year, month - 1, day, hour + 5));
}

function addDays(isoDate, days) {
	return new Date(Date.parse(`${isoDate}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

// Start times on the hour, 7am to 10pm, from now up to 73 hours ahead, grouped by day.
export function slotChoices(now = new Date()) {
	const latest = now.getTime() + WINDOW_HOURS * 3600000;
	const today = torontoParts(now).date;
	const days = [];
	for (let offset = 0; offset <= 4; offset += 1) {
		const date = addDays(today, offset);
		const hours = [];
		for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour += 1) {
			const startsAt = torontoHour(date, hour);
			if (startsAt > now && startsAt.getTime() <= latest) hours.push(hour);
		}
		if (hours.length) days.push({ date, hours });
	}
	return days;
}

export function hourLabel(hour) {
	return `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`;
}

export function dayLabel(isoDate) {
	return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${isoDate}T12:00:00Z`));
}

// "Sat, Jan 3, 10 am" in Toronto time.
export function slotLabel(date) {
	const { date: day, hour } = torontoParts(date);
	return `${dayLabel(day)}, ${hourLabel(hour)}`;
}

// Open offers whose last time hasn't passed, soonest first; only their future times are kept.
export function visibleOffers(offers, now = new Date()) {
	return offers
		.filter((offer) => offer.status === 'open' && offer.lastSlotAt > now)
		.map((offer) => ({ ...offer, slots: offer.slots.filter((slot) => slot > now) }))
		.sort((a, b) => a.slots[0] - b.slots[0]);
}

export function fitsLevel(offer, level) {
	return !level || (offer.wantMin <= level && level <= offer.wantMax);
}

export function fitsType(offer, type) {
	return !type || offer.matchType === 'either' || offer.matchType === type;
}

export function lookingForLabel(offer) {
	if (offer.lookingFor === 'any') return 'Anyone';
	return `A ${offer.lookingFor} player (the poster is ${offer.gender})`;
}

// Who a chat message is from: "You", or the other side's nickname, or their name once both released.
export function senderLabel(message, thread, myRole) {
	if (message.from === myRole) return 'You';
	return thread.revealed?.[message.from]?.name || thread[`alias${message.from}`] || 'Player';
}
