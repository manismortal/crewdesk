#!/usr/bin/env python3
"""Muse-side client for the Local Agent Bridge.

Usage:
  bridge-client.py pair <CODE> [--url http://127.0.0.1:8765]
      Exchange a one-time pairing code for a token (saved to
      ~/.config/crewdesk-bridge/token, chmod 600).
  bridge-client.py call <tool> '<json-args>'
      Call a tool; streams NDJSON for run_command / install_tool.
  bridge-client.py tools
"""
import json
import os
import sys
import urllib.request

BASE = os.environ.get("MUSE_BRIDGE_URL", "http://127.0.0.1:8765")
TOKEN_FILE = os.path.expanduser("~/.config/crewdesk-bridge/token")


def request(path, body=None, token=None):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={
            "Content-Type": "application/json",
            **({"Authorization": f"Bearer {token}"} if token else {}),
        },
        method="POST" if body is not None else "GET",
    )
    return urllib.request.urlopen(req, timeout=660)


def main():
    global BASE
    args = sys.argv[1:]
    if "--url" in args:
        i = args.index("--url")
        BASE = args[i + 1]
        del args[i:i + 2]
    if not args:
        print(__doc__)
        return 2

    if args[0] == "pair":
        with request("/pair", {"code": args[1]}) as resp:
            data = json.load(resp)
        os.makedirs(os.path.dirname(TOKEN_FILE), exist_ok=True)
        with open(TOKEN_FILE, "w") as f:
            f.write(data["token"])
        os.chmod(TOKEN_FILE, 0o600)
        print("Paired. Token saved to", TOKEN_FILE)
        return 0

    token = open(TOKEN_FILE).read().strip()
    if args[0] == "tools":
        with request("/tools", token=token) as resp:
            print(resp.read().decode())
        return 0
    if args[0] == "call":
        tool, payload = args[1], json.loads(args[2] if len(args) > 2 else "{}")
        try:
            with request(f"/tools/{tool}", payload, token) as resp:
                for line in resp:
                    print(line.decode().rstrip())
        except urllib.error.HTTPError as e:
            print(e.read().decode())
            return 1
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main())
