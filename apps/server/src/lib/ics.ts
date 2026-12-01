/** A calendar invite (.ics) for an event. Times are UTC, so every calendar shows the right local time. */
export function buildIcs(e: { code: string; title: string; description: string | null; start: Date; durationMinutes: number; url: string }): string {
  const end = new Date(e.start.getTime() + e.durationMinutes * 60000);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\;');
  const description = `${e.description ? `${e.description}\n\n` : ''}Walk in with Mingle: ${e.url}`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mingle//Events//EN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${e.code}@mingle`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(e.start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(e.title)}`,
    `DESCRIPTION:${esc(description)}`,
    `LOCATION:${esc(e.url)}`,
    `URL:${e.url}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
