// Scorekeeper: club members claim a court and time to umpire a match; everyone signed in can follow the score.
// Claims go through here so only members can make them. Each claimed hour is a scoreSlots document, created
// in the same Firestore commit as the match, so two claims can never share a court and hour.
const SCORE_COURTS = 5;
const SCORE_FIRST_HOUR = 7;
const SCORE_LAST_HOUR = 22;
const SCORE_MEMBER_HOURS = [1, 2];
const SCORE_OWNER_HOURS = [1, 2, 3, 4];
const SCORE_OWNER_DAYS_AHEAD = 60;
const SCORE_MEMBER_DAILY_HOURS = 2;
const SCORE_TAKEN = 'That court is already claimed for part of that time. Pick another court or time.';

function scorekeeperActions_() {
	return {
		checkScoreUmpire: (request, { user, config }) => ({
			member: isClubMember_(user),
			owner: isScoreOwner_(user, config),
			groupEmail: CLUB_MEMBERS_GROUP,
		}),
		claimCourt: claimCourt_,
		releaseCourt: releaseCourt_,
		changeCourtClaim: changeCourtClaim_,
	};
}

function isScoreOwner_(user, config) {
	return Boolean(verifiedEmail_(user)) && verifiedEmail_(user) === config.ownerEmail;
}

// The UTC instant of a whole hour on a Toronto date (hours 7 to 22 never fall in a daylight saving change).
function torontoHour_(date, hour) {
	const [year, month, day] = date.split('-').map(Number);
	for (const offset of [4, 5]) {
		const candidate = new Date(Date.UTC(year, month - 1, day, hour + offset));
		const shown = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, hour: 'numeric', hourCycle: 'h23' }).format(candidate);
		if (Number(shown) === hour) return candidate;
	}
	return new Date(Date.UTC(year, month - 1, day, hour + 5));
}

function shiftIsoDate_(date, days) {
	return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

// Members claim 1 or 2 hours today; the owner can claim up to 4 hours on any day in the next 60.
function scoreClaimInput_(request, { owner, now }) {
	const today = today_(now);
	const date = owner && typeof request.date === 'string' ? request.date : today;
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || date > shiftIsoDate_(today, SCORE_OWNER_DAYS_AHEAD)) {
		throw new UserError('Pick a valid date.');
	}
	const court = Number(request.court);
	if (!Number.isInteger(court) || court < 1 || court > SCORE_COURTS) throw new UserError('Pick a court from 1 to 5.');
	const startHour = Number(request.startHour);
	if (!Number.isInteger(startHour) || startHour < SCORE_FIRST_HOUR || startHour > SCORE_LAST_HOUR) {
		throw new UserError('Pick a start time from 7am to 10pm.');
	}
	const hours = Number(request.hours);
	if (!(owner ? SCORE_OWNER_HOURS : SCORE_MEMBER_HOURS).includes(hours)) {
		throw new UserError(owner ? 'Pick 1 to 4 hours.' : 'Pick 1 or 2 hours.');
	}
	if (startHour + hours > 24) throw new UserError('The match must end by midnight.');
	const startsAt = torontoHour_(date, startHour);
	const endsAt = new Date(startsAt.getTime() + hours * 3600000);
	if (endsAt <= now) throw new UserError('That time has already passed.');
	return { date, court, startHour, hours, startsAt, endsAt };
}

function scoreSlotIds_(date, court, startHour, hours) {
	return Array.from({ length: hours }, (_, index) => `${date}_${court}_${String(startHour + index).padStart(2, '0')}`);
}

function firestoreFields_(values) {
	const fields = {};
	for (const [name, value] of Object.entries(values)) {
		if (value === null) fields[name] = { nullValue: null };
		else if (value instanceof Date) fields[name] = { timestampValue: value.toISOString() };
		else if (typeof value === 'boolean') fields[name] = { booleanValue: value };
		else if (Number.isInteger(value)) fields[name] = { integerValue: String(value) };
		else fields[name] = { stringValue: String(value) };
	}
	return fields;
}

function scoreMatchFromDocument_(document) {
	const fields = document.fields || {};
	const text = (name) => fields[name]?.stringValue ?? '';
	const number = (name) => Number(fields[name]?.integerValue ?? 0);
	return {
		id: document.name.split('/').pop(),
		updateTime: document.updateTime,
		date: text('date'),
		court: number('court'),
		startHour: number('startHour'),
		hours: number('hours'),
		umpireEmail: text('umpireEmail'),
		pointCount: number('pointCount'),
	};
}

