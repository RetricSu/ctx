#!/usr/bin/env zsh

# Backward-compatible wrapper for projects that already copied this script.
exec "${0:A:h}/merge-and-accept.sh" --merge
