from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

# Import all models so that Base.metadata knows about every table
# before create_all() is called inside init_db().
import app.models  # noqa: F401
from app.database import init_db
from app.exceptions import AppError
from app.routers import (
    admin,
    betting,
    camera,
    matches,
    mobile,
    players,
    quickmatch,
    quickmatch_live,
    referee,
    rumble,
    throw_profiles,
    tournaments,
    ws,
)
from app.services import media
from app.services.camera import camera as camera_service


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    await camera_service.start()
    yield
    await camera_service.stop()


app = FastAPI(title="Backsberger Open", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Created if missing: uploaded files must be served without a restart.
for path, directory in (
    ("/static", media.PICS_DIR),
    ("/sounds", media.SOUND_DIR),
    ("/music", media.MUSIC_DIR),
):
    directory.mkdir(parents=True, exist_ok=True)
    app.mount(path, StaticFiles(directory=directory), name=path.strip("/"))


# ---------------------------------------------------------------------------
# Exception handlers
# ---------------------------------------------------------------------------


@app.exception_handler(AppError)
async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "code": exc.code},
    )


# ---------------------------------------------------------------------------
# Routers
# ---------------------------------------------------------------------------

app.include_router(admin.router)
app.include_router(players.router)
app.include_router(tournaments.router)
app.include_router(matches.router)
app.include_router(ws.router)
app.include_router(mobile.router)
app.include_router(betting.router)
app.include_router(throw_profiles.router)
app.include_router(referee.router)
app.include_router(rumble.router)
app.include_router(quickmatch.router)
app.include_router(quickmatch_live.router)
app.include_router(camera.router)


# ---------------------------------------------------------------------------
# Health check
# ---------------------------------------------------------------------------


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}
