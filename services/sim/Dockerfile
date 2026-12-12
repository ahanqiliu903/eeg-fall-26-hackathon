# Build with the repository root as context.
FROM ghcr.io/astral-sh/uv:0.12.23 AS uv
FROM python:3.12-slim-bookworm
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /srv/interstate
ENV UV_PYTHON_DOWNLOADS=never PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    PATH="/srv/interstate/.venv/bin:${PATH}" PYTHONPATH="/srv/interstate/services/sim:/srv/interstate"
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 libgomp1 libgl1 libglu1-mesa libx11-6 libxrender1 libxft2 libxcursor1 tzdata \
    && rm -rf /var/lib/apt/lists/*
COPY pyproject.toml uv.lock ./
RUN uv sync --no-cache --locked --no-dev --no-install-project && sumo --version && netconvert --version
COPY services/sim/app/*.py ./services/sim/app/
COPY data/roads/turnpike14.net.xml data/roads/road_scene.json ./data/roads/
USER 65532:65532
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log", "--log-level", "warning", "--ws-max-size", "8192"]
