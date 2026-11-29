import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const code = await fs.readFile(new URL('../src/transform.js', import.meta.url), 'utf8');
const settings = await fs.readFile(new URL('../src/settings.yml', import.meta.url), 'utf8');
const shared = await fs.readFile(new URL('../src/shared.liquid', import.meta.url), 'utf8');
const now = Date.parse('2026-11-29T18:40:00Z');
class FixedDate extends Date {
  static now() { return now; }
}

const collection = (...features) => ({ type: 'FeatureCollection', features });
const feature = (road, coords, properties = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: coords },
  properties: { Straßenname: road, ...properties }
});
const a7crossing = {
  title: 'A7 | Grenze Nord – Grenze Süd',
  geometry: { type: 'LineString', coordinates: [[9.49, 54.60], [9.94, 53.99]] },
  subtitle: 'Flensburg -> Hamburg',
  startTimestamp: '2026-01-01T00:00:00+01:00'
};
const recurring = {
  title: 'A215 | Kiel – Bordesholm',
  subtitle: 'Kiel -> Neumünster',
  future: true,
  description: ['Jeden Montag, Dienstag, Mittwoch, Donnerstag und Freitag zwischen dem 30.11.26 und dem 18.12.26 von 09:00 bis 16:00 Uhr.']
};

// Synthetic fixtures. The shape and German recurring-time wording follow the source APIs.
const defaults = {
  'sh-w': collection(), 'sh-b': collection(), kiel: collection(),
  'A7-warning': { warning: [] }, 'A7-roadworks': { roadworks: [] },
  'A215-warning': { warning: [] }, 'A215-roadworks': { roadworks: [] }
};

async function scenario(overrides = {}, input = {}) {
  const requested = [];
  const fetch = async (url, { signal }) => {
    assert.ok(signal instanceof AbortSignal);
    const source = sources.find(item => item.url === url);
    assert.ok(source, url);
    requested.push(source.id);
    const data = { ...defaults, ...overrides }[source.id];
    return data instanceof Response ? data : Response.json(data);
  };
  const { run, SOURCES: sources, berlinTime } = vm.runInNewContext(
    code + '\n({run, SOURCES, berlinTime})', { fetch, AbortSignal, Date: FixedDate }
  );
  const result = JSON.parse(JSON.stringify(await run(input)));
  return { result, requested, sources, berlinTime };
}

const baseline = await scenario();
assert.match(baseline.result.vf_checked_at, /19:40/);
assert.equal(baseline.result.vf_failures, '');
assert.deepEqual(baseline.result.vf_groups, []);
assert.equal(baseline.requested.length, 7);
assert.equal(settings.match(/^polling_url: (.+)$/m)[1], baseline.sources[0].url);
assert.ok(Number.isNaN(baseline.berlinTime('2026-10-25', '02:30')));
assert.ok(Number.isNaN(baseline.berlinTime('2026-03-29', '02:30')));

