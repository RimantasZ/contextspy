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
export interface Segment<T extends string> {
  value: T
  label: string
  count?: number
}

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  size = 'default',
}: {
  label: string
  value: T
  options: Segment<T>[]
  onChange: (value: T) => void
  size?: 'default' | 'short'
}) {
  return (
    <div className="inline-flex min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-muted)] p-0.5" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`${size === 'short' ? 'min-h-7' : 'min-h-8'} rounded px-2.5 text-xs font-medium transition-colors sm:px-3 ${
            value === option.value ? 'bg-[var(--surface-elevated)] text-[var(--text)] shadow-sm' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          {option.label}
          {option.count != null && <span className="ml-1 tabular-nums opacity-60">{option.count.toLocaleString()}</span>}
        </button>
      ))}
    </div>
  )
}
