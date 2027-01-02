// Every email the backend sends goes through sendEmail_ (Shared.gs), which adds this club-branded
// HTML version of the plain-text body. The plain text stays as the fallback for text-only mail apps.
const EMAIL_SENDER_NAME = 'City View Tennis Club';
const EMAIL_LOGO_URL = 'https://go.cityviewtennis.ca/logo-96.png';
const EMAIL_GREEN = '#0b5d14';

function escapeHtml_(value) {
	return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

// Links URLs and email addresses in already-escaped text; trailing punctuation stays outside the link.
function linkify_(html) {
	return html
		.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}" style="color:${EMAIL_GREEN};">${url}</a>`)
		.replace(/(^|[\s(])([^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,})/gi, (match, before, email) => `${before}<a href="mailto:${email}" style="color:${EMAIL_GREEN};">${email}</a>`);
}

// "Label: value" lines (short labels only) become a bold label, so record details read like a card.
function emailLine_(line) {
	const field = /^([A-Z][A-Za-z -]{0,24}): (.+)$/.exec(line);
	if (!field) return linkify_(escapeHtml_(line));
	return `<strong style="color:#1f2a1f;">${escapeHtml_(field[1])}:</strong> ${linkify_(escapeHtml_(field[2]))}`;
}

// card: optional ready-made HTML (such as a scoreboard) shown under the heading.
function emailHtml_(subject, text, card = '') {
	const paragraphs = String(text ?? '').trim().split(/\n\s*\n/).map((block) => (
		`<p style="margin:0 0 16px;">${block.split('\n').map(emailLine_).join('<br>')}</p>`
	));
	return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f1f4f1;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f4f1;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#333333;">
<tr><td style="padding:20px 24px 12px;">
<a href="${APP_URL}/"><img src="${EMAIL_LOGO_URL}" width="64" height="64" alt="${EMAIL_SENDER_NAME}" style="display:block;border:0;"></a>
</td></tr>
<tr><td style="height:4px;background:${EMAIL_GREEN};font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td style="padding:20px 24px 4px;">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:${EMAIL_GREEN};">${escapeHtml_(subject)}</h1>
${card}${paragraphs.join('\n')}
</td></tr>
<tr><td style="padding:16px 24px 20px;border-top:1px solid #e3e8e3;font-size:12px;color:#6b756b;">
${EMAIL_SENDER_NAME} &middot; <a href="${APP_URL}/" style="color:#6b756b;">Club Hub</a> &middot; <a href="mailto:info@cityviewtennis.ca" style="color:#6b756b;">info@cityviewtennis.ca</a>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

// Run from the editor to see the template in a real mail app; sends one sample email to the owner.
function testEmailTemplate() {
	const config = loadConfig_(PropertiesService.getScriptProperties());
	const sent = sendEmail_({
		to: config.ownerEmail,
		subject: 'Issue ISS-2027-00012 has been assigned to you',
		body: [
			'This issue has been assigned to you. When it is fixed, sign in to the Issue Tracker and mark it resolved.',
			'',
			'Issue: ISS-2027-00012',
			'Reported on: 2027-01-03 09:15',
			'Description: The net on court 3 is sagging.',
			'',
			`Open the Issue Tracker: ${APP_URL}/issues/`,
		].join('\n'),
	});
	console.log(sent ? `Sent a sample email to ${config.ownerEmail}.` : 'Could not send the sample email.');
}

// Members-only features (Photo Contest uploads, umpiring) check the members group. Someone who isn't in it
// can ask the club to add them; the request goes to the club's admin inbox with replies going to them.
const MEMBERSHIP_REQUEST_APPS = { 'photo-contest': 'Photo Contest', scorekeeper: 'Scorekeeper', matchmaker: 'Matchmaker', 'grand-slam': 'Grand Slam Guess' };
const MEMBERSHIP_REQUEST_SECONDS = 21600;

function membershipActions_() {
	return { requestClubMembership: (request, { user, config }) => requestClubMembership_(request, user, config) };
}

function requestClubMembership_(request, user, config) {
	const email = verifiedEmail_(user);
	if (!email) throw new UserError('Verify your email before sending a request.');
	const app = MEMBERSHIP_REQUEST_APPS[request.app];
	if (!app) throw new UserError('Unknown app.');
	const orderNumber = optionalText_(request.orderNumber ?? '', 'Order number', 9);
	if (!/^[A-Za-z0-9#-]*$/.test(orderNumber)) throw new UserError('Order number can have only letters, digits, # and -.');
	const primaryAccount = optionalText_(request.primaryAccount ?? '', 'Primary account', 120);
	const alias = optionalText_(request.alias ?? '', 'Also known as', 80);

	let member = false;
	try {
		member = isClubMember_(user);
	} catch (error) {
		console.error('Membership request: could not check the members group.', error?.stack || String(error));
	}
	if (member) return { member: true, sent: false };

	const key = `member-request:${emailKey_(email)}`;
	if (readCache_(key)) throw new UserError('You already sent a request recently. The club will reply by email.');
	const name = String(user.displayName ?? '').trim();
	const sent = sendEmail_({
		to: config.membershipEmail,
		cc: email,
		replyTo: email,
		subject: `Mailing list request: ${name || email}`,
		body: [
			`${name || email} asked to be added to the City View Members mailing list from the ${app}.`,
			'',
			`Sign-in email: ${email}`,
			...(name ? [`Display name: ${name}`] : []),
			`Order number: ${orderNumber || 'not given'}`,
			`Primary account: ${primaryAccount || 'not given'}`,
			`Also known as: ${alias || 'not given'}`,
			'',
			`Club admins: add the sign-in email at https://groups.google.com/g/cityviewmembers/members, then reply to this email to let them know. It can take up to 10 minutes before the ${app} sees the change.`,
		].join('\n'),
	});
	if (!sent) throw new Error('Could not send the membership request email.');
	writeCache_(key, 'sent', MEMBERSHIP_REQUEST_SECONDS);
	return { member: false, sent: true };
}
