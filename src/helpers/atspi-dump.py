#!/usr/bin/env python3
"""Dump the AT-SPI accessibility tree as JSON (name/role/bounds).

Used by the bridge ui_tree tool. Needs python3-pyatspi and a running
accessibility bus (GNOME/KDE). Prints {"ok": false, "error": ...}
instead of crashing when unavailable.
"""
import json
import sys

MAX_ELEMENTS = 800
MAX_DEPTH = 12


def walk(node, depth, out):
    if depth > MAX_DEPTH or len(out) >= MAX_ELEMENTS:
        return
    try:
        name = node.name or ""
        role = node.getRoleName() or ""
        bounds = None
        try:
            ext = node.queryComponent().getExtents(0)  # DESKTOP_COORDS
            if ext.width > 0 and ext.height > 0:
                bounds = {"x": ext.x, "y": ext.y, "width": ext.width, "height": ext.height}
        except Exception:
            pass
        if name or role in ("frame", "dialog", "push button", "text", "entry", "link", "menu item"):
            out.append({"name": name[:120], "role": role, "bounds": bounds, "depth": depth})
        for child in node:
            walk(child, depth + 1, out)
    except Exception:
        return


def main():
    try:
        import pyatspi
    except ImportError:
        print(json.dumps({
            "ok": False,
            "error": "python3-pyatspi not installed (bridge install_tool apt: python3-pyatspi)",
        }))
        return
    try:
        desktop = pyatspi.Registry.getDesktop(0)
        elements = []
        for app in desktop:
            walk(app, 0, elements)
        print(json.dumps({"ok": True, "elements": elements, "count": len(elements)}))
    except Exception as e:  # accessibility bus not running etc.
        print(json.dumps({"ok": False, "error": f"AT-SPI unavailable: {e}"}))


if __name__ == "__main__":
    sys.exit(main())
