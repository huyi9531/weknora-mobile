Pod::Spec.new do |s|
  s.name             = 'PNote'
  s.version          = '0.1.0'
  s.summary          = 'Guohe PNote recording card bridge.'
  s.description      = 'Expo module wrapping the vendor PNote (WindBle) iOS SDK.'
  s.author           = 'Guohe'
  s.homepage         = 'https://github.com/huyi9531/weknora-mobile'
  s.license          = { :type => 'GPL-3.0' }
  s.platforms        = { :ios => '16.4' }
  s.source           = { :git => 'https://github.com/huyi9531/weknora-mobile.git', :tag => s.version.to_s }
  s.static_framework = true
  s.swift_version    = '5.0'

  s.dependency 'ExpoModulesCore'

  s.source_files       = '*.{h,m,c,swift}'
  # Runtime copy of docs/pnote-ios-sdk/; both places are kept on purpose, the
  # same way the Android AAR lives in android/libs as well as docs/.
  #
  # Renamed from the vendor's libPNote.a: CocoaPods builds this very pod into a
  # product also called libPNote.a, and macOS' case-insensitive filesystem makes
  # the two collide ("libraries with conflicting names: libpnote.a"). A static
  # archive does not care about its own filename, so the rename is inert.
  s.vendored_libraries = 'libs/libPNoteSDK.a'
  s.preserve_paths     = 'libs/**'
  # AudioToolbox/AVFoundation come from the vendor's ESCAudioStreamPlayer,
  # Security from its keychain helper.
  s.frameworks         = 'CoreBluetooth', 'Foundation', 'UIKit', 'AVFoundation', 'AudioToolbox', 'Security'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    # libs/module.modulemap exposes PNode.h + PNoteShim.h as the `PNoteSDK`
    # clang module. A bridging header cannot be used here: this pod contains
    # Swift, so CocoaPods builds it as a framework target, and framework targets
    # reject bridging headers outright.
    'SWIFT_INCLUDE_PATHS' => '${PODS_TARGET_SRCROOT}/libs',
    'HEADER_SEARCH_PATHS' => '${PODS_TARGET_SRCROOT}/libs',
  }
end
