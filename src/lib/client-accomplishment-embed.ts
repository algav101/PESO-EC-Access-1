import JSZip from "jszip";
import {
  CLIENT_EMBED_MANIFEST_FILE,
  decodePhotoBinaryBatch,
  finalizeSkeletonWorkbookWithPhotos,
  parseImageDimensions,
  type ClientEmbedManifest,
  type DecodedPhotoBinary,
  type EmbeddedMediaMeta,
} from "./completion-report-drawing";

export interface ClientEmbedProgress {
  phase: "photos" | "packing";
  completed: number;
  total: number;
}

export interface ClientEmbedResult {
  blob: Blob;
  embeddedSlots: number;
  skippedSlots: number;
}

const BATCH_SIZE = 6;
const BATCH_CONCURRENCY = 2;
const MAX_BATCH_RETRIES = 2;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Export cancelled", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Export cancelled", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchBatchWithRetries(
  ids: string[],
  signal?: AbortSignal
): Promise<DecodedPhotoBinary[]> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_BATCH_RETRIES; attempt++) {
    if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
    try {
      const res = await fetch("/api/v1/photos/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
        cache: "no-store",
        signal,
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new Error(`Session unauthorized while loading photos (HTTP ${res.status}).`);
        }
        throw new Error(`Batch photo request failed (HTTP ${res.status}).`);
      }
      const buffer = await res.arrayBuffer();
      return decodePhotoBinaryBatch(buffer);
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
      if (typeof err?.message === "string" && err.message.includes("unauthorized")) throw err;
      lastError = err;
      if (attempt < MAX_BATCH_RETRIES) {
        await sleep(500 * (attempt + 1), signal);
      }
    }
  }
  throw lastError;
}

async function fetchSinglePhotoFallback(
  photoId: string,
  signal?: AbortSignal
): Promise<DecodedPhotoBinary | null> {
  for (let attempt = 0; attempt <= 1; attempt++) {
    if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
    try {
      const res = await fetch(`/api/v1/photos/${encodeURIComponent(photoId)}/image`, {
        cache: "force-cache",
        signal,
      });
      if (!res.ok) {
        if (attempt === 0) {
          await sleep(400, signal);
          continue;
        }
        return null;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const dims = parseImageDimensions(bytes);
      if (dims.width < 1 || dims.height < 1) return null;
      return {
        id: photoId,
        extension: dims.extension,
        width: dims.width,
        height: dims.height,
        bytes,
      };
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
      if (attempt === 0) {
        await sleep(400, signal);
      }
    }
  }
  return null;
}

/**
 * Fetches all photos referenced by a server-built Accomplishment Report skeleton workbook
 * in bounded binary batches (avoiding serverless timeouts and payload limits), embeds them
 * using exact DrawingML geometry with STORE compression, and returns the final .xlsx Blob.
 */
export async function assembleAccomplishmentWorkbookClient(
  skeletonBlob: Blob,
  onProgress?: (progress: ClientEmbedProgress) => void,
  signal?: AbortSignal
): Promise<ClientEmbedResult> {
  const zip = await JSZip.loadAsync(skeletonBlob);
  const manifestFile = zip.file(CLIENT_EMBED_MANIFEST_FILE);
  if (!manifestFile) {
    return { blob: skeletonBlob, embeddedSlots: 0, skippedSlots: 0 };
  }

  const manifest: ClientEmbedManifest = JSON.parse(await manifestFile.async("string"));
  const uniqueIdsSet = new Set<string>();
  for (const sheet of manifest.sheets) {
    for (const slot of sheet.slots) {
      if (slot.photoId) uniqueIdsSet.add(slot.photoId);
    }
  }

  const uniqueIds = [...uniqueIdsSet];
  const total = uniqueIds.length;
  onProgress?.({ phase: "photos", completed: 0, total });

  const chunks: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    chunks.push(uniqueIds.slice(i, i + BATCH_SIZE));
  }

  const mediaByPhotoId = new Map<string, EmbeddedMediaMeta>();
  let nextImageNum = 1;
  let completed = 0;

  const storeRecord = (rec: DecodedPhotoBinary) => {
    if (mediaByPhotoId.has(rec.id)) return;
    const imageFile = `photo${nextImageNum++}.${rec.extension}`;
    zip.file(`xl/media/${imageFile}`, rec.bytes, { compression: "STORE" });
    mediaByPhotoId.set(rec.id, {
      imageFile,
      extension: rec.extension,
      width: rec.width,
      height: rec.height,
    });
  };

  let nextChunkIdx = 0;
  const workers = Array.from({ length: Math.min(BATCH_CONCURRENCY, chunks.length) }, async () => {
    while (nextChunkIdx < chunks.length) {
      if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
      const chunk = chunks[nextChunkIdx++];
      try {
        const records = await fetchBatchWithRetries(chunk, signal);
        for (const rec of records) {
          storeRecord(rec);
        }
      } catch (err: any) {
        if (err?.name === "AbortError") throw err;
        if (typeof err?.message === "string" && err.message.includes("unauthorized")) throw err;
        // Fallback: fetch each photo in this failed chunk individually so one bad row cannot fail the export
        for (const id of chunk) {
          const single = await fetchSinglePhotoFallback(id, signal);
          if (single) storeRecord(single);
        }
      } finally {
        completed = Math.min(total, completed + chunk.length);
        onProgress?.({ phase: "photos", completed, total });
      }
    }
  });

  await Promise.all(workers);

  onProgress?.({ phase: "packing", completed: total, total });
  const { embeddedSlots, skippedSlots } = await finalizeSkeletonWorkbookWithPhotos(
    zip,
    manifest,
    mediaByPhotoId
  );

  const blob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  return { blob, embeddedSlots, skippedSlots };
}
