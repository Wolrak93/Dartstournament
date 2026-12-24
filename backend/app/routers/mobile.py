from __future__ import annotations

from collections import Counter, defaultdict

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import create_mobile_token, verify_mobile_token
from app.database import get_db
from app.exceptions import conflict
from app.models.match import Match, MatchStatus, RoundType, Visit
from app.models.player import Player
from app.models.special_event import EventType, SpecialEvent
from app.models.tournament import Tournament, TournamentPlayer
from app.repositories.player_repo import list_all_players
from app.repositories.rumble_repo import load_tournament_rumble
from app.repositories.tournament_player_repo import list_tournament_players
from app.routers.rumble_state import build_rumble_state
from app.routers.tournaments import get_standings
from app.schemas.mobile import (
    MobileBracketMatch,
    MobileBracketResponse,
    MobileBracketRound,
    MobileCompletedMatch,
    MobileLiveMatch,
    MobileLoginRequest,
    MobileLoginResponse,
    MobileMatchesResponse,
    MobileNebenrundeMatch,
    MobilePlayerStats,
    MobileProfileResponse,
    MobileRegisterRequest,
    MobileRumble,
    MobileStandingEntry,
    MobileStandingsResponse,
    MobileStatsResponse,
    MobileUpcomingMatch,
)
from app.services.betting import side_of
from app.services.ko import TOTAL_KO_SPOTS
from app.services.match import get_leg_score
from app.services.referee import claim_error

router = APIRouter(prefix="/mobile", tags=["mobile"])
_bearer = HTTPBearer()
_optional_bearer = HTTPBearer(auto_error=False)


async def get_active_tournament(db: AsyncSession) -> Tournament | None:
    # Always the newest one: phones keep showing a tournament after its final, and
    # older tournaments that were never finished must not take its place.
    result = await db.execute(
        select(Tournament).order_by(Tournament.id.desc()).limit(1)
    )
    return result.scalars().first()


async def get_current_player(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer),
    db: AsyncSession = Depends(get_db),
) -> Player:
    payload = verify_mobile_token(credentials.credentials)
    if payload is None:
        raise HTTPException(status_code=401, detail="Invalid token")
    try:
        player_id = int(payload["sub"])
    except (KeyError, ValueError, TypeError):
        raise HTTPException(status_code=401, detail="Invalid token")
    player = await db.get(Player, player_id)
    if player is None:
        raise HTTPException(status_code=401, detail="Player not found")
    return player


async def get_optional_player(
    credentials: HTTPAuthorizationCredentials | None = Depends(_optional_bearer),
    db: AsyncSession = Depends(get_db),
) -> Player | None:
    """Owner of the login token, or None for the laptop, which has no login."""
    if credentials is None:
        return None
    return await get_current_player(credentials, db)


@router.post("/auth/login", response_model=MobileLoginResponse)
async def mobile_login(body: MobileLoginRequest, db: AsyncSession = Depends(get_db)):
    player = await db.get(Player, body.player_id)
    # 4-digit tournament PIN, plaintext acceptable for this use case
    if player is None or player.pin != body.pin:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    token = create_mobile_token(player_id=player.id, name=player.name)
    return MobileLoginResponse(token=token, player_id=player.id, name=player.name)


@router.post("/auth/register", response_model=MobileLoginResponse, status_code=201)
async def mobile_register(
    body: MobileRegisterRequest, db: AsyncSession = Depends(get_db)
):
    """Create a spectator account and log in directly."""
    # Compared in Python: SQLite ignores the case of ASCII letters only.
    taken = {p.name.strip().casefold() for p in await list_all_players(db)}
    if body.name.casefold() in taken:
        raise conflict("Dieser Name ist schon vergeben.", "name_taken")
    player = Player(name=body.name, pin=body.pin, is_spectator=True)
    db.add(player)
    await db.commit()
    token = create_mobile_token(player_id=player.id, name=player.name)
    return MobileLoginResponse(token=token, player_id=player.id, name=player.name)


