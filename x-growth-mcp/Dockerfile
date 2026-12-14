FROM node:22-alpine

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install --no-save tsx

COPY tsconfig.json ./
COPY src ./src

ENV PORT=3099
ENV X_GROWTH_MCP_HOST=0.0.0.0
EXPOSE 3099

CMD ["npm", "run", "mcp:http"]
