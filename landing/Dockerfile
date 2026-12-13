FROM node:24-slim AS build
WORKDIR /site
COPY build.mjs setup.mjs use-cases.mjs trials.json ./
COPY public/ public/
RUN node build.mjs

FROM node:24-slim
WORKDIR /site
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4188 DATA_DIR=/data
RUN install -d -o node -g node -m 0700 /data
COPY --from=build /site/public/ public/
COPY server.mjs leads.mjs signup.mjs schema.sql ./
COPY credits/ credits/
USER node
EXPOSE 4188
CMD ["node", "server.mjs"]
