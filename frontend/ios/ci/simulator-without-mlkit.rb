# For a build that runs in the simulator only: leaves the barcode scanner's pod out of the Podfile
# and installs the pods again. Google's ML Kit (9.0 too) has no simulator build for Apple silicon and
# excludes that architecture from the whole app, and Xcode 27 has no Intel simulators left, so with
# it no simulator can run openGym. What such a build cannot do is read a check-in code, from a photo
# either: the page loads the scanner only then (src/lib/scan.js), and a simulator has no camera.
# Never for a device or App Store build. The next `cap sync` (npm run build:mobile) puts it back.
POD = 'CapacitorMlkitBarcodeScanning'

dir = File.expand_path('../App', __dir__)
podfile = File.join(dir, 'Podfile')
lines = File.readlines(podfile)
kept = lines.reject { |l| l.include?("pod '#{POD}'") }
puts "#{POD} is not in the Podfile" if kept.length == lines.length
File.write(podfile, kept.join) if kept.length != lines.length
# Every time, also when the line is gone already: an earlier run may have failed right here.
# GitHub drops a clone now and then (ios.yml, "pod install retried").
ok = 3.times.any? { |i| sleep 20 if i > 0; system('pod', 'install', chdir: dir) }
abort 'pod install failed' unless ok
puts "left out #{POD}: simulator only"
