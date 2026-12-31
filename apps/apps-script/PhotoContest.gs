// Photo Contest: uploads are for members of the club's Google Group, whatever their subscription setting.
const PHOTO_MEMBERS_GROUP = 'cityviewmembers@googlegroups.com';
const PHOTO_MEMBER_CACHE_SECONDS = 21600;
const PHOTO_NON_MEMBER_CACHE_SECONDS = 600;

function photoContestActions_() {
	return {
		// The page calls this after it loads to decide whether to show the upload button; uploads don't repeat it.
		checkPhotoMember: (request, { user }) => ({ member: isPhotoMember_(user), groupEmail: PHOTO_MEMBERS_GROUP }),
	};
}

// Groups reads are rate-limited, so each answer is cached; a member who just joined waits up to 10 minutes.
function isPhotoMember_(user) {
	const email = verifiedEmail_(user);
	if (!email) return false;
	const key = `photo-member:${emailKey_(email)}`;
	const cached = readCache_(key);
	if (cached) return cached === 'yes';
	let member;
	try {
		member = GroupsApp.getGroupByEmail(PHOTO_MEMBERS_GROUP).hasUser(email);
	} catch (error) {
		// Addresses without a Google account throw instead of returning false.
		if (!/invalid email/i.test(error?.message || '')) throw error;
		member = false;
	}
	writeCache_(key, member ? 'yes' : 'no', member ? PHOTO_MEMBER_CACHE_SECONDS : PHOTO_NON_MEMBER_CACHE_SECONDS);
	return member;
}

// Run from the editor once to grant the Groups permission and check the script can read the group.
function testMembersGroup() {
	const group = GroupsApp.getGroupByEmail(PHOTO_MEMBERS_GROUP);
	const owner = Session.getEffectiveUser().getEmail();
	console.log(`Opened ${group.getEmail()}; the script owner's role is ${group.getRole(owner)}.`);
	console.log(`${owner} is a member: ${group.hasUser(owner)}`);
}

// Retention cleanup: a daily trigger deletes photo files once the uploader's choice says they're due.
// It calls Firestore and Storage with the owner's Google access, which the security rules don't limit.
const PHOTO_KEEP_AFTER_CLOSE_DAYS = 30;
const PHOTO_KEEP_REJECTED_DAYS = 30;
// The season ends on November 30; December photos count toward the next season.
const PHOTO_SEASON_LAST_MONTH = 11;

// Matches the page: rating closes at noon Toronto time on the 6th of the next month.
function photoRatingDeadline_(month) {
	const [year, monthNumber] = month.split('-').map(Number);
	const daylight = new Date(Date.UTC(year, monthNumber, 6, 16));
	const hour = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', hour: 'numeric', hourCycle: 'h23' }).format(daylight);
	return Number(hour) === 12 ? daylight : new Date(Date.UTC(year, monthNumber, 6, 17));
}

function photoSeasonEnd_(month) {
	const [year, monthNumber] = month.split('-').map(Number);
	const seasonYear = monthNumber > PHOTO_SEASON_LAST_MONTH ? year + 1 : year;
	return new Date(Date.UTC(seasonYear, PHOTO_SEASON_LAST_MONTH, 1, 5));
}

// When the photo's files should be deleted, or null to keep them (for now).
// `winners` maps a month to the IDs of its published winners; missing means not published yet.
function photoRemovalDate_(photo, winners) {
	if (photo.removedAt) return null;
	if (photo.status === 'withdrawn') return new Date(photo.updatedAt);
	if (photo.status === 'rejected') return new Date(new Date(photo.rejectedAt || photo.updatedAt).getTime() + PHOTO_KEEP_REJECTED_DAYS * DAY_MS);
	if (!['pending', 'approved', 'hidden'].includes(photo.status) || !/^\d{4}-\d{2}$/.test(photo.month || '')) return null;
	const contestEnd = new Date(photoRatingDeadline_(photo.month).getTime() + PHOTO_KEEP_AFTER_CLOSE_DAYS * DAY_MS);
	switch (photo.retention) {
		case 'contest': return contestEnd;
		case 'season': return new Date(Math.max(contestEnd.getTime(), photoSeasonEnd_(photo.month).getTime()));
		case 'winner': {
			const published = winners[photo.month];
			if (!published) return null;
			return published.includes(photo.id) ? null : contestEnd;
		}
		default: return null;
	}
}