const { result, requested } = await scenario({
  kiel: new Response('<html>Wartungsarbeiten</html>'),
  'A7-warning': { warning: [
    { ...a7crossing, title: 'A7 | Beide Endpunkte außerhalb', isBlocked: 'true', description: ['Vollsperrung'] },
    { title: 'A7 | Zu weit südlich', coordinate: { lat: 54.01, long: 9.93 } },
    { title: 'A7 | Zu weit nördlich', coordinate: { lat: 54.62, long: 9.49 } }
  ] },
  'A7-roadworks': { roadworks: [
    { ...a7crossing, startTimestamp: undefined,
      description: ['Beginn: 27.01.25 um 00:00 Uhr', 'Ende: 31.03.27 um 05:00 Uhr'] },
    { ...a7crossing, title: 'A7 | Abgelaufen', endTimestamp: '2026-11-29T08:00:00+01:00' }
  ] },
  'sh-b': collection(feature('L50', [10.13, 54.32], {
    Dauer_der_Bauphase: '2026-11-20 00:00:00 bis 2026-12-01 00:00:00',
    Verkehrseinschränkung: 'Halbseitigige Sperrung mit Verkehrszeichen',
    Hinweise_zur_Verkehrsführung: 'Kiel, Winterbeker Weg (K-KI35)'
  })),
  'A215-roadworks': { roadworks: [
    { ...recurring, title: 'A215 | Anschluss Westring - Bordesholm',
      description: [...recurring.description, 'Max. 80 km/h'] },
    { ...recurring, title: 'A215 | Später', description: ['01.12.26 von 09:00 bis 16:00 Uhr'] },
    { ...recurring, title: 'A215 | Termin ohne Datum', description: ['Später'] }
  ] }
}, collection(
  feature('B 76', [9.77, 54.48], { Ereignis: 'Unfall', Dringlichkeit: 'Normal' }),
  feature('B76', [10.3, 54.17], { Ereignis: 'B76 außerhalb' }),
  feature('A1', [10.91, 54.0], { Ereignis: 'Fernmeldung' })
));
assert.ok(!requested.includes('sh-w'));
assert.equal(result.vf_failures, 'Stadt Kiel');
assert.deepEqual(result.vf_groups.map(group => group.label), [
  'Akut', 'Laufende Baustellen', 'Beginn in 24 h', 'Zeitraum prüfen'
]);
assert.deepEqual(result.vf_groups[0].items.map(item => item.title), ['Vollsperrung', 'Unfall']);
assert.equal(result.vf_groups[1].count, 2);
assert.ok(result.vf_groups[1].items.some(item =>
  item.title === 'Halbseitig gesperrt (beschildert)' && item.detail === 'Winterbeker Weg'));
assert.equal(result.vf_groups[2].items[0].title, 'Westring – Bordesholm');
assert.equal(result.vf_groups[2].items[0].detail, 'Kiel → Neumünster · Tempo 80');
assert.equal(result.vf_groups[2].count, 1);
assert.match(result.vf_groups[2].items[0].time, /30\.11\. 09:00/);
assert.equal(result.vf_groups[3].items[0].title, 'Termin ohne Datum');

const named = await scenario({
  'sh-b': collection(...[
    ['K27', [10.07703, 54.36688]],
    ['L50', [10.07417, 54.33208]],
    ['L39', [10.25206, 54.23945]],
    ['K27', [10.12, 54.34]]
  ].map(([road, coords]) => feature(road, coords, {
    Dauer_der_Bauphase: '2026-11-20 00:00:00 bis 2026-12-01 00:00:00',
    Verkehrseinschränkung: 'Vollsperrung'
  })))
});
// An unrelated location sharing the same road number must not inherit the name.
const namedRows = named.result.vf_groups[0].items;
assert.ok(namedRows.some(item => item.title === 'Eckernförder Straße'));
assert.ok(namedRows.some(item => item.road === 'Kronshagen' && item.title === 'Claus-Sinjen-Straße'));
assert.ok(namedRows.some(item => item.title === 'Vollsperrung' && item.detail === 'Straßenname fehlt'));

const degraded = await scenario({
  'A215-warning': new Response('', { status: 503 }),
  'A7-warning': {},
  'sh-b': { ...collection(), numberMatched: 5 },
  'A7-roadworks': { roadworks: [{ title: 'A7 | Fehlende Geometrie' }] }
});
assert.equal(degraded.result.vf_failures, 'SH Baustellen, A215 Warnungen, A7 Warnungen, A7 Baustellen');
assert.deepEqual(degraded.result.vf_groups, []);
assert.match(shared, /elsif checked_at != blank and failures == blank/);
assert.match(shared, /item\.title \| escape/);

for (const [file, variant] of Object.entries({
  full: 'full', half_horizontal: 'wide', half_vertical: 'tall', quadrant: 'compact'
})) {
  const markup = await fs.readFile(new URL(`../src/${file}.liquid`, import.meta.url), 'utf8');
  assert.ok(markup.includes(`render "vf_board", variant: "${variant}"`));
}
console.log('Verkehrsfunk: Filter, Zeitfenster, Quellenausfälle und vier Layout-Einstiege geprüft.');
