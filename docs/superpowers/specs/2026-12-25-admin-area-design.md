# Admin Area: Admin PIN, Dark Start Page, Player Management — Design

## Intent

Joachim prepares a tournament on the start page. It is white while the rest of the main
screen is dark, player data can only be changed in files and scripts, and everybody in
the Wi-Fi can open it. After this change the start page is dark, protected by a PIN, and
all player data can be edited there by hand.

## Goals

**Admin PIN**
- Protects the start page, "Neues Turnier" and "Spieler verwalten", also when the
  address is typed in directly.
- The backend checks it too: create, clone, start and delete a tournament; create and
  edit players; upload media.
- Set on the first visit (4 to 8 digits). Changed on the start page with the old PIN.
  Reset with a script on the PC.
- The browser stays unlocked for 24 hours, also after a reload. "Sperren" ends it.
- 5 wrong entries lock the entry for one minute.

**Dark design**
- Start page and "Neues Turnier" use the colours of the tournament screens (`#0f0f1a`),
  regardless of the Windows setting.

**Player management** (`/players`, button on the start page)
- List with photo, name, nickname and titles; form for a new or an existing player.
- Fields: name, nickname, titles (−/+), fun fact, best performance, photo, walk-on music
  (with a preview), PIN for the phone. Only the name is required; names are unique.
- The PIN is never shown, only whether one is set.
- Uploads get a new file name, so the old files stay and no browser shows an old photo.

## Non-goals

Deleting players, managing spectators, the throw profile (set on the phone), protecting
the screens of a running tournament.

## Anti-goals

- Titles are never counted automatically.
- Handicaps of matches that already exist never change.
- Phones must keep working without the admin PIN.

## Constraints

- Nickname, fun fact and best performance were in a JSON file in the frontend, with the
  name as the key. They move to the `players` table. The migration fills them once from
  the file, when it adds the columns; later edits are never overwritten.
- The signing key of the phone login has a public default value. Admin tokens are signed
  with a random key from the database instead. A new PIN creates a new key, which locks
  all other browsers.

## Approaches

1. **Database and a page in the app (chosen).** Everything about a player is in one place
   and survives renaming.
2. Keep the texts in the file: less work, but renaming loses them and new players have none.

For the PIN:
1. **Start page area only (chosen by Joachim).**
2. The whole main screen: every score entry would have to tell the PC from a phone.

## Left to the builder

Limits: photo 10 MB (JPEG, PNG, WebP), music 30 MB (MP3, M4A, WAV); nickname 50, fun fact
and best performance 200 characters. The file type is read from the content.