function claimCourt_(request, { user, config }) {
	const email = verifiedEmail_(user);
	if (!email) throw new UserError('Verify your email before claiming a court.');
	const owner = isScoreOwner_(user, config);
	if (!owner && !isClubMember_(user)) throw new UserError('Only club members can umpire a match.');
	const claim = scoreClaimInput_(request, { owner, now: new Date() });
	const api = scoreApi_(config.projectId);
	const id = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
	const now = new Date();
	const match = {
		date: claim.date,
		court: claim.court,
		startHour: claim.startHour,
		hours: claim.hours,
		startsAt: claim.startsAt,
		endsAt: claim.endsAt,
		umpireEmail: email,
		umpireName: String(user.displayName || email.split('@')[0]).slice(0, 40),
		sideA: '',
		sideB: '',
		format: 'bo3',
		noAd: false,
		balls: 'none',
		firstServer: 'A',
		status: 'scheduled',
		points: '',
		pointCount: 0,
		startedAt: null,
		lastPointAt: null,
		finishedAt: null,
		createdBy: email,
		createdAt: now,
		updatedAt: now,
	};
	const writes = [
		...scoreSlotIds_(claim.date, claim.court, claim.startHour, claim.hours)
			.map((slot) => api.create(`scoreSlots/${slot}`, { matchId: id, date: claim.date, court: claim.court })),
		api.create(`scoreMatches/${id}`, match),
	];
	// Only this backend sets a match's umpire, date and hours, so holding the script lock from the
	// daily-hours check to the commit stops two claims at once from going over the cap.
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		if (!owner && api.claimedHours(claim.date, email) + claim.hours > SCORE_MEMBER_DAILY_HOURS) {
			throw new UserError(`Members can umpire up to ${SCORE_MEMBER_DAILY_HOURS} hours a day. Give back a claim you don't need first.`);
		}
		if (!api.commit(writes)) throw new UserError(SCORE_TAKEN);
	} finally {
		lock.releaseLock();
	}
	return { matchId: id };
}

// The umpire can give back a claim before the first point; the owner can delete any claim and its points.
function releaseCourt_(request, { user, config }) {
	const api = scoreApi_(config.projectId);
	const match = api.getMatch(request.matchId);
	const owner = isScoreOwner_(user, config);
	const umpire = verifiedEmail_(user) === match.umpireEmail;
	if (!owner && !umpire) throw new UserError('Only the umpire or the club owner can release this court.');
	if (!owner && match.pointCount > 0) throw new UserError('This match has started; ask the club owner to delete it.');
	if (owner) {
		const points = api.listIds(`scoreMatches/${match.id}/points`);
		for (let start = 0; start < points.length; start += 400) {
			api.commit(points.slice(start, start + 400).map((point) => api.remove(`scoreMatches/${match.id}/points/${point}`)));
		}
	}
	const writes = [
		...scoreSlotIds_(match.date, match.court, match.startHour, match.hours).map((slot) => api.remove(`scoreSlots/${slot}`)),
		api.remove(`scoreMatches/${match.id}`, match.updateTime),
	];
	if (!api.commit(writes)) throw new UserError('The match changed; reload and try again.');
	return { released: true };
}

// The owner fixes the umpire's email or changes the claimed hours (up to 4).
function changeCourtClaim_(request, { user, config }) {
	if (!isScoreOwner_(user, config)) throw new UserError('Only the club owner can change a claim.');
	const api = scoreApi_(config.projectId);
	const match = api.getMatch(request.matchId);
	const changes = { updatedAt: new Date() };
	const email = typeof request.umpireEmail === 'string' ? request.umpireEmail.trim().toLowerCase() : '';
	if (email && email !== match.umpireEmail) {
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) throw new UserError('Enter a valid email.');
		changes.umpireEmail = email;
		changes.umpireName = email.split('@')[0].slice(0, 40);
	}
	const writes = [];
	const hours = request.hours == null ? match.hours : Number(request.hours);
	if (hours !== match.hours) {
		if (!SCORE_OWNER_HOURS.includes(hours)) throw new UserError('Pick 1 to 4 hours.');
		if (match.startHour + hours > 24) throw new UserError('The match must end by midnight.');
		const before = scoreSlotIds_(match.date, match.court, match.startHour, match.hours);
		const after = scoreSlotIds_(match.date, match.court, match.startHour, hours);
		for (const slot of after.filter((id) => !before.includes(id))) {
			writes.push(api.create(`scoreSlots/${slot}`, { matchId: match.id, date: match.date, court: match.court }));
		}
		for (const slot of before.filter((id) => !after.includes(id))) writes.push(api.remove(`scoreSlots/${slot}`));
		changes.hours = hours;
		changes.endsAt = new Date(torontoHour_(match.date, match.startHour).getTime() + hours * 3600000);
	}
	writes.push(api.update(`scoreMatches/${match.id}`, changes, match.updateTime));
	if (!api.commit(writes)) throw new UserError('Those hours are already claimed on that court, or the match changed. Reload and try again.');
	return { changed: true };
}

