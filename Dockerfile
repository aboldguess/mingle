# Mingle production image: builds the web app and API, then runs the API
# which also serves the web app from the same origin.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
# PowerPoint decks are converted by the "office" service in docker-compose.yml, a ready-made
# image, so this build downloads nothing from the Alpine package servers by default.
# --build-arg WITH_OFFICE=1 bakes LibreOffice into this image instead (for running it without
# compose); the server uses it when there is no office service. The download is retried because a
# brief DNS or network hiccup inside Docker otherwise fails the whole build.
ARG WITH_OFFICE=0
RUN if [ "$WITH_OFFICE" = "1" ]; then \
      for i in 1 2 3 4 5; do \
        apk add --no-cache libreoffice-impress font-liberation ttf-dejavu && exit 0; \
        [ "$i" = 5 ] && break; \
        echo "Downloading LibreOffice failed (try $i of 5), probably a network hiccup. Retrying in $((i * 5))s..."; \
        sleep $((i * 5)); \
      done; \
      echo "Could not download LibreOffice from the Alpine package servers. Check this machine's internet and Docker's DNS, or build with WITH_OFFICE=0 and use the office service."; \
      exit 1; \
    fi
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/server/package.json apps/server/
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/server/drizzle apps/server/drizzle
COPY --from=build /app/apps/web/dist apps/web/dist
ENV WEB_DIST_DIR=/app/apps/web/dist PORT=3000
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "apps/server/dist/index.js"]
