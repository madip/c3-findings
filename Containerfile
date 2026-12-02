# Runtime has no dependencies: node:sqlite is built in.
FROM docker.io/library/node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY package.json ./
COPY src ./src
COPY public ./public
COPY data ./data
USER node
EXPOSE 8080
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
