#!/bin/sh
# Fetches what speech-to-text runs on into claude/vendor: transformers.js and its ONNX runtime as WebAssembly (Apache-2.0, MIT),
# and the Whisper model itself (MIT), from Hugging Face. They are not kept in the repository (100 MB); the zip has them, so the
# plugin fetches nothing as it runs. Run it once to work on the plugin from this folder.
set -eu
VERSION=3.8.1
MODEL=Xenova/whisper-base.en
# the model as it was when this was written: a later one is taken on purpose, by changing this
REVISION=main
cd "$(dirname "$0")/.."
to=claude/vendor
if [ -f "$to/VERSION" ] && [ "$(cat "$to/VERSION")" = "$VERSION $MODEL $REVISION" ]; then exit 0; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
(cd "$tmp" && npm pack "@huggingface/transformers@$VERSION" --silent >/dev/null && tar xzf huggingface-transformers-*.tgz)
rm -rf "$to"
mkdir -p "$to"
for f in transformers.min.js ort-wasm-simd-threaded.jsep.mjs ort-wasm-simd-threaded.jsep.wasm; do cp "$tmp/package/dist/$f" "$to/$f"; done
cp "$tmp/package/LICENSE" "$to/LICENSE"
for f in config.json generation_config.json preprocessor_config.json tokenizer.json tokenizer_config.json onnx/encoder_model_quantized.onnx onnx/decoder_model_merged_quantized.onnx; do
  mkdir -p "$(dirname "$to/models/$MODEL/$f")"
  curl -fsSL --retry 3 "https://huggingface.co/$MODEL/resolve/$REVISION/$f" -o "$to/models/$MODEL/$f"
done
echo "$VERSION $MODEL $REVISION" > "$to/VERSION"
echo "claude/vendor: transformers.js $VERSION, $MODEL"
