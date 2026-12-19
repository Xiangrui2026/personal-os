#!/usr/bin/env python3
"""Personal OS command line client. Python 3.10+, no third-party dependencies."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

API = "https://os.shitpool.click/api/"
ZONE = timezone(timedelta(hours=8))
READ = ("board", "tasks", "groups", "goals", "habits", "ideas", "logs", "reviews")


class Problem(Exception):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Client:
    def __init__(self, token: str):
        if not re.fullmatch(r"pos_[\w-]{43}", token, flags=re.ASCII):
            raise Problem(
                "Set PERSONAL_OS_TOKEN to an active Personal OS access token."
            )
        self._token = token
        self._http = urllib.request.build_opener(NoRedirect)

    def call(self, path: str, data=None, *, upload_size: int | None = None):
        file_upload = upload_size is not None
        body = (
            data
            if file_upload
            else (
                json.dumps(data, ensure_ascii=False).encode()
                if data is not None
                else None
            )
        )
        req = urllib.request.Request(
            API + path,
            data=body,
            method="POST" if file_upload else "PUT" if body is not None else "GET",
            headers={
                "Authorization": "Bearer " + self._token,
                "Accept": "application/json",
                "Content-Type": "application/octet-stream"
                if file_upload
                else "application/json",
                "User-Agent": "PersonalOS-CLI/1",
            },
        )
        if file_upload:
            req.add_header("Content-Length", str(upload_size))
        try:
            with self._http.open(req, timeout=600 if file_upload else 30) as response:
                return json.load(response)
        except urllib.error.HTTPError as exc:
            # HTTPError also owns the response stream. Close it before reporting JSON.
            exc.close()
            messages = {
                401: "Access token is invalid, expired or revoked.",
                403: "This operation is outside the token's permissions.",
                406: "Fixed time windows overlap or have an invalid range.",
                409: "Board has changed. Read it again before retrying.",
                413: "The request exceeds the server size limit.",
                415: "Upload a PDF, JPEG, PNG or WebP file.",
                422: "This file cannot be read or has more than 50 pages."
                if file_upload
                else "The server rejected invalid workspace data.",
                429: "Another request is in progress. Try again shortly.",
                507: "The daily page or storage limit was reached.",
            }
            raise Problem(
                messages.get(exc.code, "Request rejected."), exc.code
            ) from None
        except (OSError, ValueError) as exc:
            raise Problem(
                "Unable to confirm upload. Resending the same file for the same day is safe."
                if file_upload
                else "Unable to confirm the result. Check the network and read the board before retrying."
            ) from exc


def today():
    return datetime.now(ZONE).date().isoformat()


def iso(raw):
    try:
        result = date.fromisoformat(raw)
        if not 2000 <= result.year <= 2099:
            raise ValueError
        return result.isoformat()
    except ValueError:
        raise Problem("Expected a date from 2000 to 2099, YYYY-MM-DD.") from None


def hm(raw):
    try:
        if datetime.strptime(raw, "%H:%M").strftime("%H:%M") != raw:
            raise ValueError
    except ValueError:
        raise Problem("Expected 24-hour time HH:MM.") from None
    return raw


def content(value):
    text = sys.stdin.read() if value == "-" else value
    if not text.strip():
        raise Problem("Empty content.")
    return text


def lookup(rows, key):
    for row in rows:
        if row["id"] == key:
            return row
    raise Problem("Item ID not found.")


def matches(rule, day):
    return (
        rule and rule["since"] <= day and (not rule.get("until") or day < rule["until"])
    )


def agenda(b, day):
    plans = {p["task"]: p for p in b["plans"] if p["date"] == day}
    ticks = {t["habit"]: t["status"] for t in b["ticks"] if t["date"] == day}
    boundary = int(datetime.fromisoformat(day).replace(tzinfo=ZONE).timestamp() * 1000)
    continued = set()
    for log in b["logs"]:
        end = log.get("end") or log.get("autoUntil")
        if log["start"] < boundary and (end > boundary if end else day <= today()):
            continued.add(log.get("item"))
            continued.update(log.get("additionalItems", []))
    result = []
    for item in b["tasks"] + b["habits"]:
        key = item["id"]
        rule = item if "since" in item else item.get("repeat")
        plan = plans.get(key)
        if rule and ticks.get(key) == "skip":
            continue
        due = not rule and (
            item["finished"] == day
            or (
                not item["done"]
                and item.get("deadline")
                and (
                    item["deadline"] == day or day == today() and item["deadline"] < day
                )
            )
        )
        if not (plan or matches(rule, day) or due or key in continued):
            continue
        slot = plan or (rule if matches(rule, day) else {})
        result.append(
            {
                "id": key,
                "title": item["title"],
                "time": slot.get("time") or ("00:00" if key in continued else ""),
                "stop": slot.get("stop", ""),
                "deadline": item.get("deadline"),
                "importance": item.get("importance"),
                "checkIn": bool(rule and rule.get("check", True)),
                "done": ticks.get(key) == "done" if rule else item["done"],
            }
        )
    return sorted(result, key=lambda t: (t["done"], t["time"] or "99"))


def set_tick(b, key, day, status):
    b["ticks"] = [t for t in b["ticks"] if (t["habit"], t["date"]) != (key, day)]
    if status:
        b["ticks"].append({"habit": key, "date": day, "status": status})


def slot(args):
    if args.stop and (not args.time or args.stop <= args.time):
        raise Problem("--stop requires an earlier --time on the same day.")
    return {"time": args.time or "", "stop": args.stop or ""}


def edit(b, args):
    cmd = args.command
    key = uuid.uuid4().hex
    now = time.time_ns() // 1_000_000
    day = getattr(args, "date", None) or today()
    title = getattr(args, "title", "").strip()
    if hasattr(args, "title") and not title and cmd != "start":
        raise Problem("Title required.")
    if cmd == "add-goal":
        obj = {
            "id": key,
            "title": title,
            "body": content(args.body) if args.body else "",
            "created": today(),
        }
        b["goals"].append(obj)
    elif cmd == "add-group":
        if args.goal:
            lookup(b["goals"], args.goal)
        b["groups"].append(
            {"id": key, "title": title, "goal": args.goal, "created": today()}
        )
    elif cmd == "add-habit":
        b["habits"].append(
            {
                "id": key,
                "title": title,
                "since": day,
                "time": args.time or "",
                "until": None,
            }
        )
    elif cmd == "add-task":
        lookup(b["groups"], args.group)
        obj = {
            "id": key,
            "title": title,
            "group": args.group,
            "created": today(),
            "deadline": args.deadline,
            "importance": args.importance,
            "done": False,
            "finished": None,
        }
        if args.daily:
            if args.through and args.through < day:
                raise Problem("--through must be on or after the first day.")
            until = (
                (date.fromisoformat(args.through) + timedelta(days=1)).isoformat()
                if args.through
                else None
            )
            obj["repeat"] = {
                "since": day,
                "until": until,
                "check": args.check_in,
                **slot(args),
            }
        elif args.check_in or args.through:
            raise Problem("--check-in and --through require --daily.")
        elif args.date or args.time or args.stop:
            b["plans"].append({"task": key, "date": day, **slot(args)})
        b["tasks"].append(obj)
    elif cmd == "schedule":
        key = args.id
        lookup(b["tasks"], key)
        b["plans"] = [p for p in b["plans"] if (p["task"], p["date"]) != (key, day)]
        b["plans"].append({"task": key, "date": day, **slot(args)})
        if any(
            t["habit"] == key and t["date"] == day and t["status"] == "skip"
            for t in b["ticks"]
        ):
            set_tick(b, key, day, None)
    elif cmd in ("done", "undo", "skip", "restore"):
        key = args.id
        item = lookup(b["tasks"] + b["habits"], key)
        rule = item if "since" in item else item.get("repeat")
        if rule:
            if not matches(rule, day) and not any(
                p["task"] == key and p["date"] == day for p in b["plans"]
            ):
                raise Problem("This item is not scheduled on that date.")
            if day > today() and cmd == "done":
                raise Problem("Cannot complete a future check-in.")
            set_tick(b, key, day, cmd if cmd in ("skip", "done") else None)
        elif cmd in ("skip", "restore"):
            raise Problem("Only a repeating task or habit can be skipped or restored.")
        else:
            if day > today() and cmd == "done":
                raise Problem("Completion date cannot be in the future.")
            item.update(done=cmd == "done", finished=day if cmd == "done" else None)
    elif cmd == "rank":
        key = args.id
        lookup(b["tasks"] + b["habits"], key)
        b["choices"] = [v for v in b["choices"] if (v["item"], v["date"]) != (key, day)]
        if args.quadrant != "auto":
            b["choices"].append({"item": key, "date": day, "q": int(args.quadrant) - 1})
    elif cmd == "idea":
        b["ideas"].insert(0, {"id": key, "created": now, "body": content(args.body)})
    elif cmd == "write-diary":
        topic = args.topic.strip()
        if not topic:
            raise Problem("Diary topic required.")
        entry = next(
            (e for e in b["diary"] if (e["date"], e["topic"]) == (day, topic)), None
        )
        value = content(args.body)
        if entry is not None:
            entry["body"] = (
                value if args.replace else entry["body"].rstrip() + "\n\n" + value
            )
        else:
            b["diary"].append({"date": day, "topic": topic, "body": value})
        if topic not in b["topics"]:
            b["topics"].append(topic)
        return {"date": day, "topic": topic}
    elif cmd in ("start", "stop"):
        tag = args.tag.strip() if args.tag is not None else None
        if tag and (len(tag) > 64 or not tag.isprintable()):
            raise Problem("Use a single-line tag of up to 64 characters.")
        active = next((l for l in b["logs"] if l.get("end") is None), None)
        if cmd == "stop" and not active:
            raise Problem("No timer is running.")
        if active:
            if cmd == "start" and not args.switch:
                raise Problem("A timer is already running. Use --switch to replace it.")
            active["end"] = max(now, active["start"])
            if cmd == "stop" and args.note:
                active["note"] = (
                    active["note"].rstrip() + "\n\n" + content(args.note)
                ).lstrip()
        if cmd == "stop":
            if tag is not None:
                active["tag"] = tag
            return {"id": active["id"], "end": active["end"]}
        links = list(dict.fromkeys(args.task))
        for task_id in links:
            item = lookup(b["tasks"] + b["habits"], task_id)
            title = title or item["title"]
        if not title:
            raise Problem("Provide an activity title or --task ID.")
        b["logs"].append(
            {
                "id": key,
                "item": links[0] if links else None,
                "additionalItems": links[1:],
                "tag": tag or "",
                "title": title,
                "note": content(args.note) if args.note else "",
                "start": now,
                "end": None,
            }
        )
    else:
        raise Problem("Unknown command.")
    return {"id": key}


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Problem(message)


def parser():
    root = Parser(
        prog="personalos",
        description="Personal OS · JSON client (PERSONAL_OS_TOKEN)",
        epilog="Use personalos --stdin to supply a JSON array of arguments. "
        "Markdown arguments accept - to read UTF-8 text from stdin.",
    )
    commands = root.add_subparsers(dest="command", required=True)

    def command(name, description, *, dated=False, timed=False, target=False):
        cmd = commands.add_parser(name, help=description)
        if target:
            cmd.add_argument("id")
        if dated:
            cmd.add_argument("--date", type=iso, help="YYYY-MM-DD, Beijing time")
        if timed:
            cmd.add_argument("--time", type=hm, help="HH:MM")
            cmd.add_argument("--stop", type=hm, help="HH:MM, enables automatic timing")
        return cmd

    command(
        "upload",
        "Upload a PDF (100 MiB, 50 pages) or image (16 MiB) for review",
        dated=True,
    ).add_argument("file", type=Path)
    for name in READ:
        command(name, "Read " + name)
    command("today", "Read agenda, daily completion and running timer", dated=True)
    command("diary", "Read diary sections", dated=True)
    command(
        "unscheduled", "List open, non-repeating tasks with no dates on the calendar"
    )
    command("daily", "Read daily review and supporting material", dated=True)
    goal = command("add-goal", "Create a goal")
    goal.add_argument("title")
    goal.add_argument("--body", help="Markdown")
    group = command("add-group", "Create a task group")
    group.add_argument("title")
    group.add_argument("--goal", help="Optional goal ID")
    habit = command("add-habit", "Create a daily check-in", dated=True)
    habit.add_argument("title")
    habit.add_argument("--time", type=hm)
    task = command(
        "add-task", "Create a task, optionally scheduled", dated=True, timed=True
    )
    task.add_argument("title")
    task.add_argument("--group", required=True)
    task.add_argument("--deadline", type=iso)
    task.add_argument("--importance", choices=("high", "normal", "low"))
    task.add_argument("--daily", action="store_true")
    task.add_argument("--through", type=iso, help="Last day inclusive")
    task.add_argument("--check-in", action="store_true")
    command(
        "schedule",
        "Schedule one day, overriding any repeat",
        dated=True,
        timed=True,
        target=True,
    )
    for action in ("done", "undo", "skip", "restore"):
        command(
            action, action.capitalize() + " task or check-in", dated=True, target=True
        )
    rank = command("rank", "Set the Eisenhower quadrant", dated=True, target=True)
    rank.add_argument("quadrant", choices=["1", "2", "3", "4", "auto"])
    idea = command("idea", "Capture an idea")
    idea.add_argument("body", help="Markdown or -")
    diary = command("write-diary", "Append to a diary section", dated=True)
    diary.add_argument("topic")
    diary.add_argument("body", help="Markdown or -")
    diary.add_argument(
        "--replace",
        action="store_true",
        help="Overwrite this section instead of appending",
    )
    start = command("start", "Start an activity")
    start.add_argument("title", nargs="?", default="")
    start.add_argument(
        "--task",
        action="append",
        default=[],
        help="Task or habit ID, repeat to link more",
    )
    start.add_argument("--tag", help="Activity category")
    start.add_argument("--switch", action="store_true", help="End any active timer")
    start.add_argument("--note", help="Markdown or -")
    stop = command("stop", "End the active timer")
    stop.add_argument("--tag", help="Set or clear the activity category")
    stop.add_argument("--note", help="Append Markdown or -")
    return root


def run(client, args):
    cmd = args.command
    day = getattr(args, "date", None) or today()
    if cmd == "upload":
        try:
            if not args.file.is_file():
                raise Problem("Choose a regular file to upload.")
            with args.file.open("rb") as source:
                size = os.fstat(source.fileno()).st_size
                pdf = source.read(5) == b"%PDF-"
                limit = (100 if pdf else 16) * 1024 * 1024
                if not 0 < size <= limit:
                    raise Problem(
                        "Choose a nonempty PDF (up to 100 MiB and 50 pages) or image (up to 16 MiB)."
                    )
                source.seek(0)
                return client.call("drafts?date=" + day, source, upload_size=size)
        except OSError:
            raise Problem("Cannot read the selected file.") from None
    if cmd == "daily":
        return client.call("daily?date=" + day)
    if cmd == "reviews":
        return client.call("reviews")
    snapshot = client.call("board")
    b = snapshot["board"]
    if cmd == "board":
        return snapshot
    if cmd in READ:
        return b[cmd]
    if cmd == "unscheduled":
        scheduled = {p["task"] for p in b["plans"]}
        return [
            t
            for t in b["tasks"]
            if not t["done"] and not t.get("repeat") and t["id"] not in scheduled
        ]
    if cmd == "today":
        return {
            "date": day,
            "items": agenda(b, day),
            "active": next((l for l in b["logs"] if l.get("end") is None), None),
        }
    if cmd == "diary":
        return [e for e in b["diary"] if e["date"] == day]
    result = edit(b, args)
    receipt = client.call("board", {"board": b, "version": snapshot["version"]})
    return {**result, "version": receipt["version"]}


def main(argv):
    try:
        if argv == ["--stdin"]:
            try:
                argv = json.load(sys.stdin)
            except ValueError:
                raise Problem("Expected a JSON argument array.") from None
            if not isinstance(argv, list) or not all(isinstance(s, str) for s in argv):
                raise Problem("Expected a JSON array of strings.")
        args = parser().parse_args(argv)
        client = Client(os.getenv("PERSONAL_OS_TOKEN", ""))
        print(json.dumps(run(client, args), ensure_ascii=False, separators=(",", ":")))
        return 0
    except Problem as error:
        print(
            json.dumps(
                {"error": str(error), "status": error.status}, ensure_ascii=False
            ),
            file=sys.stderr,
        )
        return 1 if error.status else 2


if __name__ == "__main__":
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
