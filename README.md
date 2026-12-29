# Claude for TitanGCS

A plugin for [TitanGCS](https://github.com/Titan-Dynamics/TitanGCS), the ground control station for ArduPilot vehicles. It adds a
CLAUDE screen to the left navigation rail: a chat with Claude that can read the connected vehicle and, with your approval, change
it.

Examples of what you can ask:

- "Why is the roll axis oscillating? Tune it." Claude watches the attitude and PID messages, proposes one parameter change at a
  time, and waits for you to allow each one.
- "Build a survey mission over the field north of home at 60 m." Claude puts the mission on the PLAN screen for you to review.
- "Check the terrain clearance along this mission."
- "Start a quadplane in the simulator and take off to 50 m."

The plugin is separate from TitanGCS. It uses the public plugin API and needs no changes to the app.

## Requirements

- TitanGCS with plugin API 2 or later, in a build that has the `microphone` permission and accepts plugin zips over 100 MB unpacked.
- A Claude API key from the [Claude Console](https://platform.claude.com). Usage is billed to that key's organization.

## Install

1. Download [`claude.zip`](https://github.com/wvarty/claude-tgcs-plugin/releases/latest/download/claude.zip) from the latest release.
2. In TitanGCS, open SETTINGS > Plugins (Ctrl+P, or Cmd+P on macOS) and click Open Folder.
3. Move `claude.zip` into that folder (`Documents/TitanGCS/plugins`). Do not unzip or rename it.
4. Click Refresh, tick Enabled on the Claude row, and confirm the permissions.
5. Open the CLAUDE screen, click the gear at the top right, paste your API key and click Save.

To update, replace `claude.zip` with the newer one and click Refresh. Your key and settings are kept.

To uninstall, delete `claude.zip` from the folder.

## Settings

The gear at the top right of the CLAUDE screen opens the settings:

| Setting | Description |
|---|---|
| API key | Stored in TitanGCS's `settings.json` on this computer as plain text. Sent only to `api.anthropic.com` |
| Model | Claude Opus 5.6 by default. Sonnet 5.6, Haiku 5.5 and Fable 5.2 are also available |
| Effort | How much the model reasons before answering. `medium` by default |
| FLY screen | Show the chat as a tab adds a Claude tab to the FLY screen's tabs: the same conversation, with approvals, the text input and the microphone. Off by default |

Clear Chat starts a new conversation. Forget Key removes the stored key.

## Voice input

Click the microphone beside the text input, speak, and click it again. The message is transcribed and sent as if typed.

- Transcription runs on this computer with Whisper (`whisper-base.en`, English only). No audio is sent anywhere; Claude
  receives the text.
- The speech model is included in `claude.zip` (which is why the zip is about 50 MB). Nothing is downloaded when you use the
  microphone, and transcription works offline. Claude itself still needs the internet.
- The system asks for microphone access the first time. On macOS, allow TitanGCS under System Settings > Privacy & Security >
  Microphone.
- A recording is limited to two minutes. Transcription takes a few seconds for a typical sentence.
- Check the transcript in the chat before allowing an action: speech recognition makes mistakes, especially with parameter
  names and numbers.

## What Claude can do

Claude works through tools. Each tool call is shown in the chat as a card with its input and result.

**Without asking:**

- Read the vehicle's state, parameters, live MAVLink messages, the plan, the vehicle's mission, logs, map POIs, terrain
  elevation and the simulator's status.
- Replace the mission on the PLAN screen. This is not sent to the vehicle and can be undone there.
- Draw points, lines, areas and circles on the maps, in named layers, with colour, fill and line width, as Cursor on Target
  objects. Clicking one of them on the map tells Claude which, with your next message.
- Send a layer to TAK devices when you ask for it, and read the units and drawings TAK sends. Both need the app's Cursor on
  Target output connected.
- Post a message to the vehicle's Messages list.

**Only after you click Allow on the card:**

- Write a parameter.
- Change the flight mode.
- Arm or disarm (never forced).
- Fly to a location in Guided mode.
- Send a COMMAND_LONG or any other MAVLink message.
- Write a mission to the vehicle.
- Start or stop the simulator (SITL).

Each approved action is sent once and is not retried. Claude is told the vehicle's response, or that you denied the action.

While a card is waiting for approval, sending a new message denies that action and passes your message to Claude instead. The
Stop button ends the current turn immediately and denies anything waiting.

## Permissions

The plugin requests every plugin permission, because Claude's tools cover the whole plugin API: `vehicle.read`, `vehicle.send`,
`params.write`, `plan`, `mission.write`, `logs.read`, `sitl`, `tak` and `microphone`. TitanGCS lists them when you enable the plugin.

## Limitations

- Answers arrive complete, not word by word. A long answer can take up to five minutes.
- The conversation is kept while the app is running and is not saved.
- Claude sees data, not the map, video or HUD.
- This is a real aircraft. Review every action before allowing it, and keep the RC transmitter in hand when tuning in flight.

## Development

```
claude/            the plugin: plugin.json and its modules
  index.js         entry point: the screen, settings, and wiring
  agent.js         the conversation and the tool loop
  tools.js         the tools, one entry each; `ask: true` marks those that need approval
  claude.js        the request to the Claude API
  view.js          the page's HTML and CSS
  voice.js         voice input: recording and the speech worker's messages
  stt-worker.js    the worker that runs Whisper
  vendor/          transformers.js, its ONNX runtime and the Whisper model (not in git; fetched by scripts/vendor.sh)
test/              unit tests
scripts/build.sh   builds claude.zip
scripts/vendor.sh  fetches claude/vendor from npm and Hugging Face (needs npm and curl)
```

To run from source, link the folder into the plugins folder instead of using the zip. A folder takes precedence over a zip with
the same name:

```sh
sh scripts/vendor.sh   # once, for voice input
ln -s "$PWD/claude" ~/Documents/TitanGCS/plugins/claude
```

Click Refresh in SETTINGS > Plugins after editing a file.

```sh
node --test test/claude.test.js   # unit tests (Node 22 or later, no dependencies)
sh scripts/build.sh               # builds claude.zip
```

To add a tool, add an entry to `TOOLS` in `claude/tools.js`.

## Releases

Every push to `main` builds `claude.zip` and publishes it as the release for the `version` in `claude/plugin.json`
(`.github/workflows/release.yml`). To publish a new version, raise `version` (semantic versioning) and push. A push without a
version change replaces the zip of the current release.
