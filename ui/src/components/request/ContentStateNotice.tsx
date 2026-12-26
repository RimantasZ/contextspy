// Copyright 2026 Rimantas Zukaitis
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
import type { Request } from '../../api/client'
import { formatDateTime } from '../../lib/format'

/** Explains why a request's stored payloads are missing (archived session vs. simply not stored). */
export function ContentStateNotice({ request }: { request: Request }) {
  if (request.content_state === 'archived') {
    return (
      <div className="notice-warning" role="status">
        <div className="font-semibold">Archived session</div>
        <div className="mt-1 text-xs leading-5">
          This session was archived{request.session_archived_at ? ` on ${formatDateTime(request.session_archived_at)}` : ''}: raw payloads and
          block text were removed. Token counts, block structure and analysis remain.
        </div>
      </div>
    )
  }
  if (request.content_state === 'not_retained') {
    return (
      <div className="notice" role="status">
        <div className="text-xs leading-5">Raw payloads for this request are no longer stored. Token counts, block structure and analysis remain.</div>
      </div>
    )
  }
  return null
}
