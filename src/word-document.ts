import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  Tab,
  TabStopType,
  TextRun,
  UnderlineType,
  type IStylesOptions,
  type ParagraphChild,
} from 'docx';
import type {
  ProfessionalDocumentBlock,
  ProfessionalDocumentLayout,
  ProfessionalDocumentProfile,
} from './documents';

const A4 = { width: 11906, height: 16838 };
const INK = '162F39';
const TEXT = '22333C';
const MUTED = '455F68';
const TEAL = '10605B';
const BULLETS = 'cv-bullets';

/** Define editable Word styles. Font sizes are half-points and automatic line spacing is in 240ths of a line. */
function wordStyles(letter: boolean): IStylesOptions {
  return {
    default: {
      document: { run: { font: 'Arial', size: letter ? 23 : 21, color: TEXT, language: { value: 'en-GB' } } },
      title: {
        run: { font: 'Georgia', color: INK, size: 58 },
        paragraph: { keepNext: true, keepLines: true, spacing: { after: 90, line: 240 } },
      },
      heading1: {
        run: { font: 'Arial', color: TEAL, size: 21, bold: true, allCaps: true, characterSpacing: 24 },
        paragraph: {
          outlineLevel: 0,
          keepNext: true,
          keepLines: true,
          spacing: { before: 290, after: 115, line: 250 },
        },
      },
      heading2: {
        run: { font: 'Arial', color: INK, size: 24, bold: true },
        paragraph: { outlineLevel: 1, keepLines: true, spacing: { before: 190, after: 60, line: 255 } },
      },
      listParagraph: { paragraph: { spacing: { after: 60, line: 265 } } },
      hyperlink: { run: { color: TEAL, underline: { type: UnderlineType.NONE } } },
    },
    paragraphStyles: [
      {
        id: 'Normal',
        name: 'Normal',
        quickFormat: true,
        paragraph: { spacing: letter ? { after: 235, line: 300 } : { after: 85, line: 275 } },
      },
      {
        id: 'Contact',
        name: 'Contact details',
        basedOn: 'Normal',
        run: { size: 20, color: MUTED },
        paragraph: { keepNext: true, keepLines: true, spacing: { after: 45, line: 250 } },
      },
      {
        id: 'Detail',
        name: 'Role details',
        basedOn: 'Normal',
        run: { size: 21, color: MUTED },
        paragraph: { keepLines: true, spacing: { after: 75, line: 250 } },
      },
      {
        id: 'Footer',
        name: 'Footer',
        basedOn: 'Normal',
        run: { size: 18, color: MUTED },
        paragraph: { spacing: { after: 0, line: 240 } },
      },
      {
        id: 'Subject',
        name: 'Letter subject',
        basedOn: 'Normal',
        next: 'Normal',
        run: { font: 'Georgia', color: TEAL, size: 34 },
        paragraph: { keepNext: true, keepLines: true, spacing: { before: 355, after: 345, line: 260 } },
      },
    ],
  };
}

/** Set a true right tab at the text margin so secondary information aligns across the page. */
function rightTab(width: number) {
  return [{ type: TabStopType.RIGHT, position: width }];
}

