import { after } from "next/server";
import { newsSnapshot, refreshResults } from "@/lib/server/news";

export const dynamic = "force-dynamic";

/** The news calendar with results, price reactions and central bank headlines. The calendar is refreshed at most once an hour. */
export async function GET() {
  // Reading the statistics takes a few seconds, so the page doesn't wait: it loads again while a result is due.
  after(refreshResults);
  return Response.json(await newsSnapshot());
}
