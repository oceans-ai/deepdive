FROM python:3.11-slim

ENV PYTHONUNBUFFERED=True APP_HOME=/app
WORKDIR $APP_HOME
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . ./

# One worker: a large drawing takes a few GB while it is read
CMD exec gunicorn --bind :$PORT --workers 1 --threads 4 --timeout 600 main:app
