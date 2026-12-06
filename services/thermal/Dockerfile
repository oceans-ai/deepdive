FROM python:3.12-slim-bookworm

# exiftool reads FLIR raw data (thermal.py); curl fetches the SDK here and in tests/verify_dji.py; libgomp1 for libdirp.
RUN apt-get update && apt-get install -y --no-install-recommends exiftool curl libgomp1 \
    && rm -rf /var/lib/apt/lists/*
ENV PYTHONUNBUFFERED=1

# DJI Thermal SDK (reads DJI R-JPEG temperatures): downloaded from DJI and checked, only the Linux x64 libraries,
# DJI's reference tool (dji_irp, for checking our readings) and the licence kept. Its libv_* libraries are used only
# with libdirp, as the licence requires. Newer release: change the three values (sha256sum of the zip).
ARG DJI_TSDK_VERSION=v1.9
ARG DJI_TSDK_URL=https://terra-1-g.djicdn.com/2640963bcd8e45c0a4f0cb9829739d6b/TSDK/v1.9/dji_thermal_sdk_v1.9_20260526.zip
ARG DJI_TSDK_SHA256=9345dc8d403ecc413c212e545d690b8bc843b3189157f3687bddd1c38e1d76eb
RUN curl -sSfL -o /tmp/tsdk.zip "$DJI_TSDK_URL" \
    && echo "$DJI_TSDK_SHA256  /tmp/tsdk.zip" | sha256sum -c - \
    && python -m zipfile -e /tmp/tsdk.zip /tmp/tsdk \
    && mkdir -p /opt/dji-tsdk \
    && cp -r /tmp/tsdk/*/tsdk-core/lib/linux/release_x64 /opt/dji-tsdk/lib \
    && cp -r /tmp/tsdk/*/utility/bin/linux/release_x64 /opt/dji-tsdk/bin \
    && cp /tmp/tsdk/*/License.txt /tmp/tsdk/*/History.txt /opt/dji-tsdk/ \
    && chmod +x /opt/dji-tsdk/bin/dji_irp* \
    && rm -rf /tmp/tsdk /tmp/tsdk.zip
ENV DJI_TSDK_DIR=/opt/dji-tsdk/lib DJI_TSDK_VERSION=$DJI_TSDK_VERSION LD_LIBRARY_PATH=/opt/dji-tsdk/lib

WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . ./

CMD exec gunicorn --bind :$PORT --workers 10  --timeout 0 main:app


