# Photogrammetry: a small Python service around the engines, which run unmodified as separate processes.
#   OpenDroneMap 3.6.2 (AGPL-3.0)   https://github.com/OpenDroneMap/ODM   its own image, its own installation in /code
# The service's packages are kept apart (/svc/lib, on the service's PYTHONPATH only) so ODM's own Python stays as
# shipped. ODM's source is in /code (and at the link above), as its licence asks of anyone we ship it to.
# ODM_IMAGE: opendronemap/odm:3.6.2, or its GPU build opendronemap/odm:3.6.2-gpu (dev/docker-compose.gpu.yml)
ARG ODM_IMAGE=opendronemap/odm:3.6.2
FROM ${ODM_IMAGE}

ENV PYTHONUNBUFFERED=True APP_HOME=/svc/app ODM_CODE=/code
WORKDIR $APP_HOME
COPY requirements.txt ./
RUN pip3 install --no-cache-dir --target /svc/lib -r requirements.txt
COPY *.py ./
COPY cameras ./cameras
COPY turbine ./turbine

# one job at a time (an in-memory queue, one worker thread); a few threads answer status and cancel calls meanwhile
ENTRYPOINT []
CMD ["sh", "-c", "PYTHONPATH=/svc/lib exec python3 -m gunicorn --bind :$PORT --workers 1 --threads 4 --timeout 0 main:app"]
