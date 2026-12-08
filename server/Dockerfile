FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY index.js iptv.js ./
ENV PORT=3001
EXPOSE 3001
USER node
CMD ["node", "index.js"]
