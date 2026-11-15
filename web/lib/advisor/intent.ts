import { americanToDecimal, decimalToAmerican } from "../odds";
import { defaultAdvisorConstraints } from "./engine";
import type { AdvisorConstraints, AdvisorEvent, AdvisorIntent, AdvisorSport } from "./types";

const normalize = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const named = (text: string, name: string) => new RegExp(`(^|[^a-z0-9])${escape(normalize(name))}(?=$|[^a-z0-9])`, "i").test(text);
const copy = (previous: AdvisorConstraints): AdvisorConstraints => ({ ...previous, sports: [...previous.sports],
  ...(previous.eventIds ? { eventIds: [...previous.eventIds] } : {}), ...(previous.selectionIds ? { selectionIds: [...previous.selectionIds] } : {}),
  ...(previous.excludedSelectionIds ? { excludedSelectionIds: [...previous.excludedSelectionIds] } : {}),
  ...(previous.lockedSelectionIds ? { lockedSelectionIds: [...previous.lockedSelectionIds] } : {}) });

/** A preferred target gets an explicit decimal-odds band, never hidden tolerance
 * in the search itself. Submitted min/max constraints otherwise stay exact. */
export function targetAdvisorConstraints(american: number, previous: AdvisorConstraints = defaultAdvisorConstraints()): AdvisorConstraints {
  if (!Number.isInteger(american) || american < 100 || american > 100_000) throw new Error("Choose a target from +100 through +100000.");
  const decimal = americanToDecimal(american);
  return { ...copy(previous), preferredAmerican: american,
    minAmerican: Number(decimalToAmerican(Math.max(2, decimal * .85)).toFixed(8)),
    maxAmerican: Number(decimalToAmerican(Math.min(1001, decimal * 1.15)).toFixed(8)) };
}

/** Numeric constraints and available-name resolution run before any prose
 * model. Ambiguous or unsupported changes return the original constraints. */
