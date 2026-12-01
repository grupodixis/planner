FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# pg_dump para las copias de seguridad (misma versión que la base de datos: 16) y tar para los archivos
RUN apk add --no-cache postgresql16-client tar

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public

# carpeta de audios y vídeos (el volumen «archivos» se monta aquí)
RUN mkdir -p /data/archivos && chown node:node /data/archivos

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["node", "src/server.js"]
