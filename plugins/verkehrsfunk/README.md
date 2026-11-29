# Verkehrsfunk Kiel

Eigenständiges privates Plugin für TRMNL OG und X. Es zeigt Verkehrsstörungen und Baustellen für Kiel, die B76 Kiel–Schleswig, die gesamte A215 und die A7 von Schleswig/Schuby bis Neumünster-Süd in beiden Richtungen. TRMNL Cloud übernimmt alle Abrufe und rendert die Anzeige alle 15 Minuten. Die Darstellung enthält Zeitpunkt und Quellen des Abrufs. Die Angaben können sich zwischen zwei Abrufen ändern.

## Einrichtung in TRMNL

1. ZIP aus dem Inhalt von `src/` erstellen. Im Repository-Hauptordner geht das mit:

   ~~~sh
   (cd plugins/verkehrsfunk/src && zip -j ../verkehrsfunk.zip settings.yml *.liquid transform.js)
   ~~~

2. In TRMNL **Plugins → Private Plugins → Import new** öffnen und die ZIP-Datei auswählen. Die sieben Dateien liegen direkt auf der obersten ZIP-Ebene. Für ein eigenes privates Plugin wird die entsprechende Developer-/BYOD-Berechtigung benötigt.
3. In **Edit Markup → Serverless** prüfen, dass **Node** ausgewählt und das Skript geladen ist. Falls der Importer es nicht übernommen hat, den Inhalt von `src/transform.js` dort einfügen. In den Einstellungen **Polling**, **GET**, die URL aus `src/settings.yml` und **15 Minuten** prüfen.
4. **Force Refresh** ausführen. Unter **Your Variables** nach `vf_checked_at`, `vf_groups` und `vf_failures` sehen. Die vier Layouts in der Vorschau für das jeweilige Gerät öffnen und das Plugin bzw. einen Mashup zur Playlist hinzufügen.
5. Optional: GitHub Sync für diese einzelne Plugin-Instanz mit `plugins/verkehrsfunk/src` verbinden.

