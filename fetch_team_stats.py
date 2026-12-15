#!/usr/bin/env python3
import datetime
import json
import os
import statistics
import sys

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# Game type 2 = regular season
GAME_TYPE_ID = 2

# The season is worked out from today's date so this never goes stale.
# A brand-new season isn't trusted until teams have this many games played;
# until then the previous season's final standings are used.
MIN_GAMES_PLAYED = 10

# Bail out rather than overwrite teams.json with a broken response.
MIN_TEAMS = 30


def candidate_seasons(today=None):
    """Current season first (it starts in the fall), then last season."""
    today = today or datetime.date.today()
    start = today.year if today.month >= 9 else today.year - 1
    return [f"{start}{start + 1}", f"{start - 1}{start}"]

# Map franchiseName -> teamAbbrev
TEAM_ABBRS = {
    "Anaheim Ducks": "ANA",
    "Arizona Coyotes": "ARI",
    "Boston Bruins": "BOS",
    "Buffalo Sabres": "BUF",
    "Calgary Flames": "CGY",
    "Carolina Hurricanes": "CAR",
    "Chicago Blackhawks": "CHI",
    "Colorado Avalanche": "COL",
    "Columbus Blue Jackets": "CBJ",
    "Dallas Stars": "DAL",
    "Detroit Red Wings": "DET",
    "Edmonton Oilers": "EDM",
    "Florida Panthers": "FLA",
    "Los Angeles Kings": "LAK",
    "Minnesota Wild": "MIN",
    "Montréal Canadiens": "MTL",
    "Nashville Predators": "NSH",
    "New Jersey Devils": "NJD",
    "New York Islanders": "NYI",
    "New York Rangers": "NYR",
    "Ottawa Senators": "OTT",
    "Philadelphia Flyers": "PHI",
    "Pittsburgh Penguins": "PIT",
    "San Jose Sharks": "SJS",
    "Seattle Kraken": "SEA",
    "St. Louis Blues": "STL",
    "Tampa Bay Lightning": "TBL",
    "Toronto Maple Leafs": "TOR",
    "Vancouver Canucks": "VAN",
    "Vegas Golden Knights": "VGK",
    "Washington Capitals": "WSH",
    "Winnipeg Jets": "WPG",
    "Utah Mammoth": "UTA",
}

def fetch_team_stats(season_id):
    url = "https://api.nhle.com/stats/rest/en/team/summary"
    params = {
        "isAggregate": "true",
        "isGame": "false",
        "sort": '[{"property":"points","direction":"DESC"}]',
        "cayenneExp": f"seasonId={season_id} and gameTypeId={GAME_TYPE_ID}",
    }
    resp = requests.get(url, params=params, verify=False)
    resp.raise_for_status()
    return resp.json()["data"]

def build_teams(data):
    teams_list = []

    for row in data:
        name = row.get("franchiseName", "Unknown")
        abbr = TEAM_ABBRS.get(name)

        if abbr is None:
            # If a new franchise appears, you'll see it and can add it to TEAM_ABBRS
            print(f"// WARNING: no abbrev mapping for '{name}', skipping")
            continue

        teams_list.append({
            "name": name,
            "abbr": abbr,
            "pts": row.get("points", 0),
            "gp": row.get("gamesPlayed", 0),
            "ppg": float(row.get("pointPct", 0.0)) * 2,
            "gf": float(row.get("goalsForPerGame", 0.0)),
            "ga": float(row.get("goalsAgainstPerGame", 0.0))
        })

    return teams_list

def main():
    # SEASON_ID=20252026 in the environment pins a specific season.
    pinned = os.environ.get("SEASON_ID", "").strip()
    seasons = [pinned] if pinned else candidate_seasons()

    for season_id in seasons:
        teams_list = build_teams(fetch_team_stats(season_id))
        if len(teams_list) < MIN_TEAMS:
            print(f"Season {season_id}: only {len(teams_list)} teams returned, skipping")
            continue
        median_gp = statistics.median(t["gp"] for t in teams_list)
        if not pinned and median_gp < MIN_GAMES_PLAYED:
            print(f"Season {season_id}: only ~{median_gp:g} games played, too early to trust")
            continue

        with open("teams.json", "w", encoding="utf-8") as f:
            json.dump(teams_list, f, ensure_ascii=False, indent=2)
        print(f"teams.json generated from season {season_id} (~{median_gp:g} games played).")
        return

    sys.exit("No usable season found; teams.json left unchanged.")

if __name__ == "__main__":
    main()
