// Grand Slam Guess: members guess the singles finals of each Slam. The page writes guesses straight to
// Firestore (see firestore.rules); the backend only checks the members group and announces new rounds.
const GS_MEMBER_HOURS = 24;
const GS_SLAM_ID = /^\d{4}-(ao|rg|wim|uso)$/;

function grandSlamActions_() {
	return { joinGrandSlam: joinGrandSlam_, gsAnnounce: gsAnnounce_ };
}

// A function: Shared.gs (APP_URL) loads after this file.
function gsUrl_() {
	return `${APP_URL}/grand-slam/`;
}

// Members (and the club account) get a gsMembers document that the rules check for a day, so someone
// removed from the members group loses access within a day.
function joinGrandSlam_(request, { user, config }) {
	const email = verifiedEmail_(user);
	if (!email) throw new UserError('Verify your email before playing Grand Slam Guess.');
	const owner = isScoreOwner_(user, config);
	if (!owner && !isClubMember_(user)) return { member: false, groupEmail: CLUB_MEMBERS_GROUP };
	const api = mmApi_(config.projectId);
	api.commit([api.set(`gsMembers/${user.localId}`, { verifiedUntil: new Date(Date.now() + GS_MEMBER_HOURS * 3600000) })]);
	return { member: true, owner };
}

// After releasing a round, the club account can email the members mailing list once about it.
function gsAnnounce_(request, { user, config }) {
	if (!isScoreOwner_(user, config)) throw new UserError('Only the club account can announce a round.');
	if (typeof request.slamId !== 'string' || !GS_SLAM_ID.test(request.slamId)) throw new UserError('Slam not found.');
	const api = mmApi_(config.projectId);
	const slam = api.get(`gsSlams/${request.slamId}`);
	if (!slam || slam.status !== 'open' || !(slam.lockAt > new Date())) throw new UserError('Release the round, with a lock time still ahead, before announcing it.');
	if (slam.announcedAt) return { sent: false, already: true };
	const sent = sendEmail_({ to: CLUB_MEMBERS_GROUP, ...gsAnnouncement_(slam) });
	if (!sent) throw new Error('Could not send the Grand Slam Guess announcement.');
	api.commit([api.update(`gsSlams/${request.slamId}`, { announcedAt: new Date() })]);
	return { sent: true };
}

function gsAnnouncement_(slam) {
	const closes = Utilities.formatDate(slam.lockAt, TIME_ZONE, "EEEE, MMMM d 'at' h:mm a");
	const count = (draw) => (slam.players?.[draw] || []).length;
	const draws = [
		...(count('women') ? [`Women’s singles: the top ${count('women')}`] : []),
		...(count('men') ? [`Men’s singles: the top ${count('men')}`] : []),
	];
	return {
		subject: `Grand Slam Guess is open: ${slam.name}`,
		body: [
			`Grand Slam Guess is on for ${slam.name}! Pick both finalists, the champion and the score of each final, and see how you stack up against other members.`,
			'',
			...draws,
			`Guesses close: ${closes} (Toronto time)`,
			...(slam.prize ? [`Prize: ${slam.prize}`] : []),
			'',
			`Make your guesses: ${gsUrl_()}`,
			'',
			'Sign in with the email on the City View Members mailing list. Your guesses stay private; only the leaderboard is shared.',
		].join('\n'),
	};
}