Die ZIP ist ein Private-Plugin-Import im TRMNL-Rezeptformat. Ein öffentlicher Recipe-Eintrag ist für die Installation entbehrlich. [TRMNL-Importformat](https://help.trmnl.com/en/articles/10542599-importing-and-exporting-private-plugins) · [GitHub Sync](https://help.trmnl.com/en/articles/15977899-github-sync)

## Layouts

| TRMNL-Layout | Darstellung |
| --- | --- |
| `full` | Bis zu fünf Einträge je Abschnitt. Auf breiten Ansichten zwei Spalten. |
| `half_horizontal` | Ein Eintrag je Abschnitt in zwei Spalten, mit kompakterer Schrift. |
| `half_vertical` | Bis zu zwei Einträge je Abschnitt untereinander. |
| `quadrant` | Ein Eintrag je Abschnitt. Ab 350 px Innenbreite zwei Spalten. |

Diese vier Dateien entsprechen den offiziellen Plugin- und Mashup-Ansichten. Die Schrift und der Spaltenwechsel reagieren auf die verfügbare Breite. OG und X verwenden dieselben Vorlagen für ihre nativen Auflösungen von 800 × 480 bzw. 1872 × 1404 sowie die entsprechenden gedrehten Ansichten. Das Layout zeigt die Anzahl der Treffer je Abschnitt. Längere Texte dürfen umbrechen. Bei Platzmangel blendet die Ansicht ganze Einträge aus und zeigt ihre Anzahl an. [TRMNL-Layouts](https://help.trmnl.com/en/articles/17434704-installing-community-recipes) · [TRMNL X Framework](https://trmnl.com/framework/docs/3.4/trmnl_x_guide/) · [Geräteauflösungen](https://help.trmnl.com/en/articles/11479051-image-display)

## Quellen und Abdeckung

- **Land Schleswig-Holstein:** WFS-Layer `Verkehrsstoerungen` und `Baustellen_SH`, beide mit serverseitiger BBOX. Für diesen WFS verwendet `BBOX=…,EPSG:4326` die Reihenfolge Breitengrad, Längengrad. Die zurückgegebenen GeoJSON-Koordinaten sind Längengrad, Breitengrad. Die B76 wird über Straßennummer und tatsächlichen Schnitt der Geometrie mit dem Korridor erkannt. Die SH-Meldungen für Kiel verwenden eine BBOX als Näherung für das Stadtgebiet. Randtreffer in Nachbargemeinden sind möglich. [OGC WFS 2.0 Standard](https://docs.ogc.org/is/09-025r2/09-025r2.html)
- **Autobahn GmbH:** `warning` und `roadworks` jeweils für A215 und A7. Die der A7 zugeordneten Geometrien müssen die Abschnitts-BBOX schneiden. Linien, die das Gebiet mit beiden Endpunkten außerhalb durchqueren, zählen ebenfalls. Ohne Liniengeometrie kann der gemeldete Punkt verwendet werden. Die Abschnittsgrenzen sind angenähert. Meldungen mit erkennbarer Richtung behalten diese im Detailtext. [A7-Baustellendaten](https://verkehr.autobahn.de/o/autobahn/A7/services/roadworks)
- **© Landeshauptstadt Kiel, Amt für Bauordnung, Vermessung und Geoinformation (CC BY 4.0):** Der kommunale Layer `Baustellen` ist zusätzlich eingebunden. Am 29.11.2026 lieferte der Server eine HTML-Wartungsseite mit HTTP 200. Feldzuordnung, Aktualität und Abdeckung dieses Layers bleiben bis zu einer erfolgreichen GeoJSON-Antwort offen. Kommunale Einträge erscheinen bis zur Bestätigung des Zeitformats unter **Zeitraum prüfen**. Die SH-Quelle deckt weiterhin ihre eigenen Meldungen für Kiel ab. [Datensatz und Lizenz](https://www.geoportal.de/info/bd1fd82d-4ebd-41c5-ba29-794e4504d786)

Akute Störungen stehen zuerst, Vollsperrungen bzw. dringende Meldungen innerhalb ihrer Gruppe vorn. Laufende Baustellen erscheinen separat. **Beginn in 24 h** verwendet auswertbare Zeitstempel oder eindeutig erkennbare deutsche Zeitfenster (inklusive wiederkehrender Wochentage) in Europe/Berlin. Die beobachteten SH-Bauphasen haben keine explizite Zeitzone. Sie erscheinen während einer sicher laufenden Phase als laufend und bei unsicheren Zeiten unter **Zeitraum prüfen**. Abgelaufene bzw. zuverlässig erst später beginnende Baustellen werden ausgeblendet.

Bei HTTP-Fehlern, falschem Datenformat, unbrauchbaren Geometrien oder einer erkennbar gekürzten Antwort zeigt die Ansicht **Daten unvollständig** mit Quelle und erhält Treffer aus den verfügbaren Daten. Eine leere Erfolgsansicht erscheint erst nach einem verwertbaren Abruf aller Quellen. Bei Problemen mit der TRMNL-Plattform selbst kann das zuletzt gerenderte Bild stehen bleiben. Das Abrufdatum bleibt auf diesem Bild sichtbar.

Für Kieler SH-Meldungen mit bloßer Straßennummer gleicht das Plugin die Geometrie mit ausgewählten, am 29.11.2026 geprüften Straßenabschnitten ab. Dazu zählen die Eckernförder Straße und die Claus-Sinjen-Straße. Die Zuordnung gilt nur in unmittelbarer Nähe der geprüften Position und funktioniert mit eingebauten Daten. Andere Meldungen verwenden den Orts- oder Straßentext der Quelle, soweit er vorliegt. Fehlt ein zuordenbarer Name, steht „Straßenname fehlt“. [© OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright)

## Warum TRMNL Serverless nötig ist

TRMNL unterstützt mehrere native Polling-URLs, je Zeile eine URL unter `IDX_0`, `IDX_1` usw. Das kombinierte Polling-Ergebnis darf 100 KB groß sein. Liquid verarbeitet die Daten erst danach. Am 29.11.2026 lagen A7-Baustellen bei 497.729 Bytes und die SH-Baustellen selbst nach BBOX bei 115.180 Bytes. WFS `COUNT` funktioniert, könnte aber regionale Treffer still abschneiden. Die geprüfte GeoJSON-Ausgabe lieferte bei `COUNT=1` keine Treffer-Gesamtzahl. [TRMNL Multi-Polling](https://help.trmnl.com/en/articles/12689499-dynamic-polling-urls) · [Polling-Limits](https://help.trmnl.com/en/articles/17434705-plugin-strategies) · [Liquid-Filter](https://help.trmnl.com/en/articles/10347358-custom-plugin-filters)

Deshalb pollt TRMNL nur SH-Warnungen direkt. TRMNL Serverless holt die übrigen Antworten parallel selbst und kann die SH-Warnungen bei fehlenden Polling-Daten direkt nachladen. Der Abruf hat ein gemeinsames Timeout von 3,7 Sekunden innerhalb der dokumentierten fünf Sekunden für den Serverless-Lauf. Nur aufbereitete Treffer, Abschnittszähler und Status gehen an Liquid. Beim Live-Test waren das rund 1,1 KB. Der Ansatz benötigt weder Home Assistant noch einen eigenen Dienst. [TRMNL Serverless](https://help.trmnl.com/en/articles/14130649-serverless)

## Tests

~~~sh
node plugins/verkehrsfunk/tests/test.mjs
~~~

Die synthetischen Fixtures prüfen u. a. Grenzfälle der Geometrie, Reihenfolge, 24-Stunden-Zeitfenster, unlesbare oder fehlende Quellen und alle vier Layout-Einstiege. Zusätzlich lief die Umwandlung am 29.11.2026 lokal gegen die sieben öffentlichen Endpunkte. Sechs lieferten gültiges JSON. Der Kieler WFS wurde als unvollständige Quelle gemeldet. Alle vier Layouts passten in einer lokalen Browser-Vorschau mit Testdaten auf die nominellen OG- und X-Ansichten in Hoch- und Querformat (16 Kombinationen). TRMNL-Import, Abruf aus der TRMNL Cloud und physische Geräteprüfung stehen aus.
