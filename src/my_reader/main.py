"""The FastAPI app. Every route is under /api; the Angular app owns everything else."""

from fastapi import FastAPI

app = FastAPI(title="my-reader", docs_url="/api/docs", openapi_url="/api/openapi.json")


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
