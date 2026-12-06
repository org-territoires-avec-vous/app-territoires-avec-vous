# Image unique de la plateforme (décisions 0004 et 0032) : la même image sert
# la recette, la production et tout autre hébergeur ; seules les variables
# d’environnement changent (.env.example).
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
USER node
EXPOSE 3000
CMD ["node", "scripts/demarrer.js"]
