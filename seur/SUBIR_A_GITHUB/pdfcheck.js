const crypto = require("crypto");
const zlib = require("zlib");

const EDITOR_SOFTWARE_PATTERNS = [
  { regex: /adobe\s*photoshop/i, label: "Adobe Photoshop" },
  { regex: /canva/i, label: "Canva" },
  { regex: /adobe\s*illustrator/i, label: "Adobe Illustrator" },
  { regex: /adobe\s*indesign/i, label: "Adobe InDesign" },
  { regex: /adobe\s*acrobat/i, label: "Adobe Acrobat (editor)" },
  { regex: /ilovepdf/i, label: "iLovePDF" },
  { regex: /smallpdf/i, label: "Smallpdf" },
  { regex: /sejda/i, label: "Sejda PDF" },
  { regex: /pdfescape/i, label: "PDFescape" },
  { regex: /pdf24/i, label: "PDF24" },
  { regex: /foxit/i, label: "Foxit PDF Editor" },
  { regex: /nitro\s*pro|nitro\s*pdf/i, label: "Nitro PDF" },
  { regex: /wondershare|pdfelement/i, label: "PDFelement" },
  { regex: /soda\s*pdf/i, label: "Soda PDF" },
  { regex: /libreoffice|openoffice/i, label: "LibreOffice/OpenOffice" },
  { regex: /microsoft\s*(word|excel|powerpoint|office)/i, label: "Microsoft Office" },
  { regex: /google\s*docs/i, label: "Google Docs" },
  { regex: /apple\s*pages|preview|quartz\s*pdfcontext/i, label: "macOS Preview / Pages" },
  { regex: /\bgimp\b/i, label: "GIMP" },
  { regex: /\bfigma\b/i, label: "Figma" },
  { regex: /inkscape/i, label: "Inkscape" },
  { regex: /coreldraw/i, label: "CorelDRAW" },
  { regex: /camscanner/i, label: "CamScanner" },
  { regex: /pdf-xchange/i, label: "PDF-XChange Editor" },
  { regex: /master\s*pdf\s*editor/i, label: "Master PDF Editor" },
  { regex: /pdfcandy/i, label: "PDF Candy" }
];

const LEGIT_GENERATOR_PATTERNS = [
  /tcpdf/i,
  /fpdf/i,
  /mpdf/i,
  /dompdf/i,
  /reportlab/i,
  /itext/i,
  /pdfkit/i,
  /puppeteer|headlesschrome|skia\/pdf/i,
  /wkhtmltopdf/i,
  /weasyprint/i,
  /pdfsharp|questpdf|openpdf|flying\s*saucer|apache\s*fop/i,
  /fourvenues|enterticket|eventbrite|fever|ticketmaster|xceed|dice|nyxell|bclever/i
];

function decodePdfLiteralString(raw) {
  if (!raw) return "";
  let str = String(raw).trim();
  if (str.startsWith("(") && str.endsWith(")")) {
    str = str.slice(1, -1);
  }
  // Handle UTF-16BE BOM (\xFE\xFF)
  if (str.length >= 2 && str.charCodeAt(0) === 0xfe && str.charCodeAt(1) === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < str.length; i += 2) {
      out += String.fromCharCode((str.charCodeAt(i) << 8) | str.charCodeAt(i + 1));
    }
    return out.replace(/\0/g, "").trim();
  }
  return str
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\n/g, " ")
    .replace(/\\r/g, " ")
    .replace(/\0/g, "")
    .trim();
}

function decodePdfHexString(hex) {
  const clean = String(hex || "").replace(/[^0-9a-fA-F]/g, "");
  if (!clean) return "";
  const buf = Buffer.from(clean.length % 2 === 0 ? clean : `${clean}0`, "hex");
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < buf.length; i += 2) {
      out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
    }
    return out.replace(/\0/g, "").trim();
  }
  return buf.toString("latin1").replace(/\0/g, "").trim();
}

