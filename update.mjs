// Writes README.md from the public listings on https://gobatch.net.
//   node update.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const SITE = 'https://gobatch.net';
const README = new URL('README.md', import.meta.url);
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

async function get(url, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      return await res.text();
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
    }
  }
}

// Listing text comes from many organizers' pages, so nothing in it may act as Markdown or HTML.
const text = (value) => {
  const line = String(value ?? '').replace(/\s+/g, ' ').trim()
    .replace(/&(?=#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]|~]/g, '\\$&')
    .replace(/@/g, '&#64;').replace(/(https?):\/\//gi, '$1&#58;//').replace(/\bwww\./gi, 'www&#46;');
  // GitHub reads the text between two dollar signs as a formula.
  return line.split('$').length > 2 ? line.replace(/\$/g, '&#36;') : line;
};
const shorten = (value, max) => (value.length <= max ? value : `${value.slice(0, max).replace(/\s+\S*$/, '')}…`);

const day = (iso) => Date.parse(`${iso}T00:00:00Z`);
const format = (iso, options) => new Date(day(iso)).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });
const fullDate = (iso) => format(iso, { month: 'short', day: 'numeric', year: 'numeric' });
const dates = (l) => {
  if (!l.primaryDate) return 'Rolling';
  if (l.dateBasis !== 'event_start' || !l.eventEnd || l.eventEnd <= l.primaryDate) return fullDate(l.primaryDate);
  if (l.primaryDate.slice(0, 4) !== l.eventEnd.slice(0, 4)) return `${fullDate(l.primaryDate)} – ${fullDate(l.eventEnd)}`;
  const end = l.primaryDate.slice(0, 7) === l.eventEnd.slice(0, 7) ? String(Number(l.eventEnd.slice(8)))
    : format(l.eventEnd, { month: 'short', day: 'numeric' });
  return `${format(l.primaryDate, { month: 'short', day: 'numeric' })}–${end}, ${l.primaryDate.slice(0, 4)}`;
};

// Non-breaking spaces keep a date on one line in a narrow column.
const dateCell = (l) => dates(l).replace(/(?<!–) (?!–)/g, '\u00a0');

// Only the day is known, so it counts until it has ended in the last time zone on earth, UTC-12.
const isOpen = (l) => {
  if (!l.primaryDate) return l.dateBasis === 'rolling';
  const last = l.dateBasis === 'event_start' && l.eventEnd > l.primaryDate ? l.eventEnd : l.primaryDate;
  return now < day(last) + 1.5 * DAY;
};

const title = (l) => {
  const name = l.name.trim();
  const edition = l.edition?.trim();
  return edition && !name.toLowerCase().includes(edition.toLowerCase()) ? `${name} ${edition}` : name;
};
const link = (l) => `[${text(title(l))}](${SITE}/listings/${Number(l.id)})`;

// Online listings are stored with country "USA" and city "Online", which says nothing about the place.
const place = (l) => {
  const city = l.city?.trim() ?? '';
  const online = l.details?.format === 'online';
  if (city.toLowerCase() === 'online' || (online && !city)) return 'Online';
  if (online) return `Online (${text(l.country)})`;
  // Without a city, country "USA" is only the site's default. The venue is what the organizer states.
  const venue = l.details?.venue?.trim();
  if (!city && venue) {
    if (/\b(online|virtual)\b/i.test(venue)) return 'Online';
    return text(l.country === 'USA' || venue.includes(l.country) ? venue : `${venue}, ${l.country}`);
  }
  return text(city && city !== l.country ? `${city}, ${l.country}` : l.country);
};

const terms = (l) => (l.terms ? text(shorten(l.terms, 90)) : '–');
const about = (l) => text(shorten(l.summary ?? '', 110));
const when = (l) => (l.dateBasis === 'event_start' && l.primaryDate && day(l.primaryDate) > now ? `Starts\u00a0${dateCell(l)}` : dateCell(l));

const programColumns = [['Program', link], ['Apply by', when], ['Where', place], ['What it is', about], ['Terms', terms]];
const callColumns = [['Name', link], ['Apply by', when], ['Where', place], ['What it is', about]];
const eventColumns = [['Event', link], ['Date', dateCell], ['Where', place], ['What it is', about]];
const table = (columns, rows) => [
  `| ${columns.map(([name]) => name).join(' | ')} |`,
  `| ${columns.map(() => '---').join(' | ')} |`,
  ...rows.map((l) => `| ${columns.map(([, cell]) => cell(l)).join(' | ')} |`),
].join('\n');

const { data } = JSON.parse(await get(`${SITE}/api/query`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'listings.list', input: {} }),
}));

