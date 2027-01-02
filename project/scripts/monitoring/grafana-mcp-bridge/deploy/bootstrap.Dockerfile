FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
COPY --chown=node:node bootstrap.mjs ./
USER node
ENV PORT=8080
EXPOSE 8080
CMD ["node", "bootstrap.mjs"]
