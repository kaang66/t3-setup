#!/bin/sh
# Puts the model of the notes search into the given folder. Too big for GitHub, so it is loaded once
# and kept in release/notes-model. multilingual-e5-small, MIT.
set -eu
cd "$(dirname "$0")/../.."
from=https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78
mkdir -p release/notes-model
get() {
  file=release/notes-model/$1
  [ -f "$file" ] || curl -fL -o "$file" "$from/$2"
  echo "$3  $file" | shasum -a 256 -c - >/dev/null || { rm "$file"; echo "$1 is not the expected file" >&2; exit 1; }
}
get model.onnx onnx/model_int8.onnx 4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c
get tokenizer.json tokenizer.json 0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39
mkdir -p "$1/notes-model"
cp release/notes-model/model.onnx release/notes-model/tokenizer.json "$1/notes-model/"
