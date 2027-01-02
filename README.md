# openfn-mocker

**A single fake-but-faithful API server for every system OpenFn integrates with, so you can build and test workflows without touching production.**

## What it does

- **Mocks 60+ systems OpenFn integrates with** — DHIS2, OpenCRVS, FHIR, CommCare, Salesforce, and [many more](#supported-systems) — with the real envelope shapes, status codes, and ID formats, so responses are structurally indistinguishable from the live system.
- **Point-and-run** — every adaptor reads a base URL from its credential; set that URL to `http://localhost:<port>/<system>` (any username/token works) and your workflow runs against the mock.
- **Stateful in memory** — a record you create is readable in a later step, and ships with seed data so queries work on first boot. State resets on restart.
- **One port, one domain** — every system mounts under a path (`/dhis2`, `/opencrvs`, `/fhir`, ...) on a single shared port, so it deploys behind one public domain (Railway, Render, Fly, ...) with no wildcard DNS.
- **Tunable realism** — dial in per-system [latency, error rates, and rate limits](#simulating-stochastic-behavior), and generate [datasets](#seed-datasets) flavoured for a specific country or program.

## Key use cases

- **Develop workflows offline** — build and iterate on an OpenFn job without credentials for, or network access to, a live instance.
- **Deterministic CI** — run integration tests against a stable, in-memory backend that resets on restart, so a test never depends on the state (or uptime) of someone else's DHIS2.
- **Demos and training** — generate a dataset flavoured for a specific country or program (localized names, real facilities, in-language SMS) and demo an end-to-end flow that looks real. See [Seed datasets](#seed-datasets).
- **Resilience & load testing** — dial in production-like [latency, error rates, and rate limits](#simulating-stochastic-behavior) per system to prove your workflow's timeout, retry, and backoff paths actually work — including under sustained load.
- **Multi-system integrations** — exercise a workflow that reads from one system and writes to another (e.g. OpenCRVS → DHIS2) with both mocked on the same port.

## Hello world

A minimal end-to-end run: generate a Rwanda civil-registry dataset, then mock **DHIS2** and **OpenCRVS** together with realistic, stochastic response times.

**1. Describe the dataset** in a generation config (`rwanda.yaml`):

```yaml
name: rwanda-civil-registry
description: >
  A civil-registration demo set in Rwanda. Citizens and staff have Rwandan
  (Kinyarwanda) names; facilities are real Rwandan provinces, districts, and
  sectors. Birth and death events are registered in OpenCRVS and the resulting
  vital statistics are reported up to DHIS2.
systems:
  dhis2:
    description: Org-unit hierarchy country -> province -> district -> sector using real Rwandan names.
  opencrvs:
    description: Birth and death registration events for Rwandan citizens.
```

**2. Generate the seed data** (needs `ANTHROPIC_API_KEY`; the shipped `default` data is used as the shape to match):

```bash
export ANTHROPIC_API_KEY=sk-ant-...
pnpm generate-seed --name rwanda-civil-registry --config rwanda.yaml --systems dhis2,opencrvs
# add --dry-run first to preview the plan with no API call
```

**3. Add stochastic response times** so the mocks behave like real, imperfect remotes (`mock.config.yaml`):

```yaml
port: 4000
systems:
  dhis2:
    enabled: true
    # ~300ms average with jitter, clamped to [40ms, 2s]
    latency: { mean_ms: 300, stddev_ms: 120, min_ms: 40, max_ms: 2000 }
  opencrvs:
    enabled: true
    # OpenCRVS is slower and flakier here
    latency: { mean_ms: 500, stddev_ms: 200, min_ms: 60, max_ms: 3000 }
    error_rate: 0.05   # 5% of requests get an injected failure
```

**4. Serve it**, then hit one endpoint to confirm the Rwanda-flavoured data really comes back through the live API envelopes:

```bash
MOCKER_DATASET=rwanda-civil-registry MOCKER_SYSTEMS=dhis2,opencrvs pnpm start &

# OpenCRVS registration-office locations, now Rwandan:
curl -s localhost:4000/opencrvs/api/events/locations | jq '.[].name'
```

That single call is doing more than it looks, and everything below comes for free with no extra wiring:

- **Faithful, re-flavoured data.** The response arrives in OpenCRVS's real envelope shape, and the DHIS2 side serves the same org-unit tree the live system would (country → province → district → sector), now populated with real Rwandan names. Responses are structurally indistinguishable from the systems they impersonate.
- **Production-like latency and failures.** Because of step 3, every response arrives after a jittered delay (~300ms for DHIS2, ~500ms for OpenCRVS) and ~5% of OpenCRVS calls fail outright, so your workflow's timeout, retry, and backoff paths actually get exercised. Call the same endpoint twice and you get two different response times.
- **Real credential enforcement.** DHIS2 (and the other auth-taking systems) returns a genuine `401` with a `WWW-Authenticate` header when a request arrives with no credentials, exactly like the real instance. Send any username/token (`curl -u any:token ...`) and it proceeds: the mock checks that a credential is *present*, not that it is *correct*.
- **Stateful in memory.** A record you create is readable in a later step, and the seed data is there on first boot, so queries work immediately. State resets on restart, which is what makes it good for deterministic CI.

When you are ready to run a real workflow against it, point your OpenFn DHIS2 and OpenCRVS credentials at `http://localhost:4000/dhis2` and `http://localhost:4000/opencrvs` (any username/token works). See [Using with OpenFn](#using-with-openfn) for every credential shape.

## Quick start

### Docker

```bash
docker build -t openfn-mocker .
docker run --rm -p 4000:4000 openfn-mocker
```

### docker-compose

```bash
docker compose up
```

The bundled `docker-compose.yml` publishes port `4000` and shows how to set the `MOCKER_PORT` and `MOCKER_SYSTEMS` environment overrides.

### Local (pnpm)

Requires Node.js 20+ and pnpm.

```bash
pnpm install
pnpm build      # compile TypeScript to dist/
pnpm start      # node dist/index.js

# or run from source with hot reload:
pnpm dev

# run the test suite:
pnpm test
```

On boot you will see each enabled system and the path it is mounted at:

```
  openfn-mocker running on http://localhost:4000
  ────────────────────────────────────────────
  dhis2            http://localhost:4000/dhis2
  commcare         http://localhost:4000/commcare
  ...
  admin            http://localhost:4000/_admin/systems
  ────────────────────────────────────────────
```

## Browser sandbox

Open the base URL (`http://localhost:4000`) in a browser and you get an
interactive **API sandbox** instead of raw JSON: one card per enabled system
with its OpenFn credential, a set of ready-to-run example requests (edit the
path or body, hit **Run**, see the live response inline), and a free-form
request console for anything else. It is a single self-contained page served
from the mock itself, so every request runs against the real in-memory data.

**Ready-to-paste credentials.** Each card shows the exact OpenFn credential for
that adaptor, labelled by type — **username & password**, **API key**, **OAuth
client credentials**, or **no credentials** — because the sandbox knows the
difference: it reads each system's credential shape from its plugin
(`MockSystemPlugin.credential`), which mirrors the adaptor's real
`configuration-schema.json`. Secret fields (passwords, API keys, tokens, client
secrets) are **generated** as fresh, correctly-shaped suggestions right in your
browser, so you can **Copy** the whole credential straight into OpenFn (hit
**Regenerate** for a new set). The card also shows whether the mock *enforces*
the credential (returns `401` when it is missing) or accepts anonymous requests.

**Live request log.** A **Request log** view (in the left-hand nav, next to the
request console) shows every request the mock has served across all systems,
newest first, and live-updates as new ones arrive. Type in the search bar to
filter by method, path, system, status, or body, and click any row to expand the
captured request and response (auth, request body, response body, status, and
duration) for troubleshooting a workflow without leaving the browser. It reads
the aggregated [`GET /_admin/requests`](#admin-api) endpoint.

The root path content-negotiates: browsers (`Accept: text/html`) get the
sandbox; API clients (`curl`, the OpenFn adaptors) still get the documented
JSON index, so nothing about programmatic use changes.

## Deploying (Railway / single public domain)

Because everything listens on one port, a PaaS that exposes a single port per
service works out of the box. On Railway, add a public domain and pick the one
port the server listens on; the platform injects `$PORT`, which the server
honors automatically. Each system is then reachable at
`https://<your-app>.up.railway.app/<system>` (e.g. `.../dhis2/api/...`,
`.../fhir/Patient`). No wildcard DNS or per-system service is needed.

**Self-referential URLs follow the public domain.** Several systems return URLs
that point back at themselves (events paging links, FHIR `fullUrl`s and `self`
links, DHIS2 `contextPath`, `Location` headers, KoboToolbox asset URLs). When a
request arrives through the platform's proxy (identified by the `X-Forwarded-Host`
header it sets), those URLs are rewritten from the internal `localhost:<port>`
to the public `https://<your-app>.up.railway.app/<system>` origin — mount prefix
included — so a client that follows them reaches the right place. Requests made
directly to the process (no proxy header) are left untouched.

## Configuration

Configuration is read from `mock.config.yaml` (override the path with the `MOCKER_CONFIG` environment variable). A top-level `port` sets the single listen port.

**Every registered system is enabled by default** and mounted at `/<name>` — the
registry in `src/systems/index.ts` is the only list of systems, so the config
file can never drift from the code. A block under `systems:` is only needed to
*disable* a system (`enabled: false`) or to *override* its settings:

```yaml
log_level: info
port: 4000

systems:
  dhis2:
    version: "2.39"

  commcare:
    domain: test-project
    app_id: abc123

  fhir:
    # Empty apiPath: the /fhir mount is the FHIR base, so resources are served
    # at /fhir/Patient (not /fhir/fhir/Patient).
    apiPath: ""

  # Every system is enabled by default; use enabled: false to leave one out.
  salesforce:
    enabled: false
```

Any extra keys in a system block (for example `domain`, `apiPath`, `account_sid`, `version`) are passed straight through to that system's plugin. Enabling a name with no registered plugin logs a warning at boot instead of silently doing nothing.

### Configuration terms

Each block under `systems:` accepts a small set of framework-level keys plus any
plugin-specific keys. The framework keys are understood by every system:

| Term | Type | Default | Meaning |
|------|------|---------|---------|
| `enabled` | bool | `true` | Mount this system. Registered systems mount even without a config block; `enabled: false` leaves one out. |
| `seed` | string | — | Reserved per-system seed selector; normally you pick data with the top-level `dataset` / `MOCKER_DATASET` instead. |
| `latency` | map | — | Per-request response-time simulation. See [Simulating stochastic behavior](#simulating-stochastic-behavior). |
| `error_rate` | number | `0` | Probability in `[0, 1]` that a request gets an injected failure instead of the real response. |
| `error_status` | number | `500` | HTTP status used for an injected failure. |
| `rate_limit` | map | — | Deterministic throttling: reject requests above a per-window threshold. See [Simulating stochastic behavior](#simulating-stochastic-behavior). |

Everything else in a block is **plugin-specific** and passed straight through to
that system's plugin as its `SystemConfig`. The plugin keys in the shipped
config are:

| System | Plugin keys | Meaning |
|--------|-------------|---------|
| `dhis2` | `version` | Value reported by `GET /api/system/info`. Also picks the tracker export shape: `{ instances, ... }` up to 2.40, `{ pager, events }` from 2.41. |
| `commcare` | `domain`, `app_id` | Project space and app id used in Tastypie paths / envelopes. |
| `fhir` | `variant`, `apiPath` | FHIR release (`r4`) and the sub-path of the FHIR base (empty because `/fhir` is already the base). |
| `mailgun` | `domain` | Sending domain in `POST /v3/{domain}/messages`. |
| `twilio` | `account_sid` | Account SID echoed in message/call resources. |

The single shared listen `port` is also copied onto every system's config so
plugins that build self-referential URLs (fhir, openmrs, kobotoolbox, mailgun,
dhis2) resolve the right origin; you do not set it per system.

### Simulating stochastic behavior

By default every mock answers instantly and never fails, which is convenient but
unrealistic. Two optional, per-system blocks let a mock behave like a real,
imperfect remote service so you can test how an OpenFn workflow copes with
latency, timeouts, and transient errors.

```yaml
systems:
  dhis2:
    enabled: true
    latency:
      mean_ms: 200      # average added delay per request (Gaussian center)
      stddev_ms: 60     # standard deviation of the delay (Gaussian spread)
      min_ms: 20        # floor applied after sampling (never negative)
      max_ms: 1500      # ceiling applied after sampling
    error_rate: 0.02    # 2% of requests get an injected failure
    error_status: 503   # status for that failure (default 500)
```

**Latency** (`latency:` block) — each request sleeps for a delay drawn from a
normal distribution `N(mean_ms, stddev_ms)`, clamped to `[min_ms, max_ms]`,
before the real handler runs:

| Term | Type | Default | Meaning |
|------|------|---------|---------|
| `mean_ms` | number | `0` | Mean added delay in milliseconds (center of the distribution). |
| `stddev_ms` | number | `0` | Standard deviation in milliseconds. `0` makes every response take exactly `mean_ms`. |
| `min_ms` | number | `0` | Lower clamp after sampling. Negative samples are floored to this (never below 0). |
| `max_ms` | number | ∞ | Upper clamp after sampling. |

**Error injection** (`error_rate` / `error_status`) — independently of latency,
each request has an `error_rate` probability of being answered with a synthetic
failure (`{ "error": "injected_failure", "injected": true, ... }`) at
`error_status` instead of reaching the handler.

**Rate limiting** (`rate_limit:` block) — unlike `error_rate`, which fails
requests at random regardless of volume, this rejects requests only once traffic
exceeds a threshold. Each system keeps a fixed-window counter: up to `max`
requests per `window_ms` are served normally, and every request beyond that in
the same window is answered with `status` (default `429`) and
`{ "error": "rate_limited", "injected": true, ... }`. The counter resets at each
window boundary. This reproduces the throttling regime a real API enters under
sustained load, which is exactly what a load test drives toward, so it exercises
your workflow's backoff/retry path deterministically rather than by chance.

```yaml
systems:
  dhis2:
    rate_limit:
      max: 20           # requests allowed per window
      window_ms: 1000   # window length in ms (default 1000)
      status: 429       # status for a throttled request (default 429)
```

| Term | Type | Default | Meaning |
|------|------|---------|---------|
| `max` | number | — | Requests allowed per window. Absent or `0` disables the limiter. |
| `window_ms` | number | `1000` | Length of the counting window in milliseconds. |
| `status` | number | `429` | HTTP status returned once the limit is exceeded. |

Both features are **off unless configured**, so existing configs are unchanged.
The per-system `/_admin` API is always exempt — it never sleeps and never gets
an injected error, so you can still inspect a system you have made slow or flaky.

You can also set `latency`, `error_rate`, and `rate_limit` at the **top level**
of the config as defaults for every system. A per-system block overrides the
default, and the `latency` and `rate_limit` maps are merged key-by-key, so a
system can override just `mean_ms` (or just `max`) while inheriting the rest:

```yaml
# Slow the whole mock down, then make one system flakier than the rest.
latency:
  mean_ms: 150
  stddev_ms: 40
error_rate: 0.0

systems:
  dhis2:
    latency: { mean_ms: 400 }   # inherits stddev_ms: 40
    error_rate: 0.05            # overrides the 0.0 default
```

#### Load testing in CI

The behavior knobs turn the mock into a controllable target for an automated
load test: a deterministic, in-memory backend that you can make as slow and as
flaky as production, without touching a real instance or its rate limits. Point
your load tool at it, drive traffic, and assert on the results — a stable
baseline you can run on every push.

The failure mode worth reproducing under load is **`429 Too Many Requests`**. Use
the `rate_limit` block (throttling as a function of *volume*) rather than
`error_rate` (a fixed fraction of failures regardless of load), so the test
reliably drives your workflow's backoff/retry path. Don't inject `401` here: a
missing credential is deterministic, built-in behavior, not a random fault.

Boot the mock with load-test tuning: production-like latency plus a real throttle
so the workflow's 429 handling is on the hook once traffic climbs past the ceiling.

```yaml
# loadtest.config.yaml
port: 4000
latency: { mean_ms: 250, stddev_ms: 80, min_ms: 20, max_ms: 3000 }
rate_limit: { max: 30, window_ms: 1000 }   # 30 req/s per system, then 429 the excess
```

Then point a load tool at it, e.g. [k6](https://k6.io) hitting
`/dhis2/api/organisationUnits` at 50 virtual users. The throttled 429s count as
`http_req_failed`, so budget for the share of offered load that spills past the
ceiling (say `http_req_failed: ['rate<0.4']`) and check `r.status < 500` to catch
genuine faults rather than throttles; tighten the thresholds to make it a
regression gate on your workflow's latency and retry behavior. In CI, run it after
`docker run`-ing the image with `MOCKER_CONFIG` pointed at that config.

### Environment overrides

Environment variables take precedence over the YAML file, which makes container deployment easy:

| Variable | Effect |
|----------|--------|
| `MOCKER_CONFIG` | Path to the config file (default `mock.config.yaml`). |
| `MOCKER_LOG_LEVEL` | Override `log_level`. |
| `MOCKER_PORT` | Override the single listen port. |
| `PORT` | PaaS single-port convention (Railway etc.). Used when `MOCKER_PORT` is unset. |
| `MOCKER_SYSTEMS` | Comma-separated allowlist. Only the named systems are enabled, everything else is disabled. e.g. `MOCKER_SYSTEMS=dhis2,mailgun,http-generic`. |
| `MOCKER_DATASET` | Which seed dataset to load (folder under `datasets/`). Default `default`. See [Seed datasets](#seed-datasets). |
| `MOCKER_DATASETS_DIR` | Directory holding datasets (default `datasets`). |

## Seed datasets

The data each system returns comes from a **dataset**: a folder under `datasets/`
holding one JSON dump per system plus a copy of the config that generated it. The
server loads one dataset at boot, chosen by `MOCKER_DATASET` (default `default`).

- **`default`** is committed to the repo, covers every system with one coherent
  imaginary scenario (a Sierra Leone public-health program), and is what the test
  suite runs against and the Docker image ships with. It is served straight from
  the built-in TypeScript seeds (`src/systems/<name>/seed.ts`) — no API key, no
  network, fully deterministic — so CI and the Railway deploy never depend on an
  LLM. Change it by editing the seed files.
- **Custom datasets** are generated on demand with an LLM, stored locally, and
  **git-ignored** (only `default` is committed). Use them for a demo flavoured for
  a specific context — say a Dominican Republic rollout with Spanish names, DR
  facilities, and `+1-809` phone numbers.

The LLM runs **only at generation time**, never at server boot: `pnpm generate-seed`
freezes the output to JSON on disk, and the running server just loads that JSON.

### Generating a custom dataset

1. Put your Anthropic token in the environment (override the model with
   `ANTHROPIC_MODEL` if you like; the default is `claude-opus-4-8`):

   ```bash
   export ANTHROPIC_API_KEY=sk-ant-...
   ```

2. Write a generation config. It describes the project at a high level and, if you
   want, per system and per table. Save it as e.g. `dr.yaml`:

   ```yaml
   name: dominican-republic
   description: >
     A maternal-health demo set in the Dominican Republic. Patients and staff have
     Dominican Spanish names; facilities are real DR provinces and municipios; phone
     numbers use the +1-809 area code; SMS and email are in Spanish.
   systems:
     dhis2:
       description: Org-unit hierarchy country -> province -> municipio using real DR names.
       collections:
         organisationUnits: "Use Distrito Nacional, Santiago, Santo Domingo."
     twilio:
       description: Appointment-reminder SMS in Spanish, +1-809 numbers.
   ```

3. Generate. Each system's `default` data is shown to the model as the shape to
   match, so the result stays structurally faithful (same fields, id formats, and
   cross-references) while the content is re-flavoured:

   ```bash
   pnpm generate-seed --name dominican-republic --config dr.yaml
   # limit to some systems:   --systems dhis2,fhir,twilio
   # preview without calling the API: --dry-run
   ```

   This writes `datasets/dominican-republic/<system>.json` plus a copy of the
   config as `datasets/dominican-republic/dataset.yaml`.

### Running against a dataset

```bash
MOCKER_DATASET=dominican-republic pnpm start
# or generate-if-missing then serve, in one step:
MOCKER_DATASET=dominican-republic MOCKER_DATASET_CONFIG=dr.yaml pnpm setup
```

`pnpm setup` serves the named dataset, generating it first if the folder doesn't
exist yet (it does nothing special for `default`, so Docker/CI are unaffected).

### Test example

The commands below generate a dataset, serve it, and confirm the returned data is
actually re-flavoured — no API key needed for the preview or the built-in default:

```bash
# 1. Preview what would be generated (offline, no API call):
pnpm generate-seed --name dominican-republic --config dr.yaml --dry-run

# 2. Generate it (needs ANTHROPIC_API_KEY), then serve on port 4000:
pnpm generate-seed --name dominican-republic --config dr.yaml
MOCKER_DATASET=dominican-republic MOCKER_SYSTEMS=dhis2,fhir pnpm start &

# 3. See the DR-flavoured data come back through the real API envelopes
#    (dhis2 requires auth, any user/token works; fhir is accept-all):
curl -s -u any:token localhost:4000/dhis2/api/organisationUnits | jq '.organisationUnits[].name'
curl -s localhost:4000/fhir/Patient | jq '.entry[].resource.name'
```

The default dataset and the dataset loader are covered by the test suite:

```bash
pnpm test            # full suite, including test/datasets.test.ts
pnpm snapshot-default # regenerate datasets/default/ from the seed files
```

## Supported systems

Every system is mounted at `/<name>` on the shared port. The credential URL field is the mock's origin plus that path (e.g. `http://localhost:4000/dhis2`). The **credential type** column reflects each adaptor's real [`configuration-schema.json`](https://github.com/OpenFn/adaptors) — whether it takes a username/password, an API key, or OAuth client credentials. Field names and types are declared once, per plugin (`MockSystemPlugin.credential`), and the [browser sandbox](#browser-sandbox) reads them to render and generate ready-to-paste credentials.

<!-- BEGIN GENERATED: supported-systems (edit plugins + run `pnpm readme`, do not edit by hand) -->
| System | Mount path | Credential URL field | Credential type | Status |
|--------|------------|-----------------------|------|--------|
| dhis2 | `/dhis2` | `hostUrl` | username & password | stable |
| commcare | `/commcare` | `hostUrl` | username & password | stable |
| openmrs | `/openmrs` | `instanceUrl` | username & password | stable |
| fhir | `/fhir` | `baseUrl` | none | stable |
| fhir-4 | `/fhir-4` | `baseUrl` | none | stable |
| fhir-eswatini | `/fhir-eswatini` | `baseUrl` | none | stable |
| http-generic | `/http-generic` | `baseUrl` | none | stable |
| kobotoolbox | `/kobotoolbox` | `baseUrl` | username & password | stable |
| primero | `/primero` | `url` | username & password | stable |
| mailgun | `/mailgun` | `baseUrl` | API key | stable |
| twilio | `/twilio` | `baseUrl` | API key | stable |
| godata | `/godata` | `apiUrl` | email & password | stable |
| rapidpro | `/rapidpro` | `host` | API key | stable |
| odk | `/odk` | `baseUrl` | email & password | stable |
| openlmis | `/openlmis` | `baseUrl` | username & password | stable |
| openimis | `/openimis` | `baseUrl` | username & password | stable |
| openspp | `/openspp` | `baseUrl` | OAuth client credentials | stable |
| opencrvs | `/opencrvs` | `domain` | OAuth client credentials | stable |
| openelis | `/openelis` | `baseUrl` | username & password | stable |
| cht | `/cht` | `baseUrl` | username & password | stable |
| openhim | `/openhim` | `apiUrl` | username & password | stable |
| openboxes | `/openboxes` | `baseUrl` | username & password | stable |
| ihris | `/ihris` | `baseUrl` | username & password | stable |
| mpesa | `/mpesa` | `baseUrl` | API key | stable |
| flutterwave | `/flutterwave` | `baseUrl` | API key | stable |
| monnify | `/monnify` | `baseUrl` | API key | stable |
| mtn-momo | `/mtn-momo` | `baseUrl` | API key | stable |
| erpnext | `/erpnext` | `baseUrl` | API key | stable |
| odoo | `/odoo` | `baseUrl` | username & password | stable |
| vtiger | `/vtiger` | `hostUrl` | username & password | stable |
| maximo | `/maximo` | `baseUrl` | username & password | stable |
| satusehat | `/satusehat` | `baseUrl` | OAuth client credentials | stable |
| senaite | `/senaite` | `baseUrl` | username & password | stable |
| msupply | `/msupply` | `baseUrl` | username & password | stable |
| ocl | `/ocl` | `baseUrl` | username & password | stable |
| divoc | `/divoc` | `baseUrl` | API key | stable |
| lamisplus | `/lamisplus` | `baseUrl` | email & password | stable |
| et-mfr | `/et-mfr` | `baseUrl` | username & password | stable |
| resourcemap | `/resourcemap` | `baseUrl` | username & password | stable |
| ghana-nia | `/ghana-nia` | `baseUrl` | API key | stable |
| ghana-bdr | `/ghana-bdr` | `baseUrl` | API key | stable |
| wigal-sms | `/wigal-sms` | `baseUrl` | API key | stable |
| progres | `/progres` | `url` | API key | stable |
| salesforce | `/salesforce` | `loginUrl` | username & password | stable |
| mailchimp | `/mailchimp` | `baseUrl` | API key | stable |
| surveycto | `/surveycto` | `baseUrl` | username & password | stable |
| collections | `/collections` | `collections_endpoint` | API key | stable |
| memento | `/memento` | `baseUrl` | API key | stable |
| asana | `/asana` | `baseUrl` | API key | stable |
| inform | `/inform` | `baseUrl` | API key | stable |
| sunbird-rc | `/sunbird-rc` | `baseUrl` | API key | stable |
| ibipimo | `/ibipimo` | `baseUrl` | API key | stable |
| msgraph | `/msgraph` | `baseUrl` | API key | stable |
| stripe | `/stripe` | `baseUrl` | API key | stable |
| googledrive | `/googledrive` | `baseUrl` | API key | stable |
| zata | `/zata` | `baseUrl` | API key | stable |
| whatsapp | `/whatsapp` | `baseUrl` | API key | stable |
| azure-storage | `/azure-storage` | `baseUrl` | API key | stable |
| aws-s3 | `/aws-s3` | `endpoint` | API key | stable |
| beyonic | `/beyonic` | `apiUrl` | API key | stable |
| dagu | `/dagu` | `baseUrl` | username & password | stable |
| gemini | `/gemini` | `baseUrl` | API key | stable |
| claude | `/claude` | `baseUrl` | API key | stable |
| telerivet | `/telerivet` | `baseUrl` | API key | stable |
| chatgpt | `/chatgpt` | `baseUrl` | API key | stable |
| googlesheets | `/googlesheets` | `baseUrl` | API key | stable |
| gmail | `/gmail` | `baseUrl` | API key | stable |
| pesapal | `/pesapal` | `baseUrl` | OAuth client credentials | stable |
| openfn | `/openfn` | `baseUrl` | API key | stable |
| nexmo | `/nexmo` | `baseUrl` | API key | stable |
<!-- END GENERATED: supported-systems -->

Root admin routes (`/_admin/systems`, `/_admin/reset-all`) and a `GET /` index live on the shared port. Hitting `GET /` from a browser serves an interactive [API sandbox](#browser-sandbox); API clients get JSON.

### Auth: presence-checked, value-ignored

The mock never validates the *value* of a credential (any username/password/token works), but it does enforce that one is *present* where the real system requires it. Each plugin declares its own auth policy (`auth` in `MockSystemPlugin`), so this is core behavior, not a global assumption:

- **Systems whose real API requires credentials** (dhis2, openmrs, commcare, mailgun, twilio, and many more) return **401 Unauthorized** — with a matching `WWW-Authenticate` header and `{ "error": "Unauthorized" }` body — when a request arrives with no credentials. Send any `Authorization` header (or api-key header) and the request proceeds.
- **Systems where auth is optional or absent** stay accept-all: **FHIR** (auth is none/Bearer) and **http-generic** (arbitrary endpoints) never reject for auth reasons. Not every system needs credentials, so the mock doesn't pretend they do.
- **Exemptions**: each system's own admin API (`/<system>/_admin/*`) is never gated, and Primero's sign-in, bootstrap and public intake routes stay open. Signing in to Primero returns no token (an instance without single sign-on starts a cookie session), so its credential sets `basicAuth`.

The `Authorization` header is still parsed for logging/inspection (recording `{ type, username | token | key }` on `request.mockAuth`). Data is stored in memory and resets on restart (or via the admin reset endpoints).

A system's auth policy lives on its plugin:

```ts
const plugin: MockSystemPlugin = {
  name: 'mysystem',
  // Reject anonymous requests; the value is never validated.
  auth: { required: true, schemes: ['basic'] },
  // ...or omit `auth` (or set { required: false }) to stay accept-all.
};
```

## Using with OpenFn

Create (or edit) the credential for each adaptor and point its URL field at the mock's origin plus the system's mount path. The field names below match each adaptor's real `configuration-schema.json`, so the credential targets the mock correctly; the mock validates that a credential is *present*, not its value, so any secret works. The easiest path is to open the [browser sandbox](#browser-sandbox) at `http://localhost:4000`, pick a system, and copy the ready-to-paste credential it generates (secrets shown as `<generated>` below). Non-secret identifiers (`domain`, `appId`, `accountSid`, `database`, `apiVersion`) match the defaults shipped in `mock.config.yaml`. Replace `http://localhost:4000` with your deployed origin as needed.

<!-- BEGIN GENERATED: credentials (edit plugins + run `pnpm readme`, do not edit by hand) -->
```json
// DHIS2  (username & password)
{ "hostUrl": "http://localhost:4000/dhis2", "username": "admin", "password": "<generated>" }

// CommCare HQ  (username & password)
{ "hostUrl": "http://localhost:4000/commcare", "domain": "test-project", "appId": "abc123", "username": "user@test.com", "password": "<generated>" }

// OpenMRS  (username & password)
{ "instanceUrl": "http://localhost:4000/openmrs", "username": "admin", "password": "<generated>" }

// FHIR (HAPI R4)  (no credential)
{ "baseUrl": "http://localhost:4000/fhir", "apiPath": "" }

// FHIR R4 (fhir-4)  (no credential)
{ "baseUrl": "http://localhost:4000/fhir-4", "apiPath": "" }

// FHIR Eswatini  (no credential)
{ "baseUrl": "http://localhost:4000/fhir-eswatini", "apiPath": "" }

// Generic HTTP  (no credential)
{ "baseUrl": "http://localhost:4000/http-generic" }

// KoboToolbox  (username & password)
{ "baseUrl": "http://localhost:4000/kobotoolbox", "username": "mocker", "password": "<generated>", "apiVersion": "v2" }

// Primero  (username & password)
{ "url": "http://localhost:4000/primero", "user": "primero", "password": "<generated>", "basicAuth": "true" }

// Mailgun  (API key)
{ "baseUrl": "http://localhost:4000/mailgun", "domain": "sandbox-test.mailgun.org", "apiKey": "<generated>" }

// Twilio  (API key)
{ "baseUrl": "http://localhost:4000/twilio", "accountSid": "AC00000000000000000000000000000000", "authToken": "<generated>" }

// Go.Data  (email & password)
{ "apiUrl": "http://localhost:4000/godata", "email": "api@who.int", "password": "<generated>" }

// RapidPro / TextIt  (API key)
{ "host": "http://localhost:4000/rapidpro", "token": "<generated>", "apiVersion": "v2" }

// ODK Central  (email & password)
{ "baseUrl": "http://localhost:4000/odk", "email": "fieldworker@example.org", "password": "<generated>" }

// OpenLMIS  (username & password)
{ "baseUrl": "http://localhost:4000/openlmis", "username": "admin", "password": "<generated>", "clientId": "user-client", "clientSecret": "<generated>" }

// openIMIS  (username & password)
{ "baseUrl": "http://localhost:4000/openimis", "username": "Admin", "password": "<generated>" }

// OpenSPP  (OAuth client credentials)
{ "baseUrl": "http://localhost:4000/openspp", "clientId": "<generated>", "clientSecret": "<generated>" }

// OpenCRVS  (OAuth client credentials)
{ "domain": "localhost:4000", "clientId": "<generated>", "clientSecret": "<generated>" }

// OpenELIS Global  (username & password)
{ "baseUrl": "http://localhost:4000/openelis", "username": "admin", "password": "<generated>" }

// CHT (Community Health Toolkit)  (username & password)
{ "baseUrl": "http://localhost:4000/cht", "username": "medic", "password": "<generated>" }

// OpenHIM  (username & password)
{ "apiUrl": "http://localhost:4000/openhim", "username": "root@openhim.org", "password": "<generated>" }

// OpenBoxes  (username & password)
{ "baseUrl": "http://localhost:4000/openboxes", "username": "admin", "password": "<generated>" }

// iHRIS  (username & password)
{ "baseUrl": "http://localhost:4000/ihris", "username": "admin", "password": "<generated>" }

// Safaricom M-Pesa (Daraja)  (API key)
{ "baseUrl": "http://localhost:4000/mpesa", "short_code": "600000", "pass_key": "<generated>", "consumer_key": "<generated>", "consumer_secret": "<generated>" }

// Flutterwave  (API key)
{ "baseUrl": "http://localhost:4000/flutterwave", "secretKey": "<generated>" }

// Monnify  (API key)
{ "baseUrl": "http://localhost:4000/monnify", "apiKey": "MK_TEST_YRP3AJ7RQ2", "secretKey": "<generated>" }

// MTN Mobile Money (MoMo)  (API key)
{ "baseUrl": "http://localhost:4000/mtn-momo", "subscription_key": "<generated>", "api_key": "<generated>", "api_user": "0e7c8f3a-9d21-4b6e-8a4f-3c2d1e0f9a8b" }

// ERPNext / Frappe  (API key)
{ "baseUrl": "http://localhost:4000/erpnext", "apiKey": "<generated>", "apiSecret": "<generated>" }

// Odoo  (username & password)
{ "baseUrl": "http://localhost:4000/odoo", "username": "admin", "password": "<generated>", "database": "odoo" }

// Vtiger CRM  (username & password)
{ "hostUrl": "http://localhost:4000/vtiger", "username": "admin", "accessToken": "<generated>" }

// IBM Maximo  (username & password)
{ "baseUrl": "http://localhost:4000/maximo", "username": "maxadmin", "password": "<generated>" }

// SATUSEHAT  (OAuth client credentials)
{ "baseUrl": "http://localhost:4000/satusehat", "clientId": "<generated>", "clientSecret": "<generated>" }

// SENAITE LIMS  (username & password)
{ "baseUrl": "http://localhost:4000/senaite", "username": "admin", "password": "<generated>" }

// mSupply / Open mSupply  (username & password)
{ "baseUrl": "http://localhost:4000/msupply", "username": "admin", "password": "<generated>" }

// OpenConceptLab (OCL)  (username & password)
{ "baseUrl": "http://localhost:4000/ocl", "username": "admin", "password": "<generated>" }

// DIVOC  (API key)
{ "baseUrl": "http://localhost:4000/divoc", "access_token": "<generated>" }

// LAMISPlus  (email & password)
{ "baseUrl": "http://localhost:4000/lamisplus", "email": "admin@lamisplus.org", "password": "<generated>" }

// Ethiopia MFR  (username & password)
{ "baseUrl": "http://localhost:4000/et-mfr", "username": "admin", "password": "<generated>" }

// Resource Map  (username & password)
{ "baseUrl": "http://localhost:4000/resourcemap", "username": "admin", "password": "<generated>" }

// Ghana NIA (National Identification Authority)  (API key)
{ "baseUrl": "http://localhost:4000/ghana-nia", "merchantKey": "<generated>" }

// Ghana Births & Deaths Registry (BDR)  (API key)
{ "baseUrl": "http://localhost:4000/ghana-bdr", "token": "<generated>" }

// Wigal SMS (Frog API)  (API key)
{ "baseUrl": "http://localhost:4000/wigal-sms", "username": "openfn", "apiKey": "<generated>" }

// UNHCR proGres v4 (DTP)  (API key)
{ "url": "http://localhost:4000/progres", "key": "<generated>", "cert": "<generated>", "token": "<generated>" }

// Salesforce  (username & password)
{ "loginUrl": "http://localhost:4000/salesforce", "username": "user@example.com", "password": "<generated>", "securityToken": "<generated>", "apiVersion": "50.0" }

// Mailchimp Marketing  (API key)
{ "baseUrl": "http://localhost:4000/mailchimp", "server": "us1", "apiKey": "<generated>" }

// SurveyCTO  (username & password)
{ "baseUrl": "http://localhost:4000/surveycto", "servername": "mockserver", "username": "user@example.com", "password": "<generated>", "apiVersion": "v1" }

// OpenFn Collections  (API key)
{ "collections_endpoint": "http://localhost:4000/collections", "collections_token": "<generated>", "project_id": "mock-project" }

// Memento Database  (API key)
{ "baseUrl": "http://localhost:4000/memento", "apiVersion": "v1", "token": "<generated>" }

// Asana  (API key)
{ "baseUrl": "http://localhost:4000/asana", "token": "<generated>", "workspaceGid": "12345" }

// UNICEF InForm  (API key)
{ "baseUrl": "http://localhost:4000/inform", "access_token": "<generated>", "apiVersion": "v1" }

// Sunbird RC  (API key)
{ "baseUrl": "http://localhost:4000/sunbird-rc", "token": "<generated>" }

// Ibipimo  (API key)
{ "baseUrl": "http://localhost:4000/ibipimo", "apiToken": "<generated>" }

// Microsoft Graph  (API key)
{ "baseUrl": "http://localhost:4000/msgraph", "access_token": "<generated>" }

// Stripe  (API key)
{ "baseUrl": "http://localhost:4000/stripe", "apiKey": "<generated>", "apiVersion": "v1" }

// Google Drive  (API key)
{ "baseUrl": "http://localhost:4000/googledrive", "access_token": "<generated>" }

// Zata  (API key)
{ "baseUrl": "http://localhost:4000/zata", "apiToken": "<generated>", "apiVersion": "v1" }

// WhatsApp Business Platform (Cloud API)  (API key)
{ "baseUrl": "http://localhost:4000/whatsapp", "apiToken": "<generated>", "apiVersion": "v22.0", "phoneNumberId": "106540352242922" }

// Azure Blob Storage  (API key)
{ "baseUrl": "http://localhost:4000/azure-storage", "accountName": "mockaccount", "accountKey": "<generated>", "containerName": "mock-container" }

// Amazon S3  (API key)
{ "accessKeyId": "AKIAMOCKMOCKMOCKMOCK", "secretAccessKey": "<generated>", "region": "us-east-1", "bucket": "mock-bucket", "endpoint": "http://localhost:4000/aws-s3" }

// Beyonic  (API key)
{ "apiUrl": "http://localhost:4000/beyonic", "apiToken": "<generated>" }

// DAGU  (username & password)
{ "baseUrl": "http://localhost:4000/dagu", "username": "admin", "password": "<generated>" }

// Gemini  (API key)
{ "baseUrl": "http://localhost:4000/gemini", "apiKey": "<generated>" }

// Claude  (API key)
{ "baseUrl": "http://localhost:4000/claude", "apiKey": "<generated>" }

// Telerivet  (API key)
{ "baseUrl": "http://localhost:4000/telerivet", "projectId": "PJ2ad0100821a98bea", "apiKey": "<generated>" }

// ChatGPT  (API key)
{ "baseUrl": "http://localhost:4000/chatgpt", "apiKey": "<generated>" }

// Google Sheets  (API key)
{ "baseUrl": "http://localhost:4000/googlesheets", "access_token": "<generated>" }

// Gmail  (API key)
{ "baseUrl": "http://localhost:4000/gmail", "access_token": "<generated>" }

// Pesapal (v3)  (OAuth client credentials)
{ "baseUrl": "http://localhost:4000/pesapal", "apiVersion": "v3", "consumer_key": "mock-consumer-key", "consumer_secret": "<generated>" }

// OpenFn (Lightning)  (API key)
{ "baseUrl": "http://localhost:4000/openfn", "access_token": "<generated>" }

// Vonage (Nexmo) SMS  (API key)
{ "baseUrl": "http://localhost:4000/nexmo", "apiKey": "<generated>", "apiSecret": "<generated>" }
```
<!-- END GENERATED: credentials -->

Each system implements the API surface its OpenFn adaptor actually calls (see [`openfn/adaptors`](https://github.com/OpenFn/adaptors)) with the real envelope shapes, status codes, and ID formats, so responses are structurally indistinguishable from the live system. Because several adaptors are *generic* clients (they build arbitrary paths rather than exposing one function per endpoint), those mocks cover a correspondingly broad surface:

- **dhis2** — the new Tracker API (`POST/GET /api/tracker`), `/api/analytics`, `/api/schemas`, `/api/resourceTypes`, an optional `/api/{version}/` segment, and CRUD (list/get/create/PUT/PATCH/DELETE) for any resource type, alongside the classic tracker/metadata/dataValueSets endpoints. List responses use `{ pager, "<resourceType>": [...] }`; writes return an ImportSummary envelope.
- **fhir**, **fhir-4**, **fhir-eswatini** — one FHIR R4 server holding a small clinic. All 145 resource types, and search on every R4 parameter HL7 defines except composite ones (`src/systems/fhir/r4.ts`, generated by `scripts/generate-fhir-r4.mjs`), with modifiers, chaining, `_has`, `_include`, `_sort` and paging. Versions and history, conditional writes, JSON and FHIRPath Patch, all-or-nothing transactions, compartments, and `$everything`, `$validate`, `$match`, `$lastn`, `$submit`, `$document`, `$evaluate-measure` and terminology operations. Not enforced: references to missing resources, profiles, and permissions.
- **openmrs** — a generic REST API (any resource name, subresources like `patient/{uuid}/identifier`, POST-to-uuid updates, `?purge` delete, `startIndex`/`limit` paging), `/ws/rest/v1/session`, and a FHIR R4 module (Patient/Encounter/Observation/Condition); each seed patient is mirrored as both a REST record and a FHIR resource sharing one UUID.
- **commcare** — most of CommCare HQ's API, written from its source: every Data API resource at its current URL (`{resource}/v1/`, which `http.*` uses) and at the legacy `v0.5/{resource}/` that `get()` and `post()` use, Case API v2, Location API v2, bulk form jobs, lookup tables, users, groups, invitations, reports, messaging, OData and Enterprise feeds. A submitted form stores its fields as JSON and carries out its case blocks, so it creates, updates and closes cases. Cases and forms are read-only in v0.5. `meta.next`, empty bodies and refusals follow CommCare. Spreadsheets sent to the importers are accepted, not read. Not modelled: permissions, feature flags, rate limits, attachments, OTA restore. `fetchReportData(reportId, params, postUrl)` refuses a `postUrl` on another origin (`BASE_URL_MISMATCH`): use a relative path to something that takes a POST, such as a custom inbound API (`/a/test-project/api/case/custom/village-totals/`).
- **kobotoolbox** — `getForms` (`?asset_type=`), `getSubmissions` (`?query=`/`?sort=`), `getDeploymentInfo`, and generic `http.*` asset/data operations (create/update/delete, deploy, bulk data PATCH); reads use the DRF `{ count, next, previous, results }` envelope.
- **primero** — nearly all of the v2 API: cases, incidents, tracing requests, registry records and families, with referrals, transfers, approvals, flags, attachments and history, plus forms, lookups, locations, users, reports and CSV exports. Fields sit directly in `data` and are checked against the forms.
- **godata** — token login (`POST /users/login`), then bare-array (no envelope) list/get/create/update for outbreaks, outbreak-scoped cases and contacts, locations and reference-data, with the JSON Loopback `?filter=` query the `get*`/`upsert*` helpers depend on.
- **rapidpro** — the whole `/api/v2` DRF API (`{ next, previous, results }`, 250 to a page), checked and worded as RapidPro does it. POST creates (`201`), and POST with `?uuid=`, `?key=` or `?urn=` updates (`200`). Creating a contact whose number is taken is a `400` (`{ "urns": { "0": [...] } }`), which is what `upsertContact` waits for before it updates. Ids must be uuids, and a contact field must exist before it is set. `startFlow` enters the contacts into the flow and `sendBroadcast` queues a message to each recipient, both visible at once in `runs.json` and `messages.json`. Not modelled: workspace and rate limits, roles, anonymous workspaces.
- **openfn** — the Lightning API: projects, workflows, jobs, work orders, runs, log lines, credentials, collections, users, provisioning documents and service account tokens, seeded with a day of history to monitor. Workflows are validated as Lightning validates them, each problem at its JSON pointer. Any token works on every route; a real instance wants a service account's for `/api/users` and a personal one to create or delete a credential. Nothing under `/api` starts a run, so neither does the mock.
- **odk** — ODK Central: session token (`POST /v1/sessions`), projects, forms and app users as REST arrays, and submissions through the OData feed (`…/forms/{id}.svc/Submissions` → `{ value: [...] }`, with ODK `__id`/`__system` metadata) with `$filter`, `$orderby`, paging and `$count`. Submissions can be created from XML, reviewed, commented on, deleted and restored. Datasets hold versioned Entities, with single and bulk writes and Central's version check. Errors carry Central's own codes, and null fields are sent as null.
- **openlmis** — OpenLMIS v3: OAuth2 token (`POST /api/oauth/token`) and the Spring Data `{ content, totalElements, totalPages, number, size }` page envelope for facilities, orderables, programs and requisitions (including `POST /api/requisitions/initiate`).
- **openimis** — the `api_fhir_r4` FHIR server: token login (`POST /api/api_fhir_r4/login/`) then FHIR reads/writes where insurees are Patients, policies are Contracts and benefits are Coverages/Claims.
- **openspp** — two APIs. The REST API v2 that adaptor 4.x calls, under `/api/v2/spp`: an OAuth client-credentials token from `/oauth/token` (every other v2 route requires a Bearer header), then `Individual`, `Group` (with `$add-member`/`$remove-member`), `Program` (cursor-paged by `_lastId`), `ProgramMembership` and `ServicePoint`, addressed by URL-encoded `system|value` identifiers. Searches return `{ data, meta, links }` (ServicePoint: a searchset Bundle), PATCH is JSON Merge Patch, errors are `{ detail }`. And the Odoo XML-RPC external API that the `odoo-await`-based adaptor 3.x called, kept for jobs pinned to 3.x: `authenticate`/`version` on `/xmlrpc/2/common` and `execute_kw` (`search_read`/`search`/`read`/`create`/`write`/`unlink`) on `/xmlrpc/2/object`, over `res.partner`, `g2p.program`, `spp.area`, `spp.service.point` and the membership models, with XML payloads, integer ids and `[id, label]` many2one pairs.
- **opencrvs** — the GraphQL search API (`POST /graphql` → `{ data: { searchEvents } }`) alongside the events REST API (`POST /api/events/events`, `…/:id/notify`, `GET /api/events/locations`) and the `/notification` country-config hook; an event advances through `create` → `notify`.
- **openelis** — OpenELIS Global's FHIR R4 lab API under `/fhir`: ServiceRequests (orders), Specimens, Observations (results) and DiagnosticReports tied to a Patient.
- **cht** — the CHT REST API (people, places, contacts, reports, targets, SMS records and gateway, users, settings, CSV exports and the DHIS2 dataValueSet) and the CouchDB database behind it at `/medic` (`_changes`, `_all_docs`, `_find`, `_bulk_docs`, `_bulk_get`, the `medic-client` views, attachments, local documents) over the same documents. Updates need the current `_rev`; a conflict answers 409. REST errors are plain text unless the client asks for JSON, as on the real server.
- **openhim** — the OpenHIM Core API as Mongo docs keyed by a 24-hex `_id`: channels, clients, roles, contact groups, mediators, transactions (with core's filters, bulk rerun and metrics), rerun tasks, audits and metadata export/import, plus a sample `/chw/encounter` mediator route. Permissions, users, certificates, logs, events and visualisers are not modelled.
- **openboxes** — the OpenBoxes REST API under `/api` with cookie-session login (`POST /api/login`), running the resupply workflow end to end: create a stock movement (from a stock list or line by line), revise, pick, ship and receive it, with stock moving between locations. Also products, categories, locations and bins, organizations and people, stock lists, stock levels and the reorder report, and purchase orders; ids are 32-hex.
- **ihris** — the iHRIS FHIR R4 workforce API under `/fhir`: Practitioners, PractitionerRoles, Organizations and Locations.
- **twilio / mailgun** — the single send operation each adaptor exposes (`POST .../Messages.json`, `POST /v3/{domain}/messages`), plus extra read endpoints (Twilio messages/calls, Mailgun events/stats). Twilio takes PascalCase form input, returns snake_case JSON, and auto-advances message status `queued` → `sent` → `delivered` on each read.
- **http-generic** — a spec-less catch-all that answers any method/path, matching the generic `http` (`common`) adaptor.

## Admin API

Every system mounts an admin API under its own path at `/<system>/_admin`:

| Method | Path | Description |
|--------|------|-------------|
| GET | `/<system>/_admin/status` | `{ system, mountPath, uptime, recordCounts }`. |
| GET | `/<system>/_admin/requests` | Last 100 requests for this system, oldest first. Each entry is `{ id, system, method, path, statusCode, durationMs, auth, bodySummary, responseSummary, timestamp }`. |
| GET | `/<system>/_admin/store` | Full in-memory store dump. |
| POST | `/<system>/_admin/reset` | Clear the store and re-seed. |
| POST | `/<system>/_admin/seed` | Re-seed without clearing. |

Root routes on the shared port aggregate across systems:

| Method | Path | Description |
|--------|------|-------------|
| GET | `/` | Browser (`Accept: text/html`): interactive API sandbox. API clients: `{ name, systems: [{ name, path }] }`. |
| GET | `/status` | Spec-conformance status of every shipped system, rated from its ledger (see [Conformance status page](#conformance-status-page)). Browser: the page. API clients: `{ totals, systems }`. |
| GET | `/_admin/systems` | `[{ name, path, status }]` for every mounted system. |
| GET | `/_admin/requests` | Recent requests across **all** systems, **most recent first**, merged into one timeline. `?limit=` caps how many come back (default 200, max 2000); `?system=` narrows to one system. Powers the sandbox's live [Request log](#browser-sandbox). |
| POST | `/_admin/reset-all` | Reset every enabled system's store. |

Every request the mock serves is captured with its response — status code, duration, and a truncated body summary — so the log doubles as a request/response trace for troubleshooting a workflow.

Examples:

```bash
curl http://localhost:4000/_admin/systems
curl http://localhost:4000/dhis2/_admin/status
curl http://localhost:4000/dhis2/_admin/requests
# Aggregated, newest-first, across every system:
curl 'http://localhost:4000/_admin/requests?limit=50'
curl 'http://localhost:4000/_admin/requests?system=dhis2'
curl -X POST http://localhost:4000/_admin/reset-all
```

## Adding a new system

A mock is a hand-written plugin whose scope is defined by **references**, not by
a runtime spec engine:

- **The published adaptor is the source of truth for what to cover.** Its
  `ast.json` (the public operations) and `types/*.d.ts` from the
  [OpenFn adaptors repo](https://github.com/OpenFn/adaptors), published to npm,
  define the API surface the adaptor actually calls — the same sources
  [`pnpm audit:adaptors`](#auditing-adaptor-function-coverage) reads (e.g.
  `https://cdn.jsdelivr.net/npm/@openfn/language-<name>/ast.json`).
- **API specs live in [`openfn-api-specs`](https://github.com/brandonjackson/openfn-api-specs)**
  — a full-coverage OpenAPI 3.x spec plus standalone data-object schemas per
  adaptor. It is a **dev dependency** here (installed from GitHub), used for two
  things only: consulting while you author a system, and mechanically checking
  the mock's responses against the spec with
  [`pnpm test:conformance`](#checking-spec-conformance). Nothing loads a spec at
  runtime; a plugin's routes are ordinary Fastify handlers.
- **Shared helpers do the repetitive parts**: `registerCrud` and `paginate` in
  `src/engine/`, plus `registerFhirRoutes` and the XML-RPC codec in
  `src/systems/shared/` for whole families of systems (openIMIS, OpenELIS and
  iHRIS share one FHIR helper).

Steps:

1. Study the adaptor's surface (its `ast.json` / types, per above) and the real
   API's docs. Its OpenAPI spec + data objects live in the `openfn-api-specs`
   package (maintained there); once installed, read
   `node_modules/openfn-api-specs/specs/adaptors/<adaptor>/openapi.json`. **Also read
   the published adaptor's built source** (`npm pack @openfn/language-<name>`,
   then read `dist/*.js` + `configuration-schema.json`) — it is the ground truth
   for the exact request **path + method** each function builds (including `/api`
   or version prefixes and colon-verbs), its **argument shape** (positional vs a
   single options object, base64 content, arrays that get spread, stateful
   prerequisites), and whether it reads a **base URL** from the credential or
   hardcodes/derives its host. The vendor's HTTP docs and intuition are not
   reliable substitutes, and getting any of these wrong is exactly what
   `pnpm test:usage` (step 7) exists to catch.
2. Create `src/systems/<name>/plugin.ts` implementing `MockSystemPlugin`:

   ```ts
   import type { MockSystemPlugin } from '../types.js';
   import { seed } from './seed.js';

   const plugin: MockSystemPlugin = {
     name: 'mysystem',
     // adaptorName: 'my-adaptor',      // only if the npm adaptor name differs
     // Auth policy (optional). Omit or use { required: false } for open systems;
     // { required: true, schemes: [...] } returns 401 when no credential is sent.
     auth: { required: true, schemes: ['basic'] },
     seed,                               // populates the store at boot / reset
     overrides(app, store, config) {
       // Register the system's routes on `app` here. The system is mounted
       // at /mysystem, so a route '/api/things' is served at /mysystem/api/things.
       // Auth parsing, admin routes and request logging are already attached,
       // so request.mockAuth is available in every handler. Lean on the shared
       // helpers (registerCrud, paginate, registerFhirRoutes) where they fit.
     },
   };

   export default plugin;
   ```

3. Add `src/systems/<name>/seed.ts` exporting a `seed(store, config)` function that writes a small set of realistic records (fewer than 50 per collection).
4. Register the plugin in `src/systems/index.ts`. The registry key is the mount path and must equal `plugin.name` (guarded by `test/registry.test.ts`). No `mock.config.yaml` block is needed — every registered system is enabled by default; add a block only to disable it or set overrides.
5. Author `guide.ts` (sandbox blurb + runnable API examples) and `usage.ts` (per-adaptor-function job snippets) next to the seed, and set `credential` on the plugin so the sandbox can render and generate the OpenFn credential.
6. Add `test/<name>.test.ts` exercising the endpoints, then run `pnpm test` and `pnpm readme` (regenerates the README's supported-systems table and credential examples from the plugin). Tests build a single system with `createSystemServer`, so they use unprefixed paths (e.g. `/api/things`); the running server mounts the same routes under `/<name>`.
7. **Run [`pnpm test:usage --system <name>`](#testing-usage-examples-end-to-end) and confirm every usage example passes — this is the definition of done.** This is the only check that runs the *real* adaptor, so it is the only one that can catch a wrong route path or a wrong function signature. A passing `pnpm test` from step 6 is **necessary but not sufficient**: those unit tests assert the mock against your own assumptions (and the README is generated from the plugin's own metadata), so a wrong path or shape sails through them green. If an example genuinely can't pass because of an upstream adaptor or packaging bug (reproducible with the adaptor outside this repo), record it in the [Roadmap](#roadmap) instead — that is the only acceptable non-pass. See `AGENTS.md` for the full checklist and a triage guide for classifying a `test:usage` failure.

Where an API's envelopes do not fit plain CRUD (DHIS2 import summaries, FHIR Bundles, Tastypie/DRF wrappers, Twilio's `.json` snake_case shapes), write custom Fastify handlers — that fidelity is the point of the mock — and use helpers such as `paginate()` for the parts that do fit.

### Returning file attachments

When an adaptor function **downloads file bytes** (an email attachment, a drive
file, submission media, a rendered document), don't invent bytes inline — reuse
the shared dummy fixtures in `src/systems/shared/attachments.ts`. It ships a
small set of tiny but genuinely valid example files, each exposing the same shape:

```ts
import { exampleCsv, examplePng } from '../shared/attachments.js';
// { filename, mimeType, size, base64, base64url, bytes(): Buffer }
```

| Fixture | Type | Use for |
|---------|------|---------|
| `exampleCsv` | `text/csv` | CSV downloads; adaptors that decode content as **text** |
| `exampleTxt` | `text/plain` | plain-text downloads |
| `exampleXlsx` | XLSX (OOXML) | spreadsheet attachments |
| `examplePng` / `exampleJpg` | image | photos / media attachments |
| `examplePdf` | `application/pdf` | documents / rendered credentials |

The bytes are carried **inline as base64** (pure TypeScript, so they compile into
`dist/` and ship in the Docker image with no runtime `fs`), and the exact same
bytes are mirrored as real, openable files under `test/fixtures/attachments/`.
`test/attachments-fixtures.test.ts` asserts the inline copy and the on-disk files
never drift, so the fixtures stay a faithful mirror of real files.

To wire one up: seed the bytes (e.g. in an `attachments` collection) and serve
them at the exact route the adaptor's download function calls — see
`src/systems/gmail/{seed,plugin}.ts` for the canonical example, and
`googledrive`, `msgraph`, `odk`, `kobotoolbox`, `inform`, and `sunbird-rc` for the
same pattern against different APIs. Two rules of thumb:

- **Match the fixture to how the adaptor decodes it.** Some functions read a
  download as text (msgraph `getFile`, a `downloadAs: 'string'` blob) — hand those
  a text fixture (`exampleCsv` / `exampleTxt`); a binary one comes back corrupted.
  Binary-safe paths (raw bytes → base64) can use any fixture.
- **Only seed a downloadable file where a published adaptor function actually
  fetches it.** Send-only or upload-only adaptors get none — it would be dead
  content no `pnpm test:usage` run could reach.

Need a type that isn't there yet? Add it to `src/systems/shared/attachments.ts`
*and* `test/fixtures/attachments/`, extend the fixtures array and the anti-drift
test, and prefer a real, valid file of that type.

### Plugin API reference

A plugin is a plain object implementing `MockSystemPlugin` (`src/systems/types.ts`).
It is deliberately small — identity and two lifecycle hooks:

```ts
interface MockSystemPlugin {
  name: string;                 // stable key, matches the registry + mount path (e.g. 'dhis2')
  adaptorName?: string;         // npm adaptor short name when it differs from `name` (http-generic -> http)
  auth?: AuthRequirement;       // whether the mock returns 401 for anonymous requests (presence, not value)
  credential?: CredentialSpec;  // the OpenFn credential shape the sandbox renders + generates suggestions for
  guide?: SystemGuide;          // sandbox blurb + runnable API examples (authored in guide.ts)
  usage?: UsageExample[];       // per-adaptor-function job snippets (authored in usage.ts; run by test:usage)
  overrides?(app, store, config): void | Promise<void>;  // register the system's routes
  seed(store, config): void;    // populate the store at boot and on /_admin/reset|seed
}
```

**`credential` (`CredentialSpec`, `src/auth.ts`)** declares the OpenFn credential
a user pastes into OpenFn to reach this system, matching the adaptor's real
`configuration-schema.json`. It is the single source of truth for the system's
credential: a `type` (`userpass` / `apikey` / `oauth` / `none`) plus ordered
`fields`, each with a `role` (`url`, `static`, `username`, `email`, or `secret`)
and — for secrets — a `secret` generation shape (`charset`, `length`, `prefix`).
The [browser sandbox](#browser-sandbox) reads it to label the credential,
generate ready-to-paste suggestions for the secret fields in the browser, and
build the `Authorization` header for its live example requests (via an optional
`authHeader`). Nothing at request time reads it — it is presentation metadata, so
it never affects the mock's actual behavior (that is `auth`'s job).

**`config` (`SystemConfig`)** is the system's block from `mock.config.yaml`,
after env overrides and cascaded defaults are applied. It always carries:

- `port` — the shared listen port (for building self-referential URLs);
- the framework keys from [Configuration terms](#configuration-terms)
  (`enabled`, `latency`, `error_rate`, `error_status`, `seed`);
- every plugin-specific key from the block (typed as `[key: string]: any`),
  e.g. `config.version` for dhis2 or `config.domain` for commcare.

**Registration lifecycle.** When a system is mounted, `registerSystem`
(`src/server.ts`) wires the following onto the (possibly path-prefixed) Fastify
instance, in order, *before* your plugin runs:

1. Body parsing — JSON, form-urlencoded, and raw-string for `text/xml` /
   `application/xml` / `text/plain`.
2. Accept-all auth — sets `request.mockAuth` (parsed for logging; never rejects).
3. Stochastic behavior — the `latency` / `error_rate` hooks from
   [Simulating stochastic behavior](#simulating-stochastic-behavior)
   (no-op unless configured).
4. Request logging — every response is recorded into a 100-entry ring buffer for
   `/_admin/requests`.
5. Admin routes — `/_admin/status|requests|store|reset|seed` relative to the
   instance (so `/<name>/_admin/*` when prefixed).

Then it calls `plugin.overrides?.(app, store, config)` and finally
`plugin.seed(store, config)`. Because every system is registered as an
encapsulated Fastify plugin under its own prefix, routes and hooks are scoped to
that instance and never collide with other systems on the shared port. Inside
`overrides` a route path is relative to the mount, so registering `/api/things`
on the `mysystem` plugin serves it at `/mysystem/api/things`, and
`request.mockAuth` is already available in every handler.

## Testing usage examples end to end

Each system's [sandbox](#browser-sandbox) **Usage** tab ships the exact OpenFn
job code for every adaptor function it documents (e.g. `getIndividual('IND_AMINA001')`).
`pnpm test:usage` proves those snippets actually run: it downloads the real
[OpenFn CLI](https://www.npmjs.com/package/@openfn/cli) and the real published
adaptor from npm, drops each snippet into a job, runs it against the mock, and
checks it succeeds — a true end-to-end test through the same adaptor a user
runs, not a stub.

```bash
npm i -g @openfn/cli          # optional; the script falls back to `npx -y @openfn/cli`
pnpm test:usage               # every system that has usage examples
pnpm test:usage -- --system openspp   # just one (comma-separated for more)
pnpm test:usage -- --list             # list discovered examples, run nothing
pnpm test:usage -- --keep             # keep the generated job/state/log files
pnpm test:usage -- --no-warmup        # skip the adaptor-cache warm-up (see below)
```

Before the timed loop the script **warms the adaptor cache** (one `openfn repo
install` of the CLI and every target adaptor). Otherwise the one-time npm
download would eat the first example's per-run timeout and fail a healthy job.
It's a no-op once warm; `--no-warmup` skips it. If the warm-up fails, the script
prints the tail of the `openfn repo install` output so you can see why (a bad npm
registry/auth config, a VPN, a corrupt cache, …).

For each example the script boots a single-system mock **mounted at the server
root** on an ephemeral port, resolves the credential the sandbox would generate
(from the plugin's `credential` spec) into a concrete `state.configuration`
pointed at that origin, runs `openfn <job> -a <adaptor> -s <state>`, and resets
the mock to pristine seed between examples. Mounting at the root (rather than
`/<system>`) matters for adaptors that build their client from host + port and
ignore the URL path — the odoo adaptor's `odoo-await`, for one, hardcodes `/xmlrpc/2/...`
and would otherwise never reach an `/odoo`-prefixed mount. A run fails if the
CLI exits non-zero or reports an error (its `✗` marker).

The mock's **fault-injection knobs are neutralized** for the run: any
`error_rate` / `error_status` / `rate_limit` a system carries in
`mock.config.yaml` (for example the demo `dhis2.error_rate: 0.02`) is stripped
before boot. A usage snippet runs exactly once, so an injected random `500` (or a
`429`) would fail a healthy example at random and make the suite
nondeterministic. This check is about whether the snippet and mock agree, not
about the mock's simulated flakiness. Latency is left intact — it is not a fault
and stays well inside the per-example timeout.

The systems under test are discovered automatically from each plugin's `usage`
examples (`MockSystemPlugin.usage`, authored per adaptor in a co-located
`src/systems/<system>/usage.ts`, next to its seed data), so a system is covered
the moment its plugin gains usage examples. Because it
spawns real subprocesses and hits npm, it is **not** part of `pnpm test`; run it
on demand or in a network-enabled CI job. Adaptors that can't yet be driven
against the mock (see the Roadmap below) show up here as failures — that is the
empirical check behind those gaps.

## Local network aliasing

**There is one rule for pointing an adaptor at the mock, and two ways it plays
out.** Most adaptors expose a configurable base URL (a `baseUrl` / `apiUrl` /
`host` / `instanceUrl` credential field), so the mock just sets that field to
its own origin — no aliasing, nothing special. Reach for `hostAliases` *only*
when an adaptor gives you no such field: either it hardcodes a literal public
hostname (Mailgun's `api.mailgun.net`, Twilio's `api.twilio.com`, Asana's
`app.asana.com`, the Google adaptors' `*.googleapis.com`, Mailchimp's
`<dc>.api.mailchimp.com`, Microsoft Graph's `graph.microsoft.com`, Azure Blob's
`<account>.blob.core.windows.net`, SurveyCTO's `<server>.surveycto.com`), or it
derives per-service hosts from the credential's own domain (OpenCRVS's v2 adaptor
builds `auth.<domain>`, `gateway.<domain>`, `register.<domain>`,
`countryconfig.<domain>`). Those systems declare the hosts they need on
`MockSystemPlugin.hostAliases` (see `src/systems/types.ts`) — one mechanism, one
declaration, whatever the adaptor. What (if anything) can be done to actually
resolve those aliases to this mock is different in each of the three places this
project runs, and none of it involves touching adaptor code:

1. **Local dev / `pnpm test:usage` — supported.** The test harness
   (`scripts/lib/host-alias-proxy.ts`) fully owns the machine it runs on, so it
   can add the alias hostnames to `/etc/hosts`, terminate TLS for them with a
   locally-generated self-signed cert, and reverse-proxy the plaintext request
   back to the mock — all scoped to the one CLI subprocess it spawns per
   example (`NODE_TLS_REJECT_UNAUTHORIZED`, `NO_PROXY`), never touching the
   rest of your system. This needs root (binding `:443` for a hardcoded-host
   adaptor, and writing `/etc/hosts`); when it can't get that, it **skips** that
   system's examples (shown as `– SKIP` with the reason, and counted as skipped,
   not failed, in the summary) rather than letting them hit the real public API.
   Run `sudo -E pnpm test:usage` to include them. It is **not** wired into
   `pnpm start` or the multi-system server itself, only the usage-test runner.
2. **Docker-compose (e.g. Lightning + mocker as sibling containers) —
   not yet built.** This can't be solved from inside the mocker container at
   all: it's the *other* container that needs to resolve the alias, and a
   process can't rewrite another container's DNS. It needs a
   docker-compose-level network alias on the mocker service (or `extra_hosts`
   on whichever container calls it), generated from the same `hostAliases`
   data — a config-generation step, not runtime behavior. Nothing in this repo
   does that generation yet.
3. **Hosted, single public URL (Railway, …) — partially possible, and only
   for the templated-host cases.** For a system like OpenCRVS, where the
   aliased hosts are `<service>.<your-domain>`, the platform's own
   custom-domain feature can front all of them: attach
   `auth.<yourapp>.up.railway.app`, `register.<yourapp>.up.railway.app`, etc.
   as additional custom domains on the *same* service, and the mock needs no
   code change since it already routes by path, not by `Host` header (see
   [Deploying](#deploying-railway--single-public-domain)). For a system like
   Mailgun or Twilio, this is **not possible at all**: the adaptor calls a
   real hostname (`api.mailgun.net`) that you don't control the DNS for, so no
   configuration on your hosted deployment can ever intercept it. That's a
   permanent limitation of running those two against a mock, not a gap this
   project can close.

## Auditing adaptor-function coverage

`pnpm test:usage` proves the examples a system *has* actually run; `pnpm
audit:adaptors` proves a system has an example for *every* function its adaptor
exposes. It derives each adaptor's API-calling surface straight from the
**published package on npm** — the public `operations` in its `ast.json` plus
the members of the API-calling namespaces it re-exports (`http`, `fhir`,
`tracker`; the pure `util`/`common` helpers that never touch the API are
excluded) — and diffs that against the `fn` names declared in each
`usage.ts`. It exits non-zero on any gap, so it can gate CI, and it tracks the
real adaptors automatically: release a new adaptor version that adds a function
and the audit flags the missing mock example on the next run.

```bash
pnpm audit:adaptors                       # audit every system (human-readable)
pnpm audit:adaptors -- --system dhis2      # just one (comma-separated for more)
pnpm audit:adaptors -- --json              # machine-readable report
pnpm audit:adaptors -- --all               # also print each adaptor's full surface
```

## Checking spec conformance

`pnpm test:usage` proves the real adaptor can *drive* the mock (paths, methods,
signatures) and `pnpm audit:adaptors` proves every function has an example.
Neither looks at what the mock *sends back*. `pnpm test:conformance` does: it
checks the mock's request and response bodies against the adaptor's OpenAPI
spec in [`openfn-api-specs`](https://github.com/brandonjackson/openfn-api-specs),
the repo that is the source of truth for API *shape*.

For each system it boots the mock in-process, fires every example request from
the system's sandbox guide (`guide.ts`) at it with full bodies captured, and
hands the exchanges to the spec repo's conformance engine (`createConformer`).
That engine matches each exchange to a spec operation (behind the spec's
`servers[]` path prefix where needed), picks the response schema for the
status that actually came back, and validates the body with JSON Schema. The
report groups violations by operation and shows which spec operations the
guide did and did not exercise:

```bash
pnpm test:conformance                            # every system with guide examples
pnpm test:conformance -- --system dhis2,primero
pnpm test:conformance -- --list                  # what would run, and against which spec
pnpm test:conformance -- --verbose               # also list spec operations the guide never hits
pnpm test:conformance -- --json                  # machine-readable report
pnpm test:conformance -- --strict-additional     # also flag fields the spec does not list
pnpm test:conformance -- --latest                # specs from the jsDelivr mirror, not the installed snapshot
```

Violations come in five kinds, and each points at a different owner:

| kind | meaning | usually means |
|------|---------|---------------|
| `unknown-operation` | no spec operation matches the method + path | the mock and spec disagree on the API's paths (a version prefix, XML-RPC vs REST, a FHIR facade vs a REST API), or the spec is missing an endpoint the adaptor really calls |
| `unknown-status` | the operation is documented but not this status | the mock returns `201` where the real API returns `200`, or vice versa |
| `response-schema` | the body fails the documented schema | a seed record is missing a required field, has the wrong type, or breaks a `format`/`pattern` (e.g. Twilio's `AccountSid` must be 34 characters) |
| `request-schema` | a guide example's body fails the documented request schema | the example sends numbers where the API wants strings, or omits a required field |
| `schema-error` | the spec's own schema does not compile | a bug in the spec |

Extra fields pass by default (real servers grow fields faster than specs do);
`--strict-additional` flips that. Non-JSON responses (CSV, PDF, XML) are not
schema-checked.

**Read the result as a diagnostic, not a verdict.** Many specs were authored
independently of the mocks, and a `generated` spec was written from the
vendor's docs by hand, so a violation can mean the mock is wrong, the spec is
wrong, or both model the same API differently. The same engine can check a
*real* instance too, which is how you tell the two apart: capture real traffic
(see below) and run it through the same spec. Where the spec turns out to be
wrong, fix it in `openfn-api-specs`, not here.

**Checking real adaptor traffic.** `pnpm test:usage -- --capture <dir>` records
every request the real published adaptor makes against the mock (full bodies)
to `<dir>/<system>.jsonl`, in the engine's JSON Lines hand-off format
(`{ method, path, status, requestBody?, responseBody?, contentType? }`). Feed
such a file back with
`pnpm test:conformance -- --system <name> --exchanges=<dir>/<name>.jsonl`, or
check it in the spec repo directly with
`pnpm specs conform <adaptor> --exchanges=<file>`. A file recorded from a live
system with a real credential goes through exactly the same path.

**The yardstick.** Violation counts alone flatter a mock whose guide barely
touches it, so the headline is measured against the mock's own routes: each one
is `conforming` (a guide example hits it and it passes), `deviating` (its only
violations are accepted, evidenced spec errors, and its response was still
checked), `unchecked` (an accepted error means its response was never checked:
the spec has no such operation, status or media type), `failing`, or
`unexercised` (nothing reaches it). **Verified** is conforming plus deviating.
The engine does not wave through a wrong success code (a 2xx the spec doesn't
list never falls back to its `default` error shape) or a media type the spec
doesn't document. The current
sweep: **1,569 of 1,633 mock routes verified (96.1%; 1,486 pass the spec outright);
48 of 70 systems fully verified; 11 unchecked; 4 failing; 49 unexercised.** The running mock shows the whole
picture, rated per system, at [`/status`](#conformance-status-page).

**Spec coverage** is a separate number: of every operation in the adaptor's
whole `openapi.json`, how many the guide examples exercise. It is recorded in
each ledger and collected in the repo-root [`coverage.json`](./coverage.json)
(rebuilt by `--update-baseline`, checked in CI), which the adaptors storybook
shows next to spec and snippet coverage. Today: **1,896 of 25,510 spec
operations (7.4%)** across 70 systems. Mocks cover what adaptors commonly call,
so a low share of a large vendor API is expected.

**The ledgers.** Each system has `src/systems/<name>/conformance.json`: a
snapshot of its route states (written by `--update-baseline`) plus its
hand-written accepted deviations, each with a category, reason and evidence.
CI runs `pnpm test:conformance -- --check-baseline`, which fails if a verified
route regresses, a ledger snapshot is out of date, or a deviation no longer
matches any violation. That makes it a ratchet: the number can only go up, and
an excuse cannot outlive the problem it covers. The step-by-step for working a
system is in [`AGENTS.md`](AGENTS.md) ("Conformance work order").

```bash
pnpm test:conformance -- --system kobotoolbox --routes   # every route and its state
pnpm test:conformance -- --system kobotoolbox --update-baseline
pnpm test:conformance -- --check-baseline                 # what CI runs
```

Stripe is the worked example of getting a system to zero: every violation was
the mock's, and closing them (spec-complete seed records, a shared record
builder for the create routes, a full 404 envelope) took one pass; see
`src/systems/stripe/seed.ts`.

### Conformance status page

`GET /status` on a running mock lists every system the mocker ships, whether or
not it is enabled, rated from its ledger:

| rating | rule |
|--------|------|
| Verified | every route verified, every guide request routed |
| Strong | 75% or more of routes verified |
| Partial | 40% to 75% |
| Weak | under 40% |
| Unverified | no route verified yet |
| Not measured | no ledger (no guide examples, or no spec) |

Each row expands to its routes, the violations behind each failing one, and
its accepted deviations with their evidence. It also shows which kind of spec
the system is measured against, because a vendor-published OpenAPI is stronger
evidence than one written from HTML docs. API clients get the same data as
JSON from the same URL. The build copies the ledgers into `dist/`
(`scripts/copy-ledgers.mjs`), so the page needs no spec at runtime.

The page also says plainly what the mocker does **not** cover. It lists every
adaptor in [OpenFn/adaptors](https://github.com/OpenFn/adaptors) that has no
mock here, grouped by whether one could exist: HTTP APIs with no mock yet
(with the spec openfn-api-specs has for each, if any), non-HTTP protocols an
HTTP mock cannot impersonate (SQL databases, SFTP, Redis, ...), and adaptors
that call no external system at all. The list is a committed snapshot,
`src/adaptor-catalog.json`; refresh it with `pnpm catalog:refresh`, which reads
the monorepo's `packages/` with a blob-less git clone. A test fails if a mocked
adaptor is missing from it.

**Start with the systems whose spec is settled.** A violation only tells you
something if the spec it is measured against is trustworthy, so the systems
worth driving to zero first are the ones `pnpm specs report` puts in its `ok`
bucket — full coverage, complete, and either a vendor-published OpenAPI or a
conversion of a vendor machine spec. Fourteen of them have a mock here (asana,
azure-storage, dhis2, gemini, gmail, googledrive, googlesheets, kobotoolbox,
mailchimp, mailgun, ocl, odk, stripe, twilio).

Where the vendor's own document disagrees with the system it describes, the
finding now lives in that system's ledger as a deviation, with a permalink to
the system's source as evidence, rather than in prose here. kobotoolbox, dhis2,
odk and ocl are the worked examples. Each was settled by going to the system
itself: OCL's `ListWithHeadersMixin`, KPI's `AssetSerializer`, ODK Central's
OData frame builder, and dhis2-core's `WebMessage`. Two documents alone cannot
settle the question. Going to the source also turns up the mock's own bugs
(Central fills empty fields with `null`; DHIS2 creates return `201` with an
`ObjectReport`). Re-capturing a stale vendor spec can make deviations
disappear: kobotoolbox's November re-capture retired 57 of them.

## Roadmap

The mock covers the request/response surface each adaptor calls, but a few
systems can't yet be driven **end to end** by their stock OpenFn adaptor without
a workaround (`pnpm test:usage` is how these surface — see
[Testing usage examples end to end](#testing-usage-examples-end-to-end)). These
are the known gaps to close so every adaptor works against the mock out of the
box:

- **OpenCRVS is blocked on an upstream `@openfn/language-common` bug, not
  aliasing.** The mock now serves the v2 adaptor's OAuth token exchange
  (`POST /token`) and all four hosts it derives from `domain` (`auth.`,
  `gateway.`, `register.`, `countryconfig.`) — `hostAliases` plus the local
  `pnpm test:usage` alias-proxy (see [Local network
  aliasing](#local-network-aliasing)) resolve them. But every call, including
  the token exchange itself, still fails with `TypeError: Invalid URL`:
  `@openfn/language-common@3.3.4`'s `parseUrl` builds the request URL with
  `path.posix.join(baseUrl, path)`, which collapses the `://` in *any*
  `https://` base into `:/` (`path.posix.join('https://x', '/y')` →
  `"https:/x/y"`, not a valid URL) — reproducible with `node -e` outside this
  repo entirely, so it isn't specific to the mock or to what `domain`
  resolves to. This needs a fix in `language-common` upstream; nothing on the
  mock side can work around it.
- **CommCare bulk uploads (`submitXls` / `bulk`).** These upload a spreadsheet as
  `multipart/form-data` built from a `FormData`/`Blob`. Up to adaptor 4.1.x they
  stalled on a ~80s client timeout, because `@openfn/language-common`'s low-level
  undici `request` doesn't serialize a `FormData` body. With 4.3.4 the CLI run
  instead aborts at once inside the operation with `TypeError: action is not a
  function`, while importing the same `dist/index.js` in plain Node and calling
  `submitXls(...)(state)` gets as far as the network. So the fault is in how the
  operation runs under the OpenFn runtime, not in the mock. The mock handles a
  correctly serialized multipart POST to both upload endpoints (the sandbox
  examples exercise them). The fix is upstream in the adaptor. Until then these
  two examples fail fast in `pnpm test:usage`.
- **CommCare `http.get` on one record loses it.** In adaptor 4.4.0 `http.get`
  sets `state.data` to the first list it finds in the response, or to `[]`.
  That suits a list of records, but reading one (`case/v2/{id}`, `user/v1/{id}/`,
  a bulk form job) gives you, say, its phone numbers, or nothing, and a report
  gives its columns instead of its rows. Use `http.request('GET', path)`, which
  returns the whole body, or `getResource`. The fix is upstream.
- **CommCare paging that never ends.** In adaptor 4.4.0, `get('device-log/')`,
  `get('messaging-event/')` and `http.get(..., { paginate: true })` on
  `messaging-event/v1/`, `device-log/v1/` and `ucr/v1/` request pages for ever.
  The adaptor stops when `meta.next` is empty. CommCare always sends one for
  device logs, and for the other two it is a cursor URL, where the adaptor
  computes an offset from a `meta.offset` that is not there. Leave `paginate`
  out and read one page at a time. The fix is upstream: stop on an empty page,
  and follow the cursor. `get('bulk-user/')` has the opposite fault: CommCare
  never reports a next page there, so it returns only the first one.
- **SurveyCTO `uploadCsvRecords`.** The same `FormData` fault as CommCare's bulk
  uploads: adaptor 3.1.4 builds the upload with Node's global `FormData`/`Blob`
  and hands it to `@openfn/language-common`'s undici (7.30.5) `request`, which
  aborts with `TypeError: action is not a function` (thrown from
  `undici/lib/web/fetch/body.js`) before any request is sent. It reproduces on
  Node 22 with no mock involved, by importing the adaptor's `dist/index.js` and
  calling `uploadCsvRecords('d', [{ id: '1' }])(state)`. The mock serves the
  endpoint the adaptor targets (`POST /api/v2/datasets/:datasetId/records/upload`,
  with the `file` and `metadata` parts and the append / clear / merge modes), and
  the sandbox example exercises it with a correctly serialized multipart body.
  The fix is upstream in the adaptor; until then this one example fails fast in
  `pnpm test:usage`.
- **fhir-4 and fhir-eswatini fail quietly in three ways** (adaptor 0.6.1). Every
  function runs against the mock, but a job can go wrong without an error:
  - `delete('Patient/1')` is JavaScript's `delete` operator, so it sends nothing
    and the step succeeds. Import it under another name.
  - `b.patient({ name: $.data.name })` saves an empty Patient: the compiler turns
    the object into `state => ({...})`, and the builder finds no fields on a
    function. Write `create(state => b.patient({...}))`.
  - `search()` throws `Cannot read properties of undefined (reading 'map')` when
    nothing matches, because a Bundle with no results has no `entry`. HAPI answers
    this way too, so the mock should not change.
- **rapidpro never reports a refused request** (adaptor 2.1.4). `addContact`,
  `upsertContact`, `startFlow` and `sendBroadcast` don't look at the response
  status, so when RapidPro answers 400 the error body becomes `state.data` and the
  step succeeds. A job has to check for itself:
  `if (!state.data.uuid) throw new Error(JSON.stringify(state.data))`. The usage
  examples do. The fix is upstream in the adaptor.
- **sunbird-rc can't be loaded by the OpenFn runtime.** `@openfn/language-sunbird-rc`
  (confirmed against 1.1.2 and still in 1.1.3) is published as ESM (`"type": "module"`, runtime entry `dist/index.js`) but
  esbuild bundled `undici` into it and left CommonJS-style dynamic requires
  behind. Its top-level init runs `__require("assert")` (via the esbuild
  `Dynamic require of "x" is not supported` shim, plus ~117 other
  `__require(...)` sites for `http`/`net`/`stream`/`tls`/…), and under the
  runtime's ESM loader `require` is undefined — so the module throws at
  *import* time, before any request is made. The mock already models every
  route the adaptor would call (`POST /api/v1/:entity`, `GET /api/v1/:entity/:id`,
  `POST /credentials/issue` — 201 with the registry's `credentialResponse`
  envelope — and `GET /credentials/:id`, including `downloadCredential`'s
  `Accept: application/pdf` content-negotiation, which returns a real PDF), so
  nothing on the mock side can help; the fix is upstream (republish with `undici`
  external, or run under a loader that injects a `require` shim). Its spec covers
  only the credential issuance component — the registry entity API is generated
  per deployment — so `openfn-api-specs` records it as `coverage: subset` and the
  registry routes above match no spec operation.
- **Alternative auth modes.** Several adaptors accept a second credential shape
  the sandbox doesn't surface yet: DHIS2 personal access token (`pat`),
  `access_token` on FHIR / http / ODK, CommCare's `ApiKey <user>:<key>` header,
  and Salesforce's `securityToken`. Model these so both variants of each
  credential work.
- **Primero adaptor bugs (4.2.2).** Found by reading the adaptor against Primero's
  source and running it here:
  - **`upsertCase` saves nothing.** It hands `{ data }` to `createCase` and
    `updateCase`, which wrap it again, and Primero drops the unknown inner `data`:
    an empty case is created, or nothing is updated, and the step succeeds. The
    adaptor's documented examples for `createCase` and `updateCase` have the same
    fault; called with the fields directly, both work.
  - **`createReferrals` always throws** `Cannot read properties of undefined
    (reading 'body')`, after the referrals are made: it parses an answer that is
    already an object. With its documented `{ data: { ids } }` argument it makes
    none. `http.post('cases/referrals', {...})` works.
  - **Sign-in cannot work without single sign-on.** The adaptor reads `token` from
    the sign-in response, which Primero returns only behind an identity provider,
    then sends `Bearer undefined`. Set `basicAuth: true`.
- **Drive the conformance yardstick to 100%.** 1,569 of 1,633 mock routes are
  verified today (see [Checking spec conformance](#checking-spec-conformance)
  and `/status`). The work splits four ways:
  - **Unexercised routes** (49) need guide examples.
  - **Failing routes** (4) need the mock fixed, or a deviation recorded where
    the vendor's document is provably wrong. Newly caught by the strict engine:
    cht's contact export (JSON, should be CSV); senaite's create now answers
    `200` as senaite.jsonapi does.
  - **Unchecked routes** (11) wait on spec fixes in `openfn-api-specs`, which
    are proposed in the PRs that recorded them. Examples: dhis2's legacy tracker
    API and `/api/{version}/` prefix, OpenMRS `/session`, openboxes' create
    statuses, and ODK's attachment media type.
  - **Modelling disagreements**, where the mock and spec describe the same system
    through different APIs: OpenSPP XML-RPC vs REST. (Odoo's spec now models
    XML-RPC, vTiger's keys operations as `/webservice.php#operation=<op>`,
    Maximo's mock serves both `/maximo/oslc` and `/maxrest`, and the dagu mock
    now impersonates the DAGU dispensing tool its adaptor calls.) Where a facade
    is the issue, a ledger `specMounts` entry checks that part against another
    spec: OpenMRS's FHIR facade against `fhir`, and CHT's `/medic` CouchDB
    passthrough against `medicmobile` (`keepPrefix`, since the database name is
    part of CouchDB's paths). A ledger `pathPrefix` covers a base URL that already
    carries part of the spec's paths (zata's `https://ebm.zata.rw/api`).

  Each system is independent work with its own ledger, so it parallelises
  cleanly. See AGENTS.md "Conformance work order".
- **Credential value validation (optional).** Auth is presence-checked, never
  value-checked, so negative-path tests (wrong password, expired or refreshed
  token) can't be exercised. An opt-in "strict credential" mode would let
  workflows test their auth-failure handling too.

## Contributing

- Stack: Node.js 20+, TypeScript (ESM, `NodeNext`), Fastify, Vitest, built with `tsc` to `dist/`. Package manager is pnpm.
- IDs use Node's built-in `crypto.randomUUID()` (or a system-specific format where the real API differs).
- Before opening a PR: `pnpm build`, `pnpm typecheck`, and `pnpm test` must all pass — CI (`.github/workflows/ci.yml`) runs exactly these on every push to main and every PR. `typecheck` type-checks `test/` and `scripts/` too, which `build` does not. Add tests for any new endpoint or system.
- The README's supported-systems table and credential examples are generated from plugin metadata: run `pnpm readme` after adding or changing a plugin (`pnpm test` fails if they are stale, via `test/readme.test.ts`).
- **If you added or changed a system, `pnpm test:usage --system <name>` must be green before you open the PR** (or every remaining failure must be a documented [Roadmap](#roadmap) blocker). This is the real definition of done, and the checklist lives in [`AGENTS.md`](AGENTS.md). `pnpm test` and `pnpm readme` are **necessary but not sufficient**: both check the mock against its *own* assumptions — the unit tests assert the paths the plugin uses, the README is generated from the plugin's metadata — so a wrong route path or a wrong adaptor-function signature passes them green. `test:usage` is the only check that runs the real published adaptor, so it is the only one that catches that class of bug. It is **not** in CI (it is network-bound and hits npm), so this gate is on you locally.
- Keep plugins thin and mocks faithful. Match real field names, envelopes, and status codes. Reference specs live in the `openfn-api-specs` package; `pnpm test:conformance -- --system <name>` checks the mock's bodies against them.
- Please do not commit secrets or real PII; seed data should be synthetic.
