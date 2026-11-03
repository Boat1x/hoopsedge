import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { selectedDate } from "./slateDate";
/** Proxy overwrites these headers from the URL and its own clock. Never cookie/latest-slate based. */
export const getDateContext = cache(async () => {
  const h = await headers();
  const now = Number(h.get("x-hoops-now"));
  return selectedDate(h.get("x-hoops-date"), now > 0 ? now : Date.now());
});
