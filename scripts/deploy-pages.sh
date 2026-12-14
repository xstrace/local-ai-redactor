#!/usr/bin/env bash
set -euo pipefail

REPO_NAME="${REPO_NAME:-local-ai-redactor}"
BASE_PATH="/${REPO_NAME}/"

echo "Building production bundle for GitHub Pages (base=${BASE_PATH})..."
VITE_BASE_PATH="${BASE_PATH}" npm run build

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

cp -r dist/. "$STAGE/"
touch "$STAGE/.nojekyll"

REMOTE_URL=$(git remote get-url origin)
GIT_NAME=$(git config user.name || echo "github-pages-bot")
GIT_EMAIL=$(git config user.email || echo "noreply@github.com")

cd "$STAGE"
git init -b gh-pages
git config user.name "$GIT_NAME"
git config user.email "$GIT_EMAIL"
git add -A
git commit -m "chore: deploy to GitHub Pages"
git remote add origin "$REMOTE_URL"
git push -f origin gh-pages

echo "Deployed to gh-pages branch successfully."
