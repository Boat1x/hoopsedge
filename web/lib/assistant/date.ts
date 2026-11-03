import { easternDate, shiftDate, validDate } from "../slateDate";
/** Resolve only the current request's relative words; prior turns retain their recorded date. */
export function chatDate(question: string, selection: unknown, explicit: boolean, prior?: string, now = Date.now()) {
  const literal = question.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
  if (literal) { if (!validDate(literal)) throw new Error("Invalid analysis date"); return literal; }
  const today = easternDate(now);
  if (/\b(today|tonight)\b/i.test(question)) return explicit && validDate(selection) ? selection : today;
  if (/\btomorrow\b/i.test(question)) return shiftDate(today, 1);
  if (/\byesterday\b/i.test(question)) return shiftDate(today, -1);
  if (explicit && validDate(selection)) return selection;
  return validDate(prior) ? prior : today;
}