// Photos whose files are due for deletion, with the status they move to.
function photosDueForRemoval_(photos, winners, now) {
	return photos.flatMap((photo) => {
		const due = photoRemovalDate_(photo, winners);
		if (!due || due > now) return [];
		const status = ['withdrawn', 'rejected'].includes(photo.status) ? photo.status : 'removed';
		return [{ photo, status }];
	});
}

function cleanUpPhotos() {
	runPhotoCleanup_(false);
}

// Run from the editor to see what the next cleanup would remove, without changing anything.
function previewPhotoCleanup() {
	runPhotoCleanup_(true);
}

// Run once from the editor: cleans up every day around 3am Toronto time.
function installPhotoCleanupTrigger() {
	for (const trigger of ScriptApp.getProjectTriggers()) {
		if (trigger.getHandlerFunction() === 'cleanUpPhotos') ScriptApp.deleteTrigger(trigger);
	}
	ScriptApp.newTrigger('cleanUpPhotos').timeBased().everyDays(1).atHour(3).create();
	console.log('Photo cleanup is scheduled daily around 3am.');
}

function runPhotoCleanup_(dryRun) {
	const projectId = PropertiesService.getScriptProperties().getProperty('FIREBASE_PROJECT_ID');
	const api = photoApi_(projectId);
	const photos = api.list('photos').map(photoFromDocument_);
	const winners = {};
	for (const result of api.list('results')) {
		const fields = result.fields || {};
		winners[result.name.split('/').pop()] = (fields.winners?.arrayValue?.values || [])
			.map((winner) => winner.mapValue?.fields?.photoId?.stringValue);
	}
	const due = photosDueForRemoval_(photos, winners, new Date());
	console.log(`${photos.length} photos checked; ${due.length} due for removal.`);
	for (const { photo, status } of due) {
		console.log(`${dryRun ? 'Would remove' : 'Removing'} ${photo.id} (${photo.title}, ${photo.month}, ${photo.status}, ${photo.retention}).`);
		if (dryRun) continue;
		try {
			// Marking first means a photo changed since it was read (a new retention choice) keeps its files.
			api.markRemoved(photo, status);
			for (const name of ['original', 'display.jpg']) api.deleteFile(`photos/${photo.uid}/${photo.id}/${name}`);
		} catch (error) {
			console.error(`Could not remove ${photo.id}`, error);
		}
	}
}

function photoFromDocument_(document) {
	const fields = document.fields || {};
	const value = (name) => fields[name]?.stringValue ?? fields[name]?.timestampValue ?? null;
	return {
		id: document.name.split('/').pop(),
		updateTime: document.updateTime,
		uid: value('uid'),
		title: value('title'),
		month: value('month'),
		retention: value('retention'),
		status: value('status'),
		updatedAt: value('updatedAt') || document.updateTime,
		removedAt: value('removedAt'),
		rejectedAt: value('rejectedAt'),
		name: value('name'),
		rejectedBy: value('rejectedBy'),
		restoreVotes: (fields.restoreVotes?.arrayValue?.values || []).map((vote) => vote.stringValue),
	};
}

// Admin reminders: a daily email to the owner and photo admins while photos wait for a decision.
const PHOTO_CONTEST_URL = 'https://go.cityviewtennis.ca/photo-contest/';

