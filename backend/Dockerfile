FROM ocaml/opam:debian-13-ocaml-5.5@sha256:cdabaccf75f1ebf74d1b5e3f3881140693d834b6f22518dace18fbf1e0307f41 AS build
USER root
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config libgmp-dev libev-dev ca-certificates curl && rm -rf /var/lib/apt/lists/*
USER opam
WORKDIR /home/opam/app
COPY --chown=opam:opam prad_polski.opam prad_polski.opam.locked dune-project ./
RUN opam install . --deps-only --locked --yes
COPY --chown=opam:opam . .
RUN opam exec -- dune build bin/main.exe bin/archive_tool.exe
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libgmp10 libev4t64 && rm -rf /var/lib/apt/lists/* && useradd --system --uid 10001 app
WORKDIR /app
COPY --from=build /home/opam/app/_build/default/bin/main.exe /app/server
COPY --from=build /home/opam/app/_build/default/bin/archive_tool.exe /app/archive-tool
RUN mkdir /data && chown app /data
USER app
ENV HOST=0.0.0.0 PORT=8080 DATA_DIR=/data TZ=Europe/Warsaw
EXPOSE 8080
CMD ["/app/server"]
