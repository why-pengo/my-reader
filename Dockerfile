# The API image. Dev runs it with the source bind-mounted and --reload; the prod build
# (Angular bundle included) comes with the packaging issue.
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/data
WORKDIR /app

COPY pyproject.toml uv.lock ./
COPY src ./src
# Exactly what uv.lock lists, into the system Python. uv is mounted for this step only.
# It compiles the bytecode here: PYTHONDONTWRITEBYTECODE means a start never saves it.
# Keep its version the same as the Makefile's UV_VERSION.
RUN --mount=from=ghcr.io/astral-sh/uv:0.14.0,source=/uv,target=/usr/local/bin/uv \
    UV_PROJECT_ENVIRONMENT=/usr/local UV_PYTHON_DOWNLOADS=never UV_COMPILE_BYTECODE=1 \
    uv sync --locked --no-cache --inexact

EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health')"
CMD ["uvicorn", "my_reader.main:app", "--host", "0.0.0.0", "--port", "8000"]
