export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { imageBytes } from "@/lib/completion-report-photos";
import {
  encodePhotoBinaryRecord,
  parseImageDimensions,
} from "@/lib/completion-report-drawing";

const MAX_BATCH_IDS = 20;
const STREAM_CHUNK_SIZE = 256 * 1024;

async function fetchPhotosWithRetry(ids: string[]) {
  try {
    return await prisma.accomplishmentPhoto.findMany({
      where: {
        id: { in: ids },
        isPurged: false,
      },
      select: {
        id: true,
        fileKey: true,
      },
    });
  } catch (err) {
    // One brief retry for transient Supabase PgBouncer connection spikes
    await new Promise((resolve) => setTimeout(resolve, 300));
    return await prisma.accomplishmentPhoto.findMany({
      where: {
        id: { in: ids },
        isPurged: false,
      },
      select: {
        id: true,
        fileKey: true,
      },
    });
  }
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!hasPermission(user.role, "report.export")) {
      return NextResponse.json(
        { error: "Your role is not allowed to batch-fetch report photos." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const rawIds: unknown = body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return NextResponse.json({ error: "ids must be a non-empty array." }, { status: 400 });
    }

    const uniqueIds = [
      ...new Set(rawIds.map((id) => String(id || "").trim()).filter(Boolean)),
    ];
    if (uniqueIds.length === 0) {
      return NextResponse.json({ error: "No valid photo IDs provided." }, { status: 400 });
    }
    if (uniqueIds.length > MAX_BATCH_IDS) {
      return NextResponse.json(
        { error: `Maximum ${MAX_BATCH_IDS} photo IDs per batch request.` },
        { status: 400 }
      );
    }

    const rows = await fetchPhotosWithRetry(uniqueIds);

    // Stream binary records incrementally to stay well below serverless buffered response limits
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for (const row of rows) {
            const key = row.fileKey;
            (row as { fileKey: string }).fileKey = "";
            if (!key) continue;
            try {
              const bytes = await imageBytes(key);
              const dims = parseImageDimensions(bytes);
              if (dims.width < 1 || dims.height < 1) continue;
              const packet = encodePhotoBinaryRecord(row.id, dims, bytes);
              for (let offset = 0; offset < packet.length; offset += STREAM_CHUNK_SIZE) {
                const end = Math.min(offset + STREAM_CHUNK_SIZE, packet.length);
                controller.enqueue(packet.subarray(offset, end));
              }
            } catch (err) {
              console.warn(`Batch photo decode skipped for ${row.id}:`, err);
            }
          }
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "private, no-store",
        "X-PESO-Batch-Count": String(rows.length),
      },
    });
  } catch (error: any) {
    console.error("POST photos batch error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to fetch photo batch." },
      { status: 500 }
    );
  }
}
