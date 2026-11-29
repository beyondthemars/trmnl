const SH = 'https://dienste.gdi-sh.de/WFS_SH_Baustelleninformationen';
const AUTOBAHN = 'https://verkehr.autobahn.de/o/autobahn';
const KIEL = 'https://ims.kiel.de/geodatenextern/services/Stadtplan/LHKielWmsWfs/MapServer/WFSServer';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const BERLIN = 'Europe/Berlin';
const localClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: BERLIN, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

// [west, south, east, north], WGS 84. Overlap at corridor boundaries is intentional.
const KIEL_AREA = [9.97, 54.22, 10.25, 54.47];
const B76_AREA = [9.44, 54.28, 10.17, 54.52];
const A7_AREA = [9.47, 54.040, 9.99, 54.523];
const SH_AREA = [9.44, 54.20, 10.37, 54.52];

function stateUrl(layer) {
  const [west, south, east, north] = SH_AREA;
  return `${SH}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=Baustelleninformationen:${layer}&OUTPUTFORMAT=GEOJSON&SRSNAME=EPSG:4326&BBOX=${south},${west},${north},${east},EPSG:4326`;
}

const SOURCES = [
  { id: 'sh-w', label: 'SH Warnungen', url: stateUrl('Verkehrsstoerungen'), kind: 'features' },
  { id: 'sh-b', label: 'SH Baustellen', url: stateUrl('Baustellen_SH'), kind: 'features' },
  { id: 'kiel', label: 'Stadt Kiel', url: `${KIEL}?request=GetFeature&service=WFS&typeName=Baustellen&outputFormat=geoJSON&srsName=EPSG:4326`, kind: 'features' },
  ...['A215', 'A7'].flatMap(road => ['warning', 'roadworks'].map(kind => ({
    id: `${road}-${kind}`, road, kind, label: `${road} ${kind === 'warning' ? 'Warnungen' : 'Baustellen'}`,
    url: `${AUTOBAHN}/${road}/services/${kind}`
  })))
];

function clean(value, limit = 130) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text;
}

function point(value) {
  return Array.isArray(value) && value.length >= 2 &&
    Number.isFinite(value[0]) && Math.abs(value[0]) <= 180 &&
    Number.isFinite(value[1]) && Math.abs(value[1]) <= 90;
}

// Clip a line segment to the rectangle, including crossings with both endpoints outside.
function intersects(a, b, area) {
  let enter = 0;
  let leave = 1;
  for (let axis = 0; axis < 2; axis++) {
    const delta = b[axis] - a[axis];
    const min = area[axis];
    const max = area[axis + 2];
    if (delta === 0) {
      if (a[axis] < min || a[axis] > max) return false;
      continue;
    }
    const low = (min - a[axis]) / delta;
    const high = (max - a[axis]) / delta;
    enter = Math.max(enter, Math.min(low, high));
    leave = Math.min(leave, Math.max(low, high));
    if (enter > leave) return false;
  }
  return true;
}

function geometryLines(geometry) {
  const c = geometry?.coordinates;
  switch (geometry?.type) {
    case 'Point': return [[c]];
    case 'MultiPoint': return c?.map(p => [p]) ?? [];
    case 'LineString': return [c];
    case 'MultiLineString': return c ?? [];
    case 'GeometryCollection': return geometry.geometries?.flatMap(geometryLines) ?? [];
    default: return [];
  }
}

function inArea(lines, area) {
  return lines.some(line => line.some((p, i) => intersects(line[Math.max(0, i - 1)], p, area)));
}

function berlinParts(time) {
  return Object.fromEntries(localClock.formatToParts(time).map(({ type, value }) => [type, value]));
}

function clockLabel(time, withYear = false) {
  const { year, month, day, hour, minute } = berlinParts(time);
  return `${day}.${month}.${withYear ? year.slice(-2) + ', ' : ' '}${hour}:${minute}`;
}

function shortText(value) {
  return clean(value, 1000)
    .replace(/halbseitig(?:ig)?e Sperrung mit Lichtsignalanlagenreg\w*/gi, 'Halbseitig gesperrt (Ampel)')
    .replace(/halbseitig(?:ig)?e Sperrung mit Verkehrszeichen/gi, 'Halbseitig gesperrt (beschildert)')
    .replace(/halbseitige Sperrung/gi, 'Halbseitig gesperrt')
    .replace(/\b(?:Anschlussstelle|Anschluss) /gi, '')
    .replace(/\bRi(?:chtung|Fa)\s+/gi, '→ ')
    .replace(/\s+->\s+/g, ' → ')
    .replace(/\s+-\s+/g, ' – ');
}

