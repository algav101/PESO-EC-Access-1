import type JSZip from "jszip";

export const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const PACKAGE_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

// Exact photo slot geometry from the uploaded POBLACION sheet (landscape Folio 8.5" x 13", 6 photos/page):
// Photo columns: A (col 0), C (col 2), E (col 4) with width 50.5703125 (~372px = 3,543,300 EMU)
// Photo rows: row +6 (row 7) and row +8 (row 9) with height 212.65pt (~282px = 2,686,050 EMU)
export const SLOT_WIDTH_EMU = 3543300;
export const SLOT_HEIGHT_EMU = 2686050;
export const PHOTO_ROW_HEIGHT_PT = 212.65;
export const PHOTO_COL_WIDTH = 50.5703125;
export const SPACER_COL_WIDTH = 2.42578125;

export const CLIENT_EMBED_MANIFEST_FILE = "_peso_photo_manifest.json";

export type SupportedImageExtension = "png" | "jpeg" | "gif";

export interface ImageDimensions {
  width: number;
  height: number;
  extension: SupportedImageExtension;
}

export interface ManifestSlotEntry {
  photoId: string;
  colIdx: number;
  zeroBasedRow: number;
  descr: string;
}

export interface ManifestSheetEntry {
  sheetNum: number;
  slots: ManifestSlotEntry[];
}

export interface ClientEmbedManifest {
  version: 1;
  photoFitMode: "fill" | "contain";
  sheets: ManifestSheetEntry[];
}

export const escapeXml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/**
 * Pure Uint8Array/DataView image dimension parser (works identically in Node.js and browsers).
 */
export function parseImageDimensions(data: Uint8Array): ImageDimensions {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  // PNG: 89 50 4E 47 0D 0A 1A 0A ... IHDR
  if (
    data.length >= 24 &&
    data[0] === 137 &&
    data[1] === 80 &&
    data[2] === 78 &&
    data[3] === 71 &&
    data[4] === 13 &&
    data[5] === 10 &&
    data[6] === 26 &&
    data[7] === 10 &&
    data[12] === 73 &&
    data[13] === 72 &&
    data[14] === 68 &&
    data[15] === 82
  ) {
    return {
      width: view.getUint32(16, false),
      height: view.getUint32(20, false),
      extension: "png",
    };
  }

  // GIF87a / GIF89a
  if (
    data.length >= 10 &&
    data[0] === 71 &&
    data[1] === 73 &&
    data[2] === 70 &&
    data[3] === 56 &&
    (data[4] === 55 || data[4] === 57) &&
    data[5] === 97
  ) {
    return {
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
      extension: "gif",
    };
  }

  // JPEG: FF D8 ... SOF marker
  if (data.length > 4 && data[0] === 255 && data[1] === 216) {
    let offset = 2;
    while (offset + 4 <= data.length) {
      if (data[offset++] !== 255) break;
      while (offset < data.length && data[offset] === 255) offset++;
      if (offset >= data.length) break;
      const marker = data[offset++];
      if (marker === 217 || marker === 218) break;
      if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
      if (offset + 2 > data.length) break;
      const length = view.getUint16(offset, false);
      if (length < 2 || offset + length > data.length) break;
      if (
        (marker === 192 ||
          marker === 193 ||
          marker === 194 ||
          marker === 195 ||
          marker === 197 ||
          marker === 198 ||
          marker === 199 ||
          marker === 201 ||
          marker === 202 ||
          marker === 203 ||
          marker === 205 ||
          marker === 206 ||
          marker === 207) &&
        length >= 8
      ) {
        return {
          width: view.getUint16(offset + 5, false),
          height: view.getUint16(offset + 3, false),
          extension: "jpeg",
        };
      }
      offset += length;
    }
  }

  throw new Error("Invalid image data. Re-upload as JPG or PNG in Photos.");
}

