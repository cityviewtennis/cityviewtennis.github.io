import assert from 'node:assert/strict';
import test from 'node:test';
import { isLate, lateDependencies, linkLabel, parseLinks } from './board-items.js';

test('flags items planned to start before something they depend on is due', () => {
	const design = { number: 'BP-2027-00001-01', status: 'IN_PROGRESS', dueDate: '2027-04-10', dependsOn: [] };
	const build = { number: 'BP-2027-00001-02', startDate: '2027-04-10', dependsOn: ['BP-2027-00001-01', 'BP-2027-00009-00'] };
	assert.deepEqual(lateDependencies(build, [design, build]).map((item) => item.number), ['BP-2027-00001-01']);
	assert.equal(isLate({ ...build, startDate: '2027-04-11' }, design), false);
	assert.equal(isLate(build, { ...design, status: 'CANCELLED' }), false);
});

test('names Google links and splits pasted links', () => {
	assert.equal(linkLabel('https://docs.google.com/document/d/abc/edit'), 'Google Doc');
	assert.equal(linkLabel('https://docs.google.com/spreadsheets/d/abc'), 'Google Sheet');
	assert.equal(linkLabel('https://drive.google.com/file/d/abc/view'), 'Google Drive');
	assert.equal(linkLabel('https://www.example.com/x'), 'example.com');
	assert.deepEqual(parseLinks(' https://a.ca/1\n\nhttps://b.ca/2 '), ['https://a.ca/1', 'https://b.ca/2']);
});
