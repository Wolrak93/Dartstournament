"""WebSocket endpoints for real-time match and tournament updates.

Event protocol (all messages are JSON objects with a "type" field):

  Client → Server
  ---------------
  {"type": "ping"}                    — keepalive; server replies with pong

  Server → Client (match channel)
  --------------------------------
  {"type": "match_state",  "data": {match_id, status, round_type,
                                     player1_id, player2_id, player3_id,
                                     player4_id, starting_player_id,
                                     starting_score_p1, starting_score_p2}}
  {"type": "score_update", "data": {match_id, source, player_id, visit_number,
                                     total, is_bust, remaining_after,
                                     leg_finished, legs_p1, legs_p2,
                                     match_finished, winner_id,
                                     special_events}}
                                      — source: "phone" or "laptop"
  {"type": "special_event","data": {match_id, player_id, event_type,
                                     bonus_value, count}}
  {"type": "match_finished","data": {match_id, winner_id}}
  {"type": "referee_update","data": {match_id, referee_id, referee_name,
                                     released_by}}
                                      — released_by: "phone", "laptop" or null
  {"type": "darts_pending","data": {match_id, darts}}
                                      — entered on the phone, not confirmed yet
  {"type": "bull_throw_pending","data": {match_id, best_player_id,
                                         best_opponent_id}}
                                      — selected on the phone, not confirmed yet;
                                        also on connect while the phone may select

  Server → Client (rumble channel)
  --------------------------------
  {"type": "rumble_state",   "data": {rumble_id}}
                                      — on connect and after the start
  {"type": "rumble_visit",   "data": {rumble_id, source, player_id, total, is_bust,
                                      remaining_after, new_target, has_failed,
                                      is_checkout, eliminated_ids, winner_id,
                                      special_events}}
  {"type": "visit_undone",   "data": {rumble_id}}
  {"type": "checkout_update","data": {rumble_id}}
  referee_update and darts_pending as above, with rumble_id instead of match_id

  Server → Client (tournament channel)
  -------------------------------------
  {"type": "standings_update", "data": {"tournament_id": <id>}}
  {"type": "bracket_update",   "data": {"tournament_id": <id>}}
                                      — new KO round or changed leg score
  {"type": "matches_update",   "data": {"tournament_id": <id>}}
                                      — a match was opened on the main screen,
                                        started or reopened
  {"type": "referee_update",   "data": {"tournament_id": <id>, "match_id": <id>}}
  {"type": "match_opened",     "data": {"tournament_id": <id>, "match_id": <id>}}
                                      — bull throw selected or recorded on a phone
  {"type": "rumble_update",    "data": {"tournament_id": <id>, "rumble_id": <id>}}
                                      — opened on the main screen, start,
                                        elimination or undo
  {"type": "rumble_opened",    "data": {"tournament_id": <id>, "rumble_id": <id>}}
                                      — the Rumble was started on a phone
  {"type": "active_tournament_changed", "data": {"tournament_id": <id or null>}}
                                      — sent to the previous tournament: the phones
                                        now show another one
  referee_update with rumble_id instead of match_id for the Rumble
  {"type": "pong"}

  Client → Server (camera channel)
  --------------------------------
  {"type": "entry", "client": <uuid>, "opened": <bool>, "game", "leg", "visit"}
                                      — the client enters this visit; opened: it gets
                                        the darts from now on. false: it reconnected or
                                        goes on with another visit
                                      — game: "match:12", "rumble:3", "quickmatch:<id>";
                                        visit: number of recorded visits of the leg
  {"type": "remove", "dart": <id>}    — the dart was deleted, e.g. a false alarm
  {"type": "board_empty"}             — button "Board ist leer"

  Server → Client (camera channel)
  --------------------------------
  {"type": "camera", "data": {state, game, leg, visit,
                              darts: [{id, field, sure, neighbours}]}}
                                      — on connect and after every change; the newest
                                        one counts, others may be missing
                                      — state: as in GET /camera/status, or "elsewhere"
                                        if another client gets the darts
                                      — game, leg, visit: the entry of the darts; null
                                        without an entry message and for "elsewhere"

  Main screen → Server (/ws/quickmatch/host)
  ------------------------------------------
  {"type": "state", "state": {...}}   — QuickmatchState; on connect and after changes
  {"type": "answer", "id": <int>, "done": <bool>}
                                      — after the state that results from the action;
                                        done false: the action no longer fits
  {"type": "take_over"}               — button "Eingabe übernehmen"

  Server → Main screen
  --------------------
  {"type": "control", "controller": <name or null>, "match", "total_visits",
                      "darts": [{label, value}]}
                                      — after the first state and every change; darts:
                                        entered on the phone for this visit, not
                                        confirmed yet
  {"type": "action", "id", "match", "total_visits", "action", "darts": [{value, band}]}

  Server → Phone (/ws/quickmatch/live)
  ------------------------------------
  {"type": "quickmatch_update"}       — on connect and after every change: load it again
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from contextlib import suppress

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.match import MatchStatus
from app.models.rumble import Rumble
from app.repositories.match_repo import get_match_by_id
from app.repositories.tournament_repo import get_tournament_by_id
from app.schemas.camera import (
    BoardEmptyMessage,
    EntryMessage,
    PingMessage,
    RemoveMessage,
    camera_message,
)
from app.schemas.quickmatch_live import (
    AnswerMessage,
    StateMessage,
    TakeOverMessage,
    host_message,
)
from app.schemas.referee import PendingBullThrow
from app.services.camera import camera
from app.services.quickmatch_live import quickmatch_live
from app.services.referee import pending_bull_throws
from app.websocket import manager

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])


# ---------------------------------------------------------------------------
# WS /ws/match/{match_id}
# ---------------------------------------------------------------------------


@router.websocket("/ws/match/{match_id}")
async def ws_match(
    match_id: int, websocket: WebSocket, db: AsyncSession = Depends(get_db)
) -> None:
    """Subscribe to real-time updates for a single match.

    On successful connection the server immediately pushes a ``match_state``
    message with the current persisted state — this also serves as the
    reconnect snapshot so the client never has to do a separate REST call.

    The connection stays open until the client disconnects.  The REST layer
    (record_visit, start_match, finish_match, record_bull_throw) pushes
    further events via ``manager.broadcast_match``.
    """
    # Validate the match exists and build the initial snapshot.
    match = await get_match_by_id(db, match_id)
    if match is None:
        await websocket.close(code=4004)
        return
    initial_msg: dict = {
        "type": "match_state",
        "data": {
            "match_id": match_id,
            "status": match.status.value,
            "round_type": match.round_type.value,
            "player1_id": match.player1_id,
            "player2_id": match.player2_id,
            "player3_id": match.player3_id,
            "player4_id": match.player4_id,
            "starting_player_id": match.starting_player_id,
            "starting_score_p1": match.starting_score_p1,
            "starting_score_p2": match.starting_score_p2,
        },
    }

    is_bull_throw_on_phone = (
        match.status == MatchStatus.pending and match.referee_id is not None
    )

    # An open page must not occupy a pooled connection: the pool has only 15.
    await db.close()

    await manager.connect_match(match_id, websocket)
    try:
        await websocket.send_json(initial_msg)
        if is_bull_throw_on_phone:
            selection = pending_bull_throws.get(match_id, PendingBullThrow())
            await websocket.send_json(
                {
                    "type": "bull_throw_pending",
                    "data": {"match_id": match_id, **selection.model_dump()},
                }
            )
        while True:
            data = await websocket.receive_json()
            if isinstance(data, dict) and data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Unexpected error in ws_match handler (match_id=%d)", match_id)
    finally:
        manager.disconnect_match(match_id, websocket)


# ---------------------------------------------------------------------------
# WS /ws/rumble/{rumble_id}
# ---------------------------------------------------------------------------


@router.websocket("/ws/rumble/{rumble_id}")
async def ws_rumble(
    rumble_id: int, websocket: WebSocket, db: AsyncSession = Depends(get_db)
) -> None:
    """Subscribe to real-time updates of a Rumble.

    The first message makes the client load the state via REST, also after a
    reconnect.
    """
    if await db.get(Rumble, rumble_id) is None:
        await websocket.close(code=4004)
        return

    # An open page must not occupy a pooled connection: the pool has only 15.
    await db.close()

    await manager.connect_rumble(rumble_id, websocket)
    try:
        await websocket.send_json(
            {"type": "rumble_state", "data": {"rumble_id": rumble_id}}
        )
        while True:
            data = await websocket.receive_json()
            if isinstance(data, dict) and data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception(
            "Unexpected error in ws_rumble handler (rumble_id=%d)", rumble_id
        )
    finally:
        manager.disconnect_rumble(rumble_id, websocket)


# ---------------------------------------------------------------------------
# WS /ws/tournament/{tournament_id}
# ---------------------------------------------------------------------------


@router.websocket("/ws/tournament/{tournament_id}")
async def ws_tournament(
    tournament_id: int, websocket: WebSocket, db: AsyncSession = Depends(get_db)
) -> None:
    """Subscribe to real-time tournament-level updates.

    On successful connection the server pushes a ``standings_update``
    notification so the client knows to fetch fresh standings via REST.

    Subsequent push events (``standings_update``, ``bracket_update``,
    ``matches_update``, ``betting_update``, ``referee_update``, ``match_opened``) are
    triggered by the REST layer after state-changing operations.
    """
    tournament = await get_tournament_by_id(db, tournament_id)
    if tournament is None:
        await websocket.close(code=4004)
        return

    # An open page must not occupy a pooled connection: the pool has only 15.
    await db.close()

    await manager.connect_tournament(tournament_id, websocket)
    try:
        # Send initial notification so the client fetches current standings.
        await websocket.send_json(
            {"type": "standings_update", "data": {"tournament_id": tournament_id}}
        )
        while True:
            data = await websocket.receive_json()
            if isinstance(data, dict) and data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception(
            "Unexpected error in ws_tournament handler (tournament_id=%d)",
            tournament_id,
        )
    finally:
        manager.disconnect_tournament(tournament_id, websocket)


# ---------------------------------------------------------------------------
# WS /ws/camera
# ---------------------------------------------------------------------------


@router.websocket("/ws/camera")
async def ws_camera(websocket: WebSocket) -> None:
    """Darts of the cameras for the device that enters the visits."""
    await websocket.accept()
    client: str | None = None  # known after the first entry message

    async def send_news() -> None:
        # In a task of its own: a slow client misses messages and delays nobody
        try:
            while True:
                await news.wait()
                news.clear()
                data = camera.entry_view(client)
                try:
                    await websocket.send_json({"type": "camera", "data": data})
                except (WebSocketDisconnect, RuntimeError):
                    break  # already closed
        except Exception:
            logger.exception("Unexpected error in the news of ws_camera")
        # Without news, the device would wait for darts for ever: let it connect again
        with suppress(WebSocketDisconnect, RuntimeError):
            await websocket.close(code=1011)

    with camera.connect() as news:
        sender = asyncio.create_task(send_news())
        try:
            while True:
                received = await websocket.receive()
                if received["type"] == "websocket.disconnect":
                    break
                text = received.get("text") or received.get("bytes") or ""
                try:
                    message = camera_message.validate_json(text, strict=True)
                except ValidationError:
                    logger.warning("not a message for the camera: %.200r", text)
                    continue
                match message:
                    case EntryMessage():
                        client = message.client
                        camera.enter(**message.model_dump(exclude={"type"}))
                    case RemoveMessage() if camera.is_owner(client):
                        camera.remove_dart(message.dart)
                    case BoardEmptyMessage() if camera.is_owner(client):
                        camera.report_empty_board()
                    case PingMessage():
                        await websocket.send_json({"type": "pong"})
        except WebSocketDisconnect:
            pass
        except Exception:
            logger.exception("Unexpected error in ws_camera handler")
        finally:
            sender.cancel()


# ---------------------------------------------------------------------------
# WS /ws/quickmatch/host and /ws/quickmatch/live
# ---------------------------------------------------------------------------


async def _send_each(
    websocket: WebSocket, next_message: Callable[[], Awaitable[dict]]
) -> None:
    """Runs in a task of its own, so that a slow client delays nobody."""
    with suppress(WebSocketDisconnect, RuntimeError):  # already closed
        while True:
            await websocket.send_json(await next_message())


@router.websocket("/ws/quickmatch/host")
async def ws_quickmatch_host(websocket: WebSocket) -> None:
    """Connects the main screen on which the quickmatch runs."""
    await websocket.accept()
    with quickmatch_live.connect_host() as host:
        sender = asyncio.create_task(_send_each(websocket, host.messages.get))
        try:
            while True:
                received = await websocket.receive()
                if received["type"] == "websocket.disconnect":
                    break
                text = received.get("text") or received.get("bytes") or ""
                try:
                    message = host_message.validate_json(text, strict=True)
                except ValidationError:
                    logger.warning("not a message of a quickmatch: %.200r", text)
                    continue
                match message:
                    case StateMessage():
                        quickmatch_live.publish(host, message.state)
                    case AnswerMessage():
                        quickmatch_live.answer(host, message.id, message.done)
                    case TakeOverMessage():
                        quickmatch_live.take_over(host)
        except WebSocketDisconnect:
            pass
        except Exception:
            logger.exception("Unexpected error in ws_quickmatch_host handler")
        finally:
            sender.cancel()


@router.websocket("/ws/quickmatch/live")
async def ws_quickmatch_live(websocket: WebSocket) -> None:
    """Tells a phone when to load the quickmatch again."""
    await websocket.accept()
    with quickmatch_live.subscribe() as news:
        news.set()  # also after a reconnect

        async def next_update() -> dict:
            await news.wait()
            news.clear()
            return {"type": "quickmatch_update"}

        sender = asyncio.create_task(_send_each(websocket, next_update))
        try:
            while (await websocket.receive())["type"] != "websocket.disconnect":
                pass
        except WebSocketDisconnect:
            pass
        except Exception:
            logger.exception("Unexpected error in ws_quickmatch_live handler")
        finally:
            sender.cancel()
