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
		queueMatchResult: queueMatchResult_,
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

// Firestore REST values. Dates are recognised by type tag, so Dates made in other contexts (tests) work too.
function firestoreValueOf_(value) {
	if (value === null || value === undefined) return { nullValue: null };
	if (Object.prototype.toString.call(value) === '[object Date]') return { timestampValue: value.toISOString() };
	if (typeof value === 'boolean') return { booleanValue: value };
	if (Number.isInteger(value)) return { integerValue: String(value) };
	if (typeof value === 'number') return { doubleValue: value };
	if (Array.isArray(value)) return { arrayValue: { values: value.map(firestoreValueOf_) } };
	if (typeof value === 'object') return { mapValue: { fields: firestoreFields_(value) } };
	return { stringValue: String(value) };
}

function firestoreFields_(values) {
	const fields = {};
	for (const [name, value] of Object.entries(values)) fields[name] = firestoreValueOf_(value);
	return fields;
}

function firestoreValue_(value) {
	if (!value) return null;
	if ('stringValue' in value) return value.stringValue;
	if ('integerValue' in value) return Number(value.integerValue);
	if ('doubleValue' in value) return Number(value.doubleValue);
	if ('booleanValue' in value) return value.booleanValue;
	if ('timestampValue' in value) return new Date(value.timestampValue);
	if ('arrayValue' in value) return (value.arrayValue.values || []).map(firestoreValue_);
	if ('mapValue' in value) return firestoreData_(value.mapValue.fields);
	return null;
}

function firestoreData_(fields = {}) {
	return Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, firestoreValue_(value)]));
}