// The same event can arrive from two sources. Programs that run in several cities stay separate.
// Keep the one that states an application deadline.
// Online listings carry a country that differs by source, so only the name counts for them.
const spot = (l) => (place(l).startsWith('Online') ? 'online' : `${l.country}|${(l.city ?? '').toLowerCase()}`);
const key = (l) => `${spot(l)}|${title(l).toLowerCase().replace(/:.*$/, '').replace(/\b20\d\d\b/g, '').replace(/[^\p{L}\p{N}]/gu, '')}`;
const open = [];
for (const l of data.filter((row) => !row.archived && isOpen(row))
  .sort((a, b) => (a.dateBasis === 'event_start') - (b.dateBasis === 'event_start') || a.id - b.id)) {
  const twin = open.find((o) => key(o) === key(l) && o.primaryDate && l.primaryDate
    && Math.abs(day(o.primaryDate) - day(l.primaryDate)) <= 7 * DAY);
  if (!twin) open.push(l);
}
open.sort((a, b) => (a.primaryDate ?? '9').localeCompare(b.primaryDate ?? '9') || title(a).localeCompare(title(b)));

// A sudden drop means the site or this script is broken: keep the last good list.
const before = existsSync(README) ? (readFileSync(README, 'utf8').match(/\(https:\/\/gobatch\.net\/listings\/\d+\)/g) ?? []).length : 0;
if (open.length < 20 || open.length * 2 < before) throw new Error(`Only ${open.length} open listings (${before} links before); README.md not changed`);

const kind = (...kinds) => open.filter((l) => kinds.includes(l.kind));
const byDeadline = (rows) => rows.filter((l) => l.dateBasis !== 'event_start');
const today = new Date(now).toISOString().slice(0, 10);
const soon = byDeadline(open).filter((l) => l.primaryDate && day(l.primaryDate) <= day(today) + 7 * DAY);

const sections = [
  ['Accelerators and programs', 'Accelerators, incubators and founder fellowships', programColumns, kind('accelerator', 'incubator', 'fellowship'), 'accelerators'],
  ['Grants', 'Public and private funding for startups', callColumns, kind('grant'), 'grants'],
  ['Startup competitions', 'Pitch contests and startup challenges', callColumns, kind('competition'), 'competitions'],
  ['Hackathons', 'Online and in person', callColumns, kind('hackathon'), 'hackathons'],
  ['Conferences', 'Startup and tech conferences, by event day', eventColumns, kind('conference'), 'conferences'],
  ['Exhibitions', 'Trade shows with startup areas, by event day', eventColumns, kind('exhibition'), 'exhibitions'],
].filter(([, , , rows]) => rows.length);

const anchor = (heading) => heading.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/ /g, '-');

writeFileSync(README, `# Startup Opportunity List by goBatch.net

Accelerators, grants, competitions, hackathons and conferences for startups around the world, in order of deadline. This is the daily list from [goBatch.net](${SITE}/), with ${open.length} listed right now.

Last update: ${fullDate(today)} (UTC)

| Looking for | What you'll find | Listed |
| --- | --- | --- |
${sections.map(([heading, note, , rows]) => `| [${heading}](#${anchor(heading)}) | ${note} | ${rows.length} |`).join('\n')}

Pick a name to open its page on goBatch.net, with the details and the official link. We collect listings automatically, so confirm the date and rules with the organizer before you apply. To see everything by month, use the [calendar](${SITE}/calendar).
${soon.length ? `
### Closing this week

${soon.map((l) => `- ${link(l)}, ${dates(l)}`).join('\n')}
` : ''}
${sections.map(([heading, note, columns, rows, path]) => `## ${heading}\n\n${note}. [See them on goBatch.net](${SITE}/${path}).\n\n${table(columns, rows)}`).join('\n\n')}

## Good to know

- This file is rebuilt automatically every day, so changes made to it by hand are overwritten.
- A listing stays here until its last day has ended everywhere. The organizer's page has the exact closing hour.
- "Starts" means we only know the start date. Applications can close earlier.
- Running a program, or spotted a mistake? [Submit it](${SITE}/submit).
- AI assistants can search the same listings through the [goBatch MCP server](${SITE}/mcp.html).
`);
