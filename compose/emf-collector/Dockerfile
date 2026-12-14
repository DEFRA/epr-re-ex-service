FROM node:lts-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e

WORKDIR /app
COPY package.json package-lock.json .
RUN npm ci --omit=dev --ignore-scripts
COPY index.js .

USER node
CMD ["node", "index.js"]