@router.get("/matches", response_model=MobileMatchesResponse)
async def mobile_matches(
    player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
):
    tournament = await get_active_tournament(db)
    if tournament is None:
        return MobileMatchesResponse(
            tournament_id=None, live=[], upcoming=[], completed=[]
        )

    players_result = await db.execute(select(Player))
    player_map: dict[int, str] = {p.id: p.name for p in players_result.scalars().all()}

    matches_result = await db.execute(
        select(Match)
        .where(Match.tournament_id == tournament.id)
        .order_by(Match.id)
    )
    matches = matches_result.scalars().all()

    participants = await list_tournament_players(db, tournament.id)
    participant_ids = {entry.player_id for entry in participants}
    rumble = await load_tournament_rumble(db, tournament.id)
    # Never the match itself: whoever has its role already may keep it anyway.
    has_other_game = any(
        referee_id == player.id and status != MatchStatus.finished
        for referee_id, status in [
            *((m.referee_id, m.status) for m in matches),
            *([(rumble.rumble.referee_id, rumble.status)] if rumble else []),
        ]
    )

    def can_referee(
        referee_id: int | None, status: MatchStatus, *, is_own_game: bool
    ) -> bool:
        error = claim_error(
            player,
            is_finished=status == MatchStatus.finished,
            is_own_game=is_own_game,
            referee_id=referee_id,
            participant_ids=participant_ids,
            referee_name=player_map.get(referee_id),
            has_other_game=has_other_game,
        )
        return error is None and referee_id != player.id

    def referee_fields(match: Match) -> dict:
        is_own = side_of(match, player.id) is not None
        return {
            "referee_id": match.referee_id,
            "referee_name": player_map.get(match.referee_id),
            "can_referee": can_referee(
                match.referee_id, match.status, is_own_game=is_own
            ),
        }

    live, upcoming, completed = [], [], []
    for m in matches:
        p1 = player_map.get(m.player1_id, "?")
        p2 = player_map.get(m.player2_id, "?")
        p3 = player_map.get(m.player3_id, "?") if m.player3_id is not None else None
        p4 = player_map.get(m.player4_id, "?") if m.player4_id is not None else None
        if m.status == MatchStatus.in_progress:
            live.append(MobileLiveMatch(
                match_id=m.id,
                round_type=m.round_type,
                player1_id=m.player1_id,
                player1_name=p1,
                player2_id=m.player2_id,
                player2_name=p2,
                player3_id=m.player3_id,
                player3_name=p3,
                player4_id=m.player4_id,
                player4_name=p4,
                **referee_fields(m),
            ))
        elif m.status in (MatchStatus.pending, MatchStatus.bull_throw):
            upcoming.append(MobileUpcomingMatch(
                match_id=m.id,
                round_type=m.round_type,
                player1_name=p1,
                player2_name=p2,
                player3_name=p3,
                player4_name=p4,
                **referee_fields(m),
            ))
        elif m.status == MatchStatus.finished and m.winner_id is not None:
            team1_won = m.winner_id in (m.player1_id, m.player3_id)
            winners = (p1, p3) if team1_won else (p2, p4)
            completed.append(MobileCompletedMatch(
                match_id=m.id,
                round_type=m.round_type,
                player1_name=p1,
                player2_name=p2,
                player3_name=p3,
                player4_name=p4,
                winner_name=" & ".join(name for name in winners if name is not None),
            ))

    mobile_rumble = None
    if rumble is not None:
        mobile_rumble = MobileRumble(
            state=await build_rumble_state(db, rumble),
            can_referee=can_referee(
                rumble.rumble.referee_id,
                rumble.status,
                is_own_game=player.id in rumble.player_ids,
            ),
        )

    return MobileMatchesResponse(
        tournament_id=tournament.id,
        live=live,
        upcoming=upcoming,
        completed=completed,
        rumble=mobile_rumble,
    )


@router.get("/standings", response_model=MobileStandingsResponse)
async def mobile_standings(
    _player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
):
    tournament = await get_active_tournament(db)
    if tournament is None:
        return MobileStandingsResponse(tournament_id=None, phase="none", entries=[])

    players_result = await db.execute(select(Player))
    player_map: dict[int, str] = {p.id: p.name for p in players_result.scalars().all()}

    # Same calculation as the main screen, so both always show the same table.
    entries = [
        MobileStandingEntry(
            rank=entry.rank,
            player_id=entry.player_id,
            name=player_map.get(entry.player_id, "?"),
            wins=entry.wins,
            losses=entry.games_played - entry.wins,
            avg_score=entry.avg_score,
            reg_points=entry.reg_points,
            total_points=entry.total_points,
            bonus_points=entry.bonus_points,
            ko_qualified=entry.rank <= TOTAL_KO_SPOTS,
        )
        for entry in await get_standings(tournament.id, db)
    ]

    return MobileStandingsResponse(
        tournament_id=tournament.id,
        phase=tournament.status,
        entries=entries,
    )


async def _list_ko_matches(db: AsyncSession, tournament: Tournament) -> list[Match]:
    result = await db.execute(
        select(Match)
        .where(Match.tournament_id == tournament.id, Match.round_type == RoundType.ko)
        .order_by(Match.id)
    )
    return list(result.scalars().all())


