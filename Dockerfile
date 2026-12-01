# Imagem de produção do Diop para VPS.
# Debian slim (não alpine) porque o Prisma 5 precisa de OpenSSL/glibc.
FROM node:22-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM base AS run
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
COPY --from=build /app ./
EXPOSE 3000
# Aplica o schema no banco antes de subir (o projeto usa `prisma db push`).
CMD ["sh", "-c", "npx prisma db push --skip-generate && npm start"]
