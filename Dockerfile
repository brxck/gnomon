FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile --production
COPY src ./src
RUN mkdir /data && chown bun:bun /data
USER bun
WORKDIR /data
ENV GNOMON_HOST=0.0.0.0 PORT=8080
EXPOSE 8080
VOLUME /data
ENTRYPOINT ["bun", "/app/src/service/main.ts"]
CMD ["/config/config.json"]
