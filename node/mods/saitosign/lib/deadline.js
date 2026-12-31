// Signing deadlines (Arnold, 24 Dec): a document that is not fully signed is
// kept for 5 business days from sending, not 30 days. The sender is told one
// business day before and can extend it. Business days are Monday to Friday in
// the sender's time zone; public holidays differ by place and are not skipped.
const SIGNING_DAYS = 5;
const WARNING_HOUR = 9;
const DAY = 24 * 60 * 60 * 1000;

function safeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: String(timeZone || 'UTC') });
    return String(timeZone || 'UTC');
  } catch (err) {
    return 'UTC';
  }
}

function localParts(time, timeZone) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'
  }).formatToParts(new Date(time)).forEach((part) => { parts[part.type] = Number(part.value); });
  return parts;
}

// A wall-clock time in a time zone, as a timestamp.
function fromLocal(year, month, day, hour, minute, second, timeZone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  let time = wall;
  for (let i = 0; i < 2; i += 1) {
    const p = localParts(time, timeZone);
    time -= Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - wall;
  }
  return time;
}

// The calendar day a number of business days from the day of `time`.
function businessDay(time, count, timeZone) {
  const p = localParts(time, timeZone);
  let date = Date.UTC(p.year, p.month - 1, p.day);
  for (let left = Math.abs(count); left > 0;) {
    date += count < 0 ? -DAY : DAY;
    const weekday = new Date(date).getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  const d = new Date(date);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}

function signingDeadline(now, timeZone) {
  const zone = safeZone(timeZone);
  return fromLocal(...businessDay(now, SIGNING_DAYS, zone), 23, 59, 59, zone);
}

function warningTime(deadline, timeZone) {
  const zone = safeZone(timeZone);
  return fromLocal(...businessDay(deadline, -1, zone), WARNING_HOUR, 0, 0, zone);
}

function deadlineText(deadline, timeZone) {
  const time = Number(deadline);
  if (!time) return '';
  return new Intl.DateTimeFormat('en-US', { timeZone: safeZone(timeZone), weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(time));
}

module.exports = { SIGNING_DAYS, safeZone, signingDeadline, warningTime, deadlineText };
