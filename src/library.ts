import type { Cv, Tailored } from './types';
import { cvName, escapeHtml as html, formatDate, tailoredName, uploadForm } from './view';
import { icon } from './icons';
import { revisionGroupKey } from './tailoring';

type LibraryRow = {
  id: number;
  title: string;
  type: 'master' | 'tailored';
  label: string;
  description: string;
  created: Date;
  original: string;
  archived?: Date | null;
  letter?: boolean;
  job?: string | null;
  group?: string;
};
type Filters = { q?: unknown; type?: unknown; master?: unknown; cvId?: unknown; saved?: unknown };

/** Use one date-sorted collection so the latest work is always at the top. */
function libraryRows(cvs: Cv[], packs: Tailored[]): LibraryRow[] {
  const sources = cvs.map((cv): LibraryRow => ({
    id: cv.id,
    title: cvName(cv),
    type: 'master',
    label: 'Master CV',
    description: `${cv.source_mode === 'career' ? 'Career history' : 'Upload'} · v${cv.version_number}`,
    created: cv.created_at,
    original: cv.original_filename,
    archived: cv.archived_at,
  }));
  const results = packs.map((pack): LibraryRow => ({
    id: pack.id,
    title: tailoredName(pack),
    type: 'tailored',
    label: 'Application pack',
    description: `${pack.company_name || pack.original_filename} · v${pack.revision_number}`,
    group: revisionGroupKey(pack.id, pack.revision_group_key),
    created: pack.created_at,
    original: pack.original_filename,
    archived: pack.archived_at,
    letter: Boolean(pack.has_cover_letter ?? pack.cover_letter_text),
    job: pack.job_title,
  }));
  return [...sources, ...results].sort(
    (a, b) =>
      ((b.archived || b.created)?.getTime() ?? 0) - ((a.archived || a.created)?.getTime() ?? 0) || b.id - a.id,
  );
}

/** Keep original Word files distinct from PDFs that use the shared document layout. */
function sourceLinks(id: number): string {
  return `<a class="button-secondary" href="/cvs/${id}/download">${icon('download')}Word</a>
    <a class="button-secondary" href="/cvs/${id}/download.pdf">${icon('download')}PDF</a>`;
}

/** Offer a next step for the just-created document only when it belongs to this account. */
function savedNotice(cvs: Cv[], filters: Filters): string {
  const cv = cvs.find((row) => row.id === Number(filters.cvId));
  if (cv && (filters.master === 'created' || filters.master === 'uploaded')) {
    return `<div role="status" class="notice library-saved mb-5"><div>
      <strong>${filters.master === 'uploaded' ? 'CV uploaded' : 'Master CV created'}</strong>
      <p><a class="underline" href="/cvs/${cv.id}">${html(cvName(cv))}</a></p></div>
      <div class="actions">${sourceLinks(cv.id)}<a class="button-primary" href="/tailor?cvId=${cv.id}">${icon('tailor')}Tailor CV</a></div></div>`;
  }
  if (filters.saved === 'name') return '<p class="notice mb-5" role="status">Document renamed.</p>';
  if (filters.saved === 'archive')
    return '<p class="notice mb-5" role="status">Moved to trash. <a class="inline-action" href="/documents/trash">Restore a document</a></p>';
  return '';
}

