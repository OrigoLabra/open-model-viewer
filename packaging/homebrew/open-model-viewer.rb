# TEMPLATE, not published. Fill the {{…}} placeholders and copy to OrigoLabra/homebrew-tap: see packaging/README.md.
cask "open-model-viewer" do
  version "{{VERSION}}"
  sha256 "{{SHA256_DMG}}"

  url "https://github.com/OrigoLabra/open-model-viewer/releases/download/v#{version}/Open.Model.Viewer_#{version}_universal.dmg"
  name "Open Model Viewer"
  desc "Open-source IFC viewer with information takeoff; models stay on your computer"
  homepage "https://github.com/OrigoLabra/open-model-viewer"

  livecheck do
    url :url
    strategy :github_latest
  end

  # The app can update itself, but only when the user chooses Check for Updates.
  auto_updates true
  depends_on macos: ">= :big_sur"

  app "Open Model Viewer.app"

  zap trash: [
    "~/Library/Application Support/io.github.origolabra.openmodelviewer",
    "~/Library/Caches/io.github.origolabra.openmodelviewer",
    "~/Library/WebKit/io.github.origolabra.openmodelviewer",
  ]

  # Remove this caveat once releases are signed and notarised.
  caveats <<~EOS
    Open Model Viewer is not yet signed with an Apple Developer ID. On first launch macOS blocks it:
    open System Settings → Privacy & Security and choose "Open Anyway".
  EOS
end
