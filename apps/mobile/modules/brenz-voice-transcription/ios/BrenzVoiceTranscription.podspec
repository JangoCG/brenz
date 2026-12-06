Pod::Spec.new do |s|
  s.name = 'BrenzVoiceTranscription'
  s.version = '1.0.0'
  s.summary = 'Local recording conversion for Brenz dictation.'
  s.author = 'Brenz contributors (forked from T3 Code, MIT)'
  s.homepage = 'https://brenz.app'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'AudioToolbox'
end
