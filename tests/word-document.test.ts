import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { professionalDocxBuffer } from '../src/documents';

const profile = { fullName: 'Alex Morgan', email: 'alex@example.test' };

/** Read a generated Word part without depending on ZIP ordering or generated relationship IDs. */
async function part(docx: JSZip, name: string | RegExp): Promise<string> {
  const file = typeof name === 'string' ? docx.file(name) : docx.file(name)[0];
  assert.ok(file, 'Missing DOCX part ' + name);
  return file.async('string');
}

/** Verify the actual downloaded CV retains its facts and supports editing and page reflow in Word. */
test('Word CV uses native headings, aligned dates, independent bullets and live page fields', async () => {
  const cv = `Alex Morgan

PROFESSIONAL EXPERIENCE
Platform Engineer | Sample Systems | 2021 - 2024
Location: Bristol
- Delivered 12 releases.
- Reduced costs by £4,500.
- Supported research & development.
- Trained six colleagues.`;
  const buffer = await professionalDocxBuffer(cv, { kind: 'cv', profile });
  const docx = await JSZip.loadAsync(buffer);
  const body = await part(docx, 'word/document.xml');
  const text = (await mammoth.extractRawText({ buffer })).value;
  assert.equal(text.match(/Alex Morgan/g)?.length, 1);
  assert.match(text, /Platform Engineer/);
  assert.match(text, /Sample Systems/);
  assert.match(text, /2021\s*–\s*2024/);
  assert.match(text, /Bristol/);
  assert.match(text, /Supported research & development\./);
  for (const style of ['Title', 'Heading1', 'Heading2']) {
    assert.ok(body.includes('<w:pStyle w:val="' + style + '"'), 'Missing native style ' + style);
  }
  assert.match(body + (await part(docx, 'word/styles.xml')), /<w:tab\b[^>]*w:val="right"/);
  assert.match(body, /<w:tab\s*\/>/);
  const paragraphs = body.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || [];
  // Keep long lists free to split between bullets without binding the whole role to one page.
  const bullets = paragraphs.filter((paragraph) => paragraph.includes('<w:numPr>'));
  assert.equal(bullets.length, 4);
  assert.match(bullets[1], /£4,500/);
  assert.doesNotMatch(bullets[1], /<w:keepNext\b(?![^>]*w:val="(?:false|0|off)")/);
  const footer = await part(docx, /^word\/footer\d+\.xml$/);
  assert.match(footer, /\bPAGE\b/);
  assert.match(footer, /\bNUMPAGES\b/);
});

/** Ensure each safe contact target is clickable and legacy unsafe URLs never become Word relationships. */
test('Word contact links allow email and web destinations only', async () => {
  const buffer = await professionalDocxBuffer('SKILLS\n- Coaching', {
    kind: 'cv',
    profile: { ...profile, linkedinUrl: 'https://example.test/alex', portfolioUrl: 'javascript:alert(1)' },
  });
  const docx = await JSZip.loadAsync(buffer);
  const links = await part(docx, 'word/_rels/document.xml.rels');
  assert.match(links, /Target="mailto:alex@example\.test"/);
  assert.match(links, /Target="https:\/\/example\.test\/alex"/);
  assert.doesNotMatch(links, /javascript:/i);
  assert.match(await part(docx, 'word/document.xml'), /<w:hyperlink\b/);
});

/** Keep the addressee, date, role and supplied signature readable in the final letter. */
test('Word letter preserves application details and separate closing and signature paragraphs', async () => {
  const body = 'Dear Hiring Team,\n\nI managed six releases.\n\nKind regards,\nAlex Morgan';
  const buffer = await professionalDocxBuffer(body, {
    kind: 'cover_letter',
    profile,
    companyName: 'Sample Systems',
    jobTitle: 'Platform Engineer',
    createdAt: '2026-07-25T12:00:00Z',
  });
  const text = (await mammoth.extractRawText({ buffer })).value;
  assert.match(text, /25 July 2026/);
  assert.match(text, /Sample Systems/);
  assert.match(text, /Platform Engineer/);
  assert.match(text, /Dear Hiring Team,\s+I managed six releases\.\s+Kind regards,\n\nAlex Morgan/);
});

