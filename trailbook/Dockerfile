# Built by CI from the repository root: docker build -f trailbook/Dockerfile .
ARG BUILD_FROM=ghcr.io/home-assistant/amd64-base-python:3.13-alpine3.24-2026.11.0
FROM ${BUILD_FROM}

ARG BUILD_ARCH=amd64
ARG BUILD_VERSION=dev

# Nothing is compiled: the base is pure Python, the optional Garmin sign-in (extra `web`) has
# prebuilt wheels for aarch64 and musl.
COPY backend /tmp/backend
RUN pip install --no-cache-dir "/tmp/backend[web]" && rm -rf /tmp/backend

# /data persists across updates (database, archive); /share, /media and /config are mapped.
ENV TRAILBOOK_DB=/data/trailbook.db \
    TRAILBOOK_ALLOWED_ROOTS=/share:/media:/config \
    TRAILBOOK_EXPORT_DIR=/share/trailbook-exports \
    TRAILBOOK_VERSION=${BUILD_VERSION} \
    TRAILBOOK_MCP_PORT=8100 \
    PYTHONUNBUFFERED=1

LABEL io.hass.type="addon" io.hass.arch="${BUILD_ARCH}" io.hass.version="${BUILD_VERSION}"

# No s6 services: one process; `init: true` gives it a reaper for the job subprocesses.
# The app is reached only through Ingress. Port 8100 (closed unless the person publishes it)
# serves only the MCP, and only when it is switched on in Settings > MCP.
ENTRYPOINT []
CMD ["trailbook", "serve", "--host", "0.0.0.0", "--port", "8099"]
