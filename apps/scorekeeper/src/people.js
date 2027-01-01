// Optional player emails, typed in one box per side and separated by spaces, commas, semicolons,
// colons or slashes. Up to two a side (doubles); the rules check the same.
export const MAX_EMAILS_PER_SIDE = 2;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseEmails(text) {
	const emails = [...new Set(String(text ?? '').split(/[\s,;:/]+/).map((part) => part.trim().toLowerCase()).filter(Boolean))];
	const invalid = emails.filter((email) => !EMAIL.test(email) || email.length > 120);
	const valid = emails.filter((email) => !invalid.includes(email));
	return { emails: valid, invalid, tooMany: valid.length > MAX_EMAILS_PER_SIDE };
}

// What's wrong with a side's emails, for the form, or '' when they're fine.
export function emailProblem(parsed, sideLabel) {
	if (parsed.invalid.length) return `Check ${sideLabel}’s email: ${parsed.invalid.join(', ')}`;
	if (parsed.tooMany) return `Enter at most ${MAX_EMAILS_PER_SIDE} emails for ${sideLabel}.`;
	return '';
}