def _ko_stages(ko_matches: list[Match]) -> list[tuple[str, list[Match], int]]:
    """Label, matches and number of slots of every KO stage, in playing order.

    Same mapping as GET /tournaments/{id}/ko/bracket:
    round 1 = QF, round 2 = SF, round 3 = final. In older tournaments, round 3 starts
    with a third-place match.
    """
    round3 = [m for m in ko_matches if m.round_number == 3]
    third_place = [("Spiel um Platz 3", round3[:1], 1)] if len(round3) == 2 else []
    return [
        ("Viertelfinale", [m for m in ko_matches if m.round_number == 1], 4),
        ("Halbfinale", [m for m in ko_matches if m.round_number == 2], 2),
        *third_place,
        ("Finale", round3[-1:], 1),
    ]


# Standing after a finished KO match: (as the winner, as the loser)
_KO_RESULTS = {
    "Viertelfinale": ("Im Halbfinale", "Im Viertelfinale verloren"),
    "Halbfinale": ("Im Finale", "Im Halbfinale verloren"),
    "Spiel um Platz 3": ("Platz 3", "Platz 4"),
    "Finale": ("Turniersieg", "Platz 2"),
}


def _ko_standing(ko_matches: list[Match], player_id: int) -> str | None:
    """How far a participant has come; None until the KO phase has started."""
    if not ko_matches:
        return None
    standing = "In der Nebenrunde"  # not qualified for the quarter-finals
    for label, matches, _slots in _ko_stages(ko_matches):
        for m in matches:
            if player_id not in (m.player1_id, m.player2_id):
                continue
            if m.status == MatchStatus.finished:
                won, lost = _KO_RESULTS[label]
                standing = won if m.winner_id == player_id else lost
            else:
                standing = f"Im {label}"
    return standing


@router.get("/bracket", response_model=MobileBracketResponse)
async def mobile_bracket(
    _player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
):
    tournament = await get_active_tournament(db)
    if tournament is None:
        return MobileBracketResponse(tournament_id=None, ko_rounds=[], nebenrunde=[])

    players_result = await db.execute(select(Player))
    player_map: dict[int, str] = {p.id: p.name for p in players_result.scalars().all()}

    ko_matches = await _list_ko_matches(db, tournament)
    ko_rounds = []
    for label, stage_matches, slots in _ko_stages(ko_matches) if ko_matches else []:
        matches = []
        for m in stage_matches:
            legs_p1, legs_p2 = await get_leg_score(db, m)
            matches.append(
                MobileBracketMatch(
                    match_id=m.id,
                    player1_name=player_map.get(m.player1_id),
                    player2_name=player_map.get(m.player2_id),
                    winner_name=player_map.get(m.winner_id) if m.winner_id else None,
                    is_completed=(m.status == MatchStatus.finished),
                    legs_p1=legs_p1,
                    legs_p2=legs_p2,
                )
            )
        open_slot = MobileBracketMatch(
            match_id=None,
            player1_name=None,
            player2_name=None,
            winner_name=None,
            is_completed=False,
        )
        matches += [open_slot] * (slots - len(matches))
        ko_rounds.append(MobileBracketRound(label=label, matches=matches))

    lightning_result = await db.execute(
        select(Match)
        .where(
            Match.tournament_id == tournament.id,
            Match.round_type == RoundType.lightning,
        )
        .order_by(Match.round_number, Match.id)
    )
    lightning_matches = lightning_result.scalars().all()

    nebenrunde = [
        MobileNebenrundeMatch(
            match_id=m.id,
            round_number=m.round_number,
            player1_name=player_map.get(m.player1_id, "?"),
            player2_name=player_map.get(m.player2_id, "?"),
            winner_name=player_map.get(m.winner_id) if m.winner_id else None,
            is_completed=(m.status == MatchStatus.finished),
        )
        for m in lightning_matches
    ]

    rumble = await load_tournament_rumble(db, tournament.id)
    return MobileBracketResponse(
        tournament_id=tournament.id,
        ko_rounds=ko_rounds,
        nebenrunde=nebenrunde,
        rumble=await build_rumble_state(db, rumble) if rumble is not None else None,
    )


