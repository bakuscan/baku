# Tanuki: one image for the web app and workers.
# Based on the official Playwright image so Chromium and its system
# dependencies match the installed playwright version (1.66.1).
FROM mcr.microsoft.com/playwright:v1.66.1-noble AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
# Absolute URLs in metadata (og:image, twitter:image) are fixed at build time.
ARG APP_URL
ENV APP_URL=$APP_URL
COPY . .
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production PORT=3000 WEBAUDIT_DATA_DIR=/data PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY package.json next.config.ts tsconfig.json ./
COPY db ./db
COPY scripts ./scripts
COPY src ./src
RUN mkdir -p /data && chown -R pwuser:pwuser /data
USER pwuser
EXPOSE 3000
# Web server by default; run workers with: npm run worker
CMD ["npx", "next", "start"]
