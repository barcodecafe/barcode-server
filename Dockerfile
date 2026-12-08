# Pre-built dist is committed to the repo (VPS cannot reach Cloudflare CDNs).
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm config set fetch-retries 2 && \
    npm config set fetch-retry-mintimeout 5000 && \
    npm config set fetch-retry-maxtimeout 30000 && \
    npm config set fetch-timeout 30000 && \
    npm config set maxsockets 3 && \
    (npm ci --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com || \
     npm ci --omit=dev --no-audit --no-fund --registry=https://mirrors.cloud.tencent.com/npm/ || \
     npm ci --omit=dev --no-audit --no-fund --registry=https://registry.npmjs.org)
COPY dist ./dist
COPY ecosystem.config.js ./
EXPOSE 80
CMD ["npm", "run", "start:cluster"]
