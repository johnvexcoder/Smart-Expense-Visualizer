#!/usr/bin/env bash
#
# Deploy Smart Expense Visualizer to Vercel from this machine's files.
#
# The site is uploaded from a clean temporary copy with no .git folder, so the
# Vercel project is never connected to the GitHub repository and pushing to
# GitHub never triggers a deploy.
#
# Usage:
#   ./deploy.sh            deploy to production
#   ./deploy.sh --preview  deploy a preview (not the production URL)
#
# Requires the Vercel CLI (npm i -g vercel) and `vercel login`.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_NAME="smart-expense-visualizer"

case "${1:-}" in
    "")          TARGET=(--prod); LABEL="production" ;;
    --preview)   TARGET=();       LABEL="preview" ;;
    -h|--help)   sed -n '3,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)           echo "Unknown option: $1 (use --preview or --help)" >&2; exit 2 ;;
esac

if ! command -v vercel >/dev/null 2>&1; then
    echo "Vercel CLI not found. Install it with: npm i -g vercel" >&2
    exit 1
fi
if ! vercel whoami >/dev/null 2>&1; then
    echo "Not logged in to Vercel. Run: vercel login" >&2
    exit 1
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
APP="$STAGE/$PROJECT_NAME"

# Only what the static site needs: the build config, the page, CSS and JS.
mkdir -p "$APP/src/main"
cp "$ROOT/vercel.json" "$APP/"
cp -r "$ROOT/src/main/resources" "$APP/src/main/"

# Reuse the saved project link so every deploy goes to the same Vercel project.
if [[ -f "$ROOT/.vercel/project.json" ]]; then
    mkdir -p "$APP/.vercel"
    cp "$ROOT/.vercel/project.json" "$APP/.vercel/"
fi

echo "Deploying a $LABEL build from local files..."
cd "$APP"
vercel deploy "${TARGET[@]}" --yes

# First deploy from a fresh checkout: keep the new link for next time.
if [[ ! -f "$ROOT/.vercel/project.json" && -f "$APP/.vercel/project.json" ]]; then
    mkdir -p "$ROOT/.vercel"
    cp "$APP/.vercel/project.json" "$ROOT/.vercel/"
    echo "Saved the Vercel project link to .vercel/project.json (git-ignored)."
fi