async def _player_stats(
    db: AsyncSession, tournament: Tournament
) -> list[MobilePlayerStats]:
    """Statistics of all participants over the whole tournament, best average first.

    The average uses the same rule as the standings: visits without busts, finished
    matches only.
    """
    tp_result = await db.execute(
        select(TournamentPlayer, Player)
        .join(Player, TournamentPlayer.player_id == Player.id)
        .where(TournamentPlayer.tournament_id == tournament.id)
    )

    matches_result = await db.execute(
        select(Match).where(
            Match.tournament_id == tournament.id,
            Match.status == MatchStatus.finished,
        )
    )
    wins: dict[int, int] = defaultdict(int)
    games: dict[int, int] = defaultdict(int)
    for m in matches_result.scalars().all():
        team1 = [pid for pid in (m.player1_id, m.player3_id) if pid is not None]
        team2 = [pid for pid in (m.player2_id, m.player4_id) if pid is not None]
        for pid in team1 + team2:
            games[pid] += 1
        # In doubles, winner_id holds only one player of the winning team.
        for pid in team1 if m.winner_id in team1 else team2:
            wins[pid] += 1

    avg_result = await db.execute(
        select(Visit.player_id, func.avg(Visit.total))
        .join(Match, Visit.match_id == Match.id)
        .where(
            Match.tournament_id == tournament.id,
            Match.status == MatchStatus.finished,
            Visit.is_bust.is_(False),
        )
        .group_by(Visit.player_id)
    )
    averages: dict[int, float] = {pid: avg for pid, avg in avg_result.all()}

    events_result = await db.execute(
        select(
            SpecialEvent.player_id,
            SpecialEvent.event_type,
            func.sum(SpecialEvent.count),
        )
        .join(Visit, SpecialEvent.visit_id == Visit.id)
        .join(Match, Visit.match_id == Match.id)
        .where(Match.tournament_id == tournament.id)
        .group_by(SpecialEvent.player_id, SpecialEvent.event_type)
    )
    events: dict[int, Counter[str]] = defaultdict(Counter)
    for pid, event_type, count in events_result.all():
        events[pid][event_type.value] = count
    # The Rumble counts for the special events only: the setup mode would distort
    # averages, wins and losses.
    rumble = await load_tournament_rumble(db, tournament.id)
    if rumble is not None:
        for pid, counts in rumble.event_counts().items():
            events[pid].update(counts)

    stats = [
        MobilePlayerStats(
            player_id=player.id,
            name=player.name,
            avg_score=averages.get(player.id, 0.0),
            wins=wins[player.id],
            losses=games[player.id] - wins[player.id],
            bonus_points=tp.bonus_points,
            event_counts=events[player.id],
        )
        for tp, player in tp_result.all()
    ]
    return sorted(stats, key=lambda s: (-s.avg_score, s.name))


@router.get("/stats", response_model=MobileStatsResponse)
async def mobile_stats(
    _player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
):
    tournament = await get_active_tournament(db)
    if tournament is None:
        return MobileStatsResponse(tournament_id=None, players=[], totals={})

    players = await _player_stats(db, tournament)
    totals: Counter[str] = Counter()
    for player in players:
        totals.update(player.event_counts)
    return MobileStatsResponse(
        tournament_id=tournament.id, players=players, totals=dict(totals)
    )


@router.get("/me", response_model=MobileProfileResponse)
async def mobile_me(
    current_player: Player = Depends(get_current_player),
    db: AsyncSession = Depends(get_db),
):
    photo_path = current_player.photo_path
    profile = MobileProfileResponse(
        tournament_id=None,
        player_id=current_player.id,
        name=current_player.name,
        is_spectator=current_player.is_spectator,
        photo_url=f"/static/{photo_path}" if photo_path else None,
        rank=None,
        ko_standing=None,
        total_points=0.0,
        bonus_points=0,
        wins=0,
        losses=0,
        avg_score=0.0,
        count_180=0,
    )
    tournament = await get_active_tournament(db)
    if tournament is None:
        return profile
    profile.tournament_id = tournament.id
    rumble = await load_tournament_rumble(db, tournament.id)
    profile.is_rumble_winner = (
        rumble is not None and rumble.state.winner_id == current_player.id
    )

    # Same calculation as the main screen, so both always show the same rank.
    for entry in await get_standings(tournament.id, db):
        if entry.player_id == current_player.id:
            profile.rank = entry.rank
            profile.ko_standing = _ko_standing(
                await _list_ko_matches(db, tournament), current_player.id
            )
            profile.total_points = entry.total_points
            profile.bonus_points = entry.bonus_points

    for stats in await _player_stats(db, tournament):
        if stats.player_id == current_player.id:
            profile.wins = stats.wins
            profile.losses = stats.losses
            profile.avg_score = stats.avg_score
            profile.count_180 = stats.event_counts.get(EventType.GEWORFEN_180.value, 0)
    return profile
