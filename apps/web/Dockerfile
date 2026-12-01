FROM node:22-alpine AS deps
WORKDIR /repo
COPY pnpm-lock.yaml package.json pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/stream-core/package.json packages/stream-core/package.json
RUN corepack enable && pnpm install --frozen-lockfile --no-frozen-lockfile 2>/dev/null || pnpm install

FROM node:22-alpine AS build
WORKDIR /repo
COPY --from=deps /repo/node_modules ./node_modules
COPY pnpm-lock.yaml package.json pnpm-workspace.yaml ./
COPY packages ./packages
COPY apps/web ./apps/web
ENV AGENT_API_URL=http://agent-api:8000
RUN corepack enable && cd apps/web && pnpm exec next build

FROM node:22-alpine AS runner
WORKDIR /repo
ENV NODE_ENV=production
ENV AGENT_API_URL=http://agent-api:8000
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages ./packages
COPY --from=build /repo/apps/web ./apps/web
COPY pnpm-workspace.yaml package.json ./
EXPOSE 3000
CMD ["node", "apps/web/node_modules/next/dist/bin/next", "start", "-p", "3000", "--dir", "apps/web"]
