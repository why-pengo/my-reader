"""The FastAPI app. Every route is under /api; the Angular app owns everything else."""

from fastapi import FastAPI
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import Scope

from my_reader.config import web_dist
from my_reader.content import router as content_router
from my_reader.documents import router as documents_router
from my_reader.speech import router as speech_router


class SPAStaticFiles(StaticFiles):
    """The built Angular app: unknown non-API paths get index.html for the router."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as error:
            if error.status_code != 404 or path == "api" or path.startswith("api/"):
                raise
            return await super().get_response("index.html", scope)


def create_app() -> FastAPI:
    # Every generated route moves under /api too, so the web proxy reaches it: Swagger UI
    # and its OAuth2 redirect, and the OpenAPI schema. ReDoc is off.
    app = FastAPI(
        title="my-reader",
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        swagger_ui_oauth2_redirect_url="/api/docs/oauth2-redirect",
        redoc_url=None,
    )

    app.include_router(documents_router)
    app.include_router(content_router)
    app.include_router(speech_router)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    dist = web_dist()
    if dist is not None and dist.is_dir():
        app.mount("/", SPAStaticFiles(directory=dist, html=True), name="web")

    return app


app = create_app()
