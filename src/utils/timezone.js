/**
 * EduVista Timezone, Geolocation & Calendar Synchronization Engine
 * Handles cross-border conversions between Nigerian West Africa Time (WAT, UTC+1)
 * and Diaspora Parent Timezones (London BST/GMT, New York EDT/EST, Toronto, etc.)
 */

export function getUserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Lagos';
  } catch (e) {
    return 'Africa/Lagos';
  }
}

export function getTimezoneAbbr(tz = getUserTimezone()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'short'
    }).formatToParts(new Date());
    const tzPart = parts.find(p => p.type === 'timeZoneName');
    return tzPart ? tzPart.value : tz;
  } catch (e) {
    return tz;
  }
}

/**
 * Curated IANA zones offered by the tutor-request timezone selector:
 * Nigeria first, then the African cities and diaspora destinations
 * EduVistar serves. The detected zone is prepended by the caller when
 * it is not already in this list, so any visitor's real zone is always
 * selectable.
 */
export const COMMON_TIMEZONES = [
  { value: 'Africa/Lagos', label: 'Lagos, Nigeria (WAT)' },
  { value: 'Africa/Accra', label: 'Accra, Ghana (GMT)' },
  { value: 'Africa/Nairobi', label: 'Nairobi, Kenya (EAT)' },
  { value: 'Africa/Johannesburg', label: 'Johannesburg, South Africa (SAST)' },
  { value: 'Africa/Cairo', label: 'Cairo, Egypt (EET)' },
  { value: 'Europe/London', label: 'London, UK (GMT/BST)' },
  { value: 'Europe/Paris', label: 'Paris / Berlin (CET)' },
  { value: 'Asia/Dubai', label: 'Dubai, UAE (GST)' },
  { value: 'America/New_York', label: 'New York, USA (ET)' },
  { value: 'America/Chicago', label: 'Chicago / Houston, USA (CT)' },
  { value: 'America/Toronto', label: 'Toronto, Canada (ET)' },
  { value: 'America/Los_Angeles', label: 'Los Angeles, USA (PT)' },
  { value: 'Australia/Sydney', label: 'Sydney, Australia (AET)' },
  { value: 'UTC', label: 'UTC' },
];

/** True when `tz` is a zone name Intl can actually resolve. */
export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch (e) {
    return false;
  }
}

/** Human label for a zone: the curated label when known, else the name. */
export function timeZoneLabel(tz) {
  const hit = COMMON_TIMEZONES.find(z => z.value === tz);
  return hit ? hit.label : String(tz || '').replace(/_/g, ' ');
}

/**
 * Zone abbreviation for a booked session's stored timezone (captured
 * from the teacher's profile at booking; legacy sessions without one
 * fall back to Africa/Lagos, the platform's original assumption).
 */
export function sessionZoneAbbr(session) {
  return getTimezoneAbbr(session?.timezone || 'Africa/Lagos');
}

/**
 * Parse a time string like "10:00 AM", "2:00 PM", or "14:00" into hours and minutes
 */
function parseTimeString(timeStr) {
  if (!timeStr) return { hours: 10, minutes: 0 };
  const clean = timeStr.trim().toUpperCase();
  const isPM = clean.includes('PM');
  const isAM = clean.includes('AM');
  const numPart = clean.replace(/[^0-9:]/g, '');
  const [hStr, mStr] = numPart.split(':');
  let hours = parseInt(hStr || '10', 10);
  const minutes = parseInt(mStr || '0', 10);
  
  if (isPM && hours < 12) hours += 12;
  if (isAM && hours === 12) hours = 0;
  return { hours, minutes };
}

/**
 * Format hours & minutes into "h:mm A" (e.g. "1:00 PM")
 */
function formatTime12h(hours, minutes) {
  const period = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 === 0 ? 12 : hours % 12;
  const displayMinutes = minutes.toString().padStart(2, '0');
  return `${displayHours}:${displayMinutes} ${period}`;
}

/**
 * Offset (ms) of a zone's wall clock from UTC at an instant, computed
 * from Intl parts — the standard way to convert wall times between
 * zones without a tz database.
 */
