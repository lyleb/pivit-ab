# Signals load test

Local measurements for `POST /api/signals/pv`. These figures are from one machine in this workspace, with Postgres on the same machine. They are not from Railway and they are not from production.

The run used migration 027, a sample rate of 1 (every page view stored), and `SIGNALS_RATE_LIMIT=1000000` so the per-address cap would not hide ingest latency. The production default cap is 300 requests a minute per address. The address is hashed before it is stored. The live snippet was not sending these requests.

## How to run

Point `DATABASE_URL` at a local database, never the live Railway database. Start pivitlab, then hammer it:

```
DATABASE_URL=postgres://ubuntu@/pivit_signals_load?host=/var/run/postgresql \
  PORT=3099 SIGNALS_RATE_LIMIT=1000000 node src/server.js
```

```
DATABASE_URL=postgres://ubuntu@/pivit_signals_load?host=/var/run/postgresql \
  node scripts/loadtest-signals.js \
  --url http://127.0.0.1:3099 --seed --rps 50,200,500 --seconds 10
```

`--seed` creates one agency and one site with Signals switched on, and refuses a URL that looks like Railway. `--site-key` uses a site that already exists. `--rps` and `--seconds` change the stages. The script prints p50, p95 and p99 from completed responses, the error rate, the raw rows written, and the time to roll up the current London day.

## Results

10 seconds at each target rate. Achieved rate is what the client actually completed. Latency is milliseconds. Error rate counts non-2xx responses, socket errors and timeouts. 204 is success.

| Target rps | Achieved rps | p50 | p95 | p99 | Error rate | Rows written |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 53 | 3.8 | 10.5 | 44.3 | 0% | 538 |
| 200 | 208 | 5.7 | 11.4 | 16.0 | 0% | 2,103 |
| 500 | 542 | 3.5 | 23.6 | 38.4 | 0% | 5,438 |

8,079 raw rows in total. The 50 rps stage is a short sample, so its p99 is noisier than the longer stages. The client counted a handful fewer completed responses than rows written, because a few inserts were still committing when each stage's count was taken.

The roll-up of that London day (`2026-11-28`) took **15.5 ms**. It replaced 40 daily rows (20 paths × 2 devices) and the scaled page-view total was 8,079, matching the raw rows because the sample rate was 1. Running it again replaces those rows.

`signal_pageviews` used about 1.4 MB including its index, about **174 bytes a row**. The daily table was one 32 KB page at this cardinality.

## Railway estimate

**Estimate from this local run, not from production.**

One million page views a month is about **0.4 requests a second** on average (`1,000,000 / 30 / 24 / 3600`). A busy hour at ten times the average is still only a few requests a second. This 4-vCPU VM kept up with about 540 requests a second for ten seconds, with p99 under 40 ms and no errors. That is far above a million page views a month.

At a sample rate of 1 and a 7-day raw keep, a million page views a month leaves about `1,000,000 × 7 / 30` rows in the window, roughly **40–50 MB** including the index, using the 174 bytes a row measured here. Sampling lowers that in proportion and the roll-up scales the counts back up. The daily table stays small unless a site has a very large number of distinct paths and campaigns. A year of daily rows at a few thousand groups a day is still tens of megabytes, not the thing that sizes the database.

For this volume, keep ingest on the existing Railway web service and the existing Postgres. No extra service is justified by these numbers. Look again if one site reaches tens of millions of page views a month, or if the raw keep is made much longer than 7 days.
