#!/bin/bash
if [ -z "$1" ]; then
  echo "Usage: ./run_coverage.sh <javascript_file>"
  exit 1
fi

node "$(dirname "$0")/src/index.js" "$1"