function zoneOffsetMs(tz, utcMs) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(new Date(utcMs));
    const v = {};
    for (const p of parts) if (p.type !== 'literal') v[p.type] = Number(p.value);
    const asUtc = Date.UTC(v.year, v.month - 1, v.day, v.hour % 24, v.minute, v.second);
    return asUtc - Math.floor(utcMs / 1000) * 1000;
  } catch (e) {
    return 0;
  }
}

/** UTC instant (ms) for a wall-clock time expressed in `tz`. */
function wallTimeToUtcMs(year, month, date, hours, minutes, tz) {
  const guess = Date.UTC(year, month, date, hours, minutes);
  let utcMs = guess - zoneOffsetMs(tz, guess);
  // Refine once with the offset at the candidate instant (DST edges).
  utcMs = guess - zoneOffsetMs(tz, utcMs);
  return utcMs;
}

function resolveDateParts(dateString) {
  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth();
  let date = now.getDate();
  if (dateString) {
    const parts = dateString.split('-');
    if (parts.length === 3) {
      year = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10) - 1;
      date = parseInt(parts[2], 10);
    }
  }
  return { year, month, date };
}

/**
 * Convert a wall-clock time expressed in `fromTz` (e.g. the teacher's
 * stored timezone) into the viewer's zone `toTz`. Display-only: the
 * platform's lesson-timing engine reads slot wall times in
 * Africa/Lagos, the platform zone (see utils/lessonTime.js, changed
 * 4 Dec 2026) — this exists so both sides can READ the same slot in
 * their own clock with the zone labelled.
 */
export function convertZoneTime(timeStr, dateString = null, fromTz = 'Africa/Lagos', toTz = getUserTimezone()) {
  const { hours, minutes } = parseTimeString(timeStr);
  const { year, month, date } = resolveDateParts(dateString);
  const src = isValidTimeZone(fromTz) ? fromTz : 'Africa/Lagos';
  const dst = isValidTimeZone(toTz) ? toTz : src;

  const instant = new Date(wallTimeToUtcMs(year, month, date, hours, minutes, src));
  const formatIn = (tz) => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true
      }).format(instant);
    } catch (e) {
      return formatTime12h(hours, minutes);
    }
  };

  const localTime = formatIn(dst);
  const sourceTime = formatIn(src);
  const tzAbbr = getTimezoneAbbr(dst);
  const sourceAbbr = getTimezoneAbbr(src);
  const isSourceZone = dst === src || tzAbbr === sourceAbbr;

  return {
    localTime,
    tzAbbr,
    sourceTime,
    sourceAbbr,
    isSourceZone,
    displayBadge: isSourceZone
      ? `${localTime} (${sourceAbbr})`
      : `${localTime} ${tzAbbr} · (${sourceTime} ${sourceAbbr})`
  };
}

/**
 * Convert a Nigerian WAT slot (UTC+1) to the visitor's local timezone.
 * Kept for existing callers; delegates to convertZoneTime with the
 * source zone fixed to Africa/Lagos, preserving the original shape.
 */
export function convertWatTimeToLocal(timeWatStr, dateString = null, targetTz = getUserTimezone()) {
  const z = convertZoneTime(timeWatStr, dateString, 'Africa/Lagos', targetTz);
  return {
    localTime: z.localTime,
    tzAbbr: z.tzAbbr,
    isWat: z.isSourceZone,
    watTime: z.sourceTime,
    displayBadge: z.isSourceZone
      ? `${z.localTime} (WAT)`
      : `${z.localTime} ${z.tzAbbr} · (${z.sourceTime} Tutor WAT)`
  };
}


/**
 * Detect Smart Default Currency from User Timezone
 */
export function detectDefaultCurrency(tz = getUserTimezone()) {
  if (tz === 'Europe/London' || tz.startsWith('Europe/Belfast')) return 'GBP';
  if (tz.startsWith('Europe/')) return 'EUR';
  if (tz.startsWith('America/')) return 'USD';
  if (tz === 'Africa/Accra') return 'GHS';
  if (tz === 'Africa/Nairobi') return 'USD';
  if (tz === 'Africa/Johannesburg') return 'USD';
  return 'NGN';
}