function scoreApi_(projectId) {
	const database = `projects/${projectId}/databases/(default)`;
	const base = `https://firestore.googleapis.com/v1/${database}/documents`;
	const headers = { Authorization: `Bearer ${ScriptApp.getOAuthToken()}`, 'x-goog-user-project': projectId };
	const fetch = (url, options = {}) => UrlFetchApp.fetch(url, { headers, muteHttpExceptions: true, ...options });
	const name = (path) => `${database}/documents/${path}`;
	return {
		getMatch(matchId) {
			if (typeof matchId !== 'string' || !/^[A-Za-z0-9]{1,40}$/.test(matchId)) throw new UserError('Match not found.');
			const response = fetch(`${base}/scoreMatches/${matchId}`);
			if (response.getResponseCode() === 404) throw new UserError('Match not found.');
			if (response.getResponseCode() >= 300) throw new Error(`${response.getResponseCode()} ${response.getContentText().slice(0, 300)}`);
			return scoreMatchFromDocument_(JSON.parse(response.getContentText()));
		},
		listIds(collection) {
			const ids = [];
			let pageToken = '';
			do {
				const response = fetch(`${base}/${collection}?pageSize=300&mask.fieldPaths=n${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
				if (response.getResponseCode() >= 300) throw new Error(`${response.getResponseCode()} ${response.getContentText().slice(0, 300)}`);
				const page = JSON.parse(response.getContentText() || '{}');
				ids.push(...(page.documents || []).map((document) => document.name.split('/').pop()));
				pageToken = page.nextPageToken || '';
			} while (pageToken);
			return ids;
		},
		// Hours already claimed by this umpire on this day.
		claimedHours(date, email) {
			const equal = (field, value) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } });
			const response = fetch(`${base}:runQuery`, {
				method: 'post',
				contentType: 'application/json',
				payload: JSON.stringify({ structuredQuery: {
					from: [{ collectionId: 'scoreMatches' }],
					where: { compositeFilter: { op: 'AND', filters: [equal('date', date), equal('umpireEmail', email)] } },
					select: { fields: [{ fieldPath: 'hours' }] },
				} }),
			});
			if (response.getResponseCode() >= 300) throw new Error(`${response.getResponseCode()} ${response.getContentText().slice(0, 300)}`);
			return JSON.parse(response.getContentText() || '[]')
				.reduce((total, result) => total + Number(result.document?.fields?.hours?.integerValue || 0), 0);
		},
		create: (path, values) => ({ update: { name: name(path), fields: firestoreFields_(values) }, currentDocument: { exists: false } }),
		update: (path, values, updateTime) => ({
			update: { name: name(path), fields: firestoreFields_(values) },
			updateMask: { fieldPaths: Object.keys(values) },
			currentDocument: { updateTime },
		}),
		remove: (path, updateTime) => ({ delete: name(path), ...(updateTime ? { currentDocument: { updateTime } } : {}) }),
		// False when a precondition failed: a claimed hour already exists, or the match changed since it was read.
		commit(writes) {
			if (!writes.length) return true;
			const response = fetch(`${base}:commit`, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ writes }) });
			const code = response.getResponseCode();
			if (code < 300) return true;
			const text = response.getContentText();
			if (code === 409 || /ALREADY_EXISTS|FAILED_PRECONDITION/.test(text)) return false;
			throw new Error(`${code} ${text.slice(0, 300)}`);
		},
	};
}