export function buildOneCellPictureXml(params: {
  picId: number;
  relId: string;
  colIdx: number;
  zeroBasedRow: number;
  descr: string;
  size: { width: number; height: number };
  photoFitMode: "fill" | "contain";
}): string {
  const { picId, relId, colIdx, zeroBasedRow, descr, size, photoFitMode } = params;
  let cx = SLOT_WIDTH_EMU;
  let cy = SLOT_HEIGHT_EMU;
  let colOff = 0;
  let rowOff = 0;
  let picLocks = `<a:picLocks noChangeArrowheads="1"/>`;

  if (photoFitMode === "contain") {
    const scale = Math.min(SLOT_WIDTH_EMU / size.width, SLOT_HEIGHT_EMU / size.height);
    cx = Math.round(size.width * scale);
    cy = Math.round(size.height * scale);
    colOff = Math.round((SLOT_WIDTH_EMU - cx) / 2);
    rowOff = Math.round((SLOT_HEIGHT_EMU - cy) / 2);
    picLocks = `<a:picLocks noChangeAspect="1" noChangeArrowheads="1"/>`;
  }

  return (
    `<xdr:oneCellAnchor>` +
    `<xdr:from><xdr:col>${colIdx}</xdr:col><xdr:colOff>${colOff}</xdr:colOff><xdr:row>${zeroBasedRow}</xdr:row><xdr:rowOff>${rowOff}</xdr:rowOff></xdr:from>` +
    `<xdr:ext cx="${cx}" cy="${cy}"/>` +
    `<xdr:pic>` +
    `<xdr:nvPicPr><xdr:cNvPr id="${picId}" name="Picture ${picId}" descr="${escapeXml(descr)}"/><xdr:cNvPicPr>${picLocks}</xdr:cNvPicPr></xdr:nvPicPr>` +
    `<xdr:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
    `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>` +
    `</xdr:pic>` +
    `<xdr:clientData/>` +
    `</xdr:oneCellAnchor>`
  );
}

/**
 * Compact binary framing for batched photo binary transfer (zero base64 overhead).
 * Record layout: [uint32BE idLen][id utf8][uint8 extCode][uint32BE width][uint32BE height][uint32BE dataLen][raw bytes]
 * extCode: 1 = jpeg, 2 = png, 3 = gif
 */
export function encodePhotoBinaryRecord(
  id: string,
  dims: ImageDimensions,
  bytes: Uint8Array
): Uint8Array {
  const idBytes = new TextEncoder().encode(id);
  const extCode = dims.extension === "png" ? 2 : dims.extension === "gif" ? 3 : 1;
  const headerLen = 4 + idBytes.length + 1 + 4 + 4 + 4;
  const packet = new Uint8Array(headerLen + bytes.length);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);

  let offset = 0;
  view.setUint32(offset, idBytes.length, false);
  offset += 4;
  packet.set(idBytes, offset);
  offset += idBytes.length;
  packet[offset++] = extCode;
  view.setUint32(offset, dims.width, false);
  offset += 4;
  view.setUint32(offset, dims.height, false);
  offset += 4;
  view.setUint32(offset, bytes.length, false);
  offset += 4;
  packet.set(bytes, offset);

  return packet;
}

export interface DecodedPhotoBinary {
  id: string;
  extension: SupportedImageExtension;
  width: number;
  height: number;
  bytes: Uint8Array;
}

export function decodePhotoBinaryBatch(buffer: ArrayBuffer): DecodedPhotoBinary[] {
  const data = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder();
  const records: DecodedPhotoBinary[] = [];
  let offset = 0;

  while (offset + 4 <= data.length) {
    const idLen = view.getUint32(offset, false);
    offset += 4;
    if (offset + idLen + 13 > data.length) break;

    const id = decoder.decode(data.subarray(offset, offset + idLen));
    offset += idLen;

    const extCode = data[offset++];
    const extension: SupportedImageExtension = extCode === 2 ? "png" : extCode === 3 ? "gif" : "jpeg";

    const width = view.getUint32(offset, false);
    offset += 4;
    const height = view.getUint32(offset, false);
    offset += 4;
    const dataLen = view.getUint32(offset, false);
    offset += 4;

    if (offset + dataLen > data.length) break;
    // Copy into standalone Uint8Array so the combined batch buffer can be GC'd cleanly
    const bytes = data.slice(offset, offset + dataLen);
    offset += dataLen;

    if (width > 0 && height > 0 && bytes.length > 0) {
      records.push({ id, extension, width, height, bytes });
    }
  }

  return records;
}

export interface EmbeddedMediaMeta {
  imageFile: string;
  extension: SupportedImageExtension;
  width: number;
  height: number;
}

/**
 * Applies the photo drawings & relationships for a skeleton workbook using already-stored
 * media metadata (each photo stored once in xl/media/* with STORE compression).
 */
export async function finalizeSkeletonWorkbookWithPhotos(
  zip: JSZip,
  manifest: ClientEmbedManifest,
  mediaByPhotoId: Map<string, EmbeddedMediaMeta>
): Promise<{ embeddedSlots: number; skippedSlots: number }> {
  const usedExtensions = new Set<string>();
  const addedContentOverrides: string[] = [];
  let embeddedSlots = 0;
  let skippedSlots = 0;

  for (const sheet of manifest.sheets) {
    const picturesXml: string[] = [];
    const drawingRelsXml: string[] = [];
    const mediaRelByFile = new Map<string, string>();
    let nextRelNum = 1;

    for (const slot of sheet.slots) {
      const media = mediaByPhotoId.get(slot.photoId);
      if (!media || media.width < 1 || media.height < 1) {
        skippedSlots++;
        continue;
      }

      usedExtensions.add(media.extension);
      let relId = mediaRelByFile.get(media.imageFile);
      if (!relId) {
        relId = `rId${nextRelNum++}`;
        mediaRelByFile.set(media.imageFile, relId);
        drawingRelsXml.push(
          `<Relationship Id="${relId}" Type="${REL_NS}/image" Target="../media/${media.imageFile}"/>`
        );
      }

      const picId = picturesXml.length + 1;
      picturesXml.push(
        buildOneCellPictureXml({
          picId,
          relId,
          colIdx: slot.colIdx,
          zeroBasedRow: slot.zeroBasedRow,
          descr: slot.descr,
          size: { width: media.width, height: media.height },
          photoFitMode: manifest.photoFitMode,
        })
      );
      embeddedSlots++;
    }

    if (picturesXml.length === 0) continue;

    const sheetNum = sheet.sheetNum;
    const drawingPath = `xl/drawings/drawing${sheetNum}.xml`;
    const drawingRelsPath = `xl/drawings/_rels/drawing${sheetNum}.xml.rels`;
    const sheetPath = `xl/worksheets/sheet${sheetNum}.xml`;
    const sheetRelsPath = `xl/worksheets/_rels/sheet${sheetNum}.xml.rels`;

    zip.file(
      drawingPath,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL_NS}">` +
        picturesXml.join("") +
        `</xdr:wsDr>`
    );

    zip.file(
      drawingRelsPath,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="${PACKAGE_NS}">${drawingRelsXml.join("")}</Relationships>`
    );

    const sheetFile = zip.file(sheetPath);
    if (sheetFile) {
      let sheetXml = await sheetFile.async("string");
      if (!sheetXml.includes(`<drawing r:id="rId2"/>`)) {
        sheetXml = sheetXml.replace(
          `<legacyDrawingHF r:id="rId3"/>`,
          `<drawing r:id="rId2"/><legacyDrawingHF r:id="rId3"/>`
        );
        zip.file(sheetPath, sheetXml);
      }
    }

    const sheetRelsFile = zip.file(sheetRelsPath);
    if (sheetRelsFile) {
      let sheetRelsXml = await sheetRelsFile.async("string");
      if (!sheetRelsXml.includes(`Id="rId2"`)) {
        sheetRelsXml = sheetRelsXml.replace(
          "</Relationships>",
          `<Relationship Id="rId2" Type="${REL_NS}/drawing" Target="../drawings/drawing${sheetNum}.xml"/></Relationships>`
        );
        zip.file(sheetRelsPath, sheetRelsXml);
      }
    }

    addedContentOverrides.push(
      `<Override PartName="/${drawingPath}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`
    );
  }

  const contentTypesFile = zip.file("[Content_Types].xml");
  if (contentTypesFile) {
    let typesXml = await contentTypesFile.async("string");
    for (const ext of usedExtensions) {
      if (!typesXml.includes(`Extension="${ext}"`)) {
        typesXml = typesXml.replace(
          "</Types>",
          `<Default Extension="${ext}" ContentType="image/${ext}"/></Types>`
        );
      }
    }
    if (addedContentOverrides.length > 0) {
      typesXml = typesXml.replace("</Types>", `${addedContentOverrides.join("")}</Types>`);
    }
    zip.file("[Content_Types].xml", typesXml);
  }

  zip.remove(CLIENT_EMBED_MANIFEST_FILE);

  return { embeddedSlots, skippedSlots };
}