function berlinTime(date, time) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(wall)) return NaN;
  const matches = [wall - HOUR, wall - 2 * HOUR].filter(value => {
    const { year, month, day, hour, minute } = berlinParts(value);
    return `${year}-${month}-${day} ${hour}:${minute}` === `${date} ${time}`;
  });
  return matches.length === 1 ? matches[0] : NaN;
}

function germanDate(value) {
  const [day, month, year] = value.split('.');
  return `${year.length === 2 ? '20' + year : year}-${month}-${day}`;
}

function explicitTime(value) {
  return typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? Date.parse(value) : NaN;
}

function phase(start, end, now) {
  if (end <= now) return null;
  if (start > now + DAY) return null;
  if (start > now) return { key: 'soon', start };
  if (start <= now) return { key: 'works', start };
  return { key: 'unknown' };
}

function autobahnPhase(item, description, now) {
  const dates = [];
  let recurrence = false;
  for (const line of description) {
    const single = /^(\d{2}\.\d{2}\.\d{2,4}) von (\d{2}:\d{2}) bis (\d{2}:\d{2}) Uhr\.?$/.exec(line);
    if (single) {
      const date = germanDate(single[1]);
      const start = berlinTime(date, single[2]);
      const end = berlinTime(date, single[3]);
      if (start < end) dates.push({ start, end });
      continue;
    }
    const repeat = /^Jeden (.+) zwischen dem (\d{2}\.\d{2}\.\d{2,4}) und dem (\d{2}\.\d{2}\.\d{2,4}) von (\d{2}:\d{2}) bis (\d{2}:\d{2}) Uhr\.?$/.exec(line);
    if (!repeat || repeat[4] >= repeat[5]) continue;
    recurrence = true;
    const { year, month, day } = berlinParts(now);
    const today = Date.parse(`${year}-${month}-${day}T00:00:00Z`);
    const weekdays = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
    for (const offset of [0, 1, 2]) {
      const candidate = new Date(today + offset * DAY);
      const date = candidate.toISOString().slice(0, 10);
      if (date < germanDate(repeat[2]) || date > germanDate(repeat[3]) ||
          !repeat[1].includes(weekdays[candidate.getUTCDay()])) continue;
      const start = berlinTime(date, repeat[4]);
      const end = berlinTime(date, repeat[5]);
      if (start < end) dates.push({ start, end });
    }
  }
  if (dates.length || recurrence) {
    return dates.sort((a, b) => a.start - b.start)
      .map(({ start, end }) => phase(start, end, now)).find(Boolean) ?? null;
  }

  const describedTime = label => {
    const line = description.find(value => value.startsWith(label + ': '));
    const parts = /^\w+: (\d{2}\.\d{2}\.\d{2,4}) um (\d{2}:\d{2}) Uhr/.exec(line ?? '');
    return parts ? berlinTime(germanDate(parts[1]), parts[2]) : NaN;
  };
  const start = explicitTime(item.startTimestamp) || describedTime('Beginn');
  const end = explicitTime(item.endTimestamp) || describedTime('Ende');
  if ((item.future === true || item.future === 'true') && !(start > now)) return { key: 'unknown' };
  return phase(start, end, now);
}

function statePhase(value, now) {
  const windows = clean(value, 100).split(/\s+bis\s+/i);
  const [start, end] = windows.map(explicitTime);
  if (Number.isFinite(start) && Number.isFinite(end)) return phase(start, end, now);

  // The SH phase strings observed in production have no documented time zone.
  // Use a conservative margin for UTC vs. Berlin and keep uncertain times visible.
  const normalize = text => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)
    ? Date.parse(text.replace(' ', 'T') + 'Z') : NaN;
  const [startWall, endWall] = windows.map(normalize);
  if (endWall <= now || startWall - 2 * HOUR > now + DAY) return null;
  if (startWall <= now && endWall - 2 * HOUR > now) return { key: 'works' };
  return { key: 'unknown' };
}

