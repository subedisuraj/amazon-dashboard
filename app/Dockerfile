FROM node:22-alpine
WORKDIR /app
# Only Chat needs packages (the Claude Agent SDK, with its own program inside).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY *.js ./
ENV NODE_ENV=production DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8500
CMD ["node", "server.js"]
