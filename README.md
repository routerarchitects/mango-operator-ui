# Mango Operator UI

Web management console for Mango Cloud and OpenWiFi network administration.

## Development

```bash
npm install
npm run dev
```

The development server runs by default on `http://localhost:5173`.

## Production Build

```bash
npm run build
```

Build outputs will be emitted to `./dist/`.

## Running with Docker

### 1. Build the Docker Image

```bash
docker build -t mango-operator-ui .
```

### 2. SSL Termination & Certificate Mounting

Following OpenWiFi architecture (`owprov-ui`, `owgw-ui`), SSL certificates are treated as deployment secrets and are mounted at runtime rather than baked into the container image.

Nginx terminates HTTPS on port **8445** and expects the following certificate files:
- `/etc/nginx/restapi-cert.pem` (SSL Certificate)
- `/etc/nginx/restapi-key.pem` (SSL Private Key)

#### Production / Docker Compose Deployment (OpenWiFi Standard)

Mount the cluster certificates from your OpenWiFi deployment:

```yaml
services:
  operator-ui:
    image: mango-operator-ui
    ports:
      - "8445:8445"
    environment:
      - VITE_UCENTRALSEC_URL=https://openwifi.wlan.local:16001
      - VITE_MANGO_MDU_URL=https://openwifi.wlan.local:16010
      - VITE_FMS_FLAVOR=owfms
      # Optional: override OWSEC systemEndpoints discovery for FMS
      # - VITE_UCENTRALFMS_URL=https://openwifi.wlan.local:16004
    volumes:
      - ./certs/restapi-cert.pem:/etc/nginx/restapi-cert.pem:ro
      - ./certs/restapi-key.pem:/etc/nginx/restapi-key.pem:ro
```

#### Standalone `docker run`

Mount your certificates into the container at `/etc/nginx/`:

```bash
docker run -d \
  -p 8445:8445 \
  -v /path/to/certs/restapi-cert.pem:/etc/nginx/restapi-cert.pem:ro \
  -v /path/to/certs/restapi-key.pem:/etc/nginx/restapi-key.pem:ro \
  -e VITE_UCENTRALSEC_URL=https://openwifi.wlan.local:16001 \
  -e VITE_MANGO_MDU_URL=https://openwifi.wlan.local:16010 \
  -e VITE_FMS_FLAVOR=owfms \
  mango-operator-ui
```

### 3. FMS Configuration (`VITE_FMS_FLAVOR` & `VITE_UCENTRALFMS_URL`)

Environment variables are resolved at runtime first via `window._env_` (generated into `/env-config.js` by the container entrypoint), falling back to Vite build-time `.env` values (`import.meta.env`):

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_FMS_FLAVOR` | `owfms` | Selects the FMS backend flavor (`owfms` or `mango-fms`). Unknown values log a warning and fall back to `owfms`. |
| `VITE_UCENTRALFMS_URL` | *(unset)* | Optional FMS base URL override (e.g. `https://openwifi.wlan.local:16004`). When unset, the UI discovers the `owfms` endpoint dynamically from OWSEC `/api/v1/systemEndpoints`. |

#### Supported Capabilities by Flavor

| Capability | `owfms` (default) | `mango-fms` |
| --- | --- | --- |
| Firmware upload / edit / delete | No | Yes |
| S3 catalog sync | Yes | No |
| Missing device types (`missingDeviceSet`) | No | Yes |
| Strict `ageKnown` flag on `firmwareAge` | No (`latest \|\| age !== 0`) | Yes (`ageKnown === true`) |
| Fleet Revisions & Inventory Health tabs | No | Yes |
| Firmware Report tab (`deviceReport`) | Yes | Yes, with a report-enabled Mango FMS backend |
| Firmware Report registration, first-contact, Venue, and Platform counts | No | Yes |

#### Switching FMS Flavors

1. Set `VITE_FMS_FLAVOR=mango-fms` (or `owfms`) in your container environment (or `.env` for local `npm run dev` / `npm run build`).
2. Optionally set `VITE_UCENTRALFMS_URL` if you want to bypass OWSEC `/api/v1/systemEndpoints` discovery.
3. Restart/recreate the container (so `/env-config.js` is regenerated) and reload the browser.

### Profile Picture Upload Limit

Set `VITE_OWSEC_AVATAR_MAXSIZE` in the UI container environment to match OWSEC's `openwifi.avatar.maxsize` when it differs from the default. Use a positive whole number in bytes. The UI reads the runtime value first, then the Vite build-time value, and defaults to 2,000,000 bytes. The file must be smaller than the configured limit.