function stateRegion(road, lines) {
  if (road === 'A7' || road === 'A215') return '';
  if (road === 'B76' && inArea(lines, B76_AREA)) return 'B76';
  return inArea(lines, KIEL_AREA) ? 'Kiel' : '';
}

// Road names verified against © OpenStreetMap contributors near SH feature
// geometries. Match by reported road code AND location, never by code alone.
const KIEL_STREET_SECTIONS = [
  ['K27', 10.07703, 54.36688, 'Eckernförder Straße'],
  ['K27', 10.06580, 54.37001, 'Eckernförder Straße'],
  ['L50', 10.07417, 54.33208, 'Claus-Sinjen-Straße', 'Kronshagen'],
  ['L44', 10.06015, 54.43221, 'Osdorfer Landstraße'],
  ['L39', 10.25206, 54.23945, 'Preetzer Landstraße']
];

function kielStreet(roadCode, lines) {
  const matches = KIEL_STREET_SECTIONS.filter(([code, lon, lat]) =>
    code === roadCode && inArea(lines, [lon - 0.00045, lat - 0.00028, lon + 0.00045, lat + 0.00028]));
  if (!matches.length || new Set(matches.map(match => match[3])).size !== 1) return null;
  const [, , , name, place] = matches[0];
  return { name, place };
}

function normalizeFeature(source, item, now) {
  const fields = item?.properties;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('properties');
  if (source.id === 'kiel') {
    const title = clean(fields.Strasse || fields.STRASSE || fields.Straße || fields.Name ||
      fields.NAME || fields.Titel || fields.BEZEICHNUNG);
    const detail = clean(fields.Beschreibung || fields.BESCHREIBUNG || fields.Text);
    return { key: 'unknown', title: title || 'Baustelle im Stadtgebiet', detail: detail || 'Zeitraum prüfen', road: 'Kiel' };
  }

  const roadName = clean(fields.Straßenname).replace(/\s+/g, '').toUpperCase();
  const lines = geometryLines(item.geometry);
  if (!lines.length || !lines.every(line => Array.isArray(line) && line.length && line.every(point))) {
    throw new Error('geometry');
  }
  const road = stateRegion(roadName, lines);
  if (!road) return null;

  if (source.id === 'sh-w') {
    const chronic = /Dauermeldung|Baustelle/i.test(fields.Kategorie ?? '');
    return {
      key: chronic ? 'works' : 'acute', road, title: clean(shortText(fields.Ereignis)) || 'Verkehrsstörung',
      detail: clean(shortText(fields.Ort || fields.Dauer).replace(new RegExp('^' + road + '\\s+', 'i'), '')), urgent: /hoch|sehr|dringend|gefahr/i.test(fields.Dringlichkeit ?? ''),
      updated: clean(fields.AKTUALITÄT)
    };
  }

  const timing = statePhase(fields.Dauer_der_Bauphase, now);
  if (!timing) return null;
  const restriction = shortText(fields.Verkehrseinschränkung || fields.Art_der_Maßnahme);
  const hint = shortText(fields.Hinweise_zur_Verkehrsführung)
    .replace(/^Kiel,\s*/i, '').replace(/\s*\(K-KI\d+\)/gi, '')
    .replace(/Vollsperrung der Fahrbahn/gi, text => /Vollsperrung/i.test(restriction) ? '' : text)
    .trim();
  const speed = Number(fields.Höchstgeschwindigkeit_in_km_h);
  const street = road === 'Kiel' ? kielStreet(roadName, lines) : null;
  const reportedStreet = clean(fields.Straßenname);
  const roadCode = /^(?:[ABKL]\d+|G)$/i.test(roadName);
  const title = clean(restriction) || 'Baustelle';
  const location = hint || (!roadCode && roadName !== road.toUpperCase() ? reportedStreet : '');
  const detail = [
    street ? title : location || (road === 'Kiel' ? 'Straßenname fehlt' : ''),
    street && hint ? hint : '',
    speed > 0 ? `Tempo ${speed}` : ''
  ].filter(Boolean).join(' · ');
  return {
    ...timing, road: street?.place ?? (street && road === 'Kiel' ? 'Raum Kiel' : road),
    title: street ? street.name : title, detail: clean(detail, 95),
    urgent: /Vollsperrung/i.test(restriction),
    updated: clean(fields.Letztes_Aktualisierungsdatum)
  };
}

