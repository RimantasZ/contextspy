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
import { useCallback, useRef } from 'react'

/**
 * The two scroll targets of a list-plus-contents layout: "View contents" scrolls down to the contents panel,
 * "Back" scrolls to the selected entry in the list (and focuses it). Entries carry `attribute="<key>"`.
 */
export function useContentsScroll(selectedKey: string | null, attribute: 'data-tree-key' | 'data-row-key') {
  const contentsRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const viewContents = useCallback(() => contentsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), [])
  const backToList = useCallback(() => {
    const entries = [...(listRef.current?.querySelectorAll<HTMLElement>(`[${attribute}]`) ?? [])]
    const element = entries.find((entry) => entry.getAttribute(attribute) === selectedKey)
    element?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    element?.focus({ preventScroll: true })
  }, [attribute, selectedKey])
  return { contentsRef, listRef, viewContents, backToList }
}
