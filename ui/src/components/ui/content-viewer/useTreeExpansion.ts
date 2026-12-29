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
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CollapsiblePath } from './types'

export function useTreeExpansion(paths: CollapsiblePath[], contentKey: string) {
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(() => new Set())
  const validPaths = useMemo(() => new Set(paths.map((item) => item.path)), [paths])
  const pathSignature = useMemo(() => paths.map((item) => `${item.path}:${item.depth}`).join('|'), [paths])

  useEffect(() => { setCollapsedPaths(new Set()) }, [contentKey])
  useEffect(() => {
    setCollapsedPaths((current) => {
      const next = new Set([...current].filter((path) => validPaths.has(path)))
      return next.size === current.size ? current : next
    })
  }, [pathSignature, validPaths])

  const toggle = useCallback((path: string) => {
    setCollapsedPaths((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else if (validPaths.has(path)) next.add(path)
      return next
    })
  }, [validPaths])
  const expandAll = useCallback(() => setCollapsedPaths(new Set()), [])
  const collapseBelowDepth = useCallback((minimumDepth = 2) => {
    setCollapsedPaths(new Set(paths.filter((item) => item.depth >= minimumDepth).map((item) => item.path)))
  }, [paths])

  return { collapsedPaths, hasCollapsedScopes: collapsedPaths.size > 0, toggle, expandAll, collapseBelowDepth }
}