/** Separate secondary operations from the most common open and reuse actions. */
function libraryEntry(item: LibraryRow): string {
  const { id, title, type, letter } = item;
  const master = type === 'master';
  const url = master ? `/cvs/${id}` : `/tailored/${id}`;
  const downloads = master
    ? sourceLinks(id)
    : `
    <a class="button-secondary" href="${url}/download.docx">CV Word</a>
    <a class="button-secondary" href="${url}/download.pdf">CV PDF</a>
    ${letter ? `<a class="button-secondary" href="${url}/cover-letter.docx">Letter Word</a><a class="button-secondary" href="${url}/cover-letter.pdf">Letter PDF</a>` : ''}`;
  return `<article class="library-row">
    <div class="library-top">
      <a class="file-entry" href="${url}">
        <span class="tile${master ? '' : ' tile-layers'}">${icon(master ? 'documents' : 'layers')}</span>
        <span><strong>${html(title)}</strong><small>${item.label} · ${html(item.description)} · ${formatDate(item.created)}</small></span>
      </a>
      <div class="actions">
        <a class="button-secondary" href="${master ? `/tailor?cvId=${id}` : url}">${master ? 'Tailor CV' : 'Review pack'}${icon('arrow-right')}</a>
      </div>
    </div>
    <details name="file-actions"><summary class="icon-button" aria-label="More actions for ${html(title)}" title="More actions">${icon('more')}</summary>
    <div class="file-actions">
      <div class="actions">${downloads}
        ${
          master
            ? `<a class="inline-action" href="/career/import?cvId=${id}">Import into Career</a>`
            : `<a class="inline-action" href="${url}/retailor">Create another version</a>`
        }
      </div>
      <div class="file-admin">
        <form class="actions" action="/documents/${type}/${id}/rename" method="post">
          <input class="field" required maxlength="255" name="displayName" aria-label="Document name" value="${html(title)}">
          <button class="button-secondary">Rename</button>
        </form>
        <form action="/documents/${type}/${id}/archive" method="post"><button class="button-danger">${icon('trash')}Move to trash</button></form>
      </div>
    </div></details>
  </article>`;
}