// The reminder for these photos, or null when nothing waits for an admin.
function photoReviewEmail_(photos) {
	const waiting = photos.filter((photo) => !photo.removedAt);
	const pending = waiting.filter((photo) => photo.status === 'pending');
	const hidden = waiting.filter((photo) => photo.status === 'hidden');
	const votes = waiting.filter((photo) => photo.status === 'rejected' && photo.restoreVotes.length);
	const total = pending.length + hidden.length + votes.length;
	if (!total) return null;
	const line = (photo) => `- "${photo.title}" by ${photo.name} (${photo.month})`;
	const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
	return {
		subject: `Photo Contest: ${plural(total, 'photo')} waiting for an admin`,
		body: [
			...(pending.length ? [`Waiting for approval (${pending.length}):`, ...pending.map(line), ''] : []),
			...(hidden.length ? [`Hidden while under review (${hidden.length}):`, ...hidden.map(line), ''] : []),
			...(votes.length ? [
				`Rejected, with a vote to restore that needs a second admin (${votes.length}):`,
				...votes.map((photo) => `${line(photo)}: rejected by ${photo.rejectedBy}, ${photo.restoreVotes[0]} voted to restore`),
				'',
			] : []),
			`Review them under "Review photos": ${PHOTO_CONTEST_URL}`,
			'',
			'You get this as a Photo Contest admin. It comes each morning while photos are waiting.',
		].join('\n'),
	};
}

// Runs daily from the trigger installed by installPhotoReviewReminderTrigger.
function sendPhotoReviewReminder() {
	const config = loadConfig_(PropertiesService.getScriptProperties());
	const api = photoApi_(config.projectId);
	const message = photoReviewEmail_(api.list('photos').map(photoFromDocument_));
	if (!message) {
		console.log('No photos are waiting for an admin.');
		return;
	}
	const admins = api.list('photoAdmins').map((document) => decodeURIComponent(document.name.split('/').pop()));
	const to = [...new Set([config.ownerEmail, ...admins].filter(Boolean).map((email) => email.toLowerCase()))];
	if (sendEmail_({ to: to.join(','), ...message })) console.log(`Sent "${message.subject}" to ${to.join(', ')}.`);
}

// Run once from the editor: checks for waiting photos every day around 8am Toronto time.
function installPhotoReviewReminderTrigger() {
	for (const trigger of ScriptApp.getProjectTriggers()) {
		if (trigger.getHandlerFunction() === 'sendPhotoReviewReminder') ScriptApp.deleteTrigger(trigger);
	}
	ScriptApp.newTrigger('sendPhotoReviewReminder').timeBased().everyDays(1).atHour(8).create();
	console.log('The photo review reminder is scheduled daily around 8am.');
}

function photoApi_(projectId) {
	const documents = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
	const bucket = `${projectId}.firebasestorage.app`;
	// Bill the Firebase project, not the script's own Cloud project, which doesn't enable these APIs.
	const headers = { Authorization: `Bearer ${ScriptApp.getOAuthToken()}`, 'x-goog-user-project': projectId };
	const call = (url, options = {}) => {
		const response = UrlFetchApp.fetch(url, { headers, muteHttpExceptions: true, ...options });
		const code = response.getResponseCode();
		if (code === 404 && options.method === 'delete') return null;
		if (code >= 300) throw new Error(`${code} ${response.getContentText().slice(0, 300)}`);
		return JSON.parse(response.getContentText() || '{}');
	};
	return {
		list(collection) {
			const items = [];
			let pageToken = '';
			do {
				const page = call(`${documents}/${collection}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
				items.push(...(page.documents || []));
				pageToken = page.nextPageToken || '';
			} while (pageToken);
			return items;
		},
		deleteFile(path) {
			call(`https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(path)}`, { method: 'delete' });
		},
		// Fails if the photo changed since it was read.
		markRemoved(photo, status) {
			const now = new Date().toISOString();
			const mask = ['status', 'removedAt', 'updatedAt'].map((field) => `updateMask.fieldPaths=${field}`).join('&');
			call(`${documents}/photos/${photo.id}?${mask}&currentDocument.updateTime=${encodeURIComponent(photo.updateTime)}`, {
				method: 'patch',
				contentType: 'application/json',
				payload: JSON.stringify({ fields: {
					status: { stringValue: status },
					removedAt: { timestampValue: now },
					updatedAt: { timestampValue: now },
				} }),
			});
		},
	};
}
