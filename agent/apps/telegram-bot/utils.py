"""
Text utilities — no external dependencies, fully testable.
"""
from __future__ import annotations

import textwrap


def split_message(text: str, max_len: int = 4096) -> list[str]:
    """
    Split text into chunks of at most max_len characters.
    Tries to split on newlines first; hard-wraps as last resort.
    Always returns at least one element.
    """
    if not text:
        return [""]
    if len(text) <= max_len:
        return [text]

    parts: list[str] = []
    current = ""
    for line in text.splitlines(keepends=True):
        if len(current) + len(line) > max_len:
            if current:
                parts.append(current)
            current = line
        else:
            current += line
    if current:
        parts.append(current)

    # Hard-wrap any remaining oversized chunks (e.g. single very long line)
    result: list[str] = []
    for part in parts:
        if len(part) <= max_len:
            result.append(part)
        else:
            wrapped = textwrap.wrap(part, max_len, break_long_words=True, break_on_hyphens=False)
            result.extend(wrapped)

    return result if result else [text[:max_len]]
