# Model tiler: Python service + tiling engines run as separate processes (unmodified).
#   Obj2Tiles 1.8.0 (AGPL-3.0, OpenDroneMap)     https://github.com/OpenDroneMap/Obj2Tiles
#   mago 3D Tiler 1.16.4 (MPL-2.0, Gaia3D)        https://github.com/Gaia3D/mago-3d-tiler
#   gltfpack 0.22 (MIT, meshoptimizer)            https://github.com/zeux/meshoptimizer  (compresses and simplifies tiles)
FROM gaia3d/mago-3d-tiler:1.16.4 AS mago

FROM python:3.12-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends curl unzip ca-certificates libicu72 \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /opt/obj2tiles /opt/mago /opt/gltfpack \
    && curl -sSLo /tmp/gp.zip https://github.com/zeux/meshoptimizer/releases/download/v0.22/gltfpack-ubuntu.zip \
    && unzip -q /tmp/gp.zip -d /opt/gltfpack && chmod +x /opt/gltfpack/gltfpack && rm /tmp/gp.zip \
    && curl -sSLo /tmp/o2t.zip https://github.com/OpenDroneMap/Obj2Tiles/releases/download/v1.8.0/Obj2Tiles-Linux64.zip \
    && unzip -q /tmp/o2t.zip -d /opt/obj2tiles && chmod +x /opt/obj2tiles/Obj2Tiles && rm /tmp/o2t.zip \
    && curl -sSLo /opt/mago/mago-3d-tiler.jar https://github.com/Gaia3D/mago-3d-tiler/releases/download/v1.16.4/mago-3d-tiler-1.16.4.jar

# mago needs Java 21: take the runtime from mago's own image
COPY --from=mago /opt/java/openjdk /opt/java
ENV PATH=/opt/java/bin:$PATH

ENV PYTHONUNBUFFERED=True APP_HOME=/app OBJ2TILES=/opt/obj2tiles/Obj2Tiles MAGO_JAR=/opt/mago/mago-3d-tiler.jar GLTFPACK=/opt/gltfpack/gltfpack
WORKDIR $APP_HOME
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . ./

# one worker process: jobs queue in memory and run one at a time; threads serve tiles meanwhile
CMD exec gunicorn --bind :$PORT --workers 1 --threads 16 --timeout 0 main:app
