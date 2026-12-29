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
export const CONTENT_FIXTURES = {
  json: '{"meta":{"enabled":true,"items":[1,2]}}',
  xml: '<root><empty/><nested><leaf/></nested></root>',
  mixedXml: '<root>Hello <strong>world</strong>.</root>',
  toml: '[server]\nport=8080\nenabled=true',
  javascript: 'const pattern = /a{2,3}/;\nconst template = `value ${pattern}`;',
  python: 'def run():\n    message = """keep\n    spacing"""\n    return message',
  yaml: 'service:\n  enabled: true',
  unicode: 'Hello 👋 世界 — café',
  large: 'A'.repeat(100_000),
  empty: '',
} as const
