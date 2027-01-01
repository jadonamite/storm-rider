# Storm Rider

Storm and severe-weather risk for any place on Earth over the next 1 to 120 hours. Give it a city,
a region or a `lat,lon` and it returns the peak gust, the rain total, a 0 to 1 risk score and a grade
(low, moderate, high, severe), with the official warnings that cover the place.

Live at https://stormrider.namite.xyz. It is also a Telegraph Miner for the `STORM_ALERT_GENERAL`
Intent; the Miner YAML is at [`miner/storm-rider.yaml`](miner/storm-rider.yaml).

## How it works

- **Forecast.** Each call cuts a small box around the place out of NOAA's GFS 0.25 degree run on
  NOMADS (`filter_gfs_0p25`) and reads the GRIB2 file with a small reader in `src/grib.js`: gust,
  10 m wind, accumulated rain and CAPE, in 3-hour steps, from the newest published cycle. Raw GFS
  gusts read low, so the peak gust is the larger of the model gust and 1.6 times the 10 m wind.
- **Warnings.** The US National Weather Service by point, MeteoAlarm for 38 European countries
  (matched by area name) and GDACS tropical cyclone and flood alerts worldwide.
  In Australia, Bureau of Meteorology warnings are read for the forecast district, city area and fire
  district holding the place (Bureau of Meteorology, (c) Commonwealth of Australia). Coastal waters
  warnings are not read.
- **Score.** Four parts, each 0 to 1: wind `(peak gust - 30) / 90`, rain (window total / 100 mm or
  wettest 3 hours / 40 mm), thunder (CAPE of at least 1000 J/kg with rain) and the strongest
  warning. The score is the largest part. Low is below 0.25, moderate below 0.5, high below 0.75,
  severe above.

Every answer carries the formula, the model run, the forecast steps and the feeds it read.

## API

```
GET /v1/storm/alert?location=Manila&window_hours=48
GET /v1/storm/alert?query=Is there a storm warning for Bergen tomorrow?
GET /v1/storm/health
```

| Field | Meaning |
|---|---|
| `location` | The place, as geocoded |
| `risk_score` | 0 to 1 |
| `risk_level` | low, moderate, high or severe |
| `peak_gust_kmh` | Highest gust in the window |
| `precipitation_mm` | Rain total over the window |
| `window` | The hours covered, in UTC |
| `alerts` | Official warnings that cover the place |
| `answer` | One paragraph that answers the question |

No key. Answers are cached for 5 minutes unless a warning feed failed.

## Run it

It needs Node 20 or later and has no dependencies.

```
npm test
PORT=8791 npm start      # API and page on http://localhost:8791
```

On Vercel, `api/storm.js` serves `/v1/storm/*` (see `vercel.json`) and `site/` is the static page.

## Layout

```
src/grib.js       GRIB2 reader (grid 3.0, products 4.0 and 4.8, packing 5.0)
src/gfs.js        NOMADS cut-out and forecast steps
src/warnings.js   NWS, MeteoAlarm, Bureau of Meteorology and GDACS
src/bom.js        Australian warnings from the Bureau's FTP server, matched by district
src/ftp.js        minimal anonymous FTP client
data/             district boundaries, built by scripts/bom-areas.py
src/geocode.js    Open-Meteo geocoder, then Nominatim
src/storm.js      question parsing, score and answer
src/http.js       request handler
api/storm.js      Vercel function
server.js         local server
site/             the page, legal pages, icons and a copy of the Miner YAML
miner/            the Telegraph Miner YAML
```
