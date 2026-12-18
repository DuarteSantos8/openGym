# Rep Buddy in IronVane

Open **Tools → Rep Buddy** or **More ways to train → Rep Buddy**. Choose the movement first, then select a local first-person video of one set, up to three minutes long. Select the set number, target and rest time yourself. These values label the replay. They do not change a workout.

## Review a set

1. Choose **Start · Automatic** and keep the page visible through playback. Alternatively, load a matching **tracks.json** after selecting the video. A cache must come from the same clip and crop. The app checks duration but cannot establish identity.
2. Play the overlay or tap the numbered rows to jump to each contraction. The two tempo values give the pull and return times. Motion is the change in visible forearm coverage relative to the set median. It is not a joint angle. Pulldowns omit that percentage.
3. Pause and scrub to a missed contraction. Choose **Add** to mark it. Within a quarter second of a mark, the button becomes **Remove**. Added marks have no measured tempo. **Finish** discards later marks. **Reset** restores automatic detections. The rest countdown uses video time and starts 1.2 seconds after the final mark.
4. Choose **Export** to render during playback. Leave the page visible until **Download** appears. The default is silent. Enable original sound only when appropriate to share. Browser support for recording a canvas determines MP4 or WebM availability. The source stays unchanged. Removing the video or leaving the tool discards the session.

## Implementation and limits

The inspiration is [Rep Buddy by @brochbuilds](https://brochbuilds.com/code). This browser implementation uses original JavaScript. No third-party weights, gym footage, captions, music, fonts, or Python scripts are redistributed.

The local sampler looks for a decrease in lower-frame skin-tone coverage on seated rows and an increase on rope curls. Clothing, skin tone, lighting and background colors can all affect the result. For pulldowns the browser follows a broad contrasting horizontal edge pair. A static machine frame, an obscured bar or camera movement can mislead it. Check the marks before using them. No clinical or form assessment is made.

The optional external analyzer cache supplies skin coverage, vertical flow and tracked boxes for hands, people, chairs, benches and bottles. Flow is integrated and detrended for pulldowns. The local sampler alone does not identify objects. The original Python Photos/iCloud import, model download, and reel-editing pipeline do not run in the app.

Tests use generated signals and a synthetic moving rectangle. Validate on consented first-person recordings across lighting, clothing, skin tones and device codecs before relying on the counts.
