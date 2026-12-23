"""Consistency of the known players across the seed data and the PIN script."""

from scripts.set_pins import PINS
from seed import PLAYERS


def test_player_names_are_unique_and_match_the_pin_script():
    names = [player["name"] for player in PLAYERS]
    assert len(names) == len(set(names))
    assert set(names) == set(PINS)


def test_both_players_named_jens_have_their_own_media():
    media = {
        player["name"]: (player["photo_path"], player["music_path"])
        for player in PLAYERS
    }
    assert "Jens" not in media
    assert media["Jens W"] == ("Jens.png", "Jens.mp3")
    assert media["Jens T"] == ("¥$.png", "¥$.mp3")
