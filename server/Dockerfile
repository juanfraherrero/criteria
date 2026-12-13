# One image for the app and its migrations: deploy/compose.yaml runs it as
# `migrate` (npm run db:migrate, then exits) and, later, as the API.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/package-lock.json ./
# drizzle-kit is a dev dependency, and migrations need it: keep everything.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/.workspace ./.workspace
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/drizzle.config.ts ./
COPY --from=build /app/src/db ./src/db
USER node
EXPOSE 3000
CMD ["node", "dist/main"]
