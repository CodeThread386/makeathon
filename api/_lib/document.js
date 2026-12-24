// Fetches a team's Google Drive / Docs / Slides document on the server and hands the OC a copy with no owner,
// link, file name, author details or comments attached. Only PDFs (and Google's own Docs and Slides, exported
// as PDF) can be cleaned like that, so anything else is refused.
import { PDFDocument, PDFName } from 'pdf-lib';
import { HttpError } from './http.js';

const MAX_BYTES = 20 * 1024 * 1024;

// The download address for a Google link, built from the file id alone so nothing else is ever fetched.
export function downloadUrl(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const id = (/\/d\/([\w-]{15,})/.exec(u.pathname) || [])[1] || (/^[\w-]{15,}$/.test(u.searchParams.get('id') || '') ? u.searchParams.get('id') : null);
  if (!id) return null;
  if (u.hostname === 'drive.google.com') return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  if (u.hostname !== 'docs.google.com') return null;
  if (u.pathname.startsWith('/document/')) return `https://docs.google.com/document/d/${id}/export?format=pdf`;
  if (u.pathname.startsWith('/presentation/')) return `https://docs.google.com/presentation/d/${id}/export/pdf`;
  if (u.pathname.startsWith('/spreadsheets/')) return `https://docs.google.com/spreadsheets/d/${id}/export?format=pdf`;
  return null;
}

export async function anonymousPdf(link) {
  const url = downloadUrl(link);
  if (!url) throw new HttpError(415, 'This document is not on Google Drive, so it cannot be shown without giving the team away. Ask an admin about it.');
  let bytes;
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new HttpError(413, 'This document is too large to show here. Ask an admin about it.');
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new HttpError(413, 'This document is too large to show here. Ask an admin about it.');
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'The document could not be downloaded. The team may not have shared it with "anyone with the link".');
  }
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new HttpError(415, 'This document is not a PDF, or it is not shared with "anyone with the link". Ask an admin about it.');
  }
  try {
    // copying the pages into a new file leaves the title, author and other file details behind
    const source = await PDFDocument.load(bytes);
    const clean = await PDFDocument.create();
    for (const page of await clean.copyPages(source, source.getPageIndices())) {
      page.node.delete(PDFName.of('Annots')); // comments carry their writer's name, links can carry a profile
      page.node.delete(PDFName.of('Metadata'));
      clean.addPage(page);
    }
    return Buffer.from(await clean.save());
  } catch {
    throw new HttpError(415, 'This PDF is protected or damaged, so it cannot be shown anonymously. Ask an admin about it.');
  }
}
