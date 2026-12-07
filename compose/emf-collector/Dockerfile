FROM node:lts-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb

WORKDIR /app
COPY package.json package-lock.json .
RUN npm ci --omit=dev --ignore-scripts
COPY index.js .

USER node
CMD ["node", "index.js"]
