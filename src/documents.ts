import { renderWordDocument } from './word-document';
import PDFDocument from 'pdfkit';

const INK = '172033';
const MUTED = '4B5563';
const RULE = '64748B';
const PAGE_WIDTH_POINTS = 595.28;
const PAGE_MARGIN_POINTS = 54;
const PAGE_BOTTOM_POINTS = 58;

export type ProfessionalDocumentProfile = {
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
  country?: string | null;
  linkedinUrl?: string | null;
  portfolioUrl?: string | null;
};

export type ProfessionalDocumentContext = {
  kind: 'cv' | 'cover_letter';
  profile?: ProfessionalDocumentProfile | null;
  companyName?: string | null;
  jobTitle?: string | null;
  createdAt?: string | Date | null;
};

export type ProfessionalDocumentBlock = { kind: 'section' | 'subheading' | 'paragraph' | 'bullet' | 'salutation' | 'closing' | 'signature' | 'date' | 'addressee' | 'subject'; text: string };
export type ProfessionalDocumentLayout = { kind: 'cv' | 'cover_letter'; label: string; title: string; contactLines: string[]; blocks: ProfessionalDocumentBlock[]; footerLabel: string };

/** Converts typographic punctuation and Markdown decoration into portable document text without changing factual wording. */
function cleanDocumentText(value: string): string {
  return value.replace(/\u00a0/g, ' ').replace(/[\u2010-\u2015]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').trim();
}

/** Escapes a literal string before using it in a regular expression. */
function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Returns the canonical label used to recognise conventional CV section headings. */
function canonicalHeading(value: string): string { return cleanDocumentText(value).replace(/^#{1,6}\s*/, '').replace(/:$/, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/gi, ' ').trim().toLowerCase(); }

// Cover the standard section names used by each of the four CV frameworks.
const CV_SECTIONS = new Set([
  'profile', 'professional profile', 'personal profile', 'summary', 'professional summary', 'career summary',
  'objective', 'experience', 'professional experience', 'work experience', 'earlier experience', 'employment',
  'employment history', 'career history', 'leadership', 'leadership and delivery', 'skills', 'key skills',
  'core skills', 'relevant skills', 'core strengths', 'capability groups', 'key competencies', 'areas of expertise',
  'skills and expertise', 'technical skills', 'core competencies', 'education', 'education and qualifications',
  'qualifications', 'certifications', 'certificates', 'achievements', 'key achievements', 'selected achievements',
  'projects', 'selected projects', 'training', 'professional development', 'publications', 'languages',
  'volunteer experience', 'volunteering', 'interests', 'references', 'additional information',
]);

/** Identifies conventional CV section headings without guessing that arbitrary short factual lines are headings. */
function isCvSectionHeading(value: string): boolean {
  return /^#{1,6}\s+/.test(value.trim()) || CV_SECTIONS.has(canonicalHeading(value));
}

/** Identifies likely role, employer, or education lines when their date/delimiter structure is explicit. */
function isCvSubheading(text: string): boolean {
  if (text.includes('|')) return text.length <= 700 && !/[!?]$/.test(text);
  return text.length <= 140 && !/[.!?]$/.test(text) && /\b(?:19|20)\d{2}\b/.test(text);
}

/** Identifies a plausible name only when no stored profile name is available. */
function isLikelyName(value: string): boolean {
  const text = cleanDocumentText(value);
  const words = text.split(/\s+/);
  return text.length <= 60 && words.length >= 2 && words.length <= 5 && words.every((word) => /^[\p{L}][\p{L}'-]*$/u.test(word)) && !isCvSectionHeading(text);
}

/** Compare contact details with the compact web addresses printed on a Word letterhead. */
function headerFact(value: string | null | undefined): string {
  return cleanDocumentText(value || '').toLowerCase().replace(/https?:\/\/(?:www\.)?/g, '');
}

/** Returns true when a top-of-document line contains only contact facts already represented in the structured header. */
function isRepeatedHeaderLine(value: string, { profile, kind }: ProfessionalDocumentContext): boolean {
  if (!profile) return false;
  const name = headerFact(profile.fullName);
  const line = headerFact(value).replace(/^#{1,6}\s+/, '');
  const label = kind === 'cv' ? 'curriculum vitae' : 'cover letter';
  if (name && (line === name || line === name + '\t' + label)) return true;
  const street = kind === 'cover_letter' ? [profile.addressLine1, profile.addressLine2] : [];
  const facts = [profile.email, profile.phone, ...street, profile.city, profile.region, profile.postalCode,
    profile.country, profile.linkedinUrl, profile.portfolioUrl].map(headerFact).filter(Boolean);
  let remainder = line;
  let matched = false;
  // Match complete, longer details before shorter ones that could occur inside them.
  for (const fact of facts.sort((left, right) => right.length - left.length)) {
    if (!remainder.includes(fact)) continue;
    remainder = remainder.replace(new RegExp(escapeRegExp(fact), 'g'), '');
    matched = true;
  }
  remainder = remainder.replace(/\b(?:email|e-mail|phone|telephone|tel|mobile|address|linkedin|portfolio|website)\b/gi, '').replace(/[|,;:/()\s-]+/g, '');
  return matched && !remainder;
}

/** Removes duplicate structured header facts only from the first few source lines. */
function withoutRepeatedHeader(text: string, context: ProfessionalDocumentContext): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  // Word text extraction can separate every contact line with an empty paragraph.
  let start = 0;
  while (start < lines.length && (!lines[start].trim() || isRepeatedHeaderLine(lines[start], context))) start++;
  return lines.slice(start);
}

/** Produces compact, factual contact lines appropriate to the selected document type. */
function contactLines(profile: ProfessionalDocumentProfile | null | undefined, kind: 'cv' | 'cover_letter'): string[] {
  if (!profile) return [];
  const locality = [profile.city, profile.region, profile.postalCode, profile.country].map((part) => cleanDocumentText(part || '')).filter(Boolean).join(', ');
  const direct = [profile.email, profile.phone].map((part) => cleanDocumentText(part || '')).filter(Boolean).join(' | ');
  const links = [profile.linkedinUrl, profile.portfolioUrl].map((part) => cleanDocumentText(part || '')).filter(Boolean).join(' | ');
  if (kind === 'cv') return [direct, locality, links].filter(Boolean);
  const address = [profile.addressLine1, profile.addressLine2, locality].map((part) => cleanDocumentText(part || '')).filter(Boolean);
  return [...address, direct, links].filter(Boolean);
}

/** Parses structured CV text into restrained presentation blocks while retaining its factual text. */
function cvBlocks(lines: string[]): ProfessionalDocumentBlock[] {
  const blocks: ProfessionalDocumentBlock[] = [];
  for (const sourceLine of lines) {
    const trimmed = sourceLine.trim();
    if (!trimmed || /^[-_*]{3,}$/.test(trimmed)) continue;
    const bullet = trimmed.match(/^(?:[-*•])\s+(.+)$/);
    if (bullet) { blocks.push({ kind: 'bullet', text: cleanDocumentText(bullet[1]) }); continue; }
    const text = cleanDocumentText(trimmed.replace(/^#{1,6}\s+/, ''));
    // Explicit role fields take precedence over a Markdown heading marker, even for long job titles.
    if (isCvSubheading(text)) blocks.push({ kind: 'subheading', text });
    else if (isCvSectionHeading(trimmed)) blocks.push({ kind: 'section', text: text.replace(/:$/, '') });
    else blocks.push({ kind: 'paragraph', text });
  }
  return blocks;
}

/** Identifies conventional formal-letter closing phrases for signature spacing. */
function isLetterClosing(value: string): boolean { return /^(?:kind regards|best regards|regards|yours sincerely|yours faithfully|sincerely)[,.]?$/i.test(cleanDocumentText(value)); }

/** Parses a cover letter into paragraphs, salutations, closings, and signatures without inventing content. */
function letterBlocks(lines: string[]): ProfessionalDocumentBlock[] {
  // A greeting and a sign-off can border body text with just one newline.
  const blocks: ProfessionalDocumentBlock[] = [];
  for (const paragraph of lines.join('\n').split(/\n\s*\n/)) {
    const group = paragraph.split('\n').map(cleanDocumentText).filter(Boolean);
    if (!group.length) continue;
    if (/^dear\b/i.test(group[0])) blocks.push({ kind: 'salutation', text: group.shift()! });
    const closing = group.findIndex(isLetterClosing);
    const body = (closing < 0 ? group : group.slice(0, closing)).join(' ');
    if (body) blocks.push({ kind: blocks.at(-1)?.kind === 'closing' ? 'signature' : 'paragraph', text: body });
    if (closing >= 0) {
      blocks.push({ kind: 'closing', text: group[closing] });
      for (const line of group.slice(closing + 1)) blocks.push({ kind: 'signature', text: line });
    }
  }
  return blocks;
}

/** Formats a stored generation date for a formal letter without substituting an invented date. */
function formalDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** Builds the single semantic layout consumed by both the Word and PDF renderers. */
export function buildProfessionalDocumentLayout(text: string, context: ProfessionalDocumentContext): ProfessionalDocumentLayout {
  const profile = context.profile;
  let lines = withoutRepeatedHeader(text, context);
  let title = cleanDocumentText(profile?.fullName || '');
  if (!title && context.kind === 'cv' && lines.length) {
    // Re-imported Word text may carry the document label after the name in the same paragraph.
    const first = cleanDocumentText(lines[0]).replace(/^#{1,6}\s+/, '').replace(/\tCURRICULUM VITAE$/i, '');
    if (isLikelyName(first)) {
      title = first;
      lines = withoutRepeatedHeader(lines.slice(1).join('\n'), context);
    }
  }
  if (!title) title = context.kind === 'cv' ? 'Curriculum Vitae' : 'Cover Letter';
  const blocks = context.kind === 'cv' ? cvBlocks(lines) : letterBlocks(lines);
  if (context.kind === 'cover_letter') {
    const date = formalDate(context.createdAt);
    const metadata: ProfessionalDocumentBlock[] = [];
    if (date && !blocks.slice(0, 3).some((block) => block.text.includes(date))) metadata.push({ kind: 'date', text: date });
    if (context.companyName) metadata.push({ kind: 'addressee', text: cleanDocumentText(context.companyName) });
    if (context.jobTitle && !blocks.slice(0, 3).some((block) => /^(?:subject|re):/i.test(block.text))) metadata.push({ kind: 'subject', text: `Application for ${cleanDocumentText(context.jobTitle)}` });
    blocks.unshift(...metadata);
  }
  const label = context.kind === 'cv' ? 'CURRICULUM VITAE' : 'COVER LETTER';
  return { kind: context.kind, label, title, contactLines: contactLines(profile, context.kind), blocks, footerLabel: `${title} | ${context.kind === 'cv' ? 'CV' : 'Cover letter'}` };
}

/** Render fresh Word downloads and email attachments from the same facts used for PDF. */
export function professionalDocxBuffer(text: string, context: ProfessionalDocumentContext): Promise<Buffer> {
  return renderWordDocument(buildProfessionalDocumentLayout(text, context), context.profile);
}

/** Adds a fresh PDF page when the next logical block would otherwise be orphaned. */
function ensurePdfSpace(pdf: PDFKit.PDFDocument, minimumHeight: number): void { if (pdf.y + minimumHeight > pdf.page.height - PAGE_BOTTOM_POINTS) pdf.addPage(); }

/** Estimates a compact section's first logical group so its heading and context remain on one PDF page. */
function pdfSectionGroupHeight(blocks: ProfessionalDocumentBlock[], sectionIndex: number): number {
  let height = 34;
  let sawSubheading = false;
  for (const block of blocks.slice(sectionIndex + 1)) {
    if (block.kind === 'section' || (block.kind === 'subheading' && sawSubheading)) break;
    if (block.kind === 'subheading') { sawSubheading = true; height += 25; }
    else if (block.kind === 'bullet') height += 24;
    else if (block.kind === 'paragraph') { height += 42; break; }
    else break;
    if (height >= 170) return 170;
  }
  return height;
}

/** Draws one semantic content block with the same hierarchy used by the DOCX renderer. */
function renderPdfBlock(pdf: PDFKit.PDFDocument, block: ProfessionalDocumentBlock, kind: 'cv' | 'cover_letter', sectionHeight = 70): void {
  const contentWidth = PAGE_WIDTH_POINTS - PAGE_MARGIN_POINTS * 2;
  pdf.x = PAGE_MARGIN_POINTS;
  pdf.fillColor(`#${INK}`);
  if (block.kind === 'section') {
    ensurePdfSpace(pdf, sectionHeight);
    pdf.moveDown(0.65).font('Helvetica-Bold').fontSize(10).text(block.text.toUpperCase(), { characterSpacing: 0.7, lineGap: 1 });
    const ruleY = pdf.y + 3;
    pdf.save().strokeColor(`#${RULE}`).lineWidth(0.6).moveTo(PAGE_MARGIN_POINTS, ruleY).lineTo(PAGE_WIDTH_POINTS - PAGE_MARGIN_POINTS, ruleY).stroke().restore();
    pdf.y = ruleY + 8;
    return;
  }
  if (block.kind === 'subheading') { ensurePdfSpace(pdf, 30); pdf.moveDown(0.2).font('Helvetica-Bold').fontSize(10.5).text(block.text, { lineGap: 2 }); pdf.moveDown(0.15); return; }
  if (block.kind === 'bullet') {
    ensurePdfSpace(pdf, 25);
    const textX = PAGE_MARGIN_POINTS + 15;
    const textWidth = contentWidth - 15;
    const bulletY = pdf.y;
    pdf.font('Helvetica').fontSize(10).fillColor(`#${INK}`).text('-', PAGE_MARGIN_POINTS + 1, bulletY, { width: 8, lineBreak: false });
    pdf.font('Helvetica').fontSize(10).fillColor(`#${INK}`).text(block.text, textX, bulletY, { width: textWidth, lineGap: 2.5 });
    pdf.moveDown(0.15);
    return;
  }
  if (block.kind === 'date') { ensurePdfSpace(pdf, 32); pdf.moveDown(0.8).font('Helvetica').fontSize(10.5).text(block.text, { lineGap: 3 }); pdf.moveDown(0.35); return; }
  if (block.kind === 'addressee') { ensurePdfSpace(pdf, 26); pdf.font('Helvetica-Bold').fontSize(10.5).text(block.text, { lineGap: 3 }); pdf.moveDown(0.35); return; }
  if (block.kind === 'subject') { ensurePdfSpace(pdf, 42); pdf.moveDown(0.5).font('Helvetica-Bold').fontSize(10.5).text(`Subject: ${block.text}`, { lineGap: 3 }); pdf.moveDown(0.8); return; }
  if (block.kind === 'salutation') { ensurePdfSpace(pdf, 42); pdf.font('Helvetica').fontSize(10.5).text(block.text, { lineGap: 4 }); pdf.moveDown(0.75); return; }
  if (block.kind === 'closing') { ensurePdfSpace(pdf, 48); pdf.moveDown(0.7).font('Helvetica').fontSize(10.5).text(block.text, { lineGap: 4 }); pdf.moveDown(0.7); return; }
  if (block.kind === 'signature') { ensurePdfSpace(pdf, 28); pdf.font('Helvetica-Bold').fontSize(10.5).text(block.text, { lineGap: 3 }); pdf.moveDown(0.25); return; }
  ensurePdfSpace(pdf, 34);
  pdf.font('Helvetica').fontSize(kind === 'cv' ? 10 : 10.5).text(block.text, { width: contentWidth, lineGap: kind === 'cv' ? 3 : 4 });
  pdf.moveDown(kind === 'cv' ? 0.35 : 0.75);
}

/** Adds restrained page-number footers after PDFKit has completed pagination. */
function addPdfFooters(pdf: PDFKit.PDFDocument, layout: ProfessionalDocumentLayout): void {
  const pages = pdf.bufferedPageRange();
  for (let index = 0; index < pages.count; index += 1) {
    pdf.switchToPage(pages.start + index);
    const bottomMargin = pdf.page.margins.bottom;
    pdf.page.margins.bottom = 0;
    pdf.save().font('Helvetica').fontSize(7.5).fillColor(`#${MUTED}`).text(`${layout.footerLabel} | Page ${index + 1} of ${pages.count}`, PAGE_MARGIN_POINTS, pdf.page.height - 34, { width: PAGE_WIDTH_POINTS - PAGE_MARGIN_POINTS * 2, align: 'right', lineBreak: false }).restore();
    pdf.page.margins.bottom = bottomMargin;
  }
}

/** Renders a printer-friendly tagged PDF from the same semantic layout as the Word document. */
export async function professionalPdfBuffer(text: string, context: ProfessionalDocumentContext): Promise<Buffer> {
  const layout = buildProfessionalDocumentLayout(text, context);
  const pdf = new PDFDocument({ size: 'A4', margins: { top: 45, right: PAGE_MARGIN_POINTS, bottom: PAGE_BOTTOM_POINTS, left: PAGE_MARGIN_POINTS }, bufferPages: true, tagged: true, lang: 'en-GB', displayTitle: true, pdfVersion: '1.7', info: { Title: `${layout.title} - ${layout.kind === 'cv' ? 'CV' : 'Cover letter'}`, Author: layout.title, Creator: 'Job Tune', Subject: 'Professional application document' } });
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolve, reject) => { pdf.on('data', (chunk: Buffer) => chunks.push(chunk)); pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject); });
  pdf.font('Helvetica-Bold').fontSize(8).fillColor(`#${MUTED}`).text(layout.label, { characterSpacing: 1.5 });
  pdf.moveDown(0.35).font('Helvetica-Bold').fontSize(21).fillColor(`#${INK}`).text(layout.title, { lineGap: 1 });
  if (layout.contactLines.length) {
    pdf.moveDown(0.3);
    for (const line of layout.contactLines) pdf.font('Helvetica').fontSize(9).fillColor(`#${MUTED}`).text(line, { lineGap: 1.5 });
  }
  const ruleY = pdf.y + 8;
  pdf.save().strokeColor(`#${RULE}`).lineWidth(0.8).moveTo(PAGE_MARGIN_POINTS, ruleY).lineTo(PAGE_WIDTH_POINTS - PAGE_MARGIN_POINTS, ruleY).stroke().restore();
  pdf.y = ruleY + 10;
  layout.blocks.forEach((block, index) => renderPdfBlock(pdf, block, layout.kind, block.kind === 'section' ? pdfSectionGroupHeight(layout.blocks, index) : 70));
  addPdfFooters(pdf, layout);
  pdf.end();
  return completed;
}
