# Trailbook

Training log built around Garmin Connect: your whole activity history and every new
activity as maps, charts and statistics. Strava exports and FIT/GPX/TCX files can bring in
older history. Opens from the sidebar (Ingress).

## Data

- Database and imported files: the app's own storage (`/data`), included in HA backups of
  the app.
- Watched folder: choose it in Settings › Data. Allowed: `/share`, `/media` (read only) and
  `/config` (this app's config folder), e.g. `/share/trailbook`.
- Exports: `/share/trailbook-exports`.

## AI assistant (MCP)

Settings › MCP gives an assistant such as Claude Desktop read-only access to what you switch on
for each person: Activities, Sleep, Travel, Fitness. Switch it on, download the extension, install it on a computer in your
network (Claude Desktop › Settings › Extensions › Advanced settings › Install extension, not
*Connectors*) and paste the token. The port is closed at first: enter 8100 under *Configuration* ›
*Network*, save and restart the app (clear the field to close it again). That port serves nothing
but the MCP. It is plain HTTP for your own network: do not forward it on your router. What the
assistant reads is sent to its provider.

## Updates

A new version updates the database automatically on start. An older version cannot open a
database that a newer one has upgraded, so tick *Create backup* in the update dialog if you may
want to go back.
