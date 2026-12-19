Pod::Spec.new do |s|
  s.name           = 'TagitDeviceCheck'
  s.version        = '0.1.0'
  s.summary        = 'Apple DeviceCheck token for Tagit reinstall-resistant quotas'
  s.description    = 'Local Expo module calling DCDevice.current.generateToken (2-bit per-device flags).'
  s.license        = 'UNLICENSED'
  s.author         = 'Tagit'
  s.homepage       = 'https://tagit.app'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'DeviceCheck'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
