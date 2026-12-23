import { newsSnapshot } from "@/lib/server/news";

export const dynamic = "force-dynamic";

/** This week's news calendar, price reactions and central bank headlines. Refreshed at most once an hour. */
export async function GET() {
  return Response.json(await newsSnapshot());
}
