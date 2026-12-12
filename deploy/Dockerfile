FROM golang:1.22 AS build
WORKDIR /src
COPY go.mod ./
COPY . .
RUN CGO_ENABLED=0 go build -o /out/archon-api ./cmd/archon-api

FROM gcr.io/distroless/static-debian12
ARG VCS_REF=unknown
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="Archon AI API" \
      org.opencontainers.image.source="https://github.com/hacrex/Archon-AI" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${BUILD_DATE}"
COPY --from=build /out/archon-api /archon-api
COPY --from=build /src/migrations /migrations
EXPOSE 8080
ENTRYPOINT ["/archon-api"]