/** Collapse a pack's older revisions while keeping matching versions directly accessible in searches. */
function groupedRows(rows: LibraryRow[]): string {
  const groups = new Map<string, LibraryRow[]>();
  for (const row of rows) {
    const key = row.group ? 'pack-' + row.group : 'cv-' + row.id;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return Array.from(groups.values(), ([first, ...older]) => {
    if (!older.length) return libraryEntry(first);
    return `<div class="file-group">${libraryEntry(first)}
      <details class="file-history"><summary>${older.length} earlier ${older.length === 1 ? 'version' : 'versions'}</summary>
        ${older.map(libraryEntry).join('')}
      </details></div>`;
  }).join('');
}

/** Search across originals, renamed documents, job titles and companies, retaining the active filter. */
export function library(cvs: Cv[], packs: Tailored[], trashCount: number, filters: Filters): string {
  const query = String(filters.q || '')
    .trim()
    .slice(0, 100);
  const type = filters.type === 'master' || filters.type === 'tailored' ? filters.type : 'all';
  const all = libraryRows(cvs, packs);
  const matches = all.filter((row) =>
    [row.title, row.description, row.original, row.job].some((value) =>
      value?.toLowerCase().includes(query.toLowerCase()),
    ),
  );
  const rows = matches.filter((row) => type === 'all' || type === row.type);
  const tabs = [
    ['all', 'All files'],
    ['master', 'Master CVs'],
    ['tailored', 'Application packs'],
  ]
    .map(
      ([key, label]) =>
        `<a href="/documents?type=${key}${query ? '&amp;q=' + encodeURIComponent(query) : ''}" ${type === key ? 'aria-current="page"' : ''}>${label} <span>${key === 'all' ? matches.length : matches.filter((row) => row.type === key).length}</span></a>`,
    )
    .join('');
  const tools = `<form class="library-search" method="get" action="/documents">
    <input type="hidden" name="type" value="${type}">
    <input class="field" name="q" type="search" placeholder="Search files, jobs and companies" aria-label="Search files, jobs and companies" value="${html(query)}" maxlength="100">
    <button class="button-secondary">${icon('search')}Search</button>
    ${query ? `<a class="inline-action" href="/documents?type=${type}">Clear</a>` : ''}
  </form>`;
  return `<header class="page-heading">
    <div><h1>Documents</h1><p>Find a CV, cover letter or previous version.</p></div>
    <div class="actions">
      <a class="button-secondary" href="/cvs/generate">${icon('plus')}Create master CV</a>
      ${all.length ? `<a class="button-primary" href="#upload">${icon('upload')}Upload CV</a>` : ''}
    </div>
  </header>
  ${savedNotice(cvs, filters)}
  <section id="upload" class="panel upload-panel mb-6${all.length ? ' by-request' : ''}">
    <div class="flex items-center justify-between mb-3"><h2>Upload a Word CV</h2>
      ${all.length ? `<a href="#" class="icon-button" aria-label="Close upload">${icon('close')}</a>` : ''}</div>
    <p class="muted text-sm mb-4">Your original file stays intact. Each upload creates a new master CV.</p>
    ${uploadForm()}
  </section>
  <div class="library-tools">
    ${all.length ? tools : ''}<a class="inline-action" href="/documents/trash">${icon('trash')}Trash (${trashCount})</a>
  </div>
  ${
    all.length
      ? `<section class="panel library-panel">
    <nav class="library-tabs" aria-label="Document type">${tabs}</nav>
    ${
      rows.length
        ? groupedRows(rows)
        : `<div class="text-center py-10"><p class="mb-3">${query ? 'No matching files.' : 'No files in this category yet.'}</p>
      <a class="inline-action" href="/documents">Show all files</a></div>`
    }
  </section>`
      : ''
  }`;
}

/** Show exactly the extracted text that would be used for CV-based drafting. */
export function masterPreview(cv: Cv): string {
  return `<a class="inline-action mb-5" href="/documents">← Documents</a>
    <header class="page-heading">
      <div><h1>${html(cvName(cv))}</h1><p>Master CV · v${cv.version_number} · ${formatDate(cv.created_at)}</p></div>
      <div class="actions">${sourceLinks(cv.id)}
        <a class="button-primary" href="/tailor?cvId=${cv.id}">${icon('tailor')}Tailor CV</a>
      </div>
    </header>
    <section class="panel p-5 sm:p-8">
      <div class="flex flex-wrap justify-between gap-3"><h2>Source text</h2>
        <a class="inline-action" href="/career/import?cvId=${cv.id}">Import into Career${icon('arrow-right')}</a></div>
      <p class="muted text-sm mt-2">${cv.generation_summary ? html(cv.generation_summary) : 'Check the text extracted from your Word file before using it for an application. Download Word for the original layout.'}</p>
      <div class="source-text">${html(cv.extracted_text)}</div>
    </section>`;
}

/** Keep permanent deletion behind a deliberate expansion and typed confirmation. */
export function trash(cvs: Cv[], packs: Tailored[], saved: unknown): string {
  const rows = libraryRows(cvs, packs);
  return `<a href="/documents" class="inline-action mb-5">← Documents</a>
    <div class="page-heading"><div><h1>Trash</h1><p>Restore a file to use it again. Deleting it permanently cannot be undone.</p></div></div>
    ${saved === 'restore' || saved === 'delete' ? `<p class="notice mb-4" role="status">${saved === 'restore' ? 'Document restored.' : 'Document permanently deleted.'}</p>` : ''}
    ${
      rows.length
        ? `<div class="panel library-panel">${rows
            .map(
              (item) => `
      <article class="library-row"><div class="library-top">
        <div><h2>${html(item.title)}</h2><p class="text-sm muted">${item.label} · Trashed ${formatDate(item.archived)}</p></div>
        <div class="actions">
          <form method="post" action="/documents/${item.type}/${item.id}/restore"><button class="button-secondary">Restore</button></form>
        </div></div>
        <details name="file-actions"><summary class="icon-button" aria-label="Permanently delete ${html(item.title)}" title="Delete permanently">${icon('trash')}</summary>
        <form class="file-actions" method="post" action="/documents/${item.type}/${item.id}/delete">
          <label>Type DELETE to permanently remove this file.
            <input class="field max-w-xs my-3" name="confirmation" required pattern="DELETE" autocomplete="off"></label>
          <button class="button-danger">Delete forever</button>
        </form></details></article>`,
            )
            .join('')}</div>`
        : '<div class="empty-state">Trash is empty.</div>'
    }`;
}
