FROM node:22-alpine
WORKDIR /app
COPY *.js ./
ENV NODE_ENV=production DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8500
CMD ["node", "server.js"]
