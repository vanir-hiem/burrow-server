# burrow-server in a container: the scheduler and the dashboard, with the archive in a volume at /data.
#   docker compose up -d        (see compose.yaml: adds Jellyfin for watching what's kept)
FROM node:24-slim

# yt-dlp is not included: YouTube downloads need it only when a watchlist has rightsConfirmed. Add it in your own image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
# burrow-core and burrow-ui are public GitHub dependencies pinned to a commit in package-lock.json; fetch them over HTTPS.
RUN git config --global url."https://github.com/".insteadOf "ssh://git@github.com/" \
 && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force
COPY bin ./bin
COPY src ./src

# Run as the image's unprivileged "node" user. /data holds settings, catalog.db, secrets and archive/.
RUN mkdir -p /data && chown node:node /data
USER node
ENV NODE_ENV=production BURROW_SERVER_HOME=/data
VOLUME ["/data"]
EXPOSE 8420

# The dashboard answers only to the names in BURROW_ALLOW_HOSTS (it checks every request's Host header),
# so publish the port on the names you list. compose.yaml publishes it on this computer only.
ENV BURROW_ALLOW_HOSTS=localhost:8420,127.0.0.1:8420
HEALTHCHECK --interval=1m --timeout=10s --start-period=30s \
  CMD node -e "fetch('http://127.0.0.1:8420/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--", "node", "bin/burrow-server.js"]
CMD ["start", "--host", "0.0.0.0", "--port", "8420"]