/** Retain unrecognised contact text as plain text and restrict active links to email or web addresses. */
function contactRun(value: string, kind: 'email' | 'web'): ParagraphChild {
  if (kind === 'email' && !/^[^\s@?#]+@[^\s@?#]+$/.test(value)) return new TextRun(value);
  if (kind === 'web' && (!/^https?:\/\//i.test(value) || !URL.canParse(value))) return new TextRun(value);
  const link = kind === 'email' ? 'mailto:' + value : value;
  const text = kind === 'email' ? value : value.replace(/^https?:\/\/(?:www\.)?/i, '');
  return new ExternalHyperlink({ link, children: [new TextRun({ text, style: 'Hyperlink' })] });
}

/** Keep contact details in the document body so importing or copying a CV includes the applicant's details. */
function letterhead(
  layout: ProfessionalDocumentLayout,
  profile: ProfessionalDocumentProfile,
  width: number,
): Paragraph[] {
  const title: ParagraphChild[] = [new TextRun(layout.title)];
  if (layout.title.toUpperCase() !== layout.label && layout.title.length <= 23) {
    title.push(
      new TextRun({
        children: [new Tab(), layout.label],
        font: 'Arial',
        size: 17,
        color: TEAL,
        bold: true,
        characterSpacing: 32,
      }),
    );
  }
  const rows: ParagraphChild[][] = [];
  const direct: ParagraphChild[] = [];
  if (profile.email?.trim()) direct.push(contactRun(profile.email.trim(), 'email'));
  if (profile.phone?.trim()) {
    if (direct.length) direct.push(new TextRun('\u2003'));
    direct.push(new TextRun(profile.phone.trim()));
  }
  if (direct.length) rows.push(direct);
  const address = layout.kind === 'cover_letter' ? [profile.addressLine1, profile.addressLine2] : [];
  const locality = [...address, profile.city, profile.region, profile.postalCode, profile.country]
    .filter(Boolean)
    .join(', ');
  if (locality) {
    const length = locality.length + (profile.email?.length ?? 0) + (profile.phone?.length ?? 0);
    if (direct.length && length < 81) direct.push(new TextRun({ children: [new Tab(), locality] }));
    else rows.push([new TextRun(locality)]);
  }
  // Move a long portfolio address to its own row so it does not break mid-link after LinkedIn.
  const separateLinks = (profile.linkedinUrl?.length ?? 0) + (profile.portfolioUrl?.length ?? 0) > 90;
  const links: ParagraphChild[] = [];
  for (const url of [profile.linkedinUrl, profile.portfolioUrl]) {
    if (!url?.trim()) continue;
    const link = contactRun(url.trim(), 'web');
    if (separateLinks) rows.push([link]);
    else {
      if (links.length) links.push(new TextRun('\u2003'));
      links.push(link);
    }
  }
  if (links.length) rows.push(links);

  // Attach the rule to the last available line, including the name when there are no profile fields.
  return [title, ...rows].map(
    (children, index) =>
      new Paragraph({
        style: index === 0 ? 'Title' : 'Contact',
        tabStops: rightTab(width),
        children,
        ...(index === rows.length && {
          border: { bottom: { style: BorderStyle.SINGLE, size: 9, space: 7, color: TEAL } },
          spacing: { after: layout.kind === 'cv' ? 335 : 495 },
        }),
      }),
  );
}

// Recognise an explicit date suffix, without mistaking product names such as "Office 2021" for a date.
const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const YEAR = String.raw`(?:(?:(?:${MONTH})\.?\s+|\d{1,2}\/)?(?:19|20)\d{2})`;
const DATE = `(?:${YEAR}|present|current|now)`;
const DATE_SUFFIX = new RegExp(
  String.raw`(^|[|\t,]|\s-\s|\s\(| )\s*(${DATE})(?:\s*(?:-|to)\s*(${DATE}))?(\)?)$`,
  'i',
);

/** Extract structured job, project or qualification fields. Leave ambiguous undated lines together. */
function entryParts(text: string, section: string) {
  const match = text.match(DATE_SUFFIX);
  // A single year after an ordinary space might be part of the title. Require a delimiter or range.
  const dated = match && (match[1] !== ' ' || match[3]) && match[1].endsWith('(') === !!match[4];
  const date = dated ? [match[2], match[3]].filter(Boolean).join(' – ') : '';
  const heading = dated ? text.slice(0, match.index).trim() : text;
  const structured =
    date || /\b(?:experience|employment|career history|education|qualifications)\b/i.test(section);
  const fields = structured ? heading.split(/\s*\|\s*/) : [heading];
  return { title: fields[0], detail: fields.slice(1).join(' · '), date };
}

/** Place dates opposite the role and give the employer a separate, quieter line. */
function cvEntry(
  blocks: ProfessionalDocumentBlock[],
  index: number,
  section: string,
  width: number,
): Paragraph[] {
  const text = blocks[index].text;
  if (/\b(?:skills|strengths|expertise|competencies|languages)\b/i.test(section) && text.includes('|')) {
    return [new Paragraph({ text: text.replace(/\s*\|\s*/g, '   ·   '), widowControl: true })];
  }
  const { title, detail, date } = entryParts(text, section);
  const next = blocks[index + 1];
  const hasBody = next?.kind === 'bullet' || next?.kind === 'paragraph';
  if (!title && !detail && date) return [new Paragraph({ style: 'Detail', text: date, keepNext: hasBody })];
  const heading: ParagraphChild[] = [new TextRun(title)];
  const details: ParagraphChild[] = detail ? [new TextRun(detail)] : [];
  if (date) {
    // Leave room for the larger bold type. A long title can use the full width above the dates.
    const line = title.length * 1.2 + date.length > 77 ? details : heading;
    line.push(new TextRun({ children: [new Tab(), date], size: 20, bold: false, color: MUTED }));
  }
  const result = [
    new Paragraph({
      style: 'Heading2',
      tabStops: rightTab(width),
      keepNext: !!details.length || hasBody,
      spacing: { before: blocks[index - 1]?.kind === 'section' ? 0 : 190, after: details.length ? 25 : 75 },
      children: heading,
    }),
  ];
  if (details.length)
    result.push(
      new Paragraph({ style: 'Detail', tabStops: rightTab(width), children: details, keepNext: hasBody }),
    );
  return result;
}

/** Keep a short two-item list together without pushing a long role onto the next page. */
function startsShortPair(blocks: ProfessionalDocumentBlock[], index: number): boolean {
  const next = blocks[index + 1];
  return (
    blocks[index - 1]?.kind !== 'bullet' &&
    next?.kind === 'bullet' &&
    blocks[index + 2]?.kind !== 'bullet' &&
    blocks[index].text.length + next.text.length <= 320
  );
}

/** Keep headings with their introduction but let long lists break between successive achievements. */
function cvBody(blocks: ProfessionalDocumentBlock[], width: number): Paragraph[] {
  const body: Paragraph[] = [];
  let section = '';
  for (const [index, block] of blocks.entries()) {
    const { text, kind } = block;
    if (kind === 'section') {
      section = text;
      body.push(new Paragraph({ style: 'Heading1', text }));
    } else if (kind === 'subheading') body.push(...cvEntry(blocks, index, section, width));
    else if (kind === 'bullet')
      body.push(
        new Paragraph({
          style: 'ListParagraph',
          numbering: { reference: BULLETS, level: 0 },
          keepNext: startsShortPair(blocks, index),
          widowControl: true,
          text,
        }),
      );
    else if (/^location:/i.test(text))
      body.push(new Paragraph({ style: 'Detail', keepNext: blocks[index + 1]?.kind === 'bullet', text }));
    else body.push(new Paragraph({ text, widowControl: true }));
  }
  return body;
}

/** Balance the recipient and date on one line and bind the sign-off to the end of the letter. */
function letterBody(blocks: ProfessionalDocumentBlock[], width: number): Paragraph[] {
  const body: Paragraph[] = [];
  // Metadata precedes the letter text, with the optional date before the recipient.
  const date = blocks[0]?.kind === 'date' ? blocks[0].text : undefined;
  const recipient = blocks[date ? 1 : 0];
  const company = recipient?.kind === 'addressee' ? recipient.text : undefined;
  if (company || date) {
    const children: ParagraphChild[] = [];
    if (company) children.push(new TextRun({ text: company, bold: true, color: INK }));
    if (date) children.push(new TextRun({ children: [new Tab(), date], size: 21, color: MUTED }));
    body.push(new Paragraph({ keepNext: true, keepLines: true, tabStops: rightTab(width), children }));
  }
  for (const [index, { kind, text }] of blocks.entries()) {
    if (kind === 'date' || kind === 'addressee') continue;
    if (kind === 'subject') body.push(new Paragraph({ style: 'Subject', text }));
    else if (kind === 'closing')
      body.push(new Paragraph({ spacing: { before: 325, after: 135 }, keepNext: true, text }));
    else if (kind === 'signature')
      body.push(
        new Paragraph({
          keepNext: blocks[index + 1]?.kind === 'signature',
          children: [new TextRun({ text, color: INK, bold: true })],
        }),
      );
    else
      body.push(
        new Paragraph({
          text,
          widowControl: true,
          keepNext: kind === 'salutation' || blocks[index + 1]?.kind === 'closing',
        }),
      );
  }
  return body;
}

/** Use live Word fields so page references remain accurate after editing. */
function pageFooter(name: string, width: number): Footer {
  return new Footer({
    children: [
      new Paragraph({
        style: 'Footer',
        tabStops: rightTab(width),
        border: { top: { style: BorderStyle.SINGLE, color: 'BCD0CD', size: 5, space: 6 } },
        children: [
          new TextRun({
            children: [name, new Tab(), 'Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES],
          }),
        ],
      }),
    ],
  });
}

/** Produce editable, single-column A4 Word files for downloads and mail attachments. */
export function renderWordDocument(
  layout: ProfessionalDocumentLayout,
  profile?: ProfessionalDocumentProfile | null,
): Promise<Buffer> {
  const letter = layout.kind === 'cover_letter';
  const side = letter ? 1320 : 1110;
  const width = A4.width - 2 * side;
  const doc = new Document({
    creator: 'Job Tune',
    title: layout.footerLabel,
    features: { updateFields: true },
    styles: wordStyles(letter),
    numbering: {
      config: [
        {
          reference: BULLETS,
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: '•',
              alignment: AlignmentType.LEFT,
              style: {
                run: { font: 'Arial', color: TEAL, size: 18 },
                paragraph: { indent: { left: 310, hanging: 300 } },
              },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: A4,
            margin: { top: letter ? 1130 : 900, bottom: 1080, left: side, right: side, footer: 550 },
          },
          // A single-page letter needs no folio. Longer letters still carry the applicant's name on continuations.
          titlePage: letter,
        },
        footers: { default: pageFooter(layout.title, width) },
        children: [
          ...letterhead(layout, profile ?? {}, width),
          ...(letter ? letterBody(layout.blocks, width) : cvBody(layout.blocks, width)),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}
