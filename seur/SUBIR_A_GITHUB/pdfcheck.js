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
  const title = extractPdfField(latin1, "Title") || extractXmpField(latin1, "dc:title");
  const subject = extractPdfField(latin1, "Subject") || extractXmpField(latin1, "dc:description");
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

  const eventInfo = extractTicketEventDetails(buffer, streams, { title, subject });

  return {
    isValidPdf: true,
    verdict,
    emoji,
    riskScore,
    redFlags,
    warnings,
    positives,
    eventInfo,
    metadata: {
      producer,
      creator,
      title,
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

function decodeUnicodeHexValue(hexStr) {
  const clean = String(hexStr || "").replace(/[^0-9a-fA-F]/g, "");
  if (!clean) return "";
  if (clean.length <= 4) {
    const code = parseInt(clean, 16);
    if (!Number.isNaN(code) && code >= 0x20) return String.fromCharCode(code);
    return "";
  }
  let out = "";
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const code = parseInt(clean.slice(i, i + 4), 16);
    if (!Number.isNaN(code) && code >= 0x20) out += String.fromCharCode(code);
  }
  return out;
}

/**
 * Parses /ToUnicode CMap streams in the PDF so CID/Identity-H hex-encoded text
 * (used by Chrome/Puppeteer, TCPDF, DOMPDF, Fourvenues, Enterticket, etc.) decodes cleanly.
 */
function extractToUnicodeMap(buffer) {
  const latin1 = buffer.toString("latin1");
  const cmap = new Map();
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

    if (isImageStream) continue;

    const rawBytes = buffer.subarray(dataStart, endStreamIdx);
    const isFlate = /\/Filter\s*(\[\s*)?\/FlateDecode\b/.test(dictSlice);

    let text = "";
    if (isFlate) {
      try {
        text = zlib.inflateSync(rawBytes).toString("latin1");
      } catch (_) {
        try {
          text = zlib.inflateRawSync(rawBytes).toString("latin1");
        } catch (__) {
          continue;
        }
      }
    } else {
      text = rawBytes.toString("latin1");
    }

    if (!text.includes("beginbfchar") && !text.includes("beginbfrange")) continue;

    // Parse beginbfchar ... endbfchar
    const bfcharBlocks = text.match(/beginbfchar[\s\S]*?endbfchar/g) || [];
    for (const block of bfcharBlocks) {
      const pairRx = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      let m;
      while ((m = pairRx.exec(block)) !== null) {
        const src = m[1].toUpperCase();
        const dst = decodeUnicodeHexValue(m[2]);
        if (dst && !cmap.has(src)) {
          cmap.set(src, dst);
        }
      }
    }

    // Parse beginbfrange ... endbfrange
    const bfrangeBlocks = text.match(/beginbfrange[\s\S]*?endbfrange/g) || [];
    for (const block of bfrangeBlocks) {
      const rangeRx = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/g;
      let m;
      while ((m = rangeRx.exec(block)) !== null) {
        const startCode = parseInt(m[1], 16);
        const endCode = parseInt(m[2], 16);
        const keyLen = m[1].length;
        if (Number.isNaN(startCode) || Number.isNaN(endCode) || endCode - startCode > 512) continue;

        if (m[3]) {
          let dstCode = parseInt(m[3], 16);
          if (Number.isNaN(dstCode)) continue;
          for (let code = startCode; code <= endCode; code++, dstCode++) {
            const k = code.toString(16).toUpperCase().padStart(keyLen, "0");
            if (!cmap.has(k) && dstCode >= 0x20) {
              cmap.set(k, String.fromCharCode(dstCode));
            }
          }
        } else if (m[4]) {
          const items = m[4].match(/<([0-9a-fA-F]+)>/g) || [];
          for (let i = 0; i < items.length && startCode + i <= endCode; i++) {
            const k = (startCode + i).toString(16).toUpperCase().padStart(keyLen, "0");
            const val = decodeUnicodeHexValue(items[i].slice(1, -1));
            if (val && !cmap.has(k)) {
              cmap.set(k, val);
            }
          }
        }
      }
    }
  }

  return cmap;
}

function decodeHexTextWithCmap(hexRaw, cmap) {
  const clean = String(hexRaw || "").replace(/[^0-9a-fA-F]/g, "").toUpperCase();
  if (!clean || clean.length < 2) return "";

  // Try 4-hex-digit CID lookup first if cmap has entries
  if (cmap && cmap.size > 0 && clean.length % 4 === 0) {
    let out = "";
    let hits = 0;
    const total = clean.length / 4;
    for (let i = 0; i < clean.length; i += 4) {
      const chunk = clean.slice(i, i + 4);
      if (cmap.has(chunk)) {
        out += cmap.get(chunk);
        hits++;
      } else {
        const code = parseInt(chunk, 16);
        if (code >= 0x20 && code <= 0xff) out += String.fromCharCode(code);
      }
    }
    if (hits > 0 && hits >= total * 0.4) return out;
  }

  // Try 2-hex-digit lookup
  if (cmap && cmap.size > 0 && clean.length % 2 === 0) {
    let out = "";
    let hits = 0;
    const total = clean.length / 2;
    for (let i = 0; i < clean.length; i += 2) {
      const chunk = clean.slice(i, i + 2);
      if (cmap.has(chunk)) {
        out += cmap.get(chunk);
        hits++;
      }
    }
    if (hits > 0 && hits >= total * 0.4) return out;
  }

  // Fallback: direct Latin-1 / UTF-16BE decoding
  return decodePdfHexString(clean);
}

function cleanExtractedLine(raw) {
  return String(raw || "")
    .replace(/[\x00-\x1F\x7F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isReadableLine(line) {
  if (!line || line.length < 2) return false;
  const printable = (line.match(/[A-Za-zÀ-ÿ0-9.,:;!?@#%&()\/\-+€$'"\s]/g) || []).length;
  return printable / line.length >= 0.78;
}

/**
 * Extracts readable text lines (in visual/stream order) from PDF content streams.
 */
function extractTextLinesFromStreams(buffer, streams) {
  const cmap = extractToUnicodeMap(buffer);
  const lines = [];

  for (const content of streams) {
    const btRegex = /\bBT\b([\s\S]*?)\bET\b/g;
    let btMatch;
    while ((btMatch = btRegex.exec(content)) !== null) {
      const block = btMatch[1];
      let currentLine = "";

      const flushLine = () => {
        const cleaned = cleanExtractedLine(currentLine);
        if (cleaned && isReadableLine(cleaned)) {
          lines.push(cleaned);
        }
        currentLine = "";
      };

      // Walk through text strings, TJ arrays, and line-break operators in order
      const tokenRx = /\[((?:[^\[\]]|\([^)]*\)|<[0-9a-fA-F\s]+>)*)\]\s*TJ|\(((?:\\.|[^\\)])*)\)\s*(?:Tj|'|")|<([0-9a-fA-F\s]+)>\s*(?:Tj|'|")|(?:^|[\s\r\n])(?:T\*|Td|TD|Tm)(?=[\s\r\n]|$)/g;
      let tm;
      while ((tm = tokenRx.exec(block)) !== null) {
        if (tm[1] !== undefined) {
          // TJ array
          const innerRx = /\(((?:\\.|[^\\)])*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g;
          let im;
          while ((im = innerRx.exec(tm[1])) !== null) {
            if (im[1] !== undefined) {
              currentLine += decodePdfLiteralString(im[1]);
            } else if (im[2] !== undefined) {
              currentLine += decodeHexTextWithCmap(im[2], cmap);
            } else if (im[3] !== undefined) {
              const kern = parseFloat(im[3]);
              if (kern <= -140) currentLine += " ";
            }
          }
        } else if (tm[2] !== undefined) {
          currentLine += decodePdfLiteralString(tm[2]);
        } else if (tm[3] !== undefined) {
          currentLine += decodeHexTextWithCmap(tm[3], cmap);
        } else {
          // Positioning / newline operator (T*, Td, TD, Tm)
          if (currentLine.trim()) flushLine();
        }
      }

      flushLine();
    }
  }

  // Deduplicate adjacent identical lines
  const deduped = [];
  for (const line of lines) {
    if (deduped.length === 0 || deduped[deduped.length - 1] !== line) {
      deduped.push(line);
    }
  }
  return deduped;
}

const GENERIC_TITLE_OR_LINE_RX = /^(entrada|entradas|ticket|tickets|e-?ticket|pase|invitaci[oó]n|localizador|c[oó]digo|code|qr|ref|referencia|pedido|orden|order|compra|comprador|titular|asistente|nombre|apellidos|dni|nif|nie|email|correo|tel[eé]fono|precio|importe|total|subtotal|iva|gastos|comisi[oó]n|condiciones|t[eé]rminos|aviso|legal|pol[ií]tica|acceso|puerta|sector|fila|asiento|zona|general|vip|pista|grada|consumici[oó]n|copa|copas|descarga|download|document|untitled|sin t[ií]tulo|fourvenues|enterticket|eventbrite|fever|ticketmaster|xceed|dice|nyxell|bclever|entradas\.com|el corte ingl[eé]s|seetickets|wegow|mutick|compralaentrada|imprime|presenta|escanea|v[aá]lida|v[aá]lido|prohibida|mayores de|edad|\+18|\+16)$/i;

const BOILERPLATE_SUBSTRING_RX = /(https?:\/\/|www\.|@|localizador|c[oó]digo\s*qr|codigo\s*de\s*barras|precio\s*:|total\s*:|iva\s+incluido|gastos\s+de\s+gesti[oó]n|condiciones\s+generales|no\s+se\s+admiten\s+devoluciones|prohibida\s+la\s+reventa|presenta\s+esta\s+entrada|imprime\s+esta|dni\s*\/?\s*nie|n[uú]mero\s+de\s+pedido|order\s*#|ticket\s*#|ref\s*:)/i;

const PURCHASE_DATE_CONTEXT_RX = /(compra|comprad|emitid|emisi[oó]n|pedido|orden|order|factura|nacimiento|birth|impreso|descarg)/i;

const SPANISH_MONTHS_RX = "(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|sept|oct|nov|dic|jan|apr|aug|dec|january|february|march|april|may|june|july|august|september|october|november|december)";
const SPANISH_WEEKDAYS_RX = "(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|lun|mar|mi[eé]|jue|vie|s[aá]b|dom|mon|tue|wed|thu|fri|sat|sun)";

const TEXTUAL_DATE_RX = new RegExp(
  `(?:${SPANISH_WEEKDAYS_RX}\\.?,?\\s+)?\\b(0?[1-9]|[12]\\d|3[01])\\s*(?:de\\s+|\\/|\\-|\\s)\\s*${SPANISH_MONTHS_RX}\\.?(?:\\s*(?:de\\s+|del\\s+|\\/|\\-|\\s)\\s*(20\\d{2}))?(?:\\s*(?:[-·•|,aA]|a\\s+las)?\\s*([01]?\\d|2[0-3]):[0-5]\\d(?:\\s*h)?)?`,
  "i"
);

const NUMERIC_DATE_RX = /\b(0?[1-9]|[12]\d|3[01])[\/\-.](0?[1-9]|1[0-2])[\/\-.](20\d{2}|\d{2})(?:\s*(?:[-·•|,aA]|a\s+las)?\s*([01]?\d|2[0-3]):[0-5]\d(?:\s*h)?)?\b/;
const ISO_DATE_RX = /\b(20\d{2})[\/\-](0?[1-9]|1[0-2])[\/\-](0?[1-9]|[12]\d|3[01])(?:\s+([01]?\d|2[0-3]):[0-5]\d)?\b/;

const LOCATION_LABEL_RX = /^(?:ubicaci[oó]n|lugar|recinto|sala|direcci[oó]n|venue|location|d[oó]nde|where|espacio|localizaci[oó]n|club|discoteca)\s*[:\-]?\s*(.*)$/i;
const VENUE_OR_ADDRESS_RX = /\b(?:C\/|Calle|Av\.?|Avda\.?|Avenida|Plaza|Pza\.?|Paseo|Carretera|Ctra\.?|Pol[ií]gono|Recinto\s+Ferial|Sala\s+[A-ZÀ-Ý]|Teatro\s+[A-ZÀ-Ý]|Estadio\s+[A-ZÀ-Ý]|Discoteca\s+[A-ZÀ-Ý]|Club\s+[A-ZÀ-Ý]|Pabell[oó]n\s+[A-ZÀ-Ý]|Auditorio\s+[A-ZÀ-Ý]|Palacio\s+de|IFEMA|WiZink|Movistar\s+Arena|Fabrik|Teatro\s+Kapital|Kapital|Sh[oô]ko|Shoko|Razzmatazz|Opium|Pacha|Bling\s+Bling|Joy\s+Eslava|La\s+Riviera|Fitz\s+Club|Lula\s+Club|Teatro\s+Barcel[oó]|Sala\s+Apolo|Marina\s+Beach|Mya|Spook|Uñas\s+Chung\s+Lee|Lab\s+Madrid|Mitty|Panda\s+Club|B12|Mon\s+Live|Sala\s+Marco\s+Aldany|Parque\s+del|Estadio\s+Santiago|Metropolitano)\b/i;

function trimField(val, maxLen = 90) {
  const cleaned = cleanExtractedLine(val)
    .replace(/^[:\-–—•·|]+\s*/, "")
    .replace(/\s*[:\-–—•·|]+$/, "")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trim()}…`;
}

/**
 * Extracts event name, event date, and event location (if present) from a ticket PDF.
 */
function extractTicketEventDetails(buffer, streams, metadata = {}) {
  const lines = extractTextLinesFromStreams(buffer, streams);
  let eventName = "";
  let eventDate = "";
  let eventLocation = "";

  // 1) Extract Event Date
  const dateCandidates = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const prevLine = i > 0 ? lines[i - 1] : "";
    const isPurchaseCtx = PURCHASE_DATE_CONTEXT_RX.test(line) || PURCHASE_DATE_CONTEXT_RX.test(prevLine);

    // Labeled date line (e.g. "Fecha: Sábado 15 de Marzo 2026 - 23:30")
    const labelMatch = line.match(/^(?:fecha(?:\s+del\s+evento)?|date|d[ií]a|cu[aá]ndo|when)\s*[:\-]?\s*(.*)$/i);
    if (labelMatch) {
      const candidateText = labelMatch[1].trim() || (lines[i + 1] || "").trim();
      if (candidateText && (TEXTUAL_DATE_RX.test(candidateText) || NUMERIC_DATE_RX.test(candidateText) || ISO_DATE_RX.test(candidateText))) {
        dateCandidates.push({ text: trimField(candidateText, 65), priority: isPurchaseCtx ? 1 : 10 });
        continue;
      }
    }

    const textMatch = line.match(TEXTUAL_DATE_RX);
    if (textMatch) {
      dateCandidates.push({ text: trimField(textMatch[0], 65), priority: isPurchaseCtx ? 1 : 8 });
      continue;
    }

    const numMatch = line.match(NUMERIC_DATE_RX);
    if (numMatch) {
      dateCandidates.push({ text: trimField(numMatch[0], 45), priority: isPurchaseCtx ? 1 : 6 });
      continue;
    }

    const isoMatch = line.match(ISO_DATE_RX);
    if (isoMatch) {
      dateCandidates.push({ text: trimField(isoMatch[0], 45), priority: isPurchaseCtx ? 1 : 5 });
    }
  }

  if (dateCandidates.length > 0) {
    dateCandidates.sort((a, b) => b.priority - a.priority);
    eventDate = dateCandidates[0].text;
  }

  // 2) Extract Event Location
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const labelMatch = line.match(LOCATION_LABEL_RX);
    if (labelMatch) {
      const value = trimField(labelMatch[1] || (lines[i + 1] || ""), 90);
      if (value && value.length >= 3 && !GENERIC_TITLE_OR_LINE_RX.test(value) && !BOILERPLATE_SUBSTRING_RX.test(value)) {
        eventLocation = value;
        break;
      }
    }
  }

  if (!eventLocation) {
    for (const line of lines) {
      if (line.length < 4 || line.length > 120) continue;
      if (BOILERPLATE_SUBSTRING_RX.test(line)) continue;
      if (VENUE_OR_ADDRESS_RX.test(line)) {
        eventLocation = trimField(line, 90);
        break;
      }
    }
  }

  // 3) Extract Event Name
  // 3a. Explicit label (e.g. "Evento: UNIVERSIPARTY")
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const labelMatch = line.match(/^(?:evento|event|fiesta|concierto|festival|sesi[oó]n|show|espect[aá]culo)\s*[:\-]?\s*(.*)$/i);
    if (labelMatch) {
      const value = trimField(labelMatch[1] || (lines[i + 1] || ""), 90);
      if (value && value.length >= 3 && !GENERIC_TITLE_OR_LINE_RX.test(value) && !BOILERPLATE_SUBSTRING_RX.test(value)) {
        eventName = value;
        break;
      }
    }
  }

  // 3b. PDF /Title metadata if meaningful
  if (!eventName && metadata && metadata.title) {
    const cleanTitle = trimField(
      String(metadata.title)
        .replace(/\.pdf$/i, "")
        .replace(/^(?:entradas?|tickets?)\s*(?:para|for|-|:|\|)\s*/i, ""),
      90
    );
    if (
      cleanTitle.length >= 4 &&
      !GENERIC_TITLE_OR_LINE_RX.test(cleanTitle) &&
      !BOILERPLATE_SUBSTRING_RX.test(cleanTitle) &&
      !/^[\d_\-\s]+$/.test(cleanTitle)
    ) {
      eventName = cleanTitle;
    }
  }

  // 3c. First prominent non-boilerplate text line in the PDF
  if (!eventName) {
    for (const line of lines.slice(0, 25)) {
      const candidate = trimField(line, 90);
      if (candidate.length < 4 || candidate.length > 90) continue;
      if (GENERIC_TITLE_OR_LINE_RX.test(candidate)) continue;
      if (BOILERPLATE_SUBSTRING_RX.test(candidate)) continue;
      if (LOCATION_LABEL_RX.test(candidate)) continue;
      if (eventLocation && candidate.toLowerCase() === eventLocation.toLowerCase()) continue;
      if (eventDate && candidate.toLowerCase() === eventDate.toLowerCase()) continue;
      // Skip pure numbers, prices, codes like "AB123456" or "15,00 €"
      if (/^[\d\s.,€$£\/:\-]+$/.test(candidate)) continue;
      if (/^[A-Z0-9\-]{6,}$/.test(candidate) && /\d/.test(candidate) && !/\s/.test(candidate)) continue;
      // Skip lines that are just a date
      if (NUMERIC_DATE_RX.test(candidate) && candidate.length <= 22) continue;
      eventName = candidate;
      break;
    }
  }

const MONTH_NAME_TO_NUM = {
  enero: 0, ene: 0, january: 0, jan: 0,
  febrero: 1, feb: 1, february: 1,
  marzo: 2, mar: 2, march: 2,
  abril: 3, abr: 3, april: 3, apr: 3,
  mayo: 4, may: 4,
  junio: 5, jun: 5, june: 5,
  julio: 6, jul: 6, july: 6,
  agosto: 7, ago: 7, august: 7, aug: 7,
  septiembre: 8, setiembre: 8, sep: 8, sept: 8, september: 8,
  octubre: 9, oct: 9, october: 9,
  noviembre: 10, nov: 10, november: 10,
  diciembre: 11, dic: 11, december: 11, dec: 11
};

/**
 * Parses an extracted event date string (with explicit year) into UTC midnight timestamp.
 * Returns null if no explicit year or invalid date (to avoid false-positive expirations).
 */
function parseEventDateDayStart(dateText) {
  const s = String(dateText || "").trim();
  if (!s) return null;

  // 1) ISO date: YYYY-MM-DD or YYYY/MM/DD
  const isoM = s.match(/\b(20\d{2})[\/\-](0?[1-9]|1[0-2])[\/\-](0?[1-9]|[12]\d|3[01])\b/);
  if (isoM) {
    const year = Number(isoM[1]);
    const month = Number(isoM[2]) - 1;
    const day = Number(isoM[3]);
    return Date.UTC(year, month, day);
  }

  // 2) Numeric European date: DD/MM/YYYY or DD-MM-YY or DD.MM.YYYY
  const numM = s.match(/\b(0?[1-9]|[12]\d|3[01])[\/\-.](0?[1-9]|1[0-2])[\/\-.](20\d{2}|\d{2})\b/);
  if (numM) {
    const day = Number(numM[1]);
    const month = Number(numM[2]) - 1;
    const rawYear = Number(numM[3]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    if (year >= 2000 && year <= 2100) {
      return Date.UTC(year, month, day);
    }
  }

  // 3) Textual date with explicit year: "18 de Abril 2026", "10 dic 2025", etc.
  const textM = s.match(
    new RegExp(`\\b(0?[1-9]|[12]\\d|3[01])\\s*(?:de\\s+|\\/|\\-|\\s)\\s*(${SPANISH_MONTHS_RX})\\.?(?:\\s*(?:de\\s+|del\\s+|\\/|\\-|\\s)\\s*(20\\d{2}))\\b`, "i")
  );
  if (textM) {
    const day = Number(textM[1]);
    const monthKey = textM[2].toLowerCase().replace(/\.$/, "");
    const month = MONTH_NAME_TO_NUM[monthKey];
    const year = Number(textM[3]);
    if (month !== undefined && year >= 2000 && year <= 2100) {
      return Date.UTC(year, month, day);
    }
  }

  return null;
}

function isEventDateExpired(eventDateStr, nowDate = new Date()) {
  const eventDayUtc = parseEventDateDayStart(eventDateStr);
  if (eventDayUtc === null) return { eventDateTs: null, isExpired: false };

  // Compare day-only allowing TODAY and YESTERDAY (so tickets for last night's event sold at 2 AM next day are still valid!)
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const todayUtc = Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const yesterdayUtc = todayUtc - ONE_DAY_MS;
  return {
    eventDateTs: eventDayUtc,
    isExpired: eventDayUtc < yesterdayUtc
  };
}

  const { eventDateTs, isExpired } = isEventDateExpired(eventDate);

  return {
    eventName,
    eventDate,
    eventLocation,
    eventDateTs,
    isExpired
  };
}

function formatEventDetailsBlock(eventInfo) {
  if (!eventInfo || typeof eventInfo !== "object") return "";
  const lines = [];
  if (eventInfo.eventName) lines.push(`🎉 *Evento:* ${eventInfo.eventName}`);
  if (eventInfo.eventDate) lines.push(`📅 *Fecha:* ${eventInfo.eventDate}`);
  if (eventInfo.eventLocation) lines.push(`📍 *Ubicación:* ${eventInfo.eventLocation}`);
  return lines.join("\n");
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
  extractTicketEventDetails,
  formatEventDetailsBlock,
  formatPdfCheckShort
};
