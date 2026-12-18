# Rep Buddy in IronVane

Open **Tools → Rep Buddy** or **More ways to train → Rep Buddy**. Choose a seated cable row, rope hammer curl or cable pulldown.

## Track a live set

1. Use HTTPS or localhost. Choose **Live camera**, place the phone to your side and select the visible arm (left by default). The browser chooses a camera based on your front or rear preference.
2. Set rest seconds and optionally enable local spoken counts. To log automatically, enter the weight and enable automatic logging. Otherwise review the count and enter the weight before adding it.
3. Tap **Start camera**. Only video is requested. Begin with an extended arm. Keep your shoulder, elbow and wrist visible. The line follows the selected arm. The angle, excursion and pull/return times are estimates from its 2D projection. The model runs locally and the app does not save frames.
4. Stop manually or wait ten seconds after a rep. Rest starts from the last completed rep. Leaving the page stops the camera. An interrupted set requires manual review if still on screen. Start each new set yourself.
5. Logging appends the completed set to the matching exercise in the current workout, preserving its programmed rows. A new exercise entry is created on its first use. If no workout was open when you started the set, logging starts a freestyle workout. If another tab finishes the workout first, the set stays in review. Finish it in the normal workout screen. Logged weights and counts follow your usual sync settings.

The counter requires an elbow angle of at least 150°, a bend to 80° for curls, 100° for rows or 105° for pulldowns, and extension again. These detection thresholds are not training recommendations. Camera angle, obstruction and limited range can cause missed counts. Validate on real devices and compare with manually counted sets before relying on automatic logging.

## Video replay

Select a local first-person video of one set, up to three minutes long. Select the set number, target and rest time yourself. These values label the replay. They do not change a workout.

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
