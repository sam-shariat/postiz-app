FROM node:22-alpine

# Bundle Bun runtime + GBrain Social Knowledge Graph CLI alongside headless Chromium
COPY --from=oven/bun:1-alpine /usr/local/bin/bun /usr/local/bin/bun
ENV BUN_INSTALL=/root/.bun
ENV PATH="/root/.bun/bin:${PATH}"

# Install headless Chromium + system fonts/libs for VM timeline harvesting (Setova browser-extractor pattern)
RUN apk add --no-cache \
  chromium \
  nss \
  freetype \
  harfbuzz \
  ca-certificates \
  ttf-freefont \
  libstdc++ \
  && bun install -g gbrain

ENV PLAYWRIGHT_EXECUTABLE_PATH=/usr/bin/chromium-browser
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install --no-save tsx

COPY tsconfig.json ./
COPY src ./src

ENV PORT=3099
ENV X_GROWTH_MCP_HOST=0.0.0.0
EXPOSE 3099

CMD ["npm", "run", "mcp:http"]
