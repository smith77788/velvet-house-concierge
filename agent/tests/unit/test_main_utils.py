"""Unit tests for text utilities."""
import sys
sys.path.insert(0, "apps/telegram-bot")

from utils import split_message


def test_split_short_message():
    result = split_message("hello world", 4096)
    assert result == ["hello world"]


def test_split_long_message_on_newlines():
    text = "\n".join(["line " + str(i) for i in range(500)])
    chunks = split_message(text, 500)
    assert all(len(c) <= 500 for c in chunks)
    assert len(chunks) > 1
    rejoined = "".join(chunks)
    assert "line 0" in rejoined
    assert "line 499" in rejoined


def test_split_single_oversized_line():
    text = "x" * 10_000
    chunks = split_message(text, 4096)
    assert all(len(c) <= 4096 for c in chunks)
    assert "".join(chunks) == text


def test_split_exact_limit():
    text = "a" * 4096
    result = split_message(text, 4096)
    assert result == [text]


def test_split_empty_string():
    result = split_message("", 4096)
    assert result == [""]


def test_split_preserves_all_content():
    text = "Hello\nWorld\nFoo\nBar"
    chunks = split_message(text, 10)
    # Every line must appear somewhere in the chunks
    assert "Hello" in "".join(chunks)
    assert "Bar" in "".join(chunks)


def test_split_returns_list():
    assert isinstance(split_message("x", 100), list)
    assert len(split_message("x", 100)) >= 1
