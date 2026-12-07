# AssetPass self-hosted ClamAV scanner

This scanner is a zero-software-subscription component. It runs the open-source ClamAV daemon and a small Node.js HTTP adapter. It does not call a commercial scanning API and does not store uploaded files.

## Runtime boundary

- ClamAV TCP port 3310 is internal to the Docker network and is never published to the host.
- The scanner API is bound to host loopback at 127.0.0.1:8787 by default.
- The API requires a random bearer key of at least 32 characters.
- The API accepts raw file bytes only, with a hard 10 MiB request limit and two concurrent scans.
- File bytes and filenames are never written to logs or persistent scanner storage.
- ClamAV signatures are stored in a Docker volume and refreshed by the official image's freshclam process.
- Scanner errors, timeouts, capacity limits and unknown ClamAV responses are failures, never clean results.

## Start locally

Requires Docker Engine and the Docker Compose plugin. Create a local .env file in this directory with a unique secret:

```sh
openssl rand -hex 32
```

Set the output as FILE_SCANNER_API_KEY in .env, then run:

```sh
docker compose up -d --build
docker compose ps
```

Wait for the ClamAV health check and signature database initialization. Verify the local health endpoint:

```sh
curl --fail http://127.0.0.1:8787/health
```

The scanner endpoint is http://127.0.0.1:8787/v1/scan. It is intentionally not reachable from a remote Vercel backend while bound to loopback. A later host-configuration step must provide a private, authenticated network path with TLS (for example, a user-controlled VPN or private tunnel) before setting FILE_SCANNER_URL in the backend. Do not expose port 3310 or publish the scanner API directly to the public internet.

## Operational notes

- Signature updates require outbound internet access and are performed by freshclam inside the ClamAV image.
- Scanner availability depends on the machine and network running this container. No hosting provider, paid API, subscription or deployment has been configured by this repository change.
- The Docker image tag is stable; pin a reviewed image digest before a production rollout.
- The backend remains fail-closed until the scanner URL and key are configured. Do not set the backend to bypass scanning.
