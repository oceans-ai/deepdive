# deepdive Edge (docs/EDGE.md): one small container on the site or in the plant's DMZ. Outbound connections only.
FROM node:22-slim
WORKDIR /edge
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
# its state (enrolment, buffer) in /data: keep it on a volume so a restart loses nothing
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
ENV DATA_DIR=/data
CMD ["node", "src/main.js"]
