"""The FastAPI app. Every route is under /api; the Angular app owns everything else."""

from fastapi import FastAPI

from my_reader.content import router as content_router
from my_reader.documents import router as documents_router

# Every generated route moves under /api too, so the web proxy reaches it: Swagger UI and its
# OAuth2 redirect, and the OpenAPI schema. ReDoc is off.
app = FastAPI(
    title="my-reader",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    swagger_ui_oauth2_redirect_url="/api/docs/oauth2-redirect",
    redoc_url=None,
)


app.include_router(documents_router)
app.include_router(content_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