/** Re-importing an export must not leave duplicate letterhead lines or discard unique applicant text. */
test('Word CV distinguishes its own extracted letterhead from the supplied body', async () => {
  const contact = {
    ...profile,
    phone: '020 7946 0100',
    city: 'Leeds',
    country: 'UK',
    addressLine1: '12 Sample Road',
    linkedinUrl: 'https://www.linkedin.com/in/alex-test',
    portfolioUrl: 'https://example.test/?id=1&lang=en',
  };
  const context = { kind: 'cv', profile: contact } as const;
  const source = '# Alex Morgan\n\nalex@example.test\n\nCORE STRENGTHS\nPlanning | Research';
  const first = await professionalDocxBuffer(source, context);
  const extracted = (await mammoth.extractRawText({ buffer: first })).value;
  const second = await professionalDocxBuffer(extracted, context);
  const text = (await mammoth.extractRawText({ buffer: second })).value;
  assert.equal(text, extracted);
  assert.equal(text.match(/alex@example.test/g)?.length, 1);
  assert.equal(text.match(/Alex Morgan/g)?.length, 1);
  assert.match(text, /Planning\s+·\s+Research/);
  assert.doesNotMatch(text, /12 Sample Road/);
  const links = await part(await JSZip.loadAsync(second), 'word/_rels/document.xml.rels');
  assert.match(links, /https:\/\/example\.test\/\?id=1&amp;lang=en/);
  const explicit = await professionalDocxBuffer('Alex Morgan\n\n12 Sample Road\n\nSKILLS\nResearch', context);
  assert.match((await mammoth.extractRawText({ buffer: explicit })).value, /12 Sample Road/);
});

/** Confirm long job titles use the company line for dates and undated roles retain both fields. */
test('Word CV recognises common dates, long Markdown roles and missing dates', async () => {
  const role = 'Director of Product Management and Engineering for Transport and Infrastructure';
  const company = 'North East Policy and Engineering Services';
  const cv = `PROFESSIONAL EXPERIENCE
### ${role} | ${company} | September 2022 - Present
- Led the launch.
Programme Manager | Sample Company
- Delivered the project.
Consultant (Feb 2018 to May 2020)
- Advised clients.
EDUCATION & QUALIFICATIONS
Certification | Office 2021`;
  const buffer = await professionalDocxBuffer(cv, { kind: 'cv', profile });
  const text = (await mammoth.extractRawText({ buffer })).value;
  assert.ok(text.includes(role + '\n\n' + company + '\tSeptember 2022 – Present'));
  assert.match(text, /Programme Manager\n\nSample Company/);
  assert.match(text, /Consultant\tFeb 2018 – May 2020/);
  assert.match(text, /Certification\n\nOffice 2021/);
  assert.doesNotMatch(text, /###/);
});

/** Cover locally edited letters where the greeting, message and closing have no blank lines between them. */
test('Word letter separates consecutive lines and suppresses the first-page footer', async () => {
  const buffer = await professionalDocxBuffer('Dear Sam,\nI led the launch.\nYours sincerely,\nAlex', {
    kind: 'cover_letter',
  });
  const docx = await JSZip.loadAsync(buffer);
  assert.match(await part(docx, 'word/document.xml'), /<w:titlePg\b/);
  const text = (await mammoth.extractRawText({ buffer })).value;
  assert.equal(text.trim(), 'Cover Letter\n\nDear Sam,\n\nI led the launch.\n\nYours sincerely,\n\nAlex');
});

/** Keep a brief project together while allowing a long list to break without a large white gap. */
test('only short two-bullet groups stay together on a page', async () => {
  const cv = `PROJECTS
Editorial dashboard | 2023
- Built the dashboard.
- Trained the editors.
Archive | 2022
- ${'Migrated records. '.repeat(24)}
- Verified the new archive.`;
  const file = await JSZip.loadAsync(await professionalDocxBuffer(cv, { kind: 'cv' }));
  const xml = await part(file, 'word/document.xml');
  const paragraphs = xml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || [];
  // Inspect the keep-with-next property on numbered paragraphs independently of style and run order.
  const bullets = paragraphs.filter((paragraph) => paragraph.includes('<w:numPr>'));
  assert.equal(bullets.length, 4);
  assert.match(bullets[0], /<w:keepNext\s*\/>/);
  for (const bullet of bullets.slice(1)) assert.doesNotMatch(bullet, /<w:keepNext\s*\/>/);
});
