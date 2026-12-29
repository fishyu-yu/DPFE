FROM node:24-bookworm-slim AS ui
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
# Keep node_modules in one cached layer even on Docker's copy-based VFS driver.
RUN --mount=type=bind,target=/input \
    cp -R /input/index.html /input/tsconfig.json /input/vite.config.ts /input/src /input/public ./ && \
    mkdir backend agreement && cp /input/backend/java.json backend/ && \
    cp /input/agreement/index.html agreement/ && npm run build

FROM python:3.12-slim-bookworm AS service
LABEL org.opencontainers.image.title="DPFE" \
    org.opencontainers.image.version="0.1.14" \
    org.opencontainers.image.vendor="Whale Network Inc." \
    org.opencontainers.image.licenses="GPL-3.0-only" \
    org.opencontainers.image.source="https://github.com/fishyu-yu/DPFE"
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 DATA_DIR=/data
WORKDIR /app
COPY requirements.lock ./
RUN apt-get update && apt-get install -y --no-install-recommends antiword && \
    rm -rf /var/lib/apt/lists/* && \
    pip install --no-cache-dir --no-compile -r requirements.lock && \
    useradd -u 10001 -M -s /usr/sbin/nologin app && mkdir /data && chown app:app /data
COPY --chown=app:app backend/*.py backend/java.json ./backend/
COPY LICENSE NOTICE.md ./
USER app
EXPOSE 8000
HEALTHCHECK --interval=20s --timeout=4s --start-period=8s --retries=3 CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health',timeout=3)"]
CMD ["python","-m","uvicorn","backend.main:app","--host","0.0.0.0","--port","8000","--workers","1","--limit-concurrency","32"]

FROM service AS prebuilt
COPY --chown=app:app dist ./dist

FROM service AS full
COPY --chown=app:app --from=ui /web/dist ./dist