export function parseAdvisorIntent(input: string, events: AdvisorEvent[], previous: AdvisorConstraints = defaultAdvisorConstraints()): AdvisorIntent {
  const original = copy(previous), text = normalize(typeof input === "string" ? input : "");
  const clarify = (question: string): AdvisorIntent => ({ action: "clarify", constraints: original, question, summary: [] });
  if (!text || text.length > 2_000) return clarify("Describe a target, leg count, bookmaker, or available event in 2000 characters or fewer.");
  let constraints = copy(previous); const summary: string[] = [];
  const explanatory = /\b(why|explain|research|evidence|stats|reason|compare|think|how)\b/.test(text);
  if (/\b(guarantee(?:d)?|risk[- ]free|sure thing|can't lose|cannot lose)\b/.test(text)) return clarify("I can explain recorded prices and research uncertainty, but cannot identify a guaranteed winner. Which target or event should I compare?");
  if (/\b(same[- ]game|sgp|two (?:picks|legs) (?:in|from) one game)\b/.test(text)) return clarify("This builder supports one leg per event. Choose different events, or use the separate game research tools for a same-game scenario.");
  if (/\b(lock|unlock)\b/.test(text)) return clarify("Use the selection controls to lock or unlock the exact market. Existing locks will remain unchanged.");

  const foundSports = (["NBA", "NHL", "NFL", "UFC"] as AdvisorSport[]).filter(sport => named(text, sport));
  const excludedSports = new Set<AdvisorSport>();
  for (const match of text.matchAll(/\b(?:no|not|without|exclude|excluding|skip)\s+((?:(?:nba|nhl|nfl|ufc)(?:\s*(?:,|and|or|&)\s*)?)+)/g)) {
    for (const sport of foundSports) if (named(match[1], sport)) excludedSports.add(sport);
  }
  const positiveSports = foundSports.filter(sport => !excludedSports.has(sport));
  if (/\b(?:all|every) sports?\b/.test(text)) constraints.sports = ["NBA", "NHL", "NFL", "UFC"];
  else if (positiveSports.length) constraints.sports = positiveSports;
  constraints.sports = constraints.sports.filter(sport => !excludedSports.has(sport));
  if (!constraints.sports.length) return clarify("Those exclusions remove every selected sport. Choose at least one sport to keep.");
  if (foundSports.length || /\b(?:all|every) sports?\b/.test(text)) summary.push(`Sports: ${constraints.sports.join(", ")}.`);

  const numbers = [...text.matchAll(/\+(\d[\d,]*(?:\.\d+)?)/g)].map(match => Number(match[1].replaceAll(",", "")));
  if (numbers.some(value => !Number.isInteger(value) || value < 100 || value > 100_000)) return clarify("Choose American targets from +100 through +100000 using whole numbers.");
  const range = text.match(/\+(\d[\d,]*)\s*(?:to|through|[-–])\s*\+(\d[\d,]*)/);
  if (numbers.length > 2 || numbers.length === 2 && !range) return clarify("Give one target such as +14000, or an explicit range such as +400 to +14000.");
  const changeNumbers = !explanatory || /\b(target|around|aim|build|make|find|want|change)\b/.test(text);
  if (range && changeNumbers) {
    const low = Number(range[1].replaceAll(",", "")), high = Number(range[2].replaceAll(",", ""));
    if (low > high) return clarify("Put the lower American price first in the target range.");
    constraints = { ...constraints, minAmerican: low, maxAmerican: high }; delete constraints.preferredAmerican;
    summary.push(`Exact calculated-odds range: +${low} to +${high}.`);
  } else if (numbers.length === 1 && changeNumbers) {
    if (/\b(under|below|up to|at most)\b/.test(text)) { constraints.maxAmerican = numbers[0]; delete constraints.preferredAmerican; }
    else if (/\b(over|above|at least)\b/.test(text)) { constraints.minAmerican = numbers[0]; delete constraints.preferredAmerican; }
    else constraints = targetAdvisorConstraints(numbers[0], constraints);
    if (constraints.minAmerican > constraints.maxAmerican) return clarify("That limit conflicts with the existing range. Give the new minimum and maximum together.");
    summary.push(`Calculated-odds range: +${Number(constraints.minAmerican.toFixed(4))} to +${Number(constraints.maxAmerican.toFixed(4))}${constraints.preferredAmerican ? `; preferred +${constraints.preferredAmerican}, using a ±15% decimal-odds band` : ""}.`);
  }
  if (/[-−]\d{3,}/.test(text) && !range) return clarify("This target builder accepts positive American target odds. Give a target from +100 through +100000.");

  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const legRange = text.match(/\b(\d+)\s*(?:to|[-–])\s*(\d+)\s*(?:legs?|picks?)\b/);
  const leg = text.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[ -]*(?:legs?|picks?)\b/);
  if (legRange) { constraints.minLegs = Number(legRange[1]); constraints.maxLegs = Number(legRange[2]); }
  else if (/\b(fewer|less|remove (?:one|a)) legs?\b/.test(text)) {
    if (constraints.maxLegs <= 2) return clarify("The builder already uses the minimum of two legs. Which other constraint should change?");
    constraints.maxLegs--; constraints.minLegs = Math.min(constraints.minLegs, constraints.maxLegs);
  } else if (/\b(more|add (?:one|a)) legs?\b/.test(text)) {
    if (constraints.maxLegs >= 8) return clarify("The builder supports up to eight legs. Choose an exact leg count or a different target.");
    constraints.maxLegs++; if (constraints.minLegs === previous.maxLegs) constraints.minLegs++;
  } else if (leg) constraints.minLegs = constraints.maxLegs = words[leg[1]] ?? Number(leg[1]);
  if (constraints.minLegs < 2 || constraints.maxLegs > 8 || constraints.minLegs > constraints.maxLegs) return clarify("Choose two to eight legs, with the lower count first.");
  if (constraints.minLegs !== previous.minLegs || constraints.maxLegs !== previous.maxLegs) summary.push(`Legs: ${constraints.minLegs}${constraints.minLegs === constraints.maxLegs ? "" : `–${constraints.maxLegs}`}.`);

  const books = new Map<string, { key: string; names: Set<string> }>();
  for (const event of events) for (const selection of event.selections) for (const quote of selection.quotes) {
    const book = books.get(quote.bookKey) ?? { key: quote.bookKey, names: new Set<string>() };
    book.names.add(quote.book); book.names.add(quote.bookKey); books.set(quote.bookKey, book);
  }
  const matchedBooks = [...books.values()].filter(book => [...book.names].some(name => named(text, name)));
  if (matchedBooks.some(book => [...book.names].some(name => new RegExp(`\\b(?:no|not|without|exclude|excluding|skip)\\s+(?:the\\s+)?${escape(normalize(name))}(?=$|[^a-z0-9])`, 'i').test(text))))
    return clarify("Negative bookmaker filters are not supported. Choose a listed bookmaker to use, or any book; the current book remains unchanged.");
  if (matchedBooks.length > 1) return clarify("Choose one bookmaker for the whole ticket, or say any book to compare separate tickets.");
  if (/\b(any|all) (?:books?|sportsbooks?|bookmakers?)\b/.test(text)) delete constraints.bookKey;
  else if (matchedBooks.length === 1) { constraints.bookKey = matchedBooks[0].key; summary.push(`Bookmaker: ${matchedBooks[0].key}.`); }
  else if (/\b(draftkings|fanduel|betmgm|caesars|betrivers|fanatics|hard rock|sportsbook|bookmaker)\b/.test(text)
    && !explanatory) return clarify("That bookmaker could not be matched to available recorded markets. Choose a listed bookmaker or any book.");

  const aliases = new Map<string, Set<string>>();
  for (const event of events.filter(event => constraints.sports.includes(event.sport))) for (const name of [event.label, ...(event.aliases ?? [])]) {
    const key = normalize(name); if (key.length < 2) continue;
    aliases.set(key, new Set([...(aliases.get(key) ?? []), event.id]));
  }
  let mentioned = [...aliases].filter(([name]) => named(text, name));
  // A complete event label can resolve an otherwise repeated team alias.
  const labels = events.filter(event => constraints.sports.includes(event.sport) && named(text, event.label));
  if (labels.length) mentioned = mentioned.filter(([, ids]) => ids.size === 1 || labels.some(event => ids.has(event.id)));
  if (mentioned.some(([, ids]) => ids.size > 1) && !labels.length) return clarify("That name matches more than one available event. Use the complete matchup name.");
  const namedEvents = new Set(labels.length ? labels.map(event => event.id) : mentioned.flatMap(([, ids]) => [...ids]));
  const excludedEvents = new Set(mentioned.filter(([name]) => new RegExp(`\\b(?:no|not|without|exclude|excluding|skip)\\s+(?:the\\s+)?${escape(name)}(?=$|[^a-z0-9])`, 'i').test(text)).flatMap(([, ids]) => [...ids]));
  if (namedEvents.size && !labels.length && !explanatory && !/\b(games?|matchups?|events?|fights?|without|exclude|excluding|no|skip)\b/.test(text))
    return clarify("A team name alone does not identify the selected outcome. Use its exact selection control to pick that team, or say its game/matchup to filter the event.");
  if (/\b(all|any) (?:events?|games?|fights?|teams?)\b/.test(text)) delete constraints.eventIds;
  else if (namedEvents.size) {
    if (excludedEvents.size) {
      const includedEvents = [...namedEvents].filter(id => !excludedEvents.has(id));
      constraints.eventIds = (includedEvents.length ? includedEvents : constraints.eventIds ?? events.filter(event => constraints.sports.includes(event.sport)).map(event => event.id)).filter(id => !excludedEvents.has(id));
    }
    else constraints.eventIds = [...namedEvents].sort();
    summary.push(`${constraints.eventIds.length} explicitly matched events in the pool.`);
  } else if (/\b(?:for|with|only|about)\s+(?:the\s+)?(?:[a-z]+\s+){0,2}(?:team|game|fight)\b/.test(text) && !explanatory)
    return clarify("Name an available team or the complete matchup so I can filter the correct event.");

  const marketWords: Array<[RegExp, string]> = [[/\b(moneylines?|winners?)\b/, "moneyline"], [/\bspreads?\b/, "spread"], [/\b(?:game )?totals?\b/, "total"], [/\bplayer props?\b/, "player"]];
  const markets = marketWords.filter(([pattern]) => pattern.test(text)).map(([, market]) => market);
  if (markets.length && /\b(?:no|not|without|exclude|excluding|skip)\s+(?:any\s+)?(?:moneylines?|winners?|spreads?|(?:game )?totals?|player props?)\b/.test(text))
    return clarify("Choose the markets to include using the market filter. I will not turn a negative market request into an inclusion.");
  if (markets.length && /\b(only|use|build|make|find|want)\b/.test(text)) {
    constraints.selectionIds = events.filter(event => constraints.sports.includes(event.sport) && (!constraints.eventIds || constraints.eventIds.includes(event.id)))
      .flatMap(event => event.selections.filter(selection => markets.includes(selection.market)).map(selection => selection.id)).sort();
    summary.push(`Market pool: ${markets.join(", ")}.`);
  }
  if (/\b(lock|unlock|exclude|remove)\b/.test(text) && !namedEvents.size && !excludedSports.size && !/\b(?:one|a) leg\b/.test(text))
    return clarify("Use the selection controls to lock or exclude an exact market, or name an available event to exclude.");

  const money = [...text.matchAll(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)/g)];
  if (money.length > 2) return clarify("Give one stake and optionally one total-return or profit target.");
  if (money.length) {
    const stake = Number(money[0][1].replaceAll(",", ""));
    if (!(stake > 0 && stake <= 1_000_000)) return clarify("Enter a positive stake up to 1000000 for payout arithmetic.");
    constraints.stake = stake;
    if (money.length === 2) {
      if (numbers.length) return clarify("Choose either a money-return target or an American-odds target for this request.");
      const amount = Number(money[1][1].replaceAll(",", ""));
      const between = text.slice((money[0].index ?? 0) + money[0][0].length, money[1].index);
      const tail = text.slice((money[1].index ?? 0) + money[1][0].length);
      const profit = /\b(win|profit)\b/.test(between) || /^\s*(?:in\s+)?profit\b/.test(tail);
      const total = profit ? stake + amount : amount, decimal = total / stake;
      if (!Number.isFinite(decimal) || decimal < 2 || decimal > 1001) return clarify("That payout implies odds outside +100 through +100000. Choose a supported target.");
      // Monetary targets retain the exact derived price instead of rounding a
      // value optimistically or silently applying the preferred-target band.
      constraints.minAmerican = constraints.maxAmerican = decimalToAmerican(decimal); delete constraints.preferredAmerican;
      summary.push(`$${stake} for $${total} total return and $${total - stake} profit; exact calculated odds +${constraints.minAmerican}.`);
    } else summary.push(`Payout arithmetic uses your entered $${stake} stake.`);
  }

  const changed = JSON.stringify(constraints) !== JSON.stringify(original);
  if (!explanatory) {
    let remaining = text;
    for (const name of [...aliases.keys(), ...[...books.values()].flatMap(book => [...book.names].map(normalize))].sort((a, b) => b.length - a.length)) {
      remaining = remaining.replace(new RegExp(`(^|[^a-z0-9])${escape(name)}(?=$|[^a-z0-9])`, "gi"), " ");
    }
    remaining = remaining.replace(/[+$]\s*\d[\d,.]*/g, " ");
    const allowed = new Set("i me my we us our you your please can could would want need like help build generate find show make give get a an the parlay parlays ticket tickets again go use using only for with about on at in to through from between and or but of around target targets odds american decimal range minimum maximum min max up under below above over least most return total returns profit win stake bet dollars dollar payout all any every sport sports nba nhl nfl ufc game games matchup matchups event events fight fights team teams book books sportsbook sportsbooks bookmaker bookmakers fewer less more remove add one two three four five six seven eight nine ten leg legs pick picks moneyline moneylines winner winners spread spreads totals player props prop exclude excluding without no not skip best good balanced stronger".split(" "));
    if ((remaining.match(/[a-z]+/g) ?? []).some(word => !allowed.has(word))) return clarify("Part of that request does not match an available event, bookmaker, or supported filter. Use an exact listed name, target, and leg count.");
  }
  if (!changed && !explanatory && !/\b(build|generate|find|show|make|parlays?|tickets?|again|go)\b/.test(text))
    return clarify("Choose a target such as +14000, a leg count, a listed bookmaker, or an available matchup.");
  return { action: explanatory && !/\b(build|generate|make|find)\b/.test(text) ? "explain" : "build", constraints, question: null,
    summary: summary.length ? summary : [explanatory ? "Explain the current recorded evidence and constraints." : "Use the current visible constraints without relaxing them."] };
}