function normalizeAutobahn(source, item, now) {
  if (!item || typeof item !== 'object' || !clean(item.title)) throw new Error('item');
  if (source.road === 'A7') {
    let lines = geometryLines(item.geometry);
    const coordinate = item.coordinate;
    if (!lines.length && coordinate?.long != null && coordinate?.lat != null) {
      lines = [[[Number(coordinate.long), Number(coordinate.lat)]]];
    }
    if (!lines.length || !lines.every(line => Array.isArray(line) && line.length && line.every(point))) {
      throw new Error('geometry');
    }
    if (!inArea(lines, A7_AREA)) return null;
  }
  const description = Array.isArray(item.description) ? item.description.filter(line => typeof line === 'string') : [];
  const timing = source.kind === 'warning' ? { key: 'acute' } : autobahnPhase(item, description, now);
  if (!timing) return null;
  const section = clean(shortText(item.title.replace(/^A\s?\d+\s*\|\s*/i, '')), 95);
  const direction = clean(shortText(item.subtitle), 58);
  const warningText = description.map(line => clean(shortText(line))).find(Boolean);
  const speed = /Max\.\s*(\d+)\s*km\/h/i.exec(description.join(' '))?.[1];
  const impact = item.isBlocked === true || item.isBlocked === 'true' ? 'Gesperrt' :
    speed ? `Tempo ${speed}` : '';
  return {
    ...timing, road: source.road,
    title: source.kind === 'warning' && warningText ? warningText : section,
    detail: [source.kind === 'warning' && warningText ? section : '', direction, source.kind === 'roadworks' ? impact : ''].filter(Boolean).join(' · '),
    urgent: item.isBlocked === true || item.isBlocked === 'true'
  };
}

async function fetchSource(source, signal) {
  const response = await fetch(source.url, { signal, headers: { Accept: 'application/json, application/geo+json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function getSource(source, input, signal, now) {
  const rows = payload => source.kind === 'features'
    ? (payload?.type === 'FeatureCollection' ? payload.features : undefined)
    : payload?.[source.kind];
  // The single Polling URL exposes fields at the root. Recover directly if TRMNL
  // delivered no data (e.g. polling validation rejected the response).
  const payload = source.id === 'sh-w' && Array.isArray(rows(input))
    ? input : await fetchSource(source, signal);
  const items = rows(payload);
  if (!Array.isArray(items)) throw new Error('schema');
  let incomplete = Number(payload.numberMatched ?? 0) > items.length;
  const events = [];
  for (const item of items) {
    try {
      const event = source.kind === 'features'
        ? normalizeFeature(source, item, now) : normalizeAutobahn(source, item, now);
      if (event) events.push(event);
    } catch {
      incomplete = true;
    }
  }
  return { events, incomplete };
}

async function run(input = {}) {
  const now = Date.now();
  const signal = AbortSignal.timeout(3700);
  const results = await Promise.allSettled(SOURCES.map(source => getSource(source, input, signal, now)));
  const failures = [];
  const events = [];
  results.forEach((result, index) => {
    if (result.status === 'rejected' || result.value.incomplete) failures.push(SOURCES[index].label);
    if (result.status === 'fulfilled') events.push(...result.value.events);
  });

  const seen = new Set();
  const unique = events.filter(event => {
    const identity = JSON.stringify([event.key, event.road, event.title, event.detail, event.start]);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
  const groups = [
    ['acute', 'Akut'], ['works', 'Laufende Baustellen'],
    ['soon', 'Beginn in 24 h'], ['unknown', 'Zeitraum prüfen']
  ].map(([key, label]) => {
    const rows = unique.filter(event => event.key === key).sort((a, b) =>
      Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)) ||
      (key === 'soon' ? a.start - b.start : 0) ||
      (b.updated ?? '').localeCompare(a.updated ?? '') ||
      a.road.localeCompare(b.road, 'de'));
    return {
      label, count: rows.length,
      items: rows.slice(0, 5).map(({ road, title, detail, start }) => ({
        road, title, detail, time: key === 'soon' ? clockLabel(start) : ''
      }))
    };
  }).filter(group => group.count);

  return {
    vf_checked_at: clockLabel(now, true),
    vf_failures: failures.join(', '),
    vf_groups: groups
  };
}
