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
