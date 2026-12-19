FROM node:22-alpine

WORKDIR /app

# Install production dependencies only
COPY package.json ./
RUN npm install --omit=dev

# Copy application source
COPY server ./server
COPY client ./client
COPY shared ./shared

# Ensure writable runtime directories for SQLite database and uploaded avatars/skins (UID 1000 = node)
RUN mkdir -p /app/data /app/client/uploads/avatars /app/client/uploads/skins /app/client/uploads/store \
  && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV PORT=7860

EXPOSE 7860

CMD ["node", "server/server.js"]
