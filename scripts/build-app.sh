#!/bin/sh
# Atölye.app'i derler ve /Applications içine kurar. Kullanım: npm run app
set -eu
cd "$(dirname "$0")/.."
OUT=dist/app
APP="$OUT/Atölye.app"
RES="$APP/Contents/Resources"
rm -rf "$OUT"
mkdir -p "$APP/Contents/MacOS" "$RES" "$OUT/Atolye.iconset"

npx vite build --logLevel warn
cp -R dist/web "$RES/web"
npx esbuild src/collector/app.ts --bundle --platform=node --format=esm --target=node20 \
  --outfile="$RES/collector.mjs" --log-level=warning

npx tsx scripts/build-icon.ts "$OUT/icon.png"
for s in 16 32 128 256 512; do
  sips -z $s $s "$OUT/icon.png" --out "$OUT/Atolye.iconset/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2))
  sips -z $d $d "$OUT/icon.png" --out "$OUT/Atolye.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$OUT/Atolye.iconset" -o "$RES/Atolye.icns"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Atölye</string>
  <key>CFBundleDisplayName</key><string>Atölye</string>
  <key>CFBundleIdentifier</key><string>local.atolye.app</string>
  <key>CFBundleExecutable</key><string>Atolye</string>
  <key>CFBundleIconFile</key><string>Atolye</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$(node -p "require('./package.json').version")</string>
  <key>CFBundleVersion</key><string>$(date +%Y%m%d%H%M)</string>
  <key>CFBundleDevelopmentRegion</key><string>tr</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>AtolyeNodePath</key><string>$(command -v node)</string>
</dict></plist>
PLIST

swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos13.0" mac/main.swift -o "$APP/Contents/MacOS/Atolye"
codesign --force --sign - "$APP"

if [ "${1:-}" != "--no-install" ]; then
  # Açık olan uygulama eski dosyalarla çalışmaya devam etmesin
  osascript -e 'tell application id "local.atolye.app" to if it is running then quit' >/dev/null 2>&1 || true
  rm -rf "/Applications/Atölye.app"
  ditto "$APP" "/Applications/Atölye.app"
  echo "Kuruldu: /Applications/Atölye.app"
fi
