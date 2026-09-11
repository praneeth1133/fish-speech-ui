/**
 * Client-side document text extraction.
 *
 * Runs entirely in the browser, so raw files never leave the device — only the
 * extracted plain text is sent to the API. The PDF and DOCX parsers are pulled
 * in with dynamic import() so they stay out of the initial page bundle and
 * never run during server rendering.
 */

export interface ExtractedDocument {
  name: string;
  text: string;
}

/**
 * Files larger than this are rejected before parsing. Parsing happens locally
 * so the limit is generous — it only guards against pathological inputs.
 */
const MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * Extract plain text from a user-supplied file. Supports PDF, DOCX and any
 * plain-text format (.txt, .md, .csv, …). Throws an Error whose message is
 * safe to show directly to the user.
 */
export async function extractDocumentText(
  file: File,
): Promise<ExtractedDocument> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(
      `"${file.name}" is too large (${(file.size / 1024 / 1024).toFixed(
        1,
      )} MB). The limit is 25 MB.`,
    );
  }

  const name = file.name.toLowerCase();
  let text: string;

  if (name.endsWith(".pdf")) {
    text = await extractPdf(file);
  } else if (name.endsWith(".docx")) {
    text = await extractDocx(file);
  } else if (name.endsWith(".doc")) {
    throw new Error(
      `Old-format .doc files can't be read. Save "${file.name}" as .docx or PDF and try again.`,
    );
  } else {
    // .txt, .md, .csv, .json, .log — anything else is treated as plain text.
    text = await file.text();
  }

  // Drop NUL bytes (binary opened as text) and trim surrounding whitespace.
  text = text.split(String.fromCharCode(0)).join("").trim();
  if (!text) {
    throw new Error(
      `Couldn't find any readable text in "${file.name}". If it's a scanned PDF, the pages are images with no text layer.`,
    );
  }
  return { name: file.name, text };
}

async function extractPdf(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  // Fetch the worker from a CDN at the exact version we installed, so the
  // bundler never has to special-case pdf.worker.
  pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  try {
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pages.push(
        content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" "),
      );
    }
    return pages.join("\n\n");
  } finally {
    await doc.destroy();
  }
}

async function extractDocx(file: File): Promise<string> {
  const { default: mammoth } = await import("mammoth");
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value;
}
