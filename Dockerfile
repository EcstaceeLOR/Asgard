FROM node:22-alpine AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build
RUN mkdir -p dist/db && cp -R src/db/migrations dist/db/migrations

FROM node:22-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY scripts/deploy-soroban.mjs ./scripts/deploy-soroban.mjs
COPY contracts/treasury/asgard_treasury.wasm ./contracts/treasury/asgard_treasury.wasm
ENV SOROBAN_WASM_PATH=/app/contracts/treasury/asgard_treasury.wasm

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/src/index.js"]
