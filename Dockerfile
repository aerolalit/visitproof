FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json ./
COPY shared ./shared
COPY server ./server
COPY web ./web
COPY eval/proof-board-summary.json ./eval/proof-board-summary.json
COPY samples ./samples

RUN mkdir -p /app/runs/uploads && chown -R node:node /app/runs

USER node

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["npx", "tsx", "server/index.ts"]
