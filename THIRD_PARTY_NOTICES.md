# Third-party notices

## T3 Code

Parts of `apps/desktop/src/renderer` (the stylesheet `index.css`, the UI primitives in `components/ui/`, `ComposerSurface.tsx`, `lib/visibleAnimation.ts`, `lib/windowControlsOverlay.ts`, `lib/utils.ts`) are copied or adapted from [T3 Code](https://github.com/pingdotgg/t3code). Layouts of the sidebar, chat view, timeline and composer follow T3 Code's. In `apps/mobile`, the native module `modules/brenz-voice-transcription` (on-device speech-to-text, renamed from `t3-voice-transcription`) is copied from T3 Code's mobile app; the color tokens and type scale in `src/theme.ts` are taken from it, and the home list, thread feed, composer and approval card follow its layouts. Its iOS speech engine is in turn adapted from `@react-native-ai/apple` (MIT, Callstack). The release process follows T3 Code's: `.github/scripts/check-nightly-release.cjs` is copied from it and `.github/scripts/set-release-version.cjs` adapted; `.github/workflows/release.yml`, `.github/workflows/mobile-eas.yml`, `scripts/release/` and the runner's update launcher (`apps/server/src/update/`) follow its release workflow, update feed, mobile EAS workflow and server launcher. Brenz is not affiliated with or endorsed by T3 Tools Inc.; no T3 names, logos or icons are used.

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