function extractPdfField(latin1Text, fieldName) {
  const literalRegex = new RegExp(`/${fieldName}\\s*\\(((?:\\\\.|[^\\\\)])*)\\)`);
  const literalMatch = latin1Text.match(literalRegex);
  if (literalMatch) return decodePdfLiteralString(literalMatch[1]);

  const hexRegex = new RegExp(`/${fieldName}\\s*<([0-9a-fA-F\\s]+)>`);
  const hexMatch = latin1Text.match(hexRegex);
  if (hexMatch) return decodePdfHexString(hexMatch[1]);

  return "";
}

function extractXmpField(latin1Text, tagName) {
  const rx = new RegExp(`<${tagName}[^>]*>([^<]+)</${tagName}>`, "i");
  const match = latin1Text.match(rx);
  return match ? match[1].trim() : "";
}

function parsePdfDate(dateStr) {
  if (!dateStr) return null;
  const s = String(dateStr).trim();

  // Standard PDF date: D:YYYYMMDDHHmmSS...
  const pdfMatch = s.match(/^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (pdfMatch) {
    const year = Number(pdfMatch[1]);
    const month = Number(pdfMatch[2] || 1) - 1;
    const day = Number(pdfMatch[3] || 1);
    const hour = Number(pdfMatch[4] || 0);
    const min = Number(pdfMatch[5] || 0);
    const sec = Number(pdfMatch[6] || 0);
    const ts = Date.UTC(year, month, day, hour, min, sec);
    return Number.isNaN(ts) ? null : ts;
  }

  // ISO date from XMP
  const isoTs = Date.parse(s);
  return Number.isNaN(isoTs) ? null : isoTs;
}

/**
 * Extracts and decompresses PDF streams to inspect drawing operators
 * (image placements, QR overlaps, whiteout rectangles, text presence).
 */
function extractContentStreams(buffer) {
  const latin1 = buffer.toString("latin1");
  const streams = [];
  let cursor = 0;

  while (cursor < latin1.length) {
    const streamIdx = latin1.indexOf("stream", cursor);
    if (streamIdx === -1) break;

    const dictStart = Math.max(0, streamIdx - 400);
    const dictSlice = latin1.slice(dictStart, streamIdx);

    // Skip image/font binary streams — we only want page/form content streams
    const isImageStream = /\/Subtype\s*\/Image\b/.test(dictSlice);
    const isFontStream = /\/Subtype\s*\/(Type1C|CIDFontType0C|OpenType)\b/.test(dictSlice) || /\/Length1\b/.test(dictSlice);

    let dataStart = streamIdx + 6;
    if (latin1[dataStart] === "\r" && latin1[dataStart + 1] === "\n") {
      dataStart += 2;
    } else if (latin1[dataStart] === "\n" || latin1[dataStart] === "\r") {
      dataStart += 1;
    } else {
      cursor = streamIdx + 6;
      continue;
    }

    const endStreamIdx = latin1.indexOf("endstream", dataStart);
    if (endStreamIdx === -1) break;

    cursor = endStreamIdx + 9;

    if (isImageStream || isFontStream) continue;

    const rawBytes = buffer.subarray(dataStart, endStreamIdx);
    const isFlate = /\/Filter\s*(\[\s*)?\/FlateDecode\b/.test(dictSlice);

    let decoded = "";
    if (isFlate) {
      try {
        decoded = zlib.inflateSync(rawBytes).toString("latin1");
      } catch (_) {
        try {
          decoded = zlib.inflateRawSync(rawBytes).toString("latin1");
        } catch (__) {
          continue;
        }
      }
    } else {
      decoded = rawBytes.toString("latin1");
    }

    // Only keep streams that look like PDF drawing content
    if (/\b(BT|Do|re|cm|Tf|Tj|TJ)\b/.test(decoded)) {
      streams.push(decoded);
    }
  }

  return streams;
}

function boxesOverlapRatio(a, b) {
  const xOverlap = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
  const yOverlap = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const interArea = xOverlap * yOverlap;
  if (interArea <= 0) return 0;

  const areaA = Math.max(1, (a.x2 - a.x1) * (a.y2 - a.y1));
  const areaB = Math.max(1, (b.x2 - b.x1) * (b.y2 - b.y1));
  return interArea / Math.min(areaA, areaB);
}

/**
 * Inspects decompressed content streams for:
 * 1) Square image (QR) drawn overlapping another image/QR (QR suplantado)
 * 2) White filled rectangles drawn over text/images (tapar datos originales)
 * 3) Text operator presence (detecting pure rasterized screenshot-to-PDF)
 */
function inspectDrawingStreams(streams) {
  let textBlockCount = 0;
  let totalImageDraws = 0;
  let squareImageOverlaps = 0;
  let whiteoutOverlayCount = 0;

  for (const content of streams) {
    const btMatches = content.match(/\bBT\b/g);
    if (btMatches) textBlockCount += btMatches.length;

    // Track drawn image bounding boxes via `a b c d e f cm ... /Name Do`
    const drawnBoxes = [];
    const imgDrawRegex = /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+cm[\s\S]{0,120}?\/([A-Za-z0-9_.-]+)\s+Do\b/g;
    let m;
    while ((m = imgDrawRegex.exec(content)) !== null) {
      const a = Math.abs(parseFloat(m[1]));
      const d = Math.abs(parseFloat(m[4]));
      const e = parseFloat(m[5]);
      const f = parseFloat(m[6]);
      if (a > 10 && d > 10) {
        totalImageDraws += 1;
        const aspect = a / d;
        const isSquare = aspect >= 0.82 && aspect <= 1.22;
        drawnBoxes.push({
          name: m[7],
          x1: e,
          y1: f,
          x2: e + a,
          y2: f + d,
          w: a,
          h: d,
          isSquare
        });
      }
    }

    // Check if a later square image (typical QR) overlaps an earlier image significantly
    for (let i = 0; i < drawnBoxes.length; i++) {
      for (let j = i + 1; j < drawnBoxes.length; j++) {
        const earlier = drawnBoxes[i];
        const later = drawnBoxes[j];
        if (!later.isSquare) continue;
        // Skip huge background images (e.g. > 500pt wide) unless both are QR-sized
        const ratio = boxesOverlapRatio(earlier, later);
        const bothQrSized =
          earlier.isSquare &&
          earlier.w >= 40 && earlier.w <= 320 &&
          later.w >= 40 && later.w <= 320;

        if (bothQrSized && ratio >= 0.4) {
          squareImageOverlaps += 1;
        }
      }
    }

    // Check for white filled rectangles drawn AFTER text or images (classic whiteout edit)
    const firstContentIdx = content.search(/\b(BT|Do)\b/);
    if (firstContentIdx !== -1) {
      const afterFirst = content.slice(firstContentIdx);
      const whiteRectRegex = /(?:1(?:\.0+)?\s+1(?:\.0+)?\s+1(?:\.0+)?\s+rg|1(?:\.0+)?\s+g)[\s\S]{0,80}?(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+re\s+(?:f|f\*|B)\b/g;
      let wm;
      while ((wm = whiteRectRegex.exec(afterFirst)) !== null) {
        const w = Math.abs(parseFloat(wm[3]));
        const h = Math.abs(parseFloat(wm[4]));
        // Ignore tiny 1px lines or full-page backgrounds (>550x750)
        if (w >= 25 && h >= 10 && !(w > 540 && h > 740)) {
          whiteoutOverlayCount += 1;
        }
      }
    }
  }

  return {
    textBlockCount,
    totalImageDraws,
    squareImageOverlaps,
    whiteoutOverlayCount
  };
}

/**
 * Full forensic inspection of a ticket PDF buffer.
 */
function analyzeTicketPdf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 100) {
    return {
      isValidPdf: false,
      verdict: "RECHAZADO",
      emoji: "🔴",
      riskScore: 100,
      redFlags: ["Archivo vacío o corrupto"],
      warnings: [],
      positives: [],
      metadata: {}
    };
  }

  const header = buffer.subarray(0, 10).toString("latin1");
  if (!header.startsWith("%PDF-")) {
    return {
      isValidPdf: false,
      verdict: "RECHAZADO",
      emoji: "🔴",
      riskScore: 100,
      redFlags: ["No es un PDF real (cabecera inválida)"],
      warnings: [],
      positives: [],
      metadata: {}
    };
  }

  const latin1 = buffer.toString("latin1");
  const redFlags = [];
  const warnings = [];
  const positives = [];
  let riskScore = 0;

  // 1. Metadata extraction (Info dict + XMP)
  const producer = extractPdfField(latin1, "Producer") || extractXmpField(latin1, "pdf:Producer");
  const creator = extractPdfField(latin1, "Creator") || extractXmpField(latin1, "xmp:CreatorTool");
  const creationRaw = extractPdfField(latin1, "CreationDate") || extractXmpField(latin1, "xmp:CreateDate");
  const modRaw = extractPdfField(latin1, "ModDate") || extractXmpField(latin1, "xmp:ModifyDate");
  const softwareCombined = `${producer} ${creator}`.trim();

  // 2. Check for known manual editing / forgery software
  const matchedEditors = [];
  for (const item of EDITOR_SOFTWARE_PATTERNS) {
    if (item.regex.test(softwareCombined)) {
      matchedEditors.push(item.label);
    }
  }
  if (matchedEditors.length > 0) {
    riskScore += 55;
    redFlags.push(`Editado con *${matchedEditors.join(", ")}*`);
  } else if (LEGIT_GENERATOR_PATTERNS.some((rx) => rx.test(softwareCombined))) {
    positives.push(`Generador estándar (${producer || creator})`);
  } else if (!softwareCombined) {
    riskScore += 15;
    warnings.push("Metadatos eliminados o vacíos");
  }

  // 3. CreationDate vs ModDate mismatch
  const createdTs = parsePdfDate(creationRaw);
  const modTs = parsePdfDate(modRaw);
  if (createdTs && modTs && modTs - createdTs > 60 * 1000) {
    riskScore += 40;
    redFlags.push("Fecha de modificación posterior a la creación");
  }

  // 4. Incremental updates (multiple %%EOF or /Prev pointers)
  const eofMatches = latin1.match(/%%EOF/g) || [];
  const isLinearized = /\/Linearized\b/.test(latin1.slice(0, 1024));
  const expectedMaxEof = isLinearized ? 2 : 1;
  const hasPrevXref = /\/Prev\s+\d+/.test(latin1);

  if (eofMatches.length > expectedMaxEof) {
    riskScore += 35;
    redFlags.push(`PDF re-guardado/modificado (${eofMatches.length} revisiones %%EOF)`);
  } else if (hasPrevXref && !isLinearized) {
    riskScore += 30;
    redFlags.push("Contiene actualización incremental (/Prev)");
  } else {
    positives.push("Sin revisiones incrementales");
  }

  // 5. Suspicious annotations / stamps / overlays (pasted QR or edited text boxes)
  const annotSubtypes = [];
  if (/\/Subtype\s*\/Stamp\b/.test(latin1)) annotSubtypes.push("sello/imagen pegada");
  if (/\/Subtype\s*\/FreeText\b/.test(latin1)) annotSubtypes.push("texto superpuesto");
  if (/\/Subtype\s*\/Redact\b/.test(latin1)) annotSubtypes.push("censura/redacción");
  if (/\/Subtype\s*\/(Square|Ink|Polygon)\b/.test(latin1)) annotSubtypes.push("forma dibujada encima");

  if (annotSubtypes.length > 0) {
    riskScore += 55;
    redFlags.push(`Capas/anotaciones superpuestas (${annotSubtypes.join(", ")})`);
  }

  // 6. Encryption check
  const isEncrypted = /\/Encrypt\b/.test(latin1);
  if (isEncrypted) {
    riskScore += 20;
    warnings.push("PDF cifrado (oculta parte del contenido)");
  }

  // 7. Deep stream inspection (QR overlaps, whiteout rectangles, rasterized screenshot PDF)
  const imageObjCount = (latin1.match(/\/Subtype\s*\/Image\b/g) || []).length;
  const streams = extractContentStreams(buffer);
  const drawing = inspectDrawingStreams(streams);

  if (drawing.squareImageOverlaps > 0) {
    riskScore += 60;
    redFlags.push("Posible QR suplantado (imagen cuadrada superpuesta sobre otra)");
  }

  if (drawing.whiteoutOverlayCount > 0) {
    riskScore += 45;
    redFlags.push(`Rectángulo blanco tapando contenido (${drawing.whiteoutOverlayCount})`);
  }

  if (!isEncrypted && streams.length > 0 && drawing.textBlockCount === 0 && imageObjCount >= 1) {
    riskScore += 35;
    redFlags.push("PDF sin texto real (captura/imagen convertida a PDF)");
  }

  riskScore = Math.min(100, Math.max(0, riskScore));

  let verdict = "LIMPIO";
  let emoji = "🟢";
  if (riskScore >= 65) {
    verdict = "RECHAZADO";
    emoji = "🔴";
  } else if (riskScore >= 30) {
    verdict = "SOSPECHOSO";
    emoji = "🟡";
  }

  return {
    isValidPdf: true,
    verdict,
    emoji,
    riskScore,
    redFlags,
    warnings,
    positives,
    metadata: {
      producer,
      creator,
      eofCount: eofMatches.length,
      imageObjCount,
      textBlockCount: drawing.textBlockCount
    }
  };
}

function extractRawImageStreamHashes(buffer) {
  const latin1 = buffer.toString("latin1");
  const hashes = [];
  let cursor = 0;

  while (cursor < latin1.length) {
    const streamIdx = latin1.indexOf("stream", cursor);
    if (streamIdx === -1) break;

    const dictStart = Math.max(0, streamIdx - 400);
    const dictSlice = latin1.slice(dictStart, streamIdx);
    const isImageStream = /\/Subtype\s*\/Image\b/.test(dictSlice);

    let dataStart = streamIdx + 6;
    if (latin1[dataStart] === "\r" && latin1[dataStart + 1] === "\n") dataStart += 2;
    else if (latin1[dataStart] === "\n" || latin1[dataStart] === "\r") dataStart += 1;
    else {
      cursor = streamIdx + 6;
      continue;
    }

    const endStreamIdx = latin1.indexOf("endstream", dataStart);
    if (endStreamIdx === -1) break;
    cursor = endStreamIdx + 9;

    if (!isImageStream) continue;
    const rawBytes = buffer.subarray(dataStart, endStreamIdx);
    if (rawBytes.length >= 64) {
      hashes.push(crypto.createHash("sha256").update(rawBytes).digest("hex"));
    }
  }

  return hashes;
}

function extractNormalizedTextFromStreams(streams) {
  const chunks = [];
  for (const content of streams) {
    // Match literal PDF text strings `(text) Tj` and arrays `[(a) -10 (b)] TJ`
    const literalMatches = content.match(/\((?:\\.|[^\\)])*\)/g);
    if (literalMatches) {
      for (const m of literalMatches) {
        const clean = decodePdfLiteralString(m);
        if (clean) chunks.push(clean);
      }
    }
  }
  return chunks.join(" ").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Computes a 3-layer fingerprint to uniquely identify a ticket PDF:
 * 1) fileHash: exact SHA-256 of the raw PDF bytes
 * 2) textHash: SHA-256 of all extracted text (ticket ID, locator, name, seat)
 * 3) imagesCombinedHash: SHA-256 of all embedded image streams (includes QR code)
 */
function computePdfFingerprint(buffer) {
  const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");

  const streams = extractContentStreams(buffer);
  const normalizedText = extractNormalizedTextFromStreams(streams);
  const textHash = normalizedText.length >= 12
    ? crypto.createHash("sha256").update(Buffer.from(normalizedText, "utf8")).digest("hex")
    : "";

  const imgHashes = extractRawImageStreamHashes(buffer);
  const imagesCombinedHash = imgHashes.length > 0
    ? crypto.createHash("sha256").update(imgHashes.sort().join("|")).digest("hex")
    : "";

  return {
    fileHash,
    textHash,
    imagesCombinedHash
  };
}

function formatPdfCheckShort(result) {
  const issues = [...result.redFlags, ...result.warnings];
  if (issues.length === 0) {
    return `📄 PDF: ${result.emoji} *${result.verdict}* (0/100)`;
  }
  return `📄 PDF: ${result.emoji} *${result.verdict}* (${result.riskScore}/100) — ${issues.slice(0, 3).join(" · ")}`;
}

module.exports = {
  analyzeTicketPdf,
  computePdfFingerprint,
  formatPdfCheckShort
};
