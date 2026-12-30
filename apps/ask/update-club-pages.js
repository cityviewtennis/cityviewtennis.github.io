// Saves the club website pages the "Ask the club" assistant answers from, as plain text.
// Run with `npm run update-pages`; the deploy workflow runs it before each build and keeps
// the committed copy if the site can't be reached.
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const SITE = 'https://cityviewtennis.ca';
// membership is password-protected on the website, so it can't be read here; what-to-do lists the fees.
const SLUGS = ['faq', 'bookings', 'reservation-policies', 'what-to-do', 'code-of-conduct', 'contact-us'];
const OUTPUT = new URL('./src/club-pages.json', import.meta.url);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

function decode(text) {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
		if (code[0] === '#') {
			const value = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
			return Number.isFinite(value) ? String.fromCodePoint(value) : match;
		}
		return ENTITIES[code.toLowerCase()] ?? match;
	});
}

// Keeps headings, list items, paragraphs and link targets; drops everything else.
export function htmlToText(html) {
	return decode(html
		.replace(/<(script|style|svg|noscript)[\s\S]*?<\/\1>/gi, '')
		.replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (match, href, text) => {
			const label = text.replace(/<[^>]+>/g, '').trim();
			return href.startsWith('http') && label && !label.includes(href) ? `${label} (${href})` : label;
		})
		.replace(/<h([1-6])\b[^>]*>/gi, (match, level) => `\n\n${'#'.repeat(Number(level))} `)
		.replace(/<li\b[^>]*>/gi, '\n- ')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(p|div|h[1-6]|ul|ol|summary|details|section|tr)>/gi, '\n')
		.replace(/<[^>]+>/g, ''))
		.replace(/[ \t\u00a0]+/g, ' ')
		.replace(/\u200b/g, '')
		.replace(/ *\n */g, '\n')
		.replace(/\n{2,}(?=- )/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

async function fetchPage(slug) {
	const response = await fetch(`${SITE}/wp-json/wp/v2/pages?slug=${slug}&_fields=title,link,modified,content`);
	if (!response.ok) throw new Error(`${slug}: HTTP ${response.status}`);
	const [page] = await response.json();
	if (!page) throw new Error(`${slug}: page not found`);
	return {
		title: decode(page.title.rendered),
		url: page.link,
		modified: page.modified,
		text: htmlToText(page.content.rendered),
	};
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const pages = await Promise.all(SLUGS.map(fetchPage));
	await writeFile(OUTPUT, `${JSON.stringify(pages, null, '\t')}\n`);
	console.log(pages.map((page) => `${page.title}: ${page.text.length} characters`).join('\n'));
}
