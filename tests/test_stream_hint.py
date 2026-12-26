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
import hashlib

from contextspy.analysis.stream_hint import extract_stream_hint


def test_extract_codex_response_prompt_cache_key_as_digest():
    source, digest = extract_stream_hint(
        agent="codex", endpoint="/backend-api/codex/responses",
        request={"prompt_cache_key": "cache-route-1"},
    )
    assert source == "openai_prompt_cache_key"
    assert digest == hashlib.sha256(b"cache-route-1").hexdigest()


def test_reject_untrusted_or_unsupported_stream_hints():
    for agent, endpoint, value in (
        ("other", "/v1/responses", "cache-route-1"),
        ("codex", "/v1/chat/completions", "cache-route-1"),
        ("codex", "/v1/responses", "guardian:cache-route-1"),
        ("codex", "/v1/responses", "Guardian:cache-route-1"),
        ("codex", "/v1/responses", " cache-route-1"),
        ("codex", "/v1/responses", "cache\nroute"),
        ("codex", "/v1/responses", "x" * 257),
        ("codex", "/v1/responses", 1),
    ):
        assert extract_stream_hint(
            agent=agent, endpoint=endpoint,
            request={"prompt_cache_key": value},
        ) == (None, None)