function scoreMatchFromDocument_(document) {
	const fields = document.fields || {};
	const text = (name) => (typeof firestoreValue_(fields[name]) === 'string' ? firestoreValue_(fields[name]) : '');
	const number = (name) => Number(fields[name]?.integerValue ?? 0);
	const list = (name) => (Array.isArray(firestoreValue_(fields[name])) ? firestoreValue_(fields[name]) : []);
	return {
		id: document.name.split('/').pop(),
		updateTime: document.updateTime,
		date: text('date'),
		court: number('court'),
		startHour: number('startHour'),
		hours: number('hours'),
		umpireEmail: text('umpireEmail'),
		umpireName: text('umpireName'),
		pointCount: number('pointCount'),
		sideA: text('sideA'),
		sideB: text('sideB'),
		format: text('format') || 'bo3',
		noAd: fields.noAd?.booleanValue === true,
		balls: text('balls') || 'none',
		firstServer: text('firstServer') || 'A',
		status: text('status'),
		points: text('points'),
		private: fields.private?.booleanValue === true,
		emailTo: list('emailTo'),
		resultEmail: text('resultEmail'),
		startedAt: firestoreValue_(fields.startedAt),
		finishedAt: firestoreValue_(fields.finishedAt),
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
		private: false,
		emailTo: [],
		resultEmail: null,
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
	if (!owner && !umpire) throw new UserError('Only the umpire or the club can release this court.');
	if (!owner && match.pointCount > 0) throw new UserError('This match has started; ask the club to delete it.');
	if (owner) {
		const points = api.listIds(`scoreMatches/${match.id}/points`);
		for (let start = 0; start < points.length; start += 400) {
			api.commit(points.slice(start, start + 400).map((point) => api.remove(`scoreMatches/${match.id}/points/${point}`)));
		}
	}
	const writes = [
		...scoreSlotIds_(match.date, match.court, match.startHour, match.hours).map((slot) => api.remove(`scoreSlots/${slot}`)),
		api.remove(`scoreMatches/${match.id}/people/contacts`),
		api.remove(`scoreMatches/${match.id}`, match.updateTime),
	];
	if (!api.commit(writes)) throw new UserError('The match changed; reload and try again.');
	return { released: true };
}

// The owner fixes the umpire's email or changes the claimed hours (up to 4).
function changeCourtClaim_(request, { user, config }) {
	if (!isScoreOwner_(user, config)) throw new UserError('Only the club can change a claim.');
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

// Result emails. When a match ends, the umpire's page asks for the result to be emailed to whoever the
// umpire picked (emailTo: 'umpire', 'A', 'B'). It goes out about 10 minutes later, from sendScoreResults,
// so a mis-tapped last point can still be undone; if the match is live again by then, nothing is sent.
const SCORE_RESULT_DELAY_MS = 10 * 60000;

function queueMatchResult_(request, { user, config }) {
	const api = scoreApi_(config.projectId);
	const match = api.getMatch(request.matchId);
	const email = verifiedEmail_(user);
	if (!email || (email !== match.umpireEmail && !isScoreOwner_(user, config))) throw new UserError('Only the umpire can email the result.');
	// Live again (the umpire undid the winning point) or nobody picked: nothing to send. Each result goes out once.
	if (match.status !== 'finished' || !match.emailTo.length || match.resultEmail === 'sent') return { queued: false };
	if (match.resultEmail !== 'queued') api.commit([api.update(`scoreMatches/${match.id}`, { resultEmail: 'queued' })]);
	return { queued: true };
}

// Runs every 5 minutes (installScoreResultTrigger). Marking a match sent before sending, with the
// match's update time as a precondition, means a match changed in the meantime waits for the next run.
function sendScoreResults() {
	const config = loadConfig_(PropertiesService.getScriptProperties());
	const api = scoreApi_(config.projectId);
	const now = new Date();
	for (const match of api.queuedResults()) {
		try {
			sendScoreResult_(api, match, now);
		} catch (error) {
			console.error(`Result email for match ${match.id} failed.`, error?.stack || String(error));
		}
	}
}

function sendScoreResult_(api, match, now) {
	const path = `scoreMatches/${match.id}`;
	if (match.status !== 'finished') {
		api.commit([api.update(path, { resultEmail: null }, match.updateTime)]);
		return 0;
	}
	if (!match.finishedAt || now.getTime() - match.finishedAt.getTime() < SCORE_RESULT_DELAY_MS) return 0;
	// Everything that can fail comes before marking it sent, so a failed run is retried by the next one.
	const recipients = scoreResultRecipients_(match, api.getContacts(match.id));
	const message = scoreResultEmail_(match);
	if (!api.commit([api.update(path, { resultEmail: 'sent', resultEmailedAt: now }, match.updateTime)])) return 0;
	let sent = 0;
	// One email each, so players don't see each other's addresses.
	for (const to of recipients) {
		if (sendEmail_({ to, ...message })) sent += 1;
	}
	return sent;
}

// The umpire may also be one of the players; everyone gets one email.
function scoreResultRecipients_(match, contacts) {
	const picked = [
		...(match.emailTo.includes('umpire') ? [match.umpireEmail] : []),
		...(match.emailTo.includes('A') ? contacts.emailsA : []),
		...(match.emailTo.includes('B') ? contacts.emailsB : []),
	];
	const seen = new Set();
	return picked.filter((email) => {
		const key = emailKey_(email);
		if (!key || seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function scoreHourLabel_(hour) {
	const h = hour % 24;
	return `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
}

function scoreResultEmail_(match) {
	const rules = ScoreRules_;
	const score = rules.scoreMatch({ format: match.format, noAd: match.noAd, firstServer: match.firstServer, balls: match.balls }, match.points);
	const names = { A: match.sideA || 'Player 1', B: match.sideB || 'Player 2' };
	const line = rules.scoreLine(score);
	const headline = score.winner
		? `${names[score.winner]} def. ${names[score.winner === 'A' ? 'B' : 'A']}`
		: `${names.A} vs ${names.B}, ended early`;
	const when = `${scoreHourLabel_(match.startHour)} – ${scoreHourLabel_(match.startHour + match.hours)}`;
	const day = Utilities.formatDate(torontoHour_(match.date, 12), TIME_ZONE, 'EEEE, MMMM d, yyyy');
	const format = `${rules.FORMATS[match.format]?.label ?? ''}${match.noAd ? ' · No-ad' : ''}`;
	const minutes = match.startedAt && match.finishedAt ? Math.round((match.finishedAt - match.startedAt) / 60000) : 0;
	const duration = minutes > 0 ? `${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ''}${minutes % 60} min` : '';
	const link = `${APP_URL}/scorekeeper/?match=${match.id}`;
	const subject = `Match result: ${headline}${line ? ` ${line}` : ''}`;
	const body = [
		`${headline}${line ? `: ${line}` : ''}`,
		'',
		`Court: ${match.court}`,
		`Date: ${day}`,
		`Time: ${when}`,
		`Format: ${format}`,
		`Umpire: ${match.umpireName || match.umpireEmail}`,
		...(duration ? [`Match time: ${duration}`] : []),
		'',
		`See the match in the Scorekeeper: ${link}`,
		'',
		'You received this because the umpire chose to email the result.',
	].join('\n');
	const card = scoreResultCard_(match, score, names, `${day.replace(/, \d{4}$/, '')} · ${when}`, format);
	return { subject, body, htmlBody: emailHtml_(subject, body, card) };
}

// The Scorekeeper board as an email-safe table: dark card, winner in green, won sets bright.
function scoreResultCard_(match, score, names, when, format) {
	const columns = ScoreRules_.setColumns(score);
	const cell = (column, side) => {
		const k = side === 'A' ? 'a' : 'b';
		const won = column.winner === side;
		const tiebreak = column.tiebreak != null && !won ? `<sup style="font-size:10px;">${column.tiebreak}</sup>` : '';
		return `<td align="center" style="width:34px;padding:2px 0;font-size:24px;font-weight:${won ? 700 : 500};color:${won ? '#ffffff' : '#8e8e93'};">${column[k]}${tiebreak}</td>`;
	};
	const row = (side) => {
		const winner = score.winner === side;
		return `<tr><td style="padding:4px 8px 4px 0;font-size:22px;font-weight:600;color:${winner ? '#30d158' : '#ffffff'};">${escapeHtml_(names[side])}${winner ? ' ✓' : ''}</td>${columns.map((column) => cell(column, side)).join('')}</tr>`;
	};
	const status = score.winner ? 'Final' : 'Ended';
	const footer = score.winner
		? `<span style="display:inline-block;padding:4px 10px;border-radius:8px;background:#ffd60a;color:#000000;font-weight:700;font-size:13px;">${escapeHtml_(names[score.winner])} wins</span>`
		: '';
	return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#1c1c1e;border-radius:16px;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="padding:16px 18px 2px;font-size:13px;color:#aeaeb2;"><strong style="color:#ffffff;">Court ${match.court}</strong> &middot; ${escapeHtml_(when)} &middot; <span style="padding:2px 8px;border-radius:6px;background:${score.winner ? '#30d158' : '#48484a'};color:${score.winner ? '#000000' : '#ffffff'};font-weight:700;">${status}</span></td></tr>
<tr><td style="padding:2px 18px 8px;font-size:12px;color:#8e8e93;">${escapeHtml_(format)} &middot; Umpire ${escapeHtml_(match.umpireName || match.umpireEmail)}</td></tr>
<tr><td style="padding:4px 18px ${footer ? 8 : 16}px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${row('A')}${row('B')}</table></td></tr>
${footer ? `<tr><td style="padding:0 18px 16px;">${footer}</td></tr>` : ''}
</table>`;
}

// Run once from the Apps Script editor: sends queued result emails every 5 minutes, and marks matches
// saved before the private switch existed as public, so they keep showing in the day's list.
function installScoreResultTrigger() {
	for (const trigger of ScriptApp.getProjectTriggers()) {
		if (trigger.getHandlerFunction() === 'sendScoreResults') ScriptApp.deleteTrigger(trigger);
	}
	ScriptApp.newTrigger('sendScoreResults').timeBased().everyMinutes(5).create();
	const api = scoreApi_(loadConfig_(PropertiesService.getScriptProperties()).projectId);
	const ids = api.idsWithoutPrivate();
	for (let start = 0; start < ids.length; start += 400) {
		api.commit(ids.slice(start, start + 400).map((id) => api.update(`scoreMatches/${id}`, { private: false })));
	}
	console.log(`Result emails are checked every 5 minutes. Marked ${ids.length} older matches as public.`);
}

function scoreApi_(projectId) {
	const database = `projects/${projectId}/databases/(default)`;
	const base = `https://firestore.googleapis.com/v1/${database}/documents`;
	const headers = { Authorization: `Bearer ${ScriptApp.getOAuthToken()}`, 'x-goog-user-project': projectId };
	const fetch = (url, options = {}) => UrlFetchApp.fetch(url, { headers, muteHttpExceptions: true, ...options });
	const name = (path) => `${database}/documents/${path}`;
	const check = (response) => {
		if (response.getResponseCode() >= 300) throw new Error(`${response.getResponseCode()} ${response.getContentText().slice(0, 300)}`);
		return response;
	};
	const equal = (field, value) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } });
	const runQuery = (structuredQuery) => JSON.parse(check(fetch(`${base}:runQuery`, {
		method: 'post',
		contentType: 'application/json',
		payload: JSON.stringify({ structuredQuery }),
	})).getContentText() || '[]').filter((result) => result.document);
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
			return runQuery({
				from: [{ collectionId: 'scoreMatches' }],
				where: { compositeFilter: { op: 'AND', filters: [equal('date', date), equal('umpireEmail', email)] } },
				select: { fields: [{ fieldPath: 'hours' }] },
			}).reduce((total, result) => total + Number(result.document.fields?.hours?.integerValue || 0), 0);
		},
		// Matches whose result email is waiting to go out.
		queuedResults() {
			return runQuery({ from: [{ collectionId: 'scoreMatches' }], where: equal('resultEmail', 'queued') })
				.map((result) => scoreMatchFromDocument_(result.document));
		},
		// The players' emails, which only the umpire, the players and the club can read.
		getContacts(matchId) {
			const response = fetch(`${base}/scoreMatches/${matchId}/people/contacts`);
			if (response.getResponseCode() === 404) return { emailsA: [], emailsB: [] };
			const fields = JSON.parse(check(response).getContentText()).fields || {};
			const list = (field) => (firestoreValue_(fields[field]) || []).filter((email) => typeof email === 'string');
			return { emailsA: list('emailsA'), emailsB: list('emailsB') };
		},
		// Matches saved before the private switch existed, so they can be marked public.
		idsWithoutPrivate() {
			const ids = [];
			let pageToken = '';
			do {
				const page = JSON.parse(check(fetch(`${base}/scoreMatches?pageSize=300&mask.fieldPaths=private${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`)).getContentText() || '{}');
				for (const document of page.documents || []) {
					if (!document.fields?.private) ids.push(document.name.split('/').pop());
				}
				pageToken = page.nextPageToken || '';
			} while (pageToken);
			return ids;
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
