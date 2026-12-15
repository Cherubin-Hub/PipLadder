import { isHosted } from "@/lib/server/db";
import { engine, type EngineEvent } from "@/lib/server/engine";

export const dynamic = "force-dynamic";

/** Server-Sent Events: one snapshot, then live engine events. */
export async function GET(req: Request) {
  // Hosted mode has no long-running engine; the dashboard polls /api/snapshot instead.
  if (isHosted()) return new Response("Live stream is not available in hosted mode.", { status: 404 });
  const eng = engine();
  const snapshot = await eng.snapshot();
  const enc = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const cleanup = () => {
        unsubscribe?.();
        unsubscribe = null;
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
      };
      send("snapshot", snapshot);
      unsubscribe = eng.subscribe((e: EngineEvent) => send(e.type, e));
      heartbeat = setInterval(() => send("status", { type: "status", status: eng.getStatus() }), 15_000);
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
