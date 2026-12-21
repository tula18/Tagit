Pod::Spec.new do |s|
  s.name           = 'TagitPowerMode'
  s.version        = '0.1.0'
  s.summary        = 'Low Power Mode state for Tagit'
  s.description    = 'Local Expo module reading ProcessInfo.isLowPowerModeEnabled with change events.'
  s.license        = 'UNLICENSED'
  s.author         = 'Tagit'
  s.homepage       = 'https://tagit.app'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
