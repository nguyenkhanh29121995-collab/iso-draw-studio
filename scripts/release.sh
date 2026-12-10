#!/usr/bin/env bash
# Release helper: runs every check, builds the web bundle and the Docker image,
# and tags it with the version from package.json.
#   ./scripts/release.sh            # check + build image isodraw:<version>
#   ./scripts/release.sh --no-image # checks and web build only
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
echo "==> Iso Draw Studio v$VERSION"

echo "==> Typecheck + unit tests (web)"
npm run typecheck
npm test

echo "==> Server tests"
npm run test:server

echo "==> Production build"
npm run build

if [[ "${1:-}" != "--no-image" ]]; then
  echo "==> Docker image isodraw:$VERSION"
  docker build -t "isodraw:$VERSION" -t isodraw:latest .
  echo "==> Done. Deploy with: docker compose up -d --build"
  echo "    or push the image:  docker tag isodraw:$VERSION <registry>/isodraw:$VERSION && docker push <registry>/isodraw:$VERSION"
else
  echo "==> Done (image skipped)."
fi

echo "Remember: update CHANGELOG.md before tagging a new version."