/**
 * Generate 1-Click Google Calendar Direct Add URL
 */
export function generateGoogleCalendarUrl({
  title = 'EduVista Live Lesson',
  description = 'Live 1-on-1 tutoring session secured by EduVista Escrow.',
  tutorName = 'Verified Educator',
  subject = 'Academic Tutoring',
  dateString,
  timeWatString,
  durationMinutes = 60,
  roomUrl = 'https://eduvistar.com/#session-engine',
  fromTz = 'Africa/Lagos'
}) {
  const { hours: watHours, minutes: watMinutes } = parseTimeString(timeWatString);
  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth();
  let date = now.getDate();

  if (dateString) {
    const parts = dateString.split('-');
    if (parts.length === 3) {
      year = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10) - 1;
      date = parseInt(parts[2], 10);
    }
  }

  // UTC start: the slot's wall time is expressed in fromTz (the
  // teacher's timezone; Africa/Lagos by default, as before).
  const startUtc = new Date(wallTimeToUtcMs(year, month, date, watHours, watMinutes, isValidTimeZone(fromTz) ? fromTz : 'Africa/Lagos'));
  const endUtc = new Date(startUtc.getTime() + durationMinutes * 60 * 1000);

  const formatUtcDate = (d) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const dates = `${formatUtcDate(startUtc)}/${formatUtcDate(endUtc)}`;

  const eventTitle = encodeURIComponent(`EduVista Lesson: ${subject} with ${tutorName}`);
  const details = encodeURIComponent(
    `${description}\n\nInstructor: ${tutorName}\nSubject: ${subject}\n\nJoin Live Classroom: ${roomUrl}\n\nProtected by EduVista Escrow.`
  );
  const location = encodeURIComponent(roomUrl);

  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${eventTitle}&dates=${dates}&details=${details}&location=${location}`;
}

/**
 * Generate .ics (iCalendar) file and trigger download
 */
export function downloadIcsCalendarInvite({
  title = 'EduVista Live Lesson',
  description = 'Live tutoring session secured by EduVista Escrow.',
  tutorName = 'Verified Educator',
  subject = 'Academic Tutoring',
  dateString,
  timeWatString,
  durationMinutes = 60,
  roomUrl = 'https://eduvistar.com/#session-engine',
  fromTz = 'Africa/Lagos'
}) {
  const { hours: watHours, minutes: watMinutes } = parseTimeString(timeWatString);
  const now = new Date();
  let year = now.getFullYear();
  let month = now.getMonth();
  let date = now.getDate();

  if (dateString) {
    const parts = dateString.split('-');
    if (parts.length === 3) {
      year = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10) - 1;
      date = parseInt(parts[2], 10);
    }
  }

  const startUtc = new Date(wallTimeToUtcMs(year, month, date, watHours, watMinutes, isValidTimeZone(fromTz) ? fromTz : 'Africa/Lagos'));
  const endUtc = new Date(startUtc.getTime() + durationMinutes * 60 * 1000);

  const formatIcsTime = (d) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  const uid = `eduvista-${Date.now()}@eduvistar.com`;
  const cleanSummary = `EduVista Lesson: ${subject} with ${tutorName}`;
  const cleanDetails = `${description} Instructor: ${tutorName}. Subject: ${subject}. Join Room: ${roomUrl}`;

  const icsContent = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//EduVista Africa//Classroom Engine//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatIcsTime(new Date())}`,
    `DTSTART:${formatIcsTime(startUtc)}`,
    `DTEND:${formatIcsTime(endUtc)}`,
    `SUMMARY:${cleanSummary}`,
    `DESCRIPTION:${cleanDetails}`,
    `LOCATION:${roomUrl}`,
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    'DESCRIPTION:Lesson Reminder: Starting in 15 minutes',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `eduvista-lesson-${dateString || 'session'}.ics`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
