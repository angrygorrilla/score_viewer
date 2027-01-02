# The hosted app: the built site and the group server, in one small container. deploy/deploy.py builds and deploys it.
#   docker build -t score-viewer .
FROM node:22-slim AS app
WORKDIR /app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/ ./
RUN npm run build

FROM python:3.14-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /srv
COPY server/requirements.txt server/requirements-hosted.txt ./
RUN pip install -r requirements-hosted.txt
COPY server/score_server/ score_server/
COPY --from=app /app/dist/ site/
RUN useradd --system --no-create-home reader
USER reader
ENV READER_APP=/srv/site PORT=8080
EXPOSE 8080
CMD ["python", "-m", "score_server.hosted"]
