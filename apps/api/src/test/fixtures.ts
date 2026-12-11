import PDFDocument from 'pdfkit';
import JSZip from 'jszip';

/** A small but structurally valid one-page PDF containing `text`. */
export function makePdf(text: string): Buffer {
  const esc = text.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = `BT /F1 12 Tf 72 720 Td (${esc}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

export type DocxPart =
  | string
  | { heading: string; level?: number }
  | { table: string[][] }
  /** Body XML as-is, for structures the shorthand can't express (e.g. nested tables). */
  | { xml: string };

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const docxRun = (t: string) => `<w:r><w:t xml:space="preserve">${xmlEscape(t)}</w:t></w:r>`;

/** A minimal valid .docx: strings are paragraphs; headings and tables are supported. */
export async function makeDocx(parts: DocxPart[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
  );
  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
</w:styles>`,
  );
  const body = parts
    .map((part) => {
      if (typeof part === 'string') return `<w:p>${docxRun(part)}</w:p>`;
      if ('xml' in part) return part.xml;
      if ('heading' in part) {
        return `<w:p><w:pPr><w:pStyle w:val="Heading${part.level ?? 1}"/></w:pPr>${docxRun(part.heading)}</w:p>`;
      }
      const rows = part.table
        .map(
          (r) => `<w:tr>${r.map((c) => `<w:tc><w:p>${docxRun(c)}</w:p></w:tc>`).join('')}</w:tr>`,
        )
        .join('');
      return `<w:tbl>${rows}</w:tbl>`;
    })
    .join('');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

export type PdfSpec =
  | { kind: 'heading'; text: string; size?: number }
  | { kind: 'paragraph'; text: string }
  | { kind: 'table'; columns: number[]; rows: string[][]; align?: ('left' | 'right')[] }
  | { kind: 'pageBreak' }
  /** Two columns of prose side by side, as in a paper or newsletter. */
  | { kind: 'columns'; left: string; right: string };

/**
 * Builds a realistic PDF with pdfkit: A4 pages with a running header and a
 * "Page N" footer, headings, wrapped paragraphs and positioned table cells.
 */
export async function makeReportPdf(
  spec: PdfSpec[],
  opts: { header?: string } = {},
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 72, bottom: 72, left: 72, right: 72 },
    bufferPages: true,
  });
  const chunks: Buffer[] = [];
  doc.on('data', (b: Buffer) => chunks.push(b));
  const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
  const bottom = doc.page.height - 90;
  let y = 90;
  const ensure = (h: number) => {
    if (y + h > bottom) {
      doc.addPage();
      y = 90;
    }
  };

  for (const item of spec) {
    if (item.kind === 'pageBreak') {
      doc.addPage();
      y = 90;
    } else if (item.kind === 'heading') {
      const size = item.size ?? 18;
      ensure(size * 2);
      doc.font('Helvetica-Bold').fontSize(size).text(item.text, 72, y, { lineBreak: false });
      y += size * 1.8;
    } else if (item.kind === 'columns') {
      doc.font('Helvetica').fontSize(10);
      const width = 215;
      const h = Math.max(
        doc.heightOfString(item.left, { width }),
        doc.heightOfString(item.right, { width }),
      );
      ensure(h + 10);
      doc.text(item.left, 72, y, { width });
      doc.text(item.right, 72 + width + 20, y, { width });
      y += h + 12;
    } else if (item.kind === 'paragraph') {
      doc.font('Helvetica').fontSize(11);
      const h = doc.heightOfString(item.text, { width: 450 });
      ensure(h + 10);
      doc.text(item.text, 72, y, { width: 450 });
      y += h + 12;
    } else {
      doc.font('Helvetica').fontSize(10);
      for (const row of item.rows) {
        const heights = row.map((cell, c) =>
          doc.heightOfString(cell, { width: colWidth(item.columns, c) - 8 }),
        );
        const h = Math.max(...heights);
        ensure(h + 4);
        row.forEach((cell, c) => {
          const align = item.align?.[c] ?? 'left';
          doc.text(cell, item.columns[c]!, y, { width: colWidth(item.columns, c) - 8, align });
        });
        y += h + 4;
      }
      y += 10;
    }
  }

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.font('Helvetica').fontSize(8);
    if (opts.header) doc.text(opts.header, 72, 40, { lineBreak: false });
    doc.text(`Page ${i + 1}`, 72, doc.page.height - 50, { lineBreak: false });
  }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

function colWidth(columns: number[], c: number): number {
  return (columns[c + 1] ?? 523) - columns[c]!;
}

/** A PDF whose pages have only vector graphics: what a scan looks like to a text extractor. */
export async function makeScannedPdf(pages = 3): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4' });
  const chunks: Buffer[] = [];
  doc.on('data', (b: Buffer) => chunks.push(b));
  const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
  for (let i = 0; i < pages; i++) {
    if (i > 0) doc.addPage();
    doc.rect(72, 72, 400, 600).fill('#ddd');
  }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
