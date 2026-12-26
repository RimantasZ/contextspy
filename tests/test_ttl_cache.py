# Copyright 2026 Rimantas Zukaitis
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""The shared TTL cache of the analysis services and its explicit invalidation."""
import pytest

from contextspy.db import ttl_cache
from contextspy.db.ttl_cache import TtlCache, invalidate_session_caches


@pytest.fixture
def clock(monkeypatch):
    now = [100.0]
    monkeypatch.setattr(ttl_cache.time, "monotonic", lambda: now[0])
    return now


def test_entry_expires_after_the_ttl(clock):
    cache = TtlCache(60, 8)
    cache.put(("b", "s1", 3), "built")
    assert cache.get(("b", "s1", 3)) == "built"
    clock[0] += 61
    assert cache.get(("b", "s1", 3)) is None


def test_new_request_count_drops_the_sessions_stale_entries_only(clock):
    cache = TtlCache(60, 8)
    cache.put(("b", "s1", 3, "x"), 1)
    cache.put(("b", "s1", 3, "y"), 2)
    cache.put(("b", "s2", 7, "x"), 3)
    cache.put(("b", "s1", 4, "x"), 4)
    assert len(cache) == 2
    assert cache.get(("b", "s1", 3, "x")) is None and cache.get(("b", "s2", 7, "x")) == 3


def test_entry_limit_evicts_the_oldest(clock):
    cache = TtlCache(60, 3)
    for index in range(5):
        clock[0] += 1
        cache.put(("b", f"s{index}", 1), index)
    assert len(cache) == 3
    assert cache.get(("b", "s0", 1)) is None and cache.get(("b", "s4", 1)) == 4


def test_clear_one_session_or_everything(clock):
    cache = TtlCache(60, 8)
    cache.put(("b", "s1", 1), "a")
    cache.put(("b", "s2", 1), "b")
    cache.clear("s1")
    assert cache.get(("b", "s1", 1)) is None and cache.get(("b", "s2", 1)) == "b"
    cache.clear()
    assert len(cache) == 0


def test_invalidate_session_caches_reaches_every_registered_cache(clock):
    from contextspy.db import block_occurrence_service, hotspots_service, tool_tree_service

    caches = (hotspots_service._cache, tool_tree_service._cache, block_occurrence_service._cache)
    for cache in caches:
        cache.put(("b", "s1", 1), "x")
        cache.put(("b", "s2", 1), "y")
    invalidate_session_caches("s1")
    assert all(cache.get(("b", "s1", 1)) is None and cache.get(("b", "s2", 1)) == "y" for cache in caches)
    invalidate_session_caches()
    assert all(len(cache) == 0 for cache in caches)
