FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY *.mjs ./
ENV PORT=3001
EXPOSE 3001
CMD ["node", "server.mjs"]
